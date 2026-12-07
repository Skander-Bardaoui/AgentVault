import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  Notification,
  session,
  shell,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeProductionLogging } from './logging';
import { DatabaseService } from './db/database';
import { DatabaseBackupService } from './db/database-backup-service';
import { errorMessage } from './db/errors';
import { registerIpcHandlers } from './ipc';
import { IPC_CHANNELS } from './channels';
import { GlobalMonitoringService } from './monitoring';
import { canonicalPath, isSameOrWithin, pathKey } from './monitoring/paths';
import { AgentDetectionService } from './agents';
import { createConversationAdapters } from './conversation/adapters';
import { ConversationCaptureService } from './conversation/conversation-capture-service';
import { PromptFileCorrelationEngine } from './correlation';
import { CodeAnalysisService } from './codeintel/code-analysis-service';
import {
  ApplicationLifecycleService,
  BackgroundMonitoringManager,
  BackgroundNotificationService,
  MonitoringHealthService,
  SystemTrayService,
  WindowsStartupService,
  loadBackgroundSettings,
  type LoginItemAdapter,
} from './background';
import { UpdateService } from './updater';

// Packaged builds must never honor the dev-server override from the environment.
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const isDev = Boolean(devServerUrl);
const startHidden = process.argv.includes('--hidden');
const rendererIndexPath = path.join(__dirname, '../dist/index.html');
const analysisWorkerPath = app.isPackaged
  ? path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'dist-electron',
      'codeintel',
      'code-analysis-worker.js',
    )
  : path.join(__dirname, 'codeintel', 'code-analysis-worker.js');
let lastRendererRecovery = 0;

const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self' ws://127.0.0.1:5173 http://127.0.0.1:5173",
].join('; ');

let mainWindow: BrowserWindow | null = null;
let database: DatabaseService | null = null;
let monitoring: GlobalMonitoringService | null = null;
let detection: AgentDetectionService | null = null;
let conversation: ConversationCaptureService | null = null;
let correlation: PromptFileCorrelationEngine | null = null;
let codeAnalysis: CodeAnalysisService | null = null;
let backgroundManager: BackgroundMonitoringManager | null = null;
let healthService: MonitoringHealthService | null = null;
let trayService: SystemTrayService | null = null;
let lifecycle: ApplicationLifecycleService | null = null;
let startupService: WindowsStartupService | null = null;
let updateService: UpdateService | null = null;
let cleanedUp = false;
// Set as soon as a quit begins so late `second-instance` launches can never
// resurrect a window on a process whose database is already closed.
let shuttingDown = false;

function createWindow(route = '/'): BrowserWindow {
  const saved = lifecycle?.getWindowOptions() ?? {};
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    ...saved,
    minWidth: 1120,
    minHeight: 720,
    title: 'AgentVault',
    backgroundColor: '#121319',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      devTools: isDev,
    },
  });
  mainWindow = window;

  lifecycle?.attachWindow(window);

  window.once('ready-to-show', () => {
    window.show();
    if (lifecycle?.shouldRestoreMaximized()) {
      window.maximize();
    }
  });

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev
      ? url.startsWith(devServerUrl as string)
      : url.startsWith(pathToFileURL(rendererIndexPath).toString());
    if (!allowed) {
      event.preventDefault();
    }
  });

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(
      `[window] renderer process gone (${details.reason}, exit ${details.exitCode})`,
    );
    const now = Date.now();
    if (
      details.reason !== 'clean-exit' &&
      now - lastRendererRecovery > 60_000 &&
      !window.isDestroyed()
    ) {
      lastRendererRecovery = now;
      setTimeout(() => {
        if (!window.isDestroyed()) {
          window.webContents.reload();
        }
      }, 1000);
    }
  });

  if (isDev) {
    void window.loadURL(`${devServerUrl as string}/#${route}`);
  } else {
    void window.loadURL(`${pathToFileURL(rendererIndexPath).toString()}#${route}`);
  }
  return window;
}

function navigateMainWindow(route: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const send = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(IPC_CHANNELS.appNavigate, route);
  };
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

function openMainWindow(route?: string): void {
  if (shuttingDown) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(route ?? '/');
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  if (route) {
    navigateMainWindow(route);
  }
}

function openDatabase(): DatabaseService {
  const filePath = path.join(app.getPath('userData'), 'database', 'agentvault.db');
  const restore = DatabaseBackupService.applyPendingRestore(filePath, backupDirectory());
  if (restore.restored) {
    console.log(`[db] applied staged restore (previous database kept as ${restore.detail})`);
  } else if (restore.detail) {
    console.error(`[db] staged restore skipped: ${restore.detail}`);
  }
  const service = new DatabaseService(filePath);
  const integrity = service.integrityCheck();
  if (integrity.ok) {
    console.log('[db] integrity quick_check ok');
  } else {
    console.error(`[db] integrity quick_check failed: ${integrity.detail}`);
  }
  console.log(
    `[db] initialized ${service.filePath} (schema v${service.schemaVersion})`,
  );
  return service;
}

function backupDirectory(): string {
  return path.join(app.getPath('userData'), 'backups');
}

function trayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'build', 'icon.png');
}

function createLoginItemAdapter(): LoginItemAdapter {
  return {
    isSupported: () => process.platform === 'win32',
    context: () => ({
      executablePath: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: app.isPackaged,
    }),
    set: (input) => {
      app.setLoginItemSettings({
        openAtLogin: input.openAtLogin,
        path: input.path,
        args: input.args,
      });
    },
    isEnabled: (input) =>
      app.getLoginItemSettings({
        path: input.path,
        args: input.args,
      }).openAtLogin,
  };
}

initializeProductionLogging();

function hasPackagedAssets(): boolean {
  if (!app.isPackaged) {
    return true;
  }
  return fs.existsSync(rendererIndexPath) && fs.existsSync(path.join(__dirname, 'preload.js'));
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // The ready handler creates the first window; a launch that races app
    // startup must not try to create one before Electron is ready.
    if (!app.isReady()) return;
    openMainWindow();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.agentvault.desktop');
    Menu.setApplicationMenu(null);

    if (!hasPackagedAssets()) {
      dialog.showErrorBox(
        'AgentVault',
        'The application files are incomplete. Please reinstall AgentVault.',
      );
      app.quit();
      return;
    }

    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.setPermissionRequestHandler(
      (_webContents, _permission, callback) => callback(false),
    );

    if (isDev) {
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [DEV_CSP],
          },
        });
      });
    }

    try {
      database = openDatabase();
    } catch (error) {
      dialog.showErrorBox(
        'AgentVault',
        `The local SQLite database could not be initialized.\n\n${errorMessage(error)}`,
      );
      app.quit();
      return;
    }
    const db = database;

    const snapshotRootDirectory = path.join(app.getPath('userData'), 'correlation');
    const codeAnalysisService = new CodeAnalysisService(db, {
      snapshotRootDirectory,
      workerPath: analysisWorkerPath,
    });
    codeAnalysis = codeAnalysisService;
    const correlationEngine = new PromptFileCorrelationEngine(db, {
      snapshotRootDirectory,
      onFileChangeProcessed: (change) => {
        codeAnalysisService.enqueue(change);
        codeAnalysisService.refreshAttribution(change.id);
      },
      onAttributionChanged: (fileChangeId) =>
        codeAnalysisService.refreshAttribution(fileChangeId),
    });
    correlation = correlationEngine;
    const correlationStatus = correlationEngine.initialize();
    codeAnalysisService.initialize();
    console.log(
      `[correlation] ready (git ${correlationStatus.gitAvailable ? 'available' : 'unavailable'}, ${correlationStatus.recoveredContexts} contexts recovered)`,
    );

    const monitoringService = new GlobalMonitoringService(db, {
      onFileChangesPersisted: (changes) => correlationEngine.queueChanges(changes),
    });
    monitoring = monitoringService;

    const autoMonitorProjectFolders = async (): Promise<number> => {
      const homeKey = pathKey(app.getPath('home'));
      let added = 0;
      for (const project of db.projects.list()) {
        const rawPath = project.absolutePath;
        if (!rawPath || !path.isAbsolute(rawPath)) continue;
        const candidate = canonicalPath(rawPath);
        if (pathKey(candidate) === homeKey) continue;
        const roots = monitoringService.listDirectories();
        const alreadyCovered = roots.some((root) => isSameOrWithin(candidate, root.path));
        const wouldOverlap = roots.some((root) => isSameOrWithin(root.path, candidate));
        if (alreadyCovered || wouldOverlap) continue;
        try {
          await monitoringService.addDirectory(candidate);
          added += 1;
        } catch (error) {
          console.error(`[monitoring] auto-monitor skipped ${candidate}:`, errorMessage(error));
        }
      }
      return added;
    };
    const detectionService = new AgentDetectionService(db);
    detection = detectionService;
    const { adapters: conversationAdapters } = createConversationAdapters(
      db,
      app.getPath('home'),
    );
    const conversationService = new ConversationCaptureService(
      db,
      conversationAdapters,
      { correlationHooks: correlationEngine.hooks },
    );
    conversation = conversationService;

    const manager = new BackgroundMonitoringManager(
      db,
      monitoringService,
      detectionService,
      conversationService,
    );
    backgroundManager = manager;

    const notificationService = new BackgroundNotificationService(db, {
      isSupported: () => Notification.isSupported(),
      show: ({ title, body, onClick }) => {
        const notification = new Notification({ title, body });
        notification.on('click', () => {
          openMainWindow();
          onClick?.();
        });
        notification.show();
      },
    });

    // Portable builds run from an extracted temp folder and cannot replace
    // themselves; they advertise the new version but require a manual download.
    const portableBuild = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
    const updates = new UpdateService({
      updater: autoUpdater,
      currentVersion: app.getVersion(),
      enabled: app.isPackaged && !portableBuild,
      disabledReason: !app.isPackaged
        ? 'Update checks run only in installed builds.'
        : portableBuild
          ? 'The portable build cannot update itself. Download the new version from the releases page.'
          : null,
      isAutoCheckEnabled: () =>
        db.settings.get('update_auto_check') !== 'false',
      onLog: (message) => console.log(`[updates] ${message}`),
      onStateChanged: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.updateStateChanged, state);
        }
      },
      onUpdateDownloaded: (state) => {
        notificationService.notify({
          type: 'update_ready',
          title: 'AgentVault update ready',
          body: `Version ${state.latestVersion ?? 'new'} will install the next time you restart.`,
          dedupeKey: `update:${state.latestVersion ?? 'unknown'}`,
          onClick: () => openMainWindow('/settings'),
        });
        trayService?.refresh();
      },
    });
    updateService = updates;
    updates.initialize();

    const codeHealth = new MonitoringHealthService(
      db,
      manager,
      correlationEngine,
      codeAnalysisService,
      notificationService,
      {
        onChecked: () => trayService?.refresh(),
        onRecordError: (source, message) =>
          console.error(`[health] ${source}: ${message}`),
      },
    );
    healthService = codeHealth;

    const startup = new WindowsStartupService(db, createLoginItemAdapter());
    startupService = startup;
    try {
      const startupStatus = startup.initialize();
      if (startupStatus.error) {
        console.error(`[startup] ${startupStatus.error}`);
      }
    } catch (error) {
      console.error('[startup] initialization failed:', error);
    }

    const appLifecycle = new ApplicationLifecycleService({
      stateFilePath: path.join(app.getPath('userData'), 'window-state.json'),
      isMinimizeToTrayEnabled: () => loadBackgroundSettings(db).minimizeToTray,
      isContinueWhenClosedEnabled: () => loadBackgroundSettings(db).continueWhenClosed,
      onRequestQuit: () => app.quit(),
      onExitError: (error) => console.error('[lifecycle] quit failed:', error),
    });
    lifecycle = appLifecycle;

    const tray = new SystemTrayService({
      iconPath: trayIconPath(),
      getStatus: () => manager.getStatus(),
      getHealth: () => codeHealth.getHealth(),
      onOpen: () => openMainWindow(),
      onOpenRecentSessions: () => openMainWindow('/sessions'),
      onOpenSettings: () => openMainWindow('/settings'),
      onPause: async () => {
        await manager.pause('manual');
        tray.refresh();
      },
      onResume: async () => {
        await manager.resume();
        tray.refresh();
      },
      onExit: () => appLifecycle.requestQuit(),
      onError: (message, error) => console.error(`[tray] ${message}`, error),
    });
    trayService = tray;
    let trayAvailable = false;
    try {
      tray.create();
      trayAvailable = true;
    } catch (error) {
      console.error('[tray] creation failed:', error);
    }
    manager.onStatusChanged(() => tray.refresh());

    registerIpcHandlers(
      db,
      monitoringService,
      detectionService,
      conversationService,
      correlationEngine,
      codeAnalysisService,
      { manager, health: codeHealth, startup },
      backupDirectory(),
      updates,
    );

    if (!startHidden || !trayAvailable) {
      createWindow('/');
    }

    void initializeBackgroundServices();

    async function initializeBackgroundServices(): Promise<void> {
      try {
        const status = await monitoringService.initialize();
        console.log(
          `[monitoring] ${status.status} (${status.roots.length} roots, ${status.watchedDirectories} watchers)`,
        );
      } catch (error) {
        console.error('[monitoring] initialization failed:', error);
      }

      try {
        await detectionService.initialize();
        const status = detectionService.getStatus();
        console.log(
          `[agents] ${status.state} (${status.supportedAgents} adapters, ${status.runningInstances} running instances)`,
        );
      } catch (error) {
        console.error('[agents] initialization failed:', error);
      }

      conversationService.initialize();
      const capture = conversationService.getStatus();
      console.log(
        `[conversation] ${capture.enabled ? 'active' : 'paused'} (${capture.capturedSessions} sessions, ${capture.capturedPrompts} prompts, ${capture.agents.filter((agent) => agent.available).length} available sources)`,
      );

      try {
        const background = await manager.initialize();
        console.log(
          `[background] ${background.paused ? 'paused' : 'active'} (auto-start ${background.autoStart ? 'on' : 'off'})`,
        );
      } catch (error) {
        console.error('[background] initialization failed:', error);
      }

      try {
        const added = await autoMonitorProjectFolders();
        if (added > 0) {
          console.log(`[monitoring] auto-monitored ${added} project folder(s)`);
        }
      } catch (error) {
        console.error('[monitoring] auto-monitor failed:', error);
      }

      codeHealth.start();
      tray.refresh();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        openMainWindow();
      }
    });
  });

  app.on('before-quit', () => {
    shuttingDown = true;
    lifecycle?.markQuitting();
  });

  app.on('will-quit', (event) => {
    shuttingDown = true;
    if (cleanedUp) {
      return;
    }
    event.preventDefault();
    cleanedUp = true;
    console.log('[shutdown] cleanup started');
    // Service teardown must never leave an invisible process holding the
    // database (and the single-instance lock) behind.
    const forceExit = setTimeout(() => {
      console.error('[shutdown] cleanup timed out; forcing exit');
      try {
        database?.close();
      } catch {
        // The process is exiting regardless.
      }
      database = null;
      app.exit(0);
    }, 5_000);
    // Stop the renderer before any service or the database is closed; otherwise
    // its polling surfaces "database connection is not open" errors mid-quit.
    const closingWindow = mainWindow;
    mainWindow = null;
    if (closingWindow && !closingWindow.isDestroyed()) {
      closingWindow.destroy();
    }
    const activeMonitoring = monitoring;
    const activeDetection = detection;
    const activeConversation = conversation;
    const activeCorrelation = correlation;
    const activeCodeAnalysis = codeAnalysis;
    const activeManager = backgroundManager;
    const activeHealth = healthService;
    const activeTray = trayService;
    const activeLifecycle = lifecycle;
    const activeUpdates = updateService;
    monitoring = null;
    detection = null;
    conversation = null;
    correlation = null;
    codeAnalysis = null;
    backgroundManager = null;
    healthService = null;
    trayService = null;
    lifecycle = null;
    startupService = null;
    updateService = null;
    const finish = (): void => {
      clearTimeout(forceExit);
      try {
        database?.close();
      } catch (error) {
        console.error('[shutdown] database close failed:', error);
      }
      database = null;
      console.log('[shutdown] database closed; exiting');
      app.quit();
    };
    try {
      activeUpdates?.dispose();
      activeHealth?.dispose();
      activeTray?.destroy();
      activeLifecycle?.dispose();
      activeManager?.dispose();
      activeCorrelation?.dispose();
      activeCodeAnalysis?.dispose();
      console.log('[shutdown] services signalled');
      void Promise.allSettled([
        activeMonitoring ? activeMonitoring.dispose() : Promise.resolve(),
        activeDetection ? activeDetection.dispose() : Promise.resolve(),
        activeConversation ? activeConversation.dispose() : Promise.resolve(),
      ])
        .then((results) => {
          for (const result of results) {
            if (result.status === 'rejected') {
              console.error('[shutdown] service disposal failed:', result.reason);
            }
          }
          console.log('[shutdown] services disposed');
        })
        .finally(finish);
    } catch (error) {
      console.error('[shutdown] cleanup failed:', error);
      finish();
    }
  });

  app.on('window-all-closed', () => {
    if (!lifecycle || lifecycle.shouldQuitOnAllWindowsClosed()) {
      app.quit();
    }
  });
}
