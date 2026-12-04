import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { DatabaseService } from '../electron/db/database';
import {
  DatabaseBackupService,
  checkDatabaseFileIntegrity,
} from '../electron/db/database-backup-service';
import { parseRestoreBackupRequest } from '../electron/db/validation';
import { FileSnapshotService } from '../electron/correlation/file-snapshot-service';
import { CodeAnalysisService } from '../electron/codeintel/code-analysis-service';

const TEST_ROOT = path.join(process.cwd(), '.reliability-test-data');
const open: DatabaseService[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  while (open.length > 0) open.pop()?.close();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function tempDir(label: string): string {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEST_ROOT, `agentvault-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function createVault(label: string) {
  const root = tempDir(label);
  const dbPath = path.join(root, 'database', 'agentvault.db');
  const db = new DatabaseService(dbPath);
  open.push(db);
  const backupDirectory = path.join(root, 'backups');
  return { root, db, dbPath, backupDirectory, backups: new DatabaseBackupService(db, backupDirectory) };
}

function seedProject(db: DatabaseService, name: string) {
  return db.projects.create({
    name,
    absolutePath: path.join(TEST_ROOT, name),
  });
}

describe('Phase 9 database reliability', () => {
  it('creates integrity-checked backups without overwriting earlier files', () => {
    const { db, dbPath, backupDirectory, backups } = createVault('backup');
    seedProject(db, 'first-project');

    const first = backups.createBackup();
    const second = backups.createBackup();

    assert.notEqual(first.backup.name, second.backup.name);
    assert.match(first.backup.name, /^agentvault-\d{8}-\d{6}(?:-\d+)?\.db$/);
    assert.ok(fs.existsSync(path.join(backupDirectory, first.backup.name)));
    assert.ok(fs.existsSync(path.join(backupDirectory, second.backup.name)));
    assert.equal(checkDatabaseFileIntegrity(path.join(backupDirectory, first.backup.name)).ok, true);
    assert.equal(first.directory, backupDirectory);
    assert.ok(first.backup.sizeBytes > 0);
    assert.ok(fs.existsSync(dbPath));

    const listed = backups.listBackups();
    assert.equal(listed.length, 2);
    fs.writeFileSync(path.join(backupDirectory, 'notes.txt'), 'ignored');
    fs.writeFileSync(path.join(backupDirectory, 'agentvault-evil.db'), 'ignored');
    assert.equal(backups.listBackups().length, 2);
  });

  it('reports SQLite integrity for healthy databases and corrupt files', () => {
    const { db } = createVault('integrity');
    seedProject(db, 'healthy');
    const healthy = db.integrityCheck();
    assert.equal(healthy.ok, true);
    assert.equal(healthy.detail.toLowerCase(), 'ok');

    const corrupt = path.join(tempDir('corrupt'), 'broken.db');
    fs.writeFileSync(corrupt, 'this is not a sqlite database');
    const result = checkDatabaseFileIntegrity(corrupt);
    assert.equal(result.ok, false);
    assert.ok(result.detail.length > 0);
  });

  it('rejects unsafe or malformed restore names', () => {
    assert.deepEqual(parseRestoreBackupRequest({ name: 'agentvault-20260102-030405.db' }), {
      name: 'agentvault-20260102-030405.db',
    });
    assert.deepEqual(parseRestoreBackupRequest({ name: 'pre-restore-20260102-030405-2.db' }), {
      name: 'pre-restore-20260102-030405-2.db',
    });

    for (const name of [
      '../agentvault.db',
      'C:\\Windows\\agentvault.db',
      'agentvault.db',
      'agentvault-2026-01-02.db',
      'agentvault-20260102-030405.db.bak',
      'pre-restore-20260102-030405.exe',
      '',
    ]) {
      assert.throws(() => parseRestoreBackupRequest({ name }), /valid backup file name/);
    }
    assert.throws(() => parseRestoreBackupRequest({ name: 42 }), /must be a string/);
  });

  it('refuses to stage a corrupt backup and leaves no staged file', () => {
    const { dbPath, backupDirectory, backups } = createVault('corrupt-stage');
    fs.mkdirSync(backupDirectory, { recursive: true });
    const corruptName = 'agentvault-20200101-000000.db';
    fs.writeFileSync(path.join(backupDirectory, corruptName), 'not a database');

    assert.throws(() => backups.stageRestore(corruptName), /integrity check/);
    assert.equal(DatabaseBackupService.hasPendingRestore(dbPath), false);
  });

  it('stages a restore and applies it on the next open, keeping the replaced vault', () => {
    const { root, db, dbPath, backupDirectory, backups } = createVault('restore');
    seedProject(db, 'kept-project');
    const created = backups.createBackup();
    seedProject(db, 'later-project');
    assert.equal(db.projects.list().length, 2);

    const staged = backups.stageRestore(created.backup.name);
    assert.equal(staged.staged, true);
    assert.equal(staged.restartRequired, true);
    assert.ok(staged.safetyBackup);
    assert.equal(DatabaseBackupService.hasPendingRestore(dbPath), true);

    db.close();
    const applied = DatabaseBackupService.applyPendingRestore(dbPath, backupDirectory);
    assert.equal(applied.restored, true);
    assert.equal(DatabaseBackupService.hasPendingRestore(dbPath), false);

    const reopened = new DatabaseService(dbPath);
    open.push(reopened);
    const names = reopened.projects.list().map((project) => project.name);
    assert.deepEqual(names, ['kept-project']);

    const replaced = fs
      .readdirSync(backupDirectory)
      .filter((name) => name.startsWith('replaced-'));
    assert.equal(replaced.length, 1);
    assert.ok(fs.statSync(path.join(backupDirectory, replaced[0])).size > 0);
    assert.ok(fs.existsSync(path.join(root, 'database')));
  });

  it('is a no-op when nothing is staged', () => {
    const { dbPath, backupDirectory } = createVault('noop');
    const result = DatabaseBackupService.applyPendingRestore(dbPath, backupDirectory);
    assert.deepEqual(result, { restored: false, detail: '' });
  });

  it('persists a large burst of file changes quickly and keeps statistics correct', () => {
    const { db } = createVault('burst');
    const now = new Date().toISOString();
    const started = Date.now();
    db.fileChanges.insertMany(
      Array.from({ length: 1000 }, (_, index) => ({
        filePath: path.join(TEST_ROOT, `burst-${index}.ts`),
        operation: index % 3 === 0 ? ('modified' as const) : ('created' as const),
        oldContentHash: index % 3 === 0 ? 'a'.repeat(64) : null,
        newContentHash: 'b'.repeat(64),
        timestamp: now,
      })),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 5000, `bulk insert took ${elapsed}ms`);
    const stats = db.stats.dashboard();
    assert.equal(stats.totalFileChanges, 1000);
  });

  it('skips oversized code files instead of parsing them', async () => {
    const { root, db } = createVault('oversized');
    db.settings.set('analysis.max_file_bytes', '128');
    const snapshotRoot = path.join(root, 'correlation');
    const service = new CodeAnalysisService(db, {
      snapshotRootDirectory: snapshotRoot,
      useWorker: false,
    });
    try {
      const project = path.join(root, 'project');
      fs.mkdirSync(project, { recursive: true });
      const file = path.join(project, 'big.ts');
      fs.writeFileSync(file, 'export const value = 1;\n'.repeat(200));
      const change = db.fileChanges.insertMany([
        {
          filePath: file,
          operation: 'created',
          oldContentHash: null,
          newContentHash: 'a'.repeat(64),
          timestamp: new Date().toISOString(),
        },
      ])[0];
      const snapshots = new FileSnapshotService(db, {
        rootDirectory: snapshotRoot,
        maxBytes: 128,
      });
      snapshots.captureForChange(change);

      const analysis = await service.analyzeChange(change);
      assert.equal(analysis?.status, 'skipped');
      assert.doesNotMatch(analysis?.detail ?? '', /undefined/);
    } finally {
      service.dispose();
    }
  });
});
