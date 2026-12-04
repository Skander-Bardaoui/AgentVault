import type fs from 'node:fs';
import chokidar, { type FSWatcher, type WatchOptions } from 'chokidar';
import { canonicalPath, pathKey } from './paths';
import type { MonitoringExclusionService } from './monitoring-exclusion-service';

export type RawWatcherEventType = 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir' | 'error';

export interface RawWatcherEvent {
  type: RawWatcherEventType;
  path: string;
  rootPath: string;
  stats?: fs.Stats;
  timestamp: string;
  error?: string;
}

export type RootWatcherState = 'starting' | 'active' | 'error';

export interface RootWatcherStatus {
  path: string;
  status: RootWatcherState;
  error: string | null;
  restartAttempts: number;
}

export interface WatchHandle {
  on(event: string, listener: (...args: unknown[]) => void): WatchHandle;
  close(): Promise<void>;
}

export type WatchFactory = (root: string, options: WatchOptions) => WatchHandle;

export interface DirectoryWatcherOptions {
  exclusions: MonitoringExclusionService;
  onEvent: (event: RawWatcherEvent) => void;
  watchFactory?: WatchFactory;
  awaitWriteFinish?: boolean;
  restartBaseDelayMs?: number;
  maxRestartAttempts?: number;
}

interface RootEntry {
  root: string;
  key: string;
  watcher: WatchHandle | null;
  status: RootWatcherStatus;
  restartTimer: NodeJS.Timeout | null;
  readyWaiters: Array<() => void>;
}

export class DirectoryWatcherService {
  private readonly entries = new Map<string, RootEntry>();
  private readonly watchFactory: WatchFactory;
  private readonly restartBaseDelayMs: number;
  private readonly maxRestartAttempts: number;
  private readonly awaitWriteFinish: boolean;
  private disposed = false;

  constructor(private readonly options: DirectoryWatcherOptions) {
    this.watchFactory =
      options.watchFactory ??
      ((root, watchOptions) => chokidar.watch(root, watchOptions) as unknown as WatchHandle);
    this.restartBaseDelayMs = options.restartBaseDelayMs ?? 2000;
    this.maxRestartAttempts = options.maxRestartAttempts ?? 3;
    this.awaitWriteFinish = options.awaitWriteFinish ?? true;
  }

  async syncRoots(roots: string[]): Promise<void> {
    const desired = new Map<string, string>();
    for (const root of roots) {
      const canonical = canonicalPath(root);
      desired.set(pathKey(canonical), canonical);
    }
    for (const [key, entry] of this.entries) {
      if (!desired.has(key)) {
        this.removeRoot(entry.root);
      }
    }
    for (const root of desired.values()) {
      if (!this.entries.has(pathKey(root))) {
        this.addRoot(root);
      }
    }
  }

  addRoot(root: string): void {
    if (this.disposed) {
      return;
    }
    const canonical = canonicalPath(root);
    const key = pathKey(canonical);
    if (this.entries.has(key)) {
      return;
    }
    const entry: RootEntry = {
      root: canonical,
      key,
      watcher: null,
      status: { path: canonical, status: 'starting', error: null, restartAttempts: 0 },
      restartTimer: null,
      readyWaiters: [],
    };
    this.entries.set(key, entry);
    this.createWatcher(entry);
  }

  removeRoot(root: string): void {
    const entry = this.entries.get(pathKey(root));
    if (!entry) {
      return;
    }
    this.entries.delete(entry.key);
    if (entry.restartTimer) {
      clearTimeout(entry.restartTimer);
    }
    const watcher = entry.watcher;
    entry.watcher = null;
    if (watcher) {
      void watcher.close().catch(() => undefined);
    }
    this.resolveReadyWaiters(entry);
  }

  getStatuses(): RootWatcherStatus[] {
    return [...this.entries.values()].map((entry) => ({ ...entry.status }));
  }

