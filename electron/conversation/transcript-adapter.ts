import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ConversationCaptureStatus } from '../channels';
import type { DatabaseService } from '../db/database';
import type { CaptureSourceRecord } from '../db/models';
import { canonicalPath, pathKey } from '../monitoring/paths';
import {
  CONVERSATION_HISTORY_WINDOW_MS,
} from './settings';
import type {
  AdapterAvailability,
  AdapterPollResult,
  AgentConversationAdapter,
  EventCaptureSource,
  RawConversationEvent,
} from './types';

const CHUNK_BYTES = 1024 * 1024;
const MAX_FILES_PER_POLL = 25;
const MAX_EVENTS_PER_POLL = 600;
const MAX_LINE_CHARS = 4 * 1024 * 1024;
const MAX_TOOL_NAMES = 200;
const COMPLETION_REASONS = new Set([
  'end_turn',
  'stop_sequence',
  'max_tokens',
  'refusal',
  'stop',
]);
const SKIP_DIRECTORIES = new Set(['subagents', 'tool-results', 'node_modules', '.git']);

interface TranscriptFileState {
  sessionId?: string;
  currentPromptId?: string | null;
  toolNames?: Record<string, string>;
  toolPaths?: Record<string, string>;
  started?: boolean;
  cwd?: string | null;
  skipHistory?: boolean;
}

interface PendingWrite {
  source: CaptureSourceRecord;
  events: RawConversationEvent[];
}

interface PromptMatch {
  text: string;
  id: string;
}

export interface TranscriptAdapterOptions {
  agentKey: string;
  name: string;
  mechanism: string;
  sourceLabel: string;
  captureStatusHint: ConversationCaptureStatus;
  captureSource: EventCaptureSource;
}

interface JsonObject {
  [key: string]: unknown;
}

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function validTimestamp(value: unknown, fallback: string): string {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value;
  return fallback;
}

function sourceKeyFor(agentKey: string, filePath: string): string {
  return `session_log:${agentKey}:${hash(pathKey(filePath))}`;
}

function parseState(raw: string | null | undefined): TranscriptFileState {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as TranscriptFileState) : {};
  } catch {
    return {};
  }
}

function parseCompletionReason(value: unknown): string | null {
  return typeof value === 'string' && COMPLETION_REASONS.has(value) ? value : null;
}

const TOOL_FILE_INPUT_KEYS = ['file_path', 'filePath', 'notebook_path', 'path'] as const;

function cleanToolPath(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048 || trimmed.includes('\0')) {
    return null;
  }
  return trimmed;
}

/** Only documented tool_use input fields are read; no guessing from text. */
function extractToolPath(block: JsonObject, cwd: string | null): string | null {
  const input = asObject(block.input);
  if (!input) return null;
  for (const key of TOOL_FILE_INPUT_KEYS) {
    const raw = cleanToolPath(asString(input[key]) ?? '');
    if (!raw) continue;
    if (path.isAbsolute(raw)) {
      return canonicalPath(raw);
    }
    if (cwd) {
      return canonicalPath(path.resolve(cwd, raw));
    }
    return null;
  }
  return null;
}

/**
 * Shared tailer for documented JSONL session transcripts (Claude Code and
 * Qoder). Offsets and parser state are persisted per file and only committed
 * after the capture service acknowledges persistence, so a failed write
 * re-delivers the same lines instead of losing them. Event keys make the
 * replay idempotent.
 */
export abstract class TranscriptSessionAdapter implements AgentConversationAdapter {
  readonly agentKey: string;
  readonly name: string;
  readonly mechanism: string;
  readonly sourceLabel: string;
  readonly captureStatusHint: ConversationCaptureStatus;
  readonly supported = true;
  readonly captureSource: EventCaptureSource;

  private includeHistory = true;
  private pending: PendingWrite[] = [];

  constructor(
    protected readonly db: DatabaseService,
    protected readonly rootDirectory: string,
    options: TranscriptAdapterOptions,
  ) {
    this.agentKey = options.agentKey;
    this.name = options.name;
    this.mechanism = options.mechanism;
    this.sourceLabel = options.sourceLabel;
    this.captureStatusHint = options.captureStatusHint;
    this.captureSource = options.captureSource;
  }

  setIncludeHistory(includeHistory: boolean): void {
    this.includeHistory = includeHistory;
  }

