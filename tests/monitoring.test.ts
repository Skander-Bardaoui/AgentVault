import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Stats } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { DatabaseService } from '../electron/db/database';
import type { FileChangeDto } from '../electron/channels';
import {
  DirectoryWatcherService,
  type WatchHandle,
  type WatchFactory,
} from '../electron/monitoring/directory-watcher-service';
import { FileEventProcessor, type ProcessedFileEvent } from '../electron/monitoring/file-event-processor';
import {
  GlobalMonitoringService,
  type GlobalMonitoringOptions,
} from '../electron/monitoring/global-monitoring-service';
import { MonitoringExclusionService } from '../electron/monitoring/monitoring-exclusion-service';
import { canonicalPath, pathKey } from '../electron/monitoring/paths';
import type { MonitoringConfiguration } from '../electron/monitoring/settings';

const WORKSPACE_TMP = path.join(process.cwd(), '.tmp-monitor-tests');

const openDbs: DatabaseService[] = [];
const openMonitors: GlobalMonitoringService[] = [];
const tempDirs: string[] = [];

function baseConfig(overrides: Partial<MonitoringConfiguration> = {}): MonitoringConfiguration {
  return {
    enabled: true,
    maxHashBytes: 5 * 1024 * 1024,
    excludedDirectories: [],
    excludedExtensions: [],
    globPatterns: [],
    redactSecrets: true,
    ...overrides,
  };
}

function createDb(filePath = ':memory:'): DatabaseService {
  const db = new DatabaseService(filePath);
  openDbs.push(db);
  return db;
}

function closeDb(db: DatabaseService): void {
  const index = openDbs.indexOf(db);
  if (index >= 0) {
    openDbs.splice(index, 1);
  }
  db.close();
}

