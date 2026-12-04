import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Download } from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { SearchBar } from '@/components/ui/SearchBar';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ErrorState, LoadingState } from '@/components/ui/AsyncState';
import { cx } from '@/lib/cx';
import { db, unwrap } from '@/lib/api';
import { useAsync, useDebouncedValue } from '@/lib/useAsync';
import { formatRelativeTime, formatSessionWindow } from '@/lib/format';
import {
  agentBadgeTone,
  captureCompletenessLabel,
  captureSourceLabel,
} from '@/lib/labels';
import type { SessionDto } from '@/types/agentvault';

const dateFilters = ['Last 24h', 'Last 7 days', 'Last 30 days', 'All time'];

const DAY_MS = 24 * 60 * 60 * 1000;

function sinceForRange(range: string): string | undefined {
  if (range === 'Last 24h') return new Date(Date.now() - DAY_MS).toISOString();
  if (range === 'Last 7 days') return new Date(Date.now() - 7 * DAY_MS).toISOString();
  if (range === 'Last 30 days') return new Date(Date.now() - 30 * DAY_MS).toISOString();
  return undefined;
}

function SessionCard({ session }: { session: SessionDto }) {
  const live = session.status === 'active';
  return (
    <Link
      to={`/sessions/${session.id}`}
      className="flex items-center justify-between gap-4 rounded-md border border-outline-variant bg-surface-container p-4 transition-colors duration-state-change hover:border-outline hover:bg-surface-container-high"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-center gap-2.5">
          <span
            className={cx('h-2 w-2 shrink-0 rounded-full', live ? 'bg-success' : 'bg-outline')}
          />
          <h3 className="truncate font-title text-title-md text-on-surface">{session.title}</h3>
          <Badge tone={agentBadgeTone(session.agentName)}>
            {session.agentName ?? 'Unknown agent'}
          </Badge>
        </div>
        <p className="font-mono text-mono-sm text-on-surface-variant">
          {session.projectPath ?? session.workingDirectory}
        </p>
        <div className="flex items-center gap-2">
          <Badge
            tone={session.captureCompleteness === 'complete' ? 'success' : 'neutral'}
          >
            {captureCompletenessLabel[session.captureCompleteness]}
          </Badge>
          <span className="font-mono text-mono-sm text-on-surface-variant">
            {captureSourceLabel[session.captureSource]}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-6">
        <div className="flex flex-col items-end">
          <span className="font-label text-label-sm text-on-surface-variant">Start — End</span>
          <span className="font-mono text-mono-sm tabular-nums text-on-surface">
            {formatSessionWindow(session.startedAt, session.endedAt, session.status)}
          </span>
        </div>
        <div className="flex flex-col items-end">
          <span className="font-label text-label-sm text-on-surface-variant">Prompts</span>
          <span className="font-mono text-mono-md tabular-nums text-on-surface">
            {session.promptCount}
          </span>
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {session.responseCount} responses
          </span>
        </div>
        <div className="flex flex-col items-end">
          <span className="font-label text-label-sm text-on-surface-variant">Last activity</span>
          <span className="font-mono text-mono-sm tabular-nums text-on-surface">
            {formatRelativeTime(session.lastActivityAt)}
          </span>
        </div>
        <ChevronRight className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
      </div>
    </Link>
  );
}

