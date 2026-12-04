import type {
  BackgroundHealthComponentDto,
  BackgroundHealthDto,
  BackgroundHealthEventDto,
  BackgroundHealthOverall,
} from '../channels';
import type { CodeAnalysisStatus } from '../codeintel/code-analysis-service';
import type { CorrelationEngineStatus } from '../correlation/prompt-file-correlation-engine';
import type { DatabaseService } from '../db/database';
import type { SessionDto } from '../channels';
import type {
  BackgroundManagerStatusDto,
} from '../channels';
import type { BackgroundNotificationService } from './background-notification-service';

export interface BackgroundManagerLike {
  getStatus(): BackgroundManagerStatusDto;
  getRunningAgents(): Array<{ key: string; name: string }>;
  recoverMonitoring(): Promise<boolean>;
}

export interface CorrelationStatusLike {
  getStatus(): CorrelationEngineStatus;
}

export interface CodeAnalysisStatusLike {
  getStatus(): CodeAnalysisStatus;
}

export interface MonitoringHealthOptions {
  intervalMs?: number;
  now?: () => number;
  onChecked?: (health: BackgroundHealthDto) => void;
  onRecordError?: (source: string, message: string) => void;
}

const DEFAULT_INTERVAL_MS = 15_000;
const MAX_RECENT_ERRORS = 50;
const MAX_NOTIFICATIONS_PER_TICK = 3;

/**
 * Observes the existing background services and the local database. It does
 * not own watchers; it only probes health, records bounded diagnostics and
 * asks the coordinator to recover a watcher engine that stopped unexpectedly.
 */
export class MonitoringHealthService {
  private timer: NodeJS.Timeout | null = null;
  private disposed = false;
  private checking = false;
  private health: BackgroundHealthDto | null = null;
  private lastMonitoringState: string | null = null;
  private agentBaseline: Set<string> | null = null;
  private sessionBaseline: Map<string, SessionDto['status']> | null = null;
  private readonly recentErrors: BackgroundHealthEventDto[] = [];

  constructor(
    private readonly db: DatabaseService,
    private readonly manager: BackgroundManagerLike,
    private readonly correlation: CorrelationStatusLike,
    private readonly codeAnalysis: CodeAnalysisStatusLike,
    private readonly notifications: BackgroundNotificationService,
    private readonly options: MonitoringHealthOptions = {},
  ) {}

