import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  FileCode2,
  FileSearch,
  FolderGit2,
  Layers,
  MessageSquare,
  PencilLine,
  Plus,
  Terminal,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { MetricCard } from '@/components/ui/MetricCard';
import { Panel } from '@/components/ui/Panel';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { ProgressRow } from '@/components/ui/ProgressRow';
import { OperationBadge } from '@/components/ui/OperationBadge';
import { SessionStatusBadge } from '@/components/ui/SessionStatusBadge';
import { ErrorState } from '@/components/ui/AsyncState';
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeadRow,
  TableHeaderCell,
  TableRow,
} from '@/components/ui/Table';
import { db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { useAgentOverview } from '@/lib/useAgentOverview';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';
import { basename, formatClock, formatNumber, formatRelativeTime } from '@/lib/format';
import { operationLabel } from '@/lib/labels';
import type { DashboardStatsDto } from '@/types/agentvault';

interface Metric {
  label: string;
  value: string;
  hint: string;
  hintTone: 'success' | 'warning' | 'muted';
  icon:
    | 'layers'
    | 'activity'
    | 'terminal'
    | 'response'
    | 'projects'
    | 'files'
    | 'analyzed'
    | 'added'
    | 'modified'
    | 'deleted';
}

const metricIcons: Record<Metric['icon'], LucideIcon> = {
  layers: Layers,
  activity: Activity,
  terminal: Terminal,
  response: MessageSquare,
  projects: FolderGit2,
  files: FileCode2,
  analyzed: FileSearch,
  added: Plus,
  modified: PencilLine,
  deleted: Trash2,
};

const barTones = ['bg-primary-container', 'bg-primary', 'bg-secondary', 'bg-tertiary'];

function buildMetrics(stats: DashboardStatsDto | null): Metric[] {
  return [
    {
      label: 'Total Sessions',
      value: stats ? formatNumber(stats.totalSessions) : '—',
      hint: stats
        ? stats.sessionsToday > 0
          ? `+${formatNumber(stats.sessionsToday)} today`
          : 'None today'
        : 'Loading',
      hintTone: stats ? (stats.sessionsToday > 0 ? 'success' : 'muted') : 'muted',
      icon: 'layers',
    },
    {
      label: 'Active Sessions',
      value: stats ? formatNumber(stats.activeSessions) : '—',
      hint: stats ? `${formatNumber(stats.capturedSessions)} captured` : 'Loading',
      hintTone: stats && stats.activeSessions > 0 ? 'success' : 'muted',
      icon: 'activity',
    },
    {
      label: 'Total Prompts',
      value: stats ? formatNumber(stats.totalPrompts) : '—',
      hint: stats ? `avg ${stats.averagePromptsPerSession.toFixed(1)} / sess` : 'Loading',
      hintTone: 'muted',
      icon: 'terminal',
    },
    {
      label: 'Total Responses',
      value: stats ? formatNumber(stats.totalResponses) : '—',
      hint:
        stats && stats.totalPrompts > 0
          ? `${Math.round((stats.totalResponses / stats.totalPrompts) * 100)}% coverage`
          : stats
            ? 'No prompts yet'
            : 'Loading',
      hintTone:
        stats && stats.totalPrompts > 0 && stats.totalResponses >= stats.totalPrompts
          ? 'success'
          : 'muted',
      icon: 'response',
    },
    {
      label: 'Tracked Projects',
      value: stats ? formatNumber(stats.trackedProjects) : '—',
      hint: stats
        ? stats.driveHints.length > 0
          ? stats.driveHints.join(' & ')
          : 'None tracked'
        : 'Loading',
      hintTone: 'muted',
      icon: 'projects',
    },
    {
      label: 'Files Modified',
      value: stats ? formatNumber(stats.totalFileChanges) : '—',
      hint: stats ? `+${formatNumber(stats.filesChangedToday)} last 24h` : 'Loading',
      hintTone: stats && stats.filesChangedToday > 0 ? 'warning' : 'muted',
      icon: 'files',
    },
  ];
}

function buildCodeMetrics(stats: DashboardStatsDto | null): Metric[] {
  const total =
    stats !== null
      ? stats.functionsAdded + stats.functionsModified + stats.functionsDeleted
      : null;
  return [
    {
      label: 'Analyzed Files',
      value: stats ? formatNumber(stats.analyzedFiles) : '—',
      hint: stats
        ? `${formatNumber(stats.totalFileChanges)} tracked changes`
        : 'Loading',
      hintTone: 'muted',
      icon: 'analyzed',
    },
    {
      label: 'Functions Added',
      value: stats ? formatNumber(stats.functionsAdded) : '—',
      hint: total !== null ? `${formatNumber(total)} symbol changes total` : 'Loading',
      hintTone: 'success',
      icon: 'added',
    },
    {
      label: 'Functions Modified',
      value: stats ? formatNumber(stats.functionsModified) : '—',
      hint: 'Signature or body changes',
      hintTone: 'warning',
      icon: 'modified',
    },
    {
      label: 'Functions Deleted',
      value: stats ? formatNumber(stats.functionsDeleted) : '—',
      hint: 'Removed with the file change',
      hintTone: 'muted',
      icon: 'deleted',
    },
  ];
}

function TableMessage({ colSpan, children }: { colSpan: number; children: string }) {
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

export function Dashboard() {
  const { data: stats, error, reload } = useAsync(() => unwrap(db.getDashboardStats()), []);
  const { data: monitoring } = useMonitoringStatus(5000);
  const { data: agentOverview } = useAgentOverview(10000);
  const metrics = buildMetrics(stats);
  const codeMetrics = buildCodeMetrics(stats);

  useEffect(() => {
    const timer = window.setInterval(reload, 5000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const recentSessions = stats?.recentSessions ?? [];
  const recentFileChanges = stats?.recentFileChanges ?? [];
  const agentActivity = stats?.agentActivity ?? [];
  const monitoringActive = monitoring?.status === 'active';

  return (
    <>
      <TopBar title="Dashboard" />

      <main className="flex flex-1 flex-col gap-6 overflow-y-auto p-6">
        {error ? <ErrorState message={error.message} onRetry={reload} /> : null}

        <section aria-label="Key metrics" className="grid grid-cols-3 items-stretch gap-4">
          {metrics.map((metric) => {
            const Icon = metricIcons[metric.icon];
            return (
              <MetricCard
                key={metric.label}
                label={metric.label}
                value={metric.value}
                hint={metric.hint}
                hintTone={metric.hintTone}
                icon={<Icon className="h-4 w-4" aria-hidden="true" />}
              />
            );
          })}
        </section>

        <section aria-label="Global monitoring status">
          <Panel className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Badge
                tone={
                  monitoring?.status === 'active'
                    ? 'success'
                    : monitoring?.status === 'error'
                      ? 'error'
                      : monitoring?.status === 'paused'
                        ? 'warning'
                        : 'neutral'
                }
                dot
              >
                {monitoring
                  ? monitoring.status === 'active'
                    ? 'Global watcher active'
                    : monitoring.status === 'error'
                      ? 'Watcher needs attention'
                      : monitoring.status === 'paused'
                        ? 'Watcher paused'
                        : 'Watcher disabled'
                  : 'Starting watcher…'}
              </Badge>
              <span className="truncate font-body text-body-sm text-on-surface-variant">
                {monitoring
                  ? `${formatNumber(monitoring.roots.length)} monitored folder${
                      monitoring.roots.length === 1 ? '' : 's'
                    } · ${formatNumber(monitoring.watchedDirectories)} active · ${
                      monitoring.lastEventAt
                        ? `last event ${formatRelativeTime(monitoring.lastEventAt)}`
                        : 'no events yet'
                    }`
                  : 'Reading watcher status from the local vault…'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {monitoring?.errors.length ? (
                <span className="max-w-md truncate font-mono text-mono-sm text-error">
                  {monitoring.errors[monitoring.errors.length - 1]}
                </span>
              ) : null}
              <Link
                to="/settings"
                className="font-label text-label-md text-primary hover:underline"
              >
                {monitoringActive ? 'Manage folders' : 'Enable monitoring'}
              </Link>
            </div>
          </Panel>
        </section>

        <section aria-label="Code intelligence stats" className="flex flex-col gap-3">
          <SectionTitle
            title="Code Intelligence"
            meta={
              <span className="font-body text-body-sm text-on-surface-variant">
                Function-level analysis of tracked file changes
              </span>
            }
          />
          <div className="grid grid-cols-4 items-stretch gap-4">
            {codeMetrics.map((metric) => {
              const Icon = metricIcons[metric.icon];
              return (
                <MetricCard
                  key={metric.label}
                  label={metric.label}
                  value={metric.value}
                  hint={metric.hint}
                  hintTone={metric.hintTone}
                  icon={<Icon className="h-4 w-4" aria-hidden="true" />}
                />
              );
            })}
          </div>
        </section>

        <section aria-label="Recent Sessions" className="flex flex-col gap-3">
          <SectionTitle
            title="Recent Sessions"
            meta={
              <span className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {stats ? `${formatNumber(stats.activeSessions)} active` : '—'}
              </span>
            }
            action={
              <Link
                to="/sessions"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                <span className="font-label text-label-md">View all sessions</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            }
          />

          <TableCard>
            <TableHead>
              <TableHeadRow>
                <TableHeaderCell>Session Name</TableHeaderCell>
                <TableHeaderCell>AI Agent</TableHeaderCell>
                <TableHeaderCell>Project</TableHeaderCell>
                <TableHeaderCell>Prompts</TableHeaderCell>
                <TableHeaderCell>Last Activity</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
              </TableHeadRow>
            </TableHead>
            <TableBody>
              {recentSessions.map((session) => (
                <TableRow key={session.id}>
                  <TableCell>
                    <Link
                      to={`/sessions/${session.id}`}
                      className="font-medium text-on-surface hover:text-primary"
                    >
                      <span className="font-body text-body-md">{session.title}</span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="font-body text-body-sm text-on-surface">
                      {session.agentName ?? 'Unknown agent'}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {session.projectName ?? basename(session.workingDirectory)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                      {session.promptCount}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      {formatRelativeTime(session.lastActivityAt)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <SessionStatusBadge status={session.status} />
                  </TableCell>
                </TableRow>
              ))}
              {!stats ? (
                <TableMessage colSpan={6}>Loading sessions from the local vault…</TableMessage>
              ) : recentSessions.length === 0 ? (
                <TableMessage colSpan={6}>
                  No sessions recorded yet. Detected agent activity will appear here.
                </TableMessage>
              ) : null}
            </TableBody>
          </TableCard>
        </section>

        <section className="grid grid-cols-12 items-start gap-6">
          <div className="col-span-8 flex flex-col gap-3">
            <SectionTitle
              title="Recent File Activity"
              action={
                <Link
                  to="/file-activity"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <span className="font-label text-label-md">Global explorer</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              }
            />

            <TableCard>
              <TableHead>
                <TableHeadRow>
                  <TableHeaderCell density="compact">File name</TableHeaderCell>
                  <TableHeaderCell density="compact">Project path</TableHeaderCell>
                  <TableHeaderCell density="compact">Change type</TableHeaderCell>
                  <TableHeaderCell density="compact">Associated Agent</TableHeaderCell>
                  <TableHeaderCell density="compact">Timestamp</TableHeaderCell>
                </TableHeadRow>
              </TableHead>
              <TableBody>
                {recentFileChanges.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell density="compact">
                      <span className="font-mono text-mono-sm text-on-surface">{row.fileName}</span>
                    </TableCell>
                    <TableCell density="compact">
                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        {row.projectPath ?? row.directory}
                      </span>
                    </TableCell>
                    <TableCell density="compact">
                      <OperationBadge operation={operationLabel[row.operation]} />
                    </TableCell>
                    <TableCell density="compact">
                      <span className="font-body text-body-sm text-on-surface">
                        {row.changeSource === 'manual'
                          ? 'Manual edit'
                          : (row.originName ??
                            (row.changeSource === 'unknown' ? 'Global watcher' : 'Unknown'))}
                      </span>
                    </TableCell>
                    <TableCell density="compact">
                      <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {formatClock(row.timestamp)}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
                {!stats ? (
                  <TableMessage colSpan={5}>Loading file activity…</TableMessage>
                ) : recentFileChanges.length === 0 ? (
                  <TableMessage colSpan={5}>
                    No file changes recorded yet. Changes inside monitored folders will appear here.
                  </TableMessage>
                ) : null}
              </TableBody>
            </TableCard>
          </div>

          <div className="col-span-4 flex flex-col gap-3">
            <SectionTitle
              title="Agent Activity Overview"
              action={
                <Link
                  to="/agents"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <span className="font-label text-label-md">Manage</span>
                </Link>
              }
            />

            <Panel className="flex flex-col gap-3.5 p-4">
              {agentActivity.length > 0 ? (
                agentActivity.map((agent, index) => (
                  <ProgressRow
                    key={agent.agentId}
                    name={agent.name}
                    sessions={agent.sessionCount}
                    percent={agent.percent}
                    dotTone={agent.percent >= 10 ? 'success' : 'warning'}
                    barTone={barTones[index % barTones.length]}
                  />
                ))
              ) : (
                <p className="font-body text-body-sm text-on-surface-variant">
                  {stats
                    ? 'No agent activity recorded yet.'
                    : 'Loading agent activity…'}
                </p>
              )}
              <div className="flex items-center justify-between border-t border-outline-variant pt-2">
                <span className="font-body text-body-sm text-on-surface-variant">
                  {agentActivity.length > 0
                    ? `Across ${formatNumber(
                        agentActivity.reduce((sum, item) => sum + item.promptCount, 0),
                      )} prompts`
                    : agentOverview
                      ? `${formatNumber(agentOverview.status.detectedAgents)} agents detected · ${formatNumber(agentOverview.status.runningInstances)} running`
                      : 'Agent discovery is not enabled yet'}
                </span>
                <Link
                  to="/agents"
                  className="font-label text-label-sm text-primary hover:underline"
                >
                  Configure
                </Link>
              </div>
            </Panel>
          </div>
        </section>
      </main>
    </>
  );
}
