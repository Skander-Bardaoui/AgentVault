import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  AttributionEvidenceSource,
  CodeSymbolChangeDto,
  FileAnalysisDto,
  FileChangeDto,
  FileSnapshotDto,
} from '../channels';
import { FileSnapshotService } from '../correlation/file-snapshot-service';
import type { DatabaseService } from '../db/database';
import type {
  InheritedSymbolAttribution,
  NewCodeSymbolChange,
  NewFileAnalysis,
  PersistedFileChange,
} from '../db/models';
import { nowIso } from '../db/time';
import { compareExtractions } from './ast-comparison-service';
import { CodeAnalysisEngine } from './code-analysis-engine';
import { CodeChangePersistenceService } from './code-change-persistence-service';
import { LanguageDetectionService } from './languages';
import {
  loadCodeAnalysisConfiguration,
  type CodeAnalysisConfiguration,
} from './settings';
import type {
  AnalysisEngineRequest,
  AnalysisEngineResult,
  ExtractedFile,
  ExtractedSymbol,
} from './types';
import type { AnalysisWorkerResponse } from './worker-protocol';

const QUEUE_DELAY_MS = 30;
const MAX_CHANGES_PER_TICK = 4;
const STARTUP_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const STARTUP_LIMIT = 500;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const SWEEP_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const SWEEP_LIMIT = 100;

export interface CodeAnalysisServiceOptions {
  /** Directory that holds Phase 6 snapshot objects (used only for reads). */
  snapshotRootDirectory: string;
  /** Tests run the engine in-process; the app uses a worker thread. */
  useWorker?: boolean;
  workerPath?: string;
}

export interface CodeAnalysisStatus {
  queued: number;
  processed: number;
  failed: number;
  workerAvailable: boolean;
}

interface AttributionTarget {
  id: string;
  sessionId: string | null;
  changeSource: string;
}

function emptyFile(language: ExtractedFile['language']): ExtractedFile {
  return { language, symbols: [], imports: [], syntaxErrorCount: 0, truncated: false };
}

function parseCachedFile(
  language: ExtractedFile['language'],
  symbolsJson: string,
  importsJson: string,
  syntaxErrorCount: number,
): ExtractedFile | null {
  try {
    const symbols = JSON.parse(symbolsJson) as ExtractedSymbol[];
    const imports = JSON.parse(importsJson) as string[];
    if (!Array.isArray(symbols) || !Array.isArray(imports)) return null;
    return { language, symbols, imports, syntaxErrorCount, truncated: false };
  } catch {
    return null;
  }
}

/**
 * Reads verified snapshots, runs Tree-sitter analysis off the main thread, and
 * writes one durable analysis per file change. Repeated correlation passes and
 * startup sweeps skip file changes that already have an analysis row.
 */
export class CodeAnalysisService {
  private configuration: CodeAnalysisConfiguration;
  private readonly snapshots: FileSnapshotService;
  private readonly persistence: CodeChangePersistenceService;
  private readonly useWorker: boolean;
  private readonly workerPath: string;

  private queue: PersistedFileChange[] = [];
  private readonly queuedIds = new Set<string>();
  private readonly inFlightIds = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private draining = false;
  private disposed = false;
  private processed = 0;
  private failed = 0;

  private worker: Worker | null = null;
  private workerFailed = false;
  private nextRequestId = 1;
  private readonly workerRequests = new Map<
    number,
    { resolve: (result: AnalysisEngineResult) => void; reject: (error: Error) => void }
  >();
  private fallbackEngine: CodeAnalysisEngine | null = null;

  constructor(
    private readonly db: DatabaseService,
    options: CodeAnalysisServiceOptions,
  ) {
    this.configuration = loadCodeAnalysisConfiguration(db);
    this.snapshots = new FileSnapshotService(db, {
      rootDirectory: options.snapshotRootDirectory,
      maxBytes: this.configuration.maxFileBytes,
    });
    this.persistence = new CodeChangePersistenceService(db);
    this.useWorker = options.useWorker ?? true;
    this.workerPath = options.workerPath ?? path.join(__dirname, 'code-analysis-worker.js');
  }

