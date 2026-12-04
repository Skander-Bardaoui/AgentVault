import type { AgentInstanceStatus } from '../../channels';
import type { NewAgentInstance } from '../models';
import { newId } from '../time';
import type { SqliteDatabase } from '../types';

export interface AgentInstanceRecord {
  id: string;
  agentId: string;
  processId: number;
  processName: string;
  executablePath: string | null;
  workingDirectory: string | null;
  parentProcessId: number | null;
  processStartedAt: string;
  detectionMethod: string;
  firstDetectedAt: string;
  lastDetectedAt: string;
  status: AgentInstanceStatus;
  stoppedAt: string | null;
}

interface AgentInstanceRow {
  id: string;
  agent_id: string;
  process_id: number;
  process_name: string;
  executable_path: string | null;
  working_directory: string | null;
  parent_process_id: number | null;
  process_started_at: string;
  detection_method: string;
  first_detected_at: string;
  last_detected_at: string;
  status: AgentInstanceStatus;
  stopped_at: string | null;
}

const INSTANCE_SELECT = `SELECT
  id, agent_id, process_id, process_name, executable_path, working_directory,
  parent_process_id, process_started_at, detection_method, first_detected_at,
  last_detected_at, status, stopped_at
FROM agent_instances`;

function mapRow(row: AgentInstanceRow): AgentInstanceRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    processId: row.process_id,
    processName: row.process_name,
    executablePath: row.executable_path,
    workingDirectory: row.working_directory,
    parentProcessId: row.parent_process_id,
    processStartedAt: row.process_started_at,
    detectionMethod: row.detection_method,
    firstDetectedAt: row.first_detected_at,
    lastDetectedAt: row.last_detected_at,
    status: row.status,
    stoppedAt: row.stopped_at,
  };
}

export class AgentInstancesRepository {
  constructor(private readonly db: SqliteDatabase) {}

  listRunning(): AgentInstanceRecord[] {
    return this.db
      .prepare<[], AgentInstanceRow>(
        `${INSTANCE_SELECT} WHERE status = 'running' ORDER BY last_detected_at DESC`,
      )
      .all()
      .map(mapRow);
  }

  listRunningByAgent(agentId: string): AgentInstanceRecord[] {
    return this.db
      .prepare<[string], AgentInstanceRow>(
        `${INSTANCE_SELECT} WHERE agent_id = ? AND status = 'running'
         ORDER BY last_detected_at DESC`,
      )
      .all(agentId)
      .map(mapRow);
  }

  listByAgent(agentId: string, limit = 20): AgentInstanceRecord[] {
    return this.db
      .prepare<[string, number], AgentInstanceRow>(
        `${INSTANCE_SELECT} WHERE agent_id = ?
         ORDER BY status = 'running' DESC, last_detected_at DESC LIMIT ?`,
      )
      .all(agentId, limit)
      .map(mapRow);
  }

  getById(id: string): AgentInstanceRecord | null {
    const row = this.db
      .prepare<[string], AgentInstanceRow>(`${INSTANCE_SELECT} WHERE id = ?`)
      .get(id);
    return row ? mapRow(row) : null;
  }

  findIdentity(
    agentId: string,
    processId: number,
    processStartedAt: string,
  ): AgentInstanceRecord | null {
    const row = this.db
      .prepare<[string, number, string], AgentInstanceRow>(
        `${INSTANCE_SELECT}
         WHERE agent_id = ? AND process_id = ? AND process_started_at = ?`,
      )
      .get(agentId, processId, processStartedAt);
    return row ? mapRow(row) : null;
  }

  /** Inserts a new detected instance or revives the matching stopped row. */
  upsertDetected(agentId: string, input: NewAgentInstance): AgentInstanceRecord {
    const existing = this.findIdentity(agentId, input.processId, input.processStartedAt);
    if (existing) {
      this.db
        .prepare(
          `UPDATE agent_instances SET
             process_name = ?,
             executable_path = COALESCE(?, executable_path),
             working_directory = COALESCE(?, working_directory),
             parent_process_id = COALESCE(?, parent_process_id),
             detection_method = ?,
             last_detected_at = ?,
             status = 'running',
             stopped_at = NULL
           WHERE id = ?`,
        )
        .run(
          input.processName,
          input.executablePath ?? null,
          input.workingDirectory ?? null,
          input.parentProcessId ?? null,
          input.detectionMethod,
          input.lastDetectedAt,
          existing.id,
        );
      return this.getById(existing.id)!;
    }

    const id = newId();
    this.db
      .prepare(
        `INSERT INTO agent_instances
           (id, agent_id, process_id, process_name, executable_path, working_directory,
            parent_process_id, process_started_at, detection_method, first_detected_at,
            last_detected_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')`,
      )
      .run(
        id,
        agentId,
        input.processId,
        input.processName,
        input.executablePath ?? null,
        input.workingDirectory ?? null,
        input.parentProcessId ?? null,
        input.processStartedAt,
        input.detectionMethod,
        input.firstDetectedAt,
        input.lastDetectedAt,
      );
    return this.getById(id)!;
  }

  markStopped(instanceId: string, stoppedAt: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE agent_instances SET status = 'stopped', stopped_at = ?
           WHERE id = ? AND status = 'running'`,
        )
        .run(stoppedAt, instanceId).changes > 0
    );
  }

  /** Reconciliation used when an adapter finished scanning its full instance set. */
  reconcileAgent(
    agentId: string,
    detectedIdentities: ReadonlySet<string>,
    stoppedAt: string,
  ): number {
    let stopped = 0;
    for (const running of this.listRunningByAgent(agentId)) {
      const identity = `${running.processId}:${running.processStartedAt}`;
      if (!detectedIdentities.has(identity)) {
        if (this.markStopped(running.id, stoppedAt)) stopped += 1;
      }
    }
    return stopped;
  }

  /** Detection cannot survive an app restart: stale rows are historical only. */
  markAllRunningStopped(stoppedAt: string): number {
    return this.db
      .prepare(
        `UPDATE agent_instances SET status = 'stopped', stopped_at = ?
         WHERE status = 'running'`,
      )
      .run(stoppedAt).changes;
  }

  countRunning(): number {
    const row = this.db
      .prepare<[], { count: number }>(
        `SELECT COUNT(*) AS count FROM agent_instances WHERE status = 'running'`,
      )
      .get();
    return row?.count ?? 0;
  }
}
