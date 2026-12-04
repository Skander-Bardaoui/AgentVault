import type {
  FileAttributionAction,
  FileChangeDetailsDto,
} from '../channels';
import type { ConversationCorrelationHooks } from '../conversation/types';
import type { DatabaseService } from '../db/database';
import type { PersistedFileChange } from '../db/models';
import { MonitoringExclusionService } from '../monitoring/monitoring-exclusion-service';
import { loadMonitoringConfiguration } from '../monitoring/settings';
import { ChangeAttributionService } from './change-attribution-service';
import { FileChangeCorrelationService } from './file-change-correlation-service';
import { FileSnapshotService } from './file-snapshot-service';
import { GitDiffService } from './git-diff-service';
import { PromptExecutionTracker } from './prompt-execution-tracker';
import {
  isCorrelationSettingKey,
  loadCorrelationConfiguration,
  type CorrelationConfiguration,
} from './settings';

const QUEUE_DELAY_MS = 40;
const MAX_CHANGES_PER_TICK = 100;
const REPROCESS_INTERVAL_MS = 60_000;
const REPROCESS_LOOKBACK_MS = 2 * 60 * 60 * 1000;
const REPROCESS_LIMIT = 200;
const STARTUP_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const STARTUP_LIMIT = 500;
const RETENTION_SWEEP_MS = 6 * 60 * 60 * 1000;

export interface PromptFileCorrelationEngineOptions {
  snapshotRootDirectory: string;
  now?: () => number;
  onFileChangeProcessed?: (change: PersistedFileChange) => void;
  onAttributionChanged?: (fileChangeId: string) => void;
}

export interface CorrelationEngineStatus {
  queued: number;
  processed: number;
  recoveredContexts: number;
  gitAvailable: boolean;
}

/**
 * Composes Phase 6 services. File changes are queued (never attributed on a
 * global active-prompt guess) and processed per-change against overlapping
 * prompt execution contexts plus direct agent tool events.
 */
export class PromptFileCorrelationEngine {
  private readonly tracker: PromptExecutionTracker;
  private readonly snapshots: FileSnapshotService;
  private readonly git: GitDiffService;
  private readonly changeCorrelation: FileChangeCorrelationService;
  private readonly attribution: ChangeAttributionService;
  private readonly exclusions: MonitoringExclusionService;

  private configuration: CorrelationConfiguration;
  private queue: PersistedFileChange[] = [];
  private timer: NodeJS.Timeout | null = null;
  private reprocessTimer: NodeJS.Timeout | null = null;
  private retentionTimer: NodeJS.Timeout | null = null;
  private disposed = false;
  private processed = 0;
  private recoveredContexts = 0;

  readonly hooks: ConversationCorrelationHooks;
  private readonly onFileChangeProcessed?: (change: PersistedFileChange) => void;
  private readonly onAttributionChanged?: (fileChangeId: string) => void;

  constructor(
    private readonly db: DatabaseService,
    options: PromptFileCorrelationEngineOptions,
  ) {
    this.onFileChangeProcessed = options.onFileChangeProcessed;
    this.onAttributionChanged = options.onAttributionChanged;
    this.configuration = loadCorrelationConfiguration(db);
    this.exclusions = new MonitoringExclusionService(loadMonitoringConfiguration(db));
    this.git = new GitDiffService(this.configuration.gitEnabled);
    this.tracker = new PromptExecutionTracker(db);
    this.snapshots = new FileSnapshotService(db, {
      rootDirectory: options.snapshotRootDirectory,
      maxBytes: this.configuration.snapshotMaxBytes,
      exclusions: this.exclusions,
      git: this.git,
    });
    this.changeCorrelation = new FileChangeCorrelationService(db, this.tracker);
    this.attribution = new ChangeAttributionService(db, this.snapshots, this.git);

    this.hooks = {
      onPromptStarted: (promptId) => {
        this.tracker.ensureContext(promptId);
      },
      onPromptCompleted: (promptId) => {
        this.tracker.completePrompt(promptId);
        this.enqueuePending(REPROCESS_LOOKBACK_MS, REPROCESS_LIMIT);
      },
      onToolEvent: (event) => {
        if (event.filePath) {
          this.enqueuePending(30 * 60 * 1000, REPROCESS_LIMIT);
        }
      },
      onSessionEnded: (sessionId, timestamp) => {
        this.tracker.interruptSession(sessionId, timestamp);
      },
    };
  }

