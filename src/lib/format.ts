const numberFormatter = new Intl.NumberFormat('en-US');
const clockFormatter = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});
const shortDateWithYearFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes < 60) return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

export function formatClock(iso: string | null): string {
  if (!iso) return '—';
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '—';
  return clockFormatter.format(timestamp);
}

export function formatRelativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return 'Never';
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '—';

  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remainder = minutes % 60;
    return remainder > 0 ? `${hours}h ${remainder}m ago` : `${hours}h ago`;
  }
  if (hours < 48) return 'Yesterday';

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;

  const date = new Date(timestamp);
  const thisYear = new Date(now).getFullYear();
  return (thisYear === date.getFullYear() ? shortDateFormatter : shortDateWithYearFormatter).format(
    date,
  );
}

export function formatSessionWindow(
  startedAt: string,
  endedAt: string | null,
  status: 'active' | 'idle' | 'completed',
): string {
  const start = formatClock(startedAt);
  if (status === 'active') return `${start} — Active`;
  if (endedAt) return `${start} — ${formatClock(endedAt)}`;
  return `${start} — Open`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatDelta(counts: {
  added: number;
  modified: number;
  deleted: number;
}): string {
  if (counts.added === 0 && counts.deleted === 0 && counts.modified === 0) {
    return '—';
  }
  if (counts.added === 0 && counts.deleted === 0 && counts.modified > 0) {
    return `~${counts.modified} modified`;
  }
  return `+${counts.added} / -${counts.deleted}`;
}

export function basename(path: string | null): string {
  if (!path) return '—';
  const segments = path.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) ?? path;
}

export function relativeTo(path: string, root: string | null): string {
  if (!root) return path;
  const normalizedRoot = root.replace(/[\\/]+$/, '');
  if (path.toLowerCase().startsWith(normalizedRoot.toLowerCase())) {
    const relative = path.slice(normalizedRoot.length).replace(/^[\\/]+/, '');
    return relative.length > 0 ? relative : path;
  }
  return path;
}

export function promptTitle(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return 'Untitled prompt';
  return firstLine.length > 90 ? `${firstLine.slice(0, 90)}…` : firstLine;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '—';
  return `${shortDateWithYearFormatter.format(timestamp)} ${clockFormatter.format(timestamp)}`;
}
