import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type { ConversationCaptureStatus } from '../electron/channels';
import { ConversationCaptureService } from '../electron/conversation/conversation-capture-service';
import { ConversationPersistenceService } from '../electron/conversation/conversation-persistence-service';
import { AgentEventNormalizer } from '../electron/conversation/event-normalizer';
import { FileCorrelationService } from '../electron/conversation/file-correlation-service';
import { SessionTrackingService } from '../electron/conversation/session-tracking-service';
import { ConversationProjectResolver } from '../electron/conversation/project-resolver';
import { QoderConversationAdapter } from '../electron/conversation/adapters/qoder-transcript';
import { ClaudeCodeConversationAdapter } from '../electron/conversation/adapters/claude-code-transcript';
import { OpenCodeConversationAdapter } from '../electron/conversation/adapters/opencode-plugin-adapter';
import { OPENCODE_PLUGIN_MARKER } from '../electron/conversation/adapters/opencode-plugin-source';
import type {
  AdapterAvailability,
  AdapterPollResult,
  AgentConversationAdapter,
  RawConversationEvent,
} from '../electron/conversation/types';
import { DatabaseService } from '../electron/db';

const tempDirs: string[] = [];
const databases: DatabaseService[] = [];

function makeTempDir(prefix = 'agentvault-conversation-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function memoryDatabase(): DatabaseService {
  const db = new DatabaseService(':memory:');
  databases.push(db);
  return db;
}

function fileDatabase(): { db: DatabaseService; filePath: string } {
  const filePath = path.join(makeTempDir(), 'agentvault.db');
  const db = new DatabaseService(filePath);
  databases.push(db);
  return { db, filePath };
}

function registerAgents(db: DatabaseService): void {
  for (const [agentKey, name] of [
    ['qoder', 'Qoder'],
    ['claude-code', 'Claude Code'],
    ['opencode', 'OpenCode'],
  ] as const) {
    db.agents.registerAgent({
      agentKey,
      name,
      type: 'cli',
      integrationStatus: 'not_integrated',
    });
  }
}

function persistenceFor(db: DatabaseService): ConversationPersistenceService {
  return new ConversationPersistenceService(db, new SessionTrackingService(db));
}

function persistRaw(db: DatabaseService, raw: RawConversationEvent[]) {
  const normalized = new AgentEventNormalizer().normalizeAll(raw);
  assert.deepEqual(normalized.errors, []);
  return persistenceFor(db).persist(normalized.events);
}

function promptEvent(
  overrides: Partial<RawConversationEvent> = {},
): RawConversationEvent {
  return {
    agentKey: 'qoder',
    eventType: 'USER_PROMPT',
    eventKey: 'qoder|session-1|prompt-1',
    sessionExternalId: 'session-1',
    promptExternalId: 'prompt-1',
    promptText: 'Refactor the watcher queue',
    timestamp: '2026-06-01T10:00:00.000Z',
    workingDirectory: 'C:\\repos\\demo',
    captureSource: 'session_log',
    ...overrides,
  };
}

function responseEvent(
  overrides: Partial<RawConversationEvent> = {},
): RawConversationEvent {
  return {
    agentKey: 'qoder',
    eventType: 'ASSISTANT_RESPONSE',
    eventKey: 'qoder|session-1|response-1',
    sessionExternalId: 'session-1',
    promptExternalId: 'prompt-1',
    responseText: 'Updated the queue implementation.',
    timestamp: '2026-06-01T10:00:05.000Z',
    workingDirectory: 'C:\\repos\\demo',
    captureSource: 'session_log',
    ...overrides,
  };
}

function completionEvent(
  overrides: Partial<RawConversationEvent> = {},
): RawConversationEvent {
  return {
    agentKey: 'qoder',
    eventType: 'ASSISTANT_RESPONSE_COMPLETED',
    eventKey: 'qoder|session-1|completed-1',
    sessionExternalId: 'session-1',
    promptExternalId: 'prompt-1',
    timestamp: '2026-06-01T10:00:09.000Z',
    workingDirectory: 'C:\\repos\\demo',
    captureSource: 'session_log',
    ...overrides,
  };
}

