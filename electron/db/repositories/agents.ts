import type {
  AgentDto,
  DetectionStatus,
  IntegrationStatus,
} from '../../channels';
import { AGENT_SELECT, mapAgentRow, type AgentRow } from '../mappers';
import type { AgentDetectionStateUpdate, NewAgent, UpdateAgent } from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

export interface AgentRegistryRecord {
  id: string;
  agentKey: string;
  name: string;
  type: string;
  executablePath: string | null;
  detectionStatus: DetectionStatus;
  integrationStatus: IntegrationStatus;
  detectionMethod: string | null;
  firstDetectedAt: string | null;
  lastDetectedAt: string | null;
}

export interface RegisterAgentInput {
  agentKey: string;
  name: string;
  type: string;
  integrationStatus: IntegrationStatus;
  executablePath?: string | null;
}

interface AgentRegistryRow {
  id: string;
  agent_key: string;
  name: string;
  type: string;
  executable_path: string | null;
  detection_status: DetectionStatus;
  integration_status: IntegrationStatus;
  detection_method: string | null;
  first_detected_at: string | null;
  last_detected_at: string | null;
}

const REGISTRY_SELECT = `SELECT
  id, agent_key, name, type, executable_path, detection_status,
  integration_status, detection_method, first_detected_at, last_detected_at
FROM agents`;

function mapRegistryRow(row: AgentRegistryRow): AgentRegistryRecord {
  return {
    id: row.id,
    agentKey: row.agent_key,
    name: row.name,
    type: row.type,
    executablePath: row.executable_path,
    detectionStatus: row.detection_status,
    integrationStatus: row.integration_status,
    detectionMethod: row.detection_method,
    firstDetectedAt: row.first_detected_at,
    lastDetectedAt: row.last_detected_at,
  };
}

