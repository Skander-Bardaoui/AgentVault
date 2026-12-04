import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '@/lib/cx';

type ButtonVariant = 'default' | 'primary' | 'destructive';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  children: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  default:
    'bg-surface-container-high text-on-surface border border-outline-variant hover:bg-surface-container-highest',
  primary:
    'bg-primary-container text-on-primary-container border border-primary-container hover:bg-primary hover:text-on-primary',
  destructive:
    'bg-error-container text-on-error-container border border-error/30 hover:bg-error hover:text-on-error',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1 rounded-xs text-label-sm',
  md: 'px-3 py-1.5 rounded-sm text-label-md',
};

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 font-label whitespace-nowrap transition-colors duration-state-change disabled:cursor-not-allowed disabled:opacity-50',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...rest}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}
