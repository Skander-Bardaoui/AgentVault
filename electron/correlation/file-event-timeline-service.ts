import type { PromptFileDto, PromptTimelineEventDto } from '../channels';
import type { ConversationEventRecord } from '../db/repositories/conversation-events';

interface TimelineEventsSource {
  listForPrompt(promptId: string): ConversationEventRecord[];
}

const OPERATION_LABEL: Record<PromptFileDto['operation'], string> = {
  created: 'Created',
  modified: 'Modified',
  deleted: 'Deleted',
  renamed: 'Renamed',
};

interface TimelinePrompt {
  id: string;
  sentAt: string;
  responseStartedAt: string | null;
  completedAt: string | null;
}

const MAX_TIMELINE_EVENTS = 200;

function fileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function typeOrder(type: PromptTimelineEventDto['type']): number {
  switch (type) {
    case 'prompt_submitted':
      return 0;
    case 'response_started':
      return 1;
    case 'tool_started':
      return 2;
    case 'tool_completed':
      return 3;
    case 'file_change':
      return 4;
    case 'capture_error':
      return 5;
    case 'prompt_completed':
      return 9;
    default:
      return 6;
  }
}

/**
 * Builds the per-prompt timeline from captured conversation events plus the
 * correlated file changes. Events with equal timestamps keep a deterministic
 * order (tool events before file changes, completion last).
 */
export class FileEventTimelineService {
  constructor(private readonly source: TimelineEventsSource) {}

  build(prompt: TimelinePrompt, files: PromptFileDto[]): PromptTimelineEventDto[] {
    const events: PromptTimelineEventDto[] = [
      {
        id: `prompt:${prompt.id}:submitted`,
        type: 'prompt_submitted',
        timestamp: prompt.sentAt,
        label: 'Prompt submitted',
        detail: null,
        fileChangeId: null,
      },
    ];

    if (prompt.responseStartedAt) {
      events.push({
        id: `prompt:${prompt.id}:response_started`,
        type: 'response_started',
        timestamp: prompt.responseStartedAt,
        label: 'Response started',
        detail: null,
        fileChangeId: null,
      });
    }

    for (const event of this.source.listForPrompt(prompt.id)) {
      if (event.eventType === 'TOOL_STARTED' || event.eventType === 'TOOL_COMPLETED') {
        events.push({
          id: event.id,
          type: event.eventType === 'TOOL_STARTED' ? 'tool_started' : 'tool_completed',
          timestamp: event.occurredAt,
          label:
            event.eventType === 'TOOL_STARTED'
              ? `${event.toolName ?? 'Tool'} started`
              : `${event.toolName ?? 'Tool'} completed`,
          detail: event.filePath,
          fileChangeId: null,
        });
      } else if (event.eventType === 'CAPTURE_ERROR') {
        events.push({
          id: event.id,
          type: 'capture_error',
          timestamp: event.occurredAt,
          label: 'Capture error',
          detail: event.detail,
          fileChangeId: null,
        });
      }
    }

    for (const file of files) {
      events.push({
        id: `file:${file.fileChangeId}`,
        type: 'file_change',
        timestamp: file.eventTimestamp,
        label: `${OPERATION_LABEL[file.operation]} ${fileName(file.filePath)}`,
        detail: file.confidence
          ? `${file.confidence} confidence · ${file.associationMethod ?? 'recorded'}`
          : (file.associationMethod ?? null),
        fileChangeId: file.fileChangeId,
      });
    }

    if (prompt.completedAt) {
      events.push({
        id: `prompt:${prompt.id}:completed`,
        type: 'prompt_completed',
        timestamp: prompt.completedAt,
        label: 'Response completed',
        detail: null,
        fileChangeId: null,
      });
    }

    return events
      .map((event, index) => ({ event, index }))
      .sort((left, right) => {
        if (left.event.timestamp !== right.event.timestamp) {
          return left.event.timestamp < right.event.timestamp ? -1 : 1;
        }
        const order = typeOrder(left.event.type) - typeOrder(right.event.type);
        return order !== 0 ? order : left.index - right.index;
      })
      .slice(0, MAX_TIMELINE_EVENTS)
      .map((entry) => entry.event);
  }
}
