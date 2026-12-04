import { useCallback, useEffect, useRef, useState } from 'react';
import { IpcError } from '@/lib/api';

interface AsyncState<T> {
  data: T | null;
  error: IpcError | null;
  loading: boolean;
}

export interface AsyncResult<T> extends AsyncState<T> {
  reload: () => void;
}

function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error;
  if (error instanceof Error) return new IpcError('INTERNAL', error.message);
  return new IpcError('INTERNAL', String(error));
}

export function useAsync<T>(loader: () => Promise<T>, deps: readonly unknown[] = []): AsyncResult<T> {
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const depsKey = JSON.stringify(deps);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    error: null,
    loading: true,
  });

  useEffect(() => {
    let cancelled = false;
    setState((previous) => ({ ...previous, loading: true, error: null }));

    loaderRef.current().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (!cancelled) {
          setState((previous) => ({
            data: previous.data,
            error: toIpcError(error),
            loading: false,
          }));
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [depsKey, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);

  return { ...state, reload };
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
