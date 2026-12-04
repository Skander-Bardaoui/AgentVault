import type { Database as SqliteDatabase } from 'better-sqlite3';

/**
 * Runs `work` inside an immediate SQLite transaction. better-sqlite3 commits on
 * return and rolls back when `work` throws. Nested calls use savepoints.
 */
export function withTransaction<T>(db: SqliteDatabase, work: () => T): T {
  return db.transaction(work)();
}
