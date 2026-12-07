export const IPC_CHANNELS = {
  appGetInfo: 'app:get-info',
  appNavigate: 'app:navigate',
  watcherGetStatus: 'watcher:get-status',
  monitoringStart: 'monitoring:start',
  monitoringStop: 'monitoring:stop',
  monitoringGetStatus: 'monitoring:get-status',
  monitoringListDirectories: 'monitoring:list-directories',
  monitoringChooseDirectory: 'monitoring:choose-directory',
  monitoringAddDirectory: 'monitoring:add-directory',
  monitoringRemoveDirectory: 'monitoring:remove-directory',
  monitoringAddExclusion: 'monitoring:add-exclusion',
  monitoringRemoveExclusion: 'monitoring:remove-exclusion',
  monitoringGetRecentActivity: 'monitoring:get-recent-activity',
  backgroundGetStatus: 'background:get-status',
  backgroundGetHealth: 'background:get-health',
  backgroundPause: 'background:pause',
  backgroundResume: 'background:resume',
  backgroundSetAutoStart: 'background:set-auto-start',
  backgroundSetStartup: 'background:set-startup',
  agentsGetDetectionStatus: 'agents:get-detection-status',
  agentsList: 'agents:list',
  agentsListInstances: 'agents:list-instances',
  agentsGetDetails: 'agents:get-details',
  agentsGetCapabilities: 'agents:get-capabilities',
  agentsSetDetectionEnabled: 'agents:set-detection-enabled',
  agentsRefresh: 'agents:refresh',
  conversationGetStatus: 'conversation:get-status',
  conversationSetEnabled: 'conversation:set-enabled',
  conversationRefresh: 'conversation:refresh',
  conversationSetIncludeHistory: 'conversation:set-include-history',
  conversationInstallOpenCodePlugin: 'conversation:install-opencode-plugin',
  dbInitialize: 'db:initialize',
  dbGetInfo: 'db:get-info',
  dbGetDashboardStats: 'db:get-dashboard-stats',
  dbListProjects: 'db:list-projects',
  dbAddProject: 'db:add-project',
  dbListAgents: 'db:list-agents',
  dbListSessions: 'db:list-sessions',
  dbGetSessionDetails: 'db:get-session-details',
  dbGetSessionDelta: 'db:get-session-delta',
  dbListPrompts: 'db:list-prompts',
  dbListFileChanges: 'db:list-file-changes',
  dbGetCodeChanges: 'db:get-code-changes',
  dbSearch: 'db:search',
  dbGetSettings: 'db:get-settings',
  dbUpdateSettings: 'db:update-settings',
  dbListExclusions: 'db:list-exclusions',
  dbSetExclusions: 'db:set-exclusions',
  dbGetFileChangeDetails: 'db:get-file-change-details',
  dbSetFileAttribution: 'db:set-file-attribution',
  dbCreateBackup: 'db:create-backup',
  dbListBackups: 'db:list-backups',
  dbRestoreBackup: 'db:restore-backup',
  dbCheckIntegrity: 'db:check-integrity',
  updateGetState: 'update:get-state',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateStateChanged: 'update:state-changed',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  arch: string;
}

export type UpdateStatus =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'not-available'
  | 'error';

export interface UpdateStateDto {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseDate: string | null;
  progressPercent: number | null;
  checkedAt: string | null;
  error: string | null;
  canCheck: boolean;
  canInstall: boolean;
  disabledReason: string | null;
}

export interface MonitoredDirectoryDto {
  id: string;
  path: string;
  addedAt: string;
}

export type MonitoringState = 'active' | 'paused' | 'disabled' | 'error';

export interface MonitoringStatusDto {
  status: MonitoringState;
  enabled: boolean;
  roots: MonitoredDirectoryDto[];
  watchedDirectories: number;
  processedEvents: number;
  directoriesCreated: number;
  directoriesDeleted: number;
  lastEventAt: string | null;
  errors: string[];
}

