import type {
  AgentCaptureStatusDto,
  ConversationCaptureStatusDto,
  IntegrationStatus,
} from '../channels';
import type { DatabaseService } from '../db/database';
import { AgentEventNormalizer } from './event-normalizer';
import { ConversationPersistenceService } from './conversation-persistence-service';
import { FileCorrelationService } from './file-correlation-service';
import { SessionTrackingService } from './session-tracking-service';
import {
  CONVERSATION_IDLE_AFTER_MS,
  CONVERSATION_SETTING_KEYS,
  loadConversationSettings,
} from './settings';
import type {
  AdapterAvailability,
  AdapterPollResult,
  AgentConversationAdapter,
  AdapterSetupResult,
  ConversationCorrelationHooks,
  ConversationSettings,
} from './types';

const MAX_PAGES_PER_ADAPTER = 3;
const MAX_ERRORS = 20;
const CORRELATION_INTERVAL_MS = 15_000;
const INTEGRATION_REFRESH_MS = 60_000;
const IDLE_SWEEP_MS = 5 * 60_000;

const EMPTY_AVAILABILITY: AdapterAvailability = {
  available: false,
  notSupported: false,
  requiresSetup: false,
  setupAction: null,
  detail: 'Capture has not been probed yet.',
};

export interface ConversationCaptureServiceOptions {
  now?: () => number;
  correlationHooks?: ConversationCorrelationHooks;
}

export class ConversationCaptureService {
  private settings: ConversationSettings;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private disposed = false;

  private readonly normalizer = new AgentEventNormalizer();
  private readonly sessionTracking: SessionTrackingService;
  private readonly persistence: ConversationPersistenceService;
  private readonly correlation: FileCorrelationService;
  private readonly availabilities = new Map<string, AdapterAvailability>();

