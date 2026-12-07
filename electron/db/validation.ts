import path from 'node:path';
import type {
  AddMonitoringExclusionRequest,
  AddMonitoredDirectoryRequest,
  AddProjectRequest,
  ChangeSource,
  FileAttributionAction,
  FileOperation,
  GetAgentDetailsRequest,
  GetCodeChangesRequest,
  GetFileChangeDetailsRequest,
  GetSessionDetailsRequest,
  GetSessionDeltaRequest,
  ListFileChangesRequest,
  ListPromptsRequest,
  ListSessionsRequest,
  RecentActivityRequest,
  RemoveMonitoringExclusionRequest,
  RemoveMonitoredDirectoryRequest,
  RestoreDatabaseBackupRequest,
  SearchRequest,
  SetAgentDetectionEnabledRequest,
  SetBackgroundAutoStartRequest,
  SetConversationCaptureEnabledRequest,
  SetConversationIncludeHistoryRequest,
  SetExclusionsRequest,
  SetWindowsStartupRequest,
  SetFileAttributionRequest,
  UpdateSettingsRequest,
} from '../channels';
import { ValidationError } from './errors';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
export const MAX_SEARCH_LENGTH = 200;
const MAX_ID_LENGTH = 128;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const SETTING_KEY = /^[a-z][a-z0-9_.-]{0,99}$/;
export const BACKUP_FILE_NAME = /^(?:agentvault|pre-restore)-\d{8}-\d{6}(?:-\d+)?\.db$/;

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError('Expected an object request payload.');
  }
  return value as Record<string, unknown>;
}

