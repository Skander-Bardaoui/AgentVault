import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { BrowserWindow } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type {
  AgentDetectionStatusDto,
  BackgroundManagerStatusDto,
  ConversationCaptureStatusDto,
  DetectedAgentDto,
  MonitoringStatusDto,
} from '../electron/channels';
import type { CodeAnalysisStatus } from '../electron/codeintel/code-analysis-service';
import type { CorrelationEngineStatus } from '../electron/correlation/prompt-file-correlation-engine';
import { DatabaseService } from '../electron/db/database';
import { BACKGROUND_SETTING_KEYS } from '../electron/background/settings';
import {
  BackgroundMonitoringManager,
  type AgentDetectionServiceLike,
  type ConversationCaptureServiceLike,
  type MonitoringServiceLike,
} from '../electron/background/background-monitoring-manager';
import { BackgroundNotificationService } from '../electron/background/background-notification-service';
import {
  MonitoringHealthService,
  type BackgroundManagerLike,
} from '../electron/background/monitoring-health-service';
import {
  WindowsStartupService,
  type LoginItemAdapter,
  type LoginItemSettingsInput,
} from '../electron/background/windows-startup-service';
import { ApplicationLifecycleService } from '../electron/background/application-lifecycle-service';

const databases: DatabaseService[] = [];
const tempDirs: string[] = [];

function createDb(): DatabaseService {
  const db = new DatabaseService(':memory:');
  databases.push(db);
  return db;
}

