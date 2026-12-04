export { ChangeAttributionService } from './change-attribution-service';
export { CorrelationConfidenceService } from './correlation-confidence-service';
export { FileChangeCorrelationService } from './file-change-correlation-service';
export { FileEventTimelineService } from './file-event-timeline-service';
export { FileSnapshotService } from './file-snapshot-service';
export { GitDiffService } from './git-diff-service';
export { PromptExecutionTracker } from './prompt-execution-tracker';
export { PromptFileCorrelationEngine } from './prompt-file-correlation-engine';
export type { CorrelationEngineStatus } from './prompt-file-correlation-engine';
export {
  CORRELATION_SETTING_KEYS,
  isCorrelationSettingKey,
  loadCorrelationConfiguration,
} from './settings';
export type { AttributionDecision } from './types';