/** Compatibility alias used by the shell status indicators. */
export type WatcherStatus = MonitoringStatusDto;

export type BackgroundPauseReason = 'manual' | 'auto-start';
export type BackgroundHealthState = 'active' | 'paused' | 'disabled' | 'error' | 'ok';
export type BackgroundHealthOverall = 'healthy' | 'degraded' | 'error' | 'paused';

export interface BackgroundHealthComponentDto {
  id:
    | 'monitoring'
    | 'agent_detection'
    | 'conversation_capture'
    | 'correlation'
    | 'code_analysis'
    | 'database';
  label: string;
  state: BackgroundHealthState;
  detail: string;
  lastActivityAt: string | null;
  errors: string[];
}

export interface BackgroundHealthEventDto {
  at: string;
  source: string;
  message: string;
}

export interface BackgroundHealthDto {
  overall: BackgroundHealthOverall;
  checkedAt: string;
  paused: boolean;
  databaseOk: boolean;
  components: BackgroundHealthComponentDto[];
  queues: {
    correlationQueued: number;
    codeAnalysisQueued: number;
    codeAnalysisFailed: number;
  };
  recentErrors: BackgroundHealthEventDto[];
}

export interface BackgroundManagerStatusDto {
  paused: boolean;
  autoStart: boolean;
  minimizeToTray: boolean;
  continueWhenClosed: boolean;
  notificationsEnabled: boolean;
  pauseReason: BackgroundPauseReason | null;
  monitoring: MonitoringStatusDto;
  agentDetection: AgentDetectionStatusDto;
  conversation: ConversationCaptureStatusDto;
}

export interface WindowsStartupStatusDto {
  supported: boolean;
  enabled: boolean;
  preferred: boolean;
  error: string | null;
}

export interface BackgroundStatusDto extends BackgroundManagerStatusDto {
  startup: WindowsStartupStatusDto;
}

/* ---------------------------------------------------------------- */
/* Domain enums (mirror the CHECK constraints in the SQLite schema) */
/* ---------------------------------------------------------------- */

export type SessionStatus = 'active' | 'idle' | 'completed';
export type PromptStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
export type CaptureSource = 'none' | 'session_log' | 'plugin_spool';
export type CaptureCompleteness = 'unknown' | 'none' | 'partial' | 'complete';
export type ConversationEventType =
  | 'SESSION_STARTED'
  | 'SESSION_UPDATED'
  | 'SESSION_ENDED'
  | 'USER_PROMPT'
  | 'ASSISTANT_RESPONSE'
  | 'ASSISTANT_RESPONSE_COMPLETED'
  | 'TOOL_STARTED'
  | 'TOOL_COMPLETED'
  | 'CAPTURE_ERROR';
export type ConversationCaptureStatus =
  | 'connected'
  | 'partial'
  | 'not_supported'
  | 'unavailable';
export type FileCandidateConfidence = 'low' | 'medium' | 'high';
export type FileOperation = 'created' | 'modified' | 'deleted' | 'renamed';
export type ChangeSource = 'agent' | 'manual' | 'unknown';
export type SymbolType = 'function' | 'method' | 'class' | 'interface';
export type CodeChangeType = 'added' | 'modified' | 'deleted';

export type CodeLanguage =
  | 'javascript'
  | 'typescript'
  | 'tsx'
  | 'python'
  | 'php'
  | 'java'
  | 'csharp'
  | 'go'
  | 'rust';
export type CodeSymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'constructor'
  | 'other';
export type CodeAnalysisStatus =
  | 'analyzed'
  | 'unchanged'
  | 'skipped'
  | 'unsupported'
  | 'error';
export type SymbolAttributionSource =
  | 'inherited'
  | 'manual'
  | 'unattributed'
  | 'none';
export type DetectionStatus = 'detected' | 'not_detected' | 'unknown';
export type IntegrationStatus = 'integrated' | 'pending_setup' | 'not_integrated';
export type ExclusionType = 'directory' | 'file' | 'glob';

