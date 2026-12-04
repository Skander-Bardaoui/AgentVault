import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ProcessScanResult, ProcessScanner, ProcessSnapshot } from './types';

const execFileAsync = promisify(execFile);
const SCAN_TIMEOUT_MS = 20_000;
const MAX_BUFFER = 16 * 1024 * 1024;

const SCAN_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$items = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine, CreationDate
if ($items) { $items | ConvertTo-Json -Compress -Depth 3 } else { '[]' }
`.trim();

interface RawProcess {
  ProcessId?: unknown;
  ParentProcessId?: unknown;
  Name?: unknown;
  ExecutablePath?: unknown;
  CommandLine?: unknown;
  CreationDate?: unknown;
}

function parseCreationDate(value: unknown): string {
  if (typeof value === 'string') {
    const match = /\/Date\((-?\d+)\)\//.exec(value);
    if (match) {
      const parsed = new Date(Number(match[1]));
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
    }
    const direct = Date.parse(value);
    if (!Number.isNaN(direct)) return new Date(direct).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  // Stable fallback keeps the (agent, pid, started-at) identity deduplicated.
  return '1970-01-01T00:00:00.000Z';
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function normalizeProcess(raw: RawProcess): ProcessSnapshot | null {
  const processId = readInteger(raw.ProcessId);
  const name = readString(raw.Name);
  if (!processId || !name) return null;
  return {
    processId,
    parentProcessId: readInteger(raw.ParentProcessId),
    name,
    executablePath: readString(raw.ExecutablePath),
    commandLine: readString(raw.CommandLine),
    startedAt: parseCreationDate(raw.CreationDate),
  };
}

/**
 * Read-only Windows process inventory through PowerShell CIM. The command is
 * static; no user input is interpolated. Command lines stay in memory.
 */
export class WindowsProcessScanner implements ProcessScanner {
  async scan(): Promise<ProcessScanResult> {
    const now = new Date().toISOString();
    if (process.platform !== 'win32') {
      return {
        processes: [],
        errors: ['Process scanning is only supported on Windows.'],
        scannedAt: now,
      };
    }
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          SCAN_SCRIPT,
        ],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: SCAN_TIMEOUT_MS,
          maxBuffer: MAX_BUFFER,
        },
      );

      const trimmed = stdout.trim();
      if (trimmed.length === 0) {
        return { processes: [], errors: [], scannedAt: now };
      }
      const parsed = JSON.parse(trimmed) as RawProcess | RawProcess[];
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      const processes: ProcessSnapshot[] = [];
      for (const entry of entries) {
        const snapshot = normalizeProcess(entry);
        if (snapshot) processes.push(snapshot);
      }
      return { processes, errors: [], scannedAt: now };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        processes: [],
        errors: [`Process scan failed: ${message.slice(0, 300)}`],
        scannedAt: now,
      };
    }
  }
}
