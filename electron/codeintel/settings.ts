import type { DatabaseService } from '../db/database';

export const CODE_ANALYSIS_SETTING_KEYS = {
  maxFileBytes: 'analysis.max_file_bytes',
  maxSymbolsPerFile: 'analysis.max_symbols_per_file',
} as const;

export interface CodeAnalysisConfiguration {
  maxFileBytes: number;
  maxSymbolsPerFile: number;
}

const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILE_BYTES_CEILING = 8 * 1024 * 1024;
const DEFAULT_MAX_SYMBOLS = 5000;
const MAX_SYMBOLS_CEILING = 50_000;

function readPositiveInteger(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

export function loadCodeAnalysisConfiguration(db: DatabaseService): CodeAnalysisConfiguration {
  const settings = db.settings.getAll();
  return {
    maxFileBytes: readPositiveInteger(
      settings[CODE_ANALYSIS_SETTING_KEYS.maxFileBytes],
      DEFAULT_MAX_FILE_BYTES,
      MAX_FILE_BYTES_CEILING,
    ),
    maxSymbolsPerFile: readPositiveInteger(
      settings[CODE_ANALYSIS_SETTING_KEYS.maxSymbolsPerFile],
      DEFAULT_MAX_SYMBOLS,
      MAX_SYMBOLS_CEILING,
    ),
  };
}

export function isCodeAnalysisSettingKey(key: string): boolean {
  return (Object.values(CODE_ANALYSIS_SETTING_KEYS) as string[]).includes(key);
}
