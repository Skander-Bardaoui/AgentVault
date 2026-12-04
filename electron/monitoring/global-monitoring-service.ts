import { stat } from 'node:fs/promises';
import type {
  MonitoringStatusDto,
  MonitoredDirectoryDto,
  ExclusionDto,
  FileChangeDto,
} from '../channels';
import type { DatabaseService } from '../db/database';
import type { PersistedFileChange } from '../db/models';
import { NotFoundError, ValidationError } from '../db/errors';
import { DirectoryWatcherService, type RawWatcherEvent, type WatchFactory } from './directory-watcher-service';
import { FileEventProcessor, type ProcessedFileEvent } from './file-event-processor';
import { FileHashService } from './file-hash-service';
import { MonitoringExclusionService } from './monitoring-exclusion-service';
import { MonitoringPersistenceService } from './monitoring-persistence-service';
import {
  canonicalPath,
  defaultDevelopmentRoots,
  isSameOrWithin,
  pathKey,
} from './paths';
import { ProjectIdentifier } from './project-identifier';
import {
  isMonitoringSettingKey,
  loadMonitoringConfiguration,
  MONITORING_SETTING_KEYS,
  type MonitoringConfiguration,
} from './settings';

export interface GlobalMonitoringOptions {
  debounceMs?: number;
  renameWindowMs?: number;
  awaitWriteFinish?: boolean;
  restartBaseDelayMs?: number;
  maxRestartAttempts?: number;
  seedDefaults?: boolean;
  watchFactory?: WatchFactory;
  /** Receives persisted file changes for Phase 6 correlation. */
  onFileChangesPersisted?: (changes: PersistedFileChange[]) => void;
}

const MAX_ERRORS = 5;
const MAX_RETRY_EVENTS = 2000;
const RETRY_BASE_DELAY_MS = 1500;
const RETRY_MAX_DELAY_MS = 30000;

export class GlobalMonitoringService {
  private readonly exclusions: MonitoringExclusionService;
  private readonly hashes: FileHashService;
  private readonly projectIdentifier: ProjectIdentifier;
  private readonly persistence: MonitoringPersistenceService;
  private readonly processor: FileEventProcessor;
  private watchers: DirectoryWatcherService;

  private enabled = false;
  private running = false;
  private initialized = false;
  private disposed = false;
  private configuration: MonitoringConfiguration;
  private exclusionSignature: string;
  private processedEvents = 0;
  private lastEventAt: string | null = null;
  private readonly errors: string[] = [];
  private retryQueue: ProcessedFileEvent[] = [];
  private retryTimer: NodeJS.Timeout | null = null;
  private retryDelay = RETRY_BASE_DELAY_MS;

  constructor(
    private readonly db: DatabaseService,
    private readonly options: GlobalMonitoringOptions = {},
  ) {
    this.configuration = loadMonitoringConfiguration(db);
    this.exclusionSignature = this.signature(this.configuration);
    this.exclusions = new MonitoringExclusionService(this.configuration);
    this.hashes = new FileHashService(this.exclusions);
    this.projectIdentifier = new ProjectIdentifier();
    this.persistence = new MonitoringPersistenceService(
      db,
      this.hashes,
      this.projectIdentifier,
      options.onFileChangesPersisted,
    );
    this.processor = new FileEventProcessor({
      exclusions: this.exclusions,
      sink: (events) => this.handleBatch(events),
      debounceMs: options.debounceMs,
      renameWindowMs: options.renameWindowMs,
    });
    this.watchers = this.createWatchers();
  }

  async initialize(): Promise<MonitoringStatusDto> {
    if (this.disposed) {
      throw new ValidationError('The monitoring service has been disposed.');
    }
    if (!this.initialized) {
      this.initialized = true;
      if (this.options.seedDefaults !== false) {
        this.seedDefaultDirectories();
      }
    }
    this.configuration = loadMonitoringConfiguration(this.db);
    this.exclusions.update(this.configuration);
    this.exclusionSignature = this.signature(this.configuration);
    if (this.configuration.enabled) {
      await this.beginWatching();
    } else {
      this.enabled = false;
    }
    return this.getStatus();
  }

  async start(): Promise<MonitoringStatusDto> {
    if (this.disposed) {
      throw new ValidationError('The monitoring service has been disposed.');
    }
    this.configuration = loadMonitoringConfiguration(this.db);
    this.enabled = true;
    this.db.settings.set(MONITORING_SETTING_KEYS.enabled, 'true');
    this.exclusions.update(this.configuration);
    this.exclusionSignature = this.signature(this.configuration);
    await this.beginWatching();
    return this.getStatus();
  }

