'use client';
import {
  ChevronRight, Code2, Heading1, Heading2, Heading3, List, ListChecks, ListOrdered, Megaphone, Quote, Type, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { COLOR_LABELS, DOC_COLORS, type DocColor } from '../extensions/colors';
import type { TurnInto } from '../extensions/block-utils';

/** 전환(turn into) 대상 */
export const TURN_INTO_OPTIONS: { key: TurnInto; label: string; icon: LucideIcon }[] = [
  { key: 'text', label: '텍스트', icon: Type },
  { key: 'h1', label: '제목 1', icon: Heading1 },
  { key: 'h2', label: '제목 2', icon: Heading2 },
  { key: 'h3', label: '제목 3', icon: Heading3 },
  { key: 'bullet', label: '글머리 기호 목록', icon: List },
  { key: 'ordered', label: '번호 목록', icon: ListOrdered },
  { key: 'task', label: '체크리스트', icon: ListChecks },
  { key: 'toggle', label: '토글', icon: ChevronRight },
  { key: 'toggle1', label: '토글 제목 1 (크게)', icon: ChevronRight },
  { key: 'toggle2', label: '토글 제목 2 (중간)', icon: ChevronRight },
  { key: 'toggle3', label: '토글 제목 3 (작게)', icon: ChevronRight },
  { key: 'quote', label: '인용', icon: Quote },
  { key: 'callout', label: '콜아웃', icon: Megaphone },
  { key: 'code', label: '코드', icon: Code2 },
];

export function TurnIntoList({ onPick, current }: { onPick: (t: TurnInto) => void; current?: TurnInto | null }) {
  return (
    <div role="menu" aria-label="블록 전환" className="flex flex-col py-1">
      {TURN_INTO_OPTIONS.map((o) => (
        <button
          key={o.key}
          type="button"
          role="menuitem"
          data-turn-into={o.key}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(o.key)}
          className={cn('flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted', current === o.key && 'font-semibold')}
        >
          <o.icon className="size-4 text-muted-foreground" />
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 글자색/배경색 팔레트. kind=text 면 글자색 견본, bg 면 배경 견본 */
export function ColorGrid({ kind, value, onPick, label }: { kind: 'text' | 'bg'; value: DocColor | null; onPick: (c: DocColor | null) => void; label: string }) {
  const all: (DocColor | null)[] = [null, ...DOC_COLORS];
  return (
    <div className="px-1 py-1">
      <p className="px-1 pb-1 text-[11px] font-medium text-muted-foreground">{label}</p>
      <div className="grid grid-cols-5 gap-1" role="group" aria-label={label}>
        {all.map((c) => (
          <button
            key={c ?? 'default'}
            type="button"
            title={`${COLOR_LABELS[c ?? 'default']} ${kind === 'text' ? '글자' : '배경'}`}
            aria-label={`${COLOR_LABELS[c ?? 'default']} ${kind === 'text' ? '글자색' : '배경색'}`}
            aria-pressed={value === c}
            data-color-swatch={`${kind}-${c ?? 'default'}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
            className={cn('doc-swatch flex size-7 items-center justify-center rounded border border-border text-sm font-semibold', value === c && 'ring-2 ring-foreground')}
            data-kind={kind}
            data-c={c ?? 'default'}
          >
            A
          </button>
        ))}
      </div>
    </div>
  );
}