  async poll(): Promise<AdapterPollResult> {
    this.pending = [];
    const availability = this.availability();
    if (!availability.available) {
      return { events: [], availability, errors: [], hasMore: false };
    }

    const errors: string[] = [];
    const events: RawConversationEvent[] = [];
    const sources = new Map(
      this.db.captureSources.listByAgent(this.agentKey).map((record) => [record.sourceKey, record]),
    );
    const cutoff = Date.now() - CONVERSATION_HISTORY_WINDOW_MS;
    const files = this.listJsonlFiles(cutoff);
    let processed = 0;
    let hasMore = false;

    for (const file of files) {
      if (processed >= MAX_FILES_PER_POLL || events.length >= MAX_EVENTS_PER_POLL) {
        hasMore = true;
        break;
      }
      let stat: fs.Stats;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (stat.mtimeMs < cutoff || stat.size === 0) {
        continue;
      }
      const sourceKey = sourceKeyFor(this.agentKey, file);
      const source = sources.get(sourceKey) ?? null;
      if (source && source.byteOffset >= stat.size) {
        continue;
      }
      processed += 1;
      const result = this.readFile(file, stat, sourceKey, source, events.length);
      events.push(...result.events);
      this.pending.push(...result.pending);
      errors.push(...result.errors);
      if (result.hasMore) hasMore = true;
    }

    if (events.length >= MAX_EVENTS_PER_POLL) hasMore = true;
    const lastEventAt = events.reduce<string | null>(
      (latest, event) => (!latest || event.timestamp > latest ? event.timestamp : latest),
      null,
    );
    if (lastEventAt) {
      const now = new Date().toISOString();
      this.pending = this.pending.map((entry) => ({
        ...entry,
        source: { ...entry.source, lastEventAt, lastScannedAt: now },
      }));
    }

    return { events, availability, errors, hasMore };
  }

  acknowledge(): void {
    for (const entry of this.pending) {
      this.db.captureSources.save(entry.source);
    }
    this.pending = [];
  }

  async dispose(): Promise<void> {
    this.pending = [];
  }

  protected abstract detectPrompt(record: JsonObject): PromptMatch | null;

  availability(): AdapterAvailability {
    let exists = false;
    try {
      exists = fs.statSync(this.rootDirectory).isDirectory();
    } catch {
      exists = false;
    }
    return {
      available: exists,
      notSupported: false,
      requiresSetup: false,
      setupAction: null,
      detail: exists
        ? `${this.mechanism}. Reading ${this.rootDirectory}.`
        : `No documented session log directory was found at ${this.rootDirectory}. Start ${this.name} once to create it.`,
    };
  }

