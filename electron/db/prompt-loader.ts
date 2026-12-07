import type {
  AttributionEvidenceSource,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  CodeChangeDto,
  CodeChangeType,
  CodeSymbolChangeDto,
  CorrelationConfidence,
  FileCandidateConfidence,
  FileOperation,
  PromptDto,
  PromptFileDto,
  PromptStatus,
  SymbolType,
} from '../channels';
import {
  mapSymbolChangeRow,
  type CodeSymbolChangeRow,
} from './code-analysis-mappers';
import { FileEventTimelineService } from '../correlation/file-event-timeline-service';
import type { PromptExecutionContextDto } from '../channels';
import { FILE_CHANGE_SELECT, type FileChangeRow } from './mappers';
import { ConversationEventsRepository } from './repositories/conversation-events';
import { placeholders } from './sql';
import type { SqliteDatabase } from './types';

export interface PromptRow {
  id: string;
  session_id: string;
  external_prompt_id: string | null;
  prompt_text: string;
  response_text: string | null;
  sequence_number: number;
  status: string;
  sent_at: string;
  response_started_at: string | null;
  completed_at: string | null;
  tool_event_count: number;
  capture_source: string;
  capture_completeness: string;
}

interface CodeChangeRow {
  id: string;
  file_change_id: string;
  symbol_name: string;
  symbol_type: string;
  change_type: string;
  old_code: string | null;
  new_code: string | null;
}

interface CandidateRow {
  prompt_id: string;
  file_change_id: string;
  file_path: string;
  event_timestamp: string;
  confidence: string;
  association_method: string;
  operation: string;
  change_source: string;
  has_before_snapshot: number;
  has_after_snapshot: number;
}

export function mapCodeChangeRow(row: CodeChangeRow): CodeChangeDto {
  return {
    id: row.id,
    fileChangeId: row.file_change_id,
    symbolName: row.symbol_name,
    symbolType: row.symbol_type as SymbolType,
    changeType: row.change_type as CodeChangeType,
    oldCode: row.old_code,
    newCode: row.new_code,
  };
}

