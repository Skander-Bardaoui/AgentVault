import type { ConversationEventType } from '../channels';
import type { DatabaseService } from '../db/database';
import type { EnsuredSession } from './session-tracking-service';
import { titleFromPrompt } from './session-tracking-service';
import type { SessionTrackingService } from './session-tracking-service';
import { PromptCaptureService, promptKeyForEvent } from './prompt-capture-service';
import { ResponseCaptureService } from './response-capture-service';
import type {
  ConversationCorrelationHooks,
  NormalizedConversationEvent,
  PersistSummary,
} from './types';
import { nowIso } from '../db/time';
import { withTransaction } from '../db/transaction';

interface PersistOutcome {
  inserted: boolean;
  captureError: boolean;
}

const ERROR_DETAIL_LIMIT = 500;

function errorDetail(event: NormalizedConversationEvent, message: string): string {
  return `${message} (${event.captureSource})`.slice(0, ERROR_DETAIL_LIMIT);
}

export class ConversationPersistenceService {
  private readonly prompts: PromptCaptureService;
  private readonly responses: ResponseCaptureService;

  constructor(
    private readonly db: DatabaseService,
    private readonly sessions: SessionTrackingService,
    private readonly hooks: ConversationCorrelationHooks = {},
  ) {
    this.prompts = new PromptCaptureService(db);
    this.responses = new ResponseCaptureService(db);
  }

  persist(events: NormalizedConversationEvent[]): PersistSummary {
    const summary: PersistSummary = { inserted: 0, duplicates: 0, captureErrors: 0 };
    const effects: Array<() => void> = [];
    withTransaction(this.db.connection, () => {
      for (const event of events) {
        const outcome = this.persistOne(event, effects);
        if (!outcome.inserted) {
          summary.duplicates += 1;
        } else {
          summary.inserted += 1;
        }
        if (outcome.captureError) {
          summary.captureErrors += 1;
        }
      }
    });
    for (const effect of effects) {
      try {
        effect();
      } catch {
        // Correlation must never break conversation capture.
      }
    }
    return summary;
  }