  start(): void {
    if (this.timer !== null || this.disposed) return;
    void this.refresh().catch(() => undefined);
    this.timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, this.options.intervalMs ?? DEFAULT_INTERVAL_MS);
    this.timer.unref?.();
  }

  getHealth(): BackgroundHealthDto {
    return this.health ?? this.snapshot();
  }

  async refresh(): Promise<BackgroundHealthDto> {
    if (this.disposed || this.checking) {
      return this.getHealth();
    }
    this.checking = true;
    try {
      const status = this.manager.getStatus();
      if (
        !this.manager.getStatus().paused &&
        status.monitoring.enabled &&
        status.monitoring.status === 'paused'
      ) {
        try {
          if (await this.manager.recoverMonitoring()) {
            this.recordError('monitoring', 'File watchers stopped unexpectedly and were restarted.');
          }
        } catch (error) {
          this.recordError('monitoring', `Watcher restart failed: ${messageOf(error)}`);
        }
      }

      const health = this.snapshot();
      this.health = health;
      this.evaluateTransitions(health);
      this.options.onChecked?.(health);
      return health;
    } finally {
      this.checking = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.health = null;
  }

  private snapshot(): BackgroundHealthDto {
    const status = this.manager.getStatus();
    const components: BackgroundHealthComponentDto[] = [];

    const monitoring = status.monitoring;
    components.push({
      id: 'monitoring',
      label: 'File monitoring',
      state:
        monitoring.status === 'active'
          ? 'active'
          : monitoring.status === 'error'
            ? 'error'
            : monitoring.status === 'paused'
              ? 'paused'
              : 'disabled',
      detail: `${monitoring.watchedDirectories} watchers · ${monitoring.processedEvents} events processed`,
      lastActivityAt: monitoring.lastEventAt,
      errors: monitoring.errors,
    });

    const detection = status.agentDetection;
    components.push({
      id: 'agent_detection',
      label: 'Agent detection',
      state: detection.state === 'active' ? 'active' : detection.state,
      detail: `${detection.detectedAgents} agents · ${detection.runningInstances} running processes`,
      lastActivityAt: detection.lastScanAt,
      errors: detection.errors,
    });

    const conversation = status.conversation;
    components.push({
      id: 'conversation_capture',
      label: 'Conversation capture',
      state: conversation.enabled ? 'active' : 'paused',
      detail: `${conversation.capturedSessions} sessions · ${conversation.capturedPrompts} prompts`,
      lastActivityAt: conversation.lastPollAt,
      errors: conversation.errors,
    });

    let databaseOk = true;
    let databaseDetail = 'Connected';
    try {
      const info = this.db.getInfo();
      databaseDetail = `schema v${info.schemaVersion} · ${formatBytes(info.sizeBytes)}`;
    } catch (error) {
      databaseOk = false;
      databaseDetail = `Unavailable: ${messageOf(error)}`;
      this.recordError('database', databaseDetail);
    }
    components.push({
      id: 'database',
      label: 'Local SQLite vault',
      state: databaseOk ? 'ok' : 'error',
      detail: databaseDetail,
      lastActivityAt: null,
      errors: databaseOk ? [] : [databaseDetail],
    });

    let correlationStatus: CorrelationEngineStatus | null = null;
    try {
      correlationStatus = this.correlation.getStatus();
    } catch (error) {
      this.recordError('correlation', messageOf(error));
    }
    components.push({
      id: 'correlation',
      label: 'Prompt correlation queue',
      state: 'active',
      detail: correlationStatus
        ? `${correlationStatus.queued} queued · ${correlationStatus.processed} processed`
        : 'Status unavailable',
      lastActivityAt: null,
      errors: correlationStatus ? [] : ['Status unavailable'],
    });

    let codeStatus: CodeAnalysisStatus | null = null;
    try {
      codeStatus = this.codeAnalysis.getStatus();
    } catch (error) {
      this.recordError('code_analysis', messageOf(error));
    }
    components.push({
      id: 'code_analysis',
      label: 'Code intelligence',
      state: codeStatus && codeStatus.failed > 0 ? 'error' : 'active',
      detail: codeStatus
        ? `${codeStatus.queued} queued · ${codeStatus.processed} analyzed · ${codeStatus.failed} failed`
        : 'Status unavailable',
      lastActivityAt: null,
      errors: codeStatus && codeStatus.failed > 0
        ? [`${codeStatus.failed} analysis operation(s) failed.`]
        : [],
    });

    const hasErrors =
      !databaseOk ||
      monitoring.status === 'error' ||
      detection.state === 'error' ||
      components.some((component) => component.state === 'error');
    const overall: BackgroundHealthOverall = status.paused
      ? 'paused'
      : hasErrors
        ? 'error'
        : components.some((component) => component.errors.length > 0)
          ? 'degraded'
          : 'healthy';

    return {
      overall,
      checkedAt: new Date(this.options.now?.() ?? Date.now()).toISOString(),
      paused: status.paused,
      databaseOk,
      components,
      queues: {
        correlationQueued: correlationStatus?.queued ?? 0,
        codeAnalysisQueued: codeStatus?.queued ?? 0,
        codeAnalysisFailed: codeStatus?.failed ?? 0,
      },
      recentErrors: [...this.recentErrors],
    };
  }

  private evaluateTransitions(health: BackgroundHealthDto): void {
    const status = this.manager.getStatus();
    const monitoringState = status.monitoring.status;
    if (this.lastMonitoringState !== null && monitoringState !== this.lastMonitoringState) {
      if (monitoringState === 'error') {
        this.recordError('monitoring', 'File monitoring reported an error.');
        this.notifications.notify({
          type: 'monitoring_health',
          title: 'AgentVault monitoring needs attention',
          body: 'File monitoring reported an error. Open AgentVault to review the details.',
          dedupeKey: 'monitoring:error',
          cooldownMs: 5 * 60_000,
        });
      } else if (this.lastMonitoringState === 'error' && monitoringState === 'active') {
        this.notifications.notify({
          type: 'monitoring_health',
          title: 'AgentVault monitoring recovered',
          body: 'File monitoring is active again.',
          dedupeKey: 'monitoring:recovered',
          cooldownMs: 5 * 60_000,
        });
      }
    }
    this.lastMonitoringState = monitoringState;

    this.evaluateAgents();
    this.evaluateSessions();

    if (!health.databaseOk) {
      this.notifications.notify({
        type: 'monitoring_health',
        title: 'AgentVault database unavailable',
        body: 'The local vault could not be read. Background services may be paused.',
        dedupeKey: 'database:error',
        cooldownMs: 10 * 60_000,
      });
    }
  }

  private evaluateAgents(): void {
    try {
      const enabled = this.manager.getStatus().agentDetection.enabled;
      const running = this.manager.getRunningAgents();
      const active = new Set(running.map((agent) => agent.key));
      if (this.agentBaseline === null || !enabled) {
        this.agentBaseline = active;
        return;
      }
      let notified = 0;
      for (const agent of running) {
        if (notified >= MAX_NOTIFICATIONS_PER_TICK) break;
        if (this.agentBaseline.has(agent.key)) continue;
        const shown = this.notifications.notify({
          type: 'agent_detected',
          title: 'AI agent detected',
          body: `${agent.name} is running. AgentVault is monitoring its activity locally.`,
          dedupeKey: `agent:${agent.key}`,
          cooldownMs: 30 * 60_000,
        });
        if (shown) notified += 1;
      }
      this.agentBaseline = active;
    } catch (error) {
      this.recordError('agent_detection', messageOf(error));
    }
  }

  private evaluateSessions(): void {
    let sessions: SessionDto[];
    try {
      sessions = this.db.sessions.list({ limit: 50, offset: 0 });
    } catch (error) {
      this.recordError('session_observer', messageOf(error));
      return;
    }
    const current = new Map(sessions.map((session) => [session.id, session.status]));
    if (this.sessionBaseline === null) {
      this.sessionBaseline = current;
      return;
    }

    let notified = 0;
    for (const session of sessions) {
      if (notified >= MAX_NOTIFICATIONS_PER_TICK) break;
      const previous = this.sessionBaseline.get(session.id);
      if (previous === undefined) {
        const startedAt = Date.parse(session.startedAt);
        const recent =
          Number.isFinite(startedAt) &&
          (this.options.now?.() ?? Date.now()) - startedAt < 5 * 60_000;
        if (!recent) continue;
        if (this.notifications.notify({
          type: 'new_session',
          title: 'New AI session captured',
          body: session.agentName
            ? `${session.agentName} started a new session. Details stay in the local vault.`
            : 'A new AI session was captured locally.',
          dedupeKey: `session:new:${session.id}`,
          cooldownMs: 60_000,
        })) {
          notified += 1;
        }
      } else if (previous !== 'completed' && session.status === 'completed') {
        if (this.notifications.notify({
          type: 'session_completed',
          title: 'AI session completed',
          body: 'A captured session has completed.',
          dedupeKey: `session:completed:${session.id}`,
          cooldownMs: 60_000,
        })) {
          notified += 1;
        }
      }
    }
    this.sessionBaseline = current;
  }

  private recordError(source: string, message: string): void {
    const cutoff = (this.options.now?.() ?? Date.now()) - 60_000;
    const duplicate = this.recentErrors.some(
      (entry) =>
        entry.source === source &&
        entry.message === message &&
        new Date(entry.at).getTime() >= cutoff,
    );
    if (duplicate) return;
    const event: BackgroundHealthEventDto = {
      at: new Date(this.options.now?.() ?? Date.now()).toISOString(),
      source,
      message: message.slice(0, 500),
    };
    this.recentErrors.push(event);
    while (this.recentErrors.length > MAX_RECENT_ERRORS) {
      this.recentErrors.shift();
    }
    this.options.onRecordError?.(source, event.message);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
