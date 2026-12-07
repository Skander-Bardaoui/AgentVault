import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DatabaseService,
  MIGRATIONS,
  getSchemaVersion,
  runMigrations,
  withTransaction,
  type Migration,
} from '../electron/db';
import { toAppError } from '../electron/db/errors';
import { nowIso } from '../electron/db/time';
import {
  parseAddMonitoredDirectoryRequest,
  parseAddMonitoringExclusionRequest,
  parseGetAgentDetailsRequest,
  parseGetCodeChangesRequest,
  parseGetSessionDetailsRequest,
  parseGetSessionDeltaRequest,
  parseListFileChangesRequest,
  parseListPromptsRequest,
  parseListSessionsRequest,
  parseRecentActivityRequest,
  parseRemoveMonitoredDirectoryRequest,
  parseRemoveMonitoringExclusionRequest,
  parseSearchRequest,
  parseSetAgentDetectionEnabledRequest,
  parseSetExclusionsRequest,
  parseUpdateSettingsRequest,
} from '../electron/db/validation';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const openServices: DatabaseService[] = [];
const tempDirs: string[] = [];

function memoryService(): DatabaseService {
  const service = new DatabaseService(':memory:');
  openServices.push(service);
  return service;
}

function fileService(): { service: DatabaseService; filePath: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentvault-test-'));
  tempDirs.push(dir);
  const filePath = path.join(dir, 'database', 'agentvault.db');
  const service = new DatabaseService(filePath);
  openServices.push(service);
  return { service, filePath, dir };
}

function seed(service: DatabaseService) {
  const project = service.projects.create({
    name: 'agentvault-daemon',
    absolutePath: 'C:\\repos\\agentvault-daemon',
  });
  const agent = service.agents.create({
    name: 'Claude Code',
    type: 'cli',
    integrationStatus: 'integrated',
    detectionStatus: 'detected',
  });
  const session = service.sessions.create({
    projectId: project.id,
    agentId: agent.id,
    title: 'Implement SQLite WAL indexer',
    workingDirectory: 'C:\\repos\\agentvault-daemon',
    startedAt: '2026-01-02T10:00:00.000Z',
    status: 'active',
  });
  const prompt = service.prompts.create({
    sessionId: session.id,
    sequenceNumber: 1,
    promptText: 'Refactor the watcher queue',
    responseText: 'Done',
    sentAt: '2026-01-02T10:01:00.000Z',
  });
  const file = service.fileChanges.create({
    sessionId: session.id,
    promptId: prompt.id,
    projectId: project.id,
    filePath: 'C:\\repos\\agentvault-daemon\\src\\wal_indexer.rs',
    operation: 'modified',
    changeSource: 'agent',
    oldContentHash: 'old-hash',
    newContentHash: 'new-hash',
    timestamp: '2026-01-02T10:02:00.000Z',
  });
  const code = service.codeChanges.create({
    fileChangeId: file.id,
    symbolName: 'index_session',
    symbolType: 'function',
    changeType: 'modified',
    oldCode: 'fn index_session() {}',
    newCode: 'fn index_session(queue: &mut EventQueue) {}',
  });
  return { project, agent, session, prompt, file, code };
}

