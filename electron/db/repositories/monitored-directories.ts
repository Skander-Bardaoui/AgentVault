import type { MonitoredDirectoryDto } from '../../channels';
import { newId, nowIso } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

interface MonitoredDirectoryRow {
  id: string;
  path: string;
  added_at: string;
}

function mapRow(row: MonitoredDirectoryRow): MonitoredDirectoryDto {
  return { id: row.id, path: row.path, addedAt: row.added_at };
}

export class MonitoredDirectoriesRepository {
  private readonly listStatement: SqliteStatement<[], MonitoredDirectoryRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.listStatement = db.prepare(
      'SELECT id, path, added_at FROM monitored_directories ORDER BY added_at ASC, path ASC',
    );
  }

  list(): MonitoredDirectoryDto[] {
    return this.listStatement.all().map(mapRow);
  }

  getById(id: string): MonitoredDirectoryDto | null {
    const row = this.db
      .prepare<[string], MonitoredDirectoryRow>(
        'SELECT id, path, added_at FROM monitored_directories WHERE id = ?',
      )
      .get(id);
    return row ? mapRow(row) : null;
  }

  findByPath(path: string): MonitoredDirectoryDto | null {
    const row = this.db
      .prepare<[string], MonitoredDirectoryRow>(
        'SELECT id, path, added_at FROM monitored_directories WHERE path = ? COLLATE NOCASE',
      )
      .get(path);
    return row ? mapRow(row) : null;
  }

  add(path: string): MonitoredDirectoryDto {
    const existing = this.findByPath(path);
    if (existing) {
      return existing;
    }
    const id = newId();
    const addedAt = nowIso();
    this.db
      .prepare('INSERT INTO monitored_directories (id, path, added_at) VALUES (?, ?, ?)')
      .run(id, path, addedAt);
    return { id, path, addedAt };
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM monitored_directories WHERE id = ?').run(id).changes > 0;
  }

  count(): number {
    const row = this.db
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM monitored_directories')
      .get();
    return row?.count ?? 0;
  }
}
