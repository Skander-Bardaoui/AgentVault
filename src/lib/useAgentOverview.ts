import { useEffect } from 'react';
import { agentvault, unwrap } from './api';
import { useAsync, type AsyncResult } from './useAsync';
import type { AgentDetectionStatusDto, DetectedAgentDto } from '@/types/agentvault';

export interface AgentOverview {
  status: AgentDetectionStatusDto;
  agents: DetectedAgentDto[];
}

export function useAgentOverview(intervalMs = 6000): AsyncResult<AgentOverview> {
  const result = useAsync(async () => {
    const [status, agents] = await Promise.all([
      unwrap(agentvault.agents.getDetectionStatus()),
      unwrap(agentvault.agents.list()),
    ]);
    return { status, agents };
  }, []);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(reload, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, reload]);

  return result;
}
