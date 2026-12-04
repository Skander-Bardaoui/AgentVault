import type { AttributionDecision } from './types';
import { NO_EVIDENCE } from './types';

export interface DirectToolEvidence {
  promptId: string;
  sessionId: string | null;
  toolEventId: string;
  deltaMs: number;
}

export interface ContextEvidence {
  promptId: string;
  sessionId: string;
  startedAt: string;
  active: boolean;
}

export interface ConfidenceSignals {
  directTool: DirectToolEvidence | null;
  sameDirectory: ContextEvidence[];
  sameProject: ContextEvidence[];
}

function pickContext(candidates: ContextEvidence[], atMs: number): ContextEvidence | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1;
    const leftDistance = Math.abs(Date.parse(left.startedAt) - atMs);
    const rightDistance = Math.abs(Date.parse(right.startedAt) - atMs);
    if (Number.isFinite(leftDistance) && Number.isFinite(rightDistance) && leftDistance !== rightDistance) {
      return leftDistance - rightDistance;
    }
    return left.startedAt < right.startedAt ? 1 : -1;
  });
  return sorted[0] ?? null;
}

/**
 * Converts raw signals into a confidence level. Direct agent tool events always
 * win over timing evidence; timing evidence never upgrades to "high".
 */
export class CorrelationConfidenceService {
  evaluate(signals: ConfidenceSignals, changeTimestamp: string): AttributionDecision {
    const atMs = Date.parse(changeTimestamp);

    if (signals.directTool) {
      return {
        promptId: signals.directTool.promptId,
        sessionId: signals.directTool.sessionId,
        confidence: 'high',
        evidenceSources: ['agent_tool_event'],
        associationMethod: 'agent_tool_event_path',
      };
    }

    const directoryContext = pickContext(signals.sameDirectory, atMs);
    if (directoryContext) {
      return {
        promptId: directoryContext.promptId,
        sessionId: directoryContext.sessionId,
        confidence: 'medium',
        evidenceSources: ['working_directory', 'prompt_timing'],
        associationMethod: 'prompt_context_working_directory',
      };
    }

    const projectContext = pickContext(signals.sameProject, atMs);
    if (projectContext) {
      return {
        promptId: projectContext.promptId,
        sessionId: projectContext.sessionId,
        confidence: 'low',
        evidenceSources: ['project_boundary', 'prompt_timing'],
        associationMethod: 'prompt_context_project',
      };
    }

    return NO_EVIDENCE;
  }
}
