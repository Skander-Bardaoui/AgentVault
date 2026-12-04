import type { ConversationCaptureStatus } from '../../channels';
import type {
  AdapterAvailability,
  AdapterPollResult,
  AgentConversationAdapter,
} from '../types';

/**
 * Adapters for agents without a documented prompt/response capture mechanism.
 * They report the limitation explicitly and never emit conversation data.
 */
export class UnsupportedConversationAdapter implements AgentConversationAdapter {
  readonly supported = false;
  readonly captureStatusHint: ConversationCaptureStatus = 'not_supported';

  constructor(
    readonly agentKey: string,
    readonly name: string,
    readonly mechanism: string,
    readonly sourceLabel: string,
    private readonly reason: string,
  ) {}

  async poll(): Promise<AdapterPollResult> {
    return {
      events: [],
      availability: this.availability(),
      errors: [],
      hasMore: false,
    };
  }

  acknowledge(): void {}

  async dispose(): Promise<void> {}

  availability(): AdapterAvailability {
    return {
      available: false,
      notSupported: true,
      requiresSetup: false,
      setupAction: null,
      detail: this.reason,
    };
  }
}
