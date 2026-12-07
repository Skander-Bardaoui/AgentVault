import { useCallback, useEffect, useRef, useState } from 'react';
import { IpcError, db, unwrap } from '@/lib/api';
import type { SessionDetailsDto, SessionDeltaDto } from '@/types/agentvault';

const SMALL_SESSION_INTERVAL_MS = 2000;
const LARGE_SESSION_INTERVAL_MS = 5000;
const LARGE_PROMPT_COUNT = 50;
const SLOW_LOAD_MS = 400;

interface LiveState {
  data: SessionDetailsDto | null;
  error: IpcError | null;
  loading: boolean;
}

export interface SessionLiveResult extends LiveState {
  reload: () => void;
}

function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error;
  if (error instanceof Error) return new IpcError('INTERNAL', error.message);
  return new IpcError('INTERNAL', String(error));
}

function mergeDelta(
  previous: SessionDetailsDto | null,
  delta: SessionDeltaDto,
): SessionDetailsDto {
  if (!previous || delta.reset || previous.session.id !== delta.session.id) {
    return { session: delta.session, prompts: delta.prompts };
  }
  const byId = new Map(previous.prompts.map((prompt) => [prompt.id, prompt]));
  for (const prompt of delta.prompts) {
    byId.set(prompt.id, prompt);
  }
  const prompts = [...byId.values()].sort(
    (left, right) => left.sequenceNumber - right.sequenceNumber,
  );
  return { session: delta.session, prompts };
}

/**
 * Keeps a session live by polling only the prompts that changed since the last
 * successful sync. Refreshes never overlap (a tick during an in-flight request
 * is dropped), intervals widen for large or slow sessions, and `reload()`
 * forces a full re-read after out-of-band mutations.
 */
export function useSessionLive(sessionId: string | null | undefined): SessionLiveResult {
  const [state, setState] = useState<LiveState>({
    data: null,
    error: null,
    loading: true,
  });
  const reloadRef = useRef<() => void>(() => {});

  useEffect(() => {
    const id = sessionId ?? '';
    let cancelled = false;
    let timer: number | null = null;
    let inFlight = false;
    let pendingReload = false;
    let cursor: string | null = null;
    let intervalMs = SMALL_SESSION_INTERVAL_MS;
    let data: SessionDetailsDto | null = null;

    setState({ data: null, error: null, loading: true });

    const schedule = () => {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void load(false);
      }, intervalMs);
    };

    const load = async (full: boolean) => {
      if (cancelled) return;
      if (inFlight) {
        if (full) pendingReload = true;
        return;
      }
      inFlight = true;
      const startedAt = performance.now();
      try {
        const delta = await unwrap(db.getSessionDelta(id, full ? null : cursor));
        if (cancelled) return;
        data = mergeDelta(data, delta);
        cursor = delta.syncedAt;
        setState({ data, error: null, loading: false });
        const elapsed = performance.now() - startedAt;
        intervalMs =
          data.prompts.length >= LARGE_PROMPT_COUNT || elapsed >= SLOW_LOAD_MS
            ? LARGE_SESSION_INTERVAL_MS
            : SMALL_SESSION_INTERVAL_MS;
      } catch (error) {
        if (cancelled) return;
        // Background failures keep the last good view; only a failed first
        // load surfaces an error state.
        setState((previous) =>
          previous.data
            ? { ...previous, loading: false }
            : { data: null, error: toIpcError(error), loading: false },
        );
      } finally {
        if (!cancelled) {
          inFlight = false;
          if (pendingReload) {
            pendingReload = false;
            void load(true);
          } else {
            schedule();
          }
        }
      }
    };

    reloadRef.current = () => {
      if (cancelled) return;
      cursor = null;
      if (inFlight) {
        pendingReload = true;
        return;
      }
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      void load(true);
    };

    void load(true);

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [sessionId]);

  const reload = useCallback(() => reloadRef.current(), []);

  return { ...state, reload };
}
