import type { DatabaseService } from '../db/database';
import type { NewFileChange, PersistedFileChange } from '../db/models';
import { withTransaction } from '../db/transaction';
import type { FileHashService } from './file-hash-service';
import type { ProcessedFileEvent } from './file-event-processor';
import type { ProjectIdentifier } from './project-identifier';
import { canonicalPath, displayNameForRoot, pathKey } from './paths';

interface PreparedChange extends NewFileChange {
  projectRoot: string | null;
}

export class MonitoringPersistenceService {
  private readonly projectCache = new Map<string, { id: string; path: string }>();
  private disposed = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly hashes: FileHashService,
    private readonly projects: ProjectIdentifier,
    private readonly onPersisted?: (changes: PersistedFileChange[]) => void,
  ) {}

  async persistBatch(events: ProcessedFileEvent[]): Promise<number> {
    if (this.disposed || events.length === 0) {
      return 0;
    }

    const prepared: PreparedChange[] = [];
    for (const event of events) {
      // Changes that belong to no nested project still belong to the monitored
      // folder itself, even when that folder has no project markers.
      const projectRoot =
        (await this.projects.identify(event.path, event.rootPath)) ??
        canonicalPath(event.rootPath);
      const hashes = await this.resolveHashes(event);
      prepared.push({
        filePath: event.path,
        previousFilePath: event.previousPath ?? null,
        operation: event.operation,
        changeSource: 'unknown',
        sessionId: null,
        promptId: null,
        oldContentHash: hashes.oldHash,
        newContentHash: hashes.newHash,
        timestamp: event.timestamp,
        projectRoot,
      });
    }

    const touched = new Map<string, string>();
    const inserts: NewFileChange[] = [];
    let persisted: PersistedFileChange[] = [];

    withTransaction(this.db.connection, () => {
      for (const change of prepared) {
        let projectId: string | null = null;
        if (change.projectRoot) {
          const project = this.ensureProject(change.projectRoot, change.timestamp ?? '');
          projectId = project.id;
          const previous = touched.get(project.id);
          if (!previous || previous < (change.timestamp ?? '')) {
            touched.set(project.id, change.timestamp ?? '');
          }
        }
        inserts.push({ ...change, projectId });
      }
      persisted = this.db.fileChanges.insertMany(inserts);
      for (const [projectId, at] of touched) {
        if (at) {
          this.db.projects.touchActivity(projectId, at);
        }
      }
    });

    if (this.onPersisted && persisted.length > 0) {
      try {
        this.onPersisted(persisted);
      } catch (error) {
        console.error('[monitoring] file-change callback failed:', error);
      }
    }

    return inserts.length;
  }

  dispose(): void {
    this.disposed = true;
    this.projectCache.clear();
  }

  clearProjectCache(): void {
    this.projectCache.clear();
  }

  private async resolveHashes(
    event: ProcessedFileEvent,
  ): Promise<{ oldHash: string | null; newHash: string | null }> {
    const cached = this.hashes.getCached(event.path);
    const previousCached = event.previousPath ? this.hashes.getCached(event.previousPath) : null;
    const latest = this.db.fileChanges.latestHashForPath(event.path);
    const latestPrevious = event.previousPath
      ? this.db.fileChanges.latestHashForPath(event.previousPath)
      : null;

    if (event.operation === 'deleted') {
      return { oldHash: cached?.hash ?? latest, newHash: null };
    }

    if (event.operation === 'created') {
      const next = await this.hashes.hashFile(event.path);
      return { oldHash: null, newHash: next?.hash ?? null };
    }

    if (event.operation === 'renamed') {
      const oldHash = previousCached?.hash ?? latestPrevious ?? cached?.hash ?? latest;
      const next = await this.hashes.hashFile(event.path);
      return { oldHash, newHash: next?.hash ?? oldHash };
    }

    const oldHash = cached?.hash ?? latest;
    const next = await this.hashes.hashFile(event.path);
    return { oldHash, newHash: next?.hash ?? null };
  }

  private ensureProject(projectRoot: string, at: string): { id: string; path: string } {
    const key = pathKey(projectRoot);
    const cached = this.projectCache.get(key);
    if (cached) {
      return cached;
    }
    const existing = this.db.projects.findByPath(projectRoot);
    const project =
      existing ??
      this.db.projects.upsert({
        name: displayNameForRoot(projectRoot),
        absolutePath: projectRoot,
        lastActivityAt: at || null,
      });
    const entry = { id: project.id, path: project.absolutePath };
    this.projectCache.set(key, entry);
    return entry;
  }
}
