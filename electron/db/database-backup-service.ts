import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  DatabaseBackupCreateResultDto,
  DatabaseBackupDto,
  DatabaseIntegrityDto,
  DatabaseRestoreResultDto,
} from '../channels';
import type { DatabaseService } from './database';
import { AppError, NotFoundError, ValidationError } from './errors';
import { BACKUP_FILE_NAME } from './validation';

const STAGED_BACKUP_NAME = 'agentvault.restore.db';

type BackupKind = 'agentvault' | 'pre-restore';

function timestamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function detailOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}

/** Opens a database file read-only and runs SQLite's quick_check. */
export function checkDatabaseFileIntegrity(
  filePath: string,
): DatabaseIntegrityDto {
  let connection: Database.Database | null = null;
  try {
    connection = new Database(filePath, { readonly: true, fileMustExist: true });
    const rows = connection.pragma('quick_check') as Array<Record<string, unknown>>;
    const results = rows.map((row) => String(Object.values(row)[0] ?? ''));
    const detail = results.join('; ') || 'quick_check returned no rows';
    return { ok: results.length === 1 && detail.toLowerCase() === 'ok', detail };
  } catch (error) {
    return { ok: false, detail: detailOf(error) };
  } finally {
    connection?.close();
  }
}

/**
 * Creates consistent SQLite snapshots with VACUUM INTO and stages restores so
 * they are applied before the next database open. Nothing is ever overwritten:
 * every backup gets a unique name, and the live database is copied aside when a
 * staged restore is applied.
 */
export class DatabaseBackupService {
  constructor(
    private readonly db: DatabaseService,
    private readonly directory: string,
  ) {}

  get backupDirectory(): string {
    return this.directory;
  }

  createBackup(kind: BackupKind = 'agentvault'): DatabaseBackupCreateResultDto {
    fs.mkdirSync(this.directory, { recursive: true });
    const target = this.nextBackupPath(kind);
    this.db.connection.prepare('VACUUM INTO ?').run(target);
    const integrity = checkDatabaseFileIntegrity(target);
    if (!integrity.ok) {
      fs.rmSync(target, { force: true });
      throw new AppError('INTERNAL', 'The backup failed its integrity check.');
    }
    return { backup: this.describe(target), directory: this.directory };
  }

  listBackups(): DatabaseBackupDto[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.directory);
    } catch {
      return [];
    }
    return names
      .filter((name) => BACKUP_FILE_NAME.test(name))
      .map((name) => this.describe(path.join(this.directory, name)))
      .sort((left, right) => {
        if (left.createdAt !== right.createdAt) {
          return left.createdAt < right.createdAt ? 1 : -1;
        }
        return left.name < right.name ? 1 : -1;
      });
  }

  stageRestore(name: string): DatabaseRestoreResultDto {
    if (!BACKUP_FILE_NAME.test(name)) {
      throw new ValidationError('The selected backup name is invalid.');
    }
    const source = path.join(this.directory, name);
    if (!fs.existsSync(source)) {
      throw new NotFoundError('The selected backup no longer exists.');
    }
    const integrity = checkDatabaseFileIntegrity(source);
    if (!integrity.ok) {
      throw new ValidationError(
        'The selected backup failed its integrity check and was not staged.',
      );
    }

    const safety = this.createBackup('pre-restore');
    const stagedPath = DatabaseBackupService.stagedPath(this.db.filePath);
    const temporaryPath = `${stagedPath}.tmp`;
    fs.copyFileSync(source, temporaryPath);
    fs.rmSync(stagedPath, { force: true });
    fs.renameSync(temporaryPath, stagedPath);
    return {
      staged: true,
      restartRequired: true,
      safetyBackup: safety.backup.name,
    };
  }

  static stagedPath(dbPath: string): string {
    return path.join(path.dirname(dbPath), STAGED_BACKUP_NAME);
  }

  static hasPendingRestore(dbPath: string): boolean {
    return fs.existsSync(DatabaseBackupService.stagedPath(dbPath));
  }

  /**
   * Swaps a staged restore into place. Must run before the database is opened.
   * The previous database (plus WAL/SHM files) is moved into the backup folder.
   */
  static applyPendingRestore(
    dbPath: string,
    backupDirectory: string,
  ): { restored: boolean; detail: string } {
    const stagedPath = DatabaseBackupService.stagedPath(dbPath);
    if (!fs.existsSync(stagedPath)) {
      return { restored: false, detail: '' };
    }
    const integrity = checkDatabaseFileIntegrity(stagedPath);
    if (!integrity.ok) {
      const invalidPath = `${stagedPath}.invalid-${timestamp()}`;
      try {
        fs.renameSync(stagedPath, invalidPath);
      } catch {
        // The next start will retry the integrity check.
      }
      return {
        restored: false,
        detail: `Staged restore failed its integrity check (${integrity.detail}).`,
      };
    }

    fs.mkdirSync(backupDirectory, { recursive: true });
    const replacedBase = DatabaseBackupService.nextReplacedPath(backupDirectory);
    const moved: Array<[string, string]> = [];
    for (const suffix of ['', '-wal', '-shm']) {
      const from = `${dbPath}${suffix}`;
      if (!fs.existsSync(from)) continue;
      const to = `${replacedBase}${suffix}`;
      fs.renameSync(from, to);
      moved.push([from, to]);
    }

    try {
      fs.renameSync(stagedPath, dbPath);
    } catch (error) {
      for (const [from, to] of moved.reverse()) {
        try {
          fs.renameSync(to, from);
        } catch {
          // Best-effort rollback; the moved copy remains in the backup folder.
        }
      }
      return { restored: false, detail: detailOf(error) };
    }
    return { restored: true, detail: path.basename(replacedBase) };
  }

  private nextBackupPath(kind: BackupKind): string {
    const base = `${kind}-${timestamp()}`;
    for (let index = 1; index < 1000; index += 1) {
      const name = index === 1 ? `${base}.db` : `${base}-${index}.db`;
      const candidate = path.join(this.directory, name);
      if (!fs.existsSync(candidate)) {
        return candidate;
      }
    }
    throw new AppError('INTERNAL', 'Could not allocate a unique backup file name.');
  }

  private static nextReplacedPath(directory: string): string {
    const base = `replaced-${timestamp()}`;
    for (let index = 1; index < 1000; index += 1) {
      const name = index === 1 ? `${base}.db` : `${base}-${index}.db`;
      const candidate = path.join(directory, name);
      if (!fs.existsSync(candidate)) {
        return candidate;
      }
    }
    throw new AppError('INTERNAL', 'Could not allocate a unique database copy name.');
  }

  private describe(filePath: string): DatabaseBackupDto {
    const stats = fs.statSync(filePath);
    return {
      name: path.basename(filePath),
      sizeBytes: stats.size,
      createdAt: stats.mtime.toISOString(),
    };
  }
}
