import { Button } from './Button';

export function LoadingState({ label = 'Loading from the local vault…' }: { label?: string }) {
  return (
    <p
      role="status"
      className="rounded-md border border-outline-variant bg-surface-container p-4 font-body text-body-sm text-on-surface-variant"
    >
      {label}
    </p>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-md border border-error/30 bg-error-container/40 p-4"
    >
      <span className="font-body text-body-sm text-on-error-container">{message}</span>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <p className="rounded-md border border-outline-variant bg-surface-container p-4 font-body text-body-sm text-on-surface-variant">
      {message}
    </p>
  );
}
