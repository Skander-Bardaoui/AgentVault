import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { ToggleRow } from '@/components/ui/ToggleRow';
import { EmptyState, ErrorState } from '@/components/ui/AsyncState';
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeadRow,
  TableHeaderCell,
  TableRow,
} from '@/components/ui/Table';
import { agents as agentsApi, conversation as conversationApi, unwrap } from '@/lib/api';
import { useAgentOverview } from '@/lib/useAgentOverview';
import { useConversationStatus } from '@/lib/useConversationStatus';
import { useAsync } from '@/lib/useAsync';
import { formatDateTime, formatNumber, formatRelativeTime } from '@/lib/format';
import {
  agentDetectionStateLabel,
  agentPresenceLabel,
  capabilityStatusLabel,
  conversationCaptureStatusLabel,
  conversationCaptureStatusTone,
  detectionStatusLabel,
  integrationStatusLabel,
} from '@/lib/labels';
import type {
  AgentCapabilityStatus,
  AgentCaptureStatusDto,
  AgentInstanceDto,
  AgentPresenceState,
  DetectedAgentDto,
  IntegrationStatus,
} from '@/types/agentvault';

const STATE_ORDER: Record<AgentPresenceState, number> = {
  running: 0,
  installed: 1,
  not_detected: 2,
};

const ADVANCED_CAPABILITY_KEYS = new Set([
  'session_detection',
  'prompt_capture',
  'response_capture',
  'file_change_attribution',
  'tool_execution_events',
]);

function isProcessDetectionOnly(agent: DetectedAgentDto): boolean {
  return !agent.capabilities.some(
    (capability) =>
      ADVANCED_CAPABILITY_KEYS.has(capability.key) &&
      (capability.status === 'supported' || capability.status === 'partial'),
  );
}

function IntegrationBadge({ status }: { status: IntegrationStatus }) {
  if (status === 'integrated') {
    return (
      <Badge tone="success" dot>
        {integrationStatusLabel[status]}
      </Badge>
    );
  }
  if (status === 'pending_setup') {
    return <Badge tone="warning">{integrationStatusLabel[status]}</Badge>;
  }
  return <Badge tone="neutral">{integrationStatusLabel[status]}</Badge>;
}

function CaptureBadge({ capture }: { capture?: AgentCaptureStatusDto }) {
  if (!capture) return <Badge tone="neutral">Unknown</Badge>;
  return (
    <Badge tone={conversationCaptureStatusTone(capture.captureStatus)} dot={capture.captureStatus === 'connected'}>
      {conversationCaptureStatusLabel[capture.captureStatus]}
    </Badge>
  );
}

function PresenceBadge({ state }: { state: AgentPresenceState }) {
  if (state === 'running') {
    return (
      <Badge tone="success" dot>
        {agentPresenceLabel[state]}
      </Badge>
    );
  }
  if (state === 'installed') {
    return <Badge tone="plain">{agentPresenceLabel[state]}</Badge>;
  }
  return <Badge tone="neutral">{agentPresenceLabel[state]}</Badge>;
}

function capabilityTone(status: AgentCapabilityStatus) {
  if (status === 'supported') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  if (status === 'not_configured') return 'plain' as const;
  return 'neutral' as const;
}

function AgentsMessage({ colSpan, children }: { colSpan: number; children: string }) {
  return (
    <tr>
      <td
        colSpan={colSpan}
        className="px-4 py-8 text-center font-body text-body-sm text-on-surface-variant"
      >
        {children}
      </td>
    </tr>
  );
}

