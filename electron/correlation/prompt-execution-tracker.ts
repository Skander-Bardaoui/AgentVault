import type { PromptExecutionContextDto } from '../channels';
import type { DatabaseService } from '../db/database';
import type { CorrelatableContext } from '../db/repositories/prompt-execution-contexts';
import { nowIso } from '../db/time';

export const TIMING_TOLERANCE_MS = 15_000;
const STALE_CONTEXT_MS = 30 * 60 * 1000;

interface PromptSessionRow {
  id: string;
  session_id: string;
  sent_at: string;
  completed_at: string | null;
  status: string;
  working_directory: string;
  project_id: string | null;
  agent_instance_id: string | null;
}

/**
 * Owns one execution context per prompt. There is deliberately no global
 * "active prompt" field: every prompt carries its own context so concurrent
 * sessions cannot overwrite each other.
 */
export class PromptExecutionTracker {
  constructor(private readonly db: DatabaseService) {}

  initialize(now = Date.now()): { recovered: number; swept: number } {
    const recovered = this.db.promptContexts.recover(now);
    const swept = this.db.promptContexts.sweep(now, STALE_CONTEXT_MS);
    return { recovered, swept };
  }

  ensureContext(promptId: string): PromptExecutionContextDto | null {
    const existing = this.db.promptContexts.getByPrompt(promptId);
    if (existing) return existing;

    const row = this.db.connection
      .prepare<[string], PromptSessionRow>(
        `SELECT pr.id, pr.session_id, pr.sent_at, pr.completed_at, pr.status,
                s.working_directory, s.project_id, s.agent_instance_id
         FROM prompts pr
         JOIN sessions s ON s.id = pr.session_id
         WHERE pr.id = ?`,
      )
      .get(promptId);
    if (!row) return null;

    const completed = row.status === 'completed' || row.completed_at !== null;
    return this.db.promptContexts.create({
      promptId: row.id,
      sessionId: row.session_id,
      agentInstanceId: row.agent_instance_id,
      workingDirectory: row.working_directory,
      projectId: row.project_id,
      status: completed ? 'completed' : 'active',
      startedAt: row.sent_at,
      responseCompletedAt: row.completed_at,
      closedAt: completed ? row.completed_at ?? row.sent_at : null,
    });
  }

  completePrompt(promptId: string, completedAt = nowIso()): void {
    const context = this.db.promptContexts.getByPrompt(promptId);
    if (!context) {
      this.ensureContext(promptId);
    }
    this.db.promptContexts.close(promptId, 'completed', completedAt);
  }

  interruptSession(sessionId: string, endedAt = nowIso()): number {
    return this.db.promptContexts.interruptSession(sessionId, endedAt);
  }

  getContext(promptId: string): PromptExecutionContextDto | null {
    return this.db.promptContexts.getByPrompt(promptId);
  }

  listContextsForChange(timestamp: string, toleranceMs = TIMING_TOLERANCE_MS): CorrelatableContext[] {
    const at = Date.parse(timestamp);
    const safeAt = Number.isFinite(at) ? at : Date.now();
    return this.db.promptContexts.listOverlapping(
      new Date(safeAt - toleranceMs).toISOString(),
      new Date(safeAt + toleranceMs).toISOString(),
    );
  }

  sweep(now = Date.now()): number {
    return this.db.promptContexts.sweep(now, STALE_CONTEXT_MS);
  }
}
