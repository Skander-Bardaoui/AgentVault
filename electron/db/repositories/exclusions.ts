import type { ExclusionDto, ExclusionType } from '../../channels';
import { newId, nowIso } from '../time';
import { withTransaction } from '../transaction';
import type { SqliteDatabase, SqliteStatement } from '../types';

interface ExclusionRow {
  id: string;
  path: string;
  exclusion_type: string;
  created_at: string;
}

export class ExclusionsRepository {
  private readonly listStatement: SqliteStatement<[], ExclusionRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.listStatement = db.prepare(
      'SELECT id, path, exclusion_type, created_at FROM monitoring_exclusions ORDER BY created_at ASC, path ASC',
    );
  }

  list(): ExclusionDto[] {
    return this.listStatement.all().map((row) => ({
      id: row.id,
      path: row.path,
      exclusionType: row.exclusion_type as ExclusionType,
      createdAt: row.created_at,
    }));
  }

  add(path: string, exclusionType: ExclusionType = 'glob'): ExclusionDto {
    const trimmed = path.trim();
    const existing = this.db
      .prepare<[string], ExclusionRow>(
        `SELECT id, path, exclusion_type, created_at FROM monitoring_exclusions
         WHERE path = ? COLLATE NOCASE`,
      )
      .get(trimmed);
    if (existing) {
      return {
        id: existing.id,
        path: existing.path,
        exclusionType: existing.exclusion_type as ExclusionType,
        createdAt: existing.created_at,
      };
    }
    const id = newId();
    const createdAt = nowIso();
    this.db
      .prepare(
        'INSERT INTO monitoring_exclusions (id, path, exclusion_type, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(id, trimmed, exclusionType, createdAt);
    return { id, path: trimmed, exclusionType, createdAt };
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM monitoring_exclusions WHERE id = ?').run(id).changes > 0;
  }

  /** Atomically replaces the exclusion list; duplicates are ignored. */
  replaceAll(patterns: string[], exclusionType: ExclusionType = 'glob'): ExclusionDto[] {
    const insert = this.db.prepare(
      'INSERT INTO monitoring_exclusions (id, path, exclusion_type, created_at) VALUES (?, ?, ?, ?)',
    );
    withTransaction(this.db, () => {
      this.db.prepare('DELETE FROM monitoring_exclusions').run();
      const seen = new Set<string>();
      const createdAt = nowIso();
      for (const pattern of patterns) {
        const path = pattern.trim();
        if (!path || seen.has(path)) {
          continue;
        }
        seen.add(path);
        insert.run(newId(), path, exclusionType, createdAt);
      }
    });
    return this.list();
  }

  count(): number {
    const row = this.db
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM monitoring_exclusions')
      .get();
    return row?.count ?? 0;
  }
}
