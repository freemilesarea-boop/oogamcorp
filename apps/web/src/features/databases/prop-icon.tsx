import { AlignLeft, Calendar, CheckSquare, ChevronDownCircle, CircleDot, Clock, Fingerprint, Hash, Link2, List, Mail, Paperclip, Phone, Sigma, Type, User, UserCheck, ArrowUpRight } from 'lucide-react';
import type { PropType } from './types';

const ICONS: Record<PropType, typeof Type> = {
  TITLE: Type, TEXT: AlignLeft, NUMBER: Hash, SELECT: ChevronDownCircle, MULTI_SELECT: List, DATE: Calendar, CHECKBOX: CheckSquare,
  PERSON: User, URL: Link2, FILE: Paperclip, RELATION: ArrowUpRight, FORMULA: Sigma, ROLLUP: Sigma,
  STATUS: CircleDot, CREATED_TIME: Clock, LAST_EDITED_TIME: Clock, CREATED_BY: User, LAST_EDITED_BY: UserCheck, EMAIL: Mail, PHONE: Phone, UNIQUE_ID: Fingerprint,
};

export function PropIcon({ type, className = 'size-3.5' }: { type: PropType; className?: string }) {
  const Icon = ICONS[type] ?? Type;
  return <Icon className={className} aria-hidden />;
}
