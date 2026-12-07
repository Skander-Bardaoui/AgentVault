import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { GitCommitEvidenceDto, GitEvidenceDto } from '../channels';
import { canonicalPath, isDriveRoot, pathKey } from '../monitoring/paths';

const GIT_TIMEOUT_MS = 4000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const MAX_DIFF_CHARS = 120_000;
const MAX_WALK_DEPTH = 32;

interface GitRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/**
 * Read-only Git introspection. Only `rev-parse`, `ls-files`, `status`, `diff`
 * and `show` are executed; this service never commits, resets, checks out,
 * stashes or otherwise mutates a repository. Git results are supporting
 * evidence, not proof of causation.
 */
export class GitDiffService {
  private readonly availability: boolean;

  constructor(private enabled = true) {
    this.availability = enabled && this.probeGit();
  }

  get available(): boolean {
    return this.availability;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled && this.availability;
  }

  findRepositoryRoot(filePath: string): string | null {
    if (!this.enabled) return null;
    let current = canonicalPath(filePath);
    try {
      if (!fs.statSync(current).isDirectory()) {
        current = path.dirname(current);
      }
    } catch {
      current = path.dirname(current);
    }

    for (let depth = 0; depth < MAX_WALK_DEPTH; depth += 1) {
      if (fs.existsSync(path.join(current, '.git'))) {
        return current;
      }
      if (isDriveRoot(current)) return null;
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
    return null;
  }

  evidence(filePath: string, maxChars = MAX_DIFF_CHARS): GitEvidenceDto | null {
    if (!this.enabled || !this.availability) return null;
    const root = this.findRepositoryRoot(filePath);
    if (!root) return null;
    const relativePath = path.relative(root, canonicalPath(filePath)).replace(/\\/g, '/');
    if (relativePath.length === 0 || relativePath.startsWith('..')) {
      return null;
    }

    const tracked =
      this.run(['ls-files', '--error-unmatch', '--', relativePath], root).ok;
    const statusResult = this.run(['status', '--porcelain', '--', relativePath], root);
    const status = this.parseStatus(statusResult.stdout, tracked);
    const head = this.run(['show', `HEAD:${relativePath}`], root);
    const diffResult = this.run(
      ['diff', 'HEAD', '--no-color', '--unified=3', '--', relativePath],
      root,
    );

    let diff: string | null = null;
    if (diffResult.ok && diffResult.stdout.trim().length > 0) {
      diff = diffResult.stdout.slice(0, maxChars);
    }

    return {
      repositoryRoot: root,
      relativePath,
      tracked,
      status,
      headContentAvailable: head.ok && head.stdout.length > 0,
      diff,
      lastCommit: this.readLastCommit(root, relativePath),
      note: this.noteFor(status, tracked, head.ok, diff !== null),
    };
  }

  private readLastCommit(root: string, relativePath: string): GitCommitEvidenceDto | null {
    const result = this.run(
      ['log', '-1', '--format=%H%x00%h%x00%s%x00%an%x00%aI', '--', relativePath],
      root,
    );
    if (!result.ok) return null;
    const [hash, shortHash, subject, author, committedAt] = result.stdout.trim().split('\0');
    if (!hash || !shortHash || !subject || !author || !committedAt) return null;
    return { hash, shortHash, subject, author, committedAt };
  }

  /** HEAD blob for a tracked file, with its SHA-256 for before-snapshot checks. */
  readHeadContent(
    filePath: string,
  ): { content: Buffer; sha256: string; repositoryRoot: string; relativePath: string } | null {
    if (!this.enabled || !this.availability) return null;
    const root = this.findRepositoryRoot(filePath);
    if (!root) return null;
    const relativePath = path.relative(root, canonicalPath(filePath)).replace(/\\/g, '/');
    if (relativePath.length === 0 || relativePath.startsWith('..')) return null;

    const head = this.runBuffer(['show', `HEAD:${relativePath}`], root);
    if (!head.ok || head.content === null) return null;
    return {
      content: head.content,
      sha256: createHash('sha256').update(head.content).digest('hex'),
      repositoryRoot: root,
      relativePath,
    };
  }

  isTracked(filePath: string): boolean {
    if (!this.enabled || !this.availability) return false;
    const root = this.findRepositoryRoot(filePath);
    if (!root) return false;
    const relativePath = path.relative(root, canonicalPath(filePath)).replace(/\\/g, '/');
    if (relativePath.startsWith('..')) return false;
    return this.run(['ls-files', '--error-unmatch', '--', relativePath], root).ok;
  }

  private noteFor(
    status: GitEvidenceDto['status'],
    tracked: boolean,
    headAvailable: boolean,
    hasDiff: boolean,
  ): string {
    if (!tracked && status === 'untracked') {
      return 'File is not tracked by Git; no HEAD baseline exists.';
    }
    if (!headAvailable) {
      return 'Git repository has no HEAD commit for this path.';
    }
    if (hasDiff) {
      return 'Working tree differs from HEAD. Git changes are supporting evidence only.';
    }
    return 'Path is tracked; the working tree matches HEAD.';
  }

  private parseStatus(output: string, tracked: boolean): GitEvidenceDto['status'] {
    const line = output.split(/\r?\n/).find((entry) => entry.trim().length > 0);
    if (!line) return tracked ? 'clean' : 'unknown';
    const code = line.slice(0, 2);
    if (code === '??') return 'untracked';
    if (code.includes('D')) return 'deleted';
    if (code[0] !== ' ' && code[1] === ' ') return 'staged';
    if (code[0] !== ' ' || code[1] !== ' ') return 'modified';
    return tracked ? 'clean' : 'unknown';
  }

  private probeGit(): boolean {
    try {
      const result = spawnSync('git', ['--version'], {
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      });
      return result.status === 0;
    } catch {
      return false;
    }
  }

  private run(args: string[], cwd: string): GitRunResult {
    try {
      const result = spawnSync(
        'git',
        ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args],
        {
          cwd,
          timeout: GIT_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: GIT_MAX_BUFFER,
          encoding: 'utf8',
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        },
      );
      return {
        ok: result.status === 0,
        stdout: typeof result.stdout === 'string' ? result.stdout : '',
        stderr: typeof result.stderr === 'string' ? result.stderr : '',
      };
    } catch (error) {
      return {
        ok: false,
        stdout: '',
        stderr: error instanceof Error ? error.message : 'git failed',
      };
    }
  }

  private runBuffer(
    args: string[],
    cwd: string,
  ): { ok: boolean; content: Buffer | null } {
    try {
      const result = spawnSync(
        'git',
        ['-c', 'core.quotepath=false', ...args],
        {
          cwd,
          timeout: GIT_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: GIT_MAX_BUFFER,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        },
      );
      return {
        ok: result.status === 0 && Buffer.isBuffer(result.stdout),
        content: Buffer.isBuffer(result.stdout) ? result.stdout : null,
      };
    } catch {
      return { ok: false, content: null };
    }
  }
}

export function isInsideRepository(filePath: string, repositoryRoot: string): boolean {
  const key = pathKey(filePath);
  const root = pathKey(repositoryRoot);
  return key === root || key.startsWith(`${root}/`);
}
