import fs from 'node:fs';
import path from 'node:path';
import type { ProjectDto } from '../channels';
import type { DatabaseService } from '../db/database';
import {
  canonicalPath,
  isSameOrWithin,
  pathKey,
} from '../monitoring/paths';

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

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_LEVELS = 12;

interface CacheEntry {
  project: ProjectDto | null;
  expiresAt: number;
}

export class ConversationProjectResolver {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly db: DatabaseService) {}

  resolve(workingDirectory: string | null | undefined): ProjectDto | null {
    if (!workingDirectory) return null;
    const start = canonicalPath(workingDirectory);
    const key = pathKey(start);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.project;
    }

    const known = this.findKnownProject(start);
    if (known) {
      this.cache.set(key, { project: known, expiresAt: Date.now() + CACHE_TTL_MS });
      return known;
    }

    let current = start;
    for (let level = 0; level < MAX_LEVELS; level += 1) {
      if (this.hasIndicator(current)) {
        const name =
          path.basename(current) ||
          (path.parse(current).root ? path.parse(current).root.replace(/[\\/]+$/, '') : current);
        const project = this.db.projects.upsert({
          name: name || 'Project',
          absolutePath: current,
        });
        this.cache.set(key, { project, expiresAt: Date.now() + CACHE_TTL_MS });
        return project;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }

    this.cache.set(key, { project: null, expiresAt: Date.now() + CACHE_TTL_MS });
    return null;
  }

  clear(): void {
    this.cache.clear();
  }

  private findKnownProject(start: string): ProjectDto | null {
    let best: ProjectDto | null = null;
    for (const project of this.db.projects.list()) {
      if (isSameOrWithin(start, project.absolutePath)) {
        if (!best || project.absolutePath.length > best.absolutePath.length) {
          best = project;
        }
      }
    }
    return best;
  }

  private hasIndicator(directory: string): boolean {
    try {
      const entries = fs.readdirSync(directory, { withFileTypes: true });
      return entries.some((entry) => PROJECT_INDICATORS.has(entry.name.toLowerCase()));
    } catch {
      return false;
    }
  }
}