afterEach(() => {
  while (openServices.length > 0) {
    openServices.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('database initialization', () => {
  it('creates the database directory and applies the initial schema', () => {
    const { service, filePath } = fileService();
    assert.equal(fs.existsSync(filePath), true);
    assert.equal(service.schemaVersion, 8);
    assert.equal(service.connection.pragma('foreign_keys', { simple: true }), 1);
    assert.equal(String(service.connection.pragma('journal_mode', { simple: true })).toLowerCase(), 'wal');
    assert.equal(service.getInfo().path, filePath);
    assert.ok(service.getInfo().sizeBytes > 0);
  });

  it('creates every required table', () => {
    const service = memoryService();
    const tables = service.connection
      .prepare<[], { name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all()
      .map((row) => row.name);
    assert.deepEqual(tables, [
      'agent_instances',
      'agents',
      'app_settings',
      'capture_sources',
      'code_analysis_cache',
      'code_changes',
      'code_symbol_changes',
      'conversation_events',
      'file_analyses',
      'file_change_attributions',
      'file_changes',
      'file_snapshots',
      'monitored_directories',
      'monitoring_exclusions',
      'projects',
      'prompt_execution_contexts',
      'prompt_file_candidates',
      'prompts',
      'sessions',
    ]);
  });

  it('starts with empty collections and zeroed dashboard statistics', () => {
    const service = memoryService();
    assert.deepEqual(service.projects.list(), []);
    assert.deepEqual(service.agents.list(), []);
    assert.deepEqual(service.sessions.list({ limit: 50, offset: 0 }), []);
    const stats = service.stats.dashboard();
    assert.equal(stats.totalSessions, 0);
    assert.equal(stats.totalPrompts, 0);
    assert.equal(stats.trackedProjects, 0);
    assert.deepEqual(stats.recentSessions, []);
    assert.deepEqual(stats.recentFileChanges, []);
    assert.deepEqual(stats.agentActivity, []);
  });
});

describe('migration manager', () => {
  it('does not re-apply migrations on reopen', () => {
    const { service, filePath } = fileService();
    service.close();
    openServices.splice(openServices.indexOf(service), 1);

    const reopened = new DatabaseService(filePath);
    openServices.push(reopened);
    assert.equal(reopened.schemaVersion, 8);
    const result = runMigrations(reopened.connection);
    assert.deepEqual(result.applied, []);
    assert.equal(result.toVersion, 8);
  });

  it('applies an incremental migration and bumps user_version', () => {
    const service = memoryService();
    const migration: Migration = {
      version: 9,
      name: 'add-test-table',
      up: (db) => {
        db.exec('CREATE TABLE migration_probe (id TEXT PRIMARY KEY)');
      },
    };
    const result = runMigrations(service.connection, [...MIGRATIONS, migration]);
    assert.deepEqual(result.applied, [9]);
    assert.equal(getSchemaVersion(service.connection), 9);
    const probe = service.connection
      .prepare<[], { name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'migration_probe'`,
      )
      .get();
    assert.equal(probe?.name, 'migration_probe');
  });

  it('rolls back a failing migration without advancing the version', () => {
    const service = memoryService();
    const failing: Migration = {
      version: 9,
      name: 'failing-migration',
      up: (db) => {
        db.exec('CREATE TABLE should_not_exist (id TEXT PRIMARY KEY)');
        throw new Error('boom');
      },
    };
    assert.throws(() => runMigrations(service.connection, [...MIGRATIONS, failing]), /boom/);
    assert.equal(getSchemaVersion(service.connection), 8);
    const table = service.connection
      .prepare<[], { name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_not_exist'`,
      )
      .get();
    assert.equal(table, undefined);
  });

  it('rejects duplicate migration versions', () => {
    const service = memoryService();
    const duplicate: Migration = { version: 1, name: 'duplicate', up: () => undefined };
    assert.throws(() => runMigrations(service.connection, [...MIGRATIONS, duplicate]), /Duplicate/);
  });
});

describe('CRUD operations', () => {
  it('creates, reads, updates and deletes projects with ISO timestamps', () => {
    const service = memoryService();
    const project = service.projects.create({
      name: 'agentvault-daemon',
      absolutePath: 'C:\\repos\\agentvault-daemon',
    });
    assert.match(project.id, /^[0-9a-f-]{36}$/);
    assert.equal(project.sessionCount, 0);
    assert.equal(service.projects.list().length, 1);

    const updated = service.projects.update(project.id, { name: 'agentvault-core' });
    assert.equal(updated?.name, 'agentvault-core');
    assert.equal(service.projects.getById(project.id)?.name, 'agentvault-core');

    assert.equal(service.projects.delete(project.id), true);
    assert.equal(service.projects.getById(project.id), null);
    assert.equal(service.projects.delete(project.id), false);
  });

  it('handles duplicate projects through upsert and rejects duplicate inserts', () => {
    const service = memoryService();
    const first = service.projects.upsert({
      name: 'repo',
      absolutePath: 'C:\\repos\\repo',
    });
    const second = service.projects.upsert({
      name: 'repo-renamed',
      absolutePath: 'C:\\repos\\repo',
      lastActivityAt: '2026-02-01T00:00:00.000Z',
    });
    assert.equal(first.id, second.id);
    assert.equal(second.name, 'repo-renamed');
    assert.equal(service.projects.list().length, 1);
    assert.equal(second.lastActivityAt, '2026-02-01T00:00:00.000Z');

    assert.throws(
      () => service.projects.create({ name: 'repo', absolutePath: 'C:\\repos\\repo' }),
      (error: unknown) => toAppError(error).code === 'CONFLICT',
    );
  });

  it('finds projects by path case-insensitively and only moves activity forward', () => {
    const service = memoryService();
    const project = service.projects.create({
      name: 'Alpha',
      absolutePath: 'C:\\Repos\\Alpha',
      lastActivityAt: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(service.projects.findByPath('c:\\repos\\alpha')?.id, project.id);
    assert.equal(service.projects.findByPath('C:\\repos\\beta'), null);

    service.projects.touchActivity(project.id, '2026-03-01T00:00:00.000Z');
    assert.equal(
      service.projects.getById(project.id)?.lastActivityAt,
      '2026-03-01T00:00:00.000Z',
    );

    service.projects.touchActivity(project.id, '2025-12-01T00:00:00.000Z');
    assert.equal(
      service.projects.getById(project.id)?.lastActivityAt,
      '2026-03-01T00:00:00.000Z',
    );
  });

  it('handles duplicate agents through the (name, type) natural key', () => {
    const service = memoryService();
    const first = service.agents.upsert({ name: 'Cursor', type: 'ide' });
    const second = service.agents.upsert({
      name: 'Cursor',
      type: 'ide',
      integrationStatus: 'integrated',
      detectionStatus: 'detected',
    });
    assert.equal(first.id, second.id);
    assert.equal(second.integrationStatus, 'integrated');
    assert.equal(service.agents.list().length, 1);
    assert.throws(
      () => service.agents.create({ name: 'Cursor', type: 'ide' }),
      (error: unknown) => toAppError(error).code === 'CONFLICT',
    );
  });

  it('registers adapters by agent key and adopts legacy agent rows', () => {
    const service = memoryService();
    const legacy = service.agents.upsert({ name: 'Claude Code', type: 'cli' });
    const registered = service.agents.registerAgent({
      agentKey: 'claude-code',
      name: 'Claude Code',
      type: 'cli',
      integrationStatus: 'not_integrated',
    });
    assert.equal(registered.id, legacy.id);
    assert.equal(service.agents.getByAgentKey('claude-code')?.id, legacy.id);
    assert.equal(service.agents.listRegistryRecords().length, 1);

    const again = service.agents.registerAgent({
      agentKey: 'claude-code',
      name: 'Claude Code',
      type: 'cli',
      integrationStatus: 'not_integrated',
    });
    assert.equal(again.id, legacy.id);

    const detected = service.agents.applyDetection(legacy.id, {
      detectionStatus: 'detected',
      integrationStatus: 'not_integrated',
      executablePath: 'C:\\Users\\dev\\.local\\bin\\claude.exe',
      detectionMethod: 'executable-name:claude.exe',
      detectedAt: '2026-05-01T10:00:00.000Z',
    });
    assert.equal(detected?.detectionStatus, 'detected');
    assert.equal(detected?.firstDetectedAt, '2026-05-01T10:00:00.000Z');
    assert.equal(detected?.lastDetectedAt, '2026-05-01T10:00:00.000Z');

    const notRunning = service.agents.applyDetection(legacy.id, {
      detectionStatus: 'not_detected',
      integrationStatus: 'not_integrated',
      detectedAt: '2026-05-01T11:00:00.000Z',
    });
    assert.equal(notRunning?.detectionStatus, 'not_detected');
    assert.equal(notRunning?.firstDetectedAt, '2026-05-01T10:00:00.000Z');
    assert.equal(notRunning?.lastDetectedAt, '2026-05-01T10:00:00.000Z');
    assert.equal(
      notRunning?.executablePath,
      'C:\\Users\\dev\\.local\\bin\\claude.exe',
    );
  });

  it('deduplicates process instances, revives stopped rows and reconciles exits', () => {
    const service = memoryService();
    const agent = service.agents.registerAgent({
      agentKey: 'qoder',
      name: 'Qoder',
      type: 'cli',
      integrationStatus: 'not_integrated',
    });
    const first = service.agentInstances.upsertDetected(agent.id, {
      agentId: agent.id,
      processId: 4242,
      processName: 'qodercli.exe',
      executablePath: 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe',
      workingDirectory: 'C:\\repos\\app',
      parentProcessId: 10,
      processStartedAt: '2026-05-01T09:00:00.000Z',
      detectionMethod: 'executable-name:qodercli.exe',
      firstDetectedAt: '2026-05-01T09:01:00.000Z',
      lastDetectedAt: '2026-05-01T09:01:00.000Z',
    });
    const seenAgain = service.agentInstances.upsertDetected(agent.id, {
      agentId: agent.id,
      processId: 4242,
      processName: 'qodercli.exe',
      executablePath: 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe',
      workingDirectory: null,
      parentProcessId: 10,
      processStartedAt: '2026-05-01T09:00:00.000Z',
      detectionMethod: 'executable-name:qodercli.exe',
      firstDetectedAt: '2026-05-01T09:05:00.000Z',
      lastDetectedAt: '2026-05-01T09:05:00.000Z',
    });
    assert.equal(seenAgain.id, first.id);
    assert.equal(seenAgain.lastDetectedAt, '2026-05-01T09:05:00.000Z');
    assert.equal(seenAgain.workingDirectory, 'C:\\repos\\app');
    assert.equal(service.agentInstances.countRunning(), 1);

    assert.equal(service.agentInstances.markAllRunningStopped('2026-05-01T09:06:00.000Z'), 1);
    const revived = service.agentInstances.upsertDetected(agent.id, {
      agentId: agent.id,
      processId: 4242,
      processName: 'qodercli.exe',
      executablePath: 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe',
      workingDirectory: null,
      parentProcessId: 10,
      processStartedAt: '2026-05-01T09:00:00.000Z',
      detectionMethod: 'executable-name:qodercli.exe',
      firstDetectedAt: '2026-05-01T09:07:00.000Z',
      lastDetectedAt: '2026-05-01T09:07:00.000Z',
    });
    assert.equal(revived.id, first.id);
    assert.equal(revived.status, 'running');
    assert.equal(revived.stoppedAt, null);
    assert.equal(service.agents.list().length, 1);

    const identities = new Set([`4242:${first.processStartedAt}`]);
    assert.equal(service.agentInstances.reconcileAgent(agent.id, identities, '2026-05-01T09:08:00.000Z'), 0);
    assert.equal(service.agentInstances.reconcileAgent(agent.id, new Set(), '2026-05-01T09:09:00.000Z'), 1);
    assert.equal(service.agentInstances.listRunningByAgent(agent.id).length, 0);

    const restarted = service.agentInstances.upsertDetected(agent.id, {
      agentId: agent.id,
      processId: 4242,
      processName: 'qodercli.exe',
      executablePath: null,
      workingDirectory: null,
      parentProcessId: 10,
      processStartedAt: '2026-05-01T09:10:00.000Z',
      detectionMethod: 'executable-name:qodercli.exe',
      firstDetectedAt: '2026-05-01T09:10:00.000Z',
      lastDetectedAt: '2026-05-01T09:10:00.000Z',
    });
    assert.notEqual(restarted.id, first.id);
    assert.equal(service.agentInstances.listByAgent(agent.id).length, 2);
  });

  it('creates sessions, prompts, file changes and code changes with joined details', () => {
    const service = memoryService();
    const { session, project, agent, file, code, prompt } = seed(service);

    const listed = service.sessions.list({ limit: 50, offset: 0 });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].promptCount, 1);
    assert.equal(listed[0].projectName, project.name);
    assert.equal(listed[0].agentName, agent.name);
    assert.match(listed[0].lastActivityAt, ISO_UTC);

    const details = service.sessions.getDetails(session.id);
    assert.ok(details);
    assert.equal(details.prompts.length, 1);
    assert.equal(details.prompts[0].id, prompt.id);
    assert.equal(details.prompts[0].files.length, 1);
    assert.equal(details.prompts[0].files[0].fileChangeId, file.id);
    assert.equal(details.prompts[0].files[0].codeChanges[0].id, code.id);
    assert.equal(service.sessions.getDetails('missing-session'), null);

    const changed = service.fileChanges.list({ limit: 50, offset: 0 });
    assert.equal(changed.length, 1);
    assert.equal(changed[0].fileName, 'wal_indexer.rs');
    assert.equal(changed[0].originName, 'Claude Code');
    assert.deepEqual(changed[0].codeChangeCounts, { added: 0, modified: 1, deleted: 0 });

    assert.equal(service.codeChanges.listByFileChange(file.id).length, 1);
    assert.equal(service.codeChanges.getById(code.id)?.symbolName, 'index_session');
  });

  it('enforces unique prompt sequence numbers and supports prompt updates', () => {
    const service = memoryService();
    const { session, prompt } = seed(service);
    assert.throws(
      () =>
        service.prompts.create({
          sessionId: session.id,
          sequenceNumber: 1,
          promptText: 'duplicate',
        }),
      (error: unknown) => toAppError(error).code === 'CONFLICT',
    );
    const updated = service.prompts.update(prompt.id, {
      responseText: 'Updated response',
      status: 'completed',
      completedAt: '2026-01-02T10:05:00.000Z',
    });
    assert.equal(updated?.responseText, 'Updated response');
    assert.equal(updated?.status, 'completed');
    assert.equal(service.prompts.getById(prompt.id)?.completedAt, '2026-01-02T10:05:00.000Z');
    assert.equal(service.prompts.listBySession(session.id).length, 1);
  });

  it('filters sessions by agent, project, date and search text', () => {
    const service = memoryService();
    const { session, project, agent } = seed(service);
    const cursor = service.agents.create({ name: 'Cursor', type: 'ide' });
    const otherSession = service.sessions.create({
      projectId: project.id,
      agentId: cursor.id,
      title: 'Fix parser leak',
      workingDirectory: 'C:\\repos\\agentvault-daemon',
      startedAt: '2025-12-01T09:00:00.000Z',
    });

    assert.equal(service.sessions.list({ agentIds: [agent.id], limit: 50, offset: 0 }).length, 1);
    assert.equal(service.sessions.list({ projectId: project.id, limit: 50, offset: 0 }).length, 2);
    assert.equal(
      service.sessions.list({ since: '2025-12-15T00:00:00.000Z', limit: 50, offset: 0 }).length,
      1,
    );
    assert.equal(
      service.sessions
        .list({ search: 'fix parser', limit: 50, offset: 0 })
        .map((item) => item.id)
        .join(','),
      otherSession.id,
    );
    assert.equal(
      service.sessions.list({ search: 'watcher queue', limit: 50, offset: 0 })[0]?.id,
      session.id,
    );
    assert.equal(service.sessions.list({ limit: 1, offset: 1 }).length, 1);
  });

  it('includes long-running sessions in date filters by latest activity', () => {
    const service = memoryService();
    const { session } = seed(service);
    service.prompts.create({
      sessionId: session.id,
      sequenceNumber: 2,
      promptText: 'Follow-up after a long break',
      sentAt: '2026-03-01T00:00:00.000Z',
    });

    const recent = service.sessions.list({
      since: '2026-02-01T00:00:00.000Z',
      limit: 50,
      offset: 0,
    });
    assert.equal(recent.length, 1);
    assert.equal(recent[0]?.id, session.id);
  });

  it('stores and updates application settings', () => {
    const service = memoryService();
    assert.deepEqual(service.settings.getAll(), {});
    service.settings.set('startup_with_windows', 'true');
    assert.equal(service.settings.get('startup_with_windows'), 'true');
    service.settings.set('startup_with_windows', 'false');
    assert.equal(service.settings.get('startup_with_windows'), 'false');
    service.settings.setMany([
      { key: 'redact_secrets', value: 'true' },
      { key: 'background_monitoring', value: 'false' },
    ]);
    assert.deepEqual(service.settings.getAll(), {
      background_monitoring: 'false',
      redact_secrets: 'true',
      startup_with_windows: 'false',
    });
    assert.equal(service.settings.delete('redact_secrets'), true);
    assert.equal(service.settings.delete('redact_secrets'), false);
  });

  it('replaces monitoring exclusions atomically and deduplicates entries', () => {
    const service = memoryService();
    const first = service.exclusions.replaceAll(['**/node_modules/**', '**/.git/**']);
    assert.equal(first.length, 2);
    const second = service.exclusions.replaceAll([
      '**/node_modules/**',
      '**/node_modules/**',
      '  **/target/**  ',
    ]);
    assert.deepEqual(
      second.map((exclusion) => exclusion.path).sort(),
      ['**/node_modules/**', '**/target/**'],
    );
    assert.equal(service.exclusions.count(), 2);
    assert.ok(second.every((exclusion) => exclusion.exclusionType === 'glob'));
  });

  it('manages monitored directories with case-insensitive deduplication', () => {
    const service = memoryService();
    assert.equal(service.monitoredDirectories.count(), 0);

    const created = service.monitoredDirectories.add('C:\\Users\\dev\\Projects\\Alpha');
    assert.equal(service.monitoredDirectories.count(), 1);
    assert.ok(created.addedAt);

    const duplicate = service.monitoredDirectories.add('c:\\users\\dev\\projects\\alpha');
    assert.equal(duplicate.id, created.id);
    assert.equal(service.monitoredDirectories.count(), 1);

    assert.equal(
      service.monitoredDirectories.findByPath('C:\\USERS\\DEV\\PROJECTS\\ALPHA')?.id,
      created.id,
    );
    assert.equal(service.monitoredDirectories.getById(created.id)?.path, created.path);

    assert.equal(service.monitoredDirectories.remove(created.id), true);
    assert.equal(service.monitoredDirectories.remove(created.id), false);
    assert.equal(service.monitoredDirectories.count(), 0);
  });

  it('batch inserts file changes with rename provenance and latest hash lookup', () => {
    const service = memoryService();
    const { project, session, prompt } = seed(service);
    service.fileChanges.insertMany([
      {
        sessionId: session.id,
        promptId: prompt.id,
        projectId: project.id,
        filePath: 'C:\\repos\\agentvault-daemon\\src\\watcher.ts',
        previousFilePath: 'C:\\repos\\agentvault-daemon\\src\\watcher-old.ts',
        operation: 'renamed',
        changeSource: 'unknown',
        newContentHash: 'hash-1',
        timestamp: '2026-01-02T11:00:00.000Z',
      },
      {
        projectId: project.id,
        filePath: 'C:\\repos\\agentvault-daemon\\src\\watcher.ts',
        operation: 'modified',
        changeSource: 'unknown',
        oldContentHash: 'hash-1',
        newContentHash: 'hash-2',
        timestamp: '2026-01-02T11:05:00.000Z',
      },
    ]);

    const changes = service.fileChanges.list({ limit: 50, offset: 0 });
    assert.equal(changes.length, 3);
    const renamed = changes.find((change) => change.operation === 'renamed');
    assert.equal(renamed?.previousFilePath, 'C:\\repos\\agentvault-daemon\\src\\watcher-old.ts');
    assert.equal(renamed?.changeSource, 'unknown');
    assert.equal(
      service.fileChanges.latestHashForPath('C:\\repos\\agentvault-daemon\\src\\watcher.ts'),
      'hash-2',
    );
    assert.equal(service.fileChanges.latestHashForPath('C:\\repos\\does-not-exist.ts'), null);
  });

  it('returns aggregated dashboard statistics from stored records', () => {
    const service = memoryService();
    const { project } = seed(service);
    service.sessions.create({
      projectId: project.id,
      title: 'Fresh session',
      workingDirectory: 'C:\\repos\\agentvault-daemon',
      startedAt: nowIso(),
      status: 'active',
    });

    const stats = service.stats.dashboard();
    assert.equal(stats.totalSessions, 2);
    assert.equal(stats.activeSessions, 2);
    assert.equal(stats.totalPrompts, 1);
    assert.equal(stats.averagePromptsPerSession, 0.5);
    assert.equal(stats.trackedProjects, 1);
    assert.equal(stats.totalFileChanges, 1);
    assert.deepEqual(stats.driveHints, ['C:\\']);
    assert.equal(stats.agentActivity[0]?.name, 'Claude Code');
    assert.equal(stats.agentActivity[0]?.percent, 50);
    assert.equal(stats.recentSessions.length, 2);
    assert.equal(stats.recentFileChanges.length, 1);
  });

  it('searches sessions and prompts with LIKE wildcard escaping', () => {
    const service = memoryService();
    const { session } = seed(service);
    service.prompts.create({
      sessionId: session.id,
      sequenceNumber: 2,
      promptText: 'Coverage reached 100% of lines',
      sentAt: '2026-01-02T10:03:00.000Z',
    });
    service.prompts.create({
      sessionId: session.id,
      sequenceNumber: 3,
      promptText: 'Coverage reached 100x of lines',
      sentAt: '2026-01-02T10:04:00.000Z',
    });

    const percent = service.sessions.search('100%', 20);
    assert.equal(percent.prompts.length, 1);
    assert.equal(percent.prompts[0].promptText, 'Coverage reached 100% of lines');

    const underscore = service.sessions.search('watcher_queue', 20);
    assert.equal(underscore.prompts.length, 0);

    const titleHit = service.sessions.search('WAL indexer', 20);
    assert.equal(titleHit.sessions.length, 1);
    assert.equal(titleHit.sessions[0].id, session.id);
  });
});

describe('foreign key constraints and deletion rules', () => {
  it('rejects sessions that reference unknown projects or agents', () => {
    const service = memoryService();
    assert.throws(
      () =>
        service.sessions.create({
          projectId: 'missing-project',
          title: 'orphan',
          workingDirectory: 'C:\\tmp',
        }),
      (error: unknown) => toAppError(error).code === 'VALIDATION',
    );
    assert.throws(
      () =>
        service.sessions.create({
          agentId: 'missing-agent',
          title: 'orphan',
          workingDirectory: 'C:\\tmp',
        }),
      (error: unknown) => toAppError(error).code === 'VALIDATION',
    );
  });

  it('sets session references to NULL when a project or agent is deleted', () => {
    const service = memoryService();
    const { session, project, agent } = seed(service);

    assert.equal(service.projects.delete(project.id), true);
    assert.equal(service.agents.delete(agent.id), true);

    const kept = service.sessions.getById(session.id);
    assert.ok(kept);
    assert.equal(kept.projectId, null);
    assert.equal(kept.agentId, null);
  });

  it('cascades prompt deletion and detaches file changes when a session is deleted', () => {
    const service = memoryService();
    const { session, prompt, file, code } = seed(service);

    assert.equal(service.sessions.delete(session.id), true);
    assert.equal(service.prompts.getById(prompt.id), null);
    const keptFile = service.fileChanges.getById(file.id);
    assert.ok(keptFile);
    assert.equal(keptFile.sessionId, null);
    assert.equal(keptFile.promptId, null);
    assert.equal(service.codeChanges.getById(code.id)?.id, code.id);
  });

  it('cascades code changes when their file change is deleted', () => {
    const service = memoryService();
    const { file, code } = seed(service);
    assert.equal(service.fileChanges.delete(file.id), true);
    assert.equal(service.codeChanges.getById(code.id), null);
  });
});

describe('transactions', () => {
  it('commits grouped writes', () => {
    const service = memoryService();
    withTransaction(service.connection, () => {
      service.settings.set('a', '1');
      service.settings.set('b', '2');
    });
    assert.deepEqual(service.settings.getAll(), { a: '1', b: '2' });
  });

  it('rolls back every write when the callback throws', () => {
    const service = memoryService();
    assert.throws(
      () =>
        withTransaction(service.connection, () => {
          service.settings.set('a', '1');
          service.settings.set('b', '2');
          throw new Error('rollback');
        }),
      /rollback/,
    );
    assert.deepEqual(service.settings.getAll(), {});
    assert.equal(service.connection.inTransaction, false);
  });
});

describe('persistence', () => {
  it('keeps records after closing and reopening the database', () => {
    const { service, filePath } = fileService();
    const { session } = seed(service);
    service.settings.set('redact_secrets', 'true');
    service.close();
    openServices.splice(openServices.indexOf(service), 1);

    const reopened = new DatabaseService(filePath);
    openServices.push(reopened);
    assert.equal(reopened.sessions.list({ limit: 50, offset: 0 }).length, 1);
    assert.equal(reopened.sessions.getById(session.id)?.title, 'Implement SQLite WAL indexer');
    assert.equal(reopened.prompts.listBySession(session.id).length, 1);
    assert.equal(reopened.settings.get('redact_secrets'), 'true');
    assert.equal(reopened.schemaVersion, 8);
  });
});

describe('session delta loading', () => {
  const tick = (ms = 25): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  it('returns full prompts on the first sync and only changed prompts afterwards', async () => {
    const service = memoryService();
    const { session, prompt } = seed(service);
    for (const sequenceNumber of [2, 3, 4]) {
      service.prompts.create({
        sessionId: session.id,
        sequenceNumber,
        promptText: `Prompt ${sequenceNumber}`,
        sentAt: nowIso(),
      });
    }

    // Let the clock advance past the prompt timestamps: the cursor is
    // inclusive (same-millisecond rewrites are re-sent), so a cursor taken
    // inside the seed millisecond would legitimately resend prompts.
    await tick();
    const first = service.sessions.getDelta(session.id, null);
    assert.ok(first);
    assert.equal(first.reset, true);
    assert.equal(first.prompts.length, 4);
    assert.ok(first.prompts.some((entry) => entry.id === prompt.id));

    const unchanged = service.sessions.getDelta(session.id, first.syncedAt);
    assert.ok(unchanged);
    assert.equal(unchanged.reset, false);
    assert.deepEqual(unchanged.prompts, []);

    service.prompts.updateRef(prompt.id, { responseText: 'Done and dusted' });
    await tick();
    const changed = service.sessions.getDelta(session.id, first.syncedAt);
    assert.ok(changed);
    assert.equal(changed.reset, false);
    assert.deepEqual(changed.prompts.map((entry) => entry.id), [prompt.id]);
    assert.equal(changed.prompts[0].responseText, 'Done and dusted');

    const settled = service.sessions.getDelta(session.id, changed.syncedAt);
    assert.ok(settled);
    assert.deepEqual(settled.prompts, []);
  });

  it('includes newly captured prompts and directly linked file changes', async () => {
    const service = memoryService();
    const { session, prompt } = seed(service);
    for (const sequenceNumber of [2, 3, 4, 5]) {
      service.prompts.create({
        sessionId: session.id,
        sequenceNumber,
        promptText: `Prompt ${sequenceNumber}`,
        sentAt: nowIso(),
      });
    }
    const first = service.sessions.getDelta(session.id, null);
    assert.ok(first);
    assert.equal(first.prompts.length, 5);

    const added = service.prompts.create({
      sessionId: session.id,
      sequenceNumber: 6,
      promptText: 'Prompt 6',
      sentAt: nowIso(),
    });
    const file = service.fileChanges.create({
      sessionId: session.id,
      promptId: prompt.id,
      filePath: 'C:\\repos\\agentvault-daemon\\src\\delta.rs',
      operation: 'created',
      changeSource: 'agent',
    });

    const delta = service.sessions.getDelta(session.id, first.syncedAt);
    assert.ok(delta);
    assert.equal(delta.reset, false);
    assert.deepEqual(
      delta.prompts.map((entry) => entry.id).sort(),
      [prompt.id, added.id].sort(),
    );
    const updated = delta.prompts.find((entry) => entry.id === prompt.id);
    assert.ok(updated);
    assert.ok(updated.files.some((entry) => entry.fileChangeId === file.id));
  });

  it('falls back to a full reset when most of the session changed', () => {
    const service = memoryService();
    const { session } = seed(service);
    const first = service.sessions.getDelta(session.id, null);
    assert.ok(first);

    for (const sequenceNumber of [2, 3] as const) {
      service.prompts.create({
        sessionId: session.id,
        sequenceNumber,
        promptText: `Prompt ${sequenceNumber}`,
        sentAt: nowIso(),
        status: 'in_progress',
      });
    }

    const delta = service.sessions.getDelta(session.id, first.syncedAt);
    assert.ok(delta);
    assert.equal(delta.reset, true);
    assert.equal(delta.prompts.length, 3);
  });

  it('returns null for unknown sessions', () => {
    const service = memoryService();
    assert.equal(service.sessions.getDelta('missing-session', null), null);
  });
});

describe('IPC input validation', () => {
  it('normalizes and defaults list-session payloads', () => {
    const parsed = parseListSessionsRequest({ search: '  watcher  ' });
    assert.equal(parsed.search, 'watcher');
    assert.equal(parsed.limit, 50);
    assert.equal(parsed.offset, 0);

    const full = parseListSessionsRequest({
      agentIds: [' a ', 'a', 'b'],
      projectId: ' project-1 ',
      since: '2026-01-01T00:00:00.000Z',
      limit: 10,
      offset: 5,
    });
    assert.deepEqual(full.agentIds, ['a', 'b']);
    assert.equal(full.projectId, 'project-1');
    assert.equal(full.limit, 10);
    assert.equal(full.offset, 5);
  });

  it('rejects malformed list-session payloads', () => {
    for (const payload of [
      null,
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { limit: '10' },
      { offset: -1 },
      { agentIds: 'nope' },
      { agentIds: [''] },
      { since: 'not-a-date' },
      { search: 'x'.repeat(201) },
      { projectId: 'bad\u0000id' },
    ]) {
      assert.throws(
        () => parseListSessionsRequest(payload),
        (error: unknown) => toAppError(error).code === 'VALIDATION',
        JSON.stringify(payload),
      );
    }
  });

  it('validates file change filters', () => {
    const parsed = parseListFileChangesRequest({ operation: 'created', source: 'manual' });
    assert.equal(parsed.operation, 'created');
    assert.equal(parsed.source, 'manual');
    assert.equal(parsed.limit, 50);
    assert.throws(() => parseListFileChangesRequest({ operation: 'moved' }), /operation/);
    assert.throws(() => parseListFileChangesRequest({ source: 'robot' }), /source/);
  });

  it('validates identifier based payloads', () => {
    assert.deepEqual(parseGetSessionDetailsRequest({ sessionId: ' s1 ' }), { sessionId: 's1' });
    assert.deepEqual(parseListPromptsRequest({ sessionId: 's1' }), { sessionId: 's1' });
    assert.deepEqual(parseGetCodeChangesRequest({ fileChangeId: 'f1' }), { fileChangeId: 'f1' });
    assert.throws(() => parseGetSessionDetailsRequest({}), /sessionId/);
    assert.throws(() => parseListPromptsRequest({ sessionId: '' }), /sessionId/);
    assert.throws(() => parseGetCodeChangesRequest({ fileChangeId: 42 }), /fileChangeId/);
  });

  it('validates session delta payloads', () => {
    assert.deepEqual(parseGetSessionDeltaRequest({ sessionId: 's1' }), {
      sessionId: 's1',
      cursor: null,
    });
    assert.deepEqual(
      parseGetSessionDeltaRequest({ sessionId: 's1', cursor: '2026-01-01T00:00:00.000Z' }),
      { sessionId: 's1', cursor: '2026-01-01T00:00:00.000Z' },
    );
    assert.throws(
      () => parseGetSessionDeltaRequest({ sessionId: 's1', cursor: 5 }),
      /cursor/,
    );
    assert.throws(() => parseGetSessionDeltaRequest({ cursor: null }), /sessionId/);
  });

  it('validates search payloads', () => {
    assert.deepEqual(parseSearchRequest({ query: '  wal  ' }), {
      query: 'wal',
      limit: 20,
      offset: 0,
    });
    assert.deepEqual(parseSearchRequest({ query: 'wal', offset: 40 }), {
      query: 'wal',
      limit: 20,
      offset: 40,
    });
    assert.throws(() => parseSearchRequest({ query: '   ' }), /query/);
    assert.throws(() => parseSearchRequest({ query: 'x'.repeat(201) }), /query/);
    assert.throws(() => parseSearchRequest({ query: 'ok', limit: 101 }), /limit/);
  });

  it('validates settings and exclusion payloads', () => {
    assert.deepEqual(parseUpdateSettingsRequest({ entries: [{ key: 'a.b_c-1', value: 'x' }] }), {
      entries: [{ key: 'a.b_c-1', value: 'x' }],
    });
    assert.throws(() => parseUpdateSettingsRequest({ entries: [] }), /entries/);
    assert.throws(() => parseUpdateSettingsRequest({ entries: [{ key: 'Bad Key', value: 'x' }] }), /key/);
    assert.throws(
      () => parseUpdateSettingsRequest({ entries: [{ key: 'ok', value: 'x\u0000' }] }),
      /value/,
    );
    assert.deepEqual(parseSetExclusionsRequest({ patterns: [' **/a/** '] }), {
      patterns: ['**/a/**'],
    });
    assert.throws(() => parseSetExclusionsRequest({ patterns: [''] }), /patterns|Exclusion/);
    assert.throws(
      () => parseSetExclusionsRequest({ patterns: ['x'.repeat(501)] }),
      /Exclusion/,
    );
  });

  it('validates monitoring directory, exclusion and activity payloads', () => {
    const absolute = path.resolve(process.cwd(), 'tests', 'fixtures', 'root');
    assert.deepEqual(parseAddMonitoredDirectoryRequest({ path: ` ${absolute} ` }), {
      path: absolute,
    });
    assert.throws(() => parseAddMonitoredDirectoryRequest({}), /path/);
    assert.throws(() => parseAddMonitoredDirectoryRequest({ path: 'relative/dir' }), /path/);
    assert.throws(() => parseAddMonitoredDirectoryRequest({ path: '' }), /path/);

    assert.deepEqual(parseRemoveMonitoredDirectoryRequest({ directoryId: ' d1 ' }), {
      directoryId: 'd1',
    });
    assert.throws(() => parseRemoveMonitoredDirectoryRequest({}), /directoryId/);

    assert.deepEqual(parseAddMonitoringExclusionRequest({ pattern: ' *.bak ' }), {
      pattern: '*.bak',
    });
    assert.throws(() => parseAddMonitoringExclusionRequest({ pattern: '  ' }), /pattern|Exclusion/);
    assert.throws(() => parseAddMonitoringExclusionRequest({}), /pattern/);

    assert.deepEqual(parseRemoveMonitoringExclusionRequest({ exclusionId: 'e1' }), {
      exclusionId: 'e1',
    });
    assert.throws(() => parseRemoveMonitoringExclusionRequest({ exclusionId: '' }), /exclusionId/);

    assert.deepEqual(parseRecentActivityRequest({}), { limit: 50 });
    assert.deepEqual(parseRecentActivityRequest({ limit: 10 }), { limit: 10 });
    assert.throws(() => parseRecentActivityRequest({ limit: 0 }), /limit/);
    assert.throws(() => parseRecentActivityRequest({ limit: 1000 }), /limit/);
  });

  it('validates agent detection payloads', () => {
    assert.deepEqual(parseGetAgentDetailsRequest({ agentKey: ' claude-code ' }), {
      agentKey: 'claude-code',
    });
    assert.throws(() => parseGetAgentDetailsRequest({}), /agentKey/);
    assert.throws(() => parseGetAgentDetailsRequest({ agentKey: 'bad\u0000key' }), /agentKey/);

    assert.deepEqual(parseSetAgentDetectionEnabledRequest({ enabled: true }), { enabled: true });
    assert.deepEqual(parseSetAgentDetectionEnabledRequest({ enabled: false }), { enabled: false });
    assert.throws(() => parseSetAgentDetectionEnabledRequest({ enabled: 'true' }), /enabled/);
    assert.throws(() => parseSetAgentDetectionEnabledRequest({}), /enabled/);
  });
});
