import type {
  AgentCapabilityDto,
  AgentCapabilityKey,
  AgentCapabilityStatus,
  AgentCapabilitySummaryDto,
  IntegrationStatus,
} from '../channels';
import type { AgentDefinition } from './types';

export const CAPABILITY_ORDER: AgentCapabilityKey[] = [
  'session_detection',
  'prompt_capture',
  'response_capture',
  'file_change_attribution',
  'tool_execution_events',
  'process_detection',
];

export const CAPABILITY_LABELS: Record<AgentCapabilityKey, string> = {
  process_detection: 'Process detection',
  session_detection: 'Session detection',
  prompt_capture: 'Prompt capture',
  response_capture: 'Response capture',
  file_change_attribution: 'File-change attribution',
  tool_execution_events: 'Tool execution events',
};

const DEFAULT_DETAILS: Record<AgentCapabilityKey, string> = {
  process_detection: 'Running processes are detected through read-only process scanning.',
  session_detection: 'Session detection is not implemented yet.',
  prompt_capture: 'Prompt capture is not implemented yet.',
  response_capture: 'Response capture is not implemented yet.',
  file_change_attribution:
    'Global file monitoring records changes, but agent attribution is not configured.',
  tool_execution_events: 'Tool execution events are not available yet.',
};

export class AgentCapabilityService {
  build(definition: AgentDefinition): AgentCapabilityDto[] {
    return CAPABILITY_ORDER.map((key) => ({
      key,
      label: CAPABILITY_LABELS[key],
      status: definition.defaultCapabilities[key],
      detail:
        definition.defaultCapabilityDetails?.[key] ??
        DEFAULT_DETAILS[key],
    }));
  }

  summarize(
    agentKey: string,
    agentName: string,
    integrationStatus: IntegrationStatus,
    capabilities: AgentCapabilityDto[],
  ): AgentCapabilitySummaryDto {
    const count = (status: AgentCapabilityStatus): number =>
      capabilities.filter((capability) => capability.status === status).length;
    return {
      agentKey,
      agentName,
      integrationStatus,
      capabilities,
      supportedCount: count('supported'),
      partialCount: count('partial'),
      notSupportedCount: count('not_supported'),
      notConfiguredCount: count('not_configured'),
    };
  }
}