export function readId(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`"${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ID_LENGTH) {
    throw new ValidationError(`"${field}" must be between 1 and ${MAX_ID_LENGTH} characters.`);
  }
  if (CONTROL_CHARACTERS.test(trimmed)) {
    throw new ValidationError(`"${field}" contains invalid characters.`);
  }
  return trimmed;
}

function readOptionalSearch(record: Record<string, unknown>): string | undefined {
  const value = record.search;
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ValidationError('"search" must be a string.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.length > MAX_SEARCH_LENGTH) {
    throw new ValidationError(`"search" must be at most ${MAX_SEARCH_LENGTH} characters.`);
  }
  return trimmed;
}

function readEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ValidationError(`"${field}" must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function readInteger(
  value: unknown,
  field: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`"${field}" must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export function readLimit(record: Record<string, unknown>, fallback = DEFAULT_LIMIT): number {
  return readInteger(record.limit, 'limit', fallback, 1, MAX_LIMIT);
}

export function readOffset(record: Record<string, unknown>): number {
  return readInteger(record.offset, 'offset', 0, 0, 1_000_000);
}

function readOptionalStringArray(
  record: Record<string, unknown>,
  field: string,
  maxItems: number,
  maxLength: number,
): string[] | undefined {
  const value = record[field];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new ValidationError(`"${field}" must be an array of strings.`);
  }
  if (value.length > maxItems) {
    throw new ValidationError(`"${field}" cannot contain more than ${maxItems} entries.`);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new ValidationError(`"${field}" must contain only strings.`);
    }
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxLength || CONTROL_CHARACTERS.test(trimmed)) {
      throw new ValidationError(`"${field}" contains an invalid entry.`);
    }
    result.push(trimmed);
  }
  return result.length > 0 ? [...new Set(result)] : undefined;
}

function readSince(record: Record<string, unknown>): string | undefined {
  const value = record.since;
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length > 40 || Number.isNaN(Date.parse(value))) {
    throw new ValidationError('"since" must be a valid ISO 8601 date string.');
  }
  return value;
}

export type ParsedListSessionsRequest = ListSessionsRequest & { limit: number; offset: number };
export type ParsedListFileChangesRequest = ListFileChangesRequest & {
  limit: number;
  offset: number;
};

export function parseListSessionsRequest(input: unknown): ParsedListSessionsRequest {
  const record = asRecord(input);
  return {
    search: readOptionalSearch(record),
    agentIds: readOptionalStringArray(record, 'agentIds', 50, MAX_ID_LENGTH),
    projectId:
      record.projectId === undefined || record.projectId === null
        ? undefined
        : readId(record.projectId, 'projectId'),
    since: readSince(record),
    limit: readLimit(record),
    offset: readOffset(record),
  };
}

export function parseListFileChangesRequest(input: unknown): ParsedListFileChangesRequest {
  const record = asRecord(input);
  return {
    search: readOptionalSearch(record),
    operation: readEnum<FileOperation>(record.operation, 'operation', [
      'created',
      'modified',
      'deleted',
      'renamed',
    ]),
    source: readEnum<ChangeSource>(record.source, 'source', ['agent', 'manual', 'unknown']),
    projectId:
      record.projectId === undefined || record.projectId === null
        ? undefined
        : readId(record.projectId, 'projectId'),
    sessionId:
      record.sessionId === undefined || record.sessionId === null
        ? undefined
        : readId(record.sessionId, 'sessionId'),
    promptId:
      record.promptId === undefined || record.promptId === null
        ? undefined
        : readId(record.promptId, 'promptId'),
    limit: readLimit(record),
    offset: readOffset(record),
  };
}

export function parseGetSessionDetailsRequest(input: unknown): GetSessionDetailsRequest {
  const record = asRecord(input);
  return { sessionId: readId(record.sessionId, 'sessionId') };
}

export function parseGetSessionDeltaRequest(input: unknown): GetSessionDeltaRequest {
  const record = asRecord(input);
  const raw = record.cursor;
  let cursor: string | null = null;
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > 40) {
      throw new ValidationError('"cursor" must be an ISO timestamp string or null.');
    }
    cursor = raw;
  }
  return { sessionId: readId(record.sessionId, 'sessionId'), cursor };
}

export function parseListPromptsRequest(input: unknown): ListPromptsRequest {
  const record = asRecord(input);
  return { sessionId: readId(record.sessionId, 'sessionId') };
}

export function parseGetCodeChangesRequest(input: unknown): GetCodeChangesRequest {
  const record = asRecord(input);
  return { fileChangeId: readId(record.fileChangeId, 'fileChangeId') };
}

export function parseGetFileChangeDetailsRequest(
  input: unknown,
): GetFileChangeDetailsRequest {
  const record = asRecord(input);
  return { fileChangeId: readId(record.fileChangeId, 'fileChangeId') };
}

export function parseSetFileAttributionRequest(input: unknown): SetFileAttributionRequest {
  const record = asRecord(input);
  const action = readEnum<FileAttributionAction>(record.action, 'action', [
    'assign',
    'remove',
    'mark_manual',
    'mark_unknown',
  ]);
  if (!action) {
    throw new ValidationError('"action" is required.');
  }
  const promptId =
    record.promptId === undefined || record.promptId === null
      ? null
      : readId(record.promptId, 'promptId');
  if (action === 'assign' && !promptId) {
    throw new ValidationError('"promptId" is required when assigning attribution.');
  }
  return {
    fileChangeId: readId(record.fileChangeId, 'fileChangeId'),
    action,
    promptId,
  };
}

export function parseSearchRequest(input: unknown): SearchRequest {
  const record = asRecord(input);
  if (typeof record.query !== 'string') {
    throw new ValidationError('"query" must be a string.');
  }
  const query = record.query.trim();
  if (query.length === 0) {
    throw new ValidationError('"query" cannot be empty.');
  }
  if (query.length > MAX_SEARCH_LENGTH) {
    throw new ValidationError(`"query" must be at most ${MAX_SEARCH_LENGTH} characters.`);
  }
  return {
    query,
    limit: readInteger(record.limit, 'limit', 20, 1, 100),
    offset: readOffset(record),
  };
}

export function parseUpdateSettingsRequest(input: unknown): UpdateSettingsRequest {
  const record = asRecord(input);
  if (!Array.isArray(record.entries) || record.entries.length === 0) {
    throw new ValidationError('"entries" must be a non-empty array.');
  }
  if (record.entries.length > 100) {
    throw new ValidationError('"entries" cannot contain more than 100 settings.');
  }
  const entries: UpdateSettingsRequest['entries'] = [];
  for (const entry of record.entries) {
    if (typeof entry !== 'object' || entry === null) {
      throw new ValidationError('Each setting entry must be an object.');
    }
    const { key, value } = entry as Record<string, unknown>;
    if (typeof key !== 'string' || !SETTING_KEY.test(key)) {
      throw new ValidationError('Setting keys must match ^[a-z][a-z0-9_.-]{0,99}$.');
    }
    if (typeof value !== 'string' || value.length > 20_000 || CONTROL_CHARACTERS.test(value)) {
      throw new ValidationError(`Setting "${key}" has an invalid value.`);
    }
    entries.push({ key, value });
  }
  return { entries };
}

export function parseSetExclusionsRequest(input: unknown): SetExclusionsRequest {
  const record = asRecord(input);
  if (!Array.isArray(record.patterns)) {
    throw new ValidationError('"patterns" must be an array of strings.');
  }
  if (record.patterns.length > 200) {
    throw new ValidationError('"patterns" cannot contain more than 200 entries.');
  }
  const patterns: string[] = [];
  for (const pattern of record.patterns) {
    if (typeof pattern !== 'string') {
      throw new ValidationError('"patterns" must contain only strings.');
    }
    const trimmed = pattern.trim();
    if (trimmed.length === 0 || trimmed.length > 500 || CONTROL_CHARACTERS.test(trimmed)) {
      throw new ValidationError('Exclusion patterns must be 1-500 valid characters.');
    }
    patterns.push(trimmed);
  }
  return { patterns };
}

function readAbsolutePath(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`"${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 1024) {
    throw new ValidationError(`"${field}" must be between 1 and 1024 characters.`);
  }
  if (CONTROL_CHARACTERS.test(trimmed) || !path.isAbsolute(trimmed)) {
    throw new ValidationError(`"${field}" must be an absolute directory path.`);
  }
  return trimmed;
}

