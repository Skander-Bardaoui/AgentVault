import type {
  PromptExecutionContextDto,
  PromptExecutionContextStatus,
} from '../../channels';
import type { NewPromptExecutionContext } from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase } from '../types';

interface ContextRow {
  id: string;
  prompt_id: string;
  session_id: string;
  agent_instance_id: string | null;
  working_directory: string;
  project_id: string | null;
  status: string;
  started_at: string;
  response_completed_at: string | null;
  closed_at: string | null;
}

export interface CorrelatableContext {
  id: string;
  promptId: string;
  sessionId: string;
  agentInstanceId: string | null;
  workingDirectory: string;
  projectId: string | null;
  projectPath: string | null;
  status: PromptExecutionContextStatus;
  startedAt: string;
  responseCompletedAt: string | null;
  closedAt: string | null;
  promptStatus: string;
  promptCompletedAt: string | null;
}

interface CorrelatableRow extends ContextRow {
  project_path: string | null;
  prompt_status: string;
  prompt_completed_at: string | null;
}

function durationBetween(start: string, end: string | null, now: number): number | null {
  const started = Date.parse(start);
  if (!Number.isFinite(started)) return null;
  const finished = end ? Date.parse(end) : now;
  if (!Number.isFinite(finished)) return null;
  return Math.max(0, finished - started);
}

function mapContext(row: ContextRow, now: number): PromptExecutionContextDto {
  return {
    id: row.id,
    promptId: row.prompt_id,
    sessionId: row.session_id,
    agentInstanceId: row.agent_instance_id,
    workingDirectory: row.working_directory,
    projectId: row.project_id,
    status: row.status as PromptExecutionContextStatus,
    startedAt: row.started_at,
    responseCompletedAt: row.response_completed_at,
    closedAt: row.closed_at,
    durationMs: durationBetween(row.started_at, row.closed_at, now),
  };
}

const CONTEXT_SELECT = `
SELECT id, prompt_id, session_id, agent_instance_id, working_directory, project_id,
       status, started_at, response_completed_at, closed_at
FROM prompt_execution_contexts
`;

