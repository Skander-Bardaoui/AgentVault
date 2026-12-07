import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import type { UpdateStateDto } from '../electron/channels';
import {
  UpdateService,
  type UpdaterLike,
  type UpdateServiceOptions,
} from '../electron/updater/update-service';

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  logger: unknown = null;
  checks = 0;
  installs: Array<[boolean | undefined, boolean | undefined]> = [];
  failCheck: Error | null = null;

  async checkForUpdates(): Promise<unknown> {
    this.checks += 1;
    if (this.failCheck) {
      throw this.failCheck;
    }
    return null;
  }

  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void {
    this.installs.push([isSilent, isForceRunAfter]);
  }
}

function service(
  options: Partial<UpdateServiceOptions> & { now?: () => number } = {},
): { updater: FakeUpdater; service: UpdateService; states: UpdateStateDto[] } {
  const updater = new FakeUpdater();
  const states: UpdateStateDto[] = [];
  const instance = new UpdateService({
    updater,
    currentVersion: '1.6.14',
    enabled: true,
    initialCheckDelayMs: 60 * 60 * 1000,
    checkIntervalMs: 60 * 60 * 1000,
    onStateChanged: (state) => states.push(state),
    ...options,
  });
  return { updater, service: instance, states };
}

const releaseInfo = {
  version: '1.6.15',
  releaseName: 'AgentVault 1.6.15',
  releaseNotes: [{ version: '1.6.15', note: 'Fixes and polish.' }],
  releaseDate: '2026-12-08T00:00:00.000Z',
};

describe('UpdateService', () => {
  it('reports disabled builds without contacting the updater', async () => {
    const { updater, service: updates } = service({
      enabled: false,
      disabledReason: 'Portable builds cannot update themselves.',
    });
    updates.initialize();
    const state = await updates.checkNow();

    assert.equal(state.status, 'disabled');
    assert.equal(state.canCheck, false);
    assert.equal(state.disabledReason, 'Portable builds cannot update themselves.');
    assert.equal(updater.checks, 0);
    updates.dispose();
  });

  it('walks checking → available → downloading → downloaded and installs', async () => {
    const downloaded: UpdateStateDto[] = [];
    const { updater, service: updates } = service({
      onUpdateDownloaded: (state) => downloaded.push(state),
    });
    updates.initialize();

    const checking = updates.checkNow();
    assert.equal(updates.getState().status, 'checking');
    updater.emit('checking-for-update');
    await checking;
    assert.equal(updater.checks, 1);
    assert.equal(updater.autoDownload, true);
    assert.equal(updater.autoInstallOnAppQuit, true);

    updater.emit('update-available', releaseInfo);
    let state = updates.getState();
    assert.equal(state.status, 'available');
    assert.equal(state.latestVersion, '1.6.15');
    assert.equal(state.releaseNotes, 'Fixes and polish.');
    assert.equal(state.canCheck, true);
    assert.equal(state.canInstall, false);

    updater.emit('download-progress', { percent: 41.6 });
    state = updates.getState();
    assert.equal(state.status, 'downloading');
    assert.equal(state.progressPercent, 42);

    updater.emit('update-downloaded', releaseInfo);
    state = updates.getState();
    assert.equal(state.status, 'downloaded');
    assert.equal(state.progressPercent, 100);
    assert.equal(state.canInstall, true);
    assert.equal(downloaded.length, 1);
    assert.equal(downloaded[0].latestVersion, '1.6.15');

    updates.installNow();
    updates.installNow();
    assert.deepEqual(updater.installs, [[true, true]]);
    updates.dispose();
  });

  it('reports an up-to-date build', async () => {
    const { updater, service: updates } = service({ now: () => 1_000 });
    updates.initialize();
    const checking = updates.checkNow();
    updater.emit('update-not-available', releaseInfo);
    await checking;

    const state = updates.getState();
    assert.equal(state.status, 'not-available');
    assert.equal(state.latestVersion, null);
    assert.equal(state.checkedAt, new Date(1_000).toISOString());
    assert.equal(state.canInstall, false);
    assert.equal(state.canCheck, true);
    updates.dispose();
  });

  it('surfaces updater errors and allows retrying', async () => {
    const { updater, service: updates } = service();
    updates.initialize();
    updater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));

    let state = updates.getState();
    assert.equal(state.status, 'error');
    assert.equal(state.error, 'net::ERR_INTERNET_DISCONNECTED');
    assert.equal(state.canCheck, true);

    updater.emit('checking-for-update');
    state = updates.getState();
    assert.equal(state.status, 'checking');
    assert.equal(state.error, null);
    updates.dispose();
  });

  it('turns a rejected check into an error state', async () => {
    const { updater, service: updates } = service();
    updates.initialize();
    updater.failCheck = new Error('Provider unavailable');
    await updates.checkNow();

    const state = updates.getState();
    assert.equal(state.status, 'error');
    assert.equal(state.error, 'Provider unavailable');
    updates.dispose();
  });

  it('skips scheduled checks while automatic checking is turned off', async () => {
    let auto = false;
    const first = new FakeUpdater();
    const updates = new UpdateService({
      updater: first,
      currentVersion: '1.6.14',
      enabled: true,
      isAutoCheckEnabled: () => auto,
      initialCheckDelayMs: 5,
      checkIntervalMs: 60 * 60 * 1000,
    });
    updates.initialize();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(first.checks, 0);

    auto = true;
    const second = new FakeUpdater();
    const enabled = new UpdateService({
      updater: second,
      currentVersion: '1.6.14',
      enabled: true,
      isAutoCheckEnabled: () => auto,
      initialCheckDelayMs: 5,
      checkIntervalMs: 60 * 60 * 1000,
    });
    enabled.initialize();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(second.checks, 1);
    updates.dispose();
    enabled.dispose();
  });
});
