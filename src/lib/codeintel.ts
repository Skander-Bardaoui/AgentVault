import type {
  CodeAnalysisStatus,
  CodeChangeType,
  CodeLanguage,
  CodeSymbolKind,
  SymbolAttributionSource,
} from '@/types/agentvault';

export const languageLabel: Record<CodeLanguage, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  python: 'Python',
  php: 'PHP',
  java: 'Java',
  csharp: 'C#',
  go: 'Go',
  rust: 'Rust',
};

export const symbolTypeLabel: Record<CodeSymbolKind, string> = {
  function: 'Function',
  method: 'Method',
  class: 'Class',
  interface: 'Interface',
  type: 'Type',
  enum: 'Enum',
  constructor: 'Constructor',
  other: 'Symbol',
};

export const codeChangeLabel: Record<CodeChangeType, string> = {
  added: 'Added',
  modified: 'Modified',
  deleted: 'Deleted',
};

export const codeChangePrefix: Record<CodeChangeType, string> = {
  added: '+',
  modified: '~',
  deleted: '-',
};

export function codeChangeTone(change: CodeChangeType): 'success' | 'warning' | 'error' {
  if (change === 'added') return 'success';
  if (change === 'deleted') return 'error';
  return 'warning';
}

export const analysisStatusLabel: Record<CodeAnalysisStatus, string> = {
  analyzed: 'Analyzed',
  unchanged: 'Unchanged',
  skipped: 'Skipped',
  unsupported: 'Unsupported',
  error: 'Error',
};

export function analysisStatusTone(
  status: CodeAnalysisStatus,
): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'analyzed') return 'success';
  if (status === 'unchanged') return 'neutral';
  if (status === 'skipped') return 'warning';
  if (status === 'error') return 'error';
  return 'neutral';
}

export const attributionSourceLabel: Record<SymbolAttributionSource, string> = {
  inherited: 'Inherited',
  manual: 'Manual',
  unattributed: 'Unattributed',
  none: 'No attribution',
};

export function lineRange(
  startLine: number | null,
  endLine: number | null,
): string {
  if (startLine === null && endLine === null) return '—';
  if (startLine !== null && endLine !== null) {
    return startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`;
  }
  return startLine !== null ? `L${startLine}` : `L${endLine}`;
}

export const symbolRowTone: Record<
  CodeChangeType,
  { row: string; text: string; label: string }
> = {
  added: {
    row: 'border-success/20 bg-success-container/60',
    text: 'text-on-success-container',
    label: 'text-success',
  },
  modified: {
    row: 'border-warning/20 bg-warning-container/60',
    text: 'text-on-warning-container',
    label: 'text-warning',
  },
  deleted: {
    row: 'border-error/20 bg-error-container/60',
    text: 'text-on-error-container',
    label: 'text-error',
  },
};