  private lastPollAt: string | null = null;
  private lastPollDurationMs: number | null = null;
  private lastErrors: string[] = [];
  private lastCorrelationAt = 0;
  private lastIntegrationRefreshAt = 0;
  private lastIdleSweepAt = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly adapters: AgentConversationAdapter[],
    private readonly options: ConversationCaptureServiceOptions = {},
  ) {
    this.settings = loadConversationSettings(db);
    this.sessionTracking = new SessionTrackingService(db);
    this.persistence = new ConversationPersistenceService(
      db,
      this.sessionTracking,
      options.correlationHooks ?? {},
    );
    this.correlation = new FileCorrelationService(db);
  }

  initialize(): void {
    this.settings = loadConversationSettings(this.db);
    this.applyIncludeHistory(this.settings.includeHistory);
    this.autoSetupAdapters();
    this.sessionTracking.repairProjectAttribution();
    this.sessionTracking.markInterruptedSessionsIdle();
    this.refreshIntegrationStatuses();
    if (this.settings.enabled) {
      this.startTimer();
      this.scheduleImmediatePoll();
    }
  }

  async refresh(): Promise<ConversationCaptureStatusDto> {
    if (this.settings.enabled && !this.disposed) {
      await this.pollOnce();
    }
    return this.getStatus();
  }

  reloadConfiguration(): ConversationCaptureStatusDto {
    const previous = this.settings;
    this.settings = loadConversationSettings(this.db);
    this.applyIncludeHistory(this.settings.includeHistory);
    if (!previous.enabled && this.settings.enabled) {
      this.startTimer();
      this.scheduleImmediatePoll();
    } else if (previous.enabled && !this.settings.enabled) {
      this.stopTimer();
      this.sessionTracking.markInterruptedSessionsIdle();
    } else if (previous.intervalMs !== this.settings.intervalMs && this.timer !== null) {
      this.stopTimer();
      this.startTimer();
    }
    return this.getStatus();
  }

  setEnabled(enabled: boolean): ConversationCaptureStatusDto {
    this.settings = { ...this.settings, enabled };
    this.db.settings.set(CONVERSATION_SETTING_KEYS.enabled, enabled ? 'true' : 'false');
    if (enabled) {
      this.startTimer();
      this.scheduleImmediatePoll();
    } else {
      this.stopTimer();
      this.sessionTracking.markInterruptedSessionsIdle();
    }
    return this.getStatus();
  }

  setIncludeHistory(includeHistory: boolean): ConversationCaptureStatusDto {
    const wasEnabled = this.settings.includeHistory;
    this.settings = { ...this.settings, includeHistory };
    this.db.settings.set(
      CONVERSATION_SETTING_KEYS.includeHistory,
      includeHistory ? 'true' : 'false',
    );
    this.applyIncludeHistory(includeHistory);
    if (includeHistory && !wasEnabled) {
      for (const adapter of this.adapters) {
        if (adapter.supported) {
          this.db.captureSources.clearForAgent(adapter.agentKey);
        }
      }
      if (this.settings.enabled) this.scheduleImmediatePoll();
    }
    return this.getStatus();
  }

  installOpenCodePlugin(): AdapterSetupResult & { status: ConversationCaptureStatusDto } {
    const adapter = this.adapters.find((entry) => entry.agentKey === 'opencode');
    if (!adapter || !adapter.supported || !adapter.setup) {
      return {
        ok: false,
        detail: 'The OpenCode capture plugin is not available in this build.',
        status: this.getStatus(),
      };
    }
    const result = adapter.setup();
    this.lastErrors = result.ok ? [] : [result.detail];
    return { ...result, status: this.getStatus() };
  }

  getStatus(): ConversationCaptureStatusDto {
    const totals = this.db.conversationEvents.totals();
    const agents = this.adapters.map((adapter) => this.agentStatus(adapter));
    return {
      enabled: this.settings.enabled,
      polling: this.timer !== null,
      intervalMs: this.settings.intervalMs,
      includeHistory: this.settings.includeHistory,
      lastPollAt: this.lastPollAt,
      lastPollDurationMs: this.lastPollDurationMs,
      capturedSessions: totals.capturedSessionCount,
      capturedPrompts: totals.capturedPromptCount,
      capturedResponses: totals.capturedResponseCount,
      toolEvents: totals.toolEventCount,
      agents,
      errors: this.lastErrors.slice(0, MAX_ERRORS),
    };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.stopTimer();
    await Promise.allSettled(this.adapters.map((adapter) => adapter.dispose()));
    this.sessionTracking.clearCache();
  }

  async pollOnce(): Promise<void> {
    if (this.inFlight) {
      return this.inFlight;
    }
    if (this.disposed || !this.settings.enabled) {
      return;
    }
    this.inFlight = this.runPoll();
    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }

  private async runPoll(): Promise<void> {
    const started = this.options.now?.() ?? Date.now();
    this.lastPollAt = new Date(started).toISOString();
    const errors: string[] = [];

    this.autoSetupAdapters();
    for (const adapter of this.adapters) {
      if (this.disposed || !this.settings.enabled) break;
      if (!adapter.supported) {
        this.availabilities.set(adapter.agentKey, this.probeAvailability(adapter));
        continue;
      }
      let page = 0;
      let hasMore = true;
      while (hasMore && page < MAX_PAGES_PER_ADAPTER && !this.disposed) {
        page += 1;
        let result: AdapterPollResult;
        try {
          result = await adapter.poll();
        } catch (error) {
          this.pushError(errors, `${adapter.agentKey}: capture poll failed: ${messageOf(error)}`);
          break;
        }
        this.availabilities.set(adapter.agentKey, result.availability);
        for (const error of result.errors.slice(0, 5)) {
          this.pushError(errors, `${adapter.agentKey}: ${error}`);
        }
        hasMore = result.hasMore;

        const normalized = this.normalizer.normalizeAll(result.events);
        for (const error of normalized.errors.slice(0, 5)) {
          this.pushError(errors, error);
        }
        if (normalized.errors.length > 5) {
          this.pushError(
            errors,
            `${adapter.agentKey}: ${normalized.errors.length - 5} more normalization errors.`,
          );
        }

        try {
          const summary = this.persistence.persist(normalized.events);
          if (summary.captureErrors > 0) {
            this.pushError(
              errors,
              `${adapter.agentKey}: ${summary.captureErrors} event(s) could not be correlated safely.`,
            );
          }
          adapter.acknowledge();
        } catch (error) {
          // Do not acknowledge: the adapter re-delivers the same lines and the
          // dedupe keys make the replay idempotent.
          this.pushError(
            errors,
            `${adapter.agentKey}: could not persist captured events: ${messageOf(error)}`,
          );
          break;
        }

        if (hasMore) {
          await yieldToEventLoop();
        }
      }
      await yieldToEventLoop();
    }

    const now = this.options.now?.() ?? Date.now();
    if (now - this.lastCorrelationAt >= CORRELATION_INTERVAL_MS) {
      try {
        this.correlation.correlate(now);
      } catch (error) {
        this.pushError(errors, `File candidate correlation failed: ${messageOf(error)}`);
      }
      this.lastCorrelationAt = now;
    }
    if (now - this.lastIdleSweepAt >= IDLE_SWEEP_MS) {
      try {
        this.sessionTracking.sweepIdle(
          new Date(now - CONVERSATION_IDLE_AFTER_MS).toISOString(),
        );
      } catch (error) {
        this.pushError(errors, `Idle session sweep failed: ${messageOf(error)}`);
      }
      this.lastIdleSweepAt = now;
    }
    if (now - this.lastIntegrationRefreshAt >= INTEGRATION_REFRESH_MS) {
      this.refreshIntegrationStatuses();
      this.lastIntegrationRefreshAt = now;
    }

    this.lastErrors = errors.slice(0, MAX_ERRORS);
    this.lastPollDurationMs = (this.options.now?.() ?? Date.now()) - started;
  }

  private agentStatus(adapter: AgentConversationAdapter): AgentCaptureStatusDto {
    const availability = this.probeAvailability(adapter);
    const stats = this.db.conversationEvents.statsForAgent(adapter.agentKey);
    const captureStatus = deriveCaptureStatus(adapter, availability, stats);
    return {
      agentKey: adapter.agentKey,
      name: adapter.name,
      mechanism: adapter.mechanism,
      sourceLabel: adapter.sourceLabel,
      captureStatus,
      integrationStatus: deriveIntegrationStatus(adapter, availability, stats),
      enabled: this.settings.enabled && adapter.supported,
      available: availability.available,
      capturedSessionCount: stats.capturedSessionCount,
      capturedPromptCount: stats.capturedPromptCount,
      capturedResponseCount: stats.capturedResponseCount,
      toolEventCount: stats.toolEventCount,
      lastEventAt: stats.lastEventAt,
      detail: availability.detail,
      requiresSetup: availability.requiresSetup,
      setupAction: availability.setupAction,
    };
  }

  private probeAvailability(adapter: AgentConversationAdapter): AdapterAvailability {
    if (!adapter.supported) {
      return this.availabilities.get(adapter.agentKey) ?? {
        ...EMPTY_AVAILABILITY,
        notSupported: true,
        detail: adapter.sourceLabel,
      };
    }
    try {
      const availability = adapter.availability?.();
      if (availability) {
        this.availabilities.set(adapter.agentKey, availability);
        return availability;
      }
    } catch {
      // fall back to the last known probe
    }
    return this.availabilities.get(adapter.agentKey) ?? EMPTY_AVAILABILITY;
  }

  private refreshIntegrationStatuses(): void {
    for (const adapter of this.adapters) {
      const record = this.db.agents.getByAgentKey(adapter.agentKey);
      if (!record) continue;
      const availability = this.probeAvailability(adapter);
      const stats = this.db.conversationEvents.statsForAgent(adapter.agentKey);
      const status = deriveIntegrationStatus(adapter, availability, stats);
      if (record.integrationStatus !== status) {
        this.db.agents.setIntegrationStatus(adapter.agentKey, status);
      }
    }
  }

  private applyIncludeHistory(includeHistory: boolean): void {
    for (const adapter of this.adapters) {
      adapter.setIncludeHistory?.(includeHistory);
    }
  }

  private autoSetupAdapters(): void {
    for (const adapter of this.adapters) {
      if (!adapter.supported || !adapter.autoSetup) continue;
      try {
        adapter.autoSetup();
      } catch {
        // A failed automatic setup must never break capture polling.
      }
    }
  }

  private startTimer(): void {
    if (this.timer !== null || this.disposed) return;
    this.timer = setInterval(() => {
      void this.pollOnce().catch(() => {
        // Errors are recorded inside runPoll.
      });
    }, this.settings.intervalMs);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private scheduleImmediatePoll(): void {
    setTimeout(() => {
      void this.pollOnce().catch(() => {
        // Errors are recorded inside runPoll.
      });
    }, 0);
  }

  private pushError(errors: string[], message: string): void {
    if (errors.length < MAX_ERRORS && !errors.includes(message)) {
      errors.push(message);
    }
  }
}

