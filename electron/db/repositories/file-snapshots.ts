import type {
  FileSnapshotDto,
  FileSnapshotPhase,
  FileSnapshotStatus,
} from '../../channels';
import type { NewFileSnapshot } from '../models';
import { newId } from '../time';
import type { SqliteDatabase } from '../types';

interface SnapshotRow {
  id: string;
  file_change_id: string;
  phase: string;
  status: string;
  sha256: string | null;
  size_bytes: number | null;
  storage_path: string | null;
  source: string;
  reason: string | null;
  captured_at: string;
}

function mapRow(row: SnapshotRow): FileSnapshotDto {
  return {
    id: row.id,
    fileChangeId: row.file_change_id,
    phase: row.phase as FileSnapshotPhase,
    status: row.status as FileSnapshotStatus,
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    storagePath: row.storage_path,
    source: row.source,
    reason: row.reason,
    capturedAt: row.captured_at,
  };
}

const SNAPSHOT_SELECT = `
SELECT id, file_change_id, phase, status, sha256, size_bytes, storage_path, source,
       reason, captured_at
FROM file_snapshots
`;

export class FileSnapshotsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  upsert(input: NewFileSnapshot): FileSnapshotDto {
    this.db
      .prepare(
        `INSERT INTO file_snapshots
           (id, file_change_id, phase, status, sha256, size_bytes, storage_path,
            source, reason, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_change_id, phase) DO UPDATE SET
           status = excluded.status,
           sha256 = excluded.sha256,
           size_bytes = excluded.size_bytes,
           storage_path = excluded.storage_path,
           source = excluded.source,
           reason = excluded.reason,
           captured_at = excluded.captured_at`,
      )
      .run(
        newId(),
        input.fileChangeId,
        input.phase,
        input.status,
        input.sha256 ?? null,
        input.sizeBytes ?? null,
        input.storagePath ?? null,
        input.source,
        input.reason ?? null,
        input.capturedAt,
      );
    const stored = this.getByChangeAndPhase(input.fileChangeId, input.phase);
    if (!stored) {
      throw new Error(`Snapshot ${input.phase} for ${input.fileChangeId} was not stored`);
    }
    return stored;
  }

  getByChangeAndPhase(
    fileChangeId: string,
    phase: FileSnapshotPhase,
  ): FileSnapshotDto | null {
    const row = this.db
      .prepare<[string, string], SnapshotRow>(
        `${SNAPSHOT_SELECT} WHERE file_change_id = ? AND phase = ?`,
      )
      .get(fileChangeId, phase);
    return row ? mapRow(row) : null;
  }

  listByFileChange(fileChangeId: string): FileSnapshotDto[] {
    return this.db
      .prepare<[string], SnapshotRow>(
        `${SNAPSHOT_SELECT} WHERE file_change_id = ? ORDER BY phase ASC`,
      )
      .all(fileChangeId)
      .map(mapRow);
  }

  latestStoredAfterForPath(
    filePath: string,
    beforeTimestamp: string,
  ): FileSnapshotDto | null {
    const row = this.db
      .prepare<[string, string, string], SnapshotRow & { file_path: string }>(
        `SELECT fs.id, fs.file_change_id, fs.phase, fs.status, fs.sha256, fs.size_bytes,
                fs.storage_path, fs.source, fs.reason, fs.captured_at, fc.file_path
         FROM file_snapshots fs
         JOIN file_changes fc ON fc.id = fs.file_change_id
         WHERE (fc.file_path = ? OR fc.previous_file_path = ?)
           AND fs.phase = 'after'
           AND fs.status = 'stored'
           AND fc.timestamp < ?
         ORDER BY fc.timestamp DESC, fs.rowid DESC
         LIMIT 1`,
      )
      .get(filePath, filePath, beforeTimestamp);
    return row ? mapRow(row) : null;
  }

  countStoredByFileChanges(fileChangeIds: string[]): Map<string, Set<FileSnapshotPhase>> {
    const result = new Map<string, Set<FileSnapshotPhase>>();
    if (fileChangeIds.length === 0) return result;
    const placeholders = fileChangeIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare<string[], { file_change_id: string; phase: string }>(
        `SELECT file_change_id, phase FROM file_snapshots
         WHERE status = 'stored' AND file_change_id IN (${placeholders})`,
      )
      .all(...fileChangeIds);
    for (const row of rows) {
      const phases = result.get(row.file_change_id) ?? new Set<FileSnapshotPhase>();
      phases.add(row.phase as FileSnapshotPhase);
      result.set(row.file_change_id, phases);
    }
    return result;
  }
}
