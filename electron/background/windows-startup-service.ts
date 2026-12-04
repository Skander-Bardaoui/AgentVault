import type { DatabaseService } from '../db/database';
import { ValidationError } from '../db/errors';
import { BACKGROUND_SETTING_KEYS } from './settings';

export interface LoginItemContext {
  executablePath: string;
  appPath: string;
  isPackaged: boolean;
}

export interface LoginItemSettingsInput {
  openAtLogin: boolean;
  path: string;
  args: string[];
}

export interface LoginItemAdapter {
  isSupported(): boolean;
  context(): LoginItemContext;
  set(settings: LoginItemSettingsInput): void;
  isEnabled(input: LoginItemSettingsInput): boolean;
}

export interface WindowsStartupStatus {
  supported: boolean;
  /** Actual state reported by Windows (or the platform login-item API). */
  enabled: boolean;
  /** Persisted preference stored in the local vault. */
  preferred: boolean;
  error: string | null;
}

const HIDDEN_ARG = '--hidden';

/**
 * Wraps Electron's documented login-item API. The preference is only applied
 * after an explicit user action, and every write is verified by reading the
 * resulting platform state back.
 */
export class WindowsStartupService {
  private error: string | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly adapter: LoginItemAdapter,
  ) {}

  initialize(): WindowsStartupStatus {
    const preferred = this.isPreferred();
    if (!this.adapter.isSupported()) {
      return this.getStatus(preferred);
    }
    if (!preferred) {
      // Never enable startup implicitly. If a preference exists and is false,
      // make sure a stale OS entry is removed.
      if (this.db.settings.get(BACKGROUND_SETTING_KEYS.startupWithWindows) === 'false') {
        this.apply(false);
      }
      return this.getStatus(preferred);
    }
    this.apply(true);
    return this.getStatus(preferred);
  }

  setEnabled(enabled: boolean): WindowsStartupStatus {
    if (enabled && !this.adapter.isSupported()) {
      throw new ValidationError(
        'Starting with Windows is only available in the Windows desktop build.',
      );
    }
    const previous = this.isPreferred();
    this.db.settings.set(
      BACKGROUND_SETTING_KEYS.startupWithWindows,
      enabled ? 'true' : 'false',
    );
    try {
      this.apply(enabled);
    } catch (error) {
      this.db.settings.set(
        BACKGROUND_SETTING_KEYS.startupWithWindows,
        previous ? 'true' : 'false',
      );
      throw error;
    }
    return this.getStatus(enabled);
  }

  getStatus(preferred = this.isPreferred()): WindowsStartupStatus {
    const supported = this.adapter.isSupported();
    let enabled = false;
    if (supported) {
      try {
        enabled = this.adapter.isEnabled(this.loginItemInput(true));
      } catch {
        enabled = false;
      }
    }
    return {
      supported,
      enabled: supported && enabled,
      preferred,
      error: this.error,
    };
  }

  private isPreferred(): boolean {
    return this.db.settings.get(BACKGROUND_SETTING_KEYS.startupWithWindows) === 'true';
  }

  private apply(enabled: boolean): void {
    if (!this.adapter.isSupported()) {
      if (enabled) {
        throw new ValidationError(
          'Starting with Windows is only available in the Windows desktop build.',
        );
      }
      return;
    }
    const input = this.loginItemInput(enabled);
    this.error = null;
    try {
      this.adapter.set(input);
    } catch (error) {
      this.error = messageOf(error);
      throw new ValidationError(
        `Windows did not accept the startup setting. ${this.error}`,
      );
    }
    let actual = false;
    try {
      actual = this.adapter.isEnabled(input);
    } catch (error) {
      this.error = messageOf(error);
      throw new ValidationError(
        `The startup setting could not be verified. ${this.error}`,
      );
    }
    if (actual !== enabled) {
      this.error = 'Windows reports a different startup state than requested.';
      throw new ValidationError(`The startup setting could not be verified. ${this.error}`);
    }
  }

  private loginItemInput(enabled: boolean): LoginItemSettingsInput {
    const context = this.adapter.context();
    return {
      openAtLogin: enabled,
      path: context.executablePath,
      // Electron registers the executable; in development it must also be
      // told which app directory to open.
      args: context.isPackaged
        ? [HIDDEN_ARG]
        : [context.appPath, HIDDEN_ARG],
    };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