afterEach(() => {
  while (databases.length > 0) {
    databases.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
});

function monitoringStatus(enabled: boolean, running: boolean): MonitoringStatusDto {
  return {
    status: enabled ? (running ? 'active' : 'paused') : 'disabled',
    enabled,
    roots: [],
    watchedDirectories: running ? 1 : 0,
    processedEvents: 0,
    directoriesCreated: 0,
    directoriesDeleted: 0,
    lastEventAt: null,
    errors: [],
  };
}

function detectionStatus(enabled: boolean): AgentDetectionStatusDto {
  return {
    state: enabled ? 'active' : 'disabled',
    enabled,
    scanning: false,
    lastScanAt: null,
    pollIntervalMs: 5000,
    scanCount: 0,
    supportedAgents: 1,
    detectedAgents: 0,
    runningInstances: 0,
    errors: [],
  };
}

function conversationStatus(enabled: boolean): ConversationCaptureStatusDto {
  return {
    enabled,
    polling: enabled,
    intervalMs: 3000,
    includeHistory: true,
    lastPollAt: null,
    lastPollDurationMs: null,
    capturedSessions: 0,
    capturedPrompts: 0,
    capturedResponses: 0,
    toolEvents: 0,
    agents: [],
    errors: [],
  };
}

class FakeMonitoring implements MonitoringServiceLike {
  enabled: boolean;
  running: boolean;
  startCalls = 0;
  stopCalls = 0;

  constructor(enabled = true, running = true) {
    this.enabled = enabled;
    this.running = running;
  }

  async start(): Promise<MonitoringStatusDto> {
    this.startCalls += 1;
    this.enabled = true;
    this.running = true;
    return this.getStatus();
  }

  async stop(): Promise<MonitoringStatusDto> {
    this.stopCalls += 1;
    this.enabled = false;
    this.running = false;
    return this.getStatus();
  }

  getStatus(): MonitoringStatusDto {
    return monitoringStatus(this.enabled, this.running);
  }
}

class FakeDetection implements AgentDetectionServiceLike {
  enabled: boolean;
  setCalls: Array<boolean> = [];

  constructor(enabled = true) {
    this.enabled = enabled;
  }

  async setEnabled(enabled: boolean): Promise<AgentDetectionStatusDto> {
    this.setCalls.push(enabled);
    this.enabled = enabled;
    return this.getStatus();
  }

  getStatus(): AgentDetectionStatusDto {
    return detectionStatus(this.enabled);
  }

  listDetectedAgents(): DetectedAgentDto[] {
    return [];
  }
}

class FakeConversation implements ConversationCaptureServiceLike {
  enabled: boolean;
  setCalls: Array<boolean> = [];

  constructor(enabled = true) {
    this.enabled = enabled;
  }

  setEnabled(enabled: boolean): ConversationCaptureStatusDto {
    this.setCalls.push(enabled);
    this.enabled = enabled;
    return this.getStatus();
  }

  getStatus(): ConversationCaptureStatusDto {
    return conversationStatus(this.enabled);
  }
}

function fakeLoginAdapter(overrides: Partial<LoginItemAdapter> = {}): LoginItemAdapter & {
  setCalls: LoginItemSettingsInput[];
  actual: boolean;
} {
  const adapter = {
    actual: false,
    setCalls: [] as LoginItemSettingsInput[],
    isSupported: () => true,
    context: () => ({
      executablePath: 'C:\\Apps\\AgentVault.exe',
      appPath: 'C:\\Apps\\AgentVault',
      isPackaged: true,
    }),
    set(input: LoginItemSettingsInput) {
      adapter.setCalls.push(input);
      adapter.actual = input.openAtLogin;
    },
    isEnabled: () => adapter.actual,
    ...overrides,
  };
  return adapter;
}

describe('WindowsStartupService', () => {
  it('never enables startup without an explicit preference', () => {
    const db = createDb();
    const adapter = fakeLoginAdapter();
    const service = new WindowsStartupService(db, adapter);

    const status = service.initialize();

    assert.equal(status.preferred, false);
    assert.equal(status.enabled, false);
    assert.equal(adapter.setCalls.length, 0);
  });

  it('applies and verifies an explicit startup preference with hidden launch args', () => {
    const db = createDb();
    const adapter = fakeLoginAdapter();
    const service = new WindowsStartupService(db, adapter);

    const status = service.setEnabled(true);

    assert.equal(status.supported, true);
    assert.equal(status.enabled, true);
    assert.equal(status.preferred, true);
    assert.equal(db.settings.get(BACKGROUND_SETTING_KEYS.startupWithWindows), 'true');
    assert.equal(adapter.setCalls.length, 1);
    assert.deepEqual(adapter.setCalls[0]?.args, ['--hidden']);
    assert.equal(adapter.setCalls[0]?.path, 'C:\\Apps\\AgentVault.exe');
  });

  it('rolls the preference back when the platform rejects the change', () => {
    const db = createDb();
    const adapter = fakeLoginAdapter({
      set: () => {
        throw new Error('Access denied');
      },
    });
    const service = new WindowsStartupService(db, adapter);

    assert.throws(() => service.setEnabled(true), /Access denied/);
    assert.equal(db.settings.get(BACKGROUND_SETTING_KEYS.startupWithWindows), 'false');
  });

  it('reports unsupported platforms instead of enabling startup', () => {
    const db = createDb();
    const adapter = fakeLoginAdapter({ isSupported: () => false });
    const service = new WindowsStartupService(db, adapter);

    assert.throws(() => service.setEnabled(true), /only available in the Windows/);
    assert.equal(service.getStatus().supported, false);
  });
});

describe('BackgroundNotificationService', () => {
  it('is opt-in and respects per-type preferences', () => {
    const db = createDb();
    const shown: string[] = [];
    const service = new BackgroundNotificationService(
      db,
      {
        isSupported: () => true,
        show: ({ title }) => shown.push(title),
      },
      () => 1_000,
    );

    assert.equal(
      service.notify({
        type: 'agent_detected',
        title: 'Agent detected',
        body: 'Test',
        dedupeKey: 'agent:1',
      }),
      false,
    );

    db.settings.setMany([
      { key: BACKGROUND_SETTING_KEYS.notificationsEnabled, value: 'true' },
      { key: BACKGROUND_SETTING_KEYS.notificationsAgentDetected, value: 'true' },
    ]);
    assert.equal(
      service.notify({
        type: 'agent_detected',
        title: 'Agent detected',
        body: 'Test',
        dedupeKey: 'agent:1',
      }),
      true,
    );
    assert.deepEqual(shown, ['Agent detected']);

    db.settings.set(BACKGROUND_SETTING_KEYS.notificationsAgentDetected, 'false');
    assert.equal(
      service.notify({
        type: 'agent_detected',
        title: 'Agent detected',
        body: 'Test',
        dedupeKey: 'agent:2',
      }),
      false,
    );
  });

  it('suppresses duplicate notifications during the cooldown', () => {
    const db = createDb();
    let now = 1_000;
    let shown = 0;
    const service = new BackgroundNotificationService(
      db,
      {
        isSupported: () => true,
        show: () => {
          shown += 1;
        },
      },
      () => now,
    );
    db.settings.setMany([
      { key: BACKGROUND_SETTING_KEYS.notificationsEnabled, value: 'true' },
      { key: BACKGROUND_SETTING_KEYS.notificationsNewSession, value: 'true' },
    ]);

    const input = {
      type: 'new_session' as const,
      title: 'Session',
      body: 'Test',
      dedupeKey: 'session:1',
      cooldownMs: 5_000,
    };
    assert.equal(service.notify(input), true);
    now += 1_000;
    assert.equal(service.notify(input), false);
    now += 6_000;
    assert.equal(service.notify(input), true);
    assert.equal(shown, 2);
  });
});

describe('BackgroundMonitoringManager', () => {
  it('pauses and resumes all existing services without creating new ones', async () => {
    const db = createDb();
    const monitoring = new FakeMonitoring();
    const detection = new FakeDetection();
    const conversation = new FakeConversation();
    const manager = new BackgroundMonitoringManager(
      db,
      monitoring,
      detection,
      conversation,
    );

    const paused = await manager.pause('manual');
    assert.equal(paused.paused, true);
    assert.equal(monitoring.stopCalls, 1);
    assert.equal(detection.enabled, false);
    assert.equal(conversation.enabled, false);
    assert.equal(db.settings.get(BACKGROUND_SETTING_KEYS.paused), 'true');

    const resumed = await manager.resume();
    assert.equal(resumed.paused, false);
    assert.equal(monitoring.startCalls, 1);
    assert.equal(detection.enabled, true);
    assert.equal(conversation.enabled, true);
    assert.equal(db.settings.get(BACKGROUND_SETTING_KEYS.paused), 'false');
  });

  it('restores the exact services that were enabled before pausing', async () => {
    const db = createDb();
    const monitoring = new FakeMonitoring();
    const detection = new FakeDetection(false);
    const conversation = new FakeConversation(true);
    const manager = new BackgroundMonitoringManager(
      db,
      monitoring,
      detection,
      conversation,
    );

    await manager.pause('manual');
    await manager.resume();

    assert.equal(monitoring.enabled, true);
    assert.equal(detection.enabled, false);
    assert.equal(conversation.enabled, true);
  });

  it('honours the automatic start preference at launch', async () => {
    const db = createDb();
    db.settings.set(BACKGROUND_SETTING_KEYS.autoStart, 'false');
    const monitoring = new FakeMonitoring();
    const detection = new FakeDetection();
    const conversation = new FakeConversation();
    const manager = new BackgroundMonitoringManager(
      db,
      monitoring,
      detection,
      conversation,
    );

    const status = await manager.initialize();

    assert.equal(status.paused, true);
    assert.equal(status.autoStart, false);
    assert.equal(monitoring.stopCalls, 1);
    assert.equal(detection.enabled, false);
    assert.equal(conversation.enabled, false);
  });
});

describe('MonitoringHealthService', () => {
  it('restarts monitoring that stopped without a user pause', async () => {
    const db = createDb();
    let recoveries = 0;
    const manager: BackgroundManagerLike = {
      getStatus(): BackgroundManagerStatusDto {
        return {
          paused: false,
          autoStart: true,
          minimizeToTray: true,
          continueWhenClosed: true,
          notificationsEnabled: false,
          pauseReason: null,
          monitoring: monitoringStatus(true, false),
          agentDetection: detectionStatus(true),
          conversation: conversationStatus(true),
        };
      },
      getRunningAgents: () => [],
      async recoverMonitoring() {
        recoveries += 1;
        return true;
      },
    };
    const notifications = new BackgroundNotificationService(db, {
      isSupported: () => true,
      show: () => undefined,
    });
    const correlation: { getStatus(): CorrelationEngineStatus } = {
      getStatus: () => ({
        queued: 0,
        processed: 0,
        recoveredContexts: 0,
        gitAvailable: false,
      }),
    };
    const codeAnalysis: { getStatus(): CodeAnalysisStatus } = {
      getStatus: () => ({
        queued: 0,
        processed: 0,
        failed: 0,
        workerAvailable: true,
      }),
    };
    const health = new MonitoringHealthService(
      db,
      manager,
      correlation,
      codeAnalysis,
      notifications,
    );

    const snapshot = await health.refresh();

    assert.equal(recoveries, 1);
    assert.equal(snapshot.databaseOk, true);
    assert.equal(snapshot.components.length, 6);
    health.dispose();
  });
});

class FakeWindow extends EventEmitter {
  hidden = 0;
  bounds = { x: 40, y: 60, width: 1280, height: 800 };

  isDestroyed(): boolean {
    return false;
  }

  isMaximized(): boolean {
    return false;
  }

  getBounds() {
    return this.bounds;
  }

  getNormalBounds() {
    return this.bounds;
  }

  hide(): void {
    this.hidden += 1;
  }
}

function makeStateFile(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agentvault-background-test-'));
  tempDirs.push(directory);
  return path.join(directory, 'window-state.json');
}

function lifecycle(
  stateFilePath: string,
  continueWhenClosed: boolean,
  minimizeToTray: boolean,
): { service: ApplicationLifecycleService; quits: () => number } {
  let quitCount = 0;
  const service = new ApplicationLifecycleService({
    stateFilePath,
    isContinueWhenClosedEnabled: () => continueWhenClosed,
    isMinimizeToTrayEnabled: () => minimizeToTray,
    onRequestQuit: () => {
      quitCount += 1;
    },
  });
  return { service, quits: () => quitCount };
}

describe('ApplicationLifecycleService', () => {
  it('hides the window on close when background monitoring continues', () => {
    const stateFile = makeStateFile();
    const { service } = lifecycle(stateFile, true, true);
    const window = new FakeWindow();
    service.attachWindow(window as unknown as BrowserWindow);

    let prevented = false;
    window.emit('close', {
      preventDefault: () => {
        prevented = true;
      },
    });

    assert.equal(prevented, true);
    assert.equal(window.hidden, 1);
    assert.equal(service.shouldQuitOnAllWindowsClosed(), false);
    service.dispose();
  });

  it('allows exit on close when continue-monitoring is disabled', () => {
    const stateFile = makeStateFile();
    const { service } = lifecycle(stateFile, false, true);
    const window = new FakeWindow();
    service.attachWindow(window as unknown as BrowserWindow);

    let prevented = false;
    window.emit('close', {
      preventDefault: () => {
        prevented = true;
      },
    });

    assert.equal(prevented, false);
    assert.equal(service.shouldQuitOnAllWindowsClosed(), true);
    service.dispose();
  });

  it('hides on minimize when the tray preference is enabled', () => {
    const stateFile = makeStateFile();
    const { service } = lifecycle(stateFile, true, true);
    const window = new FakeWindow();
    service.attachWindow(window as unknown as BrowserWindow);

    window.emit('minimize');
    assert.equal(window.hidden, 1);
    service.dispose();
  });

  it('does not hide when the app is explicitly quitting', () => {
    const stateFile = makeStateFile();
    const { service, quits } = lifecycle(stateFile, true, true);
    const window = new FakeWindow();
    service.attachWindow(window as unknown as BrowserWindow);

    service.requestQuit();
    let prevented = false;
    window.emit('close', {
      preventDefault: () => {
        prevented = true;
      },
    });

    assert.equal(quits(), 1);
    assert.equal(service.isQuitting, true);
    assert.equal(prevented, false);
    service.dispose();
  });

  it('restores saved window dimensions on the next launch', () => {
    const stateFile = makeStateFile();
    const first = lifecycle(stateFile, false, true);
    const window = new FakeWindow();
    first.service.attachWindow(window as unknown as BrowserWindow);
    window.emit('close', { preventDefault: () => undefined });
    first.service.dispose();

    const second = lifecycle(stateFile, true, true);
    const options = second.service.getWindowOptions();

    assert.equal(options.width, 1280);
    assert.equal(options.height, 800);
    assert.equal(options.x, 40);
    assert.equal(options.y, 60);
    second.service.dispose();
  });
});