function makeRoot(): string {
  fs.mkdirSync(WORKSPACE_TMP, { recursive: true });
  const dir = fs.mkdtempSync(path.join(WORKSPACE_TMP, 'run-'));
  tempDirs.push(dir);
  return canonicalPath(dir);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  read: () => T | Promise<T>,
  predicate: (value: T) => boolean,
  label: string,
  timeoutMs = 10_000,
): Promise<T> {
  const startedAt = Date.now();
  let last: T | undefined;
  for (;;) {
    last = await read();
    if (predicate(last)) {
      return last;
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}. Last value: ${JSON.stringify(last)}`);
    }
    await delay(40);
  }
}

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function changes(db: DatabaseService): FileChangeDto[] {
  return db.fileChanges.list({ limit: 500, offset: 0 });
}

async function startMonitoring(
  db: DatabaseService,
  root?: string,
  options: Partial<GlobalMonitoringOptions> = {},
): Promise<GlobalMonitoringService> {
  const monitor = new GlobalMonitoringService(db, {
    seedDefaults: false,
    debounceMs: 150,
    renameWindowMs: 300,
    awaitWriteFinish: false,
    restartBaseDelayMs: 30,
    maxRestartAttempts: 2,
    ...options,
  });
  openMonitors.push(monitor);
  await monitor.initialize();
  if (root) {
    await monitor.addDirectory(root);
    await monitor.waitUntilReady();
  }
  return monitor;
}

async function disposeMonitor(monitor: GlobalMonitoringService): Promise<void> {
  const index = openMonitors.indexOf(monitor);
  if (index >= 0) {
    openMonitors.splice(index, 1);
  }
  await monitor.dispose();
}

afterEach(async () => {
  while (openMonitors.length > 0) {
    await openMonitors.pop()?.dispose();
  }
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function fakeStats(ino: number, dev = 1, size = 10): Stats {
  return {
    size,
    mtimeMs: 1_000 + size,
    birthtimeMs: 500,
    ino,
    dev,
  } as Stats;
}

describe('FileEventProcessor', () => {
  function processor(
    overrides: { renameWindowMs?: number; recentTtlMs?: number } = {},
  ): { processor: FileEventProcessor; batches: ProcessedFileEvent[][] } {
    const exclusions = new MonitoringExclusionService(baseConfig());
    const batches: ProcessedFileEvent[][] = [];
    const instance = new FileEventProcessor({
      exclusions,
      sink: (events) => {
        batches.push(events);
      },
      debounceMs: 60_000,
      renameWindowMs: overrides.renameWindowMs ?? 80,
      recentTtlMs: overrides.recentTtlMs ?? 5_000,
    });
    return { processor: instance, batches };
  }

  it('coalesces a create followed by a change into a single created event', async () => {
    const { processor: instance, batches } = processor();
    const root = 'C:\\agentvault-test-root';
    const file = path.join(root, 'draft.ts');

    instance.handleRaw({ type: 'change', path: file, rootPath: root, stats: fakeStats(11), timestamp: new Date().toISOString() });
    instance.handleRaw({ type: 'add', path: file, rootPath: root, stats: fakeStats(11), timestamp: new Date().toISOString() });
    await instance.flushNow();

    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, 1);
    assert.equal(batches[0][0].operation, 'created');
    instance.dispose();
  });

  it('suppresses duplicate fingerprints inside the recent window', async () => {
    const { processor: instance, batches } = processor({ recentTtlMs: 1_000 });
    const root = 'C:\\agentvault-test-root';
    const file = path.join(root, 'queue.ts');
    const raw = {
      type: 'change' as const,
      path: file,
      rootPath: root,
      stats: fakeStats(12, 1, 20),
      timestamp: new Date().toISOString(),
    };

    instance.handleRaw(raw);
    await instance.flushNow();
    instance.handleRaw(raw);
    await instance.flushNow();
    instance.handleRaw({ ...raw, stats: fakeStats(12, 1, 21) });
    await instance.flushNow();

    assert.equal(batches.length, 2);
    assert.equal(batches[0][0].operation, 'modified');
    assert.equal(batches[1][0].operation, 'modified');
    assert.equal(batches[1][0].stats?.size, 21);
    instance.dispose();
  });

  it('correlates unlink plus add with the same identity into a rename', async () => {
    const { processor: instance, batches } = processor();
    const root = 'C:\\agentvault-test-root';
    const before = path.join(root, 'old-name.ts');
    const after = path.join(root, 'new-name.ts');
    const stats = fakeStats(21);

    instance.handleRaw({ type: 'add', path: before, rootPath: root, stats, timestamp: new Date().toISOString() });
    await instance.flushNow();
    instance.handleRaw({ type: 'unlink', path: before, rootPath: root, timestamp: new Date().toISOString() });
    instance.handleRaw({ type: 'add', path: after, rootPath: root, stats, timestamp: new Date().toISOString() });
    await instance.flushNow();

    const renamed = batches.flat().find((event) => event.operation === 'renamed');
    assert.ok(renamed);
    assert.equal(renamed.path, after);
    assert.equal(renamed.previousPath, before);
    instance.dispose();
  });

  it('correlates add then unlink with the same identity into a rename', async () => {
    const { processor: instance, batches } = processor();
    const root = 'C:\\agentvault-test-root';
    const before = path.join(root, 'draft.ts');
    const after = path.join(root, 'final.ts');
    const stats = fakeStats(22);

    instance.handleRaw({ type: 'add', path: before, rootPath: root, stats, timestamp: new Date().toISOString() });
    await instance.flushNow();
    instance.handleRaw({ type: 'add', path: after, rootPath: root, stats, timestamp: new Date().toISOString() });
    instance.handleRaw({ type: 'unlink', path: before, rootPath: root, timestamp: new Date().toISOString() });
    await instance.flushNow();

    const renamed = batches.flat().find((event) => event.operation === 'renamed');
    assert.ok(renamed);
    assert.equal(renamed.path, after);
    assert.equal(renamed.previousPath, before);
    instance.dispose();
  });

  it('emits a delete after the rename window and degrades cross-drive moves', async () => {
    const { processor: instance, batches } = processor({ renameWindowMs: 60 });
    const root = 'C:\\agentvault-test-root';
    const before = path.join(root, 'move-me.ts');
    const otherDrive = 'D:\\other-root\\move-me.ts';

    instance.handleRaw({ type: 'add', path: before, rootPath: root, stats: fakeStats(31, 1), timestamp: new Date().toISOString() });
    await instance.flushNow();
    instance.handleRaw({ type: 'unlink', path: before, rootPath: root, timestamp: new Date().toISOString() });
    instance.handleRaw({ type: 'add', path: otherDrive, rootPath: 'D:\\other-root', stats: fakeStats(31, 2), timestamp: new Date().toISOString() });

    await waitFor(
      () => batches.flat(),
      (events) =>
        events.some((event) => event.operation === 'created') &&
        events.some((event) => event.operation === 'deleted'),
      'cross-drive delete plus create',
    );
    assert.ok(batches.flat().every((event) => event.operation !== 'renamed'));
    instance.dispose();
  });

  it('counts directory events without queueing file changes', async () => {
    const { processor: instance, batches } = processor();
    const root = 'C:\\agentvault-test-root';
    instance.handleRaw({ type: 'addDir', path: path.join(root, 'src'), rootPath: root, timestamp: new Date().toISOString() });
    instance.handleRaw({ type: 'unlinkDir', path: path.join(root, 'src'), rootPath: root, timestamp: new Date().toISOString() });
    await instance.flushNow();

    assert.equal(instance.directoriesCreated, 1);
    assert.equal(instance.directoriesDeleted, 1);
    assert.equal(batches.length, 0);
    instance.dispose();
  });
});

class FakeWatcher implements WatchHandle {
  readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  closed = false;

  on(event: string, listener: (...args: unknown[]) => void): WatchHandle {
    const bucket = this.listeners.get(event) ?? [];
    bucket.push(listener);
    this.listeners.set(event, bucket);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(...args);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

describe('DirectoryWatcherService', () => {
  it('recovers from watcher errors with bounded restarts and reports status', async () => {
    const exclusions = new MonitoringExclusionService(baseConfig());
    const created: FakeWatcher[] = [];
    const factory: WatchFactory = () => {
      const watcher = new FakeWatcher();
      created.push(watcher);
      return watcher;
    };
    const events: Array<{ type: string; error?: string }> = [];
    const watchers = new DirectoryWatcherService({
      exclusions,
      onEvent: (event) => events.push({ type: event.type, error: event.error }),
      watchFactory: factory,
      restartBaseDelayMs: 25,
      maxRestartAttempts: 2,
      awaitWriteFinish: false,
    });

    watchers.addRoot('C:\\agentvault-watch-root');
    assert.equal(watchers.getStatuses()[0].status, 'starting');

    created[0].emit('ready');
    assert.equal(watchers.activeCount, 1);

    created[0].emit('error', new Error('EACCES'));
    assert.equal(watchers.getStatuses()[0].status, 'error');
    assert.ok(events.some((event) => event.type === 'error' && event.error === 'EACCES'));

    await waitFor(() => created.length, (count) => count === 2, 'first watcher restart');
    created[1].emit('ready');
    assert.equal(watchers.activeCount, 1);

    created[1].emit('error', new Error('EPERM'));
    await waitFor(() => created.length, (count) => count === 3, 'second watcher restart');
    created[2].emit('error', new Error('EBUSY'));
    await waitFor(() => created.length, (count) => count === 4, 'third watcher restart');
    created[3].emit('error', new Error('ENOENT'));
    await delay(200);
    assert.equal(created.length, 4);
    assert.equal(watchers.getStatuses()[0].status, 'error');

    await watchers.dispose();
    assert.equal(watchers.size, 0);
    assert.ok(created.every((watcher) => watcher.closed));
  });
});

describe('GlobalMonitoringService integration', () => {
  it('records file creation, modification and deletion with SHA-256 hashes', async () => {
    const db = createDb();
    const root = makeRoot();
    const monitor = await startMonitoring(db, root);
    const file = path.join(root, 'notes.txt');

    fs.writeFileSync(file, 'alpha');
    const created = await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(file) && row.operation === 'created'),
      'created event',
    );
    const createdRow = created.find((row) => row.filePath === canonicalPath(file)) as FileChangeDto;
    assert.equal(createdRow.newContentHash, sha256('alpha'));
    assert.equal(createdRow.oldContentHash, null);
    assert.equal(createdRow.changeSource, 'unknown');
    assert.equal(createdRow.sessionId, null);
    assert.equal(createdRow.promptId, null);

    fs.writeFileSync(file, 'beta');
    const modified = await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(file) && row.operation === 'modified'),
      'modified event',
    );
    const modifiedRow = modified.find(
      (row) => row.filePath === canonicalPath(file) && row.operation === 'modified',
    ) as FileChangeDto;
    assert.equal(modifiedRow.oldContentHash, sha256('alpha'));
    assert.equal(modifiedRow.newContentHash, sha256('beta'));

    fs.rmSync(file);
    const deleted = await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(file) && row.operation === 'deleted'),
      'deleted event',
    );
    const deletedRow = deleted.find((row) => row.operation === 'deleted') as FileChangeDto;
    assert.equal(deletedRow.oldContentHash, sha256('beta'));
    assert.equal(deletedRow.newContentHash, null);

    await disposeMonitor(monitor);
  });

  it('detects renames with the previous path preserved', async () => {
    const db = createDb();
    const root = makeRoot();
    const monitor = await startMonitoring(db, root);
    const before = path.join(root, 'draft.ts');
    const after = path.join(root, 'final.ts');

    fs.writeFileSync(before, 'export const value = 1;\n');
    await waitFor(
      () => changes(db),
      (rows) =>
        rows.some(
          (row) => row.filePath === canonicalPath(before) && row.operation === 'created',
        ),
      'created before rename',
    );

    fs.renameSync(before, after);
    const rows = await waitFor(
      () => changes(db),
      (list) => list.some((row) => row.filePath === canonicalPath(after) && row.operation === 'renamed'),
      'renamed event',
    );
    const renamed = rows.find((row) => row.operation === 'renamed') as FileChangeDto;
    assert.equal(renamed.previousFilePath, canonicalPath(before));
    assert.equal(renamed.newContentHash, sha256(fs.readFileSync(after)));
    await disposeMonitor(monitor);
  });

  it('monitors multiple roots independently', async () => {
    const db = createDb();
    const first = makeRoot();
    const second = makeRoot();
    const monitor = await startMonitoring(db, first);
    await monitor.addDirectory(second);
    await monitor.waitUntilReady();

    const firstFile = path.join(first, 'one.ts');
    const secondFile = path.join(second, 'two.ts');
    fs.writeFileSync(firstFile, 'one');
    fs.writeFileSync(secondFile, 'two');

    const rows = await waitFor(
      () => changes(db),
      (list) =>
        list.some((row) => row.filePath === canonicalPath(firstFile)) &&
        list.some((row) => row.filePath === canonicalPath(secondFile)),
      'events from both roots',
    );
    assert.equal(rows.filter((row) => row.filePath === canonicalPath(firstFile)).length, 1);
    assert.equal(rows.filter((row) => row.filePath === canonicalPath(secondFile)).length, 1);

    const status = monitor.getStatus();
    assert.equal(status.roots.length, 2);
    assert.equal(status.watchedDirectories, 2);
    await disposeMonitor(monitor);
  });

  it('applies built-in and custom exclusions plus hash limits', async () => {
    const db = createDb();
    db.settings.set('monitoring_max_hash_bytes', '1024');
    const root = makeRoot();
    const monitor = await startMonitoring(db, root);

    fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'hidden.ts'), 'ignored');
    fs.writeFileSync(path.join(root, 'debug.log'), 'ignored');
    fs.writeFileSync(path.join(root, 'picture.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(root, 'large.txt'), 'x'.repeat(2048));
    fs.writeFileSync(path.join(root, '.env'), 'SECRET=value');
    fs.writeFileSync(path.join(root, 'keep.ts'), 'export {};');

    await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(path.join(root, 'keep.ts'))),
      'kept file event',
    );
    await delay(250);

    const rows = changes(db);
    const paths = rows.map((row) => pathKey(row.filePath));
    assert.ok(!paths.some((entry) => entry.includes('/node_modules/')));
    assert.ok(!paths.some((entry) => entry.endsWith('/debug.log')));

    const binary = rows.find((row) => row.filePath === canonicalPath(path.join(root, 'picture.png')));
    assert.ok(binary);
    assert.equal(binary.newContentHash, null);

    const large = rows.find((row) => row.filePath === canonicalPath(path.join(root, 'large.txt')));
    assert.ok(large);
    assert.equal(large.newContentHash, null);

    const sensitive = rows.find((row) => row.filePath === canonicalPath(path.join(root, '.env')));
    assert.ok(sensitive);
    assert.equal(sensitive.newContentHash, null);

    await monitor.addExclusion('**/*.sketch');
    await monitor.waitUntilReady();
    fs.writeFileSync(path.join(root, 'design.sketch'), 'ignored by custom glob');
    fs.writeFileSync(path.join(root, 'after-restart.ts'), 'export {};');

    await waitFor(
      () => changes(db),
      (list) =>
        list.some((row) => row.filePath === canonicalPath(path.join(root, 'after-restart.ts'))),
      'event after exclusion reload',
    );
    await delay(200);
    assert.ok(
      !changes(db).some((row) =>
        pathKey(row.filePath).endsWith('/design.sketch'),
      ),
    );
    await disposeMonitor(monitor);
  });

  it('detects project roots and avoids duplicate project rows', async () => {
    const db = createDb();
    const root = makeRoot();
    const projectDir = path.join(root, 'myproj');
    fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'package.json'), '{"name":"myproj"}');
    const monitor = await startMonitoring(db, root);

    const first = path.join(projectDir, 'src', 'index.ts');
    const second = path.join(projectDir, 'src', 'second.ts');
    fs.writeFileSync(first, 'export const first = 1;');
    await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(first)),
      'project file event',
    );
    fs.writeFileSync(second, 'export const second = 2;');
    await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(second)),
      'second project file event',
    );

    await delay(150);
    const row = changes(db).find((change) => change.filePath === canonicalPath(first));
    assert.ok(row?.projectId);
    const project = db.projects.getById(row.projectId as string);
    assert.ok(project);
    assert.equal(pathKey(project.absolutePath), pathKey(projectDir));
    assert.ok(project.lastActivityAt);
    assert.equal(
      db.projects.list().filter((entry) => pathKey(entry.absolutePath) === pathKey(projectDir))
        .length,
      1,
    );

    const loose = path.join(root, 'loose.txt');
    fs.writeFileSync(loose, 'no project');
    const looseRow = await waitFor(
      () => changes(db).find((change) => change.filePath === canonicalPath(loose)),
      (value) => Boolean(value),
      'unowned file event',
    );
    assert.ok(looseRow?.projectId);
    const rootProject = db.projects.getById(looseRow.projectId as string);
    assert.ok(rootProject);
    assert.equal(pathKey(rootProject.absolutePath), pathKey(root));
    await disposeMonitor(monitor);
  });

  it('persists monitored roots and activity across a restart', async () => {
    fs.mkdirSync(WORKSPACE_TMP, { recursive: true });
    const dbDir = fs.mkdtempSync(path.join(WORKSPACE_TMP, 'db-'));
    tempDirs.push(dbDir);
    const dbPath = path.join(dbDir, 'agentvault.db');
    const root = makeRoot();
    const file = path.join(root, 'persist.ts');

    const firstDb = createDb(dbPath);
    const firstMonitor = await startMonitoring(firstDb, root);
    fs.writeFileSync(file, 'version one');
    await waitFor(
      () => changes(firstDb),
      (rows) => rows.some((row) => row.filePath === canonicalPath(file)),
      'first persisted event',
    );
    await disposeMonitor(firstMonitor);
    closeDb(firstDb);

    const reopened = createDb(dbPath);
    assert.equal(reopened.monitoredDirectories.list().length, 1);
    assert.ok(changes(reopened).some((row) => row.filePath === canonicalPath(file)));

    const secondMonitor = await startMonitoring(reopened);
    await secondMonitor.waitUntilReady();
    fs.writeFileSync(file, 'version two');
    await waitFor(
      () => changes(reopened),
      (rows) =>
        rows.some(
          (row) => row.filePath === canonicalPath(file) && row.operation === 'modified',
        ),
      'event after restart',
    );
    await disposeMonitor(secondMonitor);
  });

  it('rejects invalid, overlapping and removed roots', async () => {
    const db = createDb();
    const root = makeRoot();
    const monitor = await startMonitoring(db, root);
    fs.mkdirSync(path.join(root, 'sub'));

    await assert.rejects(() => monitor.addDirectory(path.join(root, 'sub')), /overlaps/);
    await assert.rejects(
      () => monitor.addDirectory(path.join(root, 'missing-folder')),
      /does not exist/,
    );
    await assert.rejects(
      () => monitor.addDirectory(path.parse(root).root),
      /whole drive|cannot|excluded/i,
    );

    const directory = monitor.listDirectories()[0];
    monitor.removeDirectory(directory.id);
    assert.equal(monitor.listDirectories().length, 0);

    const ignored = path.join(root, 'after-remove.ts');
    fs.writeFileSync(ignored, 'export {};');
    await delay(500);
    assert.ok(!changes(db).some((row) => row.filePath === canonicalPath(ignored)));
    await disposeMonitor(monitor);
  });

  it('stops and restarts watching on demand', async () => {
    const db = createDb();
    const root = makeRoot();
    const monitor = await startMonitoring(db, root);
    const file = path.join(root, 'toggle.ts');

    const stopped = await monitor.stop();
    assert.equal(stopped.status, 'disabled');
    assert.equal(stopped.enabled, false);
    fs.writeFileSync(file, 'ignored');
    await delay(400);
    assert.equal(changes(db).length, 0);

    const started = await monitor.start();
    assert.equal(started.enabled, true);
    await monitor.waitUntilReady();
    fs.writeFileSync(file, 'tracked');
    await waitFor(
      () => changes(db),
      (rows) => rows.some((row) => row.filePath === canonicalPath(file)),
      'event after restart',
    );
    await disposeMonitor(monitor);
  });
});
