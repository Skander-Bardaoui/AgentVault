import type { Stats } from 'node:fs';
import type { FileOperation } from '../channels';
import type { MonitoringExclusionService } from './monitoring-exclusion-service';
import { canonicalPath, pathKey } from './paths';
import type { RawWatcherEvent } from './directory-watcher-service';

export interface ProcessedFileEvent {
  path: string;
  previousPath?: string;
  operation: FileOperation;
  timestamp: string;
  rootPath: string;
  stats?: StatsSnapshot;
}

export interface StatsSnapshot {
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
  ino: number;
  dev: number;
}

export type FileEventSink = (events: ProcessedFileEvent[]) => Promise<void> | void;

export interface FileEventProcessorOptions {
  exclusions: MonitoringExclusionService;
  sink: FileEventSink;
  debounceMs?: number;
  renameWindowMs?: number;
  recentTtlMs?: number;
}

interface PendingEvent {
  path: string;
  previousPath?: string;
  operation: FileOperation;
  timestamp: string;
  rootPath: string;
  stats?: StatsSnapshot;
}

interface Tombstone {
  path: string;
  key: string;
  stats: StatsSnapshot;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

interface PendingAdd {
  key: string;
  timer: NodeJS.Timeout;
}

const MAX_LAST_STATS = 10000;
const MAX_RECENT = 5000;
const MAX_PENDING = 500;

function snapshot(stats: Stats | undefined): StatsSnapshot | undefined {
  if (!stats) {
    return undefined;
  }
  return {
    size: stats.size,
    mtimeMs: stats.mtimeMs,
    birthtimeMs: stats.birthtimeMs,
    ino: Number(stats.ino),
    dev: Number(stats.dev),
  };
}

function identityOf(stats: StatsSnapshot | undefined): string | null {
  if (!stats) {
    return null;
  }
  if (stats.ino > 0) {
    return `i:${stats.dev}:${stats.ino}`;
  }
  if (stats.birthtimeMs > 0) {
    return `b:${stats.size}:${Math.round(stats.birthtimeMs)}`;
  }
  return null;
}

export class FileEventProcessor {
  private readonly pending = new Map<string, PendingEvent>();
  private readonly lastStats = new Map<string, StatsSnapshot>();
  private readonly tombstones = new Map<string, Tombstone>();
  private readonly pendingAdds = new Map<string, PendingAdd>();
  private readonly recent = new Map<string, number>();
  private readonly debounceMs: number;
  private readonly renameWindowMs: number;
  private readonly recentTtlMs: number;
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private disposed = false;

  directoriesCreated = 0;
  directoriesDeleted = 0;

  constructor(private readonly options: FileEventProcessorOptions) {
    this.debounceMs = options.debounceMs ?? 300;
    this.renameWindowMs = options.renameWindowMs ?? 1500;
    this.recentTtlMs = options.recentTtlMs ?? 5000;
  }

  handleRaw(event: RawWatcherEvent): void {
    if (this.disposed) {
      return;
    }
    if (event.type === 'error') {
      return;
    }
    if (event.type === 'addDir') {
      this.directoriesCreated += 1;
      return;
    }
    if (event.type === 'unlinkDir') {
      this.directoriesDeleted += 1;
      return;
    }

    const filePath = canonicalPath(event.path);
    const key = pathKey(filePath);
    if (this.options.exclusions.isExcluded(filePath, false, event.rootPath)) {
      return;
    }

    if (event.type === 'unlink') {
      this.handleUnlink(key, filePath, event.rootPath);
      return;
    }

    const stats = snapshot(event.stats);
    const previous = this.lastStats.get(key);
    this.rememberStats(key, stats ?? previous);

    if (event.type === 'add') {
      this.handleAdd(key, filePath, event.rootPath, stats);
    } else {
      this.queue({
        path: filePath,
        operation: 'modified',
        timestamp: event.timestamp,
        rootPath: event.rootPath,
        stats,
      });
      this.scheduleFlush();
    }
  }

  async flushNow(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    if (this.pending.size === 0) {
      return;
    }

    const batch = [...this.pending.values()];
    this.pending.clear();
    const now = Date.now();
    const fresh = batch.filter((event) => {
      const previous = this.recent.get(this.fingerprint(event));
      return previous === undefined || previous + this.recentTtlMs < now;
    });
    for (const event of fresh) {
      this.recent.set(this.fingerprint(event), now);
      this.releasePendingAddsForKey(pathKey(event.path));
    }
    this.pruneRecent(now);

    this.flushing = (async () => {
      if (fresh.length > 0) {
        await this.options.sink(
          fresh.map((event) => ({
            path: event.path,
            previousPath: event.previousPath,
            operation: event.operation,
            timestamp: event.timestamp,
            rootPath: event.rootPath,
            stats: event.stats,
          })),
        );
      }
    })().finally(() => {
      this.flushing = null;
      if (this.flushAgain || this.pending.size > 0) {
        this.flushAgain = false;
        this.scheduleFlush(0);
      }
    });
    return this.flushing;
  }

  dispose(): void {
    this.disposed = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    for (const tombstone of this.tombstones.values()) {
      clearTimeout(tombstone.timer);
    }
    this.tombstones.clear();
    for (const pendingAdd of this.pendingAdds.values()) {
      clearTimeout(pendingAdd.timer);
    }
    this.pendingAdds.clear();
    this.pending.clear();
    this.lastStats.clear();
    this.recent.clear();
  }

