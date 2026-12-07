import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, it } from 'node:test';
import type { PersistedFileChange } from '../electron/db/models';
import { DatabaseService } from '../electron/db/database';
import { PromptFileCorrelationEngine } from '../electron/correlation/prompt-file-correlation-engine';
import { PromptExecutionTracker } from '../electron/correlation/prompt-execution-tracker';
import { CORRELATION_SETTING_KEYS } from '../electron/correlation/settings';

const open: DatabaseService[] = [];
const tempDirs: string[] = [];
const engines: PromptFileCorrelationEngine[] = [];

// Kept outside the OS temp folder, which the monitoring exclusion policy treats
// as cache space and refuses to snapshot.
const TEST_ROOT = path.join(process.cwd(), '.correlation-test-data');

function tempDir(label: string): string {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEST_ROOT, `agentvault-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function service(gitEnabled = false): { db: DatabaseService; dir: string } {
  const dir = tempDir('db');
  const db = new DatabaseService(path.join(dir, 'agentvault.db'));
  db.settings.set(CORRELATION_SETTING_KEYS.gitEnabled, gitEnabled ? 'true' : 'false');
  open.push(db);
  return { db, dir };
}

function engineFor(db: DatabaseService, label = 'engine'): PromptFileCorrelationEngine {
  const engine = new PromptFileCorrelationEngine(db, {
    snapshotRootDirectory: tempDir(label),
  });
  engines.push(engine);
  return engine;
}

afterEach(() => {
  while (engines.length > 0) engines.pop()?.dispose();
  while (open.length > 0) open.pop()?.close();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function sha(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function writeFile(dir: string, relative: string, content: string): string {
  const filePath = path.join(dir, relative);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

function change(
  db: DatabaseService,
  input: {
    filePath: string;
    operation?: PersistedFileChange['operation'];
    previousFilePath?: string | null;
    oldHash?: string | null;
    newHash?: string | null;
    timestamp?: string;
  },
): PersistedFileChange {
  return db.fileChanges.insertMany([
    {
      filePath: input.filePath,
      previousFilePath: input.previousFilePath ?? null,
      operation: input.operation ?? 'modified',
      oldContentHash: input.oldHash ?? null,
      newContentHash: input.newHash ?? null,
      timestamp: input.timestamp ?? new Date().toISOString(),
    },
  ])[0];
}

function prompt(
  db: DatabaseService,
  input: {
    sessionId: string;
    sequence: number;
    sentAt: string;
    completedAt?: string | null;
    status?: 'in_progress' | 'completed';
  },
): string {
  const created = db.prompts.create({
    sessionId: input.sessionId,
    sequenceNumber: input.sequence,
    promptText: `prompt ${input.sequence}`,
    status: input.status ?? 'in_progress',
    sentAt: input.sentAt,
    completedAt: input.completedAt ?? null,
  });
  return created.id;
}

function toolEvent(
  db: DatabaseService,
  input: { promptId: string; sessionId: string; filePath: string; timestamp: string },
): void {
  db.conversationEvents.insert({
    agentKey: 'claude-code',
    eventKey: `tool-${Math.random().toString(36).slice(2)}`,
    eventType: 'TOOL_STARTED',
    sessionId: input.sessionId,
    promptId: input.promptId,
    promptExternalId: `p-${input.promptId}`,
    toolName: 'Edit',
    filePath: input.filePath,
    occurredAt: input.timestamp,
  });
}

function iso(offsetMs: number, base = Date.now()): string {
  return new Date(base + offsetMs).toISOString();
}

describe('Phase 6 prompt-to-file correlation', () => {
  it('attributes multiple files of one prompt through direct tool events', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const promptId = prompt(db, { sessionId: session.id, sequence: 1, sentAt: iso(-60_000) });
    engine.hooks.onPromptStarted(promptId);

    const a = writeFile(dir, 'src/a.ts', 'export const a = 1;\n');
    const b = writeFile(dir, 'src/b.ts', 'export const b = 2;\n');
    const at = iso(-30_000);
    toolEvent(db, { promptId, sessionId: session.id, filePath: a, timestamp: at });
    toolEvent(db, { promptId, sessionId: session.id, filePath: b, timestamp: at });
    const changeA = change(db, { filePath: a, oldHash: null, newHash: sha(fs.readFileSync(a, 'utf8')), timestamp: at });
    const changeB = change(db, { filePath: b, oldHash: null, newHash: sha(fs.readFileSync(b, 'utf8')), timestamp: at });

    engine.queueChanges([changeA, changeB]);
    engine.processNow();

    for (const fileChange of [changeA, changeB]) {
      const attribution = db.fileAttributions.getByFileChange(fileChange.id);
      assert.equal(attribution?.confidence, 'high');
      assert.equal(attribution?.promptId, promptId);
      assert.deepEqual(attribution?.evidenceSources, ['agent_tool_event']);
      const snapshots = db.fileSnapshots.listByFileChange(fileChange.id);
      assert.equal(snapshots.find((entry) => entry.phase === 'after')?.status, 'stored');
      assert.equal(snapshots.find((entry) => entry.phase === 'before')?.status, 'missing');
    }

    const details = db.sessions.getDetails(session.id);
    assert.equal(details?.prompts[0].files.length, 2);
    assert.ok(details?.prompts[0].timeline.some((event) => event.type === 'tool_started'));
    assert.ok(details?.prompts[0].timeline.some((event) => event.type === 'file_change'));
  });

  it('keeps concurrent sessions separate by working directory', () => {
    const { db } = service();
    const engine = engineFor(db);
    const dirA = tempDir('projA');
    const dirB = tempDir('projB');
    const sessionA = db.sessions.create({ title: 'A', workingDirectory: dirA });
    const sessionB = db.sessions.create({ title: 'B', workingDirectory: dirB });
    const at = iso(-20_000);
    const promptA = prompt(db, { sessionId: sessionA.id, sequence: 1, sentAt: at });
    const promptB = prompt(db, { sessionId: sessionB.id, sequence: 1, sentAt: at });
    engine.hooks.onPromptStarted(promptA);
    engine.hooks.onPromptStarted(promptB);

    const fileA = writeFile(dirA, 'a.ts', 'a\n');
    const fileB = writeFile(dirB, 'b.ts', 'b\n');
    const changeA = change(db, { filePath: fileA, timestamp: iso(1_000, Date.parse(at)) });
    const changeB = change(db, { filePath: fileB, timestamp: iso(2_000, Date.parse(at)) });
    engine.queueChanges([changeA, changeB]);
    engine.processNow();

    assert.equal(db.fileAttributions.getByFileChange(changeA.id)?.promptId, promptA);
    assert.equal(db.fileAttributions.getByFileChange(changeB.id)?.promptId, promptB);
    assert.equal(db.fileAttributions.getByFileChange(changeA.id)?.confidence, 'medium');
    assert.equal(db.fileAttributions.getByFileChange(changeB.id)?.confidence, 'medium');
  });

  it('assigns sequential prompts by their own timing windows', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const firstStart = Date.parse(iso(-10 * 60_000));
    const secondStart = Date.parse(iso(-5 * 60_000));
    const first = prompt(db, {
      sessionId: session.id,
      sequence: 1,
      sentAt: new Date(firstStart).toISOString(),
      status: 'completed',
      completedAt: new Date(firstStart + 30_000).toISOString(),
    });
    const second = prompt(db, {
      sessionId: session.id,
      sequence: 2,
      sentAt: new Date(secondStart).toISOString(),
    });
    engine.hooks.onPromptStarted(first);
    engine.hooks.onPromptStarted(second);

    const file = writeFile(dir, 'x.ts', 'x\n');
    const firstChange = change(db, {
      filePath: file,
      timestamp: new Date(firstStart + 10_000).toISOString(),
    });
    const secondChange = change(db, {
      filePath: file,
      timestamp: new Date(secondStart + 10_000).toISOString(),
    });
    engine.queueChanges([firstChange, secondChange]);
    engine.processNow();

    assert.equal(db.fileAttributions.getByFileChange(firstChange.id)?.promptId, first);
    assert.equal(db.fileAttributions.getByFileChange(secondChange.id)?.promptId, second);
  });

  it('prefers a direct tool event over overlapping timing evidence', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const projectDir = tempDir('gitproj');
    const project = db.projects.create({ name: 'proj', absolutePath: projectDir });
    const sessionA = db.sessions.create({
      title: 'A',
      workingDirectory: dir,
      projectId: project.id,
    });
    const sessionB = db.sessions.create({
      title: 'B',
      workingDirectory: dir,
      projectId: project.id,
    });
    const at = iso(-15_000);
    const promptA = prompt(db, { sessionId: sessionA.id, sequence: 1, sentAt: at });
    const promptB = prompt(db, { sessionId: sessionB.id, sequence: 1, sentAt: at });
    engine.hooks.onPromptStarted(promptA);
    engine.hooks.onPromptStarted(promptB);

    const file = writeFile(dir, 'shared.ts', 'shared\n');
    toolEvent(db, { promptId: promptB, sessionId: sessionB.id, filePath: file, timestamp: at });
    const fileChange = change(db, { filePath: file, timestamp: at });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const attribution = db.fileAttributions.getByFileChange(fileChange.id);
    assert.equal(attribution?.confidence, 'high');
    assert.equal(attribution?.promptId, promptB);
  });

  it('does not attribute files outside the prompt project', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const outside = tempDir('outside');
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const promptId = prompt(db, { sessionId: session.id, sequence: 1, sentAt: iso(-30_000) });
    engine.hooks.onPromptStarted(promptId);

    const file = writeFile(outside, 'unrelated.ts', 'unrelated\n');
    const fileChange = change(db, { filePath: file });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const attribution = db.fileAttributions.getByFileChange(fileChange.id);
    assert.equal(attribution?.confidence, 'unattributed');
    assert.equal(attribution?.promptId, null);
    assert.equal(attribution?.associationMethod, 'no_reliable_evidence');
  });

  it('uses project boundaries for low confidence without direct prompt links', () => {
    const { db } = service();
    const engine = engineFor(db);
    const projectDir = tempDir('proj');
    const project = db.projects.create({ name: 'proj', absolutePath: projectDir });
    const workingDirectory = path.join(projectDir, 'apps', 'web');
    fs.mkdirSync(workingDirectory, { recursive: true });
    const session = db.sessions.create({
      title: 'Session',
      workingDirectory,
      projectId: project.id,
    });
    const promptId = prompt(db, { sessionId: session.id, sequence: 1, sentAt: iso(-10_000) });
    engine.hooks.onPromptStarted(promptId);

    const file = writeFile(projectDir, 'infra/deploy.ts', 'deploy\n');
    const fileChange = change(db, { filePath: file });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const attribution = db.fileAttributions.getByFileChange(fileChange.id);
    assert.equal(attribution?.confidence, 'low');
    assert.deepEqual(attribution?.evidenceSources, ['project_boundary', 'prompt_timing']);
    const direct = db.connection
      .prepare<[string], { prompt_id: string | null }>(
        'SELECT prompt_id FROM file_changes WHERE id = ?',
      )
      .get(fileChange.id);
    assert.equal(direct?.prompt_id, null);
  });

  it('chains before snapshots across repeated modifications and handles deletes/renames', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const file = writeFile(dir, 'file.txt', 'v1\n');

    const first = change(db, {
      filePath: file,
      oldHash: null,
      newHash: sha('v1\n'),
      timestamp: iso(-30_000),
    });
    engine.queueChanges([first]);
    engine.processNow();

    fs.writeFileSync(file, 'v2\n');
    const second = change(db, {
      filePath: file,
      oldHash: sha('v1\n'),
      newHash: sha('v2\n'),
      timestamp: iso(-20_000),
    });
    engine.queueChanges([second]);
    engine.processNow();
    const before = db.fileSnapshots.getByChangeAndPhase(second.id, 'before');
    assert.equal(before?.status, 'stored');
    assert.equal(before?.source, 'previous_snapshot');

    const renamedTo = path.join(dir, 'renamed.txt');
    fs.renameSync(file, renamedTo);
    const renamed = change(db, {
      filePath: renamedTo,
      previousFilePath: file,
      operation: 'renamed',
      oldHash: sha('v2\n'),
      newHash: sha('v2\n'),
      timestamp: iso(-10_000),
    });
    engine.queueChanges([renamed]);
    engine.processNow();
    assert.equal(db.fileSnapshots.getByChangeAndPhase(renamed.id, 'before')?.status, 'stored');
    assert.equal(db.fileSnapshots.getByChangeAndPhase(renamed.id, 'after')?.status, 'stored');

    fs.rmSync(renamedTo);
    const deleted = change(db, {
      filePath: renamedTo,
      operation: 'deleted',
      oldHash: sha('v2\n'),
      newHash: null,
      timestamp: iso(-5_000),
    });
    engine.queueChanges([deleted]);
    engine.processNow();
    assert.equal(db.fileSnapshots.getByChangeAndPhase(deleted.id, 'after')?.status, 'missing');
  });

  it('records missing/unreadable snapshots without fabricating diffs', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const missingPath = path.join(dir, 'missing.ts');
    const fileChange = change(db, { filePath: missingPath, oldHash: 'a'.repeat(64), newHash: null });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const details = engine.getFileChangeDetails(fileChange.id);
    assert.ok(details.snapshots.length >= 2);
    assert.equal(details.before, null);
    assert.equal(details.after, null);
    assert.equal(details.diff, null);
    assert.equal(details.attribution?.confidence, 'unattributed');
  });

  it('never overwrites manual attribution and persists manual actions', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const promptId = prompt(db, { sessionId: session.id, sequence: 1, sentAt: iso(-20_000) });
    engine.hooks.onPromptStarted(promptId);
    const fileChange = change(db, { filePath: writeFile(dir, 'a.ts', 'a\n') });

    engine.queueChanges([fileChange]);
    engine.processNow();
    assert.equal(db.fileAttributions.getByFileChange(fileChange.id)?.confidence, 'medium');

    const removed = engine.setFileAttribution(fileChange.id, 'remove', null);
    assert.equal(removed.attribution?.confidence, 'unattributed');
    assert.equal(removed.attribution?.isManual, true);

    engine.queueChanges([fileChange]);
    engine.processNow();
    assert.equal(db.fileAttributions.getByFileChange(fileChange.id)?.confidence, 'unattributed');

    const assigned = engine.setFileAttribution(fileChange.id, 'assign', promptId);
    assert.equal(assigned.attribution?.confidence, 'high');
    assert.equal(assigned.attribution?.promptId, promptId);
    assert.equal(assigned.attribution?.isManual, true);
  });

  it('marks stale execution contexts as interrupted', () => {
    const { db, dir } = service();
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const started = iso(-90 * 60_000);
    const promptId = prompt(db, { sessionId: session.id, sequence: 1, sentAt: started });
    const tracker = new PromptExecutionTracker(db);
    tracker.ensureContext(promptId);
    const swept = tracker.sweep(Date.now());
    assert.equal(swept, 1);
    assert.equal(db.promptContexts.getByPrompt(promptId)?.status, 'interrupted');
  });

  it('uses Git HEAD as a read-only baseline when available', (context) => {
    const probe = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
    if (probe.status !== 0) {
      context.skip('git is not installed');
      return;
    }
    const { db, dir } = service(true);
    const repo = tempDir('repo');
    const run = (args: string[]) =>
      spawnSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
        cwd: repo,
        encoding: 'utf8',
        windowsHide: true,
      });
    run(['init']);
    const file = writeFile(repo, 'src/app.ts', 'export const v = 1;\n');
    run(['add', '.']);
    run(['commit', '-m', 'initial']);
    fs.writeFileSync(file, 'export const v = 2;\n');

    const engine = engineFor(db, 'git-engine');
    const fileChange = change(db, {
      filePath: file,
      oldHash: sha('export const v = 1;\n'),
      newHash: sha('export const v = 2;\n'),
    });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const details = engine.getFileChangeDetails(fileChange.id);
    assert.equal(details.git?.tracked, true);
    assert.equal(details.git?.headContentAvailable, true);
    assert.match(details.git?.diff ?? '', /v = 2/);
    assert.equal(details.before?.source, 'git_head');
    assert.equal(details.after?.source, 'filesystem');
    assert.ok((details.diff ?? '').includes('+export const v = 2;'));
    assert.equal(details.git?.lastCommit?.subject, 'initial');
    assert.equal(details.git?.lastCommit?.author, 'Test');
    assert.match(details.git?.lastCommit?.shortHash ?? '', /^[0-9a-f]{7,}$/);
    assert.equal(details.git?.lastCommit?.hash.length, 40);
  });

  it('exposes execution duration and formal files on prompt DTOs', () => {
    const { db, dir } = service();
    const engine = engineFor(db);
    const session = db.sessions.create({ title: 'Session', workingDirectory: dir });
    const sentAt = iso(-40_000);
    const promptId = prompt(db, {
      sessionId: session.id,
      sequence: 1,
      sentAt,
      status: 'completed',
      completedAt: iso(-30_000),
    });
    engine.hooks.onPromptStarted(promptId);
    engine.hooks.onPromptCompleted(promptId);
    const fileChange = change(db, {
      filePath: writeFile(dir, 'a.ts', 'a\n'),
      timestamp: iso(-35_000),
    });
    engine.queueChanges([fileChange]);
    engine.processNow();

    const details = db.sessions.getDetails(session.id);
    const dto = details?.prompts[0];
    assert.equal(dto?.execution?.status, 'completed');
    assert.equal(dto?.durationMs, 10_000);
    assert.equal(dto?.files[0].confidence, 'medium');
    assert.equal(dto?.files[0].isCandidate, false);
  });
});
