import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  SymbolChangeDetail,
  SymbolChangeRow,
} from '@/components/codeintel/SymbolChange';
import { ErrorState, LoadingState } from '@/components/ui/AsyncState';
import { db, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { cx } from '@/lib/cx';
import { formatBytes, formatDateTime } from '@/lib/format';
import {
  analysisStatusLabel,
  analysisStatusTone,
  languageLabel,
} from '@/lib/codeintel';
import {
  confidenceLabel,
  confidenceTone,
  evidenceLabel,
  snapshotStatusLabel,
  snapshotStatusTone,
} from '@/lib/correlation';
import { operationLabel } from '@/lib/labels';
import type {
  FileAttributionAction,
  PromptDto,
} from '@/types/agentvault';

interface FileChangeInspectorProps {
  fileChangeId: string;
  onClose?: () => void;
  onChanged?: () => void;
}

function diffLineTone(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'text-on-surface-variant';
  if (line.startsWith('+')) return 'text-success';
  if (line.startsWith('-')) return 'text-error';
  return 'text-on-surface-variant';
}

export function FileChangeInspector({
  fileChangeId,
  onClose,
  onChanged,
}: FileChangeInspectorProps) {
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [promptId, setPromptId] = useState<string>('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedSymbolId, setSelectedSymbolId] = useState<string | null>(null);
  const attributionRef = useRef<HTMLDivElement | null>(null);

  const { data, error, loading, reload } = useAsync(
    () => unwrap(db.getFileChangeDetails(fileChangeId)),
    [fileChangeId, version],
  );
  const sessionId = data?.context?.sessionId ?? data?.change.sessionId ?? null;
  const { data: prompts } = useAsync<PromptDto[]>(
    () => (sessionId ? unwrap(db.listPrompts(sessionId)) : Promise.resolve([])),
    [sessionId],
  );

  const attribution = data?.attribution ?? null;
  const analysis = data?.analysis ?? null;
  const selectedSymbol =
    analysis?.symbols.find((symbol) => symbol.id === selectedSymbolId) ?? null;
  const effectivePromptId =
    promptId || attribution?.promptId || prompts?.[0]?.id || '';
  const confidence = attribution?.confidence ?? null;
  const promptSequence =
    prompts?.find((prompt) => prompt.id === effectivePromptId)?.sequenceNumber ??
    data?.context?.promptSequenceNumber ??
    null;
  const needsReview = confidence === 'medium' || confidence === 'low';
  const reviewEvidence = needsReview
    ? (attribution?.evidenceSources ?? [])
        .filter((source) => source !== 'none' && source !== 'manual')
        .map((source) => evidenceLabel[source])
        .join(' · ')
    : '';

  useEffect(() => {
    if (!menuOpen) return undefined;
    attributionRef.current?.scrollIntoView({ block: 'nearest' });
    const handlePointerDown = (event: MouseEvent) => {
      if (!attributionRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const apply = async (action: FileAttributionAction) => {
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(
        db.setFileAttribution(
          fileChangeId,
          action,
          action === 'assign' || action === 'mark_manual' ? effectivePromptId : null,
        ),
      );
      setVersion((current) => current + 1);
      setMenuOpen(false);
      onChanged?.();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      <div className="flex items-start justify-between gap-3 border-b border-outline-variant pb-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="break-all font-mono text-mono-sm text-on-surface">
            {data?.change.filePath ?? 'File change'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {data ? (
              <Badge tone="plain">{operationLabel[data.change.operation]}</Badge>
            ) : null}
            <Badge tone={confidenceTone(confidence)}>
              {confidenceLabel[confidence ?? 'unattributed']}
            </Badge>
            {attribution?.isManual ? <Badge tone="tertiary">Manual</Badge> : null}
          </div>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close file details"
            className="rounded-xs border border-outline-variant bg-surface-container p-1 text-on-surface-variant hover:text-on-surface"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {error ? <ErrorState message={error.message} onRetry={reload} /> : null}
      {!data && loading ? <LoadingState label="Loading file change details…" /> : null}

      {data ? (
        <div className="flex flex-col gap-4 pt-3">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 font-body text-body-sm">
            <div className="flex flex-col gap-0.5">
              <dt className="font-label text-label-sm text-on-surface-variant">Session</dt>
              <dd className="truncate text-on-surface">
                {data.context?.sessionTitle ?? 'Not linked'}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="font-label text-label-sm text-on-surface-variant">Agent</dt>
              <dd className="truncate text-on-surface">{data.context?.agentName ?? 'Unknown'}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="font-label text-label-sm text-on-surface-variant">Prompt</dt>
              <dd className="truncate text-on-surface">
                {data.context?.promptSequenceNumber
                  ? `#${data.context.promptSequenceNumber}`
                  : 'Not attributed'}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="font-label text-label-sm text-on-surface-variant">Observed</dt>
              <dd className="font-mono text-mono-sm tabular-nums text-on-surface">
                {formatDateTime(data.change.timestamp)}
              </dd>
            </div>
          </dl>

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-sm text-on-surface-variant">Evidence</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(attribution?.evidenceSources ?? ['none']).map((source) => (
                <Badge key={source} tone="neutral">
                  {evidenceLabel[source]}
                </Badge>
              ))}
              <span className="font-mono text-mono-sm text-on-surface-variant">
                {attribution?.associationMethod ?? 'no_reliable_evidence'}
              </span>
            </div>
            {attribution ? (
              <span className="font-mono text-mono-sm text-on-surface-variant">
                correlated {formatDateTime(attribution.correlationTimestamp)}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-sm text-on-surface-variant">Snapshots</span>
            {data.snapshots.length === 0 ? (
              <span className="font-body text-body-sm text-on-surface-variant">
                No snapshot metadata was recorded for this change.
              </span>
            ) : (
              data.snapshots.map((snapshot) => (
                <div
                  key={snapshot.id}
                  className="flex flex-col gap-0.5 rounded-xs border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-label text-label-sm capitalize text-on-surface">
                      {snapshot.phase} · {snapshot.source}
                    </span>
                    <Badge tone={snapshotStatusTone(snapshot.status)}>
                      {snapshotStatusLabel[snapshot.status]}
                    </Badge>
                  </div>
                  <span className="truncate font-mono text-mono-sm text-on-surface-variant">
                    {snapshot.sha256
                      ? `${snapshot.sha256.slice(0, 16)}… · ${formatBytes(snapshot.sizeBytes ?? 0)}`
                      : (snapshot.reason ?? 'No stored content')}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-sm text-on-surface-variant">
              Code intelligence
            </span>
            {analysis ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="plain">{languageLabel[analysis.language]}</Badge>
                  <Badge tone={analysisStatusTone(analysis.status)}>
                    {analysisStatusLabel[analysis.status]}
                  </Badge>
                  <Badge tone={confidenceTone(analysis.attributionConfidence)}>
                    {confidenceLabel[analysis.attributionConfidence]}
                  </Badge>
                  {analysis.attributionIsManual ? (
                    <Badge tone="tertiary">Manual</Badge>
                  ) : null}
                  <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {analysis.counts.added} added · {analysis.counts.modified} modified ·{' '}
                    {analysis.counts.deleted} deleted
                    {analysis.durationMs !== null ? ` · ${analysis.durationMs} ms` : ''}
                  </span>
                </div>
                {analysis.detail ? (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    {analysis.detail}
                  </span>
                ) : null}
                {analysis.syntaxErrorCount > 0 ? (
                  <span className="font-body text-body-sm text-warning">
                    {analysis.syntaxErrorCount} syntax error node(s) detected.
                  </span>
                ) : null}
                {analysis.importsAdded.length > 0 || analysis.importsRemoved.length > 0 ? (
                  <div className="flex flex-col gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5">
                    {analysis.importsAdded.length > 0 ? (
                      <span className="break-all font-mono text-mono-sm text-success">
                        + {analysis.importsAdded.join(' · ')}
                      </span>
                    ) : null}
                    {analysis.importsRemoved.length > 0 ? (
                      <span className="break-all font-mono text-mono-sm text-error">
                        − {analysis.importsRemoved.join(' · ')}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {analysis.symbols.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    {analysis.symbols.map((symbol) => (
                      <SymbolChangeRow
                        key={symbol.id}
                        symbol={symbol}
                        selected={selectedSymbolId === symbol.id}
                        onSelect={() =>
                          setSelectedSymbolId((current) =>
                            current === symbol.id ? null : symbol.id,
                          )
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    No function, class, or import changes were detected.
                  </span>
                )}
                {selectedSymbol ? <SymbolChangeDetail symbol={selectedSymbol} /> : null}
              </div>
            ) : (
              <span className="font-body text-body-sm text-on-surface-variant">
                This change has not been analyzed yet.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-sm text-on-surface-variant">Before / After</span>
            {data.diff ? (
              <pre className="max-h-72 overflow-auto rounded-sm border border-outline-variant bg-surface-container-lowest p-3 font-mono text-mono-sm leading-relaxed">
                {data.diff.split('\n').map((line, index) => (
                  <span
                    key={`diff-${index}`}
                    className={cx('block whitespace-pre', diffLineTone(line))}
                  >
                    {line === '' ? ' ' : line}
                  </span>
                ))}
              </pre>
            ) : (
              <span className="font-body text-body-sm text-on-surface-variant">
                No verified diff is available for this change.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1 rounded-sm border border-outline-variant bg-surface-container-lowest p-2.5">
            <span className="font-label text-label-sm text-on-surface-variant">Git evidence</span>
            {data.git ? (
              <>
                <span className="font-body text-body-sm text-on-surface">
                  {data.git.tracked ? 'Tracked' : 'Not tracked'} · {data.git.status} ·{' '}
                  {data.git.relativePath}
                </span>
                {data.git.lastCommit ? (
                  <div className="flex flex-col gap-0.5 border-t border-outline-variant pt-1.5">
                    <span className="flex min-w-0 items-center gap-1.5 font-body text-body-sm text-on-surface">
                      <span className="shrink-0 rounded-xs bg-surface-container-high px-1.5 py-0.5 font-mono text-mono-sm">
                        {data.git.lastCommit.shortHash}
                      </span>
                      <span className="truncate" title={data.git.lastCommit.subject}>
                        {data.git.lastCommit.subject}
                      </span>
                    </span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {data.git.lastCommit.author} ·{' '}
                      {formatDateTime(data.git.lastCommit.committedAt)}
                    </span>
                  </div>
                ) : (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    No commit history for this path yet.
                  </span>
                )}
                <span className="font-body text-body-sm text-on-surface-variant">
                  {data.git.note}
                </span>
              </>
            ) : (
              <span className="font-body text-body-sm text-on-surface-variant">
                No Git repository evidence for this path.
              </span>
            )}
          </div>

          <div
            ref={attributionRef}
            className="flex flex-col gap-2 border-t border-outline-variant pt-3"
          >
            <span className="font-label text-label-sm text-on-surface-variant">Attribution</span>
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-haspopup="true"
              onClick={() => setMenuOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 rounded-sm border border-outline-variant bg-surface-container px-2.5 py-1.5 text-left hover:bg-surface-container-high"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Badge tone={confidenceTone(confidence)}>
                  {confidenceLabel[confidence ?? 'unattributed']}
                </Badge>
                <span className="truncate font-body text-body-sm text-on-surface-variant">
                  {promptSequence ? `#${promptSequence}` : 'No prompt linked'}
                  {attribution?.isManual ? ' · Manual' : ''}
                </span>
              </span>
              <ChevronDown
                className={cx(
                  'h-3.5 w-3.5 shrink-0 text-on-surface-variant transition-transform',
                  menuOpen ? 'rotate-180' : undefined,
                )}
                aria-hidden="true"
              />
            </button>

            {menuOpen ? (
              <div className="flex flex-col gap-2 rounded-sm border border-outline-variant bg-surface-container-lowest p-2.5">
                {sessionId ? (
                  <>
                    {needsReview && promptSequence ? (
                      <span className="font-body text-body-sm text-tertiary">
                        Suggested #{promptSequence}
                        {reviewEvidence ? ` · ${reviewEvidence}` : ''} — review and confirm.
                      </span>
                    ) : null}
                    <select
                      value={effectivePromptId}
                      onChange={(event) => setPromptId(event.target.value)}
                      className="w-full rounded-xs border border-outline-variant bg-surface-container px-2.5 py-1.5 font-body text-body-sm text-on-surface"
                      aria-label="Select prompt for manual attribution"
                    >
                      {(prompts ?? []).map((prompt) => (
                        <option key={prompt.id} value={prompt.id}>
                          #{prompt.sequenceNumber} · {prompt.promptText.slice(0, 60)}
                        </option>
                      ))}
                      {(prompts ?? []).length === 0 ? (
                        <option value="">No prompts in this session</option>
                      ) : null}
                    </select>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        className="w-full"
                        disabled={busy || !effectivePromptId}
                        onClick={() => void apply('assign')}
                      >
                        Assign
                      </Button>
                      <Button
                        size="sm"
                        className="w-full"
                        disabled={busy || !effectivePromptId}
                        onClick={() => void apply('mark_manual')}
                      >
                        Mark manual
                      </Button>
                      <Button
                        size="sm"
                        className="w-full"
                        disabled={busy}
                        onClick={() => void apply('mark_unknown')}
                      >
                        Mark unknown
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        className="w-full"
                        disabled={busy}
                        onClick={() => void apply('remove')}
                      >
                        Remove
                      </Button>
                    </div>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      Manual corrections override automatic correlation and are kept as manual
                      review.
                    </span>
                  </>
                ) : (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Manual attribution needs a captured prompt for this change.
                  </span>
                )}
                {actionError ? (
                  <span className="font-body text-body-sm text-error">{actionError}</span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
