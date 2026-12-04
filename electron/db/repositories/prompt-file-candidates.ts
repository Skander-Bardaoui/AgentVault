import type { FileCandidateConfidence } from '../../channels';
import type { NewPromptFileCandidate } from '../models';
import { newId } from '../time';
import type { SqliteDatabase } from '../types';

export interface PromptFileCandidateRecord {
  id: string;
  promptId: string;
  sessionId: string;
  fileChangeId: string;
  projectId: string | null;
  filePath: string;
  eventTimestamp: string;
  confidence: FileCandidateConfidence;
  associationMethod: string;
}

interface Row {
  id: string;
  prompt_id: string;
  session_id: string;
  file_change_id: string;
  project_id: string | null;
  file_path: string;
  event_timestamp: string;
  confidence: string;
  association_method: string;
}

export class PromptFileCandidatesRepository {
  constructor(private readonly db: SqliteDatabase) {}

  insertMany(inputs: NewPromptFileCandidate[]): number {
    if (inputs.length === 0) return 0;
    const statement = this.db.prepare(
      `INSERT OR IGNORE INTO prompt_file_candidates
         (id, prompt_id, session_id, file_change_id, project_id, file_path,
          event_timestamp, confidence, association_method)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let inserted = 0;
    this.db.transaction(() => {
      for (const input of inputs) {
        inserted += statement.run(
          newId(),
          input.promptId,
          input.sessionId,
          input.fileChangeId,
          input.projectId ?? null,
          input.filePath,
          input.eventTimestamp,
          input.confidence,
          input.associationMethod,
        ).changes;
      }
    })();
    return inserted;
  }

  listByPrompt(promptId: string): PromptFileCandidateRecord[] {
    return this.db
      .prepare<[string], Row>(
        `SELECT * FROM prompt_file_candidates
         WHERE prompt_id = ? ORDER BY event_timestamp ASC`,
      )
      .all(promptId)
      .map((row) => ({
        id: row.id,
        promptId: row.prompt_id,
        sessionId: row.session_id,
        fileChangeId: row.file_change_id,
        projectId: row.project_id,
        filePath: row.file_path,
        eventTimestamp: row.event_timestamp,
        confidence: row.confidence as FileCandidateConfidence,
        associationMethod: row.association_method,
      }));
  }

  countForSession(sessionId: string): number {
    return (
      this.db
        .prepare<[string], { total: number }>(
          'SELECT COUNT(*) AS total FROM prompt_file_candidates WHERE session_id = ?',
        )
        .get(sessionId)?.total ?? 0
    );
  }

  linkFileChangeSession(fileChangeId: string, sessionId: string): void {
    this.db
      .prepare(
        `UPDATE file_changes SET session_id = ?
         WHERE id = ? AND session_id IS NULL`,
      )
      .run(sessionId, fileChangeId);
  }
}
