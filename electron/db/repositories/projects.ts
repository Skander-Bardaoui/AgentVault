import type { ProjectDto } from '../../channels';
import { PROJECT_SELECT, mapProjectRow, type ProjectRow } from '../mappers';
import type { NewProject, UpdateProject } from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

export class ProjectsRepository {
  private readonly byIdStatement: SqliteStatement<[string], ProjectRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.byIdStatement = db.prepare(`${PROJECT_SELECT} WHERE p.id = ?`);
  }

  list(): ProjectDto[] {
    const rows = this.db
      .prepare<[], ProjectRow>(
        `${PROJECT_SELECT} ORDER BY COALESCE(p.last_activity_at, p.updated_at) DESC, p.name ASC`,
      )
      .all();
    return rows.map(mapProjectRow);
  }

  getById(id: string): ProjectDto | null {
    const row = this.byIdStatement.get(id);
    return row ? mapProjectRow(row) : null;
  }

  /** Windows paths are case-insensitive, so project identity is too. */
  findByPath(absolutePath: string): ProjectDto | null {
    const row = this.db
      .prepare<[string], ProjectRow>(
        `${PROJECT_SELECT} WHERE p.absolute_path = ? COLLATE NOCASE`,
      )
      .get(absolutePath);
    return row ? mapProjectRow(row) : null;
  }

  touchActivity(id: string, at: string): void {
    this.db
      .prepare(
        `UPDATE projects SET
           last_activity_at = CASE
             WHEN last_activity_at IS NULL OR last_activity_at < ? THEN ?
             ELSE last_activity_at
           END,
           updated_at = CASE
             WHEN updated_at < ? THEN ?
             ELSE updated_at
           END
         WHERE id = ?`,
      )
      .run(at, at, at, at, id);
  }

  create(input: NewProject): ProjectDto {
    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO projects (id, name, absolute_path, created_at, updated_at, last_activity_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.absolutePath, now, now, input.lastActivityAt ?? null);
    return this.requireById(id);
  }

  /**
   * Inserts a project or updates the existing row with the same absolute path.
   * Keeps the original id so sessions keep pointing at one canonical project.
   */
  upsert(input: NewProject): ProjectDto {
    const id = newId();
    const now = nowIso();
    const row = this.db
      .prepare<[string, string, string, string, string, string | null], { id: string }>(
        `INSERT INTO projects (id, name, absolute_path, created_at, updated_at, last_activity_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(absolute_path) DO UPDATE SET
           name = excluded.name,
           updated_at = excluded.updated_at,
           last_activity_at = COALESCE(excluded.last_activity_at, projects.last_activity_at)
         RETURNING id`,
      )
      .get(id, input.name, input.absolutePath, now, now, input.lastActivityAt ?? null);
    return this.requireById(row!.id);
  }

  update(id: string, changes: UpdateProject): ProjectDto | null {
    if (!this.getById(id)) {
      return null;
    }
    const assignments: string[] = [];
    const params: unknown[] = [];
    if (changes.name !== undefined) {
      assignments.push('name = ?');
      params.push(changes.name);
    }
    if (changes.absolutePath !== undefined) {
      assignments.push('absolute_path = ?');
      params.push(changes.absolutePath);
    }
    if (changes.lastActivityAt !== undefined) {
      assignments.push('last_activity_at = ?');
      params.push(changes.lastActivityAt);
    }
    assignments.push('updated_at = ?');
    params.push(nowIso(), id);
    this.db
      .prepare(`UPDATE projects SET ${assignments.join(', ')} WHERE id = ?`)
      .run(...params);
    return this.getById(id);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  }

  private requireById(id: string): ProjectDto {
    const project = this.getById(id);
    if (!project) {
      throw new Error(`Project ${id} was not found after write`);
    }
    return project;
  }
}
