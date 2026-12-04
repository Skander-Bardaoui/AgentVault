import { useEffect, useState } from 'react';
import { TopBar } from '@/components/layout/TopBar';
import { FileChangeInspector } from '@/components/FileChangeInspector';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { OperationBadge } from '@/components/ui/OperationBadge';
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
import { cx } from '@/lib/cx';
import { db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';
import { formatClock, formatDelta, formatNumber } from '@/lib/format';
import {
  confidenceShortLabel,
  confidenceTone,
} from '@/lib/correlation';
import { operationLabel } from '@/lib/labels';
import type { FileOperation } from '@/types/agentvault';

type ActivityFilter =
  | 'all'
  | 'created'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'agent'
  | 'manual';

const primaryFilters: Array<{ value: ActivityFilter; label: string }> = [
  { value: 'all', label: 'All Operations' },
  { value: 'created', label: 'Created' },
  { value: 'modified', label: 'Modified' },
  { value: 'deleted', label: 'Deleted' },
  { value: 'renamed', label: 'Renamed' },
];

const originFilters: Array<{ value: ActivityFilter; label: string }> = [
  { value: 'agent', label: 'Agent-generated' },
  { value: 'manual', label: 'Manual changes' },
];

const operationFilters: FileOperation[] = ['created', 'modified', 'deleted', 'renamed'];

function ActivityMessage({ colSpan, children }: { colSpan: number; children: string }) {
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

export function FileActivity() {
  const [activeFilter, setActiveFilter] = useState<ActivityFilter>('all');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const { data: monitoring } = useMonitoringStatus(6000);

  const { data, error, loading, reload } = useAsync(
    () =>
      Promise.all([
        unwrap(
          db.listFileChanges({
            operation: operationFilters.find((operation) => operation === activeFilter),
            source:
              activeFilter === 'agent' || activeFilter === 'manual' ? activeFilter : undefined,
            limit: 200,
          }),
        ),
        unwrap(db.listProjects()),
      ]),
    [activeFilter],
  );

  useEffect(() => {
    const timer = window.setInterval(reload, 4000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const rows = data?.[0] ?? [];
  const projects = data?.[1] ?? [];
  const filtered = activeFilter !== 'all';
  const monitoringActive = monitoring?.status === 'active';

  const filterButton = (filter: { value: ActivityFilter; label: string }) => {
    const active = activeFilter === filter.value;
    return (
      <button
        key={filter.value}
        type="button"
        onClick={() => setActiveFilter(filter.value)}
        className={cx(
          'rounded-sm border px-3 py-1.5 transition-colors duration-state-change',
          active
            ? 'border-primary bg-surface-container-high text-on-surface'
            : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface',
        )}
      >
        <span className="font-label text-label-md">{filter.label}</span>
      </button>
    );
  };

  return (
    <>
      <TopBar title="File Activity" />

      <main className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2" role="group" aria-label="File activity filters">
            {primaryFilters.map(filterButton)}
            <span className="mx-1 h-4 w-px bg-outline-variant" />
            {originFilters.map(filterButton)}
          </div>
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {formatNumber(monitoring?.roots.length ?? 0)} monitored folders ·{' '}
            {formatNumber(projects.length)} projects
          </span>
        </div>

        {error ? <ErrorState message={error.message} onRetry={reload} /> : null}

        <div className="flex min-h-0 flex-1 gap-5">
          <section aria-label="Global file activity log" className="min-w-0 flex-1">
            <TableCard>
              <TableHead>
                <TableHeadRow>
                  <TableHeaderCell>File path</TableHeaderCell>
                  <TableHeaderCell>Project / Folder</TableHeaderCell>
                  <TableHeaderCell>Operation</TableHeaderCell>
                  <TableHeaderCell>Origin</TableHeaderCell>
                  <TableHeaderCell>Confidence</TableHeaderCell>
                  <TableHeaderCell>Delta</TableHeaderCell>
                  <TableHeaderCell>Timestamp</TableHeaderCell>
                  <TableHeaderCell>Details</TableHeaderCell>
                </TableHeadRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={cx(
                      selectedFileId === row.id && 'bg-surface-container-high',
                    )}
                  >
                    <TableCell>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="break-all font-mono text-mono-sm text-on-surface">
                          {row.filePath}
                        </span>
                        {row.previousFilePath ? (
                          <span className="break-all font-mono text-mono-sm text-on-surface-variant">
                            from {row.previousFilePath}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-body text-body-sm text-on-surface">
                          {row.projectName ?? 'Unassigned'}
                        </span>
                        <span className="break-all font-mono text-mono-sm text-on-surface-variant">
                          {row.projectPath ?? row.directory}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <OperationBadge operation={operationLabel[row.operation]} />
                    </TableCell>
                    <TableCell>
                      <span
                        className={cx(
                          'font-body text-body-sm',
                          row.changeSource === 'manual'
                            ? 'text-on-surface-variant'
                            : 'text-on-surface',
                        )}
                      >
                        {row.changeSource === 'manual'
                          ? 'Manual edit'
                          : (row.originName ??
                            (row.changeSource === 'unknown' ? 'Global watcher' : 'Unknown'))}
                      </span>
                    </TableCell>
                    <TableCell>
                      {row.attributionConfidence ? (
                        <Badge tone={confidenceTone(row.attributionConfidence)}>
                          {confidenceShortLabel[row.attributionConfidence]}
                        </Badge>
                      ) : (
                        <span className="font-mono text-mono-sm text-on-surface-variant">—</span>
                      )}
                      {row.attributionIsManual ? (
                        <span className="ml-1.5 font-label text-label-sm text-tertiary">manual</span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cx(
                          'font-mono text-mono-sm tabular-nums',
                          row.operation === 'deleted'
                            ? 'text-error'
                            : row.changeSource === 'manual'
                              ? 'text-on-surface-variant'
                              : 'text-success',
                        )}
                      >
                        {formatDelta(row.codeChangeCounts)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {formatClock(row.timestamp)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        onClick={() =>
                          setSelectedFileId((current) =>
                            current === row.id ? null : row.id,
                          )
                        }
                      >
                        {selectedFileId === row.id ? 'Hide' : 'Inspect'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {loading && !data ? (
                  <ActivityMessage colSpan={8}>Loading file activity…</ActivityMessage>
                ) : rows.length === 0 ? (
                  <ActivityMessage colSpan={8}>
                    {filtered
                      ? 'No file activity matches the selected filter.'
                      : monitoringActive
                        ? 'No file changes recorded yet. Edit a file inside a monitored folder to see it here.'
                        : 'No file changes recorded yet. Enable global monitoring in Settings to begin.'}
                  </ActivityMessage>
                ) : null}
              </TableBody>
            </TableCard>
          </section>

          {selectedFileId ? (
            <aside
              aria-label="Selected file change details"
              className="w-[380px] shrink-0 overflow-y-auto rounded-md border border-outline-variant bg-surface-container p-4"
            >
              <FileChangeInspector
                fileChangeId={selectedFileId}
                onClose={() => setSelectedFileId(null)}
                onChanged={reload}
              />
            </aside>
          ) : null}
        </div>
      </main>
    </>
  );
}
