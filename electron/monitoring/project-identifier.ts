import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { canonicalPath, isSameOrWithin, pathKey } from './paths';

const PROJECT_INDICATORS = new Set([
  'package.json',
  'composer.json',
  'pyproject.toml',
  'cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'go.mod',
  '.git',
]);

const POSITIVE_TTL_MS = 10 * 60 * 1000;
const NEGATIVE_TTL_MS = 60 * 1000;

interface CacheEntry {
  root: string | null;
  expiresAt: number;
}

export class ProjectIdentifier {
  private readonly cache = new Map<string, CacheEntry>();

  async identify(filePath: string, monitoredRoot: string): Promise<string | null> {
    const root = canonicalPath(monitoredRoot);
    let current = path.dirname(canonicalPath(filePath));

    while (isSameOrWithin(current, root)) {
      const key = pathKey(current);
      const cached = this.cache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.root;
      }

      if (await this.hasIndicator(current)) {
        this.cache.set(key, { root: current, expiresAt: Date.now() + POSITIVE_TTL_MS });
        return current;
      }

      const parent = path.dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }

    const fileDirectory = path.dirname(canonicalPath(filePath));
    this.cache.set(pathKey(fileDirectory), {
      root: null,
      expiresAt: Date.now() + NEGATIVE_TTL_MS,
    });
    return null;
  }

  clear(): void {
    this.cache.clear();
  }

  private async hasIndicator(directory: string): Promise<boolean> {
    try {
      const entries = await readdir(directory, { withFileTypes: true });
      return entries.some((entry) => PROJECT_INDICATORS.has(entry.name.toLowerCase()));
    } catch {
      return false;
    }
  }
}
