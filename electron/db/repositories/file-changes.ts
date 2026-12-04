import type { ChangeSource, FileChangeDto } from '../../channels';
import { FILE_CHANGE_SELECT, mapFileChangeRow, type FileChangeRow } from '../mappers';
import type { FileChangeFilters, NewFileChange, PersistedFileChange } from '../models';
import { likePattern } from '../sql';
import { newId, nowIso } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

export class FileChangesRepository {
  private readonly byIdStatement: SqliteStatement<[string], FileChangeRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.byIdStatement = db.prepare(`${FILE_CHANGE_SELECT} WHERE fc.id = ?`);
  }

  list(filters: FileChangeFilters): FileChangeDto[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.operation) {
      conditions.push('fc.operation = ?');
      params.push(filters.operation);
    }
    if (filters.source) {
      conditions.push('fc.change_source = ?');
      params.push(filters.source);
    }
    if (filters.projectId) {
      conditions.push('fc.project_id = ?');
      params.push(filters.projectId);
    }
    if (filters.sessionId) {
      conditions.push('fc.session_id = ?');
      params.push(filters.sessionId);
    }
    if (filters.promptId) {
      conditions.push('COALESCE(fc.prompt_id, fca.prompt_id) = ?');
      params.push(filters.promptId);
    }
    if (filters.search) {
      conditions.push(`fc.file_path LIKE ? ESCAPE '\\'`);
      params.push(likePattern(filters.search));
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(filters.limit, filters.offset);

    return this.db
      .prepare<unknown[], FileChangeRow>(
        `${FILE_CHANGE_SELECT} ${where} ORDER BY fc.timestamp DESC LIMIT ? OFFSET ?`,
      )
      .all(...params)
      .map(mapFileChangeRow);
  }

  getById(id: string): FileChangeDto | null {
    const row = this.byIdStatement.get(id);
    return row ? mapFileChangeRow(row) : null;
  }

  create(input: NewFileChange): FileChangeDto {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO file_changes
           (id, session_id, prompt_id, project_id, file_path, previous_file_path, operation,
            change_source, old_content_hash, new_content_hash, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId ?? null,
        input.promptId ?? null,
        input.projectId ?? null,
        input.filePath,
        input.previousFilePath ?? null,
        input.operation,
        input.changeSource ?? 'unknown',
        input.oldContentHash ?? null,
        input.newContentHash ?? null,
        input.timestamp ?? nowIso(),
      );
    return this.requireById(id);
  }

  /** Inserts a batch of watcher events in a single prepared-statement loop. */
  insertMany(inputs: NewFileChange[]): PersistedFileChange[] {
    if (inputs.length === 0) {
      return [];
    }
    const statement = this.db.prepare(
      `INSERT INTO file_changes
         (id, session_id, prompt_id, project_id, file_path, previous_file_path, operation,
          change_source, old_content_hash, new_content_hash, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const fallbackTimestamp = nowIso();
    const inserted: PersistedFileChange[] = [];
    for (const input of inputs) {
      const id = newId();
      const timestamp = input.timestamp ?? fallbackTimestamp;
      const changeSource = input.changeSource ?? 'unknown';
      statement.run(
        id,
        input.sessionId ?? null,
        input.promptId ?? null,
        input.projectId ?? null,
        input.filePath,
        input.previousFilePath ?? null,
        input.operation,
        changeSource,
        input.oldContentHash ?? null,
        input.newContentHash ?? null,
        timestamp,
      );
      inserted.push({
        id,
        sessionId: input.sessionId ?? null,
        promptId: input.promptId ?? null,
        projectId: input.projectId ?? null,
        filePath: input.filePath,
        previousFilePath: input.previousFilePath ?? null,
        operation: input.operation,
        changeSource,
        oldContentHash: input.oldContentHash ?? null,
        newContentHash: input.newContentHash ?? null,
        timestamp,
      });
    }
    return inserted;
  }

  setAssociation(
    id: string,
    sessionId: string | null,
    promptId: string | null,
    changeSource?: ChangeSource,
  ): boolean {
    const assignments = ['session_id = ?', 'prompt_id = ?'];
    const params: unknown[] = [sessionId, promptId];
    if (changeSource) {
      assignments.push('change_source = ?');
      params.push(changeSource);
    }
    params.push(id);
    return (
      this.db
        .prepare(`UPDATE file_changes SET ${assignments.join(', ')} WHERE id = ?`)
        .run(...params).changes > 0
    );
  }

  listRecentByPath(
    filePath: string,
    fromIso: string,
    toIso: string,
    limit = 50,
  ): PersistedFileChange[] {
    return this.db
      .prepare<
        [string, string, string, string, number],
        {
          id: string;
          session_id: string | null;
          prompt_id: string | null;
          project_id: string | null;
          file_path: string;
          previous_file_path: string | null;
          operation: string;
          change_source: string;
          old_content_hash: string | null;
          new_content_hash: string | null;
          timestamp: string;
        }
      >(
        `SELECT id, session_id, prompt_id, project_id, file_path, previous_file_path,
                operation, change_source, old_content_hash, new_content_hash, timestamp
         FROM file_changes
         WHERE (file_path = ? OR previous_file_path = ?)
           AND timestamp >= ? AND timestamp <= ?
         ORDER BY timestamp DESC
         LIMIT ?`,
      )
      .all(filePath, filePath, fromIso, toIso, limit)
      .map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        promptId: row.prompt_id,
        projectId: row.project_id,
        filePath: row.file_path,
        previousFilePath: row.previous_file_path,
        operation: row.operation as PersistedFileChange['operation'],
        changeSource: row.change_source as PersistedFileChange['changeSource'],
        oldContentHash: row.old_content_hash,
        newContentHash: row.new_content_hash,
        timestamp: row.timestamp,
      }));
  }

  /** Most recent stored hash for a path, used as the "before" hash on delete. */
  latestHashForPath(filePath: string): string | null {
    const row = this.db
      .prepare<[string], { new_content_hash: string | null }>(
        `SELECT new_content_hash FROM file_changes
         WHERE file_path = ? AND new_content_hash IS NOT NULL
         ORDER BY timestamp DESC LIMIT 1`,
      )
      .get(filePath);
    return row?.new_content_hash ?? null;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM file_changes WHERE id = ?').run(id).changes > 0;
  }

  private requireById(id: string): FileChangeDto {
    const change = this.getById(id);
    if (!change) {
      throw new Error(`File change ${id} was not found after write`);
    }
    return change;
  }
}
