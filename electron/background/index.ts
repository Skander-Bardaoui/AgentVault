export {
  BACKGROUND_SETTING_KEYS,
  isBackgroundSettingKey,
  loadBackgroundSettings,
  notificationEnabled,
} from './settings';
export type {
  BackgroundNotificationPreferences,
  BackgroundNotificationType,
  BackgroundSettings,
  PauseReason,
} from './settings';
export {
  BackgroundMonitoringManager,
} from './background-monitoring-manager';
export type {
  AgentDetectionServiceLike,
  ConversationCaptureServiceLike,
  MonitoringServiceLike,
} from './background-monitoring-manager';
export {
  BackgroundNotificationService,
} from './background-notification-service';
export type {
  BackgroundNotificationInput,
  NotificationAdapter,
  NotificationPayload,
} from './background-notification-service';
export { MonitoringHealthService } from './monitoring-health-service';
export type {
  BackgroundManagerLike,
  CodeAnalysisStatusLike,
  CorrelationStatusLike,
  MonitoringHealthOptions,
} from './monitoring-health-service';
export { WindowsStartupService } from './windows-startup-service';
export type {
  LoginItemAdapter,
  LoginItemContext,
  LoginItemSettingsInput,
  WindowsStartupStatus,
} from './windows-startup-service';
export { ApplicationLifecycleService } from './application-lifecycle-service';
export type {
  ApplicationLifecycleOptions,
  WindowBounds,
} from './application-lifecycle-service';
export { SystemTrayService } from './system-tray-service';
export type { SystemTrayOptions } from './system-tray-service';