  private persistOne(
    event: NormalizedConversationEvent,
    effects: Array<() => void>,
  ): PersistOutcome {
    if (this.db.conversationEvents.exists(event.agentKey, event.eventKey)) {
      return { inserted: false, captureError: false };
    }

    const ensured = this.sessions.ensureSession(event);
    const session = ensured.session;

    let promptId: string | null = null;
    let promptExternalId: string | null = null;
    let captureError = false;
    let promptCreated = false;

    switch (event.eventType) {
      case 'USER_PROMPT': {
        const captured = this.prompts.findOrCreate(session.id, event);
        if (!captured) {
          return this.recordCaptureError(
            event,
            ensured,
            'USER_PROMPT event carried no prompt text',
          );
        }
        promptId = captured.prompt.id;
        promptExternalId = captured.prompt.externalPromptId;
        promptCreated = captured.created;
        if (captured.created && session.title === `${ensured.agent.name} session`) {
          this.db.sessions.updateCapture(session.id, {
            title: titleFromPrompt(
              event.promptText ?? '',
              titleFromPrompt(event.sessionTitle ?? '', `${ensured.agent.name} session`),
            ),
          });
        }
        this.sessions.refreshCompleteness(session.id);
        break;
      }
      case 'ASSISTANT_RESPONSE':
      case 'ASSISTANT_RESPONSE_COMPLETED': {
        const key = event.promptExternalId ?? (event.promptText ? promptKeyForEvent(session.id, event) : null);
        const prompt = this.prompts.find(session.id, key);
        if (!prompt) {
          captureError = true;
          this.recordCaptureErrorEvent(
            event,
            ensured,
            errorDetail(event, `${event.eventType} could not be correlated to a captured prompt`),
          );
          break;
        }
        promptId = prompt.id;
        promptExternalId = prompt.externalPromptId;
        if (event.eventType === 'ASSISTANT_RESPONSE') {
          this.responses.append(prompt.id, event.responseText ?? '', event.timestamp);
        } else {
          this.responses.complete(prompt.id, event.timestamp);
        }
        this.sessions.refreshCompleteness(session.id);
        break;
      }
      case 'TOOL_STARTED':
      case 'TOOL_COMPLETED': {
        const key = event.promptExternalId ?? null;
        const prompt = this.prompts.find(session.id, key);
        if (prompt) {
          promptId = prompt.id;
          promptExternalId = prompt.externalPromptId;
          this.db.prompts.incrementToolEvents(prompt.id);
        }
        break;
      }
      case 'SESSION_UPDATED': {
        if (event.sessionTitle && event.sessionTitle.trim().length > 0) {
          this.db.sessions.updateCapture(session.id, { title: event.sessionTitle.trim() });
        }
        this.sessions.touch(session.id, event.timestamp);
        break;
      }
      case 'SESSION_ENDED': {
        this.sessions.endSession(session.id, event.timestamp);
        this.db.sessions.updateCapture(session.id, { endedAt: event.timestamp });
        break;
      }
      case 'SESSION_STARTED': {
        if (event.sessionTitle && event.sessionTitle.trim().length > 0) {
          this.db.sessions.updateCapture(session.id, { title: event.sessionTitle.trim() });
        }
        this.sessions.touch(session.id, event.timestamp);
        break;
      }
      case 'CAPTURE_ERROR':
        captureError = true;
        break;
      default:
        break;
    }

    const inserted = this.db.conversationEvents.insert({
      agentKey: event.agentKey,
      eventKey: event.eventKey,
      eventType: event.eventType as ConversationEventType,
      sessionExternalId: event.sessionExternalId,
      promptExternalId: promptExternalId ?? event.promptExternalId ?? null,
      sessionId: ensured.session.id,
      promptId,
      toolName: event.toolName ?? null,
      filePath: event.filePath ?? null,
      detail: event.detail ?? null,
      occurredAt: event.timestamp,
      receivedAt: nowIso(),
    });

    if (inserted) {
      if (event.eventType === 'USER_PROMPT' && promptId && promptCreated) {
        const startedPromptId = promptId;
        effects.push(() => this.hooks.onPromptStarted?.(startedPromptId));
      }
      if (event.eventType === 'ASSISTANT_RESPONSE_COMPLETED' && promptId) {
        const completedPromptId = promptId;
        effects.push(() => this.hooks.onPromptCompleted?.(completedPromptId));
      }
      if (event.eventType === 'TOOL_STARTED' || event.eventType === 'TOOL_COMPLETED') {
        const toolPromptId = promptId;
        const filePath = event.filePath ?? null;
        const timestamp = event.timestamp;
        effects.push(() =>
          this.hooks.onToolEvent?.({
            promptId: toolPromptId,
            filePath,
            timestamp,
          }),
        );
      }
      if (event.eventType === 'SESSION_ENDED') {
        const sessionId = ensured.session.id;
        const timestamp = event.timestamp;
        effects.push(() => this.hooks.onSessionEnded?.(sessionId, timestamp));
      }
    }

    return { inserted, captureError };
  }

  private recordCaptureError(
    event: NormalizedConversationEvent,
    ensured: EnsuredSession,
    detail: string,
  ): PersistOutcome {
    this.recordCaptureErrorEvent(event, ensured, detail);
    return { inserted: true, captureError: true };
  }

  private recordCaptureErrorEvent(
    event: NormalizedConversationEvent,
    ensured: EnsuredSession,
    detail: string,
  ): void {
    this.db.conversationEvents.insert({
      agentKey: event.agentKey,
      eventKey: `${event.eventKey}#capture_error`,
      eventType: 'CAPTURE_ERROR',
      sessionExternalId: event.sessionExternalId,
      promptExternalId: event.promptExternalId ?? null,
      sessionId: ensured.session.id,
      promptId: null,
      toolName: null,
      filePath: null,
      detail: detail.slice(0, ERROR_DETAIL_LIMIT),
      occurredAt: event.timestamp,
      receivedAt: nowIso(),
    });
  }
}