  private handleAdd(
    key: string,
    filePath: string,
    rootPath: string,
    stats: StatsSnapshot | undefined,
  ): void {
    const identity = identityOf(stats);
    const tombstone = identity ? this.tombstones.get(identity) : undefined;
    if (tombstone && tombstone.expiresAt > Date.now()) {
      clearTimeout(tombstone.timer);
      this.tombstones.delete(identity as string);
      if (identity) {
        this.clearPendingAdd(identity);
      }
      if (tombstone.key === key) {
        this.queue({
          path: filePath,
          operation: 'modified',
          timestamp: new Date().toISOString(),
          rootPath,
          stats,
        });
      } else {
        this.pending.delete(tombstone.key);
        this.queue({
          path: filePath,
          previousPath: tombstone.path,
          operation: 'renamed',
          timestamp: new Date().toISOString(),
          rootPath,
          stats,
        });
      }
      this.scheduleFlush(0);
      return;
    }

    this.queue({
      path: filePath,
      operation: 'created',
      timestamp: new Date().toISOString(),
      rootPath,
      stats,
    });
    this.rememberPendingAdd(identity, key);
    this.scheduleFlush();
  }

  private handleUnlink(key: string, filePath: string, rootPath: string): void {
    const stats = this.lastStats.get(key);
    this.lastStats.delete(key);
    const identity = identityOf(stats);
    if (!identity || !stats) {
      this.queue({
        path: filePath,
        operation: 'deleted',
        timestamp: new Date().toISOString(),
        rootPath,
        stats,
      });
      this.scheduleFlush();
      return;
    }

    const existing = this.tombstones.get(identity);
    if (existing) {
      clearTimeout(existing.timer);
      this.tombstones.delete(identity);
    }

    const pendingAdd = this.pendingAdds.get(identity);
    if (pendingAdd && pendingAdd.key !== key) {
      const pendingEvent = this.pending.get(pendingAdd.key);
      if (pendingEvent?.operation === 'created') {
        this.clearPendingAdd(identity);
        this.pending.set(pendingAdd.key, {
          ...pendingEvent,
          operation: 'renamed',
          previousPath: filePath,
          timestamp: new Date().toISOString(),
        });
        this.scheduleFlush(0);
        return;
      }
    }

    const tombstone: Tombstone = {
      path: filePath,
      key,
      stats,
      expiresAt: Date.now() + this.renameWindowMs,
      timer: setTimeout(() => {
        this.tombstones.delete(identity);
        if (this.disposed) {
          return;
        }
        this.queue({
          path: filePath,
          operation: 'deleted',
          timestamp: new Date().toISOString(),
          rootPath,
          stats,
        });
        this.scheduleFlush(0);
      }, this.renameWindowMs),
    };
    if (typeof tombstone.timer.unref === 'function') {
      tombstone.timer.unref();
    }
    this.tombstones.set(identity, tombstone);
  }

  private rememberPendingAdd(identity: string | null, key: string): void {
    if (!identity) {
      return;
    }
    this.clearPendingAdd(identity);
    const timer = setTimeout(() => {
      this.clearPendingAdd(identity);
    }, this.renameWindowMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.pendingAdds.set(identity, { key, timer });
  }

  private clearPendingAdd(identity: string): void {
    const pendingAdd = this.pendingAdds.get(identity);
    if (!pendingAdd) {
      return;
    }
    clearTimeout(pendingAdd.timer);
    this.pendingAdds.delete(identity);
  }

  private releasePendingAddsForKey(key: string): void {
    for (const [identity, pendingAdd] of this.pendingAdds) {
      if (pendingAdd.key === key) {
        this.clearPendingAdd(identity);
      }
    }
  }

  private queue(event: PendingEvent): void {
    const key = pathKey(event.path);
    const existing = this.pending.get(key);
    let operation = event.operation;
    let previousPath = event.previousPath ?? existing?.previousPath;
    if (existing) {
      if (event.operation === 'deleted') {
        operation = 'deleted';
        previousPath = existing.previousPath;
      } else if (existing.operation === 'created' && event.operation === 'modified') {
        operation = 'created';
        previousPath = existing.previousPath;
      } else if (existing.operation === 'deleted' && event.operation === 'modified') {
        operation = 'modified';
        previousPath = existing.previousPath;
      } else if (existing.operation === 'renamed') {
        operation = 'renamed';
        previousPath = existing.previousPath;
      }
    }
    this.pending.set(key, { ...event, operation, previousPath });
    if (this.pending.size >= MAX_PENDING) {
      this.scheduleFlush(0);
    }
  }

  private scheduleFlush(delay = this.debounceMs): void {
    if (this.disposed) {
      return;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushNow().catch(() => undefined);
    }, delay);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  private rememberStats(key: string, stats: StatsSnapshot | undefined): void {
    if (!stats) {
      return;
    }
    this.lastStats.delete(key);
    this.lastStats.set(key, stats);
    while (this.lastStats.size > MAX_LAST_STATS) {
      const oldest = this.lastStats.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.lastStats.delete(oldest);
    }
  }

  private fingerprint(event: PendingEvent): string {
    const stats = event.stats
      ? `${event.stats.size}:${Math.round(event.stats.mtimeMs)}`
      : 'nostats';
    return [
      event.operation,
      pathKey(event.path),
      event.previousPath ? pathKey(event.previousPath) : '',
      stats,
    ].join('|');
  }

  private pruneRecent(now: number): void {
    for (const [key, timestamp] of this.recent) {
      if (timestamp + this.recentTtlMs < now) {
        this.recent.delete(key);
      }
    }
    while (this.recent.size > MAX_RECENT) {
      const oldest = this.recent.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.recent.delete(oldest);
    }
  }
}
