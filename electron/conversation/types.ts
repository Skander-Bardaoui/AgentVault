import type {
  CaptureCompleteness,
  CaptureSource,
  ConversationCaptureStatus,
  ConversationEventType,
} from '../channels';

export const CONVERSATION_EVENT_TYPES: ConversationEventType[] = [
  'SESSION_STARTED',
  'SESSION_UPDATED',
  'SESSION_ENDED',
  'USER_PROMPT',
  'ASSISTANT_RESPONSE',
  'ASSISTANT_RESPONSE_COMPLETED',
  'TOOL_STARTED',
  'TOOL_COMPLETED',
  'CAPTURE_ERROR',
];

export type EventCaptureSource = Exclude<CaptureSource, 'none'>;

export interface RawConversationEvent {
  agentKey: string;
  eventType: ConversationEventType;
  eventKey: string;
  sessionExternalId: string;
  promptExternalId?: string | null;
  promptText?: string | null;
  responseText?: string | null;
  timestamp: string;
  workingDirectory?: string | null;
  sessionTitle?: string | null;
  toolName?: string | null;
  filePath?: string | null;
  detail?: string | null;
  captureSource: EventCaptureSource;
  captureCompleteness?: CaptureCompleteness;
}

export interface ConversationCorrelationHooks {
  onPromptStarted?(promptId: string): void;
  onPromptCompleted?(promptId: string): void;
  onToolEvent?(event: {
    promptId: string | null;
    filePath: string | null;
    timestamp: string;
  }): void;
  onSessionEnded?(sessionId: string, timestamp: string): void;
}

export interface NormalizedConversationEvent extends RawConversationEvent {
  eventKey: string;
  timestamp: string;
}

export interface NormalizeResult {
  events: NormalizedConversationEvent[];
  errors: string[];
}

export interface AdapterAvailability {
  available: boolean;
  notSupported: boolean;
  requiresSetup: boolean;
  setupAction: 'install_opencode_plugin' | null;
  detail: string;
}

export interface AdapterSetupResult {
  ok: boolean;
  detail: string;
}

export interface AdapterPollResult {
  events: RawConversationEvent[];
  availability: AdapterAvailability;
  errors: string[];
  hasMore: boolean;
}

export interface AgentConversationAdapter {
  readonly agentKey: string;
  readonly name: string;
  readonly mechanism: string;
  readonly sourceLabel: string;
  readonly supported: boolean;
  readonly captureStatusHint: ConversationCaptureStatus;
  poll(): Promise<AdapterPollResult>;
  availability?(): AdapterAvailability;
  setIncludeHistory?(includeHistory: boolean): void;
  acknowledge(): void;
  setup?(): AdapterSetupResult;
  autoSetup?(): AdapterSetupResult | null;
  dispose(): Promise<void>;
}

export interface ConversationSettings {
  enabled: boolean;
  includeHistory: boolean;
  intervalMs: number;
}

export interface ConversationProjectMatch {
  path: string;
  name: string;
}

export interface PersistSummary {
  inserted: number;
  duplicates: number;
  captureErrors: number;
}
