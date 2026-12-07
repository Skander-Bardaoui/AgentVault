import type { UpdateStateDto } from '../channels';

export interface UpdateReleaseInfo {
  version: string;
  releaseName?: string | null;
  releaseNotes?: string | Array<{ version: string; note: string | null }> | null;
  releaseDate?: string | null;
}

export interface UpdateProgressInfo {
  percent: number;
}

/**
 * Subset of electron-updater's autoUpdater used here. The service never
 * imports electron-updater directly so its state machine can run in tests.
 */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  logger: unknown;
  on(event: string, listener: (...args: never[]) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateServiceOptions {
  updater: UpdaterLike;
  currentVersion: string;
  enabled: boolean;
  disabledReason?: string | null;
  isAutoCheckEnabled?: () => boolean;
  initialCheckDelayMs?: number;
  checkIntervalMs?: number;
  now?: () => number;
  onLog?: (message: string) => void;
  onStateChanged?: (state: UpdateStateDto) => void;
  onUpdateDownloaded?: (state: UpdateStateDto) => void;
}

const DEFAULT_INITIAL_DELAY_MS = 20_000;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

export class UpdateService {
  private state: UpdateStateDto;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private installed = false;

  constructor(private readonly options: UpdateServiceOptions) {
    this.state = {
      status: options.enabled ? 'idle' : 'disabled',
      currentVersion: options.currentVersion,
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      progressPercent: null,
      checkedAt: null,
      error: null,
      canCheck: options.enabled,
      canInstall: false,
      disabledReason: options.enabled ? null : (options.disabledReason ?? null),
    };
  }

  getState(): UpdateStateDto {
    return { ...this.state };
  }

  initialize(): void {
    if (!this.options.enabled) {
      this.log('updates disabled');
      return;
    }
    const updater = this.options.updater;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.logger = {
      info: (message?: unknown) => this.log(`info: ${String(message)}`),
      warn: (message?: unknown) => this.log(`warn: ${String(message)}`),
      error: (message?: unknown) => this.log(`error: ${String(message)}`),
      debug: (message?: unknown) => this.log(`debug: ${String(message)}`),
    };
    updater.on('checking-for-update', () => {
      this.setState({ status: 'checking', error: null, checkedAt: this.timestamp() });
    });
    updater.on('update-available', (...args: never[]) => {
      const info = args[0] as unknown as UpdateReleaseInfo;
      this.setState({
        status: 'available',
        latestVersion: info?.version ?? null,
        releaseName: info?.releaseName ?? null,
        releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
        releaseDate: info?.releaseDate ?? null,
        progressPercent: null,
        checkedAt: this.timestamp(),
      });
    });
    updater.on('update-not-available', () => {
      this.setState({
        status: 'not-available',
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        releaseDate: null,
        progressPercent: null,
        checkedAt: this.timestamp(),
      });
    });
    updater.on('download-progress', (...args: never[]) => {
      const progress = args[0] as unknown as UpdateProgressInfo;
      const percent = Number.isFinite(progress?.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : null;
      this.setState({ status: 'downloading', progressPercent: percent });
    });
    updater.on('update-downloaded', (...args: never[]) => {
      const info = args[0] as unknown as UpdateReleaseInfo;
      this.setState({
        status: 'downloaded',
        latestVersion: info?.version ?? this.state.latestVersion,
        releaseName: info?.releaseName ?? this.state.releaseName,
        progressPercent: 100,
        checkedAt: this.timestamp(),
      });
      this.options.onUpdateDownloaded?.(this.getState());
    });
    updater.on('error', (...args: never[]) => {
      const error = args[0] as unknown as Error;
      this.fail(error instanceof Error ? error.message : 'Update check failed.');
    });

    const delay = this.options.initialCheckDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      this.scheduledCheck();
    }, Math.max(0, delay));
    if (typeof this.startTimer === 'object' && this.startTimer) {
      this.startTimer.unref?.();
    }

    const interval = this.options.checkIntervalMs ?? DEFAULT_INTERVAL_MS;
    this.intervalTimer = setInterval(() => this.scheduledCheck(), interval);
    if (typeof this.intervalTimer === 'object' && this.intervalTimer) {
      this.intervalTimer.unref?.();
    }
    this.log('update service initialized');
  }

  async checkNow(): Promise<UpdateStateDto> {
    if (!this.options.enabled) {
      return this.getState();
    }
    if (this.state.status === 'checking' || this.state.status === 'downloading') {
      return this.getState();
    }
    this.setState({ status: 'checking', error: null, canCheck: false });
    try {
      await this.options.updater.checkForUpdates();
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Update check failed.');
    }
    return this.getState();
  }

  installNow(): UpdateStateDto {
    if (this.state.status !== 'downloaded' || this.installed) {
      return this.getState();
    }
    this.installed = true;
    this.log(`installing ${this.state.latestVersion ?? 'update'}`);
    this.options.updater.quitAndInstall(true, true);
    return this.getState();
  }

  dispose(): void {
    if (this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  private scheduledCheck(): void {
    if (!this.options.enabled) return;
    if (this.options.isAutoCheckEnabled && !this.options.isAutoCheckEnabled()) {
      return;
    }
    void this.checkNow();
  }

  private fail(message: string): void {
    if (this.state.status === 'downloaded') {
      return;
    }
    this.setState({ status: 'error', error: message, canCheck: true });
  }

  private setState(patch: Partial<UpdateStateDto>): void {
    const nextStatus = patch.status ?? this.state.status;
    this.state = {
      ...this.state,
      ...patch,
      canCheck:
        this.options.enabled &&
        nextStatus !== 'checking' &&
        nextStatus !== 'downloading',
      canInstall: nextStatus === 'downloaded',
    };
    this.options.onStateChanged?.(this.getState());
  }

  private timestamp(): string {
    return new Date(this.options.now ? this.options.now() : Date.now()).toISOString();
  }

  private log(message: string): void {
    this.options.onLog?.(message);
  }
}

function normalizeReleaseNotes(
  notes: UpdateReleaseInfo['releaseNotes'],
): string | null {
  if (typeof notes === 'string') {
    const trimmed = notes.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(notes)) {
    const text = notes
      .map((entry) => entry?.note ?? '')
      .filter((note) => note.length > 0)
      .join('\n\n')
      .trim();
    return text.length > 0 ? text : null;
  }
  return null;
}
