import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type AgentCapabilitySummaryDto,
  type AgentDetailsDto,
  type AgentDetectionStatusDto,
  type AgentDto,
  type AgentInstanceDto,
  type AppInfo,
  type BackgroundHealthDto,
  type BackgroundStatusDto,
  type CodeChangeDto,
  type ConversationCaptureStatusDto,
  type DashboardStatsDto,
  type DatabaseBackupCreateResultDto,
  type DatabaseBackupDto,
  type DatabaseInfoDto,
  type DatabaseIntegrityDto,
  type DatabaseRestoreResultDto,
  type DetectedAgentDto,
  type ExclusionDto,
  type FileAttributionAction,
  type FileChangeDetailsDto,
  type FileChangeDto,
  type IpcResult,
  type ListFileChangesRequest,
  type ListSessionsRequest,
  type MonitoredDirectoryDto,
  type MonitoringStatusDto,
  type OpenCodePluginInstallResultDto,
  type ProjectDto,
  type PromptDto,
  type SearchResultsDto,
  type SessionDetailsDto,
  type SessionDeltaDto,
  type SessionDto,
  type SettingsSnapshotDto,
  type UpdateStateDto,
  type WatcherStatus,
  type WindowsStartupStatusDto,
} from './channels';

function invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<IpcResult<T>>;
}

const db = Object.freeze({
  initialize: (): Promise<IpcResult<DatabaseInfoDto>> =>
    invoke<DatabaseInfoDto>(IPC_CHANNELS.dbInitialize, {}),
  getInfo: (): Promise<IpcResult<DatabaseInfoDto>> =>
    invoke<DatabaseInfoDto>(IPC_CHANNELS.dbGetInfo, {}),
  checkIntegrity: (): Promise<IpcResult<DatabaseIntegrityDto>> =>
    invoke<DatabaseIntegrityDto>(IPC_CHANNELS.dbCheckIntegrity, {}),
  createBackup: (): Promise<IpcResult<DatabaseBackupCreateResultDto>> =>
    invoke<DatabaseBackupCreateResultDto>(IPC_CHANNELS.dbCreateBackup, {}),
  listBackups: (): Promise<IpcResult<DatabaseBackupDto[]>> =>
    invoke<DatabaseBackupDto[]>(IPC_CHANNELS.dbListBackups, {}),
  restoreBackup: (name: string): Promise<IpcResult<DatabaseRestoreResultDto>> =>
    invoke<DatabaseRestoreResultDto>(IPC_CHANNELS.dbRestoreBackup, { name }),
  getDashboardStats: (): Promise<IpcResult<DashboardStatsDto>> =>
    invoke<DashboardStatsDto>(IPC_CHANNELS.dbGetDashboardStats, {}),
  listProjects: (): Promise<IpcResult<ProjectDto[]>> =>
    invoke<ProjectDto[]>(IPC_CHANNELS.dbListProjects, {}),
  addProject: (path: string): Promise<IpcResult<ProjectDto>> =>
    invoke<ProjectDto>(IPC_CHANNELS.dbAddProject, { path }),
  listAgents: (): Promise<IpcResult<AgentDto[]>> =>
    invoke<AgentDto[]>(IPC_CHANNELS.dbListAgents, {}),
  listSessions: (filters?: ListSessionsRequest): Promise<IpcResult<SessionDto[]>> =>
    invoke<SessionDto[]>(IPC_CHANNELS.dbListSessions, filters ?? {}),
  getSessionDetails: (sessionId: string): Promise<IpcResult<SessionDetailsDto>> =>
    invoke<SessionDetailsDto>(IPC_CHANNELS.dbGetSessionDetails, { sessionId }),
  getSessionDelta: (
    sessionId: string,
    cursor: string | null,
  ): Promise<IpcResult<SessionDeltaDto>> =>
    invoke<SessionDeltaDto>(IPC_CHANNELS.dbGetSessionDelta, { sessionId, cursor }),
  listPrompts: (sessionId: string): Promise<IpcResult<PromptDto[]>> =>
    invoke<PromptDto[]>(IPC_CHANNELS.dbListPrompts, { sessionId }),
  listFileChanges: (filters?: ListFileChangesRequest): Promise<IpcResult<FileChangeDto[]>> =>
    invoke<FileChangeDto[]>(IPC_CHANNELS.dbListFileChanges, filters ?? {}),
  getCodeChanges: (fileChangeId: string): Promise<IpcResult<CodeChangeDto[]>> =>
    invoke<CodeChangeDto[]>(IPC_CHANNELS.dbGetCodeChanges, { fileChangeId }),
  getFileChangeDetails: (fileChangeId: string): Promise<IpcResult<FileChangeDetailsDto>> =>
    invoke<FileChangeDetailsDto>(IPC_CHANNELS.dbGetFileChangeDetails, { fileChangeId }),
  setFileAttribution: (
    fileChangeId: string,
    action: FileAttributionAction,
    promptId?: string | null,
  ): Promise<IpcResult<FileChangeDetailsDto>> =>
    invoke<FileChangeDetailsDto>(IPC_CHANNELS.dbSetFileAttribution, {
      fileChangeId,
      action,
      promptId: promptId ?? null,
    }),
  search: (query: string, options?: { limit?: number; offset?: number }): Promise<IpcResult<SearchResultsDto>> =>
    invoke<SearchResultsDto>(IPC_CHANNELS.dbSearch, { query, ...options }),
  getSettings: (): Promise<IpcResult<SettingsSnapshotDto>> =>
    invoke<SettingsSnapshotDto>(IPC_CHANNELS.dbGetSettings, {}),
  updateSettings: (
    entries: Array<{ key: string; value: string }>,
  ): Promise<IpcResult<SettingsSnapshotDto>> =>
    invoke<SettingsSnapshotDto>(IPC_CHANNELS.dbUpdateSettings, { entries }),
  listExclusions: (): Promise<IpcResult<ExclusionDto[]>> =>
    invoke<ExclusionDto[]>(IPC_CHANNELS.dbListExclusions, {}),
  setExclusions: (patterns: string[]): Promise<IpcResult<ExclusionDto[]>> =>
    invoke<ExclusionDto[]>(IPC_CHANNELS.dbSetExclusions, { patterns }),
});

