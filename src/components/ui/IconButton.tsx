import type { ButtonHTMLAttributes } from 'react';
import { cx } from '@/lib/cx';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  label: string;
}

export function IconButton({ active = false, label, className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cx(
        'inline-flex h-8 w-8 items-center justify-center rounded-sm border transition-colors duration-state-change',
        active
          ? 'border-outline-variant bg-surface-container-high text-primary'
          : 'border-outline-variant bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
