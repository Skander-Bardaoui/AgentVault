import fs from 'node:fs';
import path from 'node:path';
import type { ProjectDto } from '../channels';
import type { DatabaseService } from '../db/database';
import {
  canonicalPath,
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

    const knownByPath = this.knownProjectsByPath();

    let current = start;
    for (let level = 0; level < MAX_LEVELS; level += 1) {
      // Resolve from the deepest folder outward so a nested project's own
      // markers win over a known ancestor project (for example a stray
      // package.json in the user's home directory).
      const known = knownByPath.get(pathKey(current));
      if (known) {
        this.cache.set(key, { project: known, expiresAt: Date.now() + CACHE_TTL_MS });
        return known;
      }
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

  private knownProjectsByPath(): Map<string, ProjectDto> {
    const map = new Map<string, ProjectDto>();
    for (const project of this.db.projects.list()) {
      map.set(pathKey(project.absolutePath), project);
    }
    return map;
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
