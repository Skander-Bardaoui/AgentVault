import { createHash } from 'node:crypto';
import path from 'node:path';
import type { DatabaseService } from '../../db/database';
import { TranscriptSessionAdapter } from '../transcript-adapter';

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textBlocks(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((block) => {
      const item = asObject(block);
      return item && item.type === 'text' && typeof item.text === 'string' ? item.text : '';
    })
    .filter((text) => text.length > 0)
    .join('\n');
}

export class QoderConversationAdapter extends TranscriptSessionAdapter {
  constructor(db: DatabaseService, homeDir: string) {
    super(db, path.join(homeDir, '.qoder', 'projects'), {
      agentKey: 'qoder',
      name: 'Qoder',
      mechanism: 'Official Qoder JSONL session transcripts',
      sourceLabel: 'Qoder session logs (~/.qoder/projects)',
      captureStatusHint: 'connected',
      captureSource: 'session_log',
    });
  }

  protected detectPrompt(record: Record<string, unknown>): { text: string; id: string } | null {
    if (record.type !== 'user') return null;
    const message = asObject(record.message);
    const origin =
      asObject(record.origin) ?? asObject(message?.origin) ?? asObject(record.messageOrigin);
    const humanInput =
      asObject(record.humanInput) ?? asObject(message?.humanInput) ?? null;
    const originKind = typeof origin?.kind === 'string' ? origin.kind : null;

    // Verified Qoder transcripts mark typed prompts with origin.kind === "human"
    // or carry a humanInput object. Array-content user records without those
    // markers are transcript scaffolding (tool results/context), not prompts.
    if (originKind !== 'human' && !humanInput) {
      return null;
    }

    const content = message?.content;
    const text =
      (typeof content === 'string' ? content : textBlocks(content)) ||
      (typeof humanInput?.text === 'string' ? humanInput.text : '');
    if (text.trim().length === 0) return null;

    const id =
      (typeof record.promptId === 'string' && record.promptId.length > 0
        ? record.promptId
        : null) ??
      (typeof record.uuid === 'string' && record.uuid.length > 0 ? record.uuid : null) ??
      createHash('sha256').update(text).digest('hex').slice(0, 24);
    return { text, id };
  }
}
