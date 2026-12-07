import { createHash } from 'node:crypto';
import type { PromptRef } from '../db/repositories/prompts';
import type { DatabaseService } from '../db/database';
import type { NormalizedConversationEvent } from './types';

export interface CapturedPrompt {
  prompt: PromptRef;
  created: boolean;
}

export function promptKeyForEvent(
  sessionId: string,
  event: NormalizedConversationEvent,
): string {
  if (event.promptExternalId) return event.promptExternalId;
  return createHash('sha256')
    .update(`${sessionId}|${event.timestamp}|${event.promptText ?? ''}`)
    .digest('hex')
    .slice(0, 32);
}

export class PromptCaptureService {
  constructor(private readonly db: DatabaseService) {}

  find(sessionId: string, promptExternalId: string | null | undefined): PromptRef | null {
    if (!promptExternalId) return null;
    return this.db.prompts.findRefByExternal(sessionId, promptExternalId);
  }

  findOrCreate(
    sessionId: string,
    event: NormalizedConversationEvent,
  ): CapturedPrompt | null {
    if (!event.promptText || event.promptText.trim().length === 0) {
      return null;
    }
    const externalPromptId = promptKeyForEvent(sessionId, event);
    const existing = this.db.prompts.findRefByExternal(sessionId, externalPromptId);
    if (existing) {
      return { prompt: existing, created: false };
    }
    const prompt = this.db.prompts.createRef({
      sessionId,
      externalPromptId,
      sequenceNumber: this.db.prompts.nextSequence(sessionId),
      promptText: event.promptText,
      status: 'in_progress',
      sentAt: event.timestamp,
      captureSource: event.captureSource,
      captureCompleteness: 'partial',
    });
    return { prompt, created: true };
  }
}
