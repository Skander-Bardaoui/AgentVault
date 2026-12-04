import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '@/lib/cx';

interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function Panel({ className, children, ...rest }: PanelProps) {
  return (
    <div
      className={cx('rounded-md border border-outline-variant bg-surface-container', className)}
      {...rest}
    >
      {children}
    </div>
  );
}