const AVAILABLE: AdapterAvailability = {
  available: true,
  notSupported: false,
  requiresSetup: false,
  setupAction: null,
  detail: 'test adapter ready',
};

class MockAdapter implements AgentConversationAdapter {
  readonly supported = true;
  readonly captureStatusHint: ConversationCaptureStatus = 'partial';
  acknowledged = 0;

  constructor(
    readonly agentKey: string,
    readonly name: string,
    readonly mechanism: string,
    readonly sourceLabel: string,
    private readonly result: () => Promise<AdapterPollResult>,
  ) {}

  poll(): Promise<AdapterPollResult> {
    return this.result();
  }

  acknowledge(): void {
    this.acknowledged += 1;
  }

  async dispose(): Promise<void> {}
}

afterEach(() => {
  while (databases.length > 0) {
    databases.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('prompt and response capture', () => {
  it('creates a session and prompt from a user prompt event', () => {
    const db = memoryDatabase();
    registerAgents(db);

    const summary = persistRaw(db, [promptEvent()]);
    assert.deepEqual(summary, { inserted: 1, duplicates: 0, captureErrors: 0 });

    const agent = db.agents.getByAgentKey('qoder');
    assert.ok(agent);
    const sessions = db.sessions.list({ limit: 10, offset: 0 });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].externalSessionId, 'session-1');
    assert.equal(sessions[0].title, 'Refactor the watcher queue');
    assert.equal(sessions[0].captureSource, 'session_log');
    assert.equal(sessions[0].captureCompleteness, 'partial');
    assert.equal(sessions[0].status, 'active');

    const prompts = db.prompts.listBySession(sessions[0].id);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].sequenceNumber, 1);
    assert.equal(prompts[0].promptText, 'Refactor the watcher queue');
    assert.equal(prompts[0].externalPromptId, 'prompt-1');
    assert.equal(prompts[0].status, 'in_progress');
    assert.equal(prompts[0].captureCompleteness, 'partial');
    assert.equal(prompts[0].sentAt, '2026-06-01T10:00:00.000Z');
  });

  it('accumulates assistant segments and marks the prompt completed', () => {
    const db = memoryDatabase();
    registerAgents(db);
    persistRaw(db, [promptEvent()]);

    persistRaw(db, [
      responseEvent({ responseText: 'Updated the queue' }),
      responseEvent({
        eventKey: 'qoder|session-1|response-2',
        responseText: 'Updated the queue implementation.',
        timestamp: '2026-06-01T10:00:06.000Z',
      }),
    ]);
    const completed = persistRaw(db, [completionEvent()]);
    assert.deepEqual(completed, { inserted: 1, duplicates: 0, captureErrors: 0 });

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    const prompt = db.prompts.listBySession(session.id)[0];
    assert.equal(prompt.responseText, 'Updated the queue implementation.');
    assert.equal(prompt.status, 'completed');
    assert.equal(prompt.completedAt, '2026-06-01T10:00:09.000Z');
    assert.equal(prompt.responseStartedAt, '2026-06-01T10:00:05.000Z');
    assert.equal(prompt.captureCompleteness, 'complete');
    assert.equal(db.sessions.getById(session.id)?.captureCompleteness, 'complete');
  });

  it('never attaches an assistant response to an uncorrelated prompt', () => {
    const db = memoryDatabase();
    registerAgents(db);

    const summary = persistRaw(db, [
      responseEvent({ promptExternalId: 'missing-prompt' }),
    ]);
    assert.equal(summary.inserted, 1);
    assert.equal(summary.captureErrors, 1);
    assert.equal(db.prompts.listBySession(db.sessions.list({ limit: 10, offset: 0 })[0].id).length, 0);

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    assert.equal(db.conversationEvents.countForAgent('qoder'), 2);
    assert.equal(db.sessions.getById(session.id)?.captureCompleteness, 'none');
  });

  it('counts tool events against the captured prompt', () => {
    const db = memoryDatabase();
    registerAgents(db);
    persistRaw(db, [promptEvent()]);

    persistRaw(db, [
      {
        ...promptEvent(),
        eventType: 'TOOL_STARTED',
        eventKey: 'qoder|session-1|tool-1|started',
        toolName: 'Edit',
        promptText: null,
        timestamp: '2026-06-01T10:00:03.000Z',
      },
      {
        ...promptEvent(),
        eventType: 'TOOL_COMPLETED',
        eventKey: 'qoder|session-1|tool-1|completed',
        toolName: 'Edit',
        promptText: null,
        timestamp: '2026-06-01T10:00:04.000Z',
      },
    ]);

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    const prompt = db.prompts.listBySession(session.id)[0];
    assert.equal(prompt.toolEventCount, 2);
    assert.equal(db.conversationEvents.statsForAgent('qoder').toolEventCount, 2);
  });
});