  initialize(now = Date.now()): void {
    if (this.disposed) return;
    const lookback = new Date(now - STARTUP_LOOKBACK_MS).toISOString();
    for (const change of this.db.codeIntelligence.listUnanalyzedChanges(lookback, STARTUP_LIMIT)) {
      this.enqueue(change);
    }
    this.sweepTimer = setInterval(() => {
      if (this.disposed) return;
      try {
        const since = new Date(Date.now() - SWEEP_LOOKBACK_MS).toISOString();
        for (const change of this.db.codeIntelligence.listUnanalyzedChanges(
          since,
          SWEEP_LIMIT,
        )) {
          this.enqueue(change);
        }
      } catch (error) {
        console.error('[codeintel] unanalyzed sweep failed:', error);
      }
    }, SWEEP_INTERVAL_MS);
    unref(this.sweepTimer);
    this.schedule();
  }

  enqueue(change: PersistedFileChange): void {
    if (this.disposed) return;
    if (this.queuedIds.has(change.id) || this.inFlightIds.has(change.id)) return;
    if (!LanguageDetectionService.detect(change.filePath)) return;
    if (this.db.codeIntelligence.getStatus(change.id) !== null) return;
    this.queue.push(change);
    this.queuedIds.add(change.id);
    this.schedule();
  }

  async analyzeChange(
    change: PersistedFileChange,
    options: { force?: boolean } = {},
  ): Promise<FileAnalysisDto | null> {
    const language = LanguageDetectionService.detect(change.filePath);
    if (!language) return null;
    if (!options.force) {
      const existing = this.db.codeIntelligence.getByFileChange(change.id);
      if (existing) return existing;
    }

    const started = Date.now();
    const attribution = this.resolveAttribution(change);
    try {
      const snapshots = this.readSnapshots(change, language);
      if ('retry' in snapshots) {
        // Correlation captures snapshots asynchronously; retry from the sweep
        // instead of persisting a terminal "skipped" row.
        return null;
      }
      if ('skip' in snapshots) {
        return this.persist(change, language, attribution, {
          status: 'skipped',
          detail: snapshots.skip,
          importsAdded: [],
          importsRemoved: [],
          syntaxErrorCount: 0,
          changes: [],
          beforeSha256: snapshots.beforeSha256,
          afterSha256: snapshots.afterSha256,
          durationMs: 0,
        });
      }

      if (
        snapshots.beforeSha256 &&
        snapshots.beforeSha256 === snapshots.afterSha256
      ) {
        return this.persist(change, language, attribution, {
          status: 'unchanged',
          detail: 'Content hash is unchanged; no parsing was needed.',
          importsAdded: [],
          importsRemoved: [],
          syntaxErrorCount: 0,
          changes: [],
          beforeSha256: snapshots.beforeSha256,
          afterSha256: snapshots.afterSha256,
          durationMs: 0,
        });
      }

      const result = await this.analyzeTexts(
        language,
        snapshots.beforeText,
        snapshots.afterText,
        change.filePath,
        snapshots.beforeSha256,
        snapshots.afterSha256,
      );

      const details: string[] = [];
      if (result.syntaxErrorCount > 0) {
        details.push(
          `${result.syntaxErrorCount} syntax error node(s) were skipped; extraction may be partial.`,
        );
      }
      if (result.before.truncated || result.after.truncated) {
        details.push(
          `The symbol limit (${this.configuration.maxSymbolsPerFile}) was reached; analysis is partial.`,
        );
      }

      return this.persist(change, language, attribution, {
        status: 'analyzed',
        detail: details.length > 0 ? details.join(' ') : null,
        importsAdded: result.importsAdded,
        importsRemoved: result.importsRemoved,
        syntaxErrorCount: result.syntaxErrorCount,
        changes: result.changes.map((entry) => ({
          stableIdentifier: entry.stableIdentifier,
          symbolName: entry.symbolName,
          symbolType: entry.symbolType,
          parentSymbol: entry.parentSymbol,
          parentStableIdentifier: entry.parentStableIdentifier,
          changeType: entry.changeType,
          oldSignature: entry.oldSignature,
          newSignature: entry.newSignature,
          oldCode: entry.oldCode,
          newCode: entry.newCode,
          oldStartLine: entry.oldStartLine,
          oldEndLine: entry.oldEndLine,
          newStartLine: entry.newStartLine,
          newEndLine: entry.newEndLine,
          signatureChanged: entry.signatureChanged,
          bodyChanged: entry.bodyChanged,
        })),
        beforeSha256: snapshots.beforeSha256,
        afterSha256: snapshots.afterSha256,
        durationMs: result.durationMs || Date.now() - started,
      });
    } catch (error) {
      this.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      return this.persist(change, language, attribution, {
        status: 'error',
        detail: message.slice(0, 1000),
        importsAdded: [],
        importsRemoved: [],
        syntaxErrorCount: 0,
        changes: [],
        beforeSha256: change.oldContentHash,
        afterSha256: change.newContentHash,
        durationMs: Date.now() - started,
      });
    }
  }

