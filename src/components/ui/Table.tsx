import type { ReactNode, ThHTMLAttributes, TdHTMLAttributes } from 'react';
import { cx } from '@/lib/cx';

type Density = 'default' | 'compact';

const headerPadding: Record<Density, string> = {
  default: 'px-4 py-2.5',
  compact: 'px-3 py-2',
};

const cellPadding: Record<Density, string> = {
  default: 'px-4 py-2.5',
  compact: 'px-3 py-2',
};

export function TableCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        'w-full overflow-x-auto rounded-md border border-outline-variant bg-surface-container',
        className,
      )}
    >
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  );
}

export function TableHead({ children }: { children: ReactNode }) {
  return <thead>{children}</thead>;
}

export function TableHeadRow({ children }: { children: ReactNode }) {
  return (
    <tr className="border-b border-outline-variant bg-surface-container-low">{children}</tr>
  );
}

export function TableBody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-outline-variant">{children}</tbody>;
}

export function TableRow({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <tr
      className={cx(
        'transition-colors duration-state-change hover:bg-surface-container-high',
        className,
      )}
    >
      {children}
    </tr>
  );
}

interface TableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  density?: Density;
  align?: 'left' | 'right';
}

export function TableHeaderCell({
  density = 'default',
  align = 'left',
  className,
  children,
  ...rest
}: TableHeaderCellProps) {
  return (
    <th
      scope="col"
      className={cx(
        headerPadding[density],
        align === 'right' && 'text-right',
        className,
      )}
      {...rest}
    >
      <span
        className={cx(
          'font-label text-on-surface-variant',
          density === 'compact' ? 'text-label-sm' : 'text-label-md',
        )}
      >
        {children}
      </span>
    </th>
  );
}

interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  density?: Density;
}

export function TableCell({ density = 'default', className, children, ...rest }: TableCellProps) {
  return (
    <td className={cx(cellPadding[density], className)} {...rest}>
      {children}
    </td>
  );
}
