import type {
  AttributionEvidenceSource,
  CorrelationConfidence,
  FileAttributionDto,
} from '../../channels';
import type { NewFileAttribution, PersistedFileChange } from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase } from '../types';

interface AttributionRow {
  id: string;
  file_change_id: string;
  prompt_id: string | null;
  session_id: string | null;
  confidence: string;
  evidence_json: string;
  association_method: string;
  correlation_timestamp: string;
  is_manual: number;
  created_at: string;
  updated_at: string;
}

interface PendingRow {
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
  attribution_confidence: string | null;
}

function parseEvidence(raw: string): AttributionEvidenceSource[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is AttributionEvidenceSource => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

function mapRow(row: AttributionRow): FileAttributionDto {
  return {
    id: row.id,
    fileChangeId: row.file_change_id,
    promptId: row.prompt_id,
    sessionId: row.session_id,
    confidence: row.confidence as CorrelationConfidence,
    evidenceSources: parseEvidence(row.evidence_json),
    associationMethod: row.association_method,
    correlationTimestamp: row.correlation_timestamp,
    isManual: row.is_manual === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPending(row: PendingRow): PersistedFileChange {
  return {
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
  };
}

const ATTRIBUTION_SELECT = `
SELECT id, file_change_id, prompt_id, session_id, confidence, evidence_json,
       association_method, correlation_timestamp, is_manual, created_at, updated_at
FROM file_change_attributions
`;

export class FileAttributionsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByFileChange(fileChangeId: string): FileAttributionDto | null {
    const row = this.db
      .prepare<[string], AttributionRow>(
        `${ATTRIBUTION_SELECT} WHERE file_change_id = ?`,
      )
      .get(fileChangeId);
    return row ? mapRow(row) : null;
  }

  listByPrompt(promptId: string): FileAttributionDto[] {
    return this.db
      .prepare<[string], AttributionRow>(
        `${ATTRIBUTION_SELECT} WHERE prompt_id = ? ORDER BY correlation_timestamp ASC`,
      )
      .all(promptId)
      .map(mapRow);
  }

  listBySession(sessionId: string): FileAttributionDto[] {
    return this.db
      .prepare<[string], AttributionRow>(
        `${ATTRIBUTION_SELECT} WHERE session_id = ? ORDER BY correlation_timestamp ASC`,
      )
      .all(sessionId)
      .map(mapRow);
  }

  upsert(input: NewFileAttribution): FileAttributionDto {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO file_change_attributions
           (id, file_change_id, prompt_id, session_id, confidence, evidence_json,
            association_method, correlation_timestamp, is_manual, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_change_id) DO UPDATE SET
           prompt_id = excluded.prompt_id,
           session_id = excluded.session_id,
           confidence = excluded.confidence,
           evidence_json = excluded.evidence_json,
           association_method = excluded.association_method,
           correlation_timestamp = excluded.correlation_timestamp,
           is_manual = excluded.is_manual,
           updated_at = excluded.updated_at`,
      )
      .run(
        newId(),
        input.fileChangeId,
        input.promptId ?? null,
        input.sessionId ?? null,
        input.confidence,
        JSON.stringify(input.evidenceSources),
        input.associationMethod,
        input.correlationTimestamp,
        input.isManual ? 1 : 0,
        now,
        now,
      );
    const stored = this.getByFileChange(input.fileChangeId);
    if (!stored) {
      throw new Error(`Attribution for ${input.fileChangeId} was not stored`);
    }
    return stored;
  }

  /** Returns changes that may still be upgraded by direct agent evidence. */
  listPending(lookbackIso: string, limit: number): PersistedFileChange[] {
    return this.db
      .prepare<[string, number], PendingRow>(
        `SELECT fc.id, fc.session_id, fc.prompt_id, fc.project_id, fc.file_path,
                fc.previous_file_path, fc.operation, fc.change_source,
                fc.old_content_hash, fc.new_content_hash, fc.timestamp,
                fca.confidence AS attribution_confidence
         FROM file_changes fc
         LEFT JOIN file_change_attributions fca ON fca.file_change_id = fc.id
         WHERE fc.timestamp >= ?
           AND (
             fca.id IS NULL
             OR (fca.is_manual = 0 AND fca.confidence IN ('low', 'unattributed'))
           )
         ORDER BY fc.timestamp DESC
         LIMIT ?`,
      )
      .all(lookbackIso, limit)
      .map(mapPending);
  }

  countBySession(sessionId: string): number {
    return (
      this.db
        .prepare<[string], { total: number }>(
          `SELECT COUNT(*) AS total FROM file_change_attributions
           WHERE session_id = ? AND confidence != 'unattributed'`,
        )
        .get(sessionId)?.total ?? 0
    );
  }
}