function deriveCaptureStatus(
  adapter: AgentConversationAdapter,
  availability: AdapterAvailability,
  stats: {
    capturedSessionCount: number;
    capturedPromptCount: number;
    capturedResponseCount: number;
    toolEventCount: number;
  },
): AgentCaptureStatusDto['captureStatus'] {
  if (!adapter.supported || availability.notSupported) return 'not_supported';
  if (!availability.available || availability.requiresSetup) return 'unavailable';
  if (stats.capturedPromptCount > 0 && stats.capturedResponseCount > 0) return 'connected';
  if (
    stats.capturedPromptCount > 0 ||
    stats.capturedResponseCount > 0 ||
    stats.toolEventCount > 0 ||
    stats.capturedSessionCount > 0
  ) {
    return 'partial';
  }
  return 'unavailable';
}

function deriveIntegrationStatus(
  adapter: AgentConversationAdapter,
  availability: AdapterAvailability,
  stats: { capturedPromptCount: number; capturedResponseCount: number },
): IntegrationStatus {
  if (!adapter.supported || availability.notSupported) return 'not_integrated';
  if (availability.requiresSetup) return 'pending_setup';
  if (!availability.available) return 'not_integrated';
  if (stats.capturedPromptCount > 0 && stats.capturedResponseCount > 0) return 'integrated';
  return 'pending_setup';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
