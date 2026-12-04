import type { DatabaseService } from '../db/database';
import type { ConversationSettings } from './types';

export const CONVERSATION_SETTING_KEYS = {
  enabled: 'conversation_capture_enabled',
  includeHistory: 'conversation_capture_include_history',
  intervalMs: 'conversation_capture_interval_ms',
} as const;

export const DEFAULT_CONVERSATION_POLL_INTERVAL_MS = 3000;
const MIN_CONVERSATION_POLL_INTERVAL_MS = 1000;
const MAX_CONVERSATION_POLL_INTERVAL_MS = 60_000;

export const CONVERSATION_HISTORY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const CONVERSATION_IDLE_AFTER_MS = 30 * 60 * 1000;
export const CONVERSATION_ACTIVE_PROMPT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function parseConversationInterval(value: string | null | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_CONVERSATION_POLL_INTERVAL_MS;
  }
  return Math.min(
    MAX_CONVERSATION_POLL_INTERVAL_MS,
    Math.max(MIN_CONVERSATION_POLL_INTERVAL_MS, parsed),
  );
}

function isTruthy(value: string | null | undefined, fallback: boolean): boolean {
  if (value === null || value === undefined) return fallback;
  return value !== 'false';
}

export function loadConversationSettings(db: DatabaseService): ConversationSettings {
  const settings = db.settings.getAll();
  return {
    enabled: isTruthy(settings[CONVERSATION_SETTING_KEYS.enabled], true),
    includeHistory: isTruthy(settings[CONVERSATION_SETTING_KEYS.includeHistory], true),
    intervalMs: parseConversationInterval(settings[CONVERSATION_SETTING_KEYS.intervalMs]),
  };
}

export function isConversationSettingKey(key: string): boolean {
  return Object.values(CONVERSATION_SETTING_KEYS).includes(
    key as (typeof CONVERSATION_SETTING_KEYS)[keyof typeof CONVERSATION_SETTING_KEYS],
  );
}
