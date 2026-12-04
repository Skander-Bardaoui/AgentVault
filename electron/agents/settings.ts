import type { DatabaseService } from '../db/database';
import { isTruthySetting } from '../monitoring/settings';

export const AGENT_SETTING_KEYS = {
  enabled: 'agent_detection_enabled',
  intervalMs: 'agent_detection_interval_ms',
} as const;

export const DEFAULT_AGENT_POLL_INTERVAL_MS = 5_000;
export const MIN_AGENT_POLL_INTERVAL_MS = 2_000;
export const MAX_AGENT_POLL_INTERVAL_MS = 60_000;

export interface AgentDetectionConfiguration {
  enabled: boolean;
  pollIntervalMs: number;
}

export function parseAgentPollInterval(value: string | null | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_AGENT_POLL_INTERVAL_MS;
  }
  return Math.min(
    MAX_AGENT_POLL_INTERVAL_MS,
    Math.max(MIN_AGENT_POLL_INTERVAL_MS, parsed),
  );
}

export function loadAgentDetectionConfiguration(
  db: DatabaseService,
): AgentDetectionConfiguration {
  const settings = db.settings.getAll();
  return {
    enabled: isTruthySetting(settings[AGENT_SETTING_KEYS.enabled], true),
    pollIntervalMs: parseAgentPollInterval(settings[AGENT_SETTING_KEYS.intervalMs]),
  };
}

export function isAgentDetectionSettingKey(key: string): boolean {
  return key === AGENT_SETTING_KEYS.enabled || key === AGENT_SETTING_KEYS.intervalMs;
}