export type CorrelationConfidence = 'high' | 'medium' | 'low' | 'unattributed';
export type PromptExecutionContextStatus = 'active' | 'completed' | 'interrupted';
export type FileSnapshotPhase = 'before' | 'after';
export type FileSnapshotStatus =
  | 'stored'
  | 'missing'
  | 'skipped'
  | 'binary'
  | 'too_large'
  | 'sensitive'
  | 'excluded'
  | 'unreadable';
export type FileAttributionAction = 'assign' | 'remove' | 'mark_manual' | 'mark_unknown';
export type AttributionEvidenceSource =
  | 'agent_tool_event'
  | 'prompt_timing'
  | 'working_directory'
  | 'project_boundary'
  | 'git_worktree'
  | 'manual'
  | 'direct_prompt_link'
  | 'none';

/* ---------------------------------------------------------------- */
/* IPC DTOs (camelCase, safe to expose to the renderer)             */
/* ---------------------------------------------------------------- */

export interface CodeChangeDto {
  id: string;
  fileChangeId: string;
  symbolName: string;
  symbolType: SymbolType;
  changeType: CodeChangeType;
  oldCode: string | null;
  newCode: string | null;
}

export interface CodeSymbolChangeDto {
  id: string;
  fileAnalysisId: string;
  fileChangeId: string;
  language: CodeLanguage;
  symbolName: string;
  symbolType: CodeSymbolKind;
  parentSymbol: string | null;
  parentStableIdentifier: string | null;
  stableIdentifier: string;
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
  promptId: string | null;
  promptSequenceNumber: number | null;
  sessionId: string | null;
  sessionTitle: string | null;
  agentId: string | null;
  agentName: string | null;
  attributionConfidence: CorrelationConfidence;
  attributionIsManual: boolean;
  attributionSource: SymbolAttributionSource;
  evidenceSources: AttributionEvidenceSource[];
  analyzedAt: string;
}

export interface FileAnalysisDto {
  id: string;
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
  attributionConfidence: CorrelationConfidence;
  attributionIsManual: boolean;
  attributionSource: SymbolAttributionSource;
  promptId: string | null;
  sessionId: string | null;
  agentId: string | null;
  evidenceSources: AttributionEvidenceSource[];
  counts: FileChangeCodeCounts;
  symbols: CodeSymbolChangeDto[];
}

