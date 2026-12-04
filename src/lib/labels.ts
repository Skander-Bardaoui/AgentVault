import type {
  AgentCapabilityStatus,
  AgentDetectionState,
  AgentPresenceState,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  ConversationCaptureStatus,
  DetectionStatus,
  FileOperation,
  IntegrationStatus,
  PromptStatus,
  SessionStatus,
} from '@/types/agentvault';

export const sessionStatusLabel: Record<SessionStatus, string> = {
  active: 'Active',
  idle: 'Idle',
  completed: 'Completed',
};

export const captureCompletenessLabel: Record<CaptureCompleteness, string> = {
  unknown: 'Capture unknown',
  none: 'No capture',
  partial: 'Partial capture',
  complete: 'Full capture',
};

export const captureSourceLabel: Record<CaptureSource, string> = {
  none: 'No source',
  session_log: 'Session log',
  plugin_spool: 'Plugin spool',
};

export const conversationCaptureStatusLabel: Record<ConversationCaptureStatus, string> = {
  connected: 'Connected',
  partial: 'Partial',
  not_supported: 'Not supported',
  unavailable: 'Capture unavailable',
};

export function conversationCaptureStatusTone(
  status: ConversationCaptureStatus,
): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'connected') return 'success';
  if (status === 'partial') return 'warning';
  if (status === 'unavailable') return 'error';
  return 'neutral';
}

export const promptStatusLabel: Record<PromptStatus, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const integrationStatusLabel: Record<IntegrationStatus, string> = {
  integrated: 'Integrated',
  pending_setup: 'Pending Setup',
  not_integrated: 'Not Integrated',
};

export const detectionStatusLabel: Record<DetectionStatus, string> = {
  detected: 'Detected',
  not_detected: 'Not Detected',
  unknown: 'Unknown',
};

export type OperationLabel = 'Created' | 'Modified' | 'Deleted' | 'Renamed';

export const operationLabel: Record<FileOperation, OperationLabel> = {
  created: 'Created',
  modified: 'Modified',
  deleted: 'Deleted',
  renamed: 'Renamed',
};

export const changeSourceLabel: Record<ChangeSource, string> = {
  agent: 'Agent',
  manual: 'Manual',
  unknown: 'Unknown',
};

export const agentPresenceLabel: Record<AgentPresenceState, string> = {
  running: 'Running',
  installed: 'Installed',
  not_detected: 'Not detected',
};

export const agentDetectionStateLabel: Record<AgentDetectionState, string> = {
  active: 'Detection active',
  disabled: 'Detection disabled',
  error: 'Detection error',
};

export const capabilityStatusLabel: Record<AgentCapabilityStatus, string> = {
  supported: 'Supported',
  partial: 'Partial',
  not_supported: 'Not supported',
  not_configured: 'Not configured',
};

export type AgentBadgeTone = 'secondary' | 'tertiary' | 'neutral';

const knownAgentTones: Record<string, AgentBadgeTone> = {
  'claude code': 'secondary',
  cursor: 'secondary',
  'vs code': 'neutral',
  opencode: 'tertiary',
};

const agentTones: AgentBadgeTone[] = ['secondary', 'secondary', 'neutral', 'tertiary'];

export function agentBadgeTone(name: string | null): AgentBadgeTone {
  if (!name) return 'neutral';
  const known = knownAgentTones[name.toLowerCase()];
  if (known) return known;
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) | 0;
  }
  return agentTones[Math.abs(hash) % agentTones.length];
}
