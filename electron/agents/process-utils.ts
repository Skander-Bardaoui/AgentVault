import os from 'node:os';
import path from 'node:path';
import type { AgentEnvironment, ProcessSnapshot } from './types';

export function normalizePath(value: string | null | undefined): string {
  return (value ?? '').replace(/\//g, '\\').toLowerCase();
}

export function executableName(process: ProcessSnapshot): string {
  if (process.name) {
    return process.name.toLowerCase();
  }
  if (process.executablePath) {
    return path.win32.basename(process.executablePath).toLowerCase();
  }
  return '';
}

export function pathHasSegment(value: string | null | undefined, segment: string): boolean {
  const normalized = normalizePath(value);
  const needle = normalizePath(segment);
  if (!normalized || !needle) return false;
  return normalized.includes(`\\${needle}\\`) || normalized.endsWith(`\\${needle}`);
}

export function commandLineHas(commandLine: string | null, token: string): boolean {
  if (!commandLine) return false;
  return normalizePath(commandLine).includes(normalizePath(token));
}

const HELPER_SWITCH = /(?:^|\s)--(?:type|utility-sub-type)(?:=|\s)/i;

/** Electron renderer/GPU/utility helpers share the main executable. */
export function isElectronHelper(commandLine: string | null): boolean {
  return !!commandLine && HELPER_SWITCH.test(commandLine);
}

interface ParsedCommandLine {
  args: string[];
}

function tokenizeCommandLine(commandLine: string): ParsedCommandLine {
  const args: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const character of commandLine) {
    if (character === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(character)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += character;
  }
  if (current.length > 0) args.push(current);
  return { args };
}

/**
 * Only explicit directory flags are trusted. Process working directories are
 * not reliably available through Win32_Process, so we never guess.
 */
export function workingDirectoryFromCommandLine(commandLine: string | null): string | null {
  if (!commandLine) return null;
  const { args } = tokenizeCommandLine(commandLine);
  const flags = new Set(['--cwd', '--working-directory', '--workingdir', '--working-dir']);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const equalsIndex = arg.indexOf('=');
    if (equalsIndex > 0) {
      const flag = arg.slice(0, equalsIndex).toLowerCase();
      if (flags.has(flag)) {
        const value = arg.slice(equalsIndex + 1).trim();
        return isSafeAbsolutePath(value) ? value : null;
      }
      continue;
    }
    if (flags.has(arg.toLowerCase()) && index + 1 < args.length) {
      const value = args[index + 1].trim();
      return isSafeAbsolutePath(value) ? value : null;
    }
  }
  return null;
}

function isSafeAbsolutePath(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 1024 &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    path.isAbsolute(value)
  );
}

export function createAgentEnvironment(): AgentEnvironment {
  const homeDir = os.homedir();
  const appData = process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local');
  return {
    platform: process.platform,
    homeDir,
    appData,
    localAppData,
    programFiles: process.env.ProgramFiles ?? 'C:\\Program Files',
    programFilesX86: process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
  };
}
