import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Absolute Windows-normalized path with an upper-case drive letter. */
export function canonicalPath(input: string): string {
  const resolved = path.resolve(input);
  let normalized = path.normalize(resolved);
  if (/^[a-zA-Z]:/.test(normalized)) {
    normalized = normalized[0].toUpperCase() + normalized.slice(1);
  }
  if (normalized.length > 3 && /[\\/]$/.test(normalized)) {
    normalized = normalized.replace(/[\\/]+$/, '');
  } else if (/^[a-zA-Z]:[\\/]$/.test(normalized)) {
    normalized = normalized.slice(0, 3);
  }
  return normalized;
}

/** Comparison key: case-insensitive, forward slashes. */
export function pathKey(input: string): string {
  return canonicalPath(input).replace(/\\/g, '/').toLowerCase();
}

export function toSlashes(input: string): string {
  return input.replace(/\\/g, '/');
}

export function isSameOrWithin(candidate: string, root: string): boolean {
  const child = pathKey(candidate);
  const parent = pathKey(root);
  if (child === parent) {
    return true;
  }
  return child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
}

export function isDriveRoot(input: string): boolean {
  return /^[a-z]:\/$/.test(pathKey(input));
}

export function displayNameForRoot(input: string): string {
  const canonical = canonicalPath(input);
  if (isDriveRoot(canonical)) {
    return canonical.slice(0, 2);
  }
  return path.basename(canonical) || canonical;
}

/** Converts a user glob (`**`, `*`, `?`) into a case-insensitive anchored regex. */
export function globToRegExp(pattern: string): RegExp {
  const glob = toSlashes(pattern.trim());
  let source = '^';
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (character === '*') {
      if (glob[index + 1] === '*') {
        index += 1;
        if (glob[index + 1] === '/') {
          index += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (character === '?') {
      source += '[^/]';
    } else {
      source += character.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  source += '$';
  return new RegExp(source, 'i');
}

export function matchesGlob(candidate: string, matcher: RegExp): boolean {
  const normalized = toSlashes(canonicalPath(candidate));
  return (
    matcher.test(normalized) ||
    matcher.test(`${normalized}/`) ||
    matcher.test(path.posix.basename(normalized))
  );
}

/** Existing common development folders, without overlapping roots. */
export function defaultDevelopmentRoots(): string[] {
  const home = os.homedir();
  const candidates = [
    path.join(home, 'source'),
    path.join(home, 'repos'),
    path.join(home, 'Projects'),
    path.join(home, 'projects'),
    path.join(home, 'dev'),
    path.join(home, 'Development'),
    path.join(home, 'workspace'),
    path.join(home, 'code'),
  ];

  for (let code = 68; code <= 90; code += 1) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (!fs.statSync(drive).isDirectory()) {
        continue;
      }
    } catch {
      continue;
    }
    candidates.push(path.join(drive, 'Development'), path.join(drive, 'Projects'));
  }

  const selected: string[] = [];
  for (const candidate of candidates) {
    if (selected.length >= 5) {
      break;
    }
    try {
      if (!fs.statSync(candidate).isDirectory()) {
        continue;
      }
    } catch {
      continue;
    }
    const normalized = canonicalPath(candidate);
    const overlaps = selected.some(
      (root) => isSameOrWithin(normalized, root) || isSameOrWithin(root, normalized),
    );
    if (!overlaps) {
      selected.push(normalized);
    }
  }
  return selected;
}