describe('session tracking', () => {
  it('deduplicates replayed events by agent event key', () => {
    const db = memoryDatabase();
    registerAgents(db);
    persistRaw(db, [promptEvent()]);

    const replay = persistRaw(db, [
      promptEvent({ promptText: 'A different text that must not overwrite' }),
    ]);
    assert.deepEqual(replay, { inserted: 0, duplicates: 1, captureErrors: 0 });

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    const prompts = db.prompts.listBySession(session.id);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].promptText, 'Refactor the watcher queue');
  });

  it('tracks multiple concurrent external sessions independently', () => {
    const db = memoryDatabase();
    registerAgents(db);

    persistRaw(db, [
      promptEvent(),
      promptEvent({
        eventKey: 'qoder|session-2|prompt-1',
        sessionExternalId: 'session-2',
        promptExternalId: 'prompt-2',
        promptText: 'Write the migration test',
        timestamp: '2026-06-01T10:05:00.000Z',
      }),
      promptEvent({
        eventKey: 'qoder|session-1|prompt-2',
        promptExternalId: 'prompt-1b',
        promptText: 'Also update the index',
        timestamp: '2026-06-01T10:06:00.000Z',
      }),
    ]);

    const sessions = db.sessions.list({ limit: 10, offset: 0 });
    assert.equal(sessions.length, 2);
    for (const session of sessions) {
      const prompts = db.prompts.listBySession(session.id);
      assert.deepEqual(
        prompts.map((prompt) => prompt.sequenceNumber),
        [1, 2].slice(0, prompts.length),
      );
    }
    const second = sessions.find((session) => session.externalSessionId === 'session-2');
    assert.ok(second);
    assert.deepEqual(
      db.prompts.listBySession(second.id).map((prompt) => prompt.promptText),
      ['Write the migration test'],
    );
  });

  it('marks captured active sessions idle after a restart', () => {
    const db = memoryDatabase();
    registerAgents(db);
    persistRaw(db, [promptEvent()]);
    db.settings.set('conversation_capture_enabled', 'false');

    const service = new ConversationCaptureService(db, []);
    service.initialize();
    const sessions = db.sessions.list({ limit: 10, offset: 0 });
    assert.equal(sessions[0].status, 'idle');
    service.dispose();
  });
});

