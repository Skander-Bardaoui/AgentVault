import { createHash } from 'node:crypto';
import path from 'node:path';
import type { DatabaseService } from '../../db/database';
import { TranscriptSessionAdapter } from '../transcript-adapter';

const NON_PROMPT_PREFIXES = [
  '<command-',
  '<local-command-',
  '<bash-input>',
  '<bash-stdout>',
  '<bash-stderr>',
  '<system-reminder>',
  '<user-prompt-submit-hook>',
  'Caveat: The messages below were generated',
];

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export class ClaudeCodeConversationAdapter extends TranscriptSessionAdapter {
  constructor(db: DatabaseService, homeDir: string) {
    super(db, path.join(homeDir, '.claude', 'projects'), {
      agentKey: 'claude-code',
      name: 'Claude Code',
      mechanism: 'Official Claude Code JSONL session transcripts',
      sourceLabel: 'Claude Code session logs (~/.claude/projects)',
      captureStatusHint: 'connected',
      captureSource: 'session_log',
    });
  }

  protected detectPrompt(record: Record<string, unknown>): { text: string; id: string } | null {
    if (record.type !== 'user') return null;
    if (record.isCompactSummary === true || record.isVisibleInTranscriptOnly === true) {
      return null;
    }
    const message = asObject(record.message);
    if (message && typeof message.role === 'string' && message.role !== 'user') return null;

    // Only string user content is a typed prompt. Array user content carries
    // tool results or attachments and is handled by the shared tailer.
    const content = message?.content;
    if (typeof content !== 'string') return null;
    const text = content.trim();
    if (text.length === 0) return null;
    if (NON_PROMPT_PREFIXES.some((prefix) => text.startsWith(prefix))) return null;

    const id =
      (typeof record.promptId === 'string' && record.promptId.length > 0
        ? record.promptId
        : null) ??
      (typeof record.uuid === 'string' && record.uuid.length > 0 ? record.uuid : null) ??
      createHash('sha256').update(text).digest('hex').slice(0, 24);
    return { text: content, id };
  }
}
