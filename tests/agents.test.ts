import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { AgentCapabilityService } from '../electron/agents/capability-service';
import {
  AgentDetectionService,
  type AgentDetectionOptions,
} from '../electron/agents/detection-service';
import { AgentIdentificationService } from '../electron/agents/identification-service';
import { createDefaultAdapters } from '../electron/agents/adapters';
import {
  createAgentEnvironment,
  workingDirectoryFromCommandLine,
} from '../electron/agents/process-utils';
import {
  AGENT_SETTING_KEYS,
  DEFAULT_AGENT_POLL_INTERVAL_MS,
  isAgentDetectionSettingKey,
  parseAgentPollInterval,
} from '../electron/agents/settings';
import type {
  AgentEnvironment,
  ProcessScanResult,
  ProcessScanner,
  ProcessSnapshot,
} from '../electron/agents/types';
import { DatabaseService } from '../electron/db';

const tempDirs: string[] = [];
const databases: DatabaseService[] = [];
const services: AgentDetectionService[] = [];

class FakeScanner implements ProcessScanner {
  calls = 0;
  scannedAt = '2026-05-01T10:00:00.000Z';
  result: ProcessScanResult;

  constructor(processes: ProcessSnapshot[], errors: string[] = []) {
    this.result = {
      processes,
      errors,
      scannedAt: this.scannedAt,
    };
  }

  setProcesses(processes: ProcessSnapshot[], scannedAt = this.scannedAt): void {
    this.scannedAt = scannedAt;
    this.result = { processes, errors: [], scannedAt };
  }

  setErrors(errors: string[]): void {
    this.result = { ...this.result, errors };
  }

  async scan(): Promise<ProcessScanResult> {
    this.calls += 1;
    return this.result;
  }
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentvault-agents-test-'));
  tempDirs.push(dir);
  return dir;
}

function fakeEnvironment(root: string): AgentEnvironment {
  return {
    platform: 'win32',
    homeDir: path.join(root, 'home'),
    appData: path.join(root, 'appdata'),
    localAppData: path.join(root, 'local'),
    programFiles: path.join(root, 'program-files'),
    programFilesX86: path.join(root, 'program-files-x86'),
  };
}

function memoryDatabase(): DatabaseService {
  const db = new DatabaseService(':memory:');
  databases.push(db);
  return db;
}

function fileDatabase(): { db: DatabaseService; filePath: string } {
  const dir = makeTempDir();
  const filePath = path.join(dir, 'agentvault.db');
  const db = new DatabaseService(filePath);
  databases.push(db);
  return { db, filePath };
}

function makeService(
  db: DatabaseService,
  scanner: ProcessScanner,
  environment: AgentEnvironment,
  options: Partial<AgentDetectionOptions> = {},
): AgentDetectionService {
  const service = new AgentDetectionService(db, {
    scanner,
    environment,
    polling: false,
    ...options,
  });
  services.push(service);
  return service;
}

function processSnapshot(
  name: string,
  executablePath: string | null,
  options: {
    pid?: number;
    commandLine?: string | null;
    startedAt?: string;
    parentPid?: number;
  } = {},
): ProcessSnapshot {
  return {
    processId: options.pid ?? 1000,
    parentProcessId: options.parentPid ?? 1,
    name,
    executablePath,
    commandLine: options.commandLine ?? null,
    startedAt: options.startedAt ?? '2026-05-01T09:00:00.000Z',
  };
}

