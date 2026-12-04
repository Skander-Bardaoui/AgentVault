import { useEffect } from 'react';
import { agentvault, unwrap } from './api';
import { useAsync, type AsyncResult } from './useAsync';
import type { MonitoringStatusDto } from '@/types/agentvault';

export function useMonitoringStatus(intervalMs = 8000): AsyncResult<MonitoringStatusDto> {
  const result = useAsync(() => unwrap(agentvault.monitoring.getStatus()), []);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(reload, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, reload]);

  return result;
}
