import type {
  CaptureCompleteness,
  CaptureSource,
  PromptDto,
  PromptStatus,
} from '../../channels';
import type { NewPrompt } from '../models';
import { loadSessionPrompts, type PromptRow } from '../prompt-loader';
import { newId, nowIso } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

export interface UpdatePrompt {
  responseText?: string | null;
  status?: PromptStatus;
  responseStartedAt?: string | null;
  completedAt?: string | null;
  toolEventCount?: number;
  captureSource?: CaptureSource;
  captureCompleteness?: CaptureCompleteness;
}

const PROMPT_COLUMNS = `id, session_id, external_prompt_id, prompt_text, response_text,
  sequence_number, status, sent_at, response_started_at, completed_at, tool_event_count,
  capture_source, capture_completeness`;

export class PromptsRepository {
  private readonly rowStatement: SqliteStatement<[string], PromptRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.rowStatement = db.prepare(
      `SELECT ${PROMPT_COLUMNS} FROM prompts WHERE id = ?`,
    );
  }

  listBySession(sessionId: string): PromptDto[] {
    return loadSessionPrompts(this.db, sessionId);
  }

  getById(id: string): PromptDto | null {
    const row = this.rowStatement.get(id);
    if (!row) {
      return null;
    }
    return loadSessionPrompts(this.db, row.session_id).find((prompt) => prompt.id === id) ?? null;
  }

  findByExternal(sessionId: string, externalPromptId: string): PromptDto | null {
    const row = this.db
      .prepare<[string, string], PromptRow>(
        `SELECT ${PROMPT_COLUMNS} FROM prompts
         WHERE session_id = ? AND external_prompt_id = ?`,
      )
      .get(sessionId, externalPromptId);
    if (!row) return null;
    return this.getById(row.id);
  }

  nextSequence(sessionId: string): number {
    const row = this.db
      .prepare<[string], { next: number }>(
        `SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next FROM prompts WHERE session_id = ?`,
      )
      .get(sessionId);
    return row?.next ?? 1;
  }

  create(input: NewPrompt): PromptDto {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO prompts
           (id, session_id, external_prompt_id, prompt_text, response_text, sequence_number,
            status, sent_at, response_started_at, completed_at, tool_event_count,
            capture_source, capture_completeness)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.externalPromptId ?? null,
        input.promptText,
        input.responseText ?? null,
        input.sequenceNumber,
        input.status ?? 'completed',
        input.sentAt ?? nowIso(),
        input.responseStartedAt ?? null,
        input.completedAt ?? null,
        input.toolEventCount ?? 0,
        input.captureSource ?? 'none',
        input.captureCompleteness ?? 'unknown',
      );
    return this.requireById(id);
  }

  update(id: string, changes: UpdatePrompt): PromptDto | null {
    if (!this.rowStatement.get(id)) {
      return null;
    }
    const assignments: string[] = [];
    const params: unknown[] = [];
    if (changes.responseText !== undefined) {
      assignments.push('response_text = ?');
      params.push(changes.responseText);
    }
    if (changes.status !== undefined) {
      assignments.push('status = ?');
      params.push(changes.status);
    }
    if (changes.responseStartedAt !== undefined) {
      assignments.push('response_started_at = ?');
      params.push(changes.responseStartedAt);
    }
    if (changes.completedAt !== undefined) {
      assignments.push('completed_at = ?');
      params.push(changes.completedAt);
    }
    if (changes.toolEventCount !== undefined) {
      assignments.push('tool_event_count = ?');
      params.push(changes.toolEventCount);
    }
    if (changes.captureSource !== undefined) {
      assignments.push('capture_source = ?');
      params.push(changes.captureSource);
    }
    if (changes.captureCompleteness !== undefined) {
      assignments.push('capture_completeness = ?');
      params.push(changes.captureCompleteness);
    }
    if (assignments.length > 0) {
      params.push(id);
      this.db.prepare(`UPDATE prompts SET ${assignments.join(', ')} WHERE id = ?`).run(...params);
    }
    return this.getById(id);
  }

  incrementToolEvents(id: string): void {
    this.db
      .prepare('UPDATE prompts SET tool_event_count = tool_event_count + 1 WHERE id = ?')
      .run(id);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM prompts WHERE id = ?').run(id).changes > 0;
  }

  private requireById(id: string): PromptDto {
    const prompt = this.getById(id);
    if (!prompt) {
      throw new Error(`Prompt ${id} was not found after write`);
    }
    return prompt;
  }
}
