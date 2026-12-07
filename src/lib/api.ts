import type {
  AgentDetectionStatusDto,
  AgentVaultApi,
  BackgroundHealthDto,
  BackgroundStatusDto,
  ConversationCaptureStatusDto,
  DashboardStatsDto,
  IpcErrorCode,
  IpcResult,
  MonitoringStatusDto,
  SettingsSnapshotDto,
  UpdateStateDto,
} from '@/types/agentvault';

const emptyDashboard: DashboardStatsDto = {
  totalSessions: 0,
  sessionsToday: 0,
  activeSessions: 0,
  totalPrompts: 0,
  totalResponses: 0,
  capturedSessions: 0,
  averagePromptsPerSession: 0,
  trackedProjects: 0,
  totalFileChanges: 0,
  filesChangedToday: 0,
  driveHints: [],
  analyzedFiles: 0,
  functionsAdded: 0,
  functionsModified: 0,
  functionsDeleted: 0,
  recentSessions: [],
  recentFileChanges: [],
  agentActivity: [],
};

const emptySettings: SettingsSnapshotDto = { settings: {}, exclusions: [] };

const browserConversationStatus: ConversationCaptureStatusDto = {
  enabled: false,
  polling: false,
  intervalMs: 3000,
  includeHistory: true,
  lastPollAt: null,
  lastPollDurationMs: null,
  capturedSessions: 0,
  capturedPrompts: 0,
  capturedResponses: 0,
  toolEvents: 0,
  agents: [],
  errors: [],
};

const browserMonitoringStatus: MonitoringStatusDto = {
  status: 'disabled',
  enabled: false,
  roots: [],
  watchedDirectories: 0,
  processedEvents: 0,
  directoriesCreated: 0,
  directoriesDeleted: 0,
  lastEventAt: null,
  errors: [],
};

const browserAgentStatus: AgentDetectionStatusDto = {
  state: 'disabled',
  enabled: false,
  scanning: false,
  lastScanAt: null,
  pollIntervalMs: 5000,
  scanCount: 0,
  supportedAgents: 0,
  detectedAgents: 0,
  runningInstances: 0,
  errors: [],
};

const browserBackgroundHealth: BackgroundHealthDto = {
  overall: 'paused',
  checkedAt: new Date(0).toISOString(),
  paused: true,
  databaseOk: false,
  components: [],
  queues: {
    correlationQueued: 0,
    codeAnalysisQueued: 0,
    codeAnalysisFailed: 0,
  },
  recentErrors: [],
};

const browserBackgroundStatus: BackgroundStatusDto = {
  paused: true,
  autoStart: true,
  minimizeToTray: true,
  continueWhenClosed: true,
  notificationsEnabled: false,
  pauseReason: null,
  monitoring: browserMonitoringStatus,
  agentDetection: browserAgentStatus,
  conversation: browserConversationStatus,
  startup: { supported: false, enabled: false, preferred: false, error: null },
};

const browserUpdateState: UpdateStateDto = {
  status: 'disabled',
  currentVersion: '1.6.17',
  latestVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseDate: null,
  progressPercent: null,
  checkedAt: null,
  error: null,
  canCheck: false,
  canInstall: false,
  disabledReason: 'Updates are only available in the desktop app.',
};

const disconnected = (): IpcResult<never> => ({
  ok: false,
  error: {
    code: 'DATABASE',
    message: 'The AgentVault database is only available inside the desktop app.',
  },
});

const unavailable = <T>(): Promise<IpcResult<T>> => Promise.resolve(disconnected());