function InstanceRow({ instance }: { instance: AgentInstanceDto }) {
  return (
    <TableRow>
      <TableCell className="py-2">
        <div className="flex flex-col">
          <span className="font-mono text-mono-sm text-on-surface">{instance.processName}</span>
          <span className="max-w-60 truncate font-mono text-mono-sm text-on-surface-variant">
            {instance.detectionMethod}
          </span>
        </div>
      </TableCell>
      <TableCell className="py-2">
        <span className="font-mono text-mono-sm tabular-nums text-on-surface">
          {instance.processId}
        </span>
      </TableCell>
      <TableCell className="max-w-64 truncate py-2 font-mono text-mono-sm text-on-surface-variant">
        {instance.executablePath ?? 'Not accessible'}
      </TableCell>
      <TableCell className="max-w-56 truncate py-2 font-mono text-mono-sm text-on-surface-variant">
        {instance.workingDirectory ?? 'Not reported'}
      </TableCell>
      <TableCell className="py-2 font-mono text-mono-sm text-on-surface-variant">
        {formatDateTime(instance.processStartedAt)}
      </TableCell>
      <TableCell className="py-2 font-mono text-mono-sm text-on-surface-variant">
        {formatRelativeTime(instance.lastDetectedAt)}
      </TableCell>
      <TableCell className="py-2">
        <Badge tone={instance.status === 'running' ? 'success' : 'neutral'}>
          {instance.status === 'running' ? 'Running' : 'Stopped'}
        </Badge>
      </TableCell>
    </TableRow>
  );
}

