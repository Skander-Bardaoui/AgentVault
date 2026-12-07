import { app, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  IPC_CHANNELS,
  type AppInfo,
  type BackgroundStatusDto,
  type IpcResult,
  type UpdateStateDto,
  type WatcherStatus,
} from './channels';
import type { DatabaseService } from './db/database';
import { DatabaseBackupService } from './db/database-backup-service';
import { AppError, NotFoundError, toAppError } from './db/errors';
import {
  parseAddMonitoredDirectoryRequest,
  parseAddMonitoringExclusionRequest,
  parseAddProjectRequest,
  parseGetAgentDetailsRequest,
  parseGetCodeChangesRequest,
  parseGetFileChangeDetailsRequest,
  parseGetSessionDetailsRequest,
  parseGetSessionDeltaRequest,
  parseListFileChangesRequest,
  parseListPromptsRequest,
  parseListSessionsRequest,
  parseRecentActivityRequest,
  parseRemoveMonitoredDirectoryRequest,
  parseRemoveMonitoringExclusionRequest,
  parseRestoreBackupRequest,
  parseSearchRequest,
  parseSetAgentDetectionEnabledRequest,
  parseSetBackgroundAutoStartRequest,
  parseSetConversationCaptureEnabledRequest,
  parseSetConversationIncludeHistoryRequest,
  parseSetExclusionsRequest,
  parseSetFileAttributionRequest,
  parseSetWindowsStartupRequest,
  parseUpdateSettingsRequest,
} from './db/validation';
import {
  GlobalMonitoringService,
  isMonitoringSettingKey,
} from './monitoring';
import { canonicalPath, displayNameForRoot } from './monitoring/paths';
import { AgentDetectionService, isAgentDetectionSettingKey } from './agents';
import type { ConversationCaptureService } from './conversation/conversation-capture-service';
import { isConversationSettingKey } from './conversation/settings';
import { PromptFileCorrelationEngine } from './correlation';
import type { CodeAnalysisService } from './codeintel/code-analysis-service';
import { isCodeAnalysisSettingKey } from './codeintel/settings';
import type { BackgroundMonitoringManager } from './background/background-monitoring-manager';
import type { MonitoringHealthService } from './background/monitoring-health-service';
import type { WindowsStartupService } from './background/windows-startup-service';
import type { UpdateService } from './updater';

export interface BackgroundIpcServices {
  manager: BackgroundMonitoringManager;
  health: MonitoringHealthService;
  startup: WindowsStartupService;
}

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function fail(error: AppError): IpcResult<never> {
  return { ok: false, error: { code: error.code, message: error.message } };
}

/** Only the bundled renderer (file:// in production, Vite in dev) may call the bridge. */
function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url ?? '';
  const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
  const trustedOrigin = devServerUrl
    ? devServerUrl
    : pathToFileURL(path.join(__dirname, '../dist/index.html')).toString();
  if (!senderUrl.startsWith(trustedOrigin)) {
    throw new AppError('INTERNAL', 'Untrusted IPC sender.');
  }
}

