import os from 'node:os';
import path from 'node:path';
import {
  appDataCachePrefixes,
  BINARY_EXTENSIONS,
  BUILT_IN_EXCLUDED_DIRECTORIES,
  BUILT_IN_EXCLUDED_EXTENSIONS,
  SENSITIVE_FILE_PATTERNS,
  SYSTEM_SEGMENTS,
} from './constants';
import {
  canonicalPath,
  globToRegExp,
  isDriveRoot,
  isSameOrWithin,
  matchesGlob,
  pathKey,
  toSlashes,
} from './paths';
import type { MonitoringConfiguration } from './settings';

export interface RootValidation {
  ok: boolean;
  reason?: string;
}

interface CustomDirectoryRule {
  absolute?: string;
  name?: string;
  matcher?: RegExp;
}

const CACHE_SEGMENTS = new Set([
  'cache',
  'cacheddata',
  'code cache',
  'gpucache',
  'cachestorage',
  'service worker',
]);

export class MonitoringExclusionService {
  private config: MonitoringConfiguration;
  private customExtensionSet = new Set<string>();
  private customDirectoryRules: CustomDirectoryRule[] = [];
  private globMatchers: RegExp[] = [];
  private readonly appDataPrefixes = appDataCachePrefixes().map(pathKey);
  private readonly tempRoot = pathKey(os.tmpdir());

  constructor(config: MonitoringConfiguration) {
    this.config = config;
    this.compile();
  }

  update(config: MonitoringConfiguration): void {
    this.config = config;
    this.compile();
  }

  get maxHashBytes(): number {
    return this.config.maxHashBytes;
  }

  get redactSecrets(): boolean {
    return this.config.redactSecrets;
  }

  get customExcludedExtensions(): string[] {
    return this.config.excludedExtensions;
  }

  /** A shell or partial path must never become a watcher root. */
  validateRoot(candidate: string): RootValidation {
    const normalized = canonicalPath(candidate);
    if (isDriveRoot(normalized)) {
      return { ok: false, reason: 'A whole drive cannot be monitored. Choose a project folder.' };
    }
    const key = pathKey(normalized);
    const segments = key.split('/');
    for (const segment of segments) {
      if (SYSTEM_SEGMENTS.has(segment)) {
        return { ok: false, reason: 'Windows system and Program Files folders are never monitored.' };
      }
      if (BUILT_IN_EXCLUDED_DIRECTORIES.has(segment)) {
        return {
          ok: false,
          reason: `Folders named "${segment}" are excluded from monitoring.`,
        };
      }
    }
    if (this.isUnderAppDataCache(key)) {
      return { ok: false, reason: 'AppData cache and temporary folders are never monitored.' };
    }
    if (isSameOrWithin(key, this.tempRoot)) {
      return { ok: false, reason: 'The operating system temporary folder is never monitored.' };
    }
    return { ok: true };
  }

  isExcluded(candidate: string, isDirectory: boolean, root: string): boolean {
    const normalized = canonicalPath(candidate);
    if (pathKey(normalized) === pathKey(root)) {
      return false;
    }
    const key = pathKey(normalized);
    const segments = key.split('/');

    for (const segment of segments) {
      if (SYSTEM_SEGMENTS.has(segment) || BUILT_IN_EXCLUDED_DIRECTORIES.has(segment)) {
        return true;
      }
    }
    if (this.isUnderAppDataCache(key)) {
      return true;
    }

    if (isDirectory) {
      for (const rule of this.customDirectoryRules) {
        if (rule.absolute && isSameOrWithin(key, rule.absolute)) {
          return true;
        }
        if (rule.name && segments.includes(rule.name)) {
          return true;
        }
        if (rule.matcher && matchesGlob(normalized, rule.matcher)) {
          return true;
        }
      }
      return this.globMatchers.some((matcher) => matchesGlob(normalized, matcher));
    }

    const extension = path.extname(normalized).toLowerCase();
    const baseName = path.basename(normalized).toLowerCase();
    if (baseName.startsWith('~$')) {
      return true;
    }
    if (BUILT_IN_EXCLUDED_EXTENSIONS.has(extension) || this.customExtensionSet.has(extension)) {
      return true;
    }
    return this.globMatchers.some((matcher) => matchesGlob(normalized, matcher));
  }

  isSensitiveFile(candidate: string): boolean {
    if (!this.config.redactSecrets) {
      return false;
    }
    const baseName = path.basename(candidate);
    return SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(baseName));
  }

  isBinaryFile(candidate: string): boolean {
    const extension = path.extname(candidate).toLowerCase();
    return BINARY_EXTENSIONS.has(extension) || this.config.excludedExtensions.includes(extension);
  }

  private compile(): void {
    this.customExtensionSet = new Set(
      this.config.excludedExtensions.map((extension) => extension.toLowerCase()),
    );
    this.customDirectoryRules = [];
    for (const entry of this.config.excludedDirectories) {
      const trimmed = entry.trim();
      if (trimmed.length === 0) {
        continue;
      }
      if (path.isAbsolute(trimmed)) {
        this.customDirectoryRules.push({ absolute: pathKey(trimmed) });
      } else if (/[*?]/.test(trimmed)) {
        this.customDirectoryRules.push({ matcher: globToRegExp(trimmed) });
      } else {
        this.customDirectoryRules.push({
          name: toSlashes(trimmed).replace(/^\/+|\/+$/g, '').toLowerCase(),
        });
      }
    }
    this.globMatchers = this.config.globPatterns
      .map((pattern) => pattern.trim())
      .filter((pattern) => pattern.length > 0)
      .map(globToRegExp);
  }

  private isUnderAppDataCache(key: string): boolean {
    if (!key.includes('/appdata/')) {
      return false;
    }
    if (this.appDataPrefixes.some((prefix) => isSameOrWithin(key, prefix))) {
      return true;
    }
    const segments = key.split('/');
    return segments.some((segment) => CACHE_SEGMENTS.has(segment)) &&
      segments.some((segment) => segment === 'appdata');
  }
}