export interface FileAttributionDto {
  id: string;
  fileChangeId: string;
  promptId: string | null;
  sessionId: string | null;
  confidence: CorrelationConfidence;
  evidenceSources: AttributionEvidenceSource[];
  associationMethod: string;
  correlationTimestamp: string;
  isManual: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PromptExecutionContextDto {
  id: string;
  promptId: string;
  sessionId: string;
  agentInstanceId: string | null;
  workingDirectory: string;
  projectId: string | null;
  status: PromptExecutionContextStatus;
  startedAt: string;
  responseCompletedAt: string | null;
  closedAt: string | null;
  durationMs: number | null;
}

export interface FileSnapshotDto {
  id: string;
  fileChangeId: string;
  phase: FileSnapshotPhase;
  status: FileSnapshotStatus;
  sha256: string | null;
  sizeBytes: number | null;
  storagePath: string | null;
  source: string;
  reason: string | null;
  capturedAt: string;
}

export interface PromptTimelineEventDto {
  id: string;
  type:
    | 'prompt_submitted'
    | 'response_started'
    | 'tool_started'
    | 'tool_completed'
    | 'file_change'
    | 'capture_error'
    | 'prompt_completed';
  timestamp: string;
  label: string;
  detail: string | null;
  fileChangeId: string | null;
}

export interface PromptFileDto {
  fileChangeId: string;
  filePath: string;
  operation: FileOperation;
  changeSource: ChangeSource;
  eventTimestamp: string;
  confidence: CorrelationConfidence | null;
  associationMethod: string | null;
  isCandidate: boolean;
  isManual: boolean;
  evidenceSources: AttributionEvidenceSource[];
  hasBeforeSnapshot: boolean;
  hasAfterSnapshot: boolean;
  codeChanges: CodeChangeDto[];
  symbolChanges: CodeSymbolChangeDto[];
}

export interface PromptDto {
  id: string;
  sessionId: string;
  externalPromptId: string | null;
  sequenceNumber: number;
  promptText: string;
  responseText: string | null;
  status: PromptStatus;
  sentAt: string;
  responseStartedAt: string | null;
  completedAt: string | null;
  toolEventCount: number;
  captureSource: CaptureSource;
  captureCompleteness: CaptureCompleteness;
  execution: PromptExecutionContextDto | null;
  durationMs: number | null;
  files: PromptFileDto[];
  timeline: PromptTimelineEventDto[];
}

export interface SessionDto {
  id: string;
  title: string;
  status: SessionStatus;
  workingDirectory: string;
  projectId: string | null;
  projectName: string | null;
  projectPath: string | null;
  agentId: string | null;
  agentName: string | null;
  agentInstanceId: string | null;
  externalSessionId: string | null;
  captureSource: CaptureSource;
  captureCompleteness: CaptureCompleteness;
  startedAt: string;
  endedAt: string | null;
  promptCount: number;
  responseCount: number;
  lastActivityAt: string;
  lastCapturedAt: string | null;
}

export interface SessionDetailsDto {
  session: SessionDto;
  prompts: PromptDto[];
}

export interface SessionDeltaDto {
  session: SessionDto;
  /** Changed prompts only, or every prompt when `reset` is true. */
  prompts: PromptDto[];
  reset: boolean;
  /** Cursor to pass on the next delta request. */
  syncedAt: string;
}

export interface ProjectDto {
  id: string;
  name: string;
  absolutePath: string;
  sessionCount: number;
  promptCount: number;
  fileChangeCount: number;
  lastActivityAt: string | null;
}

export interface AgentDto {
  id: string;
  name: string;
  type: string;
  executablePath: string | null;
  detectionStatus: DetectionStatus;
  integrationStatus: IntegrationStatus;
  sessionCount: number;
  activeSessionCount: number;
  lastActivityAt: string | null;
}

export type AgentDetectionState = 'active' | 'disabled' | 'error';
export type AgentInstanceStatus = 'running' | 'stopped';
export type AgentPresenceState = 'running' | 'installed' | 'not_detected';

export type AgentCapabilityKey =
  | 'process_detection'
  | 'session_detection'
  | 'prompt_capture'
  | 'response_capture'
  | 'file_change_attribution'
  | 'tool_execution_events';

export type AgentCapabilityStatus =
  | 'supported'
  | 'partial'
  | 'not_supported'
  | 'not_configured';

export interface AgentCapabilityDto {
  key: AgentCapabilityKey;
  label: string;
  status: AgentCapabilityStatus;
  detail: string;
}

export interface AgentInstanceDto {
  id: string;
  agentId: string;
  agentKey: string;
  agentName: string;
  processId: number;
  processName: string;
  executablePath: string | null;
  workingDirectory: string | null;
  parentProcessId: number | null;
  detectionMethod: string;
  processStartedAt: string;
  firstDetectedAt: string;
  lastDetectedAt: string;
  status: AgentInstanceStatus;
  stoppedAt: string | null;
}

export interface DetectedAgentDto {
  recordId: string;
  agentKey: string;
  name: string;
  type: string;
  description: string;
  vendor: string;
  state: AgentPresenceState;
  installed: boolean;
  detectionStatus: DetectionStatus;
  integrationStatus: IntegrationStatus;
  executablePath: string | null;
  workingDirectory: string | null;
  activeInstanceCount: number;
  firstDetectedAt: string | null;
  lastDetectedAt: string | null;
  detectionMethods: string[];
  capabilities: AgentCapabilityDto[];
}

export interface AgentCapabilitySummaryDto {
  agentKey: string;
  agentName: string;
  integrationStatus: IntegrationStatus;
  capabilities: AgentCapabilityDto[];
  supportedCount: number;
  partialCount: number;
  notSupportedCount: number;
  notConfiguredCount: number;
}

export interface AgentDetailsDto {
  agent: DetectedAgentDto;
  instances: AgentInstanceDto[];
}

export interface AgentDetectionStatusDto {
  state: AgentDetectionState;
  enabled: boolean;
  scanning: boolean;
  lastScanAt: string | null;
  pollIntervalMs: number;
  scanCount: number;
  supportedAgents: number;
  detectedAgents: number;
  runningInstances: number;
  errors: string[];
}

export interface AgentCaptureStatusDto {
  agentKey: string;
  name: string;
  mechanism: string;
  sourceLabel: string;
  captureStatus: ConversationCaptureStatus;
  integrationStatus: IntegrationStatus;
  enabled: boolean;
  available: boolean;
  capturedSessionCount: number;
  capturedPromptCount: number;
  capturedResponseCount: number;
  toolEventCount: number;
  lastEventAt: string | null;
  detail: string;
  requiresSetup: boolean;
  setupAction: 'install_opencode_plugin' | null;
}

export interface ConversationCaptureStatusDto {
  enabled: boolean;
  polling: boolean;
  intervalMs: number;
  includeHistory: boolean;
  lastPollAt: string | null;
  lastPollDurationMs: number | null;
  capturedSessions: number;
  capturedPrompts: number;
  capturedResponses: number;
  toolEvents: number;
  agents: AgentCaptureStatusDto[];
  errors: string[];
}

export interface OpenCodePluginInstallResultDto {
  ok: boolean;
  detail: string;
  status: ConversationCaptureStatusDto;
}

export interface FileChangeCodeCounts {
  added: number;
  modified: number;
  deleted: number;
}

export interface FileChangeDto {
  id: string;
  sessionId: string | null;
  promptId: string | null;
  projectId: string | null;
  filePath: string;
  previousFilePath: string | null;
  fileName: string;
  directory: string;
  operation: FileOperation;
  changeSource: ChangeSource;
  originName: string | null;
  projectName: string | null;
  projectPath: string | null;
  oldContentHash: string | null;
  newContentHash: string | null;
  timestamp: string;
  codeChangeCounts: FileChangeCodeCounts;
  attributionConfidence: CorrelationConfidence | null;
  attributionIsManual: boolean;
  promptSequenceNumber: number | null;
}

export interface FileChangeContextDto {
  sessionId: string;
  sessionTitle: string;
  promptId: string | null;
  promptSequenceNumber: number | null;
  promptText: string | null;
  agentName: string | null;
}

export interface SnapshotContentDto {
  text: string;
  source: string;
  truncated: boolean;
}

export interface GitCommitEvidenceDto {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  committedAt: string;
}

export interface GitEvidenceDto {
  repositoryRoot: string;
  relativePath: string;
  tracked: boolean;
  status: 'clean' | 'modified' | 'staged' | 'untracked' | 'deleted' | 'unknown';
  headContentAvailable: boolean;
  diff: string | null;
  lastCommit: GitCommitEvidenceDto | null;
  note: string;
}

export interface FileChangeDetailsDto {
  change: FileChangeDto;
  attribution: FileAttributionDto | null;
  context: FileChangeContextDto | null;
  snapshots: FileSnapshotDto[];
  before: SnapshotContentDto | null;
  after: SnapshotContentDto | null;
  diff: string | null;
  git: GitEvidenceDto | null;
  analysis: FileAnalysisDto | null;
}

export interface AgentActivityDto {
  agentId: string;
  name: string;
  sessionCount: number;
  promptCount: number;
  percent: number;
}

export interface DashboardStatsDto {
  totalSessions: number;
  sessionsToday: number;
  activeSessions: number;
  totalPrompts: number;
  totalResponses: number;
  capturedSessions: number;
  averagePromptsPerSession: number;
  trackedProjects: number;
  totalFileChanges: number;
  filesChangedToday: number;
  analyzedFiles: number;
  functionsAdded: number;
  functionsModified: number;
  functionsDeleted: number;
  driveHints: string[];
  recentSessions: SessionDto[];
  recentFileChanges: FileChangeDto[];
  agentActivity: AgentActivityDto[];
}

export interface PromptSearchHitDto {
  promptId: string;
  sessionId: string;
  sessionTitle: string;
  sequenceNumber: number;
  promptText: string;
  responseTextPreview: string | null;
  matchField: 'prompt' | 'response';
  sentAt: string;
}

export interface SearchResultsDto {
  sessions: SessionDto[];
  prompts: PromptSearchHitDto[];
  totalSessions: number;
  totalPrompts: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

export interface ExclusionDto {
  id: string;
  path: string;
  exclusionType: ExclusionType;
  createdAt: string;
}

export interface DatabaseInfoDto {
  path: string;
  schemaVersion: number;
  sizeBytes: number;
}

export interface DatabaseBackupDto {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DatabaseBackupCreateResultDto {
  backup: DatabaseBackupDto;
  directory: string;
}

export interface DatabaseRestoreResultDto {
  staged: boolean;
  restartRequired: boolean;
  safetyBackup: string | null;
}

export interface DatabaseIntegrityDto {
  ok: boolean;
  detail: string;
}

export interface SettingsSnapshotDto {
  settings: Record<string, string>;
  exclusions: string[];
}

/* ---------------------------------------------------------------- */
/* IPC request payloads                                             */
/* ---------------------------------------------------------------- */

export interface GetSessionDetailsRequest {
  sessionId: string;
}

export interface GetSessionDeltaRequest {
  sessionId: string;
  cursor: string | null;
}

export interface GetCodeChangesRequest {
  fileChangeId: string;
}

export interface RestoreDatabaseBackupRequest {
  name: string;
}

export interface ListPromptsRequest {
  sessionId: string;
}

export interface ListSessionsRequest {
  search?: string;
  agentIds?: string[];
  projectId?: string;
  /** ISO 8601 UTC lower bound on started_at */
  since?: string;
  limit?: number;
  offset?: number;
}

export interface ListFileChangesRequest {
  search?: string;
  operation?: FileOperation;
  source?: ChangeSource;
  projectId?: string;
  sessionId?: string;
  promptId?: string;
  limit?: number;
  offset?: number;
}

export interface SearchRequest {
  query: string;
  limit?: number;
  offset?: number;
}

export interface SetConversationCaptureEnabledRequest {
  enabled: boolean;
}

export interface SetConversationIncludeHistoryRequest {
  includeHistory: boolean;
}

export interface SetBackgroundAutoStartRequest {
  enabled: boolean;
}

export interface SetWindowsStartupRequest {
  enabled: boolean;
}

export interface UpdateSettingsRequest {
  entries: Array<{ key: string; value: string }>;
}

export interface SetExclusionsRequest {
  patterns: string[];
}

export interface AddMonitoredDirectoryRequest {
  path: string;
}

export interface AddProjectRequest {
  path: string;
}

export interface RemoveMonitoredDirectoryRequest {
  directoryId: string;
}

export interface AddMonitoringExclusionRequest {
  pattern: string;
}

export interface RemoveMonitoringExclusionRequest {
  exclusionId: string;
}

export interface RecentActivityRequest {
  limit?: number;
}

export interface GetAgentDetailsRequest {
  agentKey: string;
}

export interface SetAgentDetectionEnabledRequest {
  enabled: boolean;
}

export interface GetFileChangeDetailsRequest {
  fileChangeId: string;
}

export interface SetFileAttributionRequest {
  fileChangeId: string;
  action: FileAttributionAction;
  promptId?: string | null;
}

/* ---------------------------------------------------------------- */
/* IPC envelope                                                     */
/* ---------------------------------------------------------------- */

export type IpcErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'DATABASE' | 'INTERNAL';

export interface IpcErrorPayload {
  code: IpcErrorCode;
  message: string;
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorPayload };
