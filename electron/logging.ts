import { app, dialog } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_LOG_BYTES = 5 * 1024 * 1024;
let logFile: string | null = null;
let installed = false;

function serialize(value: unknown): string {
  if (value instanceof Error) {
    return value.stack ?? `${value.name}: ${value.message}`;
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function write(line: string): void {
  if (!logFile) {
    return;
  }
  try {
    const stat = fs.statSync(logFile, { throwIfNoEntry: false });
    if (stat && stat.size > MAX_LOG_BYTES) {
      fs.renameSync(logFile, `${logFile}.old`);
    }
  } catch {
    // Rotation is best effort; keep appending to the current file.
  }
  try {
    fs.appendFileSync(logFile, `${line}${os.EOL}`, 'utf8');
  } catch {
    // Logging must never take the app down.
  }
}

/**
 * Mirrors console output to a rotating log file in userData and records crash
 * diagnostics. Installed only in packaged builds so dev/test runs stay quiet.
 */
export function initializeProductionLogging(): void {
  if (!app.isPackaged || installed) {
    return;
  }
  installed = true;

  const directory = path.join(app.getPath('userData'), 'logs');
  try {
    fs.mkdirSync(directory, { recursive: true });
    logFile = path.join(directory, 'main.log');
  } catch {
    logFile = null;
    return;
  }

  const levels = ['log', 'info', 'warn', 'error'] as const;
  for (const level of levels) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]): void => {
      original(...args);
      write(`${new Date().toISOString()} [${level}] ${args.map(serialize).join(' ')}`);
    };
  }

  write(
    `=== AgentVault ${app.getVersion()} (Electron ${process.versions.electron}, ` +
      `Chromium ${process.versions.chrome}, Node ${process.versions.node}, ` +
      `${process.platform}/${process.arch}, userData=${app.getPath('userData')}) ===`,
  );

  process.on('uncaughtException', (error) => {
    console.error('[crash] uncaught exception:', error);
    try {
      dialog.showErrorBox(
        'AgentVault',
        `AgentVault encountered an unexpected error and must close.\n\n${error.message}\n\nLog file: ${path.join(directory, 'main.log')}`,
      );
    } catch {
      // The dialog itself may fail during early shutdown.
    }
    app.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    console.error('[crash] unhandled rejection:', reason);
  });

  app.on('child-process-gone', (_event, details) => {
    console.error(
      `[crash] ${details.type} process gone (${details.reason}, exit ${details.exitCode})`,
    );
  });
}