describe('capture service reliability', () => {
  it('isolates a failing adapter and persists events from healthy adapters', async () => {
    const db = memoryDatabase();
    registerAgents(db);

    const failing = new MockAdapter('qoder', 'Qoder', 'log', 'logs', async () => {
      throw new Error('disk unavailable');
    });
    const healthy = new MockAdapter(
      'claude-code',
      'Claude Code',
      'log',
      'logs',
      async () => ({
        events: [promptEvent({ agentKey: 'claude-code', eventKey: 'claude|p1' })],
        availability: AVAILABLE,
        errors: [],
        hasMore: false,
      }),
    );

    const service = new ConversationCaptureService(db, [failing, healthy]);
    await service.pollOnce();
    const status = service.getStatus();

    assert.equal(status.capturedPrompts, 1);
    assert.equal(status.capturedResponses, 0);
    assert.equal(healthy.acknowledged, 1);
    assert.equal(failing.acknowledged, 0);
    assert.ok(status.errors.some((error) => error.includes('capture poll failed')));
    assert.equal(db.sessions.list({ limit: 10, offset: 0 }).length, 1);
    await service.dispose();
  });

  it('leaves rows persisted after closing and reopening the database', () => {
    const first = fileDatabase();
    registerAgents(first.db);
    persistRaw(first.db, [promptEvent(), responseEvent(), completionEvent()]);
    const sessionId = first.db.sessions.list({ limit: 10, offset: 0 })[0].id;
    first.db.close();

    const reopened = new DatabaseService(first.filePath);
    databases.push(reopened);
    const sessions = reopened.sessions.list({ limit: 10, offset: 0 });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, sessionId);
    const prompt = reopened.prompts.listBySession(sessionId)[0];
    assert.equal(prompt.promptText, 'Refactor the watcher queue');
    assert.equal(prompt.responseText, 'Updated the queue implementation.');
    assert.equal(reopened.conversationEvents.countForAgent('qoder'), 3);
  });
});

describe('file candidate correlation', () => {
  it('stores time-window file events as unconfirmed candidates only', () => {
    const db = memoryDatabase();
    registerAgents(db);
    const workingDirectory = makeTempDir('agentvault-candidate-');
    const sentAt = new Date().toISOString();
    persistRaw(db, [
      promptEvent({
        workingDirectory,
        timestamp: sentAt,
      }),
    ]);

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    const prompt = db.prompts.listBySession(session.id)[0];
    const filePath = path.join(workingDirectory, 'src', 'watcher.ts');
    const change = db.fileChanges.create({
      filePath,
      operation: 'modified',
      changeSource: 'agent',
      timestamp: new Date(Date.parse(sentAt) + 30_000).toISOString(),
    });

    const inserted = new FileCorrelationService(db).correlate(Date.parse(sentAt) + 60_000);
    assert.equal(inserted, 1);

    const candidates = db.promptFileCandidates.listByPrompt(prompt.id);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].filePath, filePath);
    assert.equal(candidates[0].confidence, 'medium');
    assert.equal(candidates[0].associationMethod, 'prompt_time_window_working_directory');

    // Phase 5 never claims causation: file_changes.prompt_id stays NULL.
    const stored = db.fileChanges.getById(change.id);
    assert.equal(stored?.promptId, null);
    assert.equal(stored?.sessionId, session.id);
  });
});

describe('prompt and response search', () => {
  it('paginates prompt and response matches', () => {
    const db = memoryDatabase();
    registerAgents(db);
    persistRaw(db, [
      promptEvent({ eventKey: 'qoder|p1', promptExternalId: 'p1', promptText: 'pagination alpha' }),
      promptEvent({
        eventKey: 'qoder|p2',
        promptExternalId: 'p2',
        promptText: 'pagination beta',
        timestamp: '2026-06-01T10:01:00.000Z',
      }),
      promptEvent({
        eventKey: 'qoder|p3',
        promptExternalId: 'p3',
        promptText: 'pagination gamma',
        timestamp: '2026-06-01T10:02:00.000Z',
      }),
    ]);

    const first = db.sessions.search('pagination', 2, 0);
    assert.equal(first.totalPrompts, 3);
    assert.equal(first.prompts.length, 2);
    assert.equal(first.hasMore, true);

    const second = db.sessions.search('pagination', 2, 2);
    assert.equal(second.prompts.length, 1);
    assert.equal(second.hasMore, false);
    assert.equal(second.offset, 2);
  });
});

