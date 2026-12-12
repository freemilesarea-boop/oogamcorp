import { Badge } from '@/components/ui/badge';
import { STATUS_LABELS, type EffectiveStatus } from './types';

const VARIANT: Record<EffectiveStatus, 'muted' | 'warning' | 'success' | 'outline'> = { DRAFT: 'muted', SCHEDULED: 'warning', OPEN: 'success', CLOSED: 'outline' };

export function StatusBadge({ status }: { status: EffectiveStatus }) {
  return <Badge variant={VARIANT[status]}>{STATUS_LABELS[status]}</Badge>;
}
