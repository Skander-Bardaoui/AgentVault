import { Badge } from '@/components/ui/Badge';
import { cx } from '@/lib/cx';
import {
  attributionSourceLabel,
  codeChangeLabel,
  codeChangePrefix,
  codeChangeTone,
  languageLabel,
  lineRange,
  symbolRowTone,
  symbolTypeLabel,
} from '@/lib/codeintel';
import { confidenceLabel, confidenceTone, evidenceLabel } from '@/lib/correlation';
import type { CodeSymbolChangeDto } from '@/types/agentvault';

export function SymbolChangeRow({
  symbol,
  selected,
  onSelect,
}: {
  symbol: CodeSymbolChangeDto;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const tone = symbolRowTone[symbol.changeType];
  const content = (
    <>
      <span className={cx('min-w-0 truncate font-mono text-mono-sm', tone.text)}>
        {codeChangePrefix[symbol.changeType]} {symbol.symbolName}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="font-label text-label-sm text-on-surface-variant">
          {symbolTypeLabel[symbol.symbolType]}
        </span>
        <span className={cx('font-label text-label-sm', tone.label)}>
          {codeChangeLabel[symbol.changeType]}
        </span>
      </span>
    </>
  );
  const className = cx(
    'flex w-full min-w-0 items-center justify-between gap-2 rounded-xs border px-2.5 py-1 text-left',
    tone.row,
    selected && 'ring-1 ring-primary/60',
    onSelect && 'hover:brightness-110',
  );
  if (!onSelect) {
    return <div className={className}>{content}</div>;
  }
  return (
    <button type="button" onClick={onSelect} className={className}>
      {content}
    </button>
  );
}

function CodeBlock({ title, code }: { title: string; code: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-label text-label-sm text-on-surface-variant">{title}</span>
      <pre className="max-h-64 overflow-auto rounded-xs border border-outline-variant bg-surface-container-lowest p-2.5 font-mono text-mono-sm leading-relaxed text-on-surface">
        {code ?? '—'}
      </pre>
    </div>
  );
}

export function SymbolChangeDetail({ symbol }: { symbol: CodeSymbolChangeDto }) {
  const added = symbol.changeType === 'added';
  return (
    <div className="flex flex-col gap-3 rounded-sm border border-outline-variant bg-surface-container-low p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-all font-mono text-body-md text-on-surface">
              {symbol.symbolName}
            </span>
            <Badge tone={codeChangeTone(symbol.changeType)}>
              {codeChangeLabel[symbol.changeType]}
            </Badge>
            <Badge tone="plain">{symbolTypeLabel[symbol.symbolType]}</Badge>
            <Badge tone="neutral">{languageLabel[symbol.language]}</Badge>
          </div>
          {symbol.parentSymbol ? (
            <span className="font-body text-body-sm text-on-surface-variant">
              Nested in <span className="font-mono">{symbol.parentSymbol}</span>
            </span>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={confidenceTone(symbol.attributionConfidence)}>
            {confidenceLabel[symbol.attributionConfidence]}
          </Badge>
          <span className="font-mono text-mono-sm text-on-surface-variant">
            {attributionSourceLabel[symbol.attributionSource]}
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 font-body text-body-sm">
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Previous lines</dt>
          <dd className="font-mono text-mono-sm tabular-nums text-on-surface">
            {lineRange(symbol.oldStartLine, symbol.oldEndLine)}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Updated lines</dt>
          <dd className="font-mono text-mono-sm tabular-nums text-on-surface">
            {lineRange(symbol.newStartLine, symbol.newEndLine)}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Prompt</dt>
          <dd className="truncate text-on-surface">
            {symbol.promptSequenceNumber !== null
              ? `#${symbol.promptSequenceNumber}`
              : 'Not attributed'}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Session</dt>
          <dd className="truncate text-on-surface">{symbol.sessionTitle ?? 'Not linked'}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Agent</dt>
          <dd className="truncate text-on-surface">{symbol.agentName ?? 'Unknown'}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-label text-label-sm text-on-surface-variant">Detected</dt>
          <dd className="font-mono text-mono-sm tabular-nums text-on-surface">
            {symbol.analyzedAt}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-1.5">
        {symbol.signatureChanged ? <Badge tone="warning">Signature changed</Badge> : null}
        {symbol.bodyChanged ? <Badge tone="warning">Body changed</Badge> : null}
        {symbol.evidenceSources.map((source) => (
          <Badge key={source} tone="neutral">
            {evidenceLabel[source]}
          </Badge>
        ))}
      </div>

      {symbol.oldSignature || symbol.newSignature ? (
        <div className="grid grid-cols-2 gap-2">
          <CodeBlock title="Previous signature" code={symbol.oldSignature} />
          <CodeBlock title="Updated signature" code={symbol.newSignature} />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <CodeBlock title="Previous implementation" code={symbol.oldCode} />
        <CodeBlock title={added ? 'Added implementation' : 'Updated implementation'} code={symbol.newCode} />
      </div>
    </div>
  );
}