const fallbackApi: AgentVaultApi = {
  getAppInfo: async () => ({
    name: 'AgentVault',
    version: '1.6.17',
    platform: 'win32',
    arch: 'x64',
  }),
  getWatcherStatus: async () => browserMonitoringStatus,
  background: {
    getStatus: async () => ({ ok: true, data: browserBackgroundStatus }),
    getHealth: async () => ({ ok: true, data: browserBackgroundHealth }),
    pause: () => unavailable(),
    resume: () => unavailable(),
    setAutoStart: () => unavailable(),
    setStartupEnabled: () => unavailable(),
    onNavigate: () => () => undefined,
  },
  agents: {
    getDetectionStatus: async () => ({ ok: true, data: browserAgentStatus }),
    list: async () => ({ ok: true, data: [] }),
    listInstances: async () => ({ ok: true, data: [] }),
    getDetails: () => unavailable(),
    getCapabilities: () => unavailable(),
    setDetectionEnabled: () => unavailable(),
    refresh: () => unavailable(),
  },
  monitoring: {
    start: () => unavailable(),
    stop: () => unavailable(),
    getStatus: async () => ({ ok: true, data: browserMonitoringStatus }),
    listDirectories: async () => ({ ok: true, data: [] }),
    chooseDirectory: async () => ({ ok: true, data: null }),
    addDirectory: () => unavailable(),
    removeDirectory: () => unavailable(),
    addExclusion: () => unavailable(),
    removeExclusion: () => unavailable(),
    getRecentActivity: async () => ({ ok: true, data: [] }),
  },
  conversation: {
    getStatus: async () => ({ ok: true, data: browserConversationStatus }),
    setEnabled: () => unavailable(),
    refresh: () => unavailable(),
    setIncludeHistory: () => unavailable(),
    installOpenCodePlugin: () => unavailable(),
  },
  updates: {
    getState: async () => ({ ok: true, data: browserUpdateState }),
    check: () => unavailable(),
    install: () => unavailable(),
    onState: () => () => undefined,
  },
  db: {
    initialize: () => unavailable(),
    getInfo: () => unavailable(),
    checkIntegrity: () => unavailable(),
    createBackup: () => unavailable(),
    listBackups: async () => ({ ok: true, data: [] }),
    restoreBackup: () => unavailable(),
    getDashboardStats: async () => ({ ok: true, data: emptyDashboard }),
    listProjects: async () => ({ ok: true, data: [] }),
    addProject: () => unavailable(),
    listAgents: async () => ({ ok: true, data: [] }),
    listSessions: async () => ({ ok: true, data: [] }),
    getSessionDetails: () => unavailable(),
    getSessionDelta: () => unavailable(),
    listPrompts: async () => ({ ok: true, data: [] }),
    listFileChanges: async () => ({ ok: true, data: [] }),
    getCodeChanges: async () => ({ ok: true, data: [] }),
    getFileChangeDetails: () => unavailable(),
    setFileAttribution: () => unavailable(),
    search: async () => ({
      ok: true,
      data: {
        sessions: [],
        prompts: [],
        totalSessions: 0,
        totalPrompts: 0,
        offset: 0,
        limit: 20,
        hasMore: false,
      },
    }),
    getSettings: async () => ({ ok: true, data: emptySettings }),
    updateSettings: async (entries) => ({
      ok: true,
      data: {
        settings: Object.fromEntries(entries.map((entry) => [entry.key, entry.value])),
        exclusions: [],
      },
    }),
    listExclusions: async () => ({ ok: true, data: [] }),
    setExclusions: async () => ({ ok: true, data: [] }),
  },
};

export const agentvault: AgentVaultApi = window.agentvault ?? fallbackApi;

export class IpcError extends Error {
  readonly code: IpcErrorCode;

  constructor(code: IpcErrorCode, message: string) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
  }
}

export async function unwrap<T>(result: Promise<IpcResult<T>>): Promise<T> {
  const response = await result;
  if (!response.ok) {
    throw new IpcError(response.error.code, response.error.message);
  }
  return response.data;
}

export const db = agentvault.db;
export const agents = agentvault.agents;
export const conversation = agentvault.conversation;
export const background = agentvault.background;
export const updates = agentvault.updates;