export function registerIpcHandlers(
  db: DatabaseService,
  monitoring: GlobalMonitoringService,
  detection: AgentDetectionService,
  conversation: ConversationCaptureService,
  correlation: PromptFileCorrelationEngine,
  codeAnalysis?: CodeAnalysisService,
  background?: BackgroundIpcServices,
  backupDirectory?: string,
  updates?: UpdateService,
): void {
  const handle = <TInput, TOutput>(
    channel: string,
    parse: (input: unknown) => TInput,
    handler: (input: TInput) => TOutput | Promise<TOutput>,
  ): void => {
    ipcMain.handle(channel, async (event, raw: unknown) => {
      try {
        assertTrustedSender(event);
        return ok(await handler(parse(raw)));
      } catch (error) {
        const appError = toAppError(error);
        console.error(`[ipc] ${channel} failed:`, error);
        return fail(appError);
      }
    });
  };

  const handlePlain = <T>(channel: string, handler: () => T | Promise<T>): void => {
    ipcMain.handle(channel, async (event) => {
      try {
        assertTrustedSender(event);
        return await handler();
      } catch (error) {
        const appError = toAppError(error);
        console.error(`[ipc] ${channel} failed:`, error);
        throw new Error(appError.message);
      }
    });
  };

  handlePlain<AppInfo>(IPC_CHANNELS.appGetInfo, () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
  }));

  const requireBackground = (): BackgroundIpcServices => {
    if (!background) {
      throw new AppError('INTERNAL', 'Background services are not available.');
    }
    return background;
  };
  const backgroundStatus = (): BackgroundStatusDto => {
    const services = requireBackground();
    return {
      ...services.manager.getStatus(),
      startup: services.startup.getStatus(),
    };
  };

  const backups = new DatabaseBackupService(
    db,
    backupDirectory ?? path.join(path.dirname(db.filePath), '..', 'backups'),
  );

  handlePlain<WatcherStatus>(IPC_CHANNELS.watcherGetStatus, () => monitoring.getStatus());

  handlePlain<BackgroundStatusDto>(IPC_CHANNELS.backgroundGetStatus, () => backgroundStatus());
  handle(IPC_CHANNELS.backgroundGetHealth, () => ({}), () => requireBackground().health.refresh());
  handle(IPC_CHANNELS.backgroundPause, () => ({}), async () => {
    await requireBackground().manager.pause('manual');
    return backgroundStatus();
  });
  handle(IPC_CHANNELS.backgroundResume, () => ({}), async () => {
    await requireBackground().manager.resume();
    return backgroundStatus();
  });
  handle(
    IPC_CHANNELS.backgroundSetAutoStart,
    parseSetBackgroundAutoStartRequest,
    async (input) => {
      await requireBackground().manager.setAutoStart(input.enabled);
      return backgroundStatus();
    },
  );
  handle(IPC_CHANNELS.backgroundSetStartup, parseSetWindowsStartupRequest, (input) =>
    requireBackground().startup.setEnabled(input.enabled),
  );

  handle(IPC_CHANNELS.monitoringStart, () => ({}), () => monitoring.start());
  handle(IPC_CHANNELS.monitoringStop, () => ({}), () => monitoring.stop());
  handle(IPC_CHANNELS.monitoringGetStatus, () => ({}), () => monitoring.getStatus());
  handle(IPC_CHANNELS.monitoringListDirectories, () => ({}), () =>
    monitoring.listDirectories(),
  );
  handle(IPC_CHANNELS.monitoringChooseDirectory, () => ({}), async () => {
    const selection = await dialog.showOpenDialog({
      title: 'Add monitored folder',
      buttonLabel: 'Monitor Folder',
      properties: ['openDirectory', 'dontAddToRecent'],
    });
    return selection.canceled ? null : (selection.filePaths[0] ?? null);
  });
  handle(
    IPC_CHANNELS.monitoringAddDirectory,
    parseAddMonitoredDirectoryRequest,
    (input) => monitoring.addDirectory(input.path),
  );
  handle(
    IPC_CHANNELS.monitoringRemoveDirectory,
    parseRemoveMonitoredDirectoryRequest,
    (input) => monitoring.removeDirectory(input.directoryId),
  );
  handle(
    IPC_CHANNELS.monitoringAddExclusion,
    parseAddMonitoringExclusionRequest,
    async (input) => {
      const result = await monitoring.addExclusion(input.pattern);
      correlation.reloadConfiguration();
      return result;
    },
  );
  handle(
    IPC_CHANNELS.monitoringRemoveExclusion,
    parseRemoveMonitoringExclusionRequest,
    async (input) => {
      const result = await monitoring.removeExclusion(input.exclusionId);
      correlation.reloadConfiguration();
      return result;
    },
  );
  handle(
    IPC_CHANNELS.monitoringGetRecentActivity,
    parseRecentActivityRequest,
    (input) => monitoring.getRecentActivity(input.limit),
  );

  handle(IPC_CHANNELS.agentsGetDetectionStatus, () => ({}), () => detection.getStatus());
  handle(IPC_CHANNELS.agentsList, () => ({}), () => detection.listDetectedAgents());
  handle(IPC_CHANNELS.agentsListInstances, parseGetAgentDetailsRequest, (input) =>
    detection.listInstances(input.agentKey),
  );
  handle(IPC_CHANNELS.agentsGetDetails, parseGetAgentDetailsRequest, (input) =>
    detection.getAgentDetails(input.agentKey),
  );
  handle(IPC_CHANNELS.agentsGetCapabilities, parseGetAgentDetailsRequest, (input) =>
    detection.getCapabilities(input.agentKey),
  );
  handle(IPC_CHANNELS.agentsSetDetectionEnabled, parseSetAgentDetectionEnabledRequest, (input) =>
    detection.setEnabled(input.enabled),
  );
  handle(IPC_CHANNELS.agentsRefresh, () => ({}), async () => {
    await detection.refresh();
    return detection.getStatus();
  });

  handle(IPC_CHANNELS.conversationGetStatus, () => ({}), () => conversation.getStatus());
  handle(
    IPC_CHANNELS.conversationSetEnabled,
    parseSetConversationCaptureEnabledRequest,
    (input) => conversation.setEnabled(input.enabled),
  );
  handle(IPC_CHANNELS.conversationRefresh, () => ({}), () => conversation.refresh());
  handle(
    IPC_CHANNELS.conversationSetIncludeHistory,
    parseSetConversationIncludeHistoryRequest,
    (input) => conversation.setIncludeHistory(input.includeHistory),
  );
  handle(IPC_CHANNELS.conversationInstallOpenCodePlugin, () => ({}), () =>
    conversation.installOpenCodePlugin(),
  );

  handle(IPC_CHANNELS.dbInitialize, () => ({}), () => db.getInfo());
  handle(IPC_CHANNELS.dbGetInfo, () => ({}), () => db.getInfo());
  handle(IPC_CHANNELS.dbCheckIntegrity, () => ({}), () => db.integrityCheck());
  handle(IPC_CHANNELS.dbCreateBackup, () => ({}), () => backups.createBackup());
  handle(IPC_CHANNELS.dbListBackups, () => ({}), () => backups.listBackups());
  handle(IPC_CHANNELS.dbRestoreBackup, parseRestoreBackupRequest, (input) =>
    backups.stageRestore(input.name),
  );

  handle(IPC_CHANNELS.dbGetDashboardStats, () => ({}), () => db.stats.dashboard());
  handle(IPC_CHANNELS.dbListProjects, () => ({}), () => db.projects.list());
  handle(IPC_CHANNELS.dbAddProject, parseAddProjectRequest, async (input) => {
    // Registering a project also monitors its folder, otherwise sessions in it
    // would be tracked but its files would never produce activity.
    await monitoring.addDirectory(input.path);
    const absolutePath = canonicalPath(input.path);
    return db.projects.upsert({
      name: displayNameForRoot(absolutePath),
      absolutePath,
    });
  });
  handle(IPC_CHANNELS.dbListAgents, () => ({}), () => db.agents.list());

  handle(IPC_CHANNELS.dbListSessions, parseListSessionsRequest, (input) =>
    db.sessions.list(input),
  );

  handle(IPC_CHANNELS.dbGetSessionDetails, parseGetSessionDetailsRequest, (input) => {
    const details = db.sessions.getDetails(input.sessionId);
    if (!details) {
      throw new NotFoundError('Session not found.');
    }
    return details;
  });

  handle(IPC_CHANNELS.dbGetSessionDelta, parseGetSessionDeltaRequest, (input) => {
    const delta = db.sessions.getDelta(input.sessionId, input.cursor);
    if (!delta) {
      throw new NotFoundError('Session not found.');
    }
    return delta;
  });

  handle(IPC_CHANNELS.dbListPrompts, parseListPromptsRequest, (input) => {
    if (!db.sessions.getById(input.sessionId)) {
      throw new NotFoundError('Session not found.');
    }
    return db.prompts.listBySession(input.sessionId);
  });

  handle(IPC_CHANNELS.dbListFileChanges, parseListFileChangesRequest, (input) =>
    db.fileChanges.list(input),
  );

  handle(IPC_CHANNELS.dbGetCodeChanges, parseGetCodeChangesRequest, (input) => {
    if (!db.fileChanges.getById(input.fileChangeId)) {
      throw new NotFoundError('File change not found.');
    }
    return db.codeChanges.listByFileChange(input.fileChangeId);
  });

  handle(IPC_CHANNELS.dbGetFileChangeDetails, parseGetFileChangeDetailsRequest, (input) =>
    correlation.getFileChangeDetails(input.fileChangeId),
  );

  handle(IPC_CHANNELS.dbSetFileAttribution, parseSetFileAttributionRequest, (input) =>
    correlation.setFileAttribution(input.fileChangeId, input.action, input.promptId ?? null),
  );

  handle(IPC_CHANNELS.dbSearch, parseSearchRequest, (input) =>
    db.sessions.search(input.query, input.limit ?? 20, input.offset ?? 0),
  );

  handle(IPC_CHANNELS.dbGetSettings, () => ({}), () => ({
    settings: db.settings.getAll(),
    exclusions: db.exclusions.list().map((exclusion) => exclusion.path),
  }));

  handle(IPC_CHANNELS.dbUpdateSettings, parseUpdateSettingsRequest, async (input) => {
    db.settings.setMany(input.entries);
    if (input.entries.some((entry) => isMonitoringSettingKey(entry.key))) {
      await monitoring.reloadConfiguration();
    }
    if (input.entries.some((entry) => isAgentDetectionSettingKey(entry.key))) {
      detection.reloadConfiguration();
    }
    if (input.entries.some((entry) => isConversationSettingKey(entry.key))) {
      conversation.reloadConfiguration();
    }
    if (input.entries.some((entry) => PromptFileCorrelationEngine.isSettingKey(entry.key))) {
      correlation.reloadConfiguration();
    }
    if (
      codeAnalysis &&
      input.entries.some((entry) => isCodeAnalysisSettingKey(entry.key))
    ) {
      codeAnalysis.reloadConfiguration();
    }
    return {
      settings: db.settings.getAll(),
      exclusions: db.exclusions.list().map((exclusion) => exclusion.path),
    };
  });

  handle(IPC_CHANNELS.dbListExclusions, () => ({}), () => db.exclusions.list());

  handle(IPC_CHANNELS.dbSetExclusions, parseSetExclusionsRequest, async (input) => {
    const result = db.exclusions.replaceAll(input.patterns);
    await monitoring.reloadConfiguration();
    correlation.reloadConfiguration();
    return result;
  });

  const requireUpdates = (): UpdateService => {
    if (!updates) {
      throw new AppError('INTERNAL', 'Update service is not available.');
    }
    return updates;
  };

  handle<Record<string, never>, UpdateStateDto>(
    IPC_CHANNELS.updateGetState,
    () => ({}),
    () => requireUpdates().getState(),
  );
  handle<Record<string, never>, UpdateStateDto>(
    IPC_CHANNELS.updateCheck,
    () => ({}),
    () => requireUpdates().checkNow(),
  );
  handle<Record<string, never>, UpdateStateDto>(
    IPC_CHANNELS.updateInstall,
    () => ({}),
    () => requireUpdates().installNow(),
  );
}
