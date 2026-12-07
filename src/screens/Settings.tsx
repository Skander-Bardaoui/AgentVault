import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowDownToLine, FolderPlus, Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { ToggleRow } from '@/components/ui/ToggleRow';
import { ErrorState } from '@/components/ui/AsyncState';
import { agentvault, background, conversation, db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { useBackgroundHealth } from '@/lib/useBackgroundHealth';
import { useBackgroundStatus } from '@/lib/useBackgroundStatus';
import { useConversationStatus } from '@/lib/useConversationStatus';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';
import { useUpdateState } from '@/lib/useUpdateState';
import type { UpdateStateDto } from '@/types/agentvault';
import {
  conversationCaptureStatusLabel,
  conversationCaptureStatusTone,
} from '@/lib/labels';
import { formatBytes, formatClock, formatNumber } from '@/lib/format';

const defaultExclusionPlaceholder = [
  '**/node_modules/**',
  '**/.git/objects/**',
  '**/target/debug/**',
  '**/.env*',
].join('\n');

const defaultDirectoryExclusionPlaceholder = [
  'D:\\Virtual Machines',
  '**/backups/**',
  'secrets',
].join('\n');

const defaultExtensionPlaceholder = '.tmp\n.log\n.cache';

const settingsKeys = {
  startup: 'startup_with_windows',
  minimizeToTray: 'background_minimize_to_tray',
  continueWhenClosed: 'background_continue_monitoring_when_closed',
  autoStart: 'background_auto_start',
  notificationsEnabled: 'notifications_enabled',
  notificationsAgentDetected: 'notifications_agent_detected',
  notificationsNewSession: 'notifications_new_session',
  notificationsSessionCompleted: 'notifications_session_completed',
  notificationsMonitoringHealth: 'notifications_monitoring_health',
  notificationsUpdateReady: 'notifications_update_ready',
  autoUpdateCheck: 'update_auto_check',
  monitoringEnabled: 'monitoring_enabled',
  redact: 'redact_secrets',
  excludedDirectories: 'monitoring_excluded_directories',
  excludedExtensions: 'monitoring_excluded_extensions',
  maxHashBytes: 'monitoring_max_hash_bytes',
  analysisMaxFileBytes: 'analysis.max_file_bytes',
  analysisMaxSymbols: 'analysis.max_symbols_per_file',
} as const;

const MEGABYTE = 1024 * 1024;

function parsePatterns(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unable to save settings.';
}

function healthStateTone(
  state: 'active' | 'paused' | 'disabled' | 'error' | 'ok',
): 'success' | 'warning' | 'error' | 'neutral' {
  switch (state) {
    case 'active':
    case 'ok':
      return 'success';
    case 'paused':
      return 'warning';
    case 'error':
      return 'error';
    default:
      return 'neutral';
  }
}

function updateTone(
  status: UpdateStateDto['status'] | undefined,
): 'success' | 'warning' | 'error' | 'neutral' {
  switch (status) {
    case 'downloaded':
    case 'not-available':
      return 'success';
    case 'available':
    case 'downloading':
      return 'warning';
    case 'error':
      return 'error';
    default:
      return 'neutral';
  }
}

function updateLabel(status: UpdateStateDto['status'] | undefined): string {
  switch (status) {
    case 'downloaded':
      return 'Ready to install';
    case 'not-available':
      return 'Up to date';
    case 'available':
      return 'Update available';
    case 'downloading':
      return 'Downloading';
    case 'checking':
      return 'Checking';
    case 'error':
      return 'Check failed';
    case 'disabled':
      return 'Not available';
    default:
      return 'Idle';
  }
}

function updateDetail(state: UpdateStateDto | null): string {
  if (!state) return 'Loading update status…';
  switch (state.status) {
    case 'disabled':
      return state.disabledReason ?? 'Automatic updates are not available in this build.';
    case 'checking':
      return 'Contacting GitHub Releases…';
    case 'available':
      return `Version ${state.latestVersion} is being downloaded in the background.`;
    case 'downloading':
      return `Downloading version ${state.latestVersion ?? ''}…`;
    case 'downloaded':
      return `Version ${state.latestVersion ?? ''} is ready. Restart to install it now, or it will install when you quit AgentVault.`;
    case 'not-available':
      return state.checkedAt
        ? `You are running the latest version. Last checked ${formatClock(state.checkedAt)}.`
        : 'You are running the latest version.';
    case 'error':
      return state.error ?? 'The update check failed.';
    default:
      return 'AgentVault checks for new versions after launch and every 6 hours.';
  }
}

export function Settings() {
  const { hash } = useLocation();
  const settingsResult = useAsync(() => unwrap(db.getSettings()), []);
  const infoResult = useAsync(() => unwrap(db.getInfo()), []);
  const backupsResult = useAsync(() => unwrap(db.listBackups()), []);
  const monitoringResult = useMonitoringStatus(5000);
  const conversationResult = useConversationStatus(5000);
  const backgroundResult = useBackgroundStatus(5000);
  const healthResult = useBackgroundHealth(10000);
  const {
    state: updateState,
    error: updateError,
    busy: updateBusy,
    check: checkForUpdates,
    install: installUpdate,
  } = useUpdateState();

  const [startupWithWindows, setStartupWithWindows] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [continueWhenClosed, setContinueWhenClosed] = useState(true);
  const [autoStart, setAutoStart] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notifyAgentDetected, setNotifyAgentDetected] = useState(true);
  const [notifyNewSession, setNotifyNewSession] = useState(true);
  const [notifySessionCompleted, setNotifySessionCompleted] = useState(true);
  const [notifyMonitoringHealth, setNotifyMonitoringHealth] = useState(true);
  const [notifyUpdateReady, setNotifyUpdateReady] = useState(true);
  const [autoUpdateCheck, setAutoUpdateCheck] = useState(true);
  const [monitoringEnabled, setMonitoringEnabled] = useState(true);
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [exclusions, setExclusions] = useState('');
  const [excludedDirectories, setExcludedDirectories] = useState('');
  const [excludedExtensions, setExcludedExtensions] = useState('');
  const [maxHashMb, setMaxHashMb] = useState('5');
  const [analysisMaxMb, setAnalysisMaxMb] = useState('1');
  const [analysisMaxSymbols, setAnalysisMaxSymbols] = useState('5000');
  const [exclusionsLoaded, setExclusionsLoaded] = useState(false);
  const [exclusionsDirty, setExclusionsDirty] = useState(false);

  const [savingCount, setSavingCount] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [monitoringBusy, setMonitoringBusy] = useState(false);
  const [conversationBusy, setConversationBusy] = useState(false);
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [dataSafetyBusy, setDataSafetyBusy] = useState(false);
  const [dataSafetyMessage, setDataSafetyMessage] = useState<string | null>(null);
  const [dataSafetyError, setDataSafetyError] = useState<string | null>(null);
  const [selectedBackup, setSelectedBackup] = useState('');
  const [integrity, setIntegrity] = useState<{ ok: boolean; detail: string } | null>(null);

  useEffect(() => {
    if (!hash) return;
    // Chromium can drop smooth scrollIntoView in Electron windows; instant jumps work.
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' });
  }, [hash]);

  async function createDatabaseBackup(): Promise<void> {
    setDataSafetyBusy(true);
    setDataSafetyError(null);
    setDataSafetyMessage(null);
    try {
      const result = await unwrap(db.createBackup());
      setDataSafetyMessage(
        `Backup created: ${result.backup.name} (${formatBytes(result.backup.sizeBytes)}).`,
      );
      backupsResult.reload();
    } catch (error) {
      setDataSafetyError(error instanceof Error ? error.message : 'Backup failed.');
    } finally {
      setDataSafetyBusy(false);
    }
  }

  async function restoreSelectedBackup(): Promise<void> {
    if (!selectedBackup) return;
    const confirmed = window.confirm(
      `Restore ${selectedBackup}? The current database is backed up first, and the restore is applied the next time AgentVault starts.`,
    );
    if (!confirmed) return;
    setDataSafetyBusy(true);
    setDataSafetyError(null);
    setDataSafetyMessage(null);
    try {
      const result = await unwrap(db.restoreBackup(selectedBackup));
      setDataSafetyMessage(
        `Restore staged from ${selectedBackup}. Restart AgentVault to apply it. Safety backup: ${
          result.safetyBackup ?? 'none'
        }.`,
      );
      backupsResult.reload();
    } catch (error) {
      setDataSafetyError(error instanceof Error ? error.message : 'Restore failed.');
    } finally {
      setDataSafetyBusy(false);
    }
  }

  async function runIntegrityCheck(): Promise<void> {
    setDataSafetyBusy(true);
    setDataSafetyError(null);
    setDataSafetyMessage(null);
    try {
      const result = await unwrap(db.checkIntegrity());
      setIntegrity(result);
      if (!result.ok) {
        setDataSafetyError(`Integrity check failed: ${result.detail}`);
      }
    } catch (error) {
      setDataSafetyError(error instanceof Error ? error.message : 'Integrity check failed.');
    } finally {
      setDataSafetyBusy(false);
    }
  }

  const excludedSaveSeq = useRef(0);
  const latestExclusions = useRef(exclusions);
  latestExclusions.current = exclusions;

  useEffect(() => {
    if (settingsResult.data) {
      const values = settingsResult.data.settings;
      setStartupWithWindows(values[settingsKeys.startup] === 'true');
      setMinimizeToTray(values[settingsKeys.minimizeToTray] !== 'false');
      setContinueWhenClosed(values[settingsKeys.continueWhenClosed] !== 'false');
      setAutoStart(values[settingsKeys.autoStart] !== 'false');
      setNotificationsEnabled(values[settingsKeys.notificationsEnabled] === 'true');
      setNotifyAgentDetected(values[settingsKeys.notificationsAgentDetected] !== 'false');
      setNotifyNewSession(values[settingsKeys.notificationsNewSession] !== 'false');
      setNotifySessionCompleted(
        values[settingsKeys.notificationsSessionCompleted] !== 'false',
      );
      setNotifyMonitoringHealth(
        values[settingsKeys.notificationsMonitoringHealth] !== 'false',
      );
      setNotifyUpdateReady(values[settingsKeys.notificationsUpdateReady] !== 'false');
      setAutoUpdateCheck(values[settingsKeys.autoUpdateCheck] !== 'false');
      setMonitoringEnabled(values[settingsKeys.monitoringEnabled] !== 'false');
      setRedactSecrets(values[settingsKeys.redact] !== 'false');
      setExclusions(settingsResult.data.exclusions.join('\n'));
      setExcludedDirectories(values[settingsKeys.excludedDirectories] ?? '');
      setExcludedExtensions(values[settingsKeys.excludedExtensions] ?? '');
      const bytes = Number.parseInt(values[settingsKeys.maxHashBytes] ?? '', 10);
      setMaxHashMb(
        String(Number.isFinite(bytes) ? Math.max(1, Math.round(bytes / MEGABYTE)) : 5),
      );
      const analysisBytes = Number.parseInt(
        values[settingsKeys.analysisMaxFileBytes] ?? '',
        10,
      );
      setAnalysisMaxMb(
        String(
          Number.isFinite(analysisBytes)
            ? Math.max(1, Math.round(analysisBytes / MEGABYTE))
            : 1,
        ),
      );
      setAnalysisMaxSymbols(
        values[settingsKeys.analysisMaxSymbols] ?? '5000',
      );
      setExclusionsLoaded(true);
    } else if (settingsResult.error) {
      setExclusionsLoaded(true);
    }
  }, [settingsResult.data, settingsResult.error]);

  useEffect(() => {
    const status = backgroundResult.data?.startup;
    if (status) {
      setStartupWithWindows(status.preferred);
    }
  }, [backgroundResult.data?.startup.preferred]);

  const beginSave = () => {
    setSavingCount((current) => current + 1);
    setSaveError(null);
  };

  const endSave = () => {
    setSavingCount((current) => Math.max(0, current - 1));
  };

  const persistToggle = async (
    key: string,
    value: boolean,
    apply: (next: boolean) => void,
  ) => {
    beginSave();
    apply(value);
    try {
      await unwrap(db.updateSettings([{ key, value: value ? 'true' : 'false' }]));
      setSavedAt(new Date().toISOString());
    } catch (error) {
      apply(!value);
      setSaveError(errorMessage(error));
    } finally {
      endSave();
    }
  };

  const persistBackgroundToggle = async (
    key: string,
    value: boolean,
    apply: (next: boolean) => void,
  ) => {
    beginSave();
    apply(value);
    try {
      await unwrap(db.updateSettings([{ key, value: value ? 'true' : 'false' }]));
      backgroundResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      apply(!value);
      setSaveError(errorMessage(error));
    } finally {
      endSave();
    }
  };

  const persistStartupToggle = async (next: boolean) => {
    beginSave();
    setBackgroundBusy(true);
    try {
      const status = await unwrap(background.setStartupEnabled(next));
      setStartupWithWindows(status.preferred);
      if (status.error) {
        setSaveError(status.error);
      }
      backgroundResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setStartupWithWindows(!next);
      setSaveError(errorMessage(error));
    } finally {
      setBackgroundBusy(false);
      endSave();
    }
  };

  const persistAutoStartToggle = async (next: boolean) => {
    beginSave();
    setBackgroundBusy(true);
    try {
      const status = await unwrap(background.setAutoStart(next));
      setAutoStart(status.autoStart);
      setMonitoringEnabled(status.monitoring.enabled);
      backgroundResult.reload();
      monitoringResult.reload();
      conversationResult.reload();
      healthResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setAutoStart(!next);
      setSaveError(errorMessage(error));
    } finally {
      setBackgroundBusy(false);
      endSave();
    }
  };

  const toggleBackgroundPaused = async (nextPaused: boolean) => {
    beginSave();
    setBackgroundBusy(true);
    try {
      const status = await unwrap(
        nextPaused ? background.pause() : background.resume(),
      );
      setMonitoringEnabled(status.monitoring.enabled);
      backgroundResult.reload();
      monitoringResult.reload();
      conversationResult.reload();
      healthResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBackgroundBusy(false);
      endSave();
    }
  };

  const persistMonitoringToggle = async (next: boolean) => {
    beginSave();
    setMonitoringBusy(true);
    try {
      await unwrap(next ? agentvault.monitoring.start() : agentvault.monitoring.stop());
      setMonitoringEnabled(next);
      monitoringResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setMonitoringBusy(false);
      endSave();
    }
  };

  const persistConversationToggle = async (next: boolean) => {
    setConversationBusy(true);
    setSaveError(null);
    try {
      await unwrap(conversation.setEnabled(next));
      conversationResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setConversationBusy(false);
    }
  };

  const persistHistoryToggle = async (next: boolean) => {
    setConversationBusy(true);
    setSaveError(null);
    try {
      await unwrap(conversation.setIncludeHistory(next));
      conversationResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setConversationBusy(false);
    }
  };

  const installOpenCodePlugin = async () => {
    setConversationBusy(true);
    setSaveError(null);
    try {
      const result = await unwrap(conversation.installOpenCodePlugin());
      if (!result.ok) {
        setSaveError(result.detail);
      } else {
        setSavedAt(new Date().toISOString());
      }
      conversationResult.reload();
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setConversationBusy(false);
    }
  };

  const persistExclusions = async (raw: string) => {    const sequence = excludedSaveSeq.current + 1;
    excludedSaveSeq.current = sequence;
    beginSave();
    try {
      await unwrap(db.setExclusions(parsePatterns(raw)));
      setSavedAt(new Date().toISOString());
      monitoringResult.reload();
      if (excludedSaveSeq.current === sequence && latestExclusions.current === raw) {
        setExclusionsDirty(false);
      }
    } catch (error) {
      if (excludedSaveSeq.current === sequence) {
        setSaveError(errorMessage(error));
      }
    } finally {
      endSave();
    }
  };

  const persistTextSetting = async (key: string, value: string) => {
    beginSave();
    try {
      await unwrap(db.updateSettings([{ key, value }]));
      monitoringResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      endSave();
    }
  };

  const persistMaxHashSize = async () => {
    const megabytes = Number.parseInt(maxHashMb, 10);
    if (!Number.isFinite(megabytes) || megabytes < 1 || megabytes > 500) {
      setSaveError('The hashing size limit must be between 1 and 500 MB.');
      return;
    }
    await persistTextSetting(
      settingsKeys.maxHashBytes,
      String(megabytes * MEGABYTE),
    );
  };

  const persistAnalysisMaxFileSize = async () => {
    const megabytes = Number.parseInt(analysisMaxMb, 10);
    if (!Number.isFinite(megabytes) || megabytes < 1 || megabytes > 8) {
      setSaveError('The code analysis size limit must be between 1 and 8 MB.');
      return;
    }
    await persistTextSetting(
      settingsKeys.analysisMaxFileBytes,
      String(megabytes * MEGABYTE),
    );
  };

  const persistAnalysisMaxSymbols = async () => {
    const symbols = Number.parseInt(analysisMaxSymbols, 10);
    if (!Number.isFinite(symbols) || symbols < 100 || symbols > 50_000) {
      setSaveError('The symbol limit must be between 100 and 50,000.');
      return;
    }
    await persistTextSetting(settingsKeys.analysisMaxSymbols, String(symbols));
  };

  const addDirectory = async () => {
    beginSave();
    try {
      const chosen = await unwrap(agentvault.monitoring.chooseDirectory());
      if (!chosen) {
        return;
      }
      await unwrap(agentvault.monitoring.addDirectory(chosen));
      monitoringResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      endSave();
    }
  };

  const removeDirectory = async (directoryId: string) => {
    beginSave();
    try {
      await unwrap(agentvault.monitoring.removeDirectory(directoryId));
      monitoringResult.reload();
      setSavedAt(new Date().toISOString());
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      endSave();
    }
  };

  useEffect(() => {
    if (!exclusionsLoaded || !exclusionsDirty) return;
    const timer = window.setTimeout(() => {
      void persistExclusions(exclusions);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [exclusions, exclusionsDirty, exclusionsLoaded]);

  const saveLabel =
    savingCount > 0
      ? 'Saving…'
      : saveError
        ? saveError
        : savedAt
          ? `Saved ${formatClock(savedAt)}`
          : '';

  const monitoring = monitoringResult.data;
  const monitoringTone =
    monitoring?.status === 'active'
      ? 'success'
      : monitoring?.status === 'error'
        ? 'error'
        : monitoring?.status === 'paused'
          ? 'warning'
          : 'neutral';
  const monitoringLabel =
    monitoring?.status === 'active'
      ? 'Active'
      : monitoring?.status === 'error'
        ? 'Attention required'
        : monitoring?.status === 'paused'
          ? 'Paused'
          : 'Disabled';

  const backgroundState = backgroundResult.data;
  const health = healthResult.data;
  const backgroundPaused = backgroundState?.paused ?? false;
  const startupStatus = backgroundState?.startup;
  const startupDisabled =
    backgroundBusy || (startupStatus ? !startupStatus.supported : false);
  const healthTone =
    health?.overall === 'healthy'
      ? 'success'
      : health?.overall === 'paused'
        ? 'neutral'
        : health?.overall === 'degraded'
          ? 'warning'
          : 'error';
  const healthLabel =
    health?.overall === 'healthy'
      ? 'Healthy'
      : health?.overall === 'paused'
        ? 'Paused'
        : health?.overall === 'degraded'
          ? 'Needs attention'
          : 'Error';

  const capture = conversationResult.data;
  const openCodeCapture = capture?.agents.find((agent) => agent.agentKey === 'opencode');
  const captureTone =
    capture && capture.enabled
      ? capture.capturedPrompts > 0
        ? 'success'
        : 'warning'
      : 'neutral';

  return (
    <>
      <TopBar title="Settings" />

      <main className="flex flex-1 flex-col gap-6 overflow-y-auto p-6">
        <div className="flex max-w-4xl flex-col gap-6">
          {settingsResult.error ? (
            <ErrorState message={settingsResult.error.message} onRetry={settingsResult.reload} />
          ) : null}

          <section aria-label="General and Windows integration">
            <Panel className="divide-y divide-outline-variant">
              <div className="flex items-center justify-between bg-surface-container-low px-5 py-3.5">
                <h2 className="font-title text-title-md text-on-surface">
                  General &amp; Windows Integration
                </h2>
                <span
                  aria-live="polite"
                  className={
                    saveError
                      ? 'font-mono text-mono-sm text-error'
                      : 'font-mono text-mono-sm text-on-surface-variant'
                  }
                >
                  {saveLabel}
                </span>
              </div>

              <ToggleRow
                id="startup-with-windows"
                title="Startup with Windows"
                description="Launch AgentVault minimized to the system tray when you sign in. Only enabled when you turn it on here."
                checked={startupWithWindows}
                disabled={startupDisabled}
                onChange={(next) => void persistStartupToggle(next)}
              />

              <ToggleRow
                id="minimize-to-tray"
                title="Minimize to tray"
                description="Minimizing the window keeps AgentVault running in the system tray instead of the taskbar."
                checked={minimizeToTray}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.minimizeToTray,
                    next,
                    setMinimizeToTray,
                  )
                }
              />

              <ToggleRow
                id="continue-when-closed"
                title="Continue monitoring when the window is closed"
                description="Closing the window hides AgentVault to the tray and keeps monitoring active. Turn off to exit on close."
                checked={continueWhenClosed}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.continueWhenClosed,
                    next,
                    setContinueWhenClosed,
                  )
                }
              />

              <ToggleRow
                id="background-auto-start"
                title="Start monitoring automatically"
                description="Resume file monitoring, agent detection and conversation capture when AgentVault launches."
                checked={autoStart}
                disabled={backgroundBusy}
                onChange={(next) => void persistAutoStartToggle(next)}
              />

              <ToggleRow
                id="global-monitoring"
                title="Global file monitoring"
                description="Watch the folders below for created, modified, deleted and renamed files."
                checked={monitoringEnabled}
                onChange={(next) => {
                  if (!monitoringBusy) void persistMonitoringToggle(next);
                }}
              />

              {startupStatus?.error ? (
                <p className="px-5 py-3 font-mono text-mono-sm text-error">
                  {startupStatus.error}
                </p>
              ) : startupStatus && !startupStatus.supported ? (
                <p className="px-5 py-3 font-body text-body-sm text-on-surface-variant">
                  Windows startup integration is only available in the Windows desktop build.
                </p>
              ) : null}
            </Panel>
          </section>

          <section aria-label="Application updates">
            <Panel className="divide-y divide-outline-variant">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-container-low px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-title text-title-md text-on-surface">
                    Application Updates
                  </h2>
                  <Badge tone={updateTone(updateState?.status)} dot={updateState?.status === 'downloaded'}>
                    {updateLabel(updateState?.status)}
                  </Badge>
                </div>
                <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  v{updateState?.currentVersion ?? '…'}
                </span>
              </div>

              <ToggleRow
                id="auto-update-check"
                title="Check for updates automatically"
                description="Checks GitHub Releases after launch and every 6 hours, then downloads new versions in the background."
                checked={autoUpdateCheck}
                disabled={updateState?.status === 'disabled'}
                onChange={(next) =>
                  void persistToggle(settingsKeys.autoUpdateCheck, next, setAutoUpdateCheck)
                }
              />

              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-label text-label-lg text-on-surface">
                      {updateState?.status === 'downloaded'
                        ? `Version ${updateState.latestVersion ?? ''} ready`
                        : updateState?.status === 'available' || updateState?.status === 'downloading'
                          ? `Version ${updateState.latestVersion ?? ''}`
                          : 'AgentVault updates'}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {updateDetail(updateState)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Button
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      disabled={!updateState?.canCheck || updateBusy}
                      onClick={() => void checkForUpdates()}
                    >
                      Check Now
                    </Button>
                    {updateState?.canInstall ? (
                      <Button
                        variant="primary"
                        icon={<ArrowDownToLine className="h-3.5 w-3.5" />}
                        disabled={updateBusy}
                        onClick={() => void installUpdate()}
                      >
                        Restart to Update
                      </Button>
                    ) : null}
                  </div>
                </div>

                {updateState?.status === 'downloading' || updateState?.status === 'downloaded' ? (
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-container-lowest">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-state-change"
                        style={{ width: `${updateState.progressPercent ?? 0}%` }}
                      />
                    </div>
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      {updateState.progressPercent ?? 0}%
                    </span>
                  </div>
                ) : null}

                {updateError ? (
                  <span className="font-body text-body-sm text-error">{updateError}</span>
                ) : null}

                <span className="font-body text-body-sm text-on-surface-variant">
                  Update checks contact GitHub Releases only. Prompts, file contents and usage data
                  are never sent.
                </span>
              </div>
            </Panel>
          </section>

          <section aria-label="Background monitoring health and notifications">
            <Panel className="divide-y divide-outline-variant">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-container-low px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-title text-title-md text-on-surface">
                    Background Monitoring
                  </h2>
                  <Badge tone={healthTone} dot>
                    {healthLabel}
                  </Badge>
                  <Badge tone={backgroundPaused ? 'warning' : 'success'}>
                    {backgroundPaused ? 'Paused' : 'Running'}
                  </Badge>
                </div>
                <Button
                  size="sm"
                  variant={backgroundPaused ? 'primary' : 'default'}
                  icon={
                    backgroundPaused ? (
                      <Play className="h-3.5 w-3.5" />
                    ) : (
                      <Pause className="h-3.5 w-3.5" />
                    )
                  }
                  disabled={backgroundBusy}
                  onClick={() => void toggleBackgroundPaused(!backgroundPaused)}
                >
                  {backgroundPaused ? 'Resume Monitoring' : 'Pause Monitoring'}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Last health check
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                    {health?.checkedAt ? formatClock(health.checkedAt) : 'Waiting for first check'}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Event queues
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                    {formatNumber(health?.queues.correlationQueued ?? 0)} correlation ·{' '}
                    {formatNumber(health?.queues.codeAnalysisQueued ?? 0)} analysis
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 px-5 py-4">
                <span className="font-label text-label-lg text-on-surface">Service health</span>
                {(health?.components ?? []).map((component) => (
                  <div
                    key={component.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-body text-body-md text-on-surface">
                        {component.label}
                      </span>
                      <Badge tone={healthStateTone(component.state)}>{component.state}</Badge>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {component.detail}
                    </span>
                  </div>
                ))}
                {!health ? (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    Background health is loading.
                  </p>
                ) : null}
              </div>

              {health?.recentErrors.length ? (
                <div className="flex flex-col gap-1 px-5 py-4">
                  <span className="font-label text-label-lg text-on-surface">Recent issues</span>
                  {health.recentErrors.slice(-3).map((event, index) => (
                    <p
                      key={`${event.at}-${index}`}
                      className="font-mono text-mono-sm text-error"
                    >
                      {formatClock(event.at)} · {event.source}: {event.message}
                    </p>
                  ))}
                </div>
              ) : null}

              <ToggleRow
                id="notifications-enabled"
                title="Show Windows notifications"
                description="Native notifications for agent activity and monitoring health. Prompt and response text is never included."
                checked={notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsEnabled,
                    next,
                    setNotificationsEnabled,
                  )
                }
              />

              <ToggleRow
                id="notify-agent-detected"
                title="Notify when an AI agent is detected"
                description="Shows an agent name when a supported agent starts running."
                checked={notifyAgentDetected}
                disabled={!notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsAgentDetected,
                    next,
                    setNotifyAgentDetected,
                  )
                }
              />

              <ToggleRow
                id="notify-new-session"
                title="Notify when a new session is captured"
                description="Shows the agent name, never the prompt or transcript content."
                checked={notifyNewSession}
                disabled={!notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsNewSession,
                    next,
                    setNotifyNewSession,
                  )
                }
              />

              <ToggleRow
                id="notify-session-completed"
                title="Notify when a session completes"
                description="Shows a generic completion notice without conversation content."
                checked={notifySessionCompleted}
                disabled={!notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsSessionCompleted,
                    next,
                    setNotifySessionCompleted,
                  )
                }
              />

              <ToggleRow
                id="notify-monitoring-health"
                title="Notify about monitoring health"
                description="Shows when monitoring stops unexpectedly, recovers, or the local database is unavailable."
                checked={notifyMonitoringHealth}
                disabled={!notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsMonitoringHealth,
                    next,
                    setNotifyMonitoringHealth,
                  )
                }
              />

              <ToggleRow
                id="notify-update-ready"
                title="Notify when an update is ready"
                description="Shows a notice after a new version downloads; it installs when you restart."
                checked={notifyUpdateReady}
                disabled={!notificationsEnabled}
                onChange={(next) =>
                  void persistBackgroundToggle(
                    settingsKeys.notificationsUpdateReady,
                    next,
                    setNotifyUpdateReady,
                  )
                }
              />
            </Panel>
          </section>

          <section aria-label="AI conversation capture">
            <Panel className="divide-y divide-outline-variant">
              <div className="flex items-center justify-between gap-4 bg-surface-container-low px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-title text-title-md text-on-surface">
                    AI Conversation Capture
                  </h2>
                  <Badge tone={captureTone} dot={Boolean(capture?.enabled)}>
                    {capture
                      ? capture.enabled
                        ? 'Active'
                        : 'Paused'
                      : 'Loading'}
                  </Badge>
                </div>
                {capture ? (
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {formatNumber(capture.capturedSessions)} sessions ·{' '}
                    {formatNumber(capture.capturedPrompts)} prompts ·{' '}
                    {formatNumber(capture.capturedResponses)} responses
                  </span>
                ) : null}
              </div>

              <ToggleRow
                id="conversation-capture"
                title="Capture AI conversations"
                description="Reads documented session logs and the local OpenCode plugin spool. Nothing is sent to the cloud."
                checked={capture?.enabled ?? false}
                disabled={!capture || conversationBusy}
                onChange={(next) => void persistConversationToggle(next)}
              />

              <ToggleRow
                id="conversation-history"
                title="Import recent session history"
                description="On first read, imports the last 7 days of transcripts from supported agents. Disable to capture only new events."
                checked={capture?.includeHistory ?? true}
                disabled={!capture || conversationBusy}
                onChange={(next) => void persistHistoryToggle(next)}
              />

              <div className="flex flex-col gap-3 px-5 py-4">
                <span className="font-label text-label-lg text-on-surface">
                  Monitored conversation sources
                </span>
                <div className="flex flex-col gap-1.5">
                  {(capture?.agents ?? []).map((agent) => (
                    <div
                      key={agent.agentKey}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-body text-body-md text-on-surface">{agent.name}</span>
                          <Badge tone={conversationCaptureStatusTone(agent.captureStatus)}>
                            {conversationCaptureStatusLabel[agent.captureStatus]}
                          </Badge>
                          <Badge tone="plain">{agent.mechanism}</Badge>
                        </div>
                        <span className="truncate font-mono text-mono-sm text-on-surface-variant">
                          {agent.sourceLabel}
                        </span>
                      </div>
                      <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {formatNumber(agent.capturedPromptCount)} prompts ·{' '}
                        {formatNumber(agent.capturedResponseCount)} responses
                      </span>
                    </div>
                  ))}
                </div>

                {openCodeCapture?.setupAction === 'install_opencode_plugin' ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-warning/30 bg-warning-container/40 p-3">
                    <p className="font-body text-body-sm text-on-warning-container">
                      {openCodeCapture.detail}
                    </p>
                    <Button
                      size="sm"
                      onClick={() => void installOpenCodePlugin()}
                      disabled={conversationBusy}
                    >
                      Install OpenCode plugin
                    </Button>
                  </div>
                ) : null}

                {capture?.errors.length ? (
                  <p className="font-mono text-mono-sm text-error">
                    {capture.errors[capture.errors.length - 1]}
                  </p>
                ) : (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    Conversation text, prompts and responses are stored only in the local SQLite
                    vault. Pausing capture stops all transcript reads. Agents without a documented
                    mechanism are listed as not supported and their private storage is never read.
                  </p>
                )}
              </div>
            </Panel>
          </section>

          <section aria-label="Monitored folders">
            <Panel className="divide-y divide-outline-variant">
              <div className="flex items-center justify-between gap-4 bg-surface-container-low px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-title text-title-md text-on-surface">Monitored Folders</h2>
                  <Badge tone={monitoringTone} dot>
                    {monitoringLabel}
                  </Badge>
                </div>
                <Button
                  icon={<FolderPlus className="h-3.5 w-3.5" />}
                  onClick={() => void addDirectory()}
                >
                  Add Folder
                </Button>
              </div>

              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  <span>{formatNumber(monitoring?.watchedDirectories ?? 0)} active watchers</span>
                  <span>{formatNumber(monitoring?.processedEvents ?? 0)} events processed</span>
                  <span>
                    {monitoring?.lastEventAt
                      ? `Last event ${formatClock(monitoring.lastEventAt)}`
                      : 'No events yet'}
                  </span>
                </div>

                {monitoring && monitoring.roots.length > 0 ? (
                  <ul className="divide-y divide-outline-variant rounded-sm border border-outline-variant">
                    {monitoring.roots.map((directory) => (
                      <li
                        key={directory.id}
                        className="flex items-center justify-between gap-3 bg-surface-container-lowest px-3 py-2.5"
                      >
                        <span className="break-all font-mono text-mono-sm text-on-surface">
                          {directory.path}
                        </span>
                        <Button
                          variant="destructive"
                          size="sm"
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => void removeDirectory(directory.id)}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-3 font-body text-body-sm text-on-surface-variant">
                    No folders are monitored yet. Add a project or development folder to begin
                    collecting local file activity.
                  </p>
                )}

                {monitoring?.errors.length ? (
                  <p className="font-mono text-mono-sm text-error">
                    {monitoring.errors[monitoring.errors.length - 1]}
                  </p>
                ) : (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    Changes are stored locally in SQLite. File contents are never uploaded or
                    modified.
                  </p>
                )}
              </div>
            </Panel>
          </section>

          <section aria-label="Monitoring and privacy exclusions">
            <Panel className="divide-y divide-outline-variant">
              <div className="bg-surface-container-low px-5 py-3.5">
                <h2 className="font-title text-title-md text-on-surface">
                  Monitoring &amp; Privacy Exclusions
                </h2>
              </div>

              <ToggleRow
                id="redact-secrets"
                title="Skip content hashing for secrets"
                description="Credential-like files are still logged by path, but their contents are never hashed."
                checked={redactSecrets}
                onChange={(next) =>
                  void persistToggle(settingsKeys.redact, next, setRedactSecrets)
                }
              />

              <div className="flex flex-col gap-2 px-5 py-4">
                <label htmlFor="exclusions-input" className="font-label text-label-lg text-on-surface">
                  Excluded glob patterns
                </label>
                <textarea
                  id="exclusions-input"
                  rows={3}
                  value={exclusions}
                  placeholder={defaultExclusionPlaceholder}
                  onChange={(event) => {
                    setExclusions(event.target.value);
                    setExclusionsDirty(true);
                  }}
                  onBlur={() => {
                    if (exclusionsDirty) void persistExclusions(exclusions);
                  }}
                  className="w-full rounded-sm border border-outline-variant bg-surface-container-lowest p-2.5 font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-0"
                />
                <span className="font-body text-body-sm text-on-surface-variant">
                  One glob pattern per line. Changes save to the local database automatically.
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4 px-5 py-4">
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="excluded-directories"
                    className="font-label text-label-lg text-on-surface"
                  >
                    Excluded directories
                  </label>
                  <textarea
                    id="excluded-directories"
                    rows={3}
                    value={excludedDirectories}
                    placeholder={defaultDirectoryExclusionPlaceholder}
                    onChange={(event) => setExcludedDirectories(event.target.value)}
                    onBlur={() =>
                      void persistTextSetting(
                        settingsKeys.excludedDirectories,
                        excludedDirectories,
                      )
                    }
                    className="w-full rounded-sm border border-outline-variant bg-surface-container-lowest p-2.5 font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-0"
                  />
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Absolute paths or folder names. Built-in system, cache, node_modules and build
                    folders always stay excluded.
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="excluded-extensions"
                    className="font-label text-label-lg text-on-surface"
                  >
                    Excluded file extensions
                  </label>
                  <textarea
                    id="excluded-extensions"
                    rows={3}
                    value={excludedExtensions}
                    placeholder={defaultExtensionPlaceholder}
                    onChange={(event) => setExcludedExtensions(event.target.value)}
                    onBlur={() =>
                      void persistTextSetting(
                        settingsKeys.excludedExtensions,
                        excludedExtensions,
                      )
                    }
                    className="w-full rounded-sm border border-outline-variant bg-surface-container-lowest p-2.5 font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-0"
                  />
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Comma or newline separated (for example .log, .tmp, .cache). Matched files are
                    ignored completely.
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <label htmlFor="max-hash-size" className="font-label text-label-lg text-on-surface">
                    Maximum file size for hashing
                  </label>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Larger and binary files are still recorded, but content is not hashed.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="max-hash-size"
                    type="number"
                    min={1}
                    max={500}
                    value={maxHashMb}
                    onChange={(event) => setMaxHashMb(event.target.value)}
                    onBlur={() => void persistMaxHashSize()}
                    className="w-24 rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-on-surface focus:border-primary focus:ring-0"
                  />
                  <span className="font-mono text-mono-sm text-on-surface-variant">MB</span>
                </div>
              </div>
            </Panel>
          </section>

          <section aria-label="Code intelligence analysis limits">
            <Panel className="divide-y divide-outline-variant">
              <div className="bg-surface-container-low px-5 py-3.5">
                <h2 className="font-title text-title-md text-on-surface">
                  Code Intelligence Limits
                </h2>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="analysis-max-file-size"
                    className="font-label text-label-lg text-on-surface"
                  >
                    Maximum file size to analyze
                  </label>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Files above this size are recorded as skipped and never parsed.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="analysis-max-file-size"
                    type="number"
                    min={1}
                    max={8}
                    value={analysisMaxMb}
                    onChange={(event) => setAnalysisMaxMb(event.target.value)}
                    onBlur={() => void persistAnalysisMaxFileSize()}
                    className="w-24 rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-on-surface focus:border-primary focus:ring-0"
                  />
                  <span className="font-mono text-mono-sm text-on-surface-variant">MB</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="analysis-max-symbols"
                    className="font-label text-label-lg text-on-surface"
                  >
                    Maximum symbols per file
                  </label>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Extraction stops at this count; partial analyses are marked in file details.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="analysis-max-symbols"
                    type="number"
                    min={100}
                    max={50000}
                    step={100}
                    value={analysisMaxSymbols}
                    onChange={(event) => setAnalysisMaxSymbols(event.target.value)}
                    onBlur={() => void persistAnalysisMaxSymbols()}
                    className="w-28 rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-on-surface focus:border-primary focus:ring-0"
                  />
                  <span className="font-mono text-mono-sm text-on-surface-variant">symbols</span>
                </div>
              </div>
            </Panel>
          </section>

          <section aria-label="Storage location and database management">
            <Panel className="divide-y divide-outline-variant">
              <div className="bg-surface-container-low px-5 py-3.5">
                <h2 className="font-title text-title-md text-on-surface">
                  Storage Location &amp; Database Management
                </h2>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-label text-label-lg text-on-surface">Local SQLite Vault</span>
                  <span className="truncate font-mono text-mono-sm text-on-surface-variant">
                    {infoResult.data
                      ? `${infoResult.data.path} (${formatBytes(infoResult.data.sizeBytes)}) · schema v${infoResult.data.schemaVersion}`
                      : infoResult.error
                        ? 'Database information unavailable.'
                        : 'Resolving local vault…'}
                  </span>
                </div>
                <Button disabled title="Relocating the vault is not available yet.">
                  Change Folder
                </Button>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="font-label text-label-lg text-on-surface">Local Backups</span>
                    {integrity ? (
                      <Badge tone={integrity.ok ? 'success' : 'error'}>
                        {integrity.ok ? 'Integrity OK' : 'Integrity failed'}
                      </Badge>
                    ) : null}
                  </div>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    {backupsResult.data && backupsResult.data.length > 0
                      ? `${formatNumber(backupsResult.data.length)} backup${
                          backupsResult.data.length === 1 ? '' : 's'
                        } · newest ${formatClock(backupsResult.data[0].createdAt)}`
                      : 'No backups yet. Backups are stored locally next to the vault.'}
                  </span>
                  {dataSafetyMessage ? (
                    <span className="font-body text-body-sm text-success">{dataSafetyMessage}</span>
                  ) : null}
                  {dataSafetyError ? (
                    <span className="font-body text-body-sm text-error">{dataSafetyError}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2.5">
                  <Button onClick={() => void createDatabaseBackup()} disabled={dataSafetyBusy}>
                    Back Up Now
                  </Button>
                  <Button onClick={() => void runIntegrityCheck()} disabled={dataSafetyBusy}>
                    Check Integrity
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-label text-label-lg text-on-surface">
                    Restore From Backup
                  </span>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Staged locally. The current database is backed up first and the restore is
                    applied on the next launch.
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <select
                    value={selectedBackup}
                    onChange={(event) => setSelectedBackup(event.target.value)}
                    className="max-w-64 rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 font-mono text-mono-sm text-on-surface focus:border-primary focus:ring-0"
                  >
                    <option value="">Select backup…</option>
                    {(backupsResult.data ?? []).map((backup) => (
                      <option key={backup.name} value={backup.name}>
                        {backup.name} · {formatBytes(backup.sizeBytes)}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="destructive"
                    disabled={!selectedBackup || dataSafetyBusy}
                    onClick={() => void restoreSelectedBackup()}
                  >
                    Restore Selected
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-lg text-on-surface">
                    Compact &amp; Vacuum Database
                  </span>
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Reclaim unused WAL pages and rebuild the prompt search index.
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Button disabled title="Not available in this phase.">
                    Vacuum Now
                  </Button>
                  <Button variant="destructive" disabled title="Not available in this phase.">
                    Purge Old Sessions
                  </Button>
                </div>
              </div>
            </Panel>
          </section>
        </div>
      </main>
    </>
  );
}
