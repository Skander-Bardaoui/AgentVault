import type {
  SearchResultsDto,
  SessionDeltaDto,
  SessionDetailsDto,
  SessionDto,
  SessionStatus,
} from '../../channels';
import { SESSION_SELECT, mapSessionRow, type SessionRow } from '../mappers';
import type { NewSession, SessionFilters } from '../models';
import { loadSessionPrompts } from '../prompt-loader';
import { likePattern, placeholders } from '../sql';
import { newId, nowIso } from '../time';
import { withTransaction } from '../transaction';
import type { SqliteDatabase, SqliteStatement } from '../types';

interface PromptSearchRow {
  prompt_id: string;
  session_id: string;
  session_title: string;
  sequence_number: number;
  prompt_text: string;
  response_text: string | null;
  prompt_match: number;
  sent_at: string;
}

function responsePreview(text: string | null, query: string): string | null {
  if (!text) return null;
  const normalized = text.toLowerCase();
  const index = normalized.indexOf(query.toLowerCase());
  if (index < 0) {
    return text.length > 240 ? `${text.slice(0, 240)}…` : text;
  }
  const start = Math.max(0, index - 100);
  const end = Math.min(text.length, index + query.length + 220);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export class SessionsRepository {
  private readonly byIdStatement: SqliteStatement<[string], SessionRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.byIdStatement = db.prepare(`${SESSION_SELECT} WHERE s.id = ?`);
  }

  list(filters: SessionFilters): SessionDto[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.projectId) {
      conditions.push('s.project_id = ?');
      params.push(filters.projectId);
    }
    if (filters.agentIds && filters.agentIds.length > 0) {
      conditions.push(`s.agent_id IN (${placeholders(filters.agentIds.length)})`);
      params.push(...filters.agentIds);
    }
    if (filters.since) {
      // Long-running sessions must stay visible in "Last 24h"-style ranges when
      // their latest prompt or response is recent, even if they started earlier.
      conditions.push(`COALESCE(
        (SELECT MAX(COALESCE(spr.completed_at, spr.response_started_at, spr.sent_at))
         FROM prompts spr WHERE spr.session_id = s.id),
        s.started_at
      ) >= ?`);
      params.push(filters.since);
    }
    if (filters.search) {
      const pattern = likePattern(filters.search);
      conditions.push(
        `(s.title LIKE ? ESCAPE '\\'
          OR s.working_directory LIKE ? ESCAPE '\\'
          OR IFNULL(a.name, '') LIKE ? ESCAPE '\\'
          OR IFNULL(p.name, '') LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM prompts spr
                     WHERE spr.session_id = s.id
                       AND (spr.prompt_text LIKE ? ESCAPE '\\'
                            OR IFNULL(spr.response_text, '') LIKE ? ESCAPE '\\')))`,
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(filters.limit, filters.offset);

    return this.db
      .prepare<unknown[], SessionRow>(
        `${SESSION_SELECT} ${where}
         ORDER BY last_activity_at DESC, s.started_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params)
      .map(mapSessionRow);
  }

  getById(id: string): SessionDto | null {
    const row = this.byIdStatement.get(id);
    return row ? mapSessionRow(row) : null;
  }

  getDetails(id: string): SessionDetailsDto | null {
    const session = this.getById(id);
    if (!session) {
      return null;
    }
    const prompts = withTransaction(this.db, () => loadSessionPrompts(this.db, id));
    return { session, prompts };
  }

  /**
   * Returns only the prompts that changed since `cursor`. A null cursor (or a
   * change set covering half the session) returns the full prompt list with
   * `reset` so callers replace rather than merge. Writes to the database are
   * serialized on the main thread, so every row committed before this call is
   * either visible or carries a timestamp strictly below the new cursor.
   */
  getDelta(id: string, cursor: string | null): SessionDeltaDto | null {
    const session = this.getById(id);
    if (!session) {
      return null;
    }
    if (!cursor) {
      const prompts = withTransaction(this.db, () => loadSessionPrompts(this.db, id));
      return { session, prompts, reset: true, syncedAt: nowIso() };
    }

    const rows = this.db
      .prepare<unknown[], { prompt_id: string | null }>(
        `SELECT prompt_id FROM file_change_attributions
           WHERE session_id = ? AND prompt_id IS NOT NULL AND updated_at >= ?
         UNION
         SELECT prompt_id FROM prompt_file_candidates
           WHERE session_id = ? AND created_at >= ?
         UNION
         SELECT prompt_id FROM conversation_events
           WHERE session_id = ? AND prompt_id IS NOT NULL AND received_at >= ?
         UNION
         SELECT prompt_id FROM code_symbol_changes
           WHERE session_id = ? AND prompt_id IS NOT NULL AND analyzed_at >= ?
         UNION
         SELECT prompt_id FROM prompt_execution_contexts
           WHERE session_id = ? AND updated_at >= ?
         UNION
         SELECT COALESCE(fc.prompt_id, fca.prompt_id) AS prompt_id
           FROM file_snapshots fs
           JOIN file_changes fc ON fc.id = fs.file_change_id
           LEFT JOIN file_change_attributions fca ON fca.file_change_id = fc.id
           WHERE fc.session_id = ? AND fs.captured_at >= ?
         UNION
         SELECT COALESCE(fc.prompt_id, fca.prompt_id) AS prompt_id
           FROM file_changes fc
           LEFT JOIN file_change_attributions fca ON fca.file_change_id = fc.id
           WHERE fc.session_id = ? AND fc.timestamp >= ?
         UNION
         SELECT id AS prompt_id FROM prompts
           WHERE session_id = ? AND updated_at >= ?`,
      )
      .all(
        id, cursor,
        id, cursor,
        id, cursor,
        id, cursor,
        id, cursor,
        id, cursor,
        id, cursor,
        id, cursor,
      );

    const dirty = new Set<string>();
    for (const row of rows) {
      if (row.prompt_id) dirty.add(row.prompt_id);
    }
    const syncedAt = nowIso();
    if (dirty.size === 0) {
      return { session, prompts: [], reset: false, syncedAt };
    }

    const total =
      this.db
        .prepare<[string], { total: number }>(
          `SELECT COUNT(*) AS total FROM prompts WHERE session_id = ?`,
        )
        .get(id)?.total ?? 0;
    if (total === 0 || dirty.size * 2 >= total) {
      const prompts = withTransaction(this.db, () => loadSessionPrompts(this.db, id));
      return { session, prompts, reset: true, syncedAt };
    }

    const prompts = withTransaction(this.db, () =>
      loadSessionPrompts(this.db, id, [...dirty]),
    );
    return { session, prompts, reset: false, syncedAt };
  }

  findByExternal(agentId: string, externalSessionId: string): SessionDto | null {
    const row = this.db
      .prepare<[string, string], SessionRow>(
        `${SESSION_SELECT} WHERE s.agent_id = ? AND s.external_session_id = ?`,
      )
      .get(agentId, externalSessionId);
    return row ? mapSessionRow(row) : null;
  }

  create(input: NewSession): SessionDto {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO sessions
           (id, project_id, agent_id, agent_instance_id, external_session_id, title,
            working_directory, started_at, ended_at, status, capture_source,
            capture_completeness, last_captured_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId ?? null,
        input.agentId ?? null,
        input.agentInstanceId ?? null,
        input.externalSessionId ?? null,
        input.title,
        input.workingDirectory,
        input.startedAt ?? nowIso(),
        input.endedAt ?? null,
        input.status ?? 'active',
        input.captureSource ?? 'none',
        input.captureCompleteness ?? 'unknown',
        input.lastCapturedAt ?? null,
        nowIso(),
      );
    return this.requireById(id);
  }

  updateStatus(id: string, status: SessionStatus, endedAt?: string | null): boolean {
    const params: unknown[] = [status];
    let sql = 'UPDATE sessions SET status = ?';
    if (endedAt !== undefined) {
      sql += ', ended_at = ?';
      params.push(endedAt);
    }
    sql += ' WHERE id = ?';
    params.push(id);
    return this.db.prepare(sql).run(...params).changes > 0;
  }

  updateCapture(
    id: string,
    changes: {
      title?: string;
      workingDirectory?: string;
      projectId?: string | null;
      agentInstanceId?: string | null;
      captureSource?: 'none' | 'session_log' | 'plugin_spool';
      captureCompleteness?: 'unknown' | 'none' | 'partial' | 'complete';
      lastCapturedAt?: string | null;
      status?: SessionStatus;
      endedAt?: string | null;
    },
  ): boolean {
    const assignments: string[] = [];
    const params: unknown[] = [];
    const columns = {
      title: 'title',
      workingDirectory: 'working_directory',
      projectId: 'project_id',
      agentInstanceId: 'agent_instance_id',
      captureSource: 'capture_source',
      captureCompleteness: 'capture_completeness',
      lastCapturedAt: 'last_captured_at',
      status: 'status',
      endedAt: 'ended_at',
    } as const;
    for (const [key, column] of Object.entries(columns)) {
      const value = changes[key as keyof typeof changes];
      if (value !== undefined) {
        assignments.push(`${column} = ?`);
        params.push(value);
      }
    }
    if (assignments.length === 0) return false;
    params.push(id);
    return (
      this.db.prepare(`UPDATE sessions SET ${assignments.join(', ')} WHERE id = ?`).run(...params)
        .changes > 0
    );
  }

  markCapturedSessionsIdle(): number {
    return this.db
      .prepare(
        `UPDATE sessions SET status = 'idle'
         WHERE status = 'active' AND capture_source != 'none'`,
      )
      .run().changes;
  }

  idleCapturedSessions(activeCutoff: string): number {
    return this.db
      .prepare(
        `UPDATE sessions SET status = 'idle'
         WHERE status = 'active'
           AND capture_source != 'none'
           AND COALESCE(last_captured_at, started_at) < ?`,
      )
      .run(activeCutoff).changes;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  /** Searches session metadata plus prompt and response content with pagination. */
  search(query: string, limit: number, offset = 0): SearchResultsDto {
    const pattern = likePattern(query);

    const sessions = this.db
      .prepare<[string, string, string, number], SessionRow>(
        `${SESSION_SELECT}
         WHERE (s.title LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM prompts spr
                      WHERE spr.session_id = s.id
                        AND (spr.prompt_text LIKE ? ESCAPE '\\'
                             OR IFNULL(spr.response_text, '') LIKE ? ESCAPE '\\')))
         ORDER BY last_activity_at DESC
         LIMIT ?`,
      )
      .all(pattern, pattern, pattern, limit)
      .map(mapSessionRow);

    const totalSessions =
      this.db
        .prepare<[string, string, string], { total: number }>(
          `SELECT COUNT(*) AS total FROM sessions s
           WHERE (s.title LIKE ? ESCAPE '\\'
             OR EXISTS (SELECT 1 FROM prompts spr
                        WHERE spr.session_id = s.id
                          AND (spr.prompt_text LIKE ? ESCAPE '\\'
                               OR IFNULL(spr.response_text, '') LIKE ? ESCAPE '\\')))`,
        )
        .get(pattern, pattern, pattern)?.total ?? 0;

    const promptRows = this.db
      .prepare<[string, string, string, number, number], PromptSearchRow>(
        `SELECT pr.id AS prompt_id, pr.session_id, s.title AS session_title,
                pr.sequence_number, pr.prompt_text, pr.response_text,
                CASE WHEN pr.prompt_text LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END AS prompt_match,
                pr.sent_at
         FROM prompts pr
         JOIN sessions s ON s.id = pr.session_id
         WHERE pr.prompt_text LIKE ? ESCAPE '\\'
            OR IFNULL(pr.response_text, '') LIKE ? ESCAPE '\\'
         ORDER BY pr.sent_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(pattern, pattern, pattern, limit, offset);

    const prompts = promptRows.map((row) => ({
      promptId: row.prompt_id,
      sessionId: row.session_id,
      sessionTitle: row.session_title,
      sequenceNumber: row.sequence_number,
      promptText: row.prompt_text,
      responseTextPreview: responsePreview(row.response_text, query),
      matchField: row.prompt_match === 1 ? ('prompt' as const) : ('response' as const),
      sentAt: row.sent_at,
    }));

    const totalPrompts =
      this.db
        .prepare<[string, string], { total: number }>(
          `SELECT COUNT(*) AS total FROM prompts pr
           WHERE pr.prompt_text LIKE ? ESCAPE '\\'
              OR IFNULL(pr.response_text, '') LIKE ? ESCAPE '\\'`,
        )
        .get(pattern, pattern)?.total ?? 0;

    return {
      sessions,
      prompts,
      totalSessions,
      totalPrompts,
      offset,
      limit,
      hasMore: offset + prompts.length < totalPrompts,
    };
  }

  private requireById(id: string): SessionDto {
    const session = this.getById(id);
    if (!session) {
      throw new Error(`Session ${id} was not found after write`);
    }
    return session;
  }
}
