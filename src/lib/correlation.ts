import type {
  AttributionEvidenceSource,
  CorrelationConfidence,
  FileAttributionAction,
  FileSnapshotStatus,
  PromptExecutionContextStatus,
} from '@/types/agentvault';

type ConfidenceTone = 'success' | 'tertiary' | 'warning' | 'neutral';
type StatusTone = 'success' | 'error' | 'warning' | 'neutral';

export const confidenceLabel: Record<CorrelationConfidence, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unattributed: 'Unattributed',
};

export const confidenceShortLabel: Record<CorrelationConfidence, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  unattributed: 'None',
};

export function confidenceTone(confidence: CorrelationConfidence | null): ConfidenceTone {
  switch (confidence) {
    case 'high':
      return 'success';
    case 'medium':
      return 'tertiary';
    case 'low':
      return 'warning';
    default:
      return 'neutral';
  }
}

export const evidenceLabel: Record<AttributionEvidenceSource, string> = {
  agent_tool_event: 'Agent tool event',
  prompt_timing: 'Prompt timing',
  working_directory: 'Working directory',
  project_boundary: 'Project boundary',
  git_worktree: 'Git working tree',
  manual: 'Manual review',
  direct_prompt_link: 'Direct prompt link',
  none: 'No evidence',
};

export const snapshotStatusLabel: Record<FileSnapshotStatus, string> = {
  stored: 'Stored',
  missing: 'Missing',
  skipped: 'Skipped',
  binary: 'Binary',
  too_large: 'Too large',
  sensitive: 'Sensitive',
  excluded: 'Excluded',
  unreadable: 'Unreadable',
};

export function snapshotStatusTone(status: FileSnapshotStatus): StatusTone {
  if (status === 'stored') return 'success';
  if (status === 'unreadable' || status === 'skipped') return 'error';
  if (status === 'missing') return 'warning';
  return 'neutral';
}

export const executionStatusLabel: Record<PromptExecutionContextStatus, string> = {
  active: 'Executing',
  completed: 'Closed',
  interrupted: 'Interrupted',
};

export function executionStatusTone(status: PromptExecutionContextStatus): StatusTone {
  if (status === 'active') return 'success';
  if (status === 'interrupted') return 'error';
  return 'neutral';
}

export const manualActionLabel: Record<FileAttributionAction, string> = {
  assign: 'Assign',
  mark_manual: 'Mark manual',
  mark_unknown: 'Mark unknown',
  remove: 'Remove attribution',
};