function parseEvidence(raw: string | null): AttributionEvidenceSource[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is AttributionEvidenceSource => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

function candidateEvidence(method: string): AttributionEvidenceSource[] {
  if (method.includes('working_directory')) {
    return ['working_directory', 'prompt_timing'];
  }
  if (method.includes('project')) {
    return ['project_boundary', 'prompt_timing'];
  }
  return ['prompt_timing'];
}

function durationFor(prompt: PromptRow): number | null {
  const started = Date.parse(prompt.sent_at);
  const finished = Date.parse(prompt.completed_at ?? '');
  if (!Number.isFinite(started) || !Number.isFinite(finished)) return null;
  return Math.max(0, finished - started);
}

/**
 * Loads every prompt of a session together with formal Phase 6 attributions,
 * legacy time-window candidates (deduplicated), execution context and timeline.
 * Passing `promptIds` hydrates only those prompts so live refreshes can fetch
 * just the prompts that changed.
 */
export function loadSessionPrompts(
  db: SqliteDatabase,
  sessionId: string,
  promptIds?: readonly string[],
): PromptDto[] {
  const selected = promptIds ? [...new Set(promptIds)] : null;
  if (selected && selected.length === 0) {
    return [];
  }
  const ids = selected ?? [];
  const promptFilter = selected ? ` AND id IN (${placeholders(selected.length)})` : '';
  const promptStatement = db.prepare<unknown[], PromptRow>(
    `SELECT id, session_id, external_prompt_id, prompt_text, response_text, sequence_number,
            status, sent_at, response_started_at, completed_at, tool_event_count,
            capture_source, capture_completeness
     FROM prompts WHERE session_id = ?${promptFilter} ORDER BY sequence_number ASC`,
  );
  const prompts = promptStatement.all(sessionId, ...ids);
  if (prompts.length === 0) {
    return [];
  }

  const contextFilter = selected
    ? ` AND prompt_id IN (${placeholders(selected.length)})`
    : '';
  const contexts = db
    .prepare<
      unknown[],
      {
        prompt_id: string;
        id: string;
        session_id: string;
        agent_instance_id: string | null;
        working_directory: string;
        project_id: string | null;
        status: string;
        started_at: string;
        response_completed_at: string | null;
        closed_at: string | null;
      }
    >(
      `SELECT id, prompt_id, session_id, agent_instance_id, working_directory, project_id,
              status, started_at, response_completed_at, closed_at
       FROM prompt_execution_contexts WHERE session_id = ?${contextFilter}`,
    )
    .all(sessionId, ...ids);
  const nowMs = Date.now();
  const contextByPrompt = new Map<string, PromptExecutionContextDto>();
  for (const row of contexts) {
    const started = Date.parse(row.started_at);
    const closed = row.closed_at ? Date.parse(row.closed_at) : nowMs;
    contextByPrompt.set(row.prompt_id, {
      id: row.id,
      promptId: row.prompt_id,
      sessionId: row.session_id,
      agentInstanceId: row.agent_instance_id,
      workingDirectory: row.working_directory,
      projectId: row.project_id,
      status: row.status as PromptExecutionContextDto['status'],
      startedAt: row.started_at,
      responseCompletedAt: row.response_completed_at,
      closedAt: row.closed_at,
      durationMs:
        Number.isFinite(started) && Number.isFinite(closed)
          ? Math.max(0, closed - started)
          : null,
    });
  }

  const attributedRows = selected
    ? db
        .prepare<unknown[], FileChangeRow>(
          `${FILE_CHANGE_SELECT}
           WHERE COALESCE(fc.prompt_id, fca.prompt_id) IN (${placeholders(selected.length)})
           ORDER BY fc.timestamp ASC`,
        )
        .all(...ids)
    : db
        .prepare<[string, string], FileChangeRow>(
          `${FILE_CHANGE_SELECT}
           WHERE COALESCE(fc.prompt_id, fca.prompt_id) IN (
             SELECT id FROM prompts WHERE session_id = ?
           ) OR fc.session_id = ?
           ORDER BY fc.timestamp ASC`,
        )
        .all(sessionId, sessionId);

  const candidates = selected
    ? db
        .prepare<unknown[], CandidateRow>(
          `SELECT pfc.prompt_id, pfc.file_change_id, pfc.file_path, pfc.event_timestamp,
                  pfc.confidence, pfc.association_method, fc.operation, fc.change_source,
                  (SELECT COUNT(*) FROM file_snapshots fsb
                    WHERE fsb.file_change_id = pfc.file_change_id
                      AND fsb.phase = 'before' AND fsb.status = 'stored') AS has_before_snapshot,
                  (SELECT COUNT(*) FROM file_snapshots fsa
                    WHERE fsa.file_change_id = pfc.file_change_id
                      AND fsa.phase = 'after' AND fsa.status = 'stored') AS has_after_snapshot
           FROM prompt_file_candidates pfc
           JOIN file_changes fc ON fc.id = pfc.file_change_id
           WHERE pfc.session_id = ? AND pfc.prompt_id IN (${placeholders(selected.length)})
             AND NOT EXISTS (
               SELECT 1 FROM file_change_attributions fca
               WHERE fca.file_change_id = pfc.file_change_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM file_changes direct
               WHERE direct.id = pfc.file_change_id AND direct.prompt_id IS NOT NULL
             )
           ORDER BY pfc.event_timestamp ASC`,
        )
        .all(sessionId, ...ids)
    : db
        .prepare<[string], CandidateRow>(
          `SELECT pfc.prompt_id, pfc.file_change_id, pfc.file_path, pfc.event_timestamp,
                  pfc.confidence, pfc.association_method, fc.operation, fc.change_source,
                  (SELECT COUNT(*) FROM file_snapshots fsb
                    WHERE fsb.file_change_id = pfc.file_change_id
                      AND fsb.phase = 'before' AND fsb.status = 'stored') AS has_before_snapshot,
                  (SELECT COUNT(*) FROM file_snapshots fsa
                    WHERE fsa.file_change_id = pfc.file_change_id
                      AND fsa.phase = 'after' AND fsa.status = 'stored') AS has_after_snapshot
           FROM prompt_file_candidates pfc
           JOIN file_changes fc ON fc.id = pfc.file_change_id
           WHERE pfc.session_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM file_change_attributions fca
               WHERE fca.file_change_id = pfc.file_change_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM file_changes direct
               WHERE direct.id = pfc.file_change_id AND direct.prompt_id IS NOT NULL
             )
           ORDER BY pfc.event_timestamp ASC`,
        )
        .all(sessionId);

  const codeChangeFilter = selected
    ? `cc.file_change_id IN (SELECT id FROM file_changes WHERE prompt_id IN (${placeholders(selected.length)}))
       OR cc.file_change_id IN (
         SELECT file_change_id FROM file_change_attributions WHERE prompt_id IN (${placeholders(selected.length)})
       )
       OR cc.file_change_id IN (
         SELECT file_change_id FROM prompt_file_candidates WHERE prompt_id IN (${placeholders(selected.length)})
       )`
    : `cc.file_change_id IN (SELECT id FROM file_changes WHERE session_id = ?)
       OR cc.file_change_id IN (
         SELECT file_change_id FROM file_change_attributions WHERE session_id = ?
       )
       OR cc.file_change_id IN (
         SELECT file_change_id FROM prompt_file_candidates WHERE session_id = ?
       )`;
  const codeChanges = db
    .prepare<unknown[], CodeChangeRow>(
      `SELECT cc.id, cc.file_change_id, cc.symbol_name, cc.symbol_type, cc.change_type,
              cc.old_code, cc.new_code
       FROM code_changes cc
       WHERE ${codeChangeFilter}
       ORDER BY cc.rowid ASC`,
    )
    .all(...(selected ? [...ids, ...ids, ...ids] : [sessionId, sessionId, sessionId]));

  const codeByFile = new Map<string, CodeChangeDto[]>();
  for (const row of codeChanges) {
    const list = codeByFile.get(row.file_change_id) ?? [];
    list.push(mapCodeChangeRow(row));
    codeByFile.set(row.file_change_id, list);
  }

  const symbolFilter = selected
    ? `cs.file_change_id IN (
         SELECT id FROM file_changes WHERE prompt_id IN (${placeholders(selected.length)})
         UNION SELECT file_change_id FROM file_change_attributions WHERE prompt_id IN (${placeholders(selected.length)})
         UNION SELECT file_change_id FROM prompt_file_candidates WHERE prompt_id IN (${placeholders(selected.length)})
       )`
    : `cs.file_change_id IN (
         SELECT id FROM file_changes WHERE session_id = ?
         UNION SELECT file_change_id FROM file_change_attributions WHERE session_id = ?
         UNION SELECT file_change_id FROM prompt_file_candidates WHERE session_id = ?
       )`;
  const symbolRows = db
    .prepare<unknown[], CodeSymbolChangeRow>(
      `SELECT cs.id, cs.file_analysis_id, cs.file_change_id, cs.language,
              cs.symbol_name, cs.symbol_type, cs.parent_symbol,
              cs.parent_stable_identifier, cs.stable_identifier, cs.change_type,
              cs.old_signature, cs.new_signature, cs.old_code, cs.new_code,
              cs.old_start_line, cs.old_end_line, cs.new_start_line, cs.new_end_line,
              cs.signature_changed, cs.body_changed, cs.prompt_id, cs.session_id,
              cs.agent_id, cs.attribution_confidence, cs.attribution_is_manual,
              cs.attribution_source, cs.evidence_json, cs.analyzed_at,
              a.name AS agent_name, s.title AS session_title,
              pr.sequence_number AS prompt_sequence_number
       FROM code_symbol_changes cs
       LEFT JOIN agents a ON a.id = cs.agent_id
       LEFT JOIN sessions s ON s.id = cs.session_id
       LEFT JOIN prompts pr ON pr.id = cs.prompt_id
       WHERE ${symbolFilter}
       ORDER BY COALESCE(cs.new_start_line, cs.old_start_line) ASC, cs.rowid ASC`,
    )
    .all(...(selected ? [...ids, ...ids, ...ids] : [sessionId, sessionId, sessionId]));

  const symbolsByFile = new Map<string, CodeSymbolChangeDto[]>();
  for (const row of symbolRows) {
    const list = symbolsByFile.get(row.file_change_id) ?? [];
    list.push(mapSymbolChangeRow(row));
    symbolsByFile.set(row.file_change_id, list);
  }

  const filesByPrompt = new Map<string, PromptFileDto[]>();
  const seen = new Set<string>();
  for (const row of attributedRows) {
    if (!row.prompt_id) continue;
    const key = `${row.prompt_id}:${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = filesByPrompt.get(row.prompt_id) ?? [];
    list.push({
      fileChangeId: row.id,
      filePath: row.file_path,
      operation: row.operation as FileOperation,
      changeSource: row.change_source as ChangeSource,
      eventTimestamp: row.timestamp,
      confidence:
        (row.attribution_confidence as CorrelationConfidence | null) ??
        ('high' as CorrelationConfidence),
      associationMethod: row.attribution_method ?? 'legacy_direct_prompt_link',
      isCandidate: false,
      isManual: row.attribution_is_manual === 1,
      evidenceSources:
        parseEvidence(row.attribution_evidence).length > 0
          ? parseEvidence(row.attribution_evidence)
          : ['direct_prompt_link'],
      hasBeforeSnapshot: row.has_before_snapshot > 0,
      hasAfterSnapshot: row.has_after_snapshot > 0,
      codeChanges: codeByFile.get(row.id) ?? [],
      symbolChanges: symbolsByFile.get(row.id) ?? [],
    });
    filesByPrompt.set(row.prompt_id, list);
  }

  for (const row of candidates) {
    const key = `${row.prompt_id}:${row.file_change_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = filesByPrompt.get(row.prompt_id) ?? [];
    list.push({
      fileChangeId: row.file_change_id,
      filePath: row.file_path,
      operation: row.operation as FileOperation,
      changeSource: row.change_source as ChangeSource,
      eventTimestamp: row.event_timestamp,
      confidence: row.confidence as FileCandidateConfidence as CorrelationConfidence,
      associationMethod: row.association_method,
      isCandidate: true,
      isManual: false,
      evidenceSources: candidateEvidence(row.association_method),
      hasBeforeSnapshot: row.has_before_snapshot > 0,
      hasAfterSnapshot: row.has_after_snapshot > 0,
      codeChanges: codeByFile.get(row.file_change_id) ?? [],
      symbolChanges: symbolsByFile.get(row.file_change_id) ?? [],
    });
    filesByPrompt.set(row.prompt_id, list);
  }

  const timelineService = new FileEventTimelineService(
    new ConversationEventsRepository(db),
  );

  return prompts.map((row) => {
    const files = (filesByPrompt.get(row.id) ?? []).sort((left, right) =>
      left.eventTimestamp < right.eventTimestamp ? -1 : 1,
    );
    const execution = contextByPrompt.get(row.id) ?? null;
    return {
      id: row.id,
      sessionId: row.session_id,
      externalPromptId: row.external_prompt_id,
      sequenceNumber: row.sequence_number,
      promptText: row.prompt_text,
      responseText: row.response_text,
      status: row.status as PromptStatus,
      sentAt: row.sent_at,
      responseStartedAt: row.response_started_at,
      completedAt: row.completed_at,
      toolEventCount: row.tool_event_count,
      captureSource: row.capture_source as CaptureSource,
      captureCompleteness: row.capture_completeness as CaptureCompleteness,
      execution,
      durationMs: execution?.durationMs ?? durationFor(row),
      files,
      timeline: timelineService.build(
        {
          id: row.id,
          sentAt: row.sent_at,
          responseStartedAt: row.response_started_at,
          completedAt: row.completed_at,
        },
        files,
      ),
    };
  });
}
