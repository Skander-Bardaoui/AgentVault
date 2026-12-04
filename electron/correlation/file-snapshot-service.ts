import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  FileSnapshotDto,
  FileSnapshotPhase,
  FileSnapshotStatus,
  SnapshotContentDto,
} from '../channels';
import type { DatabaseService } from '../db/database';
import type { PersistedFileChange } from '../db/models';
import { nowIso } from '../db/time';
import { MonitoringExclusionService } from '../monitoring/monitoring-exclusion-service';
import { SENSITIVE_FILE_PATTERNS } from '../monitoring/constants';
import { canonicalPath } from '../monitoring/paths';
import type { GitDiffService } from './git-diff-service';

export interface FileSnapshotServiceOptions {
  rootDirectory: string;
  maxBytes: number;
  exclusions?: MonitoringExclusionService;
  git?: GitDiffService;
}

interface PendingSnapshot {
  phase: FileSnapshotPhase;
  status: FileSnapshotStatus;
  sha256: string | null;
  sizeBytes: number | null;
  content: Buffer | null;
  source: string;
  reason: string | null;
}

const MAX_TEXT_CHARS = 256 * 1024;

function sha256Of(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function looksBinary(content: Buffer): boolean {
  const sample = content.subarray(0, 8192);
  return sample.includes(0);
}

/**
 * Content-addressed snapshots stored beside the SQLite database. Files that are
 * sensitive, binary, excluded or above the configured size limit are recorded
 * as metadata only; their bytes are never copied.
 */
export class FileSnapshotService {
  private readonly rootDirectory: string;
  private readonly maxBytes: number;
  private readonly exclusions: MonitoringExclusionService | null;
  private readonly git: GitDiffService | null;

  constructor(
    private readonly db: DatabaseService,
    options: FileSnapshotServiceOptions,
  ) {
    this.rootDirectory = path.join(options.rootDirectory, 'objects');
    this.maxBytes = Math.max(1024, options.maxBytes);
    this.exclusions = options.exclusions ?? null;
    this.git = options.git ?? null;
    fs.mkdirSync(this.rootDirectory, { recursive: true });
  }

  captureForChange(change: PersistedFileChange): void {
    const before = this.captureBefore(change);
    const after = this.captureAfter(change);
    this.store(change.id, before);
    this.store(change.id, after);
  }

  readSnapshotText(
    snapshot: FileSnapshotDto,
    maxChars = MAX_TEXT_CHARS,
  ): SnapshotContentDto | null {
    if (snapshot.status !== 'stored' || !snapshot.storagePath) return null;
    let content: Buffer;
    try {
      content = fs.readFileSync(snapshot.storagePath);
    } catch {
      return null;
    }
    if (looksBinary(content)) return null;
    const text = content.toString('utf8');
    return {
      text: text.slice(0, maxChars),
      source: snapshot.source,
      truncated: text.length > maxChars,
    };
  }

  /** Removes expired snapshot rows and blobs no longer referenced by any row. */
  purgeOlderThan(cutoffIso: string, limit = 500): number {
    const rows = this.db.connection
      .prepare<[string, number], { id: string; storage_path: string | null }>(
        `SELECT id, storage_path FROM file_snapshots
         WHERE captured_at < ? ORDER BY captured_at ASC LIMIT ?`,
      )
      .all(cutoffIso, limit);
    if (rows.length === 0) return 0;

    const remove = this.db.connection.prepare('DELETE FROM file_snapshots WHERE id = ?');
    const stillReferenced = this.db.connection.prepare<[string], { hit: number }>(
      'SELECT 1 AS hit FROM file_snapshots WHERE storage_path = ? LIMIT 1',
    );
    this.db.connection.transaction(() => {
      for (const row of rows) {
        remove.run(row.id);
        if (row.storage_path && !stillReferenced.get(row.storage_path)) {
          try {
            fs.rmSync(row.storage_path, { force: true });
          } catch {
            // A missing blob is not an error.
          }
        }
      }
    })();
    return rows.length;
  }

  private captureBefore(change: PersistedFileChange): PendingSnapshot {
    if (change.operation === 'created') {
      return this.blank('before', 'missing', 'created', 'File did not exist before this change.');
    }

    const sourcePath =
      change.operation === 'renamed' && change.previousFilePath
        ? change.previousFilePath
        : change.filePath;

    const previous = this.db.fileSnapshots.latestStoredAfterForPath(
      canonicalPath(sourcePath),
      change.timestamp,
    );
    if (previous?.storagePath) {
      const content = this.readBlob(previous.storagePath);
      if (content) {
        const sha = sha256Of(content);
        if (!change.oldContentHash || change.oldContentHash === sha) {
          return {
            phase: 'before',
            status: 'stored',
            sha256: sha,
            sizeBytes: content.length,
            content,
            source: 'previous_snapshot',
            reason:
              change.oldContentHash === sha
                ? null
                : 'Pre-change hash unavailable; snapshot carried forward.',
          };
        }
      }
    }

    if (this.git) {
      const head = this.git.readHeadContent(sourcePath);
      if (
        head &&
        (!change.oldContentHash || change.oldContentHash === head.sha256) &&
        head.content.length <= this.maxBytes &&
        !looksBinary(head.content)
      ) {
        return {
          phase: 'before',
          status: 'stored',
          sha256: head.sha256,
          sizeBytes: head.content.length,
          content: head.content,
          source: 'git_head',
          reason: 'Recovered from Git HEAD; the working tree had already changed.',
        };
      }
    }

    return this.blank(
      'before',
      'missing',
      'unavailable',
      'No verified pre-change snapshot or Git baseline was available.',
    );
  }

  private captureAfter(change: PersistedFileChange): PendingSnapshot {
    if (change.operation === 'deleted') {
      return this.blank('after', 'missing', 'deleted', 'File was deleted by this change.');
    }
    return this.readCurrent(change, 'after');
  }

  private readCurrent(change: PersistedFileChange, phase: FileSnapshotPhase): PendingSnapshot {
    const filePath = canonicalPath(change.filePath);
    const gate = this.inspectGate(filePath);
    if (gate) {
      return { ...gate, phase };
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return this.blank(phase, 'missing', 'filesystem', 'File was not found on disk.');
    }
    if (!stat.isFile()) {
      return this.blank(phase, 'unreadable', 'filesystem', 'Path is not a regular file.');
    }
    if (stat.size > this.maxBytes) {
      return this.blank(
        phase,
        'too_large',
        'filesystem',
        `File exceeds the ${this.maxBytes} byte snapshot limit.`,
      );
    }

    let content: Buffer;
    try {
      content = fs.readFileSync(filePath);
    } catch {
      return this.blank(phase, 'unreadable', 'filesystem', 'File could not be read.');
    }

    const sha = sha256Of(content);
    if (phase === 'after' && change.newContentHash && change.newContentHash !== sha) {
      return this.blank(
        phase,
        'skipped',
        'filesystem',
        'File changed again before the post-change snapshot was captured.',
      );
    }

    return {
      phase,
      status: 'stored',
      sha256: sha,
      sizeBytes: content.length,
      content,
      source: 'filesystem',
      reason: null,
    };
  }

  private inspectGate(filePath: string): PendingSnapshot | null {
    const baseName = path.basename(filePath);
    if (SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(baseName))) {
      return this.blank('after', 'sensitive', 'policy', 'Sensitive files are never stored.');
    }
    if (this.exclusions) {
      const root = path.parse(filePath).root;
      if (this.exclusions.isExcluded(filePath, false, root)) {
        return this.blank('after', 'excluded', 'policy', 'Path is excluded by monitoring settings.');
      }
      if (this.exclusions.isSensitiveFile(filePath)) {
        return this.blank('after', 'sensitive', 'policy', 'Sensitive files are never stored.');
      }
      if (this.exclusions.isBinaryFile(filePath)) {
        return this.blank('after', 'binary', 'policy', 'Binary files are tracked without content.');
      }
    }
    return null;
  }

  private blank(
    phase: FileSnapshotPhase,
    status: FileSnapshotStatus,
    source: string,
    reason: string,
  ): PendingSnapshot {
    return {
      phase,
      status,
      sha256: null,
      sizeBytes: null,
      content: null,
      source,
      reason,
    };
  }

  private readBlob(storagePath: string): Buffer | null {
    try {
      return fs.readFileSync(storagePath);
    } catch {
      return null;
    }
  }

  private store(fileChangeId: string, snapshot: PendingSnapshot): void {
    let storagePath: string | null = null;
    if (snapshot.status === 'stored' && snapshot.content && snapshot.sha256) {
      storagePath = this.writeBlob(snapshot.sha256, snapshot.content);
    }
    this.db.fileSnapshots.upsert({
      fileChangeId,
      phase: snapshot.phase,
      status: snapshot.status,
      sha256: snapshot.sha256,
      sizeBytes: snapshot.sizeBytes,
      storagePath,
      source: snapshot.source,
      reason: snapshot.reason,
      capturedAt: nowIso(),
    });
  }

  private writeBlob(sha256: string, content: Buffer): string {
    const directory = path.join(
      this.rootDirectory,
      sha256.slice(0, 2),
      sha256.slice(2, 4),
    );
    const target = path.join(directory, `${sha256}.snap`);
    if (fs.existsSync(target)) {
      return target;
    }
    fs.mkdirSync(directory, { recursive: true });
    const temporary = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, content);
    fs.renameSync(temporary, target);
    return target;
  }
}
