import { Badge } from './Badge';
import { sessionStatusLabel } from '@/lib/labels';
import type { SessionStatus } from '@/types/agentvault';

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  if (status === 'active') {
    return (
      <Badge tone="success" dot>
        Active
      </Badge>
    );
  }
  return <Badge tone="neutral">{sessionStatusLabel[status]}</Badge>;
}
