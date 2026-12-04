import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { cx } from '@/lib/cx';

interface SearchBarProps {
  id?: string;
  ariaLabel: string;
  placeholder: string;
  shortcut?: string;
  compact?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
  className?: string;
}

export function SearchBar({
  id,
  ariaLabel,
  placeholder,
  shortcut,
  compact = false,
  value,
  onChange,
  onSubmit,
  className,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!shortcut) return;
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [shortcut]);

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(inputRef.current?.value ?? '');
      }}
      className={cx(
        'relative flex items-center rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 transition-colors duration-state-change focus-within:border-primary',
        compact ? 'w-full' : 'w-72',
        className,
      )}
    >
      <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-on-surface-variant" aria-hidden="true" />
      <input
        ref={inputRef}
        id={id}
        type="search"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        className="w-full border-none bg-transparent p-0 font-body text-body-sm text-on-surface placeholder:text-on-surface-variant focus:ring-0"
      />
      {shortcut ? (
        <span className="ml-2 shrink-0 rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 font-mono text-mono-sm text-on-surface-variant">
          {shortcut}
        </span>
      ) : null}
    </form>
  );
}
