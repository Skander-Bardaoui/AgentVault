import type { FileCandidateConfidence } from '../channels';
import type { DatabaseService } from '../db/database';
import type { NewPromptFileCandidate } from '../db/models';
import { isSameOrWithin } from '../monitoring/paths';

const PROMPT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = 2 * 60 * 1000;
const MAX_PROMPTS = 100;
const MAX_FILE_CHANGES = 5000;

interface CorrelatablePrompt {
  id: string;
  sessionId: string;
  sentAt: string;
  completedAt: string | null;
  responseStartedAt: string | null;
  status: string;
  workingDirectory: string;
  projectId: string | null;
  projectPath: string | null;
}

interface CorrelatableFileChange {
  id: string;
  filePath: string;
  sessionId: string | null;
  projectId: string | null;
  timestamp: string;
}

interface Match {
  confidence: FileCandidateConfidence;
  method: string;
}

/**
 * Phase 5 stores time-window file events as candidates only. It never sets
 * file_changes.prompt_id and never claims causation; Phase 6 owns attribution.
 */
export class FileCorrelationService {
  constructor(private readonly db: DatabaseService) {}

  correlate(now = Date.now()): number {
    const prompts = this.loadPrompts(now);
    if (prompts.length === 0) return 0;

    let earliest = Number.POSITIVE_INFINITY;
    let latest = now;
    const windows = prompts.map((prompt) => {
      const start = Date.parse(prompt.sentAt) - GRACE_MS;
      const end =
        prompt.status === 'in_progress'
          ? now
          : Date.parse(
              prompt.completedAt ?? prompt.responseStartedAt ?? prompt.sentAt,
            );
      const bounded = {
        prompt,
        start: Number.isFinite(start) ? start : now,
        end: Number.isFinite(end) ? end + GRACE_MS : now + GRACE_MS,
      };
      earliest = Math.min(earliest, bounded.start);
      latest = Math.max(latest, bounded.end);
      return bounded;
    });

    const changes = this.loadFileChanges(earliest, latest);
    if (changes.length === 0) return 0;

    const candidates: NewPromptFileCandidate[] = [];
    for (const window of windows) {
      for (const change of changes) {
        if (change.sessionId && change.sessionId !== window.prompt.sessionId) continue;
        const at = Date.parse(change.timestamp);
        if (!Number.isFinite(at) || at < window.start || at > window.end) continue;
        const match = this.match(change.filePath, window.prompt);
        if (!match) continue;
        candidates.push({
          promptId: window.prompt.id,
          sessionId: window.prompt.sessionId,
          fileChangeId: change.id,
          projectId: window.prompt.projectId ?? change.projectId,
          filePath: change.filePath,
          eventTimestamp: change.timestamp,
          confidence: match.confidence,
          associationMethod: match.method,
        });
      }
    }

    if (candidates.length === 0) return 0;
    const inserted = this.db.promptFileCandidates.insertMany(candidates);
    for (const candidate of candidates) {
      this.db.promptFileCandidates.linkFileChangeSession(
        candidate.fileChangeId,
        candidate.sessionId,
      );
    }
    return inserted;
  }

  private match(filePath: string, prompt: CorrelatablePrompt): Match | null {
    if (
      prompt.workingDirectory &&
      prompt.workingDirectory !== 'Not reported' &&
      isSameOrWithin(filePath, prompt.workingDirectory)
    ) {
      return { confidence: 'medium', method: 'prompt_time_window_working_directory' };
    }
    if (prompt.projectPath && isSameOrWithin(filePath, prompt.projectPath)) {
      return { confidence: 'low', method: 'prompt_time_window_project' };
    }
    return null;
  }

  private loadPrompts(now: number): CorrelatablePrompt[] {
    const cutoff = new Date(now - PROMPT_LOOKBACK_MS).toISOString();
    return this.db.connection
      .prepare<
        [string, string, number],
        {
          id: string;
          session_id: string;
          sent_at: string;
          completed_at: string | null;
          response_started_at: string | null;
          status: string;
          working_directory: string;
          project_id: string | null;
          project_path: string | null;
        }
      >(
        `SELECT pr.id, pr.session_id, pr.sent_at, pr.completed_at, pr.response_started_at,
                pr.status, s.working_directory, s.project_id, p.absolute_path AS project_path
         FROM prompts pr
         JOIN sessions s ON s.id = pr.session_id
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE pr.sent_at >= ?
           AND (pr.status = 'in_progress'
                OR COALESCE(pr.completed_at, pr.response_started_at, pr.sent_at) >= ?)
         ORDER BY pr.sent_at ASC
         LIMIT ?`,
      )
      .all(cutoff, cutoff, MAX_PROMPTS)
      .map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        sentAt: row.sent_at,
        completedAt: row.completed_at,
        responseStartedAt: row.response_started_at,
        status: row.status,
        workingDirectory: row.working_directory,
        projectId: row.project_id,
        projectPath: row.project_path,
      }));
  }

  private loadFileChanges(from: number, to: number): CorrelatableFileChange[] {
    if (!Number.isFinite(from) || from > to) return [];
    return this.db.connection
      .prepare<
        [string, string, number],
        {
          id: string;
          file_path: string;
          session_id: string | null;
          project_id: string | null;
          timestamp: string;
        }
      >(
        `SELECT id, file_path, session_id, project_id, timestamp
         FROM file_changes
         WHERE prompt_id IS NULL AND timestamp >= ? AND timestamp <= ?
         ORDER BY timestamp ASC
         LIMIT ?`,
      )
      .all(new Date(from).toISOString(), new Date(to).toISOString(), MAX_FILE_CHANGES)
      .map((row) => ({
        id: row.id,
        filePath: row.file_path,
        sessionId: row.session_id,
        projectId: row.project_id,
        timestamp: row.timestamp,
      }));
  }
}
