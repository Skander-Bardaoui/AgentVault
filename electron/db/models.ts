import type {
  AttributionEvidenceSource,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  CodeAnalysisStatus,
  CodeChangeType,
  CodeLanguage,
  CodeSymbolKind,
  ConversationEventType,
  CorrelationConfidence,
  DetectionStatus,
  FileCandidateConfidence,
  FileOperation,
  FileSnapshotPhase,
  FileSnapshotStatus,
  IntegrationStatus,
  PromptExecutionContextStatus,
  PromptStatus,
  SessionStatus,
  SymbolAttributionSource,
  SymbolType,
} from '../channels';

export interface NewProject {
  name: string;
  absolutePath: string;
  lastActivityAt?: string | null;
}

export interface UpdateProject {
  name?: string;
  absolutePath?: string;
  lastActivityAt?: string | null;
}

export interface NewAgent {
  name: string;
  type: string;
  executablePath?: string | null;
  detectionStatus?: DetectionStatus;
  integrationStatus?: IntegrationStatus;
}

export interface UpdateAgent {
  name?: string;
  type?: string;
  executablePath?: string | null;
  detectionStatus?: DetectionStatus;
  integrationStatus?: IntegrationStatus;
}

export interface NewSession {
  projectId?: string | null;
  agentId?: string | null;
  agentInstanceId?: string | null;
  externalSessionId?: string | null;
  title: string;
  workingDirectory: string;
  startedAt?: string;
  endedAt?: string | null;
  status?: SessionStatus;
  captureSource?: CaptureSource;
  captureCompleteness?: CaptureCompleteness;
  lastCapturedAt?: string | null;
}

export interface NewPrompt {
  sessionId: string;
  externalPromptId?: string | null;
  sequenceNumber: number;
  promptText: string;
  responseText?: string | null;
  status?: PromptStatus;
  sentAt?: string;
  responseStartedAt?: string | null;
  completedAt?: string | null;
  toolEventCount?: number;
  captureSource?: CaptureSource;
  captureCompleteness?: CaptureCompleteness;
}

export interface NewConversationEvent {
  agentKey: string;
  eventKey: string;
  eventType: ConversationEventType;
  sessionExternalId?: string | null;
  promptExternalId?: string | null;
  sessionId?: string | null;
  promptId?: string | null;
  toolName?: string | null;
  filePath?: string | null;
  detail?: string | null;
  occurredAt: string;
  receivedAt?: string;
}

export interface CaptureSourceRecord {
  sourceKey: string;
  agentKey: string;
  sourceKind: 'session_log' | 'plugin_spool';
  path: string | null;
  byteOffset: number;
  stateJson: string | null;
  lastEventAt: string | null;
  lastScannedAt: string | null;
  updatedAt: string;
}

export interface NewPromptFileCandidate {
  promptId: string;
  sessionId: string;
  fileChangeId: string;
  projectId?: string | null;
  filePath: string;
  eventTimestamp: string;
  confidence: FileCandidateConfidence;
  associationMethod: string;
}

export interface CaptureStatsRow {
  captured_sessions: number;
  captured_prompts: number;
  captured_responses: number;
  tool_events: number;
}

export interface NewFileChange {
  sessionId?: string | null;
  promptId?: string | null;
  projectId?: string | null;
  filePath: string;
  previousFilePath?: string | null;
  operation: FileOperation;
  changeSource?: ChangeSource;
  oldContentHash?: string | null;
  newContentHash?: string | null;
  timestamp?: string;
}

export interface PersistedFileChange {
  id: string;
  sessionId: string | null;
  promptId: string | null;
  projectId: string | null;
  filePath: string;
  previousFilePath: string | null;
  operation: FileOperation;
  changeSource: ChangeSource;
  oldContentHash: string | null;
  newContentHash: string | null;
  timestamp: string;
}

export interface NewPromptExecutionContext {
  promptId: string;
  sessionId: string;
  agentInstanceId?: string | null;
  workingDirectory: string;
  projectId?: string | null;
  status: PromptExecutionContextStatus;
  startedAt: string;
  responseCompletedAt?: string | null;
  closedAt?: string | null;
}

export interface NewFileAttribution {
  fileChangeId: string;
  promptId?: string | null;
  sessionId?: string | null;
  confidence: CorrelationConfidence;
  evidenceSources: AttributionEvidenceSource[];
  associationMethod: string;
  correlationTimestamp: string;
  isManual: boolean;
}

export interface NewFileSnapshot {
  fileChangeId: string;
  phase: FileSnapshotPhase;
  status: FileSnapshotStatus;
  sha256?: string | null;
  sizeBytes?: number | null;
  storagePath?: string | null;
  source: string;
  reason?: string | null;
  capturedAt: string;
}

export interface NewCodeChange {
  fileChangeId: string;
  symbolName: string;
  symbolType: SymbolType;
  changeType: CodeChangeType;
  oldCode?: string | null;
  newCode?: string | null;
}

export interface InheritedSymbolAttribution {
  confidence: CorrelationConfidence;
  isManual: boolean;
  source: SymbolAttributionSource;
  promptId: string | null;
  sessionId: string | null;
  agentId: string | null;
  evidenceSources: AttributionEvidenceSource[];
}

export interface NewFileAnalysis {
  fileChangeId: string;
  language: CodeLanguage;
  analyzer: string;
  status: CodeAnalysisStatus;
  detail: string | null;
  beforeSha256: string | null;
  afterSha256: string | null;
  importsAdded: string[];
  importsRemoved: string[];
  syntaxErrorCount: number;
  symbolCount: number;
  durationMs: number | null;
  analyzedAt: string;
  attribution: InheritedSymbolAttribution;
}

export interface NewCodeSymbolChange {
  stableIdentifier: string;
  symbolName: string;
  symbolType: CodeSymbolKind;
  parentSymbol: string | null;
  parentStableIdentifier: string | null;
  changeType: CodeChangeType;
  oldSignature: string | null;
  newSignature: string | null;
  oldCode: string | null;
  newCode: string | null;
  oldStartLine: number | null;
  oldEndLine: number | null;
  newStartLine: number | null;
  newEndLine: number | null;
  signatureChanged: boolean;
  bodyChanged: boolean;
}

export interface NewAgentInstance {
  agentId: string;
  processId: number;
  processName: string;
  executablePath?: string | null;
  workingDirectory?: string | null;
  parentProcessId?: number | null;
  processStartedAt: string;
  detectionMethod: string;
  firstDetectedAt: string;
  lastDetectedAt: string;
}

export interface AgentDetectionStateUpdate {
  detectionStatus: DetectionStatus;
  integrationStatus: IntegrationStatus;
  executablePath?: string | null;
  detectionMethod?: string | null;
  detectedAt: string;
}

export interface SessionFilters {
  search?: string;
  agentIds?: string[];
  projectId?: string;
  since?: string;
  limit: number;
  offset: number;
}

export interface FileChangeFilters {
  search?: string;
  operation?: FileOperation;
  source?: ChangeSource;
  projectId?: string;
  sessionId?: string;
  promptId?: string;
  limit: number;
  offset: number;
}
