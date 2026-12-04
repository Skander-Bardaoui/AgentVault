import type { DatabaseService } from '../db/database';

export const CORRELATION_SETTING_KEYS = {
  snapshotMaxBytes: 'correlation.snapshot_max_bytes',
  snapshotRetentionDays: 'correlation.snapshot_retention_days',
  gitEnabled: 'correlation.git_enabled',
} as const;

export interface CorrelationConfiguration {
  snapshotMaxBytes: number;
  snapshotRetentionDays: number;
  gitEnabled: boolean;
}

const DEFAULT_MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const DEFAULT_RETENTION_DAYS = 30;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;

function readPositiveInteger(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

export function loadCorrelationConfiguration(db: DatabaseService): CorrelationConfiguration {
  const settings = db.settings.getAll();
  return {
    snapshotMaxBytes: readPositiveInteger(
      settings[CORRELATION_SETTING_KEYS.snapshotMaxBytes],
      DEFAULT_MAX_SNAPSHOT_BYTES,
      64 * 1024 * 1024,
    ),
    snapshotRetentionDays: readPositiveInteger(
      settings[CORRELATION_SETTING_KEYS.snapshotRetentionDays],
      DEFAULT_RETENTION_DAYS,
      MAX_RETENTION_DAYS,
    ),
    gitEnabled: settings[CORRELATION_SETTING_KEYS.gitEnabled] !== 'false',
  };
}

export function isCorrelationSettingKey(key: string): boolean {
  return (Object.values(CORRELATION_SETTING_KEYS) as string[]).includes(key);
}

export const CORRELATION_RETENTION_MIN_DAYS = MIN_RETENTION_DAYS;
