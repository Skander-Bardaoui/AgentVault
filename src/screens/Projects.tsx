import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FolderPlus } from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/AsyncState';
import { agentvault, db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { formatNumber, formatRelativeTime } from '@/lib/format';

const DAY_MS = 24 * 60 * 60 * 1000;

export function Projects() {
  const { data, error, loading, reload } = useAsync(() => unwrap(db.listProjects()), []);
  const projects = data ?? [];
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const addFolder = async () => {
    setAdding(true);
    setAddError(null);
    try {
      const chosen = await unwrap(agentvault.monitoring.chooseDirectory());
      if (!chosen) return;
      await unwrap(db.addProject(chosen));
      reload();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to add the folder.');
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <TopBar title="Projects" />

      <main className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <h2 className="font-title text-title-md text-on-surface">
              Tracked Project Folders ({formatNumber(projects.length)})
            </h2>
            <span className="font-body text-body-sm text-on-surface-variant">
              Registered from local agent session metadata
            </span>
          </div>
          <Button
            icon={<FolderPlus className="h-3.5 w-3.5 text-on-surface-variant" />}
            disabled={adding}
            onClick={() => void addFolder()}
          >
            {adding ? 'Adding…' : 'Add Folder Manually'}
          </Button>
        </div>

        {addError ? (
          <p role="alert" className="font-body text-body-sm text-error">
            {addError}
          </p>
        ) : null}
        {error ? <ErrorState message={error.message} onRetry={reload} /> : null}
        {loading && !data ? <LoadingState label="Loading projects…" /> : null}

        {!loading && projects.length === 0 ? (
          <EmptyState message="No projects recorded yet. Projects are registered when an agent session references their folder." />
        ) : (
          <section aria-label="Project cards" className="grid grid-cols-2 items-stretch gap-4">
            {projects.map((project) => {
              const active =
                project.sessionCount > 0 &&
                project.lastActivityAt !== null &&
                Date.now() - Date.parse(project.lastActivityAt) < DAY_MS;
              return (
                <Panel key={project.id} className="flex h-full flex-col justify-between gap-4 p-4">
                  <header className="flex items-start justify-between gap-3">
                    <div className="flex flex-col gap-1">
                      <h3 className="font-title text-title-md text-on-surface">{project.name}</h3>
                      <p className="font-mono text-mono-sm text-on-surface-variant">
                        {project.absolutePath}
                      </p>
                    </div>
                    <Badge tone={active ? 'success' : 'neutral'}>
                      {active ? 'Active' : 'Idle'}
                    </Badge>
                  </header>

                  <div className="grid grid-cols-3 gap-3 border-t border-outline-variant pt-2">
                    <div>
                      <span className="block font-label text-label-sm text-on-surface-variant">
                        Total sessions
                      </span>
                      <span className="font-mono text-mono-md tabular-nums text-on-surface">
                        {formatNumber(project.sessionCount)}
                      </span>
                    </div>
                    <div>
                      <span className="block font-label text-label-sm text-on-surface-variant">
                        Total prompts
                      </span>
                      <span className="font-mono text-mono-md tabular-nums text-on-surface">
                        {formatNumber(project.promptCount)}
                      </span>
                    </div>
                    <div>
                      <span className="block font-label text-label-sm text-on-surface-variant">
                        Files changed
                      </span>
                      <span className="font-mono text-mono-md tabular-nums text-on-surface">
                        {formatNumber(project.fileChangeCount)}
                      </span>
                    </div>
                  </div>

                  <footer className="flex items-center justify-between border-t border-outline-variant pt-2">
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      {project.lastActivityAt
                        ? `Last activity: ${formatRelativeTime(project.lastActivityAt)}`
                        : 'No activity recorded yet'}
                    </span>
                    <Link
                      to={`/sessions?project=${project.id}`}
                      className="inline-flex items-center gap-1.5 rounded-xs border border-outline-variant bg-surface-container-high px-2.5 py-1 text-on-surface transition-colors duration-state-change hover:bg-surface-container-highest"
                    >
                      <span className="font-label text-label-md">Open Project Details</span>
                    </Link>
                  </footer>
                </Panel>
              );
            })}
          </section>
        )}
      </main>
    </>
  );
}