const monitoring = Object.freeze({
  start: (): Promise<IpcResult<MonitoringStatusDto>> =>
    invoke<MonitoringStatusDto>(IPC_CHANNELS.monitoringStart, {}),
  stop: (): Promise<IpcResult<MonitoringStatusDto>> =>
    invoke<MonitoringStatusDto>(IPC_CHANNELS.monitoringStop, {}),
  getStatus: (): Promise<IpcResult<MonitoringStatusDto>> =>
    invoke<MonitoringStatusDto>(IPC_CHANNELS.monitoringGetStatus, {}),
  listDirectories: (): Promise<IpcResult<MonitoredDirectoryDto[]>> =>
    invoke<MonitoredDirectoryDto[]>(IPC_CHANNELS.monitoringListDirectories, {}),
  chooseDirectory: (): Promise<IpcResult<string | null>> =>
    invoke<string | null>(IPC_CHANNELS.monitoringChooseDirectory, {}),
  addDirectory: (path: string): Promise<IpcResult<MonitoredDirectoryDto[]>> =>
    invoke<MonitoredDirectoryDto[]>(IPC_CHANNELS.monitoringAddDirectory, { path }),
  removeDirectory: (directoryId: string): Promise<IpcResult<MonitoredDirectoryDto[]>> =>
    invoke<MonitoredDirectoryDto[]>(IPC_CHANNELS.monitoringRemoveDirectory, { directoryId }),
  addExclusion: (pattern: string): Promise<IpcResult<ExclusionDto[]>> =>
    invoke<ExclusionDto[]>(IPC_CHANNELS.monitoringAddExclusion, { pattern }),
  removeExclusion: (exclusionId: string): Promise<IpcResult<ExclusionDto[]>> =>
    invoke<ExclusionDto[]>(IPC_CHANNELS.monitoringRemoveExclusion, { exclusionId }),
  getRecentActivity: (limit?: number): Promise<IpcResult<FileChangeDto[]>> =>
    invoke<FileChangeDto[]>(IPC_CHANNELS.monitoringGetRecentActivity, { limit }),
});

const agents = Object.freeze({
  getDetectionStatus: (): Promise<IpcResult<AgentDetectionStatusDto>> =>
    invoke<AgentDetectionStatusDto>(IPC_CHANNELS.agentsGetDetectionStatus, {}),
  list: (): Promise<IpcResult<DetectedAgentDto[]>> =>
    invoke<DetectedAgentDto[]>(IPC_CHANNELS.agentsList, {}),
  listInstances: (agentKey: string): Promise<IpcResult<AgentInstanceDto[]>> =>
    invoke<AgentInstanceDto[]>(IPC_CHANNELS.agentsListInstances, { agentKey }),
  getDetails: (agentKey: string): Promise<IpcResult<AgentDetailsDto>> =>
    invoke<AgentDetailsDto>(IPC_CHANNELS.agentsGetDetails, { agentKey }),
  getCapabilities: (agentKey: string): Promise<IpcResult<AgentCapabilitySummaryDto>> =>
    invoke<AgentCapabilitySummaryDto>(IPC_CHANNELS.agentsGetCapabilities, { agentKey }),
  setDetectionEnabled: (enabled: boolean): Promise<IpcResult<AgentDetectionStatusDto>> =>
    invoke<AgentDetectionStatusDto>(IPC_CHANNELS.agentsSetDetectionEnabled, { enabled }),
  refresh: (): Promise<IpcResult<AgentDetectionStatusDto>> =>
    invoke<AgentDetectionStatusDto>(IPC_CHANNELS.agentsRefresh, {}),
});

