import type {
  AttributionEvidenceSource,
  CorrelationConfidence,
} from '../channels';

export interface AttributionDecision {
  promptId: string | null;
  sessionId: string | null;
  confidence: CorrelationConfidence;
  evidenceSources: AttributionEvidenceSource[];
  associationMethod: string;
}

export const NO_EVIDENCE: AttributionDecision = {
  promptId: null,
  sessionId: null,
  confidence: 'unattributed',
  evidenceSources: ['none'],
  associationMethod: 'no_reliable_evidence',
};

const CONFIDENCE_ORDER: Record<CorrelationConfidence, number> = {
  unattributed: 0,
  low: 1,
  medium: 2,
  high: 3,
};

export function confidenceRank(confidence: CorrelationConfidence): number {
  return CONFIDENCE_ORDER[confidence];
}
