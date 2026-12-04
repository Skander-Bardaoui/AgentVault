import type { DatabaseService } from '../db/database';

export const MONITORING_SETTING_KEYS = {
  enabled: 'monitoring_enabled',
  maxHashBytes: 'monitoring_max_hash_bytes',
  excludedDirectories: 'monitoring_excluded_directories',
  excludedExtensions: 'monitoring_excluded_extensions',
  defaultsInitialized: 'monitoring_defaults_initialized',
  redactSecrets: 'redact_secrets',
} as const;

export const DEFAULT_MAX_HASH_BYTES = 5 * 1024 * 1024;
const MIN_MAX_HASH_BYTES = 1024;
const MAX_MAX_HASH_BYTES = 500 * 1024 * 1024;

export interface MonitoringConfiguration {
  enabled: boolean;
  maxHashBytes: number;
  excludedDirectories: string[];
  excludedExtensions: string[];
  globPatterns: string[];
  redactSecrets: boolean;
}

export function parseLineList(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of value.split(/\r?\n/)) {
    const entry = raw.trim();
    if (entry.length === 0 || seen.has(entry.toLowerCase())) {
      continue;
    }
    seen.add(entry.toLowerCase());
    result.push(entry);
  }
  return result;
}

export function normalizeExtensions(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of value.split(/[\r\n,;]+/)) {
    let entry = raw.trim().toLowerCase();
    if (entry.length === 0) {
      continue;
    }
    entry = entry.replace(/^\*/, '');
    if (!entry.startsWith('.')) {
      entry = `.${entry}`;
    }
    if (entry.length > 1 && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}

export function parseMaxHashBytes(value: string | null | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_MAX_HASH_BYTES;
  }
  return Math.min(MAX_MAX_HASH_BYTES, Math.max(MIN_MAX_HASH_BYTES, parsed));
}

export function isTruthySetting(value: string | null | undefined, fallback: boolean): boolean {
  if (value === null || value === undefined) {
    return fallback;
  }
  return value !== 'false';
}

export function loadMonitoringConfiguration(db: DatabaseService): MonitoringConfiguration {
  const settings = db.settings.getAll();
  return {
    enabled: isTruthySetting(settings[MONITORING_SETTING_KEYS.enabled], true),
    maxHashBytes: parseMaxHashBytes(settings[MONITORING_SETTING_KEYS.maxHashBytes]),
    excludedDirectories: parseLineList(settings[MONITORING_SETTING_KEYS.excludedDirectories]),
    excludedExtensions: normalizeExtensions(settings[MONITORING_SETTING_KEYS.excludedExtensions]),
    globPatterns: db.exclusions.list().map((exclusion) => exclusion.path),
    redactSecrets: isTruthySetting(settings[MONITORING_SETTING_KEYS.redactSecrets], true),
  };
}

export function isMonitoringSettingKey(key: string): boolean {
  return (
    key.startsWith('monitoring_') ||
    key === MONITORING_SETTING_KEYS.redactSecrets
  );
}
