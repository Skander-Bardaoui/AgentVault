import type {
  AgentCapabilityDto,
  AgentCapabilityKey,
  AgentCapabilityStatus,
  AgentCapabilitySummaryDto,
  AgentCaptureStatusDto,
  AgentDetailsDto,
  AgentDetectionState,
  AgentDetectionStatusDto,
  AgentDto,
  AgentInstanceDto,
  AgentInstanceStatus,
  AgentPresenceState,
  AppInfo,
  BackgroundHealthComponentDto,
  BackgroundHealthDto,
  BackgroundHealthEventDto,
  BackgroundHealthOverall,
  BackgroundHealthState,
  BackgroundManagerStatusDto,
  BackgroundPauseReason,
  BackgroundStatusDto,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  CodeAnalysisStatus,
  CodeChangeDto,
  CodeChangeType,
  CodeLanguage,
  CodeSymbolChangeDto,
  CodeSymbolKind,
  ConversationCaptureStatus,
  ConversationCaptureStatusDto,
  DashboardStatsDto,
  DatabaseBackupCreateResultDto,
  DatabaseBackupDto,
  DatabaseInfoDto,
  DatabaseIntegrityDto,
  DatabaseRestoreResultDto,
  DetectionStatus,
  DetectedAgentDto,
  ExclusionDto,
  ExclusionType,
  FileChangeDto,
  FileChangeCodeCounts,
  FileOperation,
  IpcErrorCode,
  IpcResult,
  IntegrationStatus,
  ListFileChangesRequest,
  ListSessionsRequest,
  MonitoredDirectoryDto,
  MonitoringState,
  MonitoringStatusDto,
  OpenCodePluginInstallResultDto,
  ProjectDto,
  PromptDto,
  PromptFileDto,
  PromptSearchHitDto,
  PromptStatus,
  SearchResultsDto,
  SessionDetailsDto,
  SessionDeltaDto,
  SessionDto,
  SessionStatus,
  SettingsSnapshotDto,
  SymbolType,
  WatcherStatus,
  AttributionEvidenceSource,
  CorrelationConfidence,
  FileAttributionAction,
  FileAttributionDto,
  FileChangeContextDto,
  FileChangeDetailsDto,
  FileSnapshotDto,
  FileSnapshotPhase,
  FileSnapshotStatus,
  FileAnalysisDto,
  GitEvidenceDto,
  PromptExecutionContextDto,
  PromptExecutionContextStatus,
  PromptTimelineEventDto,
  SnapshotContentDto,
  SymbolAttributionSource,
  UpdateStateDto,
  WindowsStartupStatusDto,
} from '../../electron/channels';

export type {
  AgentCapabilityDto,
  AgentCapabilityKey,
  AgentCapabilityStatus,
  AgentCapabilitySummaryDto,
  AgentCaptureStatusDto,
  AgentDetailsDto,
  AgentDetectionState,
  AgentDetectionStatusDto,
  AgentDto,
  AgentInstanceDto,
  AgentInstanceStatus,
  AgentPresenceState,
  AppInfo,
  BackgroundHealthComponentDto,
  BackgroundHealthDto,
  BackgroundHealthEventDto,
  BackgroundHealthOverall,
  BackgroundHealthState,
  BackgroundManagerStatusDto,
  BackgroundPauseReason,
  BackgroundStatusDto,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  CodeAnalysisStatus,
  CodeChangeDto,
  CodeChangeType,
  CodeLanguage,
  CodeSymbolChangeDto,
  CodeSymbolKind,
  ConversationCaptureStatus,
  ConversationCaptureStatusDto,
  DashboardStatsDto,
  DatabaseBackupCreateResultDto,
  DatabaseBackupDto,
  DatabaseInfoDto,
  DatabaseIntegrityDto,
  DatabaseRestoreResultDto,
  DetectionStatus,
  DetectedAgentDto,
  ExclusionDto,
  ExclusionType,
  FileChangeDto,
  FileChangeCodeCounts,
  FileOperation,
  IpcErrorCode,
  IpcResult,
  IntegrationStatus,
  ListFileChangesRequest,
  ListSessionsRequest,
  MonitoredDirectoryDto,
  MonitoringState,
  MonitoringStatusDto,
  OpenCodePluginInstallResultDto,
  ProjectDto,
  PromptDto,
  PromptFileDto,
  PromptSearchHitDto,
  PromptStatus,
  SearchResultsDto,
  SessionDetailsDto,
  SessionDeltaDto,
  SessionDto,
  SessionStatus,
  SettingsSnapshotDto,
  SymbolType,
  WatcherStatus,
  AttributionEvidenceSource,
  CorrelationConfidence,
  FileAttributionAction,
  FileAttributionDto,
  FileChangeContextDto,
  FileChangeDetailsDto,
  FileSnapshotDto,
  FileSnapshotPhase,
  FileSnapshotStatus,
  FileAnalysisDto,
  GitEvidenceDto,
  PromptExecutionContextDto,
  PromptExecutionContextStatus,
  PromptTimelineEventDto,
  SnapshotContentDto,
  SymbolAttributionSource,
  UpdateStateDto,
  WindowsStartupStatusDto,
};

