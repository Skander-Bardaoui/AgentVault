import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { stat } from 'node:fs/promises';
import { pathKey } from './paths';
import type { MonitoringExclusionService } from './monitoring-exclusion-service';

export interface FileHashResult {
  hash: string;
  size: number;
  mtimeMs: number;
}

interface CachedHash extends FileHashResult {
  key: string;
}

const MAX_CACHE_ENTRIES = 5000;

export class FileHashService {
  private readonly cache = new Map<string, CachedHash>();

  constructor(private readonly exclusions: MonitoringExclusionService) {}

  getCached(filePath: string): FileHashResult | null {
    const entry = this.cache.get(pathKey(filePath));
    return entry ? { hash: entry.hash, size: entry.size, mtimeMs: entry.mtimeMs } : null;
  }

  /** Returns the cached hash for unchanged files without touching the disk. */
  async hashFile(filePath: string): Promise<FileHashResult | null> {
    if (this.exclusions.isSensitiveFile(filePath) || this.exclusions.isBinaryFile(filePath)) {
      return null;
    }

    let metadata: fs.Stats;
    try {
      metadata = await stat(filePath);
    } catch {
      return null;
    }
    if (!metadata.isFile() || metadata.size > this.exclusions.maxHashBytes) {
      return null;
    }

    const key = pathKey(filePath);
    const cached = this.cache.get(key);
    if (cached && cached.size === metadata.size && cached.mtimeMs === metadata.mtimeMs) {
      return { hash: cached.hash, size: cached.size, mtimeMs: cached.mtimeMs };
    }

    try {
      const hash = await this.digest(filePath);
      const result = { hash, size: metadata.size, mtimeMs: metadata.mtimeMs };
      this.remember(key, result);
      return result;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.cache.clear();
  }

  private digest(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(hash.digest('hex')));
    });
  }

  private remember(key: string, result: FileHashResult): void {
    this.cache.delete(key);
    this.cache.set(key, { key, ...result });
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.cache.delete(oldest);
    }
  }
}