export class PromptExecutionContextsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByPrompt(promptId: string, now = Date.now()): PromptExecutionContextDto | null {
    const row = this.db
      .prepare<[string], ContextRow>(`${CONTEXT_SELECT} WHERE prompt_id = ?`)
      .get(promptId);
    return row ? mapContext(row, now) : null;
  }

  listBySession(sessionId: string, now = Date.now()): PromptExecutionContextDto[] {
    return this.db
      .prepare<[string], ContextRow>(
        `${CONTEXT_SELECT} WHERE session_id = ? ORDER BY started_at ASC`,
      )
      .all(sessionId)
      .map((row) => mapContext(row, now));
  }

  create(input: NewPromptExecutionContext): PromptExecutionContextDto {
    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO prompt_execution_contexts
           (id, prompt_id, session_id, agent_instance_id, working_directory, project_id,
            status, started_at, response_completed_at, closed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(prompt_id) DO NOTHING`,
      )
      .run(
        id,
        input.promptId,
        input.sessionId,
        input.agentInstanceId ?? null,
        input.workingDirectory,
        input.projectId ?? null,
        input.status,
        input.startedAt,
        input.responseCompletedAt ?? null,
        input.closedAt ?? null,
        now,
        now,
      );
    const existing = this.db
      .prepare<[string], ContextRow>(`${CONTEXT_SELECT} WHERE prompt_id = ?`)
      .get(input.promptId);
    if (!existing) {
      throw new Error(`Prompt execution context for ${input.promptId} was not stored`);
    }
    return mapContext(existing, Date.now());
  }

  close(
    promptId: string,
    status: 'completed' | 'interrupted',
    closedAt: string,
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE prompt_execution_contexts
           SET status = ?, closed_at = COALESCE(closed_at, ?), response_completed_at =
             CASE WHEN ? = 'completed' THEN COALESCE(response_completed_at, ?)
                  ELSE response_completed_at END,
             updated_at = ?
           WHERE prompt_id = ?`,
        )
        .run(status, closedAt, status, closedAt, nowIso(), promptId).changes > 0
    );
  }

  interruptSession(sessionId: string, closedAt: string): number {
    return this.db
      .prepare(
        `UPDATE prompt_execution_contexts
         SET status = 'interrupted', closed_at = COALESCE(closed_at, ?), updated_at = ?
         WHERE session_id = ? AND status = 'active'`,
      )
      .run(closedAt, nowIso(), sessionId).changes;
  }

  /** Reopens interrupted/active contexts after a restart using prompt state. */
  recover(now = Date.now()): number {
    const nowText = new Date(now).toISOString();
    return this.db
      .prepare(
        `UPDATE prompt_execution_contexts
         SET status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM prompts pr
                 WHERE pr.id = prompt_execution_contexts.prompt_id AND pr.status = 'completed'
               ) THEN 'completed'
               ELSE 'interrupted'
             END,
             closed_at = COALESCE(
               (SELECT pr.completed_at FROM prompts pr
                WHERE pr.id = prompt_execution_contexts.prompt_id),
               closed_at,
               ?
             ),
             updated_at = ?
         WHERE status = 'active'`,
      )
      .run(nowText, nowText).changes;
  }

  sweep(now = Date.now(), staleAfterMs = 30 * 60 * 1000): number {
    const nowText = new Date(now).toISOString();
    const staleText = new Date(now - staleAfterMs).toISOString();
    return this.db
      .prepare(
        `UPDATE prompt_execution_contexts
         SET status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM prompts pr
                 WHERE pr.id = prompt_execution_contexts.prompt_id
                   AND pr.status = 'completed'
               ) THEN 'completed'
               ELSE 'interrupted'
             END,
             closed_at = COALESCE(
               (SELECT pr.completed_at FROM prompts pr
                WHERE pr.id = prompt_execution_contexts.prompt_id),
               started_at
             ),
             updated_at = ?
         WHERE status = 'active'
           AND (
             EXISTS (
               SELECT 1 FROM prompts pr
               WHERE pr.id = prompt_execution_contexts.prompt_id
                 AND (pr.status = 'completed' OR pr.completed_at IS NOT NULL)
             )
             OR started_at < ?
           )`,
      )
      .run(nowText, staleText).changes;
  }

  listOverlapping(start: string, end: string, now = Date.now()): CorrelatableContext[] {
    return this.db
      .prepare<[string, string, string], CorrelatableRow>(
        `SELECT c.id, c.prompt_id, c.session_id, c.agent_instance_id, c.working_directory,
                c.project_id, c.status, c.started_at, c.response_completed_at, c.closed_at,
                p.absolute_path AS project_path,
                pr.status AS prompt_status, pr.completed_at AS prompt_completed_at
         FROM prompt_execution_contexts c
         JOIN prompts pr ON pr.id = c.prompt_id
         LEFT JOIN projects p ON p.id = COALESCE(c.project_id, (
           SELECT s.project_id FROM sessions s WHERE s.id = c.session_id
         ))
         WHERE c.started_at <= ?
           AND COALESCE(c.closed_at, ?) >= ?
         ORDER BY c.started_at ASC
         LIMIT 50`,
      )
      .all(end, new Date(now).toISOString(), start)
      .map((row) => ({
        id: row.id,
        promptId: row.prompt_id,
        sessionId: row.session_id,
        agentInstanceId: row.agent_instance_id,
        workingDirectory: row.working_directory,
        projectId: row.project_id,
        projectPath: row.project_path,
        status: row.status as PromptExecutionContextStatus,
        startedAt: row.started_at,
        responseCompletedAt: row.response_completed_at,
        closedAt: row.closed_at,
        promptStatus: row.prompt_status,
        promptCompletedAt: row.prompt_completed_at,
      }));
  }
}
