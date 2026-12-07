import type { PromptRef } from '../db/repositories/prompts';
import type { DatabaseService } from '../db/database';

function normalize(text: string): string {
  return text.trim();
}

export class ResponseCaptureService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Applies an assistant text segment to a prompt. Handles agents that stream
   * cumulative snapshots as well as agents that emit independent segments.
   * Returns null when the prompt is unknown — responses are never attached to
   * invented prompts.
   */
  append(promptId: string, text: string, timestamp: string): PromptRef | null {
    const segment = text.trim();
    if (segment.length === 0) return this.db.prompts.getRefById(promptId);

    const prompt = this.db.prompts.getRefById(promptId);
    if (!prompt) return null;

    const existing = prompt.responseText ?? '';
    const merged = this.merge(existing, segment);
    if (merged === null) {
      return prompt;
    }

    return this.db.prompts.updateRef(promptId, {
      responseText: merged,
      responseStartedAt: prompt.responseStartedAt ?? timestamp,
      status: prompt.status === 'completed' ? 'in_progress' : prompt.status,
      captureCompleteness: 'partial',
    });
  }

  complete(promptId: string, timestamp: string): PromptRef | null {
    const prompt = this.db.prompts.getRefById(promptId);
    if (!prompt) return null;
    const hasResponse = (prompt.responseText ?? '').trim().length > 0;
    return this.db.prompts.updateRef(promptId, {
      status: 'completed',
      completedAt: timestamp,
      captureCompleteness: hasResponse ? 'complete' : 'partial',
    });
  }

  private merge(existing: string, segment: string): string | null {
    if (existing.length === 0) return segment;
    if (existing === segment) return null;
    if (normalize(existing) === normalize(segment)) return null;
    // Streamed cumulative snapshot replaces the previous partial text.
    if (segment.startsWith(existing)) return segment;
    // An older cumulative snapshot arrived late; keep the newer text.
    if (existing.startsWith(segment)) return null;
    // Repeated tail of the stored text is a duplicate emission.
    if (existing.endsWith(segment)) return null;
    return `${existing}\n\n${segment}`;
  }
}