const conversation = Object.freeze({
  getStatus: (): Promise<IpcResult<ConversationCaptureStatusDto>> =>
    invoke<ConversationCaptureStatusDto>(IPC_CHANNELS.conversationGetStatus, {}),
  setEnabled: (enabled: boolean): Promise<IpcResult<ConversationCaptureStatusDto>> =>
    invoke<ConversationCaptureStatusDto>(IPC_CHANNELS.conversationSetEnabled, { enabled }),
  refresh: (): Promise<IpcResult<ConversationCaptureStatusDto>> =>
    invoke<ConversationCaptureStatusDto>(IPC_CHANNELS.conversationRefresh, {}),
  setIncludeHistory: (
    includeHistory: boolean,
  ): Promise<IpcResult<ConversationCaptureStatusDto>> =>
    invoke<ConversationCaptureStatusDto>(IPC_CHANNELS.conversationSetIncludeHistory, {
      includeHistory,
    }),
  installOpenCodePlugin: (): Promise<IpcResult<OpenCodePluginInstallResultDto>> =>
    invoke<OpenCodePluginInstallResultDto>(IPC_CHANNELS.conversationInstallOpenCodePlugin, {}),
});

const background = Object.freeze({
  getStatus: (): Promise<IpcResult<BackgroundStatusDto>> =>
    invoke<BackgroundStatusDto>(IPC_CHANNELS.backgroundGetStatus, {}),
  getHealth: (): Promise<IpcResult<BackgroundHealthDto>> =>
    invoke<BackgroundHealthDto>(IPC_CHANNELS.backgroundGetHealth, {}),
  pause: (): Promise<IpcResult<BackgroundStatusDto>> =>
    invoke<BackgroundStatusDto>(IPC_CHANNELS.backgroundPause, {}),
  resume: (): Promise<IpcResult<BackgroundStatusDto>> =>
    invoke<BackgroundStatusDto>(IPC_CHANNELS.backgroundResume, {}),
  setAutoStart: (enabled: boolean): Promise<IpcResult<BackgroundStatusDto>> =>
    invoke<BackgroundStatusDto>(IPC_CHANNELS.backgroundSetAutoStart, { enabled }),
  setStartupEnabled: (
    enabled: boolean,
  ): Promise<IpcResult<WindowsStartupStatusDto>> =>
    invoke<WindowsStartupStatusDto>(IPC_CHANNELS.backgroundSetStartup, { enabled }),
  onNavigate: (listener: (route: string) => void): (() => void) => {
    const handler = (_event: unknown, route: unknown): void => {
      if (typeof route === 'string') listener(route);
    };
    ipcRenderer.on(IPC_CHANNELS.appNavigate, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appNavigate, handler);
  },
});

const updates = Object.freeze({
  getState: (): Promise<IpcResult<UpdateStateDto>> =>
    invoke<UpdateStateDto>(IPC_CHANNELS.updateGetState, {}),
  check: (): Promise<IpcResult<UpdateStateDto>> =>
    invoke<UpdateStateDto>(IPC_CHANNELS.updateCheck, {}),
  install: (): Promise<IpcResult<UpdateStateDto>> =>
    invoke<UpdateStateDto>(IPC_CHANNELS.updateInstall, {}),
  onState: (listener: (state: UpdateStateDto) => void): (() => void) => {
    const handler = (_event: unknown, state: UpdateStateDto): void => {
      listener(state);
    };
    ipcRenderer.on(IPC_CHANNELS.updateStateChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.updateStateChanged, handler);
  },
});

const api = Object.freeze({
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC_CHANNELS.appGetInfo),
  getWatcherStatus: (): Promise<WatcherStatus> =>
    ipcRenderer.invoke(IPC_CHANNELS.watcherGetStatus),
  background,
  monitoring,
  agents,
  conversation,
  db,
  updates,
});

export type AgentVaultApi = typeof api;

contextBridge.exposeInMainWorld('agentvault', api);
