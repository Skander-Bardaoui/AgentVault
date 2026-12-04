import type {
  AgentDetectionStatusDto,
  BackgroundManagerStatusDto,
  ConversationCaptureStatusDto,
  DetectedAgentDto,
  MonitoringStatusDto,
} from '../channels';
import type { DatabaseService } from '../db/database';
import { ValidationError } from '../db/errors';
import {
  BACKGROUND_SETTING_KEYS,
  loadBackgroundSettings,
  type PauseReason,
} from './settings';

export interface MonitoringServiceLike {
  start(): Promise<MonitoringStatusDto>;
  stop(): Promise<MonitoringStatusDto>;
  getStatus(): MonitoringStatusDto;
}

export interface AgentDetectionServiceLike {
  setEnabled(enabled: boolean): Promise<AgentDetectionStatusDto>;
  getStatus(): AgentDetectionStatusDto;
  listDetectedAgents(): DetectedAgentDto[];
}

export interface ConversationCaptureServiceLike {
  setEnabled(enabled: boolean): ConversationCaptureStatusDto;
  getStatus(): ConversationCaptureStatusDto;
}

interface PauseState {
  monitoring: boolean;
  agentDetection: boolean;
  conversation: boolean;
}

/**
 * Single owner of the long-running background services. It never constructs
 * watchers or scanners itself; it only coordinates the instances created once
 * in the main process, so reopening the renderer cannot duplicate them.
 */
export class BackgroundMonitoringManager {
  private paused = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly db: DatabaseService,
    private readonly monitoring: MonitoringServiceLike,
    private readonly detection: AgentDetectionServiceLike,
    private readonly conversation: ConversationCaptureServiceLike,
  ) {}

  async initialize(): Promise<BackgroundManagerStatusDto> {
    const settings = loadBackgroundSettings(this.db);
    this.paused = settings.paused;
    if (!this.paused && !settings.autoStart) {
      await this.pause('auto-start');
    }
    this.notifyChanged();
    return this.getStatus();
  }

  getStatus(): BackgroundManagerStatusDto {
    const settings = loadBackgroundSettings(this.db);
    return {
      paused: this.paused,
      autoStart: settings.autoStart,
      minimizeToTray: settings.minimizeToTray,
      continueWhenClosed: settings.continueWhenClosed,
      notificationsEnabled: settings.notifications.enabled,
      pauseReason: this.paused ? settings.pauseReason : null,
      monitoring: this.monitoring.getStatus(),
      agentDetection: this.detection.getStatus(),
      conversation: this.conversation.getStatus(),
    };
  }

  async pause(reason: PauseReason = 'manual'): Promise<BackgroundManagerStatusDto> {
    if (this.paused) {
      return this.getStatus();
    }
    const before = this.captureEnabledState();
    this.db.settings.set(BACKGROUND_SETTING_KEYS.pauseState, JSON.stringify(before));
    this.db.settings.set(BACKGROUND_SETTING_KEYS.paused, 'true');
    this.db.settings.set(BACKGROUND_SETTING_KEYS.pauseReason, reason);
    this.paused = true;
    this.notifyChanged();

    const errors: string[] = [];
    try {
      await this.monitoring.stop();
    } catch (error) {
      errors.push(`File monitoring: ${messageOf(error)}`);
    }
    try {
      await this.detection.setEnabled(false);
    } catch (error) {
      errors.push(`Agent detection: ${messageOf(error)}`);
    }
    try {
      this.conversation.setEnabled(false);
    } catch (error) {
      errors.push(`Conversation capture: ${messageOf(error)}`);
    }
    this.notifyChanged();
    if (errors.length > 0) {
      throw new ValidationError(`Monitoring was paused with warnings. ${errors.join(' ')}`);
    }
    return this.getStatus();
  }

  async resume(): Promise<BackgroundManagerStatusDto> {
    if (!this.paused) {
      return this.getStatus();
    }
    const state = this.restoreState();
    const errors: string[] = [];
    if (state.monitoring) {
      try {
        await this.monitoring.start();
      } catch (error) {
        errors.push(`File monitoring: ${messageOf(error)}`);
      }
    }
    if (state.agentDetection) {
      try {
        await this.detection.setEnabled(true);
      } catch (error) {
        errors.push(`Agent detection: ${messageOf(error)}`);
      }
    }
    if (state.conversation) {
      try {
        this.conversation.setEnabled(true);
      } catch (error) {
        errors.push(`Conversation capture: ${messageOf(error)}`);
      }
    }

    if (errors.length === 0) {
      this.paused = false;
      this.db.settings.set(BACKGROUND_SETTING_KEYS.paused, 'false');
      this.db.settings.delete(BACKGROUND_SETTING_KEYS.pauseReason);
      this.db.settings.delete(BACKGROUND_SETTING_KEYS.pauseState);
    }
    this.notifyChanged();
    if (errors.length > 0) {
      throw new ValidationError(`Monitoring could not fully resume. ${errors.join(' ')}`);
    }
    return this.getStatus();
  }

  getRunningAgents(): Array<{ key: string; name: string }> {
    try {
      return this.detection
        .listDetectedAgents()
        .filter((agent) => agent.activeInstanceCount > 0 || agent.state === 'running')
        .map((agent) => ({ key: agent.agentKey, name: agent.name }));
    } catch {
      return [];
    }
  }

  async setAutoStart(enabled: boolean): Promise<BackgroundManagerStatusDto> {
    this.db.settings.set(BACKGROUND_SETTING_KEYS.autoStart, enabled ? 'true' : 'false');
    if (!enabled && !this.paused) {
      return this.pause('auto-start');
    }
    if (enabled && this.paused) {
      const settings = loadBackgroundSettings(this.db);
      if (settings.pauseReason === 'auto-start') {
        return this.resume();
      }
    }
    this.notifyChanged();
    return this.getStatus();
  }

  /** Restarts watchers when the watcher engine stopped but the user did not pause. */
  async recoverMonitoring(): Promise<boolean> {
    if (this.paused) return false;
    const status = this.monitoring.getStatus();
    if (!status.enabled || status.status !== 'paused') return false;
    await this.monitoring.start();
    this.notifyChanged();
    return true;
  }

  onStatusChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.listeners.clear();
  }

  private captureEnabledState(): PauseState {
    return {
      monitoring: this.monitoring.getStatus().enabled,
      agentDetection: this.detection.getStatus().enabled,
      conversation: this.conversation.getStatus().enabled,
    };
  }

  private restoreState(): PauseState {
    const raw = this.db.settings.get(BACKGROUND_SETTING_KEYS.pauseState);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<PauseState>;
        if (
          typeof parsed.monitoring === 'boolean' &&
          typeof parsed.agentDetection === 'boolean' &&
          typeof parsed.conversation === 'boolean'
        ) {
          return {
            monitoring: parsed.monitoring,
            agentDetection: parsed.agentDetection,
            conversation: parsed.conversation,
          };
        }
      } catch {
        // Fall through to the conservative default.
      }
    }
    return { monitoring: true, agentDetection: true, conversation: true };
  }

  private notifyChanged(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // A tray refresh must never break the monitoring coordinator.
      }
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