  private readFile(
    file: string,
    stat: fs.Stats,
    sourceKey: string,
    existing: CaptureSourceRecord | null,
    eventsSoFar: number,
  ): { events: RawConversationEvent[]; pending: PendingWrite[]; errors: string[]; hasMore: boolean } {
    const events: RawConversationEvent[] = [];
    const errors: string[] = [];
    const state = parseState(existing?.stateJson);
    let offset = existing ? existing.byteOffset : this.includeHistory ? 0 : stat.size;

    if (!existing && !this.includeHistory) {
      return {
        events,
        pending: [
          {
            source: this.record(sourceKey, file, stat.size, { ...state, skipHistory: true }),
            events: [],
          },
        ],
        errors,
        hasMore: false,
      };
    }

    if (offset > stat.size) {
      offset = 0;
      for (const key of Object.keys(state)) delete state[key as keyof TranscriptFileState];
    }
    if (offset >= stat.size) {
      return { events, pending: [], errors, hasMore: false };
    }

    const mtimeIso = new Date(stat.mtimeMs).toISOString();
    let fd: number | null = null;
    try {
      fd = fs.openSync(file, 'r');
      const length = Math.min(CHUNK_BYTES, stat.size - offset);
      const buffer = Buffer.alloc(length);
      const read = fs.readSync(fd, buffer, 0, length, offset);
      let cursor = 0;
      let consumed = 0;
      let budget = MAX_EVENTS_PER_POLL - eventsSoFar;

      while (budget > 0 && cursor < read) {
        const newline = buffer.indexOf(10, cursor);
        if (newline < 0) break;
        const line = buffer.subarray(cursor, newline).toString('utf8').replace(/\r$/, '');
        cursor = newline + 1;
        consumed = cursor;
        if (line.trim().length > 0) {
          const produced = this.processLine(line, file, state, mtimeIso, errors);
          events.push(...produced);
          budget -= Math.max(1, produced.length);
        }
        if (events.length >= MAX_EVENTS_PER_POLL) break;
      }

      const atEnd = offset + read >= stat.size;
      if (budget > 0 && cursor < read && atEnd) {
        // A final line without a trailing newline is accepted only when it is
        // already valid JSON, so a partially written record is never parsed.
        const tail = buffer.subarray(cursor, read).toString('utf8').replace(/\r$/, '');
        if (tail.trim().length > 0) {
          try {
            JSON.parse(tail);
            const produced = this.processLine(tail, file, state, mtimeIso, errors);
            events.push(...produced);
            consumed = read;
          } catch {
            // Leave the offset before the incomplete tail.
          }
        }
      }

      if (consumed === 0 && read > 0 && !atEnd) {
        errors.push(`${path.basename(file)}: skipped a record larger than the read window.`);
        consumed = read;
      }

      if (consumed === 0) {
        return { events, pending: [], errors, hasMore: false };
      }

      const newOffset = offset + consumed;
      return {
        events,
        pending: [
          {
            source: this.record(
              sourceKey,
              file,
              newOffset,
              state,
              events.reduce<string | null>(
                (latest, event) => (!latest || event.timestamp > latest ? event.timestamp : latest),
                null,
              ),
            ),
            events,
          },
        ],
        errors,
        hasMore: newOffset < stat.size,
      };
    } catch (error) {
      errors.push(
        `${path.basename(file)}: ${error instanceof Error ? error.message : 'read failed'}`,
      );
      return { events, pending: [], errors, hasMore: false };
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  private record(
    sourceKey: string,
    file: string,
    offset: number,
    state: TranscriptFileState,
    lastEventAt: string | null = null,
  ): CaptureSourceRecord {
    return {
      sourceKey,
      agentKey: this.agentKey,
      sourceKind: 'session_log',
      path: canonicalPath(file),
      byteOffset: offset,
      stateJson: JSON.stringify(state, Object.keys(state).sort()),
      lastEventAt,
      lastScannedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  private processLine(
    line: string,
    file: string,
    state: TranscriptFileState,
    mtimeIso: string,
    errors: string[],
  ): RawConversationEvent[] {
    if (line.length > MAX_LINE_CHARS) {
      errors.push(`${path.basename(file)}: skipped an oversized record.`);
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      errors.push(`${path.basename(file)}: skipped a malformed JSON record.`);
      return [];
    }
    const record = asObject(parsed);
    if (!record) return [];

    const sessionId =
      asString(record.sessionId) ??
      state.sessionId ??
      path.basename(file, path.extname(file));
    if (!sessionId) return [];
    state.sessionId = sessionId;

    const timestamp = validTimestamp(record.timestamp, mtimeIso);
    const cwd = asString(record.cwd) ?? state.cwd ?? null;
    if (cwd) state.cwd = cwd;
    const workingDirectory = cwd ?? undefined;
    const sessionTitle = cwd ? path.basename(cwd) || undefined : undefined;

    if (record.isSidechain === true || record.isMeta === true) {
      return [];
    }

    const events: RawConversationEvent[] = [];
    if (!state.started) {
      state.started = true;
      events.push({
        agentKey: this.agentKey,
        eventType: 'SESSION_STARTED',
        eventKey: `${sessionId}|session_started`,
        sessionExternalId: sessionId,
        timestamp,
        workingDirectory,
        sessionTitle,
        captureSource: this.captureSource,
        captureCompleteness: 'partial',
      });
    }

    const message = asObject(record.message);
    const content = message?.content;

    if (record.type === 'user') {
      const blocks = asArray(content);
      if (blocks) {
        const results = blocks
          .map((block) => asObject(block))
          .filter((block): block is JsonObject => block?.type === 'tool_result');
        if (results.length > 0) {
          for (const block of results) {
            const toolUseId = asString(block.tool_use_id) ?? asString(block.id);
            if (!toolUseId) continue;
            events.push({
              agentKey: this.agentKey,
              eventType: 'TOOL_COMPLETED',
              eventKey: `${sessionId}|tool_completed|${toolUseId}`,
              sessionExternalId: sessionId,
              promptExternalId: state.currentPromptId ?? undefined,
              timestamp,
              workingDirectory,
              toolName: block.is_error === true ? 'tool (error)' : (state.toolNames?.[toolUseId] ?? undefined),
              filePath: state.toolPaths?.[toolUseId] ?? null,
              detail: block.is_error === true ? 'Tool reported an error.' : null,
              captureSource: this.captureSource,
              captureCompleteness: 'partial',
            });
            if (state.toolPaths) delete state.toolPaths[toolUseId];
          }
          return events;
        }
      }

      const prompt = this.detectPrompt(record);
      if (prompt) {
        const promptId = prompt.id;
        state.currentPromptId = promptId;
        events.push({
          agentKey: this.agentKey,
          eventType: 'USER_PROMPT',
          eventKey: `${sessionId}|user_prompt|${promptId}`,
          sessionExternalId: sessionId,
          promptExternalId: promptId,
          promptText: prompt.text,
          timestamp,
          workingDirectory,
          sessionTitle,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
      }
      return events;
    }

    if (record.type !== 'assistant') {
      return events;
    }

    const messageId =
      asString(record.uuid) ??
      asString(message?.id) ??
      hash(`${sessionId}|${timestamp}|${record.type}`);
    const blocks = asArray(content);
    const textBlocks = blocks
      ? blocks
          .map((block, index) => ({ block: asObject(block), index }))
          .filter((entry): entry is { block: JsonObject; index: number } => entry.block !== null)
      : [];
    const singleText = asString(content);

    if (singleText) {
      this.pushAssistantText(events, sessionId, messageId, 0, singleText, timestamp, workingDirectory, state);
    }

    for (const { block, index } of textBlocks) {
      if (block.type === 'text') {
        const text = asString(block.text);
        if (text) {
          this.pushAssistantText(events, sessionId, messageId, index, text, timestamp, workingDirectory, state);
        }
      } else if (block.type === 'tool_use') {
        const toolUseId = asString(block.id);
        const toolName = asString(block.name) ?? 'tool';
        if (!toolUseId) continue;
        state.toolNames = state.toolNames ?? {};
        state.toolNames[toolUseId] = toolName;
        const toolPath = extractToolPath(block, cwd);
        if (toolPath) {
          state.toolPaths = state.toolPaths ?? {};
          state.toolPaths[toolUseId] = toolPath;
        }
        this.pruneToolNames(state);
        events.push({
          agentKey: this.agentKey,
          eventType: 'TOOL_STARTED',
          eventKey: `${sessionId}|tool_started|${toolUseId}`,
          sessionExternalId: sessionId,
          promptExternalId: state.currentPromptId ?? undefined,
          timestamp,
          workingDirectory,
          toolName,
          filePath: toolPath,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
      }
    }

    const stopReason =
      parseCompletionReason(message?.stop_reason) ?? parseCompletionReason(record.stop_reason);
    if (stopReason && state.currentPromptId) {
      const promptId = state.currentPromptId;
      events.push({
        agentKey: this.agentKey,
        eventType: 'ASSISTANT_RESPONSE_COMPLETED',
        eventKey: `${sessionId}|assistant_completed|${messageId}`,
        sessionExternalId: sessionId,
        promptExternalId: promptId,
        timestamp,
        workingDirectory,
        detail: `stop_reason=${stopReason}`,
        captureSource: this.captureSource,
        captureCompleteness: 'complete',
      });
      state.currentPromptId = null;
    }

    return events;
  }

  private pushAssistantText(
    events: RawConversationEvent[],
    sessionId: string,
    messageId: string,
    index: number,
    text: string,
    timestamp: string,
    workingDirectory: string | undefined,
    state: TranscriptFileState,
  ): void {
    events.push({
      agentKey: this.agentKey,
      eventType: 'ASSISTANT_RESPONSE',
      eventKey: `${sessionId}|assistant|${messageId}|${index}|${hash(text).slice(0, 12)}`,
      sessionExternalId: sessionId,
      promptExternalId: state.currentPromptId ?? undefined,
      responseText: text,
      timestamp,
      workingDirectory,
      captureSource: this.captureSource,
      captureCompleteness: 'partial',
    });
  }

  private pruneToolNames(state: TranscriptFileState): void {
    if (!state.toolNames) return;
    const keys = Object.keys(state.toolNames);
    if (keys.length <= MAX_TOOL_NAMES) return;
    for (const key of keys.slice(0, keys.length - MAX_TOOL_NAMES)) {
      delete state.toolNames[key];
      if (state.toolPaths) delete state.toolPaths[key];
    }
  }

  private listJsonlFiles(cutoff: number): string[] {
    const files: { path: string; mtime: number }[] = [];
    const walk = (directory: string, depth: number): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(directory, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isFile()) {
          if (entry.name.toLowerCase().endsWith('.jsonl')) {
            try {
              const stat = fs.statSync(full);
              if (stat.mtimeMs >= cutoff) files.push({ path: full, mtime: stat.mtimeMs });
            } catch {
              // unreadable
            }
          }
        } else if (
          entry.isDirectory() &&
          depth < 2 &&
          !SKIP_DIRECTORIES.has(entry.name.toLowerCase())
        ) {
          walk(full, depth + 1);
        }
      }
    };
    walk(this.rootDirectory, 0);
    return files
      .sort((left, right) => right.mtime - left.mtime)
      .slice(0, MAX_FILES_PER_POLL * 4)
      .map((entry) => entry.path);
  }
}