  async stop(): Promise<MonitoringStatusDto> {
    this.db.settings.set(MONITORING_SETTING_KEYS.enabled, 'false');
    this.enabled = false;
    await this.stopWatching();
    return this.getStatus();
  }

  /** Applies settings/exclusion changes without restarting unchanged watchers. */
  async reloadConfiguration(): Promise<MonitoringStatusDto> {
    if (this.disposed) {
      return this.getStatus();
    }
    const next = loadMonitoringConfiguration(this.db);
    const signature = this.signature(next);
    const exclusionsChanged = signature !== this.exclusionSignature;
    this.configuration = next;
    this.exclusions.update(next);
    this.exclusionSignature = signature;

    if (next.enabled && !this.running) {
      this.enabled = true;
      await this.beginWatching();
    } else if (!next.enabled && this.running) {
      this.enabled = false;
      await this.stopWatching();
    } else if (this.running && exclusionsChanged) {
      this.watchers.restartAll();
    }
    return this.getStatus();
  }

  getStatus(): MonitoringStatusDto {
    const roots = this.db.monitoredDirectories.list();
    const watcherStatuses = this.watchers.getStatuses();
    const watcherErrors = watcherStatuses
      .filter((entry) => entry.error)
      .map((entry) => `${entry.path}: ${entry.error}`);
    const combinedErrors = [...this.errors, ...watcherErrors].slice(-MAX_ERRORS);
    const activeWatchers = this.watchers.activeCount;

    let status: MonitoringStatusDto['status'];
    if (!this.enabled) {
      status = 'disabled';
    } else if (!this.running) {
      status = 'paused';
    } else if (roots.length > 0 && activeWatchers === 0 && watcherErrors.length > 0) {
      status = 'error';
    } else {
      status = 'active';
    }

    return {
      status,
      enabled: this.enabled,
      roots,
      watchedDirectories: activeWatchers,
      processedEvents: this.processedEvents,
      directoriesCreated: this.processor.directoriesCreated,
      directoriesDeleted: this.processor.directoriesDeleted,
      lastEventAt: this.lastEventAt,
      errors: combinedErrors,
    };
  }

  listDirectories(): MonitoredDirectoryDto[] {
    return this.db.monitoredDirectories.list();
  }

  async addDirectory(input: string): Promise<MonitoredDirectoryDto[]> {
    const candidate = canonicalPath(input);
    const validation = this.exclusions.validateRoot(candidate);
    if (!validation.ok) {
      throw new ValidationError(validation.reason ?? 'This directory cannot be monitored.');
    }

    let metadata;
    try {
      metadata = await stat(candidate);
    } catch {
      throw new ValidationError('The selected directory does not exist or is not accessible.');
    }
    if (!metadata.isDirectory()) {
      throw new ValidationError('The selected path is not a directory.');
    }

    const roots = this.db.monitoredDirectories.list();
    for (const root of roots) {
      if (pathKey(root.path) === pathKey(candidate)) {
        return roots;
      }
      if (isSameOrWithin(candidate, root.path) || isSameOrWithin(root.path, candidate)) {
        throw new ValidationError(
          `"${candidate}" overlaps the already monitored folder "${root.path}".`,
        );
      }
    }

    this.db.monitoredDirectories.add(candidate);
    if (this.running) {
      this.watchers.addRoot(candidate);
    }
    return this.db.monitoredDirectories.list();
  }

  removeDirectory(directoryId: string): MonitoredDirectoryDto[] {
    const directory = this.db.monitoredDirectories.getById(directoryId);
    if (!directory) {
      throw new NotFoundError('Monitored directory not found.');
    }
    this.db.monitoredDirectories.remove(directory.id);
    if (this.running) {
      this.watchers.removeRoot(directory.path);
    }
    return this.db.monitoredDirectories.list();
  }

  async addExclusion(pattern: string): Promise<ExclusionDto[]> {
    this.db.exclusions.add(pattern, 'glob');
    await this.reloadConfiguration();
    return this.db.exclusions.list();
  }

  async removeExclusion(exclusionId: string): Promise<ExclusionDto[]> {
    if (!this.db.exclusions.remove(exclusionId)) {
      throw new NotFoundError('Monitoring exclusion not found.');
    }
    await this.reloadConfiguration();
    return this.db.exclusions.list();
  }

  getRecentActivity(limit: number): FileChangeDto[] {
    return this.db.fileChanges.list({ limit, offset: 0 });
  }