function AgentDetail({
  agent,
  capture,
  onInstall,
  installing,
  onClose,
}: {
  agent: DetectedAgentDto;
  capture?: AgentCaptureStatusDto;
  onInstall: () => void;
  installing: boolean;
  onClose: () => void;
}) {
  const { data, error, loading, reload } = useAsync(
    () => unwrap(agentsApi.getDetails(agent.agentKey)),
    [agent.agentKey, agent.activeInstanceCount, agent.lastDetectedAt],
  );
  const details = data?.agent ?? agent;
  const instances = data?.instances ?? [];

  return (
    <Panel className="flex flex-col gap-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-title text-title-md text-on-surface">{details.name}</h2>
            <PresenceBadge state={details.state} />
            <IntegrationBadge status={details.integrationStatus} />
            <CaptureBadge capture={capture} />
          </div>
          <p className="max-w-3xl font-body text-body-sm text-on-surface-variant">
            {details.description}
          </p>
        </div>
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      </div>

      <dl className="grid gap-4 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Executable path</dt>
          <dd className="truncate font-mono text-mono-sm text-on-surface">
            {details.executablePath ?? 'Not available'}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Working directory</dt>
          <dd className="truncate font-mono text-mono-sm text-on-surface">
            {details.workingDirectory ?? 'Not reported by the process'}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Detection methods</dt>
          <dd className="truncate font-mono text-mono-sm text-on-surface">
            {details.detectionMethods.length > 0
              ? details.detectionMethods.join(', ')
              : 'No running process identified yet'}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Vendor</dt>
          <dd className="font-body text-body-sm text-on-surface">{details.vendor}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">First detected</dt>
          <dd className="font-mono text-mono-sm text-on-surface">
            {details.firstDetectedAt ? formatDateTime(details.firstDetectedAt) : 'Never'}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Last detected</dt>
          <dd className="font-mono text-mono-sm text-on-surface">
            {details.lastDetectedAt
              ? `${formatDateTime(details.lastDetectedAt)} (${formatRelativeTime(details.lastDetectedAt)})`
              : 'Never'}
          </dd>
        </div>
      </dl>

      <section className="flex flex-col gap-2" aria-label={`${details.name} capabilities`}>
        <h3 className="font-title text-body-md text-on-surface">Integration capabilities</h3>
        <div className="grid gap-2 md:grid-cols-2">
          {details.capabilities.map((capability) => (
            <div
              key={capability.key}
              className="flex flex-col gap-1 rounded-sm border border-outline-variant bg-surface-container-low p-3"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-label text-label-md text-on-surface">{capability.label}</span>
                <Badge tone={capabilityTone(capability.status)}>
                  {capabilityStatusLabel[capability.status]}
                </Badge>
              </div>
              <p className="font-body text-body-sm text-on-surface-variant">{capability.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2" aria-label={`${details.name} conversation capture`}>
        <h3 className="font-title text-body-md text-on-surface">Conversation capture</h3>
        {capture ? (
          <div className="flex flex-col gap-3 rounded-sm border border-outline-variant bg-surface-container-low p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CaptureBadge capture={capture} />
                <Badge tone="plain">{capture.mechanism}</Badge>
              </div>
              {capture.setupAction === 'install_opencode_plugin' ? (
                <Button size="sm" onClick={onInstall} disabled={installing}>
                  {installing ? 'Installing…' : 'Install capture plugin'}
                </Button>
              ) : null}
            </div>
            <p className="font-body text-body-sm text-on-surface-variant">{capture.detail}</p>
            <dl className="grid gap-2 font-mono text-mono-sm text-on-surface-variant sm:grid-cols-4">
              <div>
                <dt className="font-label text-label-sm">Sessions</dt>
                <dd className="tabular-nums text-on-surface">
                  {formatNumber(capture.capturedSessionCount)}
                </dd>
              </div>
              <div>
                <dt className="font-label text-label-sm">Prompts</dt>
                <dd className="tabular-nums text-on-surface">
                  {formatNumber(capture.capturedPromptCount)}
                </dd>
              </div>
              <div>
                <dt className="font-label text-label-sm">Responses</dt>
                <dd className="tabular-nums text-on-surface">
                  {formatNumber(capture.capturedResponseCount)}
                </dd>
              </div>
              <div>
                <dt className="font-label text-label-sm">Last event</dt>
                <dd className="text-on-surface">{formatRelativeTime(capture.lastEventAt)}</dd>
              </div>
            </dl>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              {capture.sourceLabel}
            </span>
          </div>
        ) : (
          <EmptyState message="Conversation capture is not reporting a status for this agent." />
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label={`${details.name} process instances`}>
        <h3 className="font-title text-body-md text-on-surface">Detected process instances</h3>
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : loading && !data ? (
          <EmptyState message="Loading process instances…" />
        ) : instances.length === 0 ? (
          <EmptyState message="No process instance has been recorded for this agent." />
        ) : (
          <TableCard>
            <TableHead>
              <TableHeadRow>
                <TableHeaderCell>Instance</TableHeaderCell>
                <TableHeaderCell>PID</TableHeaderCell>
                <TableHeaderCell>Executable</TableHeaderCell>
                <TableHeaderCell>Working directory</TableHeaderCell>
                <TableHeaderCell>Started</TableHeaderCell>
                <TableHeaderCell>Last detected</TableHeaderCell>
                <TableHeaderCell>State</TableHeaderCell>
              </TableHeadRow>
            </TableHead>
            <TableBody>
              {instances.map((instance) => (
                <InstanceRow key={instance.id} instance={instance} />
              ))}
            </TableBody>
          </TableCard>
        )}
      </section>
    </Panel>
  );
}

export function AiAgents() {
  const { data, error, loading, reload } = useAgentOverview();
  const { data: captureStatus, reload: reloadCapture } = useConversationStatus();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    'toggle' | 'refresh' | 'conversation' | 'install' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const status = data?.status;
  const agents = data?.agents ?? [];
  const captureByAgent = new Map(
    (captureStatus?.agents ?? []).map((capture) => [capture.agentKey, capture]),
  );
  const openCodeCapture = captureByAgent.get('opencode');
  const sortedAgents = [...agents].sort((left, right) => {
    const byState = STATE_ORDER[left.state] - STATE_ORDER[right.state];
    return byState !== 0 ? byState : left.name.localeCompare(right.name);
  });
  const selectedAgent = agents.find((agent) => agent.agentKey === selectedKey) ?? null;
  const installedNotRunning = sortedAgents.filter((agent) => agent.state === 'installed');

  const handleToggle = async (enabled: boolean) => {
    setBusy('toggle');
    setActionError(null);
    try {
      await unwrap(agentsApi.setDetectionEnabled(enabled));
      reload();
    } catch (toggleError) {
      setActionError(
        toggleError instanceof Error ? toggleError.message : String(toggleError),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRefresh = async () => {
    setBusy('refresh');
    setActionError(null);
    try {
      await unwrap(agentsApi.refresh());
      reload();
      reloadCapture();
    } catch (refreshError) {
      setActionError(
        refreshError instanceof Error ? refreshError.message : String(refreshError),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleConversationToggle = async (enabled: boolean) => {
    setBusy('conversation');
    setActionError(null);
    try {
      await unwrap(conversationApi.setEnabled(enabled));
      reloadCapture();
    } catch (toggleError) {
      setActionError(
        toggleError instanceof Error ? toggleError.message : String(toggleError),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleInstallPlugin = async () => {
    setBusy('install');
    setActionError(null);
    try {
      const result = await unwrap(conversationApi.installOpenCodePlugin());
      if (!result.ok) {
        setActionError(result.detail);
      }
      reloadCapture();
    } catch (installError) {
      setActionError(
        installError instanceof Error ? installError.message : String(installError),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <TopBar title="AI Agents" />

      <main className="flex flex-1 flex-col gap-6 overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-title text-title-md text-on-surface">
              Detected &amp; Supported AI Coding Agents
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Read-only process detection. Process content, prompts and credentials are never read
              or uploaded.
            </p>
          </div>
          <Button
            icon={<RefreshCw className="h-3.5 w-3.5 text-on-surface-variant" />}
            onClick={() => void handleRefresh()}
            disabled={!status?.enabled || status.scanning || busy !== null}
            title={
              status?.enabled
                ? 'Run a process detection scan now'
                : 'Enable agent detection to scan this workstation'
            }
          >
            {busy === 'refresh' ? 'Scanning…' : 'Rescan Workstation'}
          </Button>
        </div>

        {error ? <ErrorState message={error.message} onRetry={reload} /> : null}
        {actionError ? <ErrorState message={actionError} /> : null}

        {status ? (
          <Panel className="overflow-hidden">
            <div className="flex flex-col gap-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      status.state === 'active'
                        ? 'success'
                        : status.state === 'error'
                          ? 'error'
                          : 'neutral'
                    }
                    dot={status.state !== 'disabled'}
                  >
                    {agentDetectionStateLabel[status.state]}
                  </Badge>
                  {status.scanning ? <Badge tone="warning">Scanning</Badge> : null}
                  {status.errors.length > 0 ? (
                    <Badge tone="warning">
                      {status.errors.length} scan issue{status.errors.length === 1 ? '' : 's'}
                    </Badge>
                  ) : null}
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  Last scan {formatRelativeTime(status.lastScanAt)} · every{' '}
                  {Math.round(status.pollIntervalMs / 1000)}s
                </span>
              </div>

              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                  <dt className="font-label text-label-sm text-on-surface-variant">
                    Supported adapters
                  </dt>
                  <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                    {status.supportedAgents}
                  </dd>
                </div>
                <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                  <dt className="font-label text-label-sm text-on-surface-variant">
                    Agents running
                  </dt>
                  <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                    {status.detectedAgents}
                  </dd>
                </div>
                <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                  <dt className="font-label text-label-sm text-on-surface-variant">
                    Running instances
                  </dt>
                  <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                    {status.runningInstances}
                  </dd>
                </div>
                <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                  <dt className="font-label text-label-sm text-on-surface-variant">Scans run</dt>
                  <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                    {status.scanCount}
                  </dd>
                </div>
              </dl>

              {status.errors.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-sm border border-warning/30 bg-warning-container/40 p-3"
                >
                  <p className="font-label text-label-sm text-on-warning-container">
                    Detection issues
                  </p>
                  <ul className="mt-1 list-inside list-disc font-body text-body-sm text-on-warning-container">
                    {status.errors.slice(0, 3).map((scanError) => (
                      <li key={scanError}>{scanError}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
            <div className="border-t border-outline-variant">
              <ToggleRow
                id="agent-detection-enabled"
                title="Global agent detection"
                description="Polls running processes with read-only Windows process inspection. Detection does not imply an active AI session."
                checked={status.enabled}
                disabled={busy !== null}
                onChange={(enabled) => void handleToggle(enabled)}
              />
            </div>
          </Panel>
        ) : null}

        {captureStatus ? (
          <section aria-label="Conversation capture">
            <Panel className="flex flex-col divide-y divide-outline-variant">
              <div className="flex flex-col gap-3 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={captureStatus.enabled ? 'success' : 'neutral'} dot={captureStatus.enabled}>
                      {captureStatus.enabled ? 'Conversation capture active' : 'Conversation capture paused'}
                    </Badge>
                    {captureStatus.polling ? <Badge tone="plain">Polling</Badge> : null}
                    <Badge tone="plain">{captureStatus.includeHistory ? '7-day history' : 'New events only'}</Badge>
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    Every {Math.round(captureStatus.intervalMs / 1000)}s · last poll{' '}
                    {formatRelativeTime(captureStatus.lastPollAt)}
                  </span>
                </div>

                <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                    <dt className="font-label text-label-sm text-on-surface-variant">Captured sessions</dt>
                    <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatNumber(captureStatus.capturedSessions)}
                    </dd>
                  </div>
                  <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                    <dt className="font-label text-label-sm text-on-surface-variant">Prompts</dt>
                    <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatNumber(captureStatus.capturedPrompts)}
                    </dd>
                  </div>
                  <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                    <dt className="font-label text-label-sm text-on-surface-variant">Responses</dt>
                    <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatNumber(captureStatus.capturedResponses)}
                    </dd>
                  </div>
                  <div className="rounded-sm border border-outline-variant bg-surface-container-low px-3 py-2">
                    <dt className="font-label text-label-sm text-on-surface-variant">Tool events</dt>
                    <dd className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatNumber(captureStatus.toolEvents)}
                    </dd>
                  </div>
                </dl>

                {openCodeCapture?.setupAction === 'install_opencode_plugin' ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-warning/30 bg-warning-container/40 p-3">
                    <p className="font-body text-body-sm text-on-warning-container">
                      {openCodeCapture.detail}
                    </p>
                    <Button
                      size="sm"
                      onClick={() => void handleInstallPlugin()}
                      disabled={busy !== null}
                    >
                      {busy === 'install' ? 'Installing…' : 'Install OpenCode plugin'}
                    </Button>
                  </div>
                ) : null}

                {captureStatus.errors.length > 0 ? (
                  <div role="alert" className="rounded-sm border border-warning/30 bg-warning-container/40 p-3">
                    <p className="font-label text-label-sm text-on-warning-container">Capture issues</p>
                    <ul className="mt-1 list-inside list-disc font-body text-body-sm text-on-warning-container">
                      {captureStatus.errors.slice(0, 3).map((captureError) => (
                        <li key={captureError}>{captureError}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              <ToggleRow
                id="conversation-capture-enabled"
                title="Conversation capture"
                description="Reads only documented session logs and the AgentVault OpenCode plugin spool. Prompt and response text stays in the local SQLite vault."
                checked={captureStatus.enabled}
                disabled={busy !== null}
                onChange={(enabled) => void handleConversationToggle(enabled)}
              />
            </Panel>
          </section>
        ) : null}

        {selectedAgent ? (
          <AgentDetail
            agent={selectedAgent}
            capture={captureByAgent.get(selectedAgent.agentKey)}
            onInstall={() => void handleInstallPlugin()}
            installing={busy === 'install'}
            onClose={() => setSelectedKey(null)}
          />
        ) : null}

        <section aria-label="Supported AI agents">
          <TableCard>
            <TableHead>
              <TableHeadRow>
                <TableHeaderCell>Agent</TableHeaderCell>
                <TableHeaderCell>Presence</TableHeaderCell>
                <TableHeaderCell>Detection</TableHeaderCell>
                <TableHeaderCell>Integration</TableHeaderCell>
                <TableHeaderCell>Capture</TableHeaderCell>
                <TableHeaderCell>Instances</TableHeaderCell>
                <TableHeaderCell>Last Detected</TableHeaderCell>
                <TableHeaderCell align="right">Action</TableHeaderCell>
              </TableHeadRow>
            </TableHead>
            <TableBody>
              {sortedAgents.map((agent) => (
                <TableRow
                  key={agent.agentKey}
                  className={selectedKey === agent.agentKey ? 'bg-surface-container-high' : ''}
                >
                  <TableCell className="py-3">
                    <div className="flex max-w-80 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-title text-title-md text-on-surface">
                          {agent.name}
                        </span>
                        {isProcessDetectionOnly(agent) ? (
                          <Badge tone="neutral">Process detection only</Badge>
                        ) : null}
                      </div>
                      <span className="truncate font-mono text-mono-sm text-on-surface-variant">
                        {agent.executablePath ?? 'No executable path available'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="py-3">
                    <PresenceBadge state={agent.state} />
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex flex-col gap-0.5">
                      <Badge
                        tone={agent.detectionStatus === 'detected' ? 'plain' : 'neutral'}
                      >
                        {detectionStatusLabel[agent.detectionStatus]}
                      </Badge>
                      <span className="max-w-56 truncate font-mono text-mono-sm text-on-surface-variant">
                        {agent.detectionMethods.length > 0
                          ? agent.detectionMethods.join(', ')
                          : 'No process identified'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="py-3">
                    <IntegrationBadge status={agent.integrationStatus} />
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex flex-col gap-0.5">
                      <CaptureBadge capture={captureByAgent.get(agent.agentKey)} />
                      {captureByAgent.get(agent.agentKey) ? (
                        <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                          {formatNumber(captureByAgent.get(agent.agentKey)!.capturedPromptCount)} prompts ·{' '}
                          {formatNumber(captureByAgent.get(agent.agentKey)!.capturedResponseCount)} responses
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="py-3">
                    <span className="font-mono text-mono-md tabular-nums text-on-surface">
                      {agent.activeInstanceCount}
                    </span>
                  </TableCell>
                  <TableCell className="py-3">
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      {formatRelativeTime(agent.lastDetectedAt)}
                    </span>
                  </TableCell>
                  <TableCell className="py-3 text-right">
                    <Button
                      size="sm"
                      onClick={() =>
                        setSelectedKey((current) =>
                          current === agent.agentKey ? null : agent.agentKey,
                        )
                      }
                    >
                      {selectedKey === agent.agentKey ? 'Hide Details' : 'Details'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {loading && !data ? (
                <AgentsMessage colSpan={8}>Scanning supported agents…</AgentsMessage>
              ) : sortedAgents.length === 0 ? (
                <AgentsMessage colSpan={8}>
                  No supported agents available. Detection is populated from local adapters.
                </AgentsMessage>
              ) : null}
            </TableBody>
          </TableCard>
        </section>

        <section aria-label="Installed agents that are not running" className="flex flex-col gap-3">
          <h2 className="font-title text-title-md text-on-surface">Installed, Not Running</h2>
          {installedNotRunning.length > 0 ? (
            <div className="grid grid-cols-2 gap-4">
              {installedNotRunning.map((agent) => (
                <Panel key={agent.agentKey} className="flex items-center justify-between gap-3 p-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-title text-title-md text-on-surface">{agent.name}</span>
                      <PresenceBadge state={agent.state} />
                    </div>
                    <span className="truncate font-mono text-mono-sm text-on-surface-variant">
                      {agent.executablePath ?? 'Installation detected; executable path unavailable'}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      Last detected {formatRelativeTime(agent.lastDetectedAt)}
                    </span>
                  </div>
                  <Button size="sm" onClick={() => setSelectedKey(agent.agentKey)}>
                    Details
                  </Button>
                </Panel>
              ))}
            </div>
          ) : (
            <EmptyState message="No installed agents are currently waiting to run." />
          )}
        </section>
      </main>
    </>
  );
}