  initialize(now = Date.now()): CorrelationEngineStatus {
    const recovery = this.tracker.initialize(now);
    this.recoveredContexts = recovery.recovered;
    this.purgeExpiredSnapshots(now);
    this.enqueuePending(STARTUP_LOOKBACK_MS, STARTUP_LIMIT);
    this.reprocessTimer = setInterval(() => {
      if (this.disposed) return;
      try {
        this.tracker.sweep(Date.now());
        this.enqueuePending(REPROCESS_LOOKBACK_MS, REPROCESS_LIMIT);
      } catch (error) {
        console.error('[correlation] reprocess sweep failed:', error);
      }
    }, REPROCESS_INTERVAL_MS);
    unref(this.reprocessTimer);
    this.retentionTimer = setInterval(() => {
      if (this.disposed) return;
      try {
        this.purgeExpiredSnapshots(Date.now());
      } catch (error) {
        console.error('[correlation] snapshot retention failed:', error);
      }
    }, RETENTION_SWEEP_MS);
    unref(this.retentionTimer);
    this.schedule();
    return this.getStatus();
  }

  getStatus(): CorrelationEngineStatus {
    return {
      queued: this.queue.length,
      processed: this.processed,
      recoveredContexts: this.recoveredContexts,
      gitAvailable: this.git.available,
    };
  }

  queueChanges(changes: PersistedFileChange[]): void {
    if (this.disposed || changes.length === 0) return;
    this.queue.push(...changes);
    this.schedule();
  }

  processNow(): void {
    if (this.disposed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.drain();
  }

  getFileChangeDetails(fileChangeId: string): FileChangeDetailsDto {
    return this.attribution.getDetails(fileChangeId);
  }

  setFileAttribution(
    fileChangeId: string,
    action: FileAttributionAction,
    promptId: string | null,
  ): FileChangeDetailsDto {
    const details = this.attribution.applyManual(fileChangeId, action, promptId);
    this.notifyAttributionChanged(fileChangeId);
    return details;
  }

  reloadConfiguration(): void {
    this.configuration = loadCorrelationConfiguration(this.db);
    this.git.setEnabled(this.configuration.gitEnabled);
    this.exclusions.update(loadMonitoringConfiguration(this.db));
  }

  static isSettingKey(key: string): boolean {
    return isCorrelationSettingKey(key);
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.reprocessTimer) {
      clearInterval(this.reprocessTimer);
      this.reprocessTimer = null;
    }
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
  }

  private enqueuePending(lookbackMs: number, limit: number): void {
    if (this.disposed) return;
    try {
      const pending = this.db.fileAttributions.listPending(
        new Date(Date.now() - lookbackMs).toISOString(),
        limit,
      );
      if (pending.length > 0) {
        this.queue.push(...pending);
        this.schedule();
      }
    } catch (error) {
      console.error('[correlation] pending lookup failed:', error);
    }
  }

  private schedule(): void {
    if (this.disposed || this.timer || this.queue.length === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.drain();
    }, QUEUE_DELAY_MS);
    unref(this.timer);
  }

  private drain(): void {
    if (this.disposed) return;
    const batch = this.queue.splice(0, MAX_CHANGES_PER_TICK);
    for (const change of batch) {
      try {
        this.processChange(change);
        this.processed += 1;
      } catch (error) {
        console.error(`[correlation] failed to correlate ${change.id}:`, error);
      }
    }
    if (this.queue.length > 0) {
      this.schedule();
    }
  }

  private processChange(change: PersistedFileChange): void {
    const existingSnapshots = this.db.fileSnapshots.listByFileChange(change.id);
    const hasBefore = existingSnapshots.some((entry) => entry.phase === 'before');
    const hasAfter = existingSnapshots.some((entry) => entry.phase === 'after');
    if (!hasBefore || !hasAfter) {
      this.snapshots.captureForChange(change);
    }
    const decision = this.changeCorrelation.correlate(change);
    this.attribution.persistDecision(change, decision);
    if (this.onFileChangeProcessed) {
      try {
        this.onFileChangeProcessed(change);
      } catch (error) {
        console.error(`[correlation] post-processing hook failed for ${change.id}:`, error);
      }
    }
  }

  private notifyAttributionChanged(fileChangeId: string): void {
    if (!this.onAttributionChanged) return;
    try {
      this.onAttributionChanged(fileChangeId);
    } catch (error) {
      console.error(`[correlation] attribution hook failed for ${fileChangeId}:`, error);
    }
  }

  private purgeExpiredSnapshots(now: number): void {
    const cutoff = new Date(
      now - this.configuration.snapshotRetentionDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    this.snapshots.purgeOlderThan(cutoff);
  }
}

function unref(timer: NodeJS.Timeout): void {
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}