afterEach(async () => {
  while (services.length > 0) {
    const service = services.pop();
    if (service) await service.dispose();
  }
  while (databases.length > 0) {
    databases.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('agent identification', () => {
  const capabilities = new AgentCapabilityService();
  const adapters = createDefaultAdapters(capabilities);
  const identification = new AgentIdentificationService(adapters);

  it('identifies supported agents and assigns each process to at most one adapter', () => {
    const processes = [
      processSnapshot(
        'qodercli.exe',
        'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe',
        { pid: 1 },
      ),
      processSnapshot(
        'qodercli.exe',
        'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe',
        { pid: 2 },
      ),
      processSnapshot(
        'OpenCode.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\@opencode-aidesktop\\OpenCode.exe',
        { pid: 3 },
      ),
      processSnapshot('claude.exe', 'C:\\Users\\dev\\.local\\bin\\claude.exe', { pid: 4 }),
      processSnapshot(
        'node.exe',
        'C:\\Program Files\\nodejs\\node.exe',
        {
          pid: 5,
          commandLine:
            '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js"',
        },
      ),
      processSnapshot(
        'Code.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
        { pid: 6, commandLine: '"Code.exe" --status' },
      ),
      processSnapshot(
        'Cursor.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
        { pid: 7 },
      ),
      processSnapshot(
        'copilot-language-server.exe',
        'C:\\Users\\dev\\AppData\\Local\\github-copilot\\copilot-language-server.exe',
        { pid: 8 },
      ),
      processSnapshot(
        'node.exe',
        'C:\\Program Files\\nodejs\\node.exe',
        { pid: 9, commandLine: '"node.exe" C:\\repos\\app\\server.js' },
      ),
      processSnapshot('claude.exe', 'C:\\Users\\dev\\AppData\\Local\\AnthropicClaude\\claude.exe', {
        pid: 10,
      }),
      processSnapshot(
        'Code.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
        { pid: 11, commandLine: '"Code.exe" --type=renderer' },
      ),
      processSnapshot(
        'Cursor.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
        { pid: 12, commandLine: '"Cursor.exe" --type=gpu-process' },
      ),
    ];

    const result = identification.identify(processes);
    const counts = Object.fromEntries(
      [...result.byAgent.entries()].map(([key, matches]) => [key, matches.length]),
    );
    assert.deepEqual(counts, {
      qoder: 2,
      opencode: 1,
      'claude-code': 2,
      cursor: 1,
      'github-copilot': 1,
      vscode: 1,
    });
    assert.equal(result.identifiedProcessCount, 8);
    assert.equal(result.unidentifiedProcessCount, 4);
    assert.equal(result.byAgent.get('vscode')?.[0].process.processId, 6);
    assert.equal(result.byAgent.get('cursor')?.[0].process.processId, 7);
  });

  it('never identifies generic node, the Claude desktop app or Electron helpers', () => {
    const genericNode = processSnapshot('node.exe', 'C:\\Program Files\\nodejs\\node.exe', {
      pid: 20,
      commandLine: '"node.exe" C:\\repos\\tools\\build.js',
    });
    const claudeDesktop = processSnapshot(
      'claude.exe',
      'C:\\Users\\dev\\AppData\\Local\\AnthropicClaude\\claude.exe',
      { pid: 21 },
    );
    const codeHelper = processSnapshot(
      'Code.exe',
      'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
      { pid: 22, commandLine: '"Code.exe" --type=utility --utility-sub-type=node.mojom.NodeService' },
    );
    const result = identification.identify([genericNode, claudeDesktop, codeHelper]);
    assert.equal(result.identifiedProcessCount, 0);
    assert.equal(result.unidentifiedProcessCount, 3);
    assert.equal(result.byAgent.size, 0);
  });

  it('extracts only explicit working-directory flags', () => {
    assert.equal(
      workingDirectoryFromCommandLine('qodercli.exe --cwd "C:\\repos\\app"'),
      'C:\\repos\\app',
    );
    assert.equal(
      workingDirectoryFromCommandLine('copilot.exe --working-directory=C:\\repos\\api'),
      'C:\\repos\\api',
    );
    assert.equal(workingDirectoryFromCommandLine('node.exe relative\\dir'), null);
    assert.equal(workingDirectoryFromCommandLine('node.exe --cwd relative'), null);
    assert.equal(workingDirectoryFromCommandLine(null), null);
  });
});

describe('agent capabilities and adapter registration', () => {
  it('never reports unimplemented integrations as supported', () => {
    const capabilities = new AgentCapabilityService();
    const adapters = createDefaultAdapters(capabilities);
    assert.equal(adapters.length, 6);
    assert.equal(new Set(adapters.map((adapter) => adapter.agentKey)).size, 6);
    assert.equal(new Set(adapters.map((adapter) => adapter.name)).size, 6);

    const conversationCapable = new Set(['claude-code', 'opencode', 'qoder']);
    for (const adapter of adapters) {
      const byKey = Object.fromEntries(
        adapter.getCapabilities().map((capability) => [capability.key, capability.status]),
      );
      assert.ok(byKey.process_detection === 'supported' || byKey.process_detection === 'partial');
      if (conversationCapable.has(adapter.agentKey)) {
        assert.equal(byKey.session_detection, 'supported', adapter.agentKey);
        assert.equal(byKey.prompt_capture, 'supported', adapter.agentKey);
        assert.equal(byKey.response_capture, 'supported', adapter.agentKey);
        assert.equal(byKey.tool_execution_events, 'partial', adapter.agentKey);
      } else {
        assert.equal(byKey.session_detection, 'not_supported', adapter.agentKey);
        assert.equal(byKey.prompt_capture, 'not_supported', adapter.agentKey);
        assert.equal(byKey.response_capture, 'not_supported', adapter.agentKey);
        assert.equal(byKey.tool_execution_events, 'not_supported', adapter.agentKey);
      }
      assert.equal(byKey.file_change_attribution, 'not_configured');
    }
  });

  it('registers every adapter once and reports conservative integration status', async () => {
    const db = memoryDatabase();
    const scanner = new FakeScanner([]);
    const service = makeService(db, scanner, fakeEnvironment(makeTempDir()));
    await service.initialize();

    const agents = service.listDetectedAgents();
    assert.deepEqual(
      agents.map((agent) => agent.agentKey).sort(),
      ['claude-code', 'cursor', 'github-copilot', 'opencode', 'qoder', 'vscode'],
    );
    assert.equal(db.agents.list().length, 6);
    for (const agent of agents) {
      assert.equal(agent.integrationStatus, 'not_integrated');
      assert.equal(agent.activeInstanceCount, 0);
      assert.equal(agent.state, 'not_detected');
    }

    await service.initialize();
    assert.equal(db.agents.list().length, 6);
  });
});

describe('global agent detection service', () => {
  it('tracks multiple instances, exits, restarts and persisted history safely', async () => {
    const { db, filePath } = fileDatabase();
    const environment = fakeEnvironment(makeTempDir());
    const scanner = new FakeScanner([
      processSnapshot('qodercli.exe', 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe', {
        pid: 101,
        startedAt: '2026-05-01T09:00:00.000Z',
        commandLine: 'qodercli.exe --cwd "C:\\repos\\alpha"',
      }),
      processSnapshot('qodercli.exe', 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe', {
        pid: 102,
        startedAt: '2026-05-01T09:01:00.000Z',
      }),
      processSnapshot('node.exe', 'C:\\Program Files\\nodejs\\node.exe', {
        pid: 900,
        commandLine: '"node.exe" C:\\repos\\alpha\\tools\\script.js',
      }),
    ]);
    const service = makeService(db, scanner, environment);

    await service.initialize();
    let status = service.getStatus();
    assert.equal(status.state, 'active');
    assert.equal(status.scanCount, 1);
    assert.equal(status.detectedAgents, 1);
    assert.equal(status.runningInstances, 2);
    assert.equal(db.agentInstances.countRunning(), 2);

    let details = service.getAgentDetails('qoder');
    assert.equal(details.agent.state, 'running');
    assert.equal(details.agent.activeInstanceCount, 2);
    assert.equal(details.instances.length, 2);
    const firstInstance = details.instances.find((instance) => instance.processId === 101);
    assert.equal(firstInstance?.workingDirectory, 'C:\\repos\\alpha');
    assert.match(firstInstance?.detectionMethod ?? '', /executable-name:qodercli\.exe/);

    // One instance exits; the surviving process is not duplicated.
    scanner.setProcesses(
      [
        processSnapshot('qodercli.exe', 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe', {
          pid: 101,
          startedAt: '2026-05-01T09:00:00.000Z',
        }),
      ],
      '2026-05-01T10:01:00.000Z',
    );
    await service.refresh();
    details = service.getAgentDetails('qoder');
    assert.equal(details.agent.activeInstanceCount, 1);
    assert.equal(
      details.instances.filter((instance) => instance.status === 'running').length,
      1,
    );
    assert.equal(
      details.instances.filter((instance) => instance.status === 'stopped').length,
      1,
    );
    assert.equal(details.instances.length, 2);

    // A restart with the same PID but a new process start time is a new instance.
    scanner.setProcesses(
      [
        processSnapshot('qodercli.exe', 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe', {
          pid: 101,
          startedAt: '2026-05-01T10:02:00.000Z',
        }),
      ],
      '2026-05-01T10:03:00.000Z',
    );
    await service.refresh();
    details = service.getAgentDetails('qoder');
    assert.equal(details.agent.activeInstanceCount, 1);
    assert.equal(details.instances.length, 3);
    assert.equal(
      details.instances.filter((instance) => instance.status === 'running').length,
      1,
    );
    assert.equal(
      details.instances.filter((instance) => instance.status === 'stopped').length,
      2,
    );
    assert.equal(db.agentInstances.listRunning().length, 1);
    assert.equal(db.agents.list().length, 6);

    await service.dispose();
    services.splice(services.indexOf(service), 1);
    db.close();
    databases.splice(databases.indexOf(db), 1);

    // A fresh app start cannot trust stale "running" rows from a previous process.
    const reopened = new DatabaseService(filePath);
    databases.push(reopened);
    const reopenedScanner = new FakeScanner([]);
    const reopenedService = makeService(reopened, reopenedScanner, environment);
    await reopenedService.initialize();

    const reopenedQoder = reopenedService.getAgentDetails('qoder');
    assert.equal(reopenedQoder.agent.state, 'not_detected');
    assert.equal(reopenedQoder.agent.activeInstanceCount, 0);
    assert.equal(reopenedQoder.instances.length, 3);
    assert.equal(
      reopenedQoder.instances.every((instance) => instance.status === 'stopped'),
      true,
    );
    assert.ok(reopenedQoder.agent.lastDetectedAt);
    assert.ok(reopenedQoder.agent.firstDetectedAt);
    assert.equal(reopened.agents.list().length, 6);
  });

  it('does not record unknown processes or treat process detection as a session', async () => {
    const db = memoryDatabase();
    const scanner = new FakeScanner([
      processSnapshot('node.exe', 'C:\\Program Files\\nodejs\\node.exe', {
        pid: 201,
        commandLine: '"node.exe" C:\\repos\\app\\server.js',
      }),
      processSnapshot('claude.exe', 'C:\\Users\\dev\\AppData\\Local\\AnthropicClaude\\claude.exe', {
        pid: 202,
      }),
      processSnapshot(
        'Code.exe',
        'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
        {
          pid: 203,
          commandLine: '"Code.exe" --type=renderer',
        },
      ),
    ]);
    const service = makeService(db, scanner, fakeEnvironment(makeTempDir()));
    await service.initialize();

    const status = service.getStatus();
    assert.equal(status.runningInstances, 0);
    assert.equal(status.detectedAgents, 0);
    assert.equal(db.agentInstances.countRunning(), 0);
    for (const agent of service.listDetectedAgents()) {
      assert.equal(agent.detectionStatus, 'not_detected');
      assert.equal(agent.firstDetectedAt, null);
      assert.equal(agent.lastDetectedAt, null);
      assert.equal(agent.activeInstanceCount, 0);
    }
    // Process detection never invents sessions; capture only starts from documented events.
    assert.equal(db.sessions.list({ limit: 10, offset: 0 }).length, 0);
  });

  it('respects the persisted enabled setting and scans on demand after enabling', async () => {
    const db = memoryDatabase();
    db.settings.set(AGENT_SETTING_KEYS.enabled, 'false');
    const scanner = new FakeScanner([
      processSnapshot('qodercli.exe', 'C:\\Users\\dev\\.qoder\\bin\\qodercli\\qodercli.exe', {
        pid: 301,
      }),
    ]);
    const service = makeService(db, scanner, fakeEnvironment(makeTempDir()));
    await service.initialize();

    assert.equal(service.getStatus().state, 'disabled');
    assert.equal(scanner.calls, 0);
    assert.equal(await service.refresh(), null);

    const enabled = await service.setEnabled(true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.state, 'active');
    assert.equal(scanner.calls, 1);
    assert.equal(db.settings.get(AGENT_SETTING_KEYS.enabled), 'true');
    assert.equal(service.listDetectedAgents().find((agent) => agent.agentKey === 'qoder')?.state, 'running');

    const disabled = await service.setEnabled(false);
    assert.equal(disabled.state, 'disabled');
    assert.equal(db.settings.get(AGENT_SETTING_KEYS.enabled), 'false');
  });

  it('surfaces scanner errors without inventing agent activity', async () => {
    const db = memoryDatabase();
    const scanner = new FakeScanner([]);
    scanner.setErrors(['Process scan failed: access denied']);
    const service = makeService(db, scanner, fakeEnvironment(makeTempDir()));
    await service.initialize();

    const status = service.getStatus();
    assert.equal(status.state, 'error');
    assert.equal(status.errors.length, 1);
    assert.match(status.errors[0], /access denied/);
    assert.equal(status.runningInstances, 0);
    assert.equal(db.agentInstances.countRunning(), 0);
  });

  it('parses polling settings conservatively', () => {
    assert.equal(parseAgentPollInterval('4500'), 4500);
    assert.equal(parseAgentPollInterval('not-a-number'), DEFAULT_AGENT_POLL_INTERVAL_MS);
    assert.equal(parseAgentPollInterval('10'), 2000);
    assert.equal(parseAgentPollInterval('999999'), 60000);
    assert.equal(parseAgentPollInterval(null), DEFAULT_AGENT_POLL_INTERVAL_MS);
    assert.equal(isAgentDetectionSettingKey('agent_detection_enabled'), true);
    assert.equal(isAgentDetectionSettingKey('agent_detection_interval_ms'), true);
    assert.equal(isAgentDetectionSettingKey('monitoring_enabled'), false);
  });

  it('builds a local environment without reading unrelated data', () => {
    const environment = createAgentEnvironment();
    assert.equal(environment.platform, process.platform);
    assert.ok(environment.homeDir.length > 0);
    assert.ok(environment.localAppData.length > 0);
  });
});
