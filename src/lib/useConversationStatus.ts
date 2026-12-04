import { useEffect } from 'react';
import { conversation, unwrap } from './api';
import { useAsync, type AsyncResult } from './useAsync';
import type { ConversationCaptureStatusDto } from '@/types/agentvault';

export function useConversationStatus(
  intervalMs = 5000,
): AsyncResult<ConversationCaptureStatusDto> {
  const result = useAsync(() => unwrap(conversation.getStatus()), []);
  const { reload } = result;

  useEffect(() => {
    const timer = window.setInterval(reload, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, reload]);

  return result;
}