  refreshAttribution(fileChangeId: string): void {
    if (this.db.codeIntelligence.getStatus(fileChangeId) === null) return;
    const change = this.db.fileChanges.getById(fileChangeId);
    if (!change) return;
    const target: AttributionTarget = {
      id: change.id,
      sessionId: change.sessionId,
      changeSource: change.changeSource,
    };
    this.persistence.updateAttribution(
      fileChangeId,
      this.resolveAttribution(target),
    );
  }

  reloadConfiguration(): void {
    this.configuration = loadCodeAnalysisConfiguration(this.db);
  }

  getStatus(): CodeAnalysisStatus {
    return {
      queued: this.queue.length,
      processed: this.processed,
      failed: this.failed,
      workerAvailable: this.worker !== null && !this.workerFailed,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    this.queuedIds.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const pending of this.workerRequests.values()) {
      pending.reject(new Error('Code analysis service disposed.'));
    }
    this.workerRequests.clear();
    if (this.worker) {
      void this.worker.terminate();
      this.worker = null;
    }
    this.fallbackEngine?.dispose();
    this.fallbackEngine = null;
  }

  private schedule(): void {
    if (this.disposed || this.timer || this.queue.length === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain();
    }, QUEUE_DELAY_MS);
    unref(this.timer);
  }

  private async drain(): Promise<void> {
    if (this.disposed || this.draining) return;
    this.draining = true;
    try {
      let processedThisTick = 0;
      while (!this.disposed && this.queue.length > 0 && processedThisTick < MAX_CHANGES_PER_TICK) {
        const change = this.queue.shift();
        if (!change) break;
        this.queuedIds.delete(change.id);
        if (this.inFlightIds.has(change.id)) continue;
        this.inFlightIds.add(change.id);
        processedThisTick += 1;
        try {
          const result = await this.analyzeChange(change);
          if (result) this.processed += 1;
        } catch (error) {
          console.error(`[codeintel] analysis failed for ${change.id}:`, error);
        } finally {
          this.inFlightIds.delete(change.id);
        }
      }
    } finally {
      this.draining = false;
      if (!this.disposed && this.queue.length > 0) this.schedule();
    }
  }

  private readSnapshots(
    change: PersistedFileChange,
    language: ExtractedFile['language'],
  ):
    | {
        beforeText: string;
        afterText: string;
        beforeSha256: string | null;
        afterSha256: string | null;
        language: ExtractedFile['language'];
      }
    | { retry: true }
    | { skip: string; beforeSha256: string | null; afterSha256: string | null } {
    const before = this.db.fileSnapshots.getByChangeAndPhase(change.id, 'before');
    const after = this.db.fileSnapshots.getByChangeAndPhase(change.id, 'after');

    const needsBefore = change.operation !== 'created';
    const needsAfter = change.operation !== 'deleted';
    if ((needsBefore && !before) || (needsAfter && !after)) {
      return { retry: true };
    }

    const beforeState = this.readSnapshotPhase(before, 'before');
    const afterState = this.readSnapshotPhase(after, 'after');

    if (needsBefore && 'error' in beforeState) {
      return { skip: beforeState.error, beforeSha256: beforeState.sha256, afterSha256: afterState.sha256 };
    }
    if (needsAfter && 'error' in afterState) {
      return { skip: afterState.error, beforeSha256: beforeState.sha256, afterSha256: afterState.sha256 };
    }

    return {
      beforeText: needsBefore && 'text' in beforeState ? beforeState.text : '',
      afterText: needsAfter && 'text' in afterState ? afterState.text : '',
      beforeSha256: needsBefore ? beforeState.sha256 : null,
      afterSha256: needsAfter ? afterState.sha256 : null,
      language,
    };
  }

  private readSnapshotPhase(
    snapshot: FileSnapshotDto | null,
    phase: 'before' | 'after',
  ): { text: string; sha256: string | null } | { error: string; sha256: string | null } {
    if (!snapshot) {
      return {
        error: `No ${phase} snapshot was captured, so this change cannot be analyzed.`,
        sha256: null,
      };
    }
    if (snapshot.status !== 'stored') {
      return {
        error: `The ${phase} snapshot is ${snapshot.status}${
          snapshot.reason ? `: ${snapshot.reason}` : ''
        }`,
        sha256: snapshot.sha256,
      };
    }
    const content = this.snapshots.readSnapshotText(snapshot, this.configuration.maxFileBytes);
    if (!content) {
      return {
        error: `The ${phase} snapshot could not be read as text.`,
        sha256: snapshot.sha256,
      };
    }
    if (content.truncated) {
      return {
        error: `The ${phase} snapshot exceeds the ${this.configuration.maxFileBytes} byte analysis limit.`,
        sha256: snapshot.sha256,
      };
    }
    return { text: content.text, sha256: snapshot.sha256 };
  }

  private async analyzeTexts(
    language: ExtractedFile['language'],
    beforeText: string,
    afterText: string,
    filePath: string,
    beforeSha256: string | null,
    afterSha256: string | null,
  ): Promise<AnalysisEngineResult> {
    const cachedBefore = beforeSha256
      ? this.loadCache(beforeSha256, language)
      : emptyFile(language);
    const cachedAfter = afterSha256 ? this.loadCache(afterSha256, language) : emptyFile(language);

    if (cachedBefore && cachedAfter) {
      const started = Date.now();
      const comparison = compareExtractions(cachedBefore, cachedAfter);
      return {
        language,
        before: cachedBefore,
        after: cachedAfter,
        changes: comparison.changes,
        importsAdded: comparison.importsAdded,
        importsRemoved: comparison.importsRemoved,
        syntaxErrorCount: Math.max(
          cachedBefore.syntaxErrorCount,
          cachedAfter.syntaxErrorCount,
        ),
        durationMs: Date.now() - started,
      };
    }

    const request: AnalysisEngineRequest = {
      language,
      filePath,
      beforeText,
      afterText,
      maxSymbols: this.configuration.maxSymbolsPerFile,
    };
    const result = await this.runEngine(request);

    if (beforeSha256 && !result.before.truncated) {
      this.storeCache(beforeSha256, result.before, Buffer.byteLength(beforeText, 'utf8'));
    }
    if (afterSha256 && !result.after.truncated) {
      this.storeCache(afterSha256, result.after, Buffer.byteLength(afterText, 'utf8'));
    }
    return result;
  }

  private loadCache(
    sha256: string,
    language: ExtractedFile['language'],
  ): ExtractedFile | null {
    const cached = this.db.codeIntelligence.getCache(sha256, language);
    if (!cached) return null;
    return parseCachedFile(
      language,
      cached.symbolsJson,
      cached.importsJson,
      cached.syntaxErrorCount,
    );
  }

  private storeCache(
    sha256: string,
    file: ExtractedFile,
    sizeBytes: number,
  ): void {
    try {
      this.db.codeIntelligence.putCache({
        sha256,
        language: file.language,
        sizeBytes,
        symbolsJson: JSON.stringify(file.symbols),
        importsJson: JSON.stringify(file.imports),
        syntaxErrorCount: file.syntaxErrorCount,
        extractedAt: nowIso(),
      });
    } catch (error) {
      console.error('[codeintel] failed to update the parse cache:', error);
    }
  }

  private async runEngine(request: AnalysisEngineRequest): Promise<AnalysisEngineResult> {
    if (!this.useWorker || this.workerFailed) {
      return this.inProcessEngine().analyze(request);
    }
    try {
      return await this.workerRequest(request);
    } catch (error) {
      if (this.workerFailed) {
        return this.inProcessEngine().analyze(request);
      }
      throw error;
    }
  }

  private inProcessEngine(): CodeAnalysisEngine {
    this.fallbackEngine ??= new CodeAnalysisEngine();
    return this.fallbackEngine;
  }

  private workerRequest(request: AnalysisEngineRequest): Promise<AnalysisEngineResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      this.workerFailed = true;
      return this.inProcessEngine().analyze(request);
    }
    const id = this.nextRequestId++;
    return new Promise<AnalysisEngineResult>((resolve, reject) => {
      this.workerRequests.set(id, { resolve, reject });
      worker.postMessage({ id, request });
    });
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(this.workerPath);
      worker.unref();
      worker.on('message', (message: AnalysisWorkerResponse) => {
        const pending = this.workerRequests.get(message.id);
        if (!pending) return;
        this.workerRequests.delete(message.id);
        if (message.ok) {
          pending.resolve(message.result);
        } else {
          pending.reject(new Error(message.error));
        }
      });
      worker.on('error', (error) => {
        this.workerFailed = true;
        this.worker = null;
        console.error('[codeintel] analysis worker failed:', error);
        for (const pending of this.workerRequests.values()) {
          pending.reject(error instanceof Error ? error : new Error(String(error)));
        }
        this.workerRequests.clear();
      });
      worker.on('exit', (code) => {
        if (this.worker === worker) this.worker = null;
        if (code !== 0 && !this.disposed) {
          this.workerFailed = true;
          for (const pending of this.workerRequests.values()) {
            pending.reject(new Error(`Analysis worker exited with code ${code}.`));
          }
          this.workerRequests.clear();
        }
      });
      this.worker = worker;
      return worker;
    } catch (error) {
      console.error('[codeintel] could not start the analysis worker:', error);
      this.workerFailed = true;
      return null;
    }
  }

  private persist(
    change: PersistedFileChange,
    language: ExtractedFile['language'],
    attribution: InheritedSymbolAttribution,
    input: {
      status: NewFileAnalysis['status'];
      detail: string | null;
      importsAdded: string[];
      importsRemoved: string[];
      syntaxErrorCount: number;
      changes: NewCodeSymbolChange[];
      beforeSha256: string | null;
      afterSha256: string | null;
      durationMs: number;
    },
  ): FileAnalysisDto {
    return this.persistence.persist(
      change,
      {
        fileChangeId: change.id,
        language,
        analyzer: 'tree-sitter-wasm',
        status: input.status,
        detail: input.detail,
        beforeSha256: input.beforeSha256,
        afterSha256: input.afterSha256,
        importsAdded: input.importsAdded,
        importsRemoved: input.importsRemoved,
        syntaxErrorCount: input.syntaxErrorCount,
        symbolCount: input.changes.length,
        durationMs: input.durationMs,
        analyzedAt: nowIso(),
        attribution,
      },
      input.changes,
    );
  }

  private resolveAttribution(target: AttributionTarget): InheritedSymbolAttribution {
    const attribution = this.db.fileAttributions.getByFileChange(target.id);
    if (attribution) {
      const manualEdit = target.changeSource === 'manual' && !attribution.isManual;
      const evidence: AttributionEvidenceSource[] =
        attribution.evidenceSources.length > 0 ? attribution.evidenceSources : ['none'];
      if (attribution.confidence !== 'unattributed' && !manualEdit) {
        const sessionId = attribution.sessionId ?? target.sessionId;
        const agentId = sessionId
          ? (this.db.sessions.getById(sessionId)?.agentId ?? null)
          : null;
        return {
          confidence: attribution.confidence,
          isManual: attribution.isManual,
          source: attribution.isManual ? 'manual' : 'inherited',
          promptId: attribution.promptId,
          sessionId,
          agentId,
          evidenceSources: evidence,
        };
      }
      return {
        confidence: 'unattributed',
        isManual: attribution.isManual,
        source: 'unattributed',
        promptId: null,
        sessionId: null,
        agentId: null,
        evidenceSources: evidence,
      };
    }
    return {
      confidence: 'unattributed',
      isManual: false,
      source: 'none',
      promptId: null,
      sessionId: null,
      agentId: null,
      evidenceSources: ['none'],
    };
  }
}

function unref(timer: NodeJS.Timeout): void {
  if (typeof timer.unref === 'function') timer.unref();
}
