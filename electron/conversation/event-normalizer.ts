import { createHash } from 'node:crypto';
import type { CaptureCompleteness, ConversationEventType } from '../channels';
import {
  CONVERSATION_EVENT_TYPES,
  type NormalizeResult,
  type NormalizedConversationEvent,
  type RawConversationEvent,
} from './types';

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const MAX_EVENT_KEY_LENGTH = 400;
const MAX_EXTERNAL_ID_LENGTH = 240;
const MAX_DETAIL_LENGTH = 2000;
const MAX_WORKING_DIRECTORY_LENGTH = 2048;
const MAX_FILE_PATH_LENGTH = 2048;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function cleanId(value: string | null | undefined, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || CONTROL_CHARACTERS.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function cleanText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  return value.length > 0 ? value : null;
}

function cleanTimestamp(value: string): string {
  if (typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  return new Date().toISOString();
}

function cleanCompleteness(
  value: CaptureCompleteness | undefined,
): CaptureCompleteness {
  return value === 'complete' || value === 'partial' || value === 'none' || value === 'unknown'
    ? value
    : 'partial';
}

export class AgentEventNormalizer {
  normalizeAll(inputs: RawConversationEvent[]): NormalizeResult {
    const events: NormalizedConversationEvent[] = [];
    const errors: string[] = [];
    for (const input of inputs) {
      const normalized = this.normalize(input, errors);
      if (normalized) events.push(normalized);
    }
    return { events, errors };
  }

  private normalize(
    input: RawConversationEvent,
    errors: string[],
  ): NormalizedConversationEvent | null {
    const agentKey = cleanId(input.agentKey, 80);
    if (!agentKey) {
      errors.push('Dropped a conversation event without a valid agent identifier.');
      return null;
    }
    if (!CONVERSATION_EVENT_TYPES.includes(input.eventType)) {
      errors.push(`${agentKey}: dropped an event with an unknown type.`);
      return null;
    }
    const sessionExternalId = cleanId(input.sessionExternalId, MAX_EXTERNAL_ID_LENGTH);
    if (!sessionExternalId) {
      errors.push(`${agentKey}: dropped an event without a session identifier.`);
      return null;
    }

    const eventType: ConversationEventType = input.eventType;
    const promptExternalId = cleanId(input.promptExternalId, MAX_EXTERNAL_ID_LENGTH);
    const promptText = cleanText(input.promptText);
    const responseText = cleanText(input.responseText);
    const timestamp = cleanTimestamp(input.timestamp);

    if (eventType === 'USER_PROMPT' && (!promptText || promptText.trim().length === 0)) {
      errors.push(`${agentKey}: dropped an empty user prompt.`);
      return null;
    }
    if (eventType === 'ASSISTANT_RESPONSE' && (!responseText || responseText.trim().length === 0)) {
      errors.push(`${agentKey}: dropped an empty assistant response segment.`);
      return null;
    }
    if (
      (eventType === 'ASSISTANT_RESPONSE' || eventType === 'ASSISTANT_RESPONSE_COMPLETED') &&
      !promptExternalId
    ) {
      errors.push(`${agentKey}: assistant content arrived without a prompt identifier.`);
      return null;
    }

    let eventKey = cleanId(input.eventKey, MAX_EVENT_KEY_LENGTH);
    if (!eventKey) {
      eventKey = hash(
        [
          agentKey,
          eventType,
          sessionExternalId,
          promptExternalId ?? '',
          timestamp,
          promptText ?? '',
          responseText ?? '',
        ].join('|'),
      );
    }

    const workingDirectory = cleanId(
      input.workingDirectory,
      MAX_WORKING_DIRECTORY_LENGTH,
    );

    return {
      agentKey,
      eventType,
      eventKey,
      sessionExternalId,
      promptExternalId,
      promptText,
      responseText,
      timestamp,
      workingDirectory,
      sessionTitle: cleanId(input.sessionTitle, 200),
      toolName: cleanId(input.toolName, 120),
      filePath: cleanId(input.filePath, MAX_FILE_PATH_LENGTH),
      detail: cleanId(input.detail, MAX_DETAIL_LENGTH),
      captureSource: input.captureSource === 'plugin_spool' ? 'plugin_spool' : 'session_log',
      captureCompleteness: cleanCompleteness(input.captureCompleteness),
    };
  }
}