  get activeCount(): number {
    return [...this.entries.values()].filter((entry) => entry.status.status === 'active').length;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Rebuilds every watcher so updated ignore rules take effect. */
  restartAll(): void {
    if (this.disposed) {
      return;
    }
    for (const entry of this.entries.values()) {
      if (entry.restartTimer) {
        clearTimeout(entry.restartTimer);
        entry.restartTimer = null;
      }
      const previous = entry.watcher;
      entry.watcher = null;
      if (previous) {
        void previous.close().catch(() => undefined);
      }
      entry.status = {
        path: entry.root,
        status: 'starting',
        error: null,
        restartAttempts: 0,
      };
      this.createWatcher(entry);
    }
  }

  /** Resolves when every configured root has emitted ready (or failed). */
  async waitForReady(timeoutMs = 5000): Promise<void> {
    const pending = [...this.entries.values()].filter(
      (entry) => entry.status.status === 'starting',
    );
    if (pending.length === 0) {
      return;
    }
    await Promise.race([
      Promise.all(
        pending.map(
          (entry) =>
            new Promise<void>((resolve) => {
              entry.readyWaiters.push(resolve);
            }),
        ),
      ),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const closers: Array<Promise<void>> = [];
    for (const entry of this.entries.values()) {
      if (entry.restartTimer) {
        clearTimeout(entry.restartTimer);
      }
      this.resolveReadyWaiters(entry);
      if (entry.watcher) {
        closers.push(entry.watcher.close().catch(() => undefined));
        entry.watcher = null;
      }
    }
    this.entries.clear();
    await Promise.all(closers);
  }

  private createWatcher(entry: RootEntry): void {
    const watchOptions: WatchOptions = {
      persistent: true,
      ignoreInitial: true,
      followSymlinks: false,
      disableGlobbing: true,
      atomic: true,
      alwaysStat: true,
      awaitWriteFinish: this.awaitWriteFinish
        ? { stabilityThreshold: 250, pollInterval: 50 }
        : false,
      ignored: (candidate: string, stats?: fs.Stats) => {
        const isDirectory = stats ? stats.isDirectory() : !/\.[^\\/]+$/.test(candidate);
        return this.options.exclusions.isExcluded(candidate, isDirectory, entry.root);
      },
    };

    let watcher: WatchHandle;
    try {
      watcher = this.watchFactory(entry.root, watchOptions);
    } catch (error) {
      this.handleError(entry, error);
      return;
    }
    entry.watcher = watcher;

    watcher
      .on('ready', () => {
        entry.status = { path: entry.root, status: 'active', error: null, restartAttempts: 0 };
        this.resolveReadyWaiters(entry);
      })
      .on('add', (filePath: unknown, stats?: unknown) => {
        this.emit(entry, 'add', String(filePath), stats as fs.Stats | undefined);
      })
      .on('change', (filePath: unknown, stats?: unknown) => {
        this.emit(entry, 'change', String(filePath), stats as fs.Stats | undefined);
      })
      .on('unlink', (filePath: unknown) => {
        this.emit(entry, 'unlink', String(filePath), undefined);
      })
      .on('addDir', (filePath: unknown) => {
        this.emit(entry, 'addDir', String(filePath), undefined);
      })
      .on('unlinkDir', (filePath: unknown) => {
        this.emit(entry, 'unlinkDir', String(filePath), undefined);
      })
      .on('error', (error: unknown) => {
        this.handleError(entry, error);
      });
  }

  private emit(
    entry: RootEntry,
    type: RawWatcherEventType,
    filePath: string,
    stats?: fs.Stats,
  ): void {
    if (this.disposed) {
      return;
    }
    this.options.onEvent({
      type,
      path: canonicalPath(filePath),
      rootPath: entry.root,
      stats,
      timestamp: new Date().toISOString(),
    });
  }

  private handleError(entry: RootEntry, error: unknown): void {
    if (this.disposed || !this.entries.has(entry.key)) {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    entry.status = {
      path: entry.root,
      status: 'error',
      error: message,
      restartAttempts: entry.status.restartAttempts,
    };
    this.options.onEvent({
      type: 'error',
      path: entry.root,
      rootPath: entry.root,
      timestamp: new Date().toISOString(),
      error: message,
    });
    this.resolveReadyWaiters(entry);
    this.scheduleRestart(entry);
  }

  private scheduleRestart(entry: RootEntry): void {
    if (
      this.disposed ||
      !this.entries.has(entry.key) ||
      entry.restartTimer ||
      entry.status.restartAttempts >= this.maxRestartAttempts
    ) {
      return;
    }
    entry.status.restartAttempts += 1;
    const delay = this.restartBaseDelayMs * entry.status.restartAttempts;
    entry.restartTimer = setTimeout(() => {
      entry.restartTimer = null;
      if (this.disposed || !this.entries.has(entry.key)) {
        return;
      }
      const previous = entry.watcher;
      entry.watcher = null;
      if (previous) {
        void previous.close().catch(() => undefined);
      }
      entry.status = {
        path: entry.root,
        status: 'starting',
        error: null,
        restartAttempts: entry.status.restartAttempts,
      };
      this.createWatcher(entry);
    }, delay);
  }

  private resolveReadyWaiters(entry: RootEntry): void {
    const waiters = entry.readyWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }
}