export function SessionsExplorer() {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);
  const [selectedAgentIds, setSelectedAgentIds] = useState<Set<string> | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [dateRange, setDateRange] = useState('Last 24h');

  const project = searchParams.get('project') ?? 'all';

  const resources = useAsync(
    () => Promise.all([unwrap(db.listAgents()), unwrap(db.listProjects())]),
    [],
  );
  const agents = resources.data?.[0] ?? [];
  const projects = resources.data?.[1] ?? [];
  const agentsKey = agents.map((agent) => agent.id).join('|');
  const selectedIdsKey = selectedAgentIds ? [...selectedAgentIds].sort().join('|') : 'all';

  const sessionsResult = useAsync(async () => {
    const effectiveAgents = selectedAgentIds ?? new Set(agents.map((agent) => agent.id));
    let agentIds: string[] | undefined;
    if (agents.length > 0) {
      agentIds =
        effectiveAgents.size === 0 ? ['__none__'] : Array.from(effectiveAgents);
    }

    return unwrap(
      db.listSessions({
        search: debouncedQuery.trim() || undefined,
        agentIds,
        projectId: project !== 'all' ? project : undefined,
        since: sinceForRange(dateRange),
        limit: 200,
      }),
    );
  }, [debouncedQuery, project, dateRange, agentsKey, selectedIdsKey]);

  const sessions = sessionsResult.data ?? [];
  const effectiveAgents = selectedAgentIds ?? new Set(agents.map((agent) => agent.id));

  const toggleAgent = (agentId: string) => {
    setSelectedAgentIds((current) => {
      const base = current ?? new Set(agents.map((agent) => agent.id));
      const next = new Set(base);
      if (next.has(agentId)) {
        next.delete(agentId);
      } else {
        next.add(agentId);
      }
      return next;
    });
  };

  const updateProject = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'all') {
      next.delete('project');
    } else {
      next.set('project', value);
    }
    setSearchParams(next, { replace: true });
  };

  const hasFilters =
    query.trim().length > 0 ||
    project !== 'all' ||
    dateRange !== 'All time' ||
    effectiveAgents.size !== agents.length;
  const vaultEmpty =
    !resources.loading && agents.length === 0 && projects.length === 0 && sessions.length === 0;

  return (
    <>
      <TopBar title="Sessions Explorer" />

      <main className="grid min-h-0 flex-1 grid-cols-12">
        <section
          aria-label="Session filters"
          className="col-span-3 flex flex-col gap-5 overflow-y-auto border-r border-outline-variant bg-surface-container-low p-4"
        >
          <div className="flex flex-col gap-2">
            <label
              htmlFor="session-filter-search"
              className="font-label text-label-md text-on-surface"
            >
              Search sessions
            </label>
            <SearchBar
              id="session-filter-search"
              compact
              ariaLabel="Filter sessions by title, project or prompt"
              placeholder="Filter by title or prompt..."
              value={query}
              onChange={setQuery}
              className="py-1.5"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-label text-label-md text-on-surface">Filter by AI Agent</span>
            <div className="flex flex-col gap-1.5">
              {agents.map((agent) => (
                <label
                  key={agent.id}
                  className="flex cursor-pointer items-center justify-between rounded-xs px-2 py-1.5 hover:bg-surface-container"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={effectiveAgents.has(agent.id)}
                      onChange={() => toggleAgent(agent.id)}
                      className="h-4 w-4 rounded-xs border-outline-variant bg-surface-container-lowest text-primary-container focus:ring-0"
                    />
                    <span className="font-body text-body-sm text-on-surface">{agent.name}</span>
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {agent.sessionCount}
                  </span>
                </label>
              ))}
              {resources.loading ? (
                <span className="px-2 py-1.5 font-body text-body-sm text-on-surface-variant">
                  Loading agents…
                </span>
              ) : agents.length === 0 ? (
                <span className="px-2 py-1.5 font-body text-body-sm text-on-surface-variant">
                  No agents registered yet.
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="project-select" className="font-label text-label-md text-on-surface">
              Filter by project
            </label>
            <select
              id="project-select"
              value={project}
              onChange={(event) => updateProject(event.target.value)}
              className="rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 font-body text-body-sm text-on-surface focus:border-primary focus:ring-0"
            >
              <option value="all">All tracked projects ({projects.length})</option>
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-label text-label-md text-on-surface">Filter by date</span>
            <div className="grid grid-cols-2 gap-1.5">
              {dateFilters.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setDateRange(option)}
                  className={cx(
                    'rounded-xs border px-2.5 py-1.5 text-left transition-colors duration-state-change',
                    dateRange === option
                      ? 'border-primary bg-surface-container-high text-on-surface'
                      : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface',
                  )}
                >
                  <span className="font-label text-label-sm">{option}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section
          aria-label="Session list"
          className="col-span-9 flex min-h-0 flex-col gap-4 p-6"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="font-title text-title-md text-on-surface">
                {sessionsResult.loading && !sessionsResult.data
                  ? 'Loading sessions…'
                  : `${sessions.length} Sessions`}
              </h2>
              <span className="font-body text-body-sm text-on-surface-variant">
                Sorted by last activity
              </span>
            </div>
            <Button icon={<Download className="h-3.5 w-3.5 text-on-surface-variant" />}>
              Export JSONL
            </Button>
          </div>

          {resources.error ? (
            <ErrorState message={resources.error.message} onRetry={resources.reload} />
          ) : null}
          {sessionsResult.error ? (
            <ErrorState message={sessionsResult.error.message} onRetry={sessionsResult.reload} />
          ) : null}

          <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
            {sessionsResult.loading && !sessionsResult.data ? (
              <LoadingState label="Loading sessions from the local vault…" />
            ) : sessions.length > 0 ? (
              sessions.map((session) => <SessionCard key={session.id} session={session} />)
            ) : (
              <p className="rounded-md border border-outline-variant bg-surface-container p-4 font-body text-body-sm text-on-surface-variant">
                {hasFilters && !vaultEmpty
                  ? 'No sessions match the current filters.'
                  : 'No sessions recorded yet. Detected agent activity will appear here.'}
              </p>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
