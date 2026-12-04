import { nowIso } from '../time';
import { withTransaction } from '../transaction';
import type { SqliteDatabase, SqliteStatement } from '../types';

interface SettingRow {
  key: string;
  value: string;
}

export class SettingsRepository {
  private readonly allStatement: SqliteStatement<[], SettingRow>;
  private readonly getStatement: SqliteStatement<[string], SettingRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.allStatement = db.prepare('SELECT key, value FROM app_settings ORDER BY key ASC');
    this.getStatement = db.prepare('SELECT key, value FROM app_settings WHERE key = ?');
  }

  getAll(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const row of this.allStatement.all()) {
      result[row.key] = row.value;
    }
    return result;
  }

  get(key: string): string | null {
    return this.getStatement.get(key)?.value ?? null;
  }

  set(key: string, value: string): void {
    this.upsert(key, value, nowIso());
  }

  /** Writes all entries atomically. */
  setMany(entries: Array<{ key: string; value: string }>): void {
    const upsert = this.db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    withTransaction(this.db, () => {
      const updatedAt = nowIso();
      for (const entry of entries) {
        upsert.run(entry.key, entry.value, updatedAt);
      }
    });
  }

  delete(key: string): boolean {
    return this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key).changes > 0;
  }

  private upsert(key: string, value: string, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, updatedAt);
  }
}