  async waitUntilReady(timeoutMs = 5000): Promise<void> {
    await this.watchers.waitForReady(timeoutMs);
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.running = false;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.retryQueue = [];
    this.processor.dispose();
    this.persistence.dispose();
    this.projectIdentifier.clear();
    this.hashes.clear();
    await this.watchers.dispose();
  }

  static isMonitoringSetting(key: string): boolean {
    return isMonitoringSettingKey(key);
  }

  private async beginWatching(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.enabled = true;
    this.running = true;
    const roots = this.db.monitoredDirectories.list().map((directory) => directory.path);
    await this.watchers.syncRoots(roots);
  }

  private async stopWatching(): Promise<void> {
    if (this.running) {
      await this.processor.flushNow().catch(() => undefined);
    }
    this.running = false;
    await this.watchers.dispose();
    this.watchers = this.createWatchers();
  }

  private createWatchers(): DirectoryWatcherService {
    return new DirectoryWatcherService({
      exclusions: this.exclusions,
      onEvent: (event) => this.handleWatcherEvent(event),
      watchFactory: this.options.watchFactory,
      awaitWriteFinish: this.options.awaitWriteFinish,
      restartBaseDelayMs: this.options.restartBaseDelayMs,
      maxRestartAttempts: this.options.maxRestartAttempts,
    });
  }

  private handleWatcherEvent(event: RawWatcherEvent): void {
    if (!this.running || this.disposed) {
      return;
    }
    if (event.type === 'error') {
      this.recordError(`${event.rootPath}: ${event.error ?? 'Watcher error'}`);
      return;
    }
    this.processor.handleRaw(event);
  }

  private async handleBatch(events: ProcessedFileEvent[]): Promise<void> {
    if (this.disposed || events.length === 0) {
      return;
    }
    try {
      const inserted = await this.persistence.persistBatch(events);
      this.processedEvents += inserted;
      for (const event of events) {
        if (!this.lastEventAt || event.timestamp > this.lastEventAt) {
          this.lastEventAt = event.timestamp;
        }
      }
    } catch (error) {
      this.recordError(`Unable to persist file activity: ${messageOf(error)}`);
      this.enqueueRetry(events);
    }
  }

  private enqueueRetry(events: ProcessedFileEvent[]): void {
    this.retryQueue.push(...events);
    if (this.retryQueue.length > MAX_RETRY_EVENTS) {
      this.retryQueue = this.retryQueue.slice(-MAX_RETRY_EVENTS);
    }
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.disposed || this.retryTimer || this.retryQueue.length === 0) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flushRetry();
    }, this.retryDelay);
    if (typeof this.retryTimer.unref === 'function') {
      this.retryTimer.unref();
    }
  }

  private async flushRetry(): Promise<void> {
    if (this.disposed || this.retryQueue.length === 0) {
      return;
    }
    const batch = this.retryQueue;
    this.retryQueue = [];
    try {
      const inserted = await this.persistence.persistBatch(batch);
      this.processedEvents += inserted;
      this.retryDelay = RETRY_BASE_DELAY_MS;
    } catch (error) {
      this.recordError(`Unable to persist queued file activity: ${messageOf(error)}`);
      this.retryDelay = Math.min(RETRY_MAX_DELAY_MS, this.retryDelay * 2);
      this.retryQueue = [...batch, ...this.retryQueue].slice(-MAX_RETRY_EVENTS);
      this.scheduleRetry();
    }
  }

  private seedDefaultDirectories(): void {
    if (this.db.settings.get(MONITORING_SETTING_KEYS.defaultsInitialized) === 'true') {
      return;
    }
    if (this.db.monitoredDirectories.count() === 0) {
      for (const root of defaultDevelopmentRoots()) {
        if (!this.exclusions.validateRoot(root).ok) {
          continue;
        }
        const overlaps = this.db.monitoredDirectories
          .list()
          .some(
            (existing) =>
              isSameOrWithin(root, existing.path) || isSameOrWithin(existing.path, root),
          );
        if (!overlaps) {
          this.db.monitoredDirectories.add(root);
        }
      }
    }
    this.db.settings.set(MONITORING_SETTING_KEYS.defaultsInitialized, 'true');
  }

  private recordError(message: string): void {
    this.errors.push(message);
    while (this.errors.length > MAX_ERRORS) {
      this.errors.shift();
    }
  }

  private signature(configuration: MonitoringConfiguration): string {
    return JSON.stringify({
      directories: configuration.excludedDirectories,
      extensions: configuration.excludedExtensions,
      globs: configuration.globPatterns,
    });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}
