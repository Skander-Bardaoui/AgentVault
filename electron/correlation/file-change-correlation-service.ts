import type { DatabaseService } from '../db/database';
import type { PersistedFileChange } from '../db/models';
import type { CorrelatableContext } from '../db/repositories/prompt-execution-contexts';
import { isSameOrWithin, pathKey } from '../monitoring/paths';
import {
  CorrelationConfidenceService,
  type ContextEvidence,
  type DirectToolEvidence,
} from './correlation-confidence-service';
import { PromptExecutionTracker, TIMING_TOLERANCE_MS } from './prompt-execution-tracker';
import type { AttributionDecision } from './types';

const TOOL_WINDOW_MS = 30_000;

function contextEvidence(context: CorrelatableContext): ContextEvidence {
  return {
    promptId: context.promptId,
    sessionId: context.sessionId,
    startedAt: context.startedAt,
    active:
      context.status === 'active' ||
      context.promptStatus === 'in_progress' ||
      context.closedAt === null,
  };
}

function usableWorkingDirectory(context: CorrelatableContext): string | null {
  const directory = context.workingDirectory?.trim();
  if (!directory || directory === 'Not reported') return null;
  const key = pathKey(directory);
  if (/^[a-z]:\/?$/.test(key)) return null;
  return directory;
}

/**
 * Correlates a single persisted file change to a prompt. Direct agent tool
 * events that name the exact file win; otherwise containment in an executing
 * prompt's working directory or project is timing evidence only.
 */
export class FileChangeCorrelationService {
  private readonly confidence = new CorrelationConfidenceService();

  constructor(
    private readonly db: DatabaseService,
    private readonly tracker: PromptExecutionTracker,
  ) {}

  correlate(change: PersistedFileChange): AttributionDecision {
    return this.confidence.evaluate(
      {
        directTool: this.directToolEvidence(change),
        sameDirectory: this.sameDirectoryEvidence(change),
        sameProject: this.sameProjectEvidence(change),
      },
      change.timestamp,
    );
  }

  private directToolEvidence(change: PersistedFileChange): DirectToolEvidence | null {
    const at = Date.parse(change.timestamp);
    if (!Number.isFinite(at)) return null;
    const events = this.db.conversationEvents.findToolEventsForPath(
      change.filePath,
      new Date(at - TOOL_WINDOW_MS).toISOString(),
      new Date(at + TOOL_WINDOW_MS).toISOString(),
    );
    let best: DirectToolEvidence | null = null;
    for (const event of events) {
      if (!event.promptId) continue;
      const eventAt = Date.parse(event.occurredAt);
      const deltaMs = Number.isFinite(eventAt) ? Math.abs(eventAt - at) : Number.MAX_SAFE_INTEGER;
      if (!best || deltaMs < best.deltaMs) {
        best = {
          promptId: event.promptId,
          sessionId: event.sessionId,
          toolEventId: event.id,
          deltaMs,
        };
      }
    }
    return best;
  }

  private sameDirectoryEvidence(change: PersistedFileChange): ContextEvidence[] {
    return this.tracker
      .listContextsForChange(change.timestamp, TIMING_TOLERANCE_MS)
      .filter((context) => {
        const directory = usableWorkingDirectory(context);
        return directory !== null && isSameOrWithin(change.filePath, directory);
      })
      .map(contextEvidence);
  }

  private sameProjectEvidence(change: PersistedFileChange): ContextEvidence[] {
    return this.tracker
      .listContextsForChange(change.timestamp, TIMING_TOLERANCE_MS)
      .filter((context) => {
        const directory = usableWorkingDirectory(context);
        if (directory && isSameOrWithin(change.filePath, directory)) return false;
        return context.projectPath ? isSameOrWithin(change.filePath, context.projectPath) : false;
      })
      .map(contextEvidence);
  }
}