describe('documented transcript adapters', () => {
  it('tails Qoder JSONL transcripts incrementally without duplicating events', async () => {
    const db = memoryDatabase();
    registerAgents(db);
    const home = makeTempDir('agentvault-qoder-home-');
    const projectDir = path.join(home, '.qoder', 'projects', 'demo');
    fs.mkdirSync(projectDir, { recursive: true });
    const transcript = path.join(projectDir, 'session-1.jsonl');
    const now = new Date().toISOString();
    const lines = [
      {
        type: 'user',
        sessionId: 'qoder-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        origin: { kind: 'human' },
        uuid: 'user-1',
        message: { role: 'user', content: 'Refactor the parser' },
      },
      {
        type: 'assistant',
        sessionId: 'qoder-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'assistant-1',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'I will refactor the parser.' }],
          stop_reason: 'end_turn',
        },
      },
    ];
    fs.writeFileSync(transcript, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);

    const adapter = new QoderConversationAdapter(db, home);
    const service = new ConversationCaptureService(db, [adapter]);
    await service.pollOnce();

    let session = db.sessions.list({ limit: 10, offset: 0 })[0];
    assert.ok(session);
    assert.equal(session.externalSessionId, 'qoder-session-1');
    let prompt = db.prompts.listBySession(session.id)[0];
    assert.equal(prompt.promptText, 'Refactor the parser');
    assert.equal(prompt.responseText, 'I will refactor the parser.');
    assert.equal(prompt.status, 'completed');

    const before = db.conversationEvents.countForAgent('qoder');
    await service.pollOnce();
    assert.equal(db.conversationEvents.countForAgent('qoder'), before);

    fs.appendFileSync(
      transcript,
      `${JSON.stringify({
        type: 'user',
        sessionId: 'qoder-session-1',
        timestamp: new Date(Date.parse(now) + 60_000).toISOString(),
        cwd: 'C:\\repos\\demo',
        origin: { kind: 'human' },
        uuid: 'user-2',
        message: { role: 'user', content: 'Now update the tests' },
      })}\n`,
    );
    await service.pollOnce();

    session = db.sessions.list({ limit: 10, offset: 0 })[0];
    const prompts = db.prompts.listBySession(session.id);
    assert.equal(prompts.length, 2);
    assert.deepEqual(
      prompts.map((item) => item.promptText),
      ['Refactor the parser', 'Now update the tests'],
    );
    await service.dispose();
  });

  it('distinguishes Claude Code typed prompts from tool-result scaffolding', async () => {
    const db = memoryDatabase();
    registerAgents(db);
    const home = makeTempDir('agentvault-claude-home-');
    const projectDir = path.join(home, '.claude', 'projects', 'demo');
    fs.mkdirSync(projectDir, { recursive: true });
    const now = new Date().toISOString();
    const records = [
      {
        type: 'user',
        sessionId: 'claude-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'user-1',
        message: { role: 'user', content: 'Add a regression test' },
      },
      {
        type: 'assistant',
        sessionId: 'claude-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'assistant-1',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Adding the test now.' },
            { type: 'tool_use', id: 'tool-1', name: 'Edit' },
          ],
          stop_reason: 'tool_use',
        },
      },
      {
        type: 'user',
        sessionId: 'claude-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'user-2',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }],
        },
      },
      {
        type: 'assistant',
        sessionId: 'claude-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'assistant-2',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Done.' }],
          stop_reason: 'end_turn',
        },
      },
      {
        type: 'user',
        sessionId: 'claude-session-1',
        timestamp: now,
        cwd: 'C:\\repos\\demo',
        uuid: 'user-3',
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'attached context, not a typed prompt' }],
        },
      },
    ];
    fs.writeFileSync(
      path.join(projectDir, 'claude-session-1.jsonl'),
      `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
    );

    const service = new ConversationCaptureService(db, [
      new ClaudeCodeConversationAdapter(db, home),
    ]);
    await service.pollOnce();

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    assert.ok(session);
    const prompts = db.prompts.listBySession(session.id);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].promptText, 'Add a regression test');
    assert.equal(prompts[0].responseText, 'Adding the test now.\n\nDone.');
    assert.equal(prompts[0].status, 'completed');
    assert.equal(prompts[0].toolEventCount, 2);
    await service.dispose();
  });

  it('reads OpenCode plugin spool events after explicit plugin installation', async () => {
    const db = memoryDatabase();
    registerAgents(db);
    const home = makeTempDir('agentvault-opencode-home-');
    const adapter = new OpenCodeConversationAdapter(db, home);
    const setup = adapter.setup();
    assert.equal(setup.ok, true);

    fs.writeFileSync(adapter.pluginPath, `// ${OPENCODE_PLUGIN_MARKER}\nlegacy plugin\n`);
    const upgraded = adapter.availability();
    assert.equal(upgraded.available, true);
    assert.equal(upgraded.requiresSetup, false);
    assert.ok(fs.readFileSync(adapter.pluginPath, 'utf8').includes('chat.message'));

    const spoolDirectory = path.join(home, '.agentvault', 'capture');
    fs.mkdirSync(spoolDirectory, { recursive: true });
    const now = new Date().toISOString();
    const workingDirectory = path.join(home, 'opencode-project');
    const records = [
      {
        kind: 'session_started',
        sessionID: 'oc-session',
        timestamp: now,
        title: 'OpenCode work',
        workingDirectory,
      },
      { kind: 'prompt', sessionID: 'oc-session', promptId: 'oc-prompt', text: 'Add pagination', timestamp: now },
      { kind: 'prompt_delivered', sessionID: 'oc-session', promptId: 'oc-prompt', timestamp: now },
      {
        kind: 'tool_started',
        sessionID: 'oc-session',
        toolId: 'oc-tool',
        workingDirectory,
        toolName: 'edit',
        filePath: path.join('src', 'index.ts'),
        timestamp: now,
      },
      {
        kind: 'tool_completed',
        sessionID: 'oc-session',
        toolId: 'oc-tool',
        workingDirectory,
        status: 'success',
        filePath: path.join('src', 'index.ts'),
        timestamp: now,
      },
      {
        kind: 'response',
        sessionID: 'oc-session',
        assistantMessageId: 'oc-assistant',
        text: 'Pagination added.',
        timestamp: now,
      },
      { kind: 'turn_completed', sessionID: 'oc-session', reason: 'stop', timestamp: now },
    ];
    fs.writeFileSync(
      path.join(spoolDirectory, 'opencode-events.jsonl'),
      `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
    );

    const service = new ConversationCaptureService(db, [adapter]);
    await service.pollOnce();

    const session = db.sessions.list({ limit: 10, offset: 0 })[0];
    assert.ok(session);
    assert.equal(session.captureSource, 'plugin_spool');
    const prompt = db.prompts.listBySession(session.id)[0];
    assert.equal(prompt.promptText, 'Add pagination');
    assert.equal(prompt.responseText, 'Pagination added.');
    assert.equal(prompt.status, 'completed');
    assert.equal(prompt.toolEventCount, 2);
    assert.equal(db.conversationEvents.countForAgent('opencode'), 6);
    const toolEvents = db.conversationEvents.findToolEventsForPath(
      path.join(workingDirectory, 'src', 'index.ts'),
      now,
      now,
    );
    assert.ok(toolEvents.length > 0);
    assert.equal(db.conversationEvents.countForAgent('opencode'), 6);

    await service.pollOnce();
    assert.equal(db.conversationEvents.countForAgent('opencode'), 6);
    await service.dispose();
  });

  it('installs the OpenCode plugin automatically when OpenCode is detected', async () => {
    const db = memoryDatabase();
    registerAgents(db);
    const home = makeTempDir('agentvault-opencode-auto-');
    const adapter = new OpenCodeConversationAdapter(db, home);
    assert.equal(fs.existsSync(adapter.pluginPath), false);

    const agent = db.agents.getByAgentKey('opencode');
    assert.ok(agent);
    db.agents.applyDetection(agent.id, {
      detectionStatus: 'detected',
      integrationStatus: 'not_integrated',
      executablePath: path.join(home, 'opencode.exe'),
      detectionMethod: 'test',
      detectedAt: new Date().toISOString(),
    });

    const service = new ConversationCaptureService(db, [adapter]);
    service.initialize();
    assert.equal(fs.existsSync(adapter.pluginPath), true);
    const availability = adapter.availability();
    assert.equal(availability.available, true);
    assert.equal(availability.requiresSetup, false);
    await service.dispose();
  });
});

describe('ConversationProjectResolver', () => {
  it('prefers a nested project over a known ancestor project', () => {
    const db = memoryDatabase();
    const home = makeTempDir('agentvault-project-resolver-');
    fs.writeFileSync(path.join(home, 'package.json'), '{}');
    const nested = path.join(home, 'work', 'nested-app');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'package.json'), '{}');

    db.projects.create({ name: 'home', absolutePath: home });
    const resolver = new ConversationProjectResolver(db);
    const resolved = resolver.resolve(path.join(nested, 'src'));

    assert.ok(resolved);
    assert.equal(resolved.absolutePath, nested);
  });

  it('keeps matching a known project without its own markers', () => {
    const db = memoryDatabase();
    const home = makeTempDir('agentvault-project-resolver-');
    const plain = path.join(home, 'plain-folder', 'sub');
    fs.mkdirSync(plain, { recursive: true });
    const project = db.projects.create({ name: 'home', absolutePath: home });

    const resolver = new ConversationProjectResolver(db);
    assert.equal(resolver.resolve(plain)?.id, project.id);
  });

  it('treats a monitored folder without markers as its own project', () => {
    const db = memoryDatabase();
    const root = makeTempDir('agentvault-project-boundary-');
    const nested = path.join(root, 'loose-folder', 'deep');
    fs.mkdirSync(nested, { recursive: true });
    db.monitoredDirectories.add(root);

    const resolver = new ConversationProjectResolver(db);
    const resolved = resolver.resolve(nested);

    assert.ok(resolved);
    assert.equal(resolved.absolutePath, root);
    assert.equal(resolved.name, path.basename(root));
  });

  it('promotes an existing session to a more specific project', () => {
    const db = memoryDatabase();
    registerAgents(db);
    const home = makeTempDir('agentvault-project-promotion-');
    fs.writeFileSync(path.join(home, 'package.json'), '{}');
    const nested = path.join(home, 'apps', 'nested');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'package.json'), '{}');
    const homeProject = db.projects.create({ name: 'home', absolutePath: home });
    const agent = db.agents.getByAgentKey('qoder');
    assert.ok(agent);
    db.sessions.create({
      agentId: agent.id,
      projectId: homeProject.id,
      externalSessionId: 'promotion-session',
      title: 'promotion test',
      workingDirectory: nested,
      startedAt: '2026-01-01T00:00:00.000Z',
      status: 'active',
    });

    const tracking = new SessionTrackingService(db);
    const promoted = tracking.ensureSession({
      agentKey: 'qoder',
      eventType: 'USER_PROMPT',
      eventKey: 'promotion|1',
      sessionExternalId: 'promotion-session',
      promptText: 'hello',
      workingDirectory: nested,
      timestamp: '2026-01-01T00:10:00.000Z',
      captureSource: 'transcript',
    }).session;

    assert.notEqual(promoted.projectId, homeProject.id);
    assert.equal(promoted.projectName, 'nested');
  });

  it('repairs sessions parked on an ancestor project at startup', () => {
    const db = memoryDatabase();
    const home = makeTempDir('agentvault-project-repair-');
    fs.writeFileSync(path.join(home, 'package.json'), '{}');
    const nested = path.join(home, 'apps', 'nested');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'package.json'), '{}');
    const homeProject = db.projects.create({ name: 'home', absolutePath: home });
    const session = db.sessions.create({
      projectId: homeProject.id,
      title: 'repair test',
      workingDirectory: nested,
      startedAt: '2026-01-01T00:00:00.000Z',
      status: 'active',
    });

    const tracking = new SessionTrackingService(db);
    assert.equal(tracking.repairProjectAttribution(), 1);
    assert.equal(db.sessions.getById(session.id)?.projectName, 'nested');
  });
});
