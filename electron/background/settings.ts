import type { DatabaseService } from '../db/database';

export const BACKGROUND_SETTING_KEYS = {
  minimizeToTray: 'background_minimize_to_tray',
  continueWhenClosed: 'background_continue_monitoring_when_closed',
  autoStart: 'background_auto_start',
  paused: 'background_paused',
  pauseState: 'background_pause_state',
  pauseReason: 'background_pause_reason',
  notificationsEnabled: 'notifications_enabled',
  notificationsAgentDetected: 'notifications_agent_detected',
  notificationsNewSession: 'notifications_new_session',
  notificationsSessionCompleted: 'notifications_session_completed',
  notificationsMonitoringHealth: 'notifications_monitoring_health',
  notificationsUpdateReady: 'notifications_update_ready',
  startupWithWindows: 'startup_with_windows',
} as const;

export type BackgroundNotificationType =
  | 'agent_detected'
  | 'new_session'
  | 'session_completed'
  | 'monitoring_health'
  | 'update_ready';

export type PauseReason = 'manual' | 'auto-start';

export interface BackgroundNotificationPreferences {
  enabled: boolean;
  agentDetected: boolean;
  newSession: boolean;
  sessionCompleted: boolean;
  monitoringHealth: boolean;
  updateReady: boolean;
}

export interface BackgroundSettings {
  minimizeToTray: boolean;
  continueWhenClosed: boolean;
  autoStart: boolean;
  paused: boolean;
  pauseReason: PauseReason | null;
  notifications: BackgroundNotificationPreferences;
}

function isTruthy(value: string | null | undefined, fallback: boolean): boolean {
  if (value === null || value === undefined) return fallback;
  return value !== 'false';
}

export function loadBackgroundSettings(db: DatabaseService): BackgroundSettings {
  const settings = db.settings.getAll();
  const pauseReason = settings[BACKGROUND_SETTING_KEYS.pauseReason];
  return {
    minimizeToTray: isTruthy(settings[BACKGROUND_SETTING_KEYS.minimizeToTray], true),
    continueWhenClosed: isTruthy(
      settings[BACKGROUND_SETTING_KEYS.continueWhenClosed],
      true,
    ),
    autoStart: isTruthy(settings[BACKGROUND_SETTING_KEYS.autoStart], true),
    paused: settings[BACKGROUND_SETTING_KEYS.paused] === 'true',
    pauseReason:
      pauseReason === 'manual' || pauseReason === 'auto-start' ? pauseReason : null,
    notifications: {
      // Notifications are opt-in so a fresh install never produces system popups.
      enabled: settings[BACKGROUND_SETTING_KEYS.notificationsEnabled] === 'true',
      agentDetected: isTruthy(
        settings[BACKGROUND_SETTING_KEYS.notificationsAgentDetected],
        true,
      ),
      newSession: isTruthy(settings[BACKGROUND_SETTING_KEYS.notificationsNewSession], true),
      sessionCompleted: isTruthy(
        settings[BACKGROUND_SETTING_KEYS.notificationsSessionCompleted],
        true,
      ),
      monitoringHealth: isTruthy(
        settings[BACKGROUND_SETTING_KEYS.notificationsMonitoringHealth],
        true,
      ),
      updateReady: isTruthy(
        settings[BACKGROUND_SETTING_KEYS.notificationsUpdateReady],
        true,
      ),
    },
  };
}

export function isBackgroundSettingKey(key: string): boolean {
  return (Object.values(BACKGROUND_SETTING_KEYS) as string[]).includes(key);
}

export function notificationEnabled(
  preferences: BackgroundNotificationPreferences,
  type: BackgroundNotificationType,
): boolean {
  if (!preferences.enabled) return false;
  switch (type) {
    case 'agent_detected':
      return preferences.agentDetected;
    case 'new_session':
      return preferences.newSession;
    case 'session_completed':
      return preferences.sessionCompleted;
    case 'monitoring_health':
      return preferences.monitoringHealth;
    case 'update_ready':
      return preferences.updateReady;
  }
}