export function parseAddMonitoredDirectoryRequest(input: unknown): AddMonitoredDirectoryRequest {
  const record = asRecord(input);
  return { path: readAbsolutePath(record.path, 'path') };
}

export function parseAddProjectRequest(input: unknown): AddProjectRequest {
  const record = asRecord(input);
  return { path: readAbsolutePath(record.path, 'path') };
}

export function parseRemoveMonitoredDirectoryRequest(
  input: unknown,
): RemoveMonitoredDirectoryRequest {
  const record = asRecord(input);
  return { directoryId: readId(record.directoryId, 'directoryId') };
}

export function parseAddMonitoringExclusionRequest(
  input: unknown,
): AddMonitoringExclusionRequest {
  const record = asRecord(input);
  if (typeof record.pattern !== 'string') {
    throw new ValidationError('"pattern" must be a string.');
  }
  const pattern = record.pattern.trim();
  if (pattern.length === 0 || pattern.length > 500 || CONTROL_CHARACTERS.test(pattern)) {
    throw new ValidationError('Exclusion patterns must be 1-500 valid characters.');
  }
  return { pattern };
}

export function parseRemoveMonitoringExclusionRequest(
  input: unknown,
): RemoveMonitoringExclusionRequest {
  const record = asRecord(input);
  return { exclusionId: readId(record.exclusionId, 'exclusionId') };
}

export function parseRecentActivityRequest(input: unknown): Required<RecentActivityRequest> {
  const record = asRecord(input);
  return { limit: readInteger(record.limit, 'limit', 50, 1, MAX_LIMIT) };
}

export function parseRestoreBackupRequest(input: unknown): RestoreDatabaseBackupRequest {
  const record = asRecord(input);
  if (typeof record.name !== 'string') {
    throw new ValidationError('"name" must be a string.');
  }
  const name = record.name.trim();
  if (name.length === 0 || name.length > 80 || CONTROL_CHARACTERS.test(name)) {
    throw new ValidationError('"name" is not a valid backup file name.');
  }
  if (!BACKUP_FILE_NAME.test(name)) {
    throw new ValidationError('"name" is not a valid backup file name.');
  }
  return { name };
}

export function parseGetAgentDetailsRequest(input: unknown): GetAgentDetailsRequest {
  const record = asRecord(input);
  return { agentKey: readId(record.agentKey, 'agentKey') };
}

export function parseSetAgentDetectionEnabledRequest(
  input: unknown,
): SetAgentDetectionEnabledRequest {
  const record = asRecord(input);
  if (typeof record.enabled !== 'boolean') {
    throw new ValidationError('"enabled" must be a boolean.');
  }
  return { enabled: record.enabled };
}

export function parseSetConversationCaptureEnabledRequest(
  input: unknown,
): SetConversationCaptureEnabledRequest {
  const record = asRecord(input);
  if (typeof record.enabled !== 'boolean') {
    throw new ValidationError('"enabled" must be a boolean.');
  }
  return { enabled: record.enabled };
}

export function parseSetConversationIncludeHistoryRequest(
  input: unknown,
): SetConversationIncludeHistoryRequest {
  const record = asRecord(input);
  if (typeof record.includeHistory !== 'boolean') {
    throw new ValidationError('"includeHistory" must be a boolean.');
  }
  return { includeHistory: record.includeHistory };
}

export function parseSetBackgroundAutoStartRequest(
  input: unknown,
): SetBackgroundAutoStartRequest {
  const record = asRecord(input);
  if (typeof record.enabled !== 'boolean') {
    throw new ValidationError('"enabled" must be a boolean.');
  }
  return { enabled: record.enabled };
}

export function parseSetWindowsStartupRequest(input: unknown): SetWindowsStartupRequest {
  const record = asRecord(input);
  if (typeof record.enabled !== 'boolean') {
    throw new ValidationError('"enabled" must be a boolean.');
  }
  return { enabled: record.enabled };
}
