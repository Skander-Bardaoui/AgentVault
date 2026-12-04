import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface ApplicationLifecycleOptions {
  stateFilePath: string;
  isMinimizeToTrayEnabled: () => boolean;
  isContinueWhenClosedEnabled: () => boolean;
  onRequestQuit: () => void;
  onWindowHidden?: () => void;
  onExitError?: (error: unknown) => void;
}

const SAVE_DEBOUNCE_MS = 400;

/**
 * Owns window close/minimize behaviour and the explicit quit path. The window
 * is never hidden without a visible tray entry, and closing to the tray is
 * always controlled by persisted settings.
 */
export class ApplicationLifecycleService {
  private quitting = false;
  private state: WindowBounds | null;
  private saveTimer: NodeJS.Timeout | null = null;
  private attachedWindow: BrowserWindow | null = null;

  constructor(private readonly options: ApplicationLifecycleOptions) {
    this.state = readState(options.stateFilePath);
  }

  get isQuitting(): boolean {
    return this.quitting;
  }

  getWindowOptions(): Partial<BrowserWindowConstructorOptions> {
    if (!this.state) return {};
    return {
      x: this.state.x,
      y: this.state.y,
      width: Math.max(1120, this.state.width),
      height: Math.max(720, this.state.height),
    };
  }

  shouldRestoreMaximized(): boolean {
    return this.state?.maximized === true;
  }

  attachWindow(window: BrowserWindow): void {
    this.attachedWindow = window;
    const remember = () => this.capture(window);
    window.on('resize', () => this.scheduleSave(remember));
    window.on('move', () => this.scheduleSave(remember));
    window.on('close', (event) => {
      this.capture(window);
      if (!this.quitting && this.options.isContinueWhenClosedEnabled()) {
        event.preventDefault();
        window.hide();
        this.options.onWindowHidden?.();
      }
    });
    window.on('minimize', () => {
      if (!this.quitting && this.options.isMinimizeToTrayEnabled()) {
        window.hide();
        this.options.onWindowHidden?.();
      }
    });
    window.on('closed', () => {
      if (this.attachedWindow === window) {
        this.attachedWindow = null;
      }
    });
  }

  shouldQuitOnAllWindowsClosed(): boolean {
    return this.quitting || !this.options.isContinueWhenClosedEnabled();
  }

  markQuitting(): void {
    this.quitting = true;
  }

  requestQuit(): void {
    this.quitting = true;
    if (this.attachedWindow && !this.attachedWindow.isDestroyed()) {
      this.capture(this.attachedWindow);
    }
    try {
      this.options.onRequestQuit();
    } catch (error) {
      this.options.onExitError?.(error);
    }
  }

  dispose(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.attachedWindow = null;
  }

  private capture(window: BrowserWindow): void {
    try {
      if (window.isDestroyed()) return;
      const bounds = window.isMaximized() ? window.getNormalBounds() : window.getBounds();
      this.state = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        maximized: window.isMaximized(),
      };
      writeState(this.options.stateFilePath, this.state);
    } catch {
      // Window state is a convenience; a failed write must never block closing.
    }
  }

  private scheduleSave(capture: () => void): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      capture();
    }, SAVE_DEBOUNCE_MS);
    this.saveTimer.unref?.();
  }
}

function readState(filePath: string): WindowBounds | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowBounds>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number'
    ) {
      return {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width,
        height: parsed.height,
        maximized: parsed.maximized === true,
      };
    }
  } catch {
    // Missing or malformed state simply falls back to the default window size.
  }
  return null;
}

function writeState(filePath: string, state: WindowBounds): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state), 'utf8');
  } catch {
    // Ignore; bounds persistence is best effort.
  }
}