export class AgentsRepository {
  private readonly byIdStatement: SqliteStatement<[string], AgentRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.byIdStatement = db.prepare(`${AGENT_SELECT} WHERE a.id = ?`);
  }

  list(): AgentDto[] {
    const rows = this.db
      .prepare<[], AgentRow>(`${AGENT_SELECT} ORDER BY a.name ASC, a.type ASC`)
      .all();
    return rows.map(mapAgentRow);
  }

  getById(id: string): AgentDto | null {
    const row = this.byIdStatement.get(id);
    return row ? mapAgentRow(row) : null;
  }

  listRegistryRecords(): AgentRegistryRecord[] {
    return this.db
      .prepare<[], AgentRegistryRow>(`${REGISTRY_SELECT} ORDER BY name ASC, type ASC`)
      .all()
      .map(mapRegistryRow);
  }

  getByAgentKey(agentKey: string): AgentRegistryRecord | null {
    const row = this.db
      .prepare<[string], AgentRegistryRow>(`${REGISTRY_SELECT} WHERE agent_key = ?`)
      .get(agentKey);
    return row ? mapRegistryRow(row) : null;
  }

  /**
   * Registers an adapter-backed agent. Legacy rows created before adapters
   * existed are adopted by (name, type) so they are not duplicated.
   */
  registerAgent(input: RegisterAgentInput): AgentRegistryRecord {
    const existingByKey = this.getByAgentKey(input.agentKey);
    if (existingByKey) {
      this.db
        .prepare(
          `UPDATE agents SET
             integration_status = ?,
             executable_path = COALESCE(?, executable_path),
             updated_at = ?
           WHERE id = ?`,
        )
        .run(input.integrationStatus, input.executablePath ?? null, nowIso(), existingByKey.id);
      return this.requireRegistryRecord(existingByKey.id);
    }

    const legacy = this.db
      .prepare<[string, string], { id: string }>(
        'SELECT id FROM agents WHERE name = ? AND type = ? AND agent_key IS NULL',
      )
      .get(input.name, input.type);
    if (legacy) {
      this.db
        .prepare(
          `UPDATE agents SET
             agent_key = ?,
             integration_status = ?,
             executable_path = COALESCE(?, executable_path),
             updated_at = ?
           WHERE id = ?`,
        )
        .run(input.agentKey, input.integrationStatus, input.executablePath ?? null, nowIso(), legacy.id);
      return this.requireRegistryRecord(legacy.id);
    }

    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO agents
           (id, agent_key, name, type, executable_path, detection_status,
            integration_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'unknown', ?, ?, ?)`,
      )
      .run(
        id,
        input.agentKey,
        input.name,
        input.type,
        input.executablePath ?? null,
        input.integrationStatus,
        now,
        now,
      );
    return this.requireRegistryRecord(id);
  }

  applyDetection(id: string, update: AgentDetectionStateUpdate): AgentRegistryRecord | null {
    const result = this.db
      .prepare(
        `UPDATE agents SET
           detection_status = ?,
           integration_status = ?,
           executable_path = COALESCE(?, executable_path),
           detection_method = COALESCE(?, detection_method),
           first_detected_at = CASE
             WHEN ? = 'detected' THEN COALESCE(first_detected_at, ?)
             ELSE first_detected_at
           END,
           last_detected_at = CASE
             WHEN ? = 'detected' THEN ?
             ELSE last_detected_at
           END,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        update.detectionStatus,
        update.integrationStatus,
        update.executablePath ?? null,
        update.detectionMethod ?? null,
        update.detectionStatus,
        update.detectedAt,
        update.detectionStatus,
        update.detectedAt,
        nowIso(),
        id,
      );
    return result.changes > 0 ? this.requireRegistryRecord(id) : null;
  }

  setIntegrationStatus(agentKey: string, status: IntegrationStatus): void {
    this.db
      .prepare('UPDATE agents SET integration_status = ?, updated_at = ? WHERE agent_key = ?')
      .run(status, nowIso(), agentKey);
  }

  create(input: NewAgent): AgentDto {
    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO agents
           (id, name, type, executable_path, detection_status, integration_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.type,
        input.executablePath ?? null,
        input.detectionStatus ?? 'unknown',
        input.integrationStatus ?? 'not_integrated',
        now,
        now,
      );
    return this.requireById(id);
  }

  /** Inserts or updates by the natural key (name, type). */
  upsert(input: NewAgent): AgentDto {
    const id = newId();
    const now = nowIso();
    const row = this.db
      .prepare<
        [string, string, string, string | null, string, string, string, string],
        { id: string }
      >(
        `INSERT INTO agents
           (id, name, type, executable_path, detection_status, integration_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name, type) DO UPDATE SET
           executable_path = COALESCE(excluded.executable_path, agents.executable_path),
           detection_status = excluded.detection_status,
           integration_status = excluded.integration_status,
           updated_at = excluded.updated_at
         RETURNING id`,
      )
      .get(
        id,
        input.name,
        input.type,
        input.executablePath ?? null,
        input.detectionStatus ?? 'unknown',
        input.integrationStatus ?? 'not_integrated',
        now,
        now,
      );
    return this.requireById(row!.id);
  }

  update(id: string, changes: UpdateAgent): AgentDto | null {
    if (!this.getById(id)) {
      return null;
    }
    const assignments: string[] = [];
    const params: unknown[] = [];
    if (changes.name !== undefined) {
      assignments.push('name = ?');
      params.push(changes.name);
    }
    if (changes.type !== undefined) {
      assignments.push('type = ?');
      params.push(changes.type);
    }
    if (changes.executablePath !== undefined) {
      assignments.push('executable_path = ?');
      params.push(changes.executablePath);
    }
    if (changes.detectionStatus !== undefined) {
      assignments.push('detection_status = ?');
      params.push(changes.detectionStatus);
    }
    if (changes.integrationStatus !== undefined) {
      assignments.push('integration_status = ?');
      params.push(changes.integrationStatus);
    }
    assignments.push('updated_at = ?');
    params.push(nowIso(), id);
    this.db.prepare(`UPDATE agents SET ${assignments.join(', ')} WHERE id = ?`).run(...params);
    return this.getById(id);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM agents WHERE id = ?').run(id).changes > 0;
  }

  private requireById(id: string): AgentDto {
    const agent = this.getById(id);
    if (!agent) {
      throw new Error(`Agent ${id} was not found after write`);
    }
    return agent;
  }

  private requireRegistryRecord(id: string): AgentRegistryRecord {
    const row = this.db
      .prepare<[string], AgentRegistryRow>(`${REGISTRY_SELECT} WHERE id = ?`)
      .get(id);
    if (!row) {
      throw new Error(`Agent ${id} was not found after write`);
    }
    return mapRegistryRow(row);
  }
}
