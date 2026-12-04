import type { ConversationEventType } from '../../channels';
import type { NewConversationEvent } from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase } from '../types';

export interface ConversationEventRecord {
  id: string;
  agentKey: string;
  eventKey: string;
  eventType: ConversationEventType;
  sessionExternalId: string | null;
  promptExternalId: string | null;
  sessionId: string | null;
  promptId: string | null;
  toolName: string | null;
  filePath: string | null;
  detail: string | null;
  occurredAt: string;
  receivedAt: string;
}

interface ConversationEventRow {
  id: string;
  agent_key: string;
  event_key: string;
  event_type: string;
  session_external_id: string | null;
  prompt_external_id: string | null;
  session_id: string | null;
  prompt_id: string | null;
  tool_name: string | null;
  file_path: string | null;
  detail: string | null;
  occurred_at: string;
  received_at: string;
}

export interface AgentConversationStats {
  capturedSessionCount: number;
  capturedPromptCount: number;
  capturedResponseCount: number;
  toolEventCount: number;
  lastEventAt: string | null;
}

export class ConversationEventsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  insert(input: NewConversationEvent): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO conversation_events
           (id, agent_key, event_key, event_type, session_external_id, prompt_external_id,
            session_id, prompt_id, tool_name, file_path, detail, occurred_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        input.agentKey,
        input.eventKey,
        input.eventType,
        input.sessionExternalId ?? null,
        input.promptExternalId ?? null,
        input.sessionId ?? null,
        input.promptId ?? null,
        input.toolName ?? null,
        input.filePath ?? null,
        input.detail ?? null,
        input.occurredAt,
        input.receivedAt ?? nowIso(),
      );
    return result.changes > 0;
  }

  exists(agentKey: string, eventKey: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM conversation_events WHERE agent_key = ? AND event_key = ?')
        .get(agentKey, eventKey),
    );
  }

  listForPrompt(promptId: string): ConversationEventRecord[] {
    const rows = this.db
      .prepare<[string], ConversationEventRow>(
        `SELECT * FROM conversation_events
         WHERE prompt_id = ? ORDER BY occurred_at ASC, rowid ASC`,
      )
      .all(promptId);
    return rows.map(mapRow);
  }

  /**
   * Direct tool events that named a file path. Matching is case-insensitive to
   * mirror Windows path semantics; the window keeps the scan bounded.
   */
  findToolEventsForPath(
    filePath: string,
    fromIso: string,
    toIso: string,
    limit = 50,
  ): ConversationEventRecord[] {
    const rows = this.db
      .prepare<[string, string, number], ConversationEventRow>(
        `SELECT * FROM conversation_events
         WHERE file_path IS NOT NULL
           AND event_type IN ('TOOL_STARTED', 'TOOL_COMPLETED')
           AND occurred_at >= ? AND occurred_at <= ?
         ORDER BY occurred_at ASC, rowid ASC
         LIMIT ?`,
      )
      .all(fromIso, toIso, limit);
    const key = filePath.replace(/\\/g, '/').toLowerCase();
    return rows.filter((row) => (row.file_path ?? '').replace(/\\/g, '/').toLowerCase() === key).map(mapRow);
  }

  countForAgent(agentKey: string): number {
    return (
      this.db
        .prepare<[string], { total: number }>(
          'SELECT COUNT(*) AS total FROM conversation_events WHERE agent_key = ?',
        )
        .get(agentKey)?.total ?? 0
    );
  }

  statsForAgent(agentKey: string): AgentConversationStats {
    const row = this.db
      .prepare<
        [string],
        {
          captured_sessions: number;
          captured_prompts: number;
          captured_responses: number;
          tool_events: number;
          last_event_at: string | null;
        }
      >(
        `SELECT
           (SELECT COUNT(*) FROM sessions s
             WHERE s.agent_id = a.id AND s.capture_source != 'none') AS captured_sessions,
           (SELECT COUNT(*) FROM prompts pr JOIN sessions s2 ON s2.id = pr.session_id
             WHERE s2.agent_id = a.id AND pr.external_prompt_id IS NOT NULL) AS captured_prompts,
           (SELECT COUNT(*) FROM prompts pr JOIN sessions s2 ON s2.id = pr.session_id
             WHERE s2.agent_id = a.id AND pr.response_text IS NOT NULL
               AND length(pr.response_text) > 0) AS captured_responses,
           (SELECT COALESCE(SUM(pr.tool_event_count), 0) FROM prompts pr
             JOIN sessions s2 ON s2.id = pr.session_id
             WHERE s2.agent_id = a.id) AS tool_events,
           (SELECT MAX(occurred_at) FROM conversation_events ce
             WHERE ce.agent_key = a.agent_key) AS last_event_at
         FROM agents a WHERE a.agent_key = ?`,
      )
      .get(agentKey);
    return {
      capturedSessionCount: row?.captured_sessions ?? 0,
      capturedPromptCount: row?.captured_prompts ?? 0,
      capturedResponseCount: row?.captured_responses ?? 0,
      toolEventCount: row?.tool_events ?? 0,
      lastEventAt: row?.last_event_at ?? null,
    };
  }

  totals(): Omit<AgentConversationStats, 'lastEventAt'> & { lastEventAt: string | null } {
    const row = this.db
      .prepare<
        [],
        {
          captured_sessions: number;
          captured_prompts: number;
          captured_responses: number;
          tool_events: number;
          last_event_at: string | null;
        }
      >(
        `SELECT
           (SELECT COUNT(*) FROM sessions WHERE capture_source != 'none') AS captured_sessions,
           (SELECT COUNT(*) FROM prompts WHERE external_prompt_id IS NOT NULL) AS captured_prompts,
           (SELECT COUNT(*) FROM prompts
             WHERE response_text IS NOT NULL AND length(response_text) > 0) AS captured_responses,
           (SELECT COALESCE(SUM(tool_event_count), 0) FROM prompts) AS tool_events,
           (SELECT MAX(occurred_at) FROM conversation_events) AS last_event_at`,
      )
      .get();
    return {
      capturedSessionCount: row?.captured_sessions ?? 0,
      capturedPromptCount: row?.captured_prompts ?? 0,
      capturedResponseCount: row?.captured_responses ?? 0,
      toolEventCount: row?.tool_events ?? 0,
      lastEventAt: row?.last_event_at ?? null,
    };
  }
}

function mapRow(row: ConversationEventRow): ConversationEventRecord {
  return {
    id: row.id,
    agentKey: row.agent_key,
    eventKey: row.event_key,
    eventType: row.event_type as ConversationEventType,
    sessionExternalId: row.session_external_id,
    promptExternalId: row.prompt_external_id,
    sessionId: row.session_id,
    promptId: row.prompt_id,
    toolName: row.tool_name,
    filePath: row.file_path,
    detail: row.detail,
    occurredAt: row.occurred_at,
    receivedAt: row.received_at,
  };
}
