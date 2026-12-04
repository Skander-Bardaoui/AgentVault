import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { ConversationCaptureStatus } from '../../channels';
import type { DatabaseService } from '../../db/database';
import type { CaptureSourceRecord } from '../../db/models';
import { canonicalPath } from '../../monitoring/paths';
import { CONVERSATION_HISTORY_WINDOW_MS } from '../settings';
import type {
  AdapterAvailability,
  AdapterPollResult,
  AdapterSetupResult,
  AgentConversationAdapter,
  EventCaptureSource,
  RawConversationEvent,
} from '../types';
import {
  OPENCODE_PLUGIN_FILE_NAME,
  OPENCODE_PLUGIN_MARKER,
  OPENCODE_PLUGIN_SOURCE,
} from './opencode-plugin-source';

const CHUNK_BYTES = 512 * 1024;
const MAX_FILES_PER_POLL = 25;
const MAX_EVENTS_PER_POLL = 500;
const MAX_TOOL_NAMES = 200;
const MAX_PROMPTS_PER_SESSION = 100;
const STATE_SOURCE_KEY = 'plugin_spool:opencode:state';

interface OpenCodeState {
  currentPromptBySession?: Record<string, string | null>;
  knownPromptIds?: Record<string, string[]>;
  toolNames?: Record<string, string>;
}

interface SpoolRecord {
  v?: number;
  kind?: string;
  timestamp?: string;
  receivedAt?: string;
  sessionID?: string;
  workingDirectory?: string | null;
  title?: string | null;
  promptId?: string;
  text?: string;
  assistantMessageId?: string;
  toolId?: string;
  toolName?: string;
  filePath?: string;
  status?: string;
  reason?: string;
}

interface PendingWrite {
  source: CaptureSourceRecord;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function fileSourceKey(fileName: string): string {
  return `plugin_spool:opencode:file:${hash(fileName)}`;
}

function parseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function validTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value;
  return null;
}

function resolveToolPath(
  value: string | undefined,
  workingDirectory: string | undefined,
): string | undefined {
  if (!value) return undefined;
  if (path.isAbsolute(value)) return value;
  return workingDirectory ? path.resolve(workingDirectory, value) : value;
}

export class OpenCodeConversationAdapter implements AgentConversationAdapter {
  readonly agentKey = 'opencode';
  readonly name = 'OpenCode';
  readonly mechanism = 'Documented OpenCode plugin event stream with a local spool bridge';
  readonly sourceLabel = 'OpenCode plugin spool (~/.agentvault/capture)';
  readonly captureStatusHint: ConversationCaptureStatus = 'unavailable';
  readonly captureSource: EventCaptureSource = 'plugin_spool';
  readonly supported = true;

