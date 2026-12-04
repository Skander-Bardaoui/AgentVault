import type { AgentCapabilityKey, AgentCapabilityStatus } from '../channels';
import type { AgentDefinition } from './types';

export function capabilityDefaults(
  processStatus: AgentCapabilityStatus,
  processDetail: string,
): {
  defaultCapabilities: Record<AgentCapabilityKey, AgentCapabilityStatus>;
  defaultCapabilityDetails: Partial<Record<AgentCapabilityKey, string>>;
} {
  return {
    defaultCapabilities: {
      process_detection: processStatus,
      session_detection: 'not_supported',
      prompt_capture: 'not_supported',
      response_capture: 'not_supported',
      file_change_attribution: 'not_configured',
      tool_execution_events: 'not_supported',
    },
    defaultCapabilityDetails: {
      process_detection: processDetail,
    },
  };
}

export function agentDefinition(
  input: Omit<
    AgentDefinition,
    'defaultCapabilities' | 'defaultCapabilityDetails'
  > & {
    capabilityOverrides?: Partial<Record<AgentCapabilityKey, AgentCapabilityStatus>>;
    capabilityDetails?: Partial<Record<AgentCapabilityKey, string>>;
  },
  processStatus: AgentCapabilityStatus,
  processDetail: string,
): AgentDefinition {
  const { capabilityOverrides, capabilityDetails, ...definition } = input;
  const defaults = capabilityDefaults(processStatus, processDetail);
  return {
    ...definition,
    defaultCapabilities: {
      ...defaults.defaultCapabilities,
      ...capabilityOverrides,
    },
    defaultCapabilityDetails: {
      ...defaults.defaultCapabilityDetails,
      ...capabilityDetails,
    },
  };
}
