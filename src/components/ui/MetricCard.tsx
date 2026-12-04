import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { Panel } from './Panel';

type HintTone = 'success' | 'warning' | 'muted';

interface MetricCardProps {
  label: string;
  value: string;
  hint: string;
  hintTone: HintTone;
  icon: ReactNode;
}

const hintToneClasses: Record<HintTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  muted: 'text-on-surface-variant',
};

export function MetricCard({ label, value, hint, hintTone, icon }: MetricCardProps) {
  return (
    <Panel className="flex h-full flex-col justify-between gap-3 p-4">
      <header className="flex items-center justify-between">
        <h2 className="font-label text-label-md text-on-surface-variant">{label}</h2>
        <span className="text-on-surface-variant">{icon}</span>
      </header>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-headline text-headline-lg tabular-nums text-on-surface">{value}</p>
        <span className={cx('font-mono text-mono-sm tabular-nums', hintToneClasses[hintTone])}>
          {hint}
        </span>
      </div>
    </Panel>
  );
}