  private includeHistory = true;
  private pending: PendingWrite[] = [];
  private pendingState: CaptureSourceRecord | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly homeDir: string,
  ) {}

  setIncludeHistory(includeHistory: boolean): void {
    this.includeHistory = includeHistory;
  }

  get pluginDirectory(): string {
    return path.join(this.homeDir, '.config', 'opencode', 'plugins');
  }

  get pluginPath(): string {
    return path.join(this.pluginDirectory, OPENCODE_PLUGIN_FILE_NAME);
  }

  get spoolDirectory(): string {
    return path.join(this.homeDir, '.agentvault', 'capture');
  }

  get spoolFile(): string {
    return path.join(this.spoolDirectory, 'opencode-events.jsonl');
  }

  async poll(): Promise<AdapterPollResult> {
    this.pending = [];
    this.pendingState = null;
    const availability = this.availability();
    if (!availability.available) {
      return { events: [], availability, errors: [], hasMore: false };
    }

    const errors: string[] = [];
    const events: RawConversationEvent[] = [];
    const files = this.listSpoolFiles();
    if (files.length === 0) {
      return { events, availability, errors, hasMore: false };
    }

    const sources = new Map(
      this.db.captureSources.listByAgent(this.agentKey).map((record) => [record.sourceKey, record]),
    );
    const stateSource = sources.get(STATE_SOURCE_KEY) ?? null;
    const state = parseJson<OpenCodeState>(stateSource?.stateJson) ?? {};
    const cutoff = Date.now() - CONVERSATION_HISTORY_WINDOW_MS;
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
      if (stat.size === 0 || stat.mtimeMs < cutoff) continue;
      const sourceKey = fileSourceKey(path.basename(file));
      const source = sources.get(sourceKey) ?? null;
      if (source && source.byteOffset >= stat.size) continue;
      processed += 1;

      if (!source && !this.includeHistory) {
        this.pending.push({
          source: this.source(sourceKey, file, stat.size, null),
        });
        continue;
      }

      const offset = source && source.byteOffset <= stat.size ? source.byteOffset : 0;
      let fd: number | null = null;
      try {
        fd = fs.openSync(file, 'r');
        const length = Math.min(CHUNK_BYTES, stat.size - offset);
        const buffer = Buffer.alloc(length);
        const read = fs.readSync(fd, buffer, 0, length, offset);
        let cursor = 0;
        let consumed = 0;
        const atEnd = offset + read >= stat.size;

        while (events.length < MAX_EVENTS_PER_POLL && cursor < read) {
          const newline = buffer.indexOf(10, cursor);
          if (newline < 0) break;
          const line = buffer.subarray(cursor, newline).toString('utf8').replace(/\r$/, '');
          cursor = newline + 1;
          consumed = cursor;
          if (line.trim().length > 0) {
            const produced = this.processLine(line, state, errors);
            events.push(...produced);
          }
        }

        if (events.length < MAX_EVENTS_PER_POLL && cursor < read && atEnd) {
          const tail = buffer.subarray(cursor, read).toString('utf8').replace(/\r$/, '');
          if (tail.trim().length > 0) {
            try {
              JSON.parse(tail);
              events.push(...this.processLine(tail, state, errors));
              consumed = read;
            } catch {
              // leave incomplete tail for the next poll
            }
          }
        }

        if (consumed === 0) {
          continue;
        }
        const newOffset = offset + consumed;
        this.pending.push({
          source: this.source(
            sourceKey,
            file,
            newOffset,
            events.reduce<string | null>(
              (latest, event) => (!latest || event.timestamp > latest ? event.timestamp : latest),
              null,
            ),
          ),
        });
        if (newOffset < stat.size) hasMore = true;
      } catch (error) {
        errors.push(
          `${path.basename(file)}: ${error instanceof Error ? error.message : 'read failed'}`,
        );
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

    const lastEventAt = events.reduce<string | null>(
      (latest, event) => (!latest || event.timestamp > latest ? event.timestamp : latest),
      null,
    );
    this.pendingState = {
      sourceKey: STATE_SOURCE_KEY,
      agentKey: this.agentKey,
      sourceKind: 'plugin_spool',
      path: canonicalPath(this.spoolDirectory),
      byteOffset: 0,
      stateJson: JSON.stringify(this.pruneState(state)),
      lastEventAt: lastEventAt ?? stateSource?.lastEventAt ?? null,
      lastScannedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return { events, availability, errors, hasMore };
  }

  acknowledge(): void {
    for (const entry of this.pending) {
      this.db.captureSources.save(entry.source);
    }
    if (this.pendingState) {
      this.db.captureSources.save(this.pendingState);
    }
    this.pending = [];
    this.pendingState = null;
  }

  async dispose(): Promise<void> {
    this.pending = [];
    this.pendingState = null;
  }

  autoSetup(): AdapterSetupResult | null {
    const agent = this.db.agents.getByAgentKey(this.agentKey);
    if (!agent || agent.detectionStatus !== 'detected') return null;
    const availability = this.availability();
    if (!availability.requiresSetup || availability.setupAction !== 'install_opencode_plugin') {
      return null;
    }
    try {
      if (fs.existsSync(this.pluginPath)) {
        const source = fs.readFileSync(this.pluginPath, 'utf8');
        if (!source.includes(OPENCODE_PLUGIN_MARKER)) return null;
      }
    } catch {
      return null;
    }
    const result = this.setup();
    return result.ok ? result : null;
  }

  setup(): AdapterSetupResult {
    try {
      fs.mkdirSync(this.pluginDirectory, { recursive: true });
      if (fs.existsSync(this.pluginPath)) {
        const existing = fs.readFileSync(this.pluginPath, 'utf8');
        if (!existing.includes(OPENCODE_PLUGIN_MARKER)) {
          return {
            ok: false,
            detail: `A different plugin already exists at ${this.pluginPath}; AgentVault will not overwrite it.`,
          };
        }
      }
      this.writePluginSource();
      return {
        ok: true,
        detail: `Installed the local capture plugin at ${this.pluginPath}. Restart OpenCode if it is already running.`,
      };
    } catch (error) {
      return {
        ok: false,
        detail: `Could not install the OpenCode plugin: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      };
    }
  }

  availability(): AdapterAvailability {
    let pluginStatus: 'missing' | 'installed' | 'conflict' = 'missing';
    let pluginUpdated = false;
    try {
      if (fs.existsSync(this.pluginPath)) {
        const source = fs.readFileSync(this.pluginPath, 'utf8');
        if (!source.includes(OPENCODE_PLUGIN_MARKER)) {
          pluginStatus = 'conflict';
        } else {
          pluginStatus = 'installed';
          if (source !== OPENCODE_PLUGIN_SOURCE) {
            try {
              // The marker means AgentVault owns this file; keep upgrades current.
              this.writePluginSource();
              pluginUpdated = true;
            } catch {
              // Leave the existing managed plugin in place and retry later.
            }
          }
        }
      }
    } catch {
      pluginStatus = 'missing';
    }

    if (pluginStatus === 'conflict') {
      return {
        available: false,
        notSupported: false,
        requiresSetup: true,
        setupAction: 'install_opencode_plugin',
        detail: `A different file already exists at ${this.pluginPath}; it will not be overwritten.`,
      };
    }
    if (pluginStatus === 'missing') {
      return {
        available: false,
        notSupported: false,
        requiresSetup: true,
        setupAction: 'install_opencode_plugin',
        detail:
          'OpenCode does not expose stored conversations through a public file format. Install the documented capture plugin to spool session events locally.',
      };
    }

    const hasSpool = fs.existsSync(this.spoolDirectory);
    return {
      available: true,
      notSupported: false,
      requiresSetup: false,
      setupAction: null,
      detail: pluginUpdated
        ? `Updated the capture plugin at ${this.pluginPath}. Restart OpenCode if it is already running.`
        : hasSpool
          ? `Plugin installed. Reading ${this.spoolDirectory}.`
          : 'Plugin installed. Waiting for OpenCode events; restart OpenCode if it is already running.',
    };
  }

  private writePluginSource(): void {
    fs.mkdirSync(this.pluginDirectory, { recursive: true });
    const temporary = `${this.pluginPath}.tmp`;
    fs.writeFileSync(temporary, OPENCODE_PLUGIN_SOURCE, 'utf8');
    fs.renameSync(temporary, this.pluginPath);
  }

  private listSpoolFiles(): string[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.spoolDirectory);
    } catch {
      return [];
    }
    return names
      .filter((name) => name.toLowerCase().endsWith('.jsonl'))
      .sort((left, right) => left.localeCompare(right))
      .map((name) => path.join(this.spoolDirectory, name))
      .slice(0, MAX_FILES_PER_POLL * 4);
  }

  private source(
    sourceKey: string,
    file: string,
    offset: number,
    lastEventAt: string | null,
  ): CaptureSourceRecord {
    return {
      sourceKey,
      agentKey: this.agentKey,
      sourceKind: 'plugin_spool',
      path: canonicalPath(file),
      byteOffset: offset,
      stateJson: null,
      lastEventAt,
      lastScannedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  private processLine(
    line: string,
    state: OpenCodeState,
    errors: string[],
  ): RawConversationEvent[] {
    const record = parseJson<SpoolRecord>(line);
    if (!record || typeof record.kind !== 'string') {
      errors.push('OpenCode spool: skipped a malformed record.');
      return [];
    }
    const sessionId = typeof record.sessionID === 'string' ? record.sessionID : null;
    if (!sessionId) {
      errors.push('OpenCode spool: skipped a record without a session identifier.');
      return [];
    }
    const timestamp = validTimestamp(record.timestamp) ?? new Date().toISOString();
    const workingDirectory =
      typeof record.workingDirectory === 'string' ? record.workingDirectory : undefined;
    const prompts = (state.currentPromptBySession ??= {});
    const known = (state.knownPromptIds ??= {});
    const events: RawConversationEvent[] = [];

    switch (record.kind) {
      case 'session_started':
        events.push({
          agentKey: this.agentKey,
          eventType: 'SESSION_STARTED',
          eventKey: `opencode|${sessionId}|session_started`,
          sessionExternalId: sessionId,
          sessionTitle: record.title ?? undefined,
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
        break;
      case 'session_ended':
        events.push({
          agentKey: this.agentKey,
          eventType: 'SESSION_ENDED',
          eventKey: `opencode|${sessionId}|session_ended`,
          sessionExternalId: sessionId,
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'complete',
        });
        prompts[sessionId] = null;
        break;
      case 'prompt': {
        const promptId = typeof record.promptId === 'string' ? record.promptId : null;
        const text = typeof record.text === 'string' ? record.text : '';
        if (!promptId || text.trim().length === 0) break;
        known[sessionId] = [...(known[sessionId] ?? []), promptId].slice(-MAX_PROMPTS_PER_SESSION);
        events.push({
          agentKey: this.agentKey,
          eventType: 'USER_PROMPT',
          eventKey: `opencode|${sessionId}|prompt|${promptId}`,
          sessionExternalId: sessionId,
          promptExternalId: promptId,
          promptText: text,
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
        break;
      }
      case 'prompt_delivered': {
        const promptId = typeof record.promptId === 'string' ? record.promptId : null;
        if (!promptId) break;
        prompts[sessionId] = (known[sessionId] ?? []).includes(promptId) ? promptId : null;
        break;
      }
      case 'response': {
        const promptId = prompts[sessionId] ?? null;
        const text = typeof record.text === 'string' ? record.text : '';
        if (text.trim().length === 0) break;
        const messageId =
          typeof record.assistantMessageId === 'string'
            ? record.assistantMessageId
            : hash(`${sessionId}|${timestamp}|${text}`);
        events.push({
          agentKey: this.agentKey,
          eventType: 'ASSISTANT_RESPONSE',
          eventKey: `opencode|${sessionId}|assistant|${messageId}`,
          sessionExternalId: sessionId,
          promptExternalId: promptId ?? undefined,
          responseText: text,
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
        break;
      }
      case 'turn_completed': {
        const promptId = prompts[sessionId] ?? null;
        prompts[sessionId] = null;
        if (!promptId) break;
        events.push({
          agentKey: this.agentKey,
          eventType: 'ASSISTANT_RESPONSE_COMPLETED',
          eventKey: `opencode|${sessionId}|completed|${promptId}|${timestamp}`,
          sessionExternalId: sessionId,
          promptExternalId: promptId,
          timestamp,
          workingDirectory,
          detail: record.reason ?? 'turn_completed',
          captureSource: this.captureSource,
          captureCompleteness: 'complete',
        });
        break;
      }
      case 'tool_started': {
        const toolId = typeof record.toolId === 'string' ? record.toolId : null;
        const toolName = typeof record.toolName === 'string' ? record.toolName : 'tool';
        if (!toolId) break;
        state.toolNames = state.toolNames ?? {};
        state.toolNames[toolId] = toolName;
        events.push({
          agentKey: this.agentKey,
          eventType: 'TOOL_STARTED',
          eventKey: `opencode|${sessionId}|tool_started|${toolId}`,
          sessionExternalId: sessionId,
          promptExternalId: prompts[sessionId] ?? undefined,
          toolName,
          filePath: resolveToolPath(record.filePath, workingDirectory),
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
        break;
      }
      case 'tool_completed': {
        const toolId = typeof record.toolId === 'string' ? record.toolId : null;
        if (!toolId) break;
        events.push({
          agentKey: this.agentKey,
          eventType: 'TOOL_COMPLETED',
          eventKey: `opencode|${sessionId}|tool_completed|${toolId}`,
          sessionExternalId: sessionId,
          promptExternalId: prompts[sessionId] ?? undefined,
          toolName: state.toolNames?.[toolId] ?? 'tool',
          filePath: resolveToolPath(record.filePath, workingDirectory),
          detail: record.status === 'failed' ? 'Tool reported an error.' : null,
          timestamp,
          workingDirectory,
          captureSource: this.captureSource,
          captureCompleteness: 'partial',
        });
        break;
      }
      default:
        break;
    }
    return events;
  }

  private pruneState(state: OpenCodeState): OpenCodeState {
    const prompts = state.currentPromptBySession ?? {};
    const sessionIds = Object.keys(prompts);
    for (const sessionId of sessionIds.slice(0, Math.max(0, sessionIds.length - 50))) {
      delete prompts[sessionId];
      delete state.knownPromptIds?.[sessionId];
    }
    const toolNames = state.toolNames ?? {};
    const toolIds = Object.keys(toolNames);
    for (const toolId of toolIds.slice(0, Math.max(0, toolIds.length - MAX_TOOL_NAMES))) {
      delete toolNames[toolId];
    }
    return state;
  }
}
