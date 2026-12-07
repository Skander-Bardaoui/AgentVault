import { useCallback, useEffect, useRef, useState } from 'react';
import { unwrap, updates } from '@/lib/api';
import type { UpdateStateDto } from '@/types/agentvault';

export interface UpdateStateResult {
  state: UpdateStateDto | null;
  error: string | null;
  busy: boolean;
  check: () => Promise<void>;
  install: () => Promise<void>;
}

export function useUpdateState(): UpdateStateResult {
  const [state, setState] = useState<UpdateStateDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void unwrap(updates.getState())
      .then((next) => {
        if (mounted.current) setState(next);
      })
      .catch((cause: unknown) => {
        if (mounted.current) {
          setError(cause instanceof Error ? cause.message : 'Update status unavailable.');
        }
      });
    const unsubscribe = updates.onState((next) => {
      if (mounted.current) setState(next);
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  const check = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setState(await unwrap(updates.check()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Update check failed.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  const install = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setState(await unwrap(updates.install()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Update install failed.');
      if (mounted.current) setBusy(false);
    }
  }, []);

  return { state, error, busy, check, install };
}
