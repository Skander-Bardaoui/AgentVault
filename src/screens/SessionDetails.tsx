import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronRight, GitCompare } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { FileChangeInspector } from '@/components/FileChangeInspector';
import {
  SymbolChangeDetail,
  SymbolChangeRow,
} from '@/components/codeintel/SymbolChange';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/AsyncState';
import { cx } from '@/lib/cx';
import { agentvault, db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { formatClock, formatDuration, promptTitle, relativeTo } from '@/lib/format';
import {
  confidenceShortLabel,
  confidenceTone,
  executionStatusLabel,
  executionStatusTone,
} from '@/lib/correlation';
import {
  agentBadgeTone,
  captureCompletenessLabel,
  captureSourceLabel,
  operationLabel,
  promptStatusLabel,
} from '@/lib/labels';
import type {
  CodeSymbolChangeDto,
  FileOperation,
  PromptDto,
  PromptFileDto,
  PromptTimelineEventDto,
} from '@/types/agentvault';

const fileChangeTone: Record<FileOperation, string> = {
  created: 'text-success',
  modified: 'text-warning',
  deleted: 'text-error',
  renamed: 'text-tertiary',
};

const timelineDotTone: Record<PromptTimelineEventDto['type'], string> = {
  prompt_submitted: 'bg-primary',
  response_started: 'bg-tertiary',
  tool_started: 'bg-tertiary',
  tool_completed: 'bg-tertiary',
  file_change: 'bg-success',
  capture_error: 'bg-error',
  prompt_completed: 'bg-success',
};

function preferredPromptFile(prompt: PromptDto | null): PromptFileDto | null {
  if (!prompt || prompt.files.length === 0) return null;
  const created = [...prompt.files]
    .reverse()
    .find((file) => file.operation === 'created');
  if (created) return created;
  for (let index = prompt.files.length - 1; index >= 0; index -= 1) {
    if (prompt.files[index].operation !== 'deleted') return prompt.files[index];
  }
  return prompt.files[prompt.files.length - 1];
}

function isPathWithin(candidate: string, parent: string): boolean {
  const normalize = (value: string) => value.replace(/[\\/]+$/, '').toLowerCase();
  const child = normalize(candidate);
  const base = normalize(parent);
  return child === base || child.startsWith(`${base}\\`) || child.startsWith(`${base}/`);
}

function PromptTimeline({ events }: { events: PromptTimelineEventDto[] }) {
  return (
    <details className="rounded-xs border border-outline-variant bg-surface-container-lowest">
      <summary className="cursor-pointer px-3 py-2 font-label text-label-sm text-on-surface-variant">
        Prompt timeline ({events.length} events)
      </summary>
      <ol className="flex flex-col gap-0 border-t border-outline-variant px-3 py-2">
        {events.map((event) => (
          <li key={event.id} className="flex items-start gap-2 py-1">
            <span
              className={cx(
                'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                timelineDotTone[event.type],
              )}
              aria-hidden="true"
            />
            <span className="w-20 shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
              {formatClock(event.timestamp)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-body text-body-sm text-on-surface">{event.label}</span>
              {event.detail ? (
                <span className="block break-all font-mono text-mono-sm text-on-surface-variant">
                  {event.detail}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function PromptCard({
  prompt,
  rootPath,
  expanded,
  onToggle,
  selectedFileId,
  onSelectFile,
  selectedSymbolId,
  onSelectSymbol,
}: {
  prompt: PromptDto;
  rootPath: string | null;
  expanded: boolean;
  onToggle: () => void;
  selectedFileId: string | null;
  onSelectFile: (fileChangeId: string) => void;
  selectedSymbolId: string | null;
  onSelectSymbol: (symbol: CodeSymbolChangeDto) => void;
}) {
  const symbolChanges = prompt.files.flatMap((file) => file.symbolChanges);

  return (
    <article
      className={cx(
        'shrink-0 overflow-hidden rounded-md border bg-surface-container',
        expanded ? 'border-primary/40' : 'border-outline-variant',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cx(
          'flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 bg-surface-container-low px-4 py-3 text-left transition-colors duration-state-change hover:bg-surface-container-high',
          expanded && 'border-b border-outline-variant',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {expanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true" />
          )}
          <span
            className={cx(
              'font-mono text-mono-sm tabular-nums',
              expanded ? 'text-primary' : 'text-on-surface-variant',
            )}
          >
            #{prompt.sequenceNumber}
          </span>
          <span
            className="truncate font-title text-title-md text-on-surface"
            title={promptTitle(prompt.promptText)}
          >
            {promptTitle(prompt.promptText)}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          {prompt.toolEventCount > 0 ? (
            <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
              {prompt.toolEventCount} tools
            </span>
          ) : null}
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {formatDuration(prompt.durationMs)}
          </span>
          {prompt.execution ? (
            <Badge tone={executionStatusTone(prompt.execution.status)}>
              {executionStatusLabel[prompt.execution.status]}
            </Badge>
          ) : null}
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {formatClock(prompt.sentAt)}
          </span>
          <Badge
            tone={
              prompt.status === 'completed'
                ? 'success'
                : prompt.status === 'failed' || prompt.status === 'cancelled'
                  ? 'error'
                  : 'warning'
            }
          >
            {promptStatusLabel[prompt.status]}
          </Badge>
        </div>
      </button>

      {expanded ? (
        prompt.files.length > 0 ? (
          <div className="flex flex-col gap-4 p-4">
            <div className="flex flex-col gap-1.5">
              <span className="font-label text-label-sm text-on-surface-variant">User Prompt</span>
              <p className="whitespace-pre-wrap rounded-sm border border-outline-variant bg-surface-container-lowest p-3 font-body text-body-md text-on-surface">
                {prompt.promptText}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  AI Response
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="plain">{captureSourceLabel[prompt.captureSource]}</Badge>
                  <Badge
                    tone={
                      prompt.captureCompleteness === 'complete' ? 'success' : 'neutral'
                    }
                  >
                    {captureCompletenessLabel[prompt.captureCompleteness]}
                  </Badge>
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {prompt.responseStartedAt
                      ? `started ${formatClock(prompt.responseStartedAt)}`
                      : 'no response start'}
                    {prompt.completedAt ? ` · completed ${formatClock(prompt.completedAt)}` : ''}
                  </span>
                </div>
              </div>
              <p className="whitespace-pre-wrap font-body text-body-sm text-on-surface-variant">
                {prompt.responseText ?? 'No response was recorded for this prompt.'}
              </p>
            </div>

            <PromptTimeline events={prompt.timeline} />

            <div className="grid grid-cols-1 gap-3 border-t border-outline-variant pt-2 2xl:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Files Changed
                </span>
                {prompt.files.map((file) => (
                  <button
                    key={file.fileChangeId}
                    type="button"
                    onClick={() => onSelectFile(file.fileChangeId)}
                    className={cx(
                      'flex min-w-0 items-center justify-between gap-2 rounded-xs border px-2.5 py-1.5 text-left',
                      selectedFileId === file.fileChangeId
                        ? 'border-primary/50 bg-surface-container-high'
                        : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high',
                    )}
                  >
                    <span
                      className={cx(
                        'min-w-0 truncate font-mono text-mono-sm',
                        file.operation === 'deleted'
                          ? 'text-on-surface-variant line-through'
                          : 'text-on-surface',
                      )}
                      title={file.filePath}
                    >
                      {relativeTo(file.filePath, rootPath)}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {file.confidence ? (
                        <Badge
                          tone={confidenceTone(file.confidence)}
                          className="px-1.5 py-0"
                        >
                          {confidenceShortLabel[file.confidence]}
                        </Badge>
                      ) : null}
                      {file.isManual ? (
                        <Badge tone="tertiary" className="px-1.5 py-0">
                          Manual
                        </Badge>
                      ) : null}
                      {file.isCandidate ? (
                        <Badge tone="neutral" className="px-1.5 py-0">
                          Candidate
                        </Badge>
                      ) : null}
                      <span
                        className={cx(
                          'font-label text-label-sm',
                          fileChangeTone[file.operation],
                        )}
                      >
                        {operationLabel[file.operation]}
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Code Changes
                </span>
                {symbolChanges.length > 0 ? (
                  symbolChanges.map((symbol) => (
                    <SymbolChangeRow
                      key={symbol.id}
                      symbol={symbol}
                      selected={selectedSymbolId === symbol.id}
                      onSelect={() => onSelectSymbol(symbol)}
                    />
                  ))
                ) : (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    No symbol-level changes were detected.
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 border-t border-outline-variant p-4">
            <p className="whitespace-pre-wrap rounded-sm border border-outline-variant bg-surface-container-lowest p-3 font-body text-body-md text-on-surface">
              {prompt.promptText}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-label text-label-sm text-on-surface-variant">
                AI Response
              </span>
              <Badge tone="plain">{captureSourceLabel[prompt.captureSource]}</Badge>
              <Badge
                tone={prompt.captureCompleteness === 'complete' ? 'success' : 'neutral'}
              >
                {captureCompletenessLabel[prompt.captureCompleteness]}
              </Badge>
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {prompt.responseStartedAt
                  ? `started ${formatClock(prompt.responseStartedAt)}`
                  : 'no response start'}
                {prompt.completedAt ? ` · completed ${formatClock(prompt.completedAt)}` : ''}
              </span>
            </div>
            <p className="whitespace-pre-wrap font-body text-body-sm text-on-surface-variant">
              {prompt.responseText ?? 'No response was recorded for this prompt.'}
            </p>
            <PromptTimeline events={prompt.timeline} />
          </div>
        )
      ) : null}
    </article>
  );
}

export function SessionDetails() {
  const { sessionId } = useParams();
  const { data, error, loading, reload } = useAsync(
    () => unwrap(db.getSessionDetails(sessionId ?? '')),
    [sessionId],
  );
  const { data: monitoredDirectories, reload: reloadMonitoredDirectories } = useAsync(
    () => unwrap(agentvault.monitoring.listDirectories()),
    [],
  );

  // Keep the open session live: capture runs in the background, so prompts and
  // file changes must appear without leaving and re-entering the page.
  useEffect(() => {
    const timer = window.setInterval(reload, 2000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const prompts = data?.prompts ?? [];
  const orderedPrompts = [...prompts].reverse();
  const session = data?.session ?? null;
  const allFiles: PromptFileDto[] = prompts.flatMap((prompt) => prompt.files);

  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [selectedSymbolId, setSelectedSymbolId] = useState<string | null>(null);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [monitorNotice, setMonitorNotice] = useState<string | null>(null);
  const lastPromptSignature = useRef<string | null>(null);

  useEffect(() => {
    const nextPrompts = data?.prompts ?? [];
    const latestPrompt = nextPrompts[nextPrompts.length - 1] ?? null;
    const signature = nextPrompts.map((prompt) => prompt.id).join('|');
    const hasNewPrompts = lastPromptSignature.current !== signature;
    lastPromptSignature.current = signature;

    setExpandedPromptId((current) => {
      if (current && nextPrompts.some((prompt) => prompt.id === current)) return current;
      // Live refresh must not undo an explicit collapse; only a new prompt
      // switches the selection back to the latest one.
      if (!hasNewPrompts && current === null) return null;
      return latestPrompt?.id ?? null;
    });

    setSelectedFileId((current) => {
      const files = nextPrompts.flatMap((prompt) => prompt.files);
      if (files.length === 0) return null;
      if (current && files.some((file) => file.fileChangeId === current)) return current;
      return preferredPromptFile(latestPrompt)?.fileChangeId ?? null;
    });

    setSelectedSymbolId((current) => {
      if (!current) return null;
      const symbols = nextPrompts.flatMap((prompt) =>
        prompt.files.flatMap((file) => file.symbolChanges),
      );
      return symbols.some((symbol) => symbol.id === current) ? current : null;
    });
  }, [data]);

  const togglePrompt = (prompt: PromptDto) => {
    const expanding = expandedPromptId !== prompt.id;
    setExpandedPromptId(expanding ? prompt.id : null);
    if (expanding) {
      setSelectedFileId(preferredPromptFile(prompt)?.fileChangeId ?? null);
      setSelectedSymbolId(null);
    }
  };

  // The session directory is more precise than a broad ancestor project and is
  // what monitoring must target for newly created folders.
  const sessionDirectory =
    session?.workingDirectory && session.workingDirectory !== 'Not reported'
      ? session.workingDirectory
      : null;
  const rootPath = sessionDirectory ?? session?.projectPath ?? null;
  const projectMonitored = rootPath
    ? (monitoredDirectories ?? []).some((directory) =>
        isPathWithin(rootPath, directory.path),
      )
    : false;

  const startMonitoring = async (auto = false) => {
    if (!rootPath || monitorBusy) return;
    setMonitorBusy(true);
    setMonitorError(null);
    setMonitorNotice(null);
    try {
      await unwrap(agentvault.monitoring.addDirectory(rootPath));
      await reloadMonitoredDirectories();
      setMonitorNotice(
        auto
          ? `Monitoring started automatically for ${rootPath}. New file edits will appear here after they happen.`
          : `Monitoring started for ${rootPath}. New file edits will appear here after they happen.`,
      );
    } catch (failure) {
      setMonitorError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setMonitorBusy(false);
    }
  };

  const autoMonitorAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (!rootPath || !monitoredDirectories || projectMonitored || monitorBusy) return;
    const key = rootPath.toLowerCase();
    if (autoMonitorAttempt.current === key) return;
    const coversExistingRoot = monitoredDirectories.some(
      (directory) =>
        isPathWithin(directory.path, rootPath) && !isPathWithin(rootPath, directory.path),
    );
    if (coversExistingRoot) return;
    autoMonitorAttempt.current = key;
    void startMonitoring(true);
  }, [rootPath, monitoredDirectories, projectMonitored, monitorBusy]);

  const selectedFile = allFiles.find((file) => file.fileChangeId === selectedFileId) ?? null;
  const allSymbols = prompts.flatMap((prompt) =>
    prompt.files.flatMap((file) => file.symbolChanges),
  );
  const selectedSymbol =
    allSymbols.find((symbol) => symbol.id === selectedSymbolId) ?? null;
  const expandedPrompt =
    prompts.find((prompt) => prompt.id === expandedPromptId) ?? null;

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-outline-variant bg-surface px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/sessions"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-outline-variant bg-surface-container px-2.5 py-1 text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container-high hover:text-on-surface"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="font-label text-label-md">Sessions</span>
          </Link>
          <h1 className="truncate font-headline text-headline-md text-on-surface">
            {session ? session.title : loading ? 'Loading session…' : 'Session not found'}
          </h1>
          {session ? (
            <>
              <Badge tone={agentBadgeTone(session.agentName)} className="shrink-0">
                {session.agentName ?? 'Unknown agent'}
              </Badge>
              <span className="min-w-0 truncate font-mono text-mono-sm text-on-surface-variant">
                {rootPath ?? 'Not reported'}
              </span>
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button icon={<GitCompare className="h-3.5 w-3.5 text-on-surface-variant" />}>
            Export Patch
          </Button>
        </div>
      </header>

      {error ? (
        <main className="flex flex-1 flex-col gap-3 p-6">
          <ErrorState message={error.message} onRetry={reload} />
          <Link
            to="/sessions"
            className="font-label text-label-md text-primary hover:underline"
          >
            Back to sessions
          </Link>
        </main>
      ) : loading && !data ? (
        <main className="flex flex-1 flex-col gap-3 p-6">
          <LoadingState label="Loading session details from the local vault…" />
        </main>
      ) : session ? (
        <main className="grid min-h-0 flex-1 grid-cols-12">
          <section
            aria-label="Prompt timeline"
            className="col-span-6 flex min-w-0 flex-col gap-4 overflow-y-auto border-r border-outline-variant p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-title text-title-md text-on-surface">
                Session Timeline ({prompts.length} of {session.promptCount} prompts)
              </h2>
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                Started {formatClock(session.startedAt)}
              </span>
            </div>

            {orderedPrompts.length > 0 ? (
              orderedPrompts.map((prompt) => (
                <PromptCard
                  key={prompt.id}
                  prompt={prompt}
                  rootPath={rootPath}
                  expanded={expandedPromptId === prompt.id}
                  onToggle={() => togglePrompt(prompt)}
                  selectedFileId={selectedFileId}
                  onSelectFile={setSelectedFileId}
                  selectedSymbolId={selectedSymbolId}
                  onSelectSymbol={(symbol) => {
                    setSelectedSymbolId(symbol.id);
                    setSelectedFileId(symbol.fileChangeId);
                  }}
                />
              ))
            ) : (
              <EmptyState message="No prompts recorded for this session yet." />
            )}
          </section>

          <section
            aria-label="File change details"
            className="col-span-6 flex min-w-0 flex-col gap-4 overflow-y-auto bg-surface-container-lowest p-5"
          >
            {selectedSymbol ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2 border-b border-outline-variant pb-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Function details
                    </span>
                    <span className="break-all font-mono text-body-md text-on-surface">
                      {selectedSymbol.symbolName}
                    </span>
                  </div>
                  <Button size="sm" onClick={() => setSelectedSymbolId(null)}>
                    Back to file
                  </Button>
                </div>
                <SymbolChangeDetail symbol={selectedSymbol} />
              </div>
            ) : selectedFile ? (
              <FileChangeInspector
                fileChangeId={selectedFile.fileChangeId}
                onChanged={reload}
              />
            ) : (
              <div className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface-container p-4">
                <p className="font-body text-body-sm text-on-surface-variant">
                  {allFiles.length === 0
                    ? projectMonitored
                      ? 'No file changes were captured for this session. This folder is monitored — new edits will appear here after AgentVault observes them.'
                      : 'No file changes were captured for this session. AgentVault can only record edits made after a folder is monitored; enable monitoring for this project folder to capture future changes.'
                    : expandedPrompt
                      ? 'No file changes were captured for this prompt. Select a file from another prompt.'
                      : 'Select a prompt to inspect its file changes.'}
                </p>
                {allFiles.length === 0 ? (
                  <div className="flex flex-wrap items-center gap-3">
                    {rootPath && !projectMonitored ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={monitorBusy}
                        onClick={() => void startMonitoring()}
                      >
                        {monitorBusy ? 'Starting monitoring…' : 'Monitor this folder'}
                      </Button>
                    ) : null}
                    <Link
                      to="/settings"
                      className="font-label text-label-md text-primary hover:underline"
                    >
                      Open monitoring settings
                    </Link>
                  </div>
                ) : null}
                {monitorNotice ? (
                  <p className="font-body text-body-sm text-success">{monitorNotice}</p>
                ) : null}
                {monitorError ? (
                  <p className="font-body text-body-sm text-error">{monitorError}</p>
                ) : null}
              </div>
            )}
          </section>
        </main>
      ) : null}
    </>
  );
}
