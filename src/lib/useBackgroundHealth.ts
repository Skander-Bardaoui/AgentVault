import { useEffect } from 'react';
import { background, unwrap } from './api';
import { useAsync, type AsyncResult } from './useAsync';
import type { BackgroundHealthDto } from '@/types/agentvault';

export function useBackgroundHealth(intervalMs = 10000): AsyncResult<BackgroundHealthDto> {
  const result = useAsync(() => unwrap(background.getHealth()), []);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(reload, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, reload]);

  return result;
}
