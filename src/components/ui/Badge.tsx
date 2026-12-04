import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';

type BadgeTone =
  | 'success'
  | 'warning'
  | 'error'
  | 'neutral'
  | 'plain'
  | 'secondary'
  | 'tertiary';

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}

const toneClasses: Record<BadgeTone, string> = {
  success: 'bg-success-container text-on-success-container border border-success/20',
  warning: 'bg-warning-container text-on-warning-container border border-warning/20',
  error: 'bg-error-container text-on-error-container border border-error/20',
  neutral: 'bg-surface-container-high text-on-surface-variant border border-outline-variant',
  plain: 'bg-surface-container-high text-on-surface border border-outline-variant',
  secondary: 'bg-secondary-container text-on-secondary-container border border-transparent',
  tertiary: 'bg-tertiary-container text-on-tertiary-container border border-transparent',
};

export function Badge({ tone = 'neutral', dot = false, className, children }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-xs px-2 py-0.5 font-label text-label-sm',
        toneClasses[tone],
        className,
      )}
    >
      {dot ? (
        <span
          className={cx(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            tone === 'warning'
              ? 'bg-warning'
              : tone === 'error'
                ? 'bg-error'
                : tone === 'neutral'
                  ? 'bg-on-surface-variant'
                  : 'bg-success',
          )}
        />
      ) : null}
      {children}
    </span>
  );
}
