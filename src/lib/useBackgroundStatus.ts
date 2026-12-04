import { useEffect } from 'react';
import { background, unwrap } from './api';
import { useAsync, type AsyncResult } from './useAsync';
import type { BackgroundStatusDto } from '@/types/agentvault';

export function useBackgroundStatus(intervalMs = 8000): AsyncResult<BackgroundStatusDto> {
  const result = useAsync(() => unwrap(background.getStatus()), []);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(reload, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, reload]);

  return result;
}
