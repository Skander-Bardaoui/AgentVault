import { Badge } from './Badge';

type Operation = 'Created' | 'Modified' | 'Deleted' | 'Renamed';

const toneByOperation = {
  Created: 'success',
  Modified: 'warning',
  Deleted: 'error',
  Renamed: 'tertiary',
} as const;

export function OperationBadge({ operation }: { operation: Operation }) {
  return <Badge tone={toneByOperation[operation]}>{operation}</Badge>;
}