export interface MonitoringApi {
  start: () => Promise<IpcResult<MonitoringStatusDto>>;
  stop: () => Promise<IpcResult<MonitoringStatusDto>>;
  getStatus: () => Promise<IpcResult<MonitoringStatusDto>>;
  listDirectories: () => Promise<IpcResult<MonitoredDirectoryDto[]>>;
  chooseDirectory: () => Promise<IpcResult<string | null>>;
  addDirectory: (path: string) => Promise<IpcResult<MonitoredDirectoryDto[]>>;
  removeDirectory: (directoryId: string) => Promise<IpcResult<MonitoredDirectoryDto[]>>;
  addExclusion: (pattern: string) => Promise<IpcResult<ExclusionDto[]>>;
  removeExclusion: (exclusionId: string) => Promise<IpcResult<ExclusionDto[]>>;
  getRecentActivity: (limit?: number) => Promise<IpcResult<FileChangeDto[]>>;
}

export interface AgentsApi {
  getDetectionStatus: () => Promise<IpcResult<AgentDetectionStatusDto>>;
  list: () => Promise<IpcResult<DetectedAgentDto[]>>;
  listInstances: (agentKey: string) => Promise<IpcResult<AgentInstanceDto[]>>;
  getDetails: (agentKey: string) => Promise<IpcResult<AgentDetailsDto>>;
  getCapabilities: (agentKey: string) => Promise<IpcResult<AgentCapabilitySummaryDto>>;
  setDetectionEnabled: (enabled: boolean) => Promise<IpcResult<AgentDetectionStatusDto>>;
  refresh: () => Promise<IpcResult<AgentDetectionStatusDto>>;
}

export interface BackgroundApi {
  getStatus: () => Promise<IpcResult<BackgroundStatusDto>>;
  getHealth: () => Promise<IpcResult<BackgroundHealthDto>>;
  pause: () => Promise<IpcResult<BackgroundStatusDto>>;
  resume: () => Promise<IpcResult<BackgroundStatusDto>>;
  setAutoStart: (enabled: boolean) => Promise<IpcResult<BackgroundStatusDto>>;
  setStartupEnabled: (enabled: boolean) => Promise<IpcResult<WindowsStartupStatusDto>>;
  onNavigate: (listener: (route: string) => void) => () => void;
}

export interface ConversationApi {
  getStatus: () => Promise<IpcResult<ConversationCaptureStatusDto>>;
  setEnabled: (enabled: boolean) => Promise<IpcResult<ConversationCaptureStatusDto>>;
  refresh: () => Promise<IpcResult<ConversationCaptureStatusDto>>;
  setIncludeHistory: (
    includeHistory: boolean,
  ) => Promise<IpcResult<ConversationCaptureStatusDto>>;
  installOpenCodePlugin: () => Promise<IpcResult<OpenCodePluginInstallResultDto>>;
}

export interface UpdatesApi {
  getState: () => Promise<IpcResult<UpdateStateDto>>;
  check: () => Promise<IpcResult<UpdateStateDto>>;
  install: () => Promise<IpcResult<UpdateStateDto>>;
  onState: (listener: (state: UpdateStateDto) => void) => () => void;
}

export interface AgentVaultApi {
  getAppInfo: () => Promise<AppInfo>;
  getWatcherStatus: () => Promise<WatcherStatus>;
  background: BackgroundApi;
  monitoring: MonitoringApi;
  agents: AgentsApi;
  conversation: ConversationApi;
  updates: UpdatesApi;
  db: {
    initialize: () => Promise<IpcResult<DatabaseInfoDto>>;
    getInfo: () => Promise<IpcResult<DatabaseInfoDto>>;
    checkIntegrity: () => Promise<IpcResult<DatabaseIntegrityDto>>;
    createBackup: () => Promise<IpcResult<DatabaseBackupCreateResultDto>>;
    listBackups: () => Promise<IpcResult<DatabaseBackupDto[]>>;
    restoreBackup: (name: string) => Promise<IpcResult<DatabaseRestoreResultDto>>;
    getDashboardStats: () => Promise<IpcResult<DashboardStatsDto>>;
    listProjects: () => Promise<IpcResult<ProjectDto[]>>;
    addProject: (path: string) => Promise<IpcResult<ProjectDto>>;
    listAgents: () => Promise<IpcResult<AgentDto[]>>;
    listSessions: (filters?: ListSessionsRequest) => Promise<IpcResult<SessionDto[]>>;
    getSessionDetails: (sessionId: string) => Promise<IpcResult<SessionDetailsDto>>;
    getSessionDelta: (sessionId: string, cursor: string | null) => Promise<IpcResult<SessionDeltaDto>>;
    listPrompts: (sessionId: string) => Promise<IpcResult<PromptDto[]>>;
    listFileChanges: (filters?: ListFileChangesRequest) => Promise<IpcResult<FileChangeDto[]>>;
    getCodeChanges: (fileChangeId: string) => Promise<IpcResult<CodeChangeDto[]>>;
    getFileChangeDetails: (
      fileChangeId: string,
    ) => Promise<IpcResult<FileChangeDetailsDto>>;
    setFileAttribution: (
      fileChangeId: string,
      action: FileAttributionAction,
      promptId?: string | null,
    ) => Promise<IpcResult<FileChangeDetailsDto>>;
    search: (
      query: string,
      options?: { limit?: number; offset?: number },
    ) => Promise<IpcResult<SearchResultsDto>>;
    getSettings: () => Promise<IpcResult<SettingsSnapshotDto>>;
    updateSettings: (
      entries: Array<{ key: string; value: string }>,
    ) => Promise<IpcResult<SettingsSnapshotDto>>;
    listExclusions: () => Promise<IpcResult<ExclusionDto[]>>;
    setExclusions: (patterns: string[]) => Promise<IpcResult<ExclusionDto[]>>;
  };
}
