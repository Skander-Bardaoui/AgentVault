import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';

interface SectionTitleProps {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function SectionTitle({ title, meta, action, className }: SectionTitleProps) {
  return (
    <div className={cx('flex items-center justify-between gap-3', className)}>
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="font-title text-title-md text-on-surface">{title}</h2>
        {meta}
      </div>
      {action}
    </div>
  );
}
