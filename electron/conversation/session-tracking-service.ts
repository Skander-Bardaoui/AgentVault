import type { SessionDto } from '../channels';
import type { DatabaseService } from '../db/database';
import type { AgentRegistryRecord } from '../db/repositories/agents';
import { canonicalPath, pathKey } from '../monitoring/paths';
import { ConversationProjectResolver } from './project-resolver';
import type { NormalizedConversationEvent } from './types';

export interface EnsuredSession {
  session: SessionDto;
  agent: AgentRegistryRecord;
}

export function titleFromPrompt(text: string, fallback: string): string {
  const flattened = text.replace(/\s+/g, ' ').trim();
  if (flattened.length === 0) return fallback;
  return flattened.length > 80 ? `${flattened.slice(0, 77)}...` : flattened;
}

export class SessionTrackingService {
  private readonly resolver: ConversationProjectResolver;

  constructor(private readonly db: DatabaseService) {
    this.resolver = new ConversationProjectResolver(db);
  }

  ensureSession(event: NormalizedConversationEvent): EnsuredSession {
    const agent = this.db.agents.getByAgentKey(event.agentKey);
    if (!agent) {
      throw new Error(`Agent ${event.agentKey} is not registered.`);
    }

    const existing = this.db.sessions.findByExternal(agent.id, event.sessionExternalId);
    if (existing) {
      return { session: this.touchExisting(existing, event), agent };
    }

    const workingDirectory = event.workingDirectory
      ? canonicalPath(event.workingDirectory)
      : 'Not reported';
    const project = this.resolver.resolve(
      workingDirectory === 'Not reported' ? null : workingDirectory,
    );
    const instance = this.findInstance(agent.id, workingDirectory);
    const title =
      event.sessionTitle ?? titleFromPrompt(event.promptText ?? '', `${agent.name} session`);

    const session = this.db.sessions.create({
      agentId: agent.id,
      agentInstanceId: instance?.id ?? null,
      externalSessionId: event.sessionExternalId,
      projectId: project?.id ?? null,
      title,
      workingDirectory,
      startedAt: event.timestamp,
      status: 'active',
      captureSource: event.captureSource,
      captureCompleteness: 'none',
      lastCapturedAt: event.timestamp,
    });
    if (project) {
      this.db.projects.touchActivity(project.id, event.timestamp);
    }
    return { session, agent };
  }

  touch(sessionId: string, at: string): void {
    this.db
      .connection
      .prepare(
        `UPDATE sessions SET
           status = CASE WHEN status = 'completed' THEN status ELSE 'active' END,
           last_captured_at = CASE
             WHEN last_captured_at IS NULL OR last_captured_at < ? THEN ?
             ELSE last_captured_at
           END
         WHERE id = ?`,
      )
      .run(at, at, sessionId);
  }

  refreshCompleteness(sessionId: string): void {
    const row = this.db
      .connection
      .prepare<[string], { prompts: number; responses: number }>(
        `SELECT COUNT(*) AS prompts,
                SUM(CASE WHEN response_text IS NOT NULL AND length(response_text) > 0
                         THEN 1 ELSE 0 END) AS responses
         FROM prompts WHERE session_id = ?`,
      )
      .get(sessionId);
    const prompts = row?.prompts ?? 0;
    const responses = row?.responses ?? 0;
    const completeness =
      prompts === 0 ? 'none' : responses >= prompts ? 'complete' : 'partial';
    this.db
      .connection
      .prepare('UPDATE sessions SET capture_completeness = ? WHERE id = ?')
      .run(completeness, sessionId);
  }

  endSession(sessionId: string, at: string): void {
    this.db.sessions.updateStatus(sessionId, 'completed', at);
    this.touch(sessionId, at);
    this.refreshCompleteness(sessionId);
  }

  markInterruptedSessionsIdle(): number {
    return this.db.sessions.markCapturedSessionsIdle();
  }

  repairProjectAttribution(): number {
    const rows = this.db.connection
      .prepare<
        [],
        { id: string; project_path: string | null; working_directory: string }
      >(
        `SELECT s.id, p.absolute_path AS project_path, s.working_directory
         FROM sessions s LEFT JOIN projects p ON p.id = s.project_id`,
      )
      .all();
    let updated = 0;
    for (const row of rows) {
      if (!row.working_directory || row.working_directory === 'Not reported') continue;
      const project = this.resolver.resolve(row.working_directory);
      if (!project) continue;
      const currentLength = row.project_path?.length ?? 0;
      if (project.absolutePath.length <= currentLength) continue;
      this.db.sessions.updateCapture(row.id, { projectId: project.id });
      updated += 1;
    }
    return updated;
  }

  sweepIdle(activeCutoff: string): number {
    return this.db.sessions.idleCapturedSessions(activeCutoff);
  }

  clearCache(): void {
    this.resolver.clear();
  }

  private touchExisting(session: SessionDto, event: NormalizedConversationEvent): SessionDto {
    const resolved = event.workingDirectory
      ? this.resolver.resolve(event.workingDirectory)
      : null;
    // Older sessions may be attached to a broad ancestor project (for example
    // a home-directory project). Promote them once a more specific project for
    // their working directory resolves.
    const currentProjectLength = session.projectPath?.length ?? 0;
    const project =
      resolved &&
      (session.projectId === null || resolved.absolutePath.length > currentProjectLength)
        ? resolved
        : null;
    const suppliedDirectory = event.workingDirectory
      ? canonicalPath(event.workingDirectory)
      : null;
    const updateDirectory =
      suppliedDirectory &&
      (session.workingDirectory === 'Not reported' ||
        pathKey(session.workingDirectory) !== pathKey(suppliedDirectory));

    if (project || updateDirectory || session.status !== 'active') {
      this.db.sessions.updateCapture(session.id, {
        projectId: project?.id ?? undefined,
        workingDirectory: updateDirectory ? suppliedDirectory : undefined,
        status: session.status === 'completed' ? 'completed' : 'active',
        lastCapturedAt: event.timestamp,
      });
    }
    this.touch(session.id, event.timestamp);
    if (project) {
      this.db.projects.touchActivity(project.id, event.timestamp);
    }
    return this.db.sessions.getById(session.id) ?? session;
  }

  private findInstance(agentId: string, workingDirectory: string) {
    const running = this.db.agentInstances.listRunningByAgent(agentId);
    if (running.length === 0) return null;
    const key = workingDirectory === 'Not reported' ? null : pathKey(workingDirectory);
    if (key) {
      const exact = running.find(
        (instance) => instance.workingDirectory && pathKey(instance.workingDirectory) === key,
      );
      if (exact) return exact;
    }
    return running.length === 1 ? running[0] : null;
  }
}
