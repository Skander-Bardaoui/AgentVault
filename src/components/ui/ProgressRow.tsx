import { cx } from '@/lib/cx';

interface ProgressRowProps {
  name: string;
  sessions: number;
  percent: number;
  dotTone: 'success' | 'warning';
  barTone: string;
}

export function ProgressRow({ name, sessions, percent, dotTone, barTone }: ProgressRowProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={cx(
              'h-2 w-2 shrink-0 rounded-full',
              dotTone === 'warning' ? 'bg-warning' : 'bg-success',
            )}
          />
          <span className="font-label text-label-md text-on-surface">{name}</span>
        </div>
        <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
          {sessions} sessions · {percent}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-lowest">
        <div className={cx('h-full rounded-full', barTone)} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
