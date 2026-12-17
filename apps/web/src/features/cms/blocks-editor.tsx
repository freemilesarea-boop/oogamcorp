'use client';
import { resolveCmsVideo, type CmsBlockType } from '@oogam/shared';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Eye, EyeOff, GripVertical, LayoutTemplate, Plus, Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  BLOCK_DESCRIPTIONS, BLOCK_FIELDS, blockSummary, canMove, CMS_BLOCK_LABELS, CMS_BLOCK_TYPES, CMS_MAX_BLOCKS, createBlock, duplicateBlock, fromRows,
  HEADER_FIELDS, LAYOUT_FIELDS, moveItem, moveRow, moveRowTo, pageParts, toRows, type BlockField, type Row,
} from './block-defs';
import { ImageField } from './cms-widgets';
import { GalleryField, type GalleryItem } from './gallery-field';
import { HtmlField } from './html-field';
import { MarkdownEditor } from './markdown-editor';

type Obj = Record<string, unknown>;

/** 블록 필드 하나 */
function BlockFieldEditor({ f, value, onChange, path, disabled }: { f: BlockField; value: unknown; onChange: (v: unknown) => void; path: string; disabled?: boolean }) {
  const id = `blk-${path}`;
  switch (f.kind) {
    case 'image':
      return <ImageField id={id} label={f.label} hint={f.hint} disabled={disabled} value={(value as string) ?? ''} onChange={onChange} />;
    case 'images':
      return <GalleryField id={id} label={f.label} hint={f.hint} max={f.max} disabled={disabled} value={(value as GalleryItem[]) ?? []} onChange={onChange} />;
    case 'bool':
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-foreground" disabled={disabled} checked={value === undefined ? !!f.defaultOn : value === true} onChange={(e) => onChange(e.target.checked)} />
          {f.label}
        </label>
      );
    case 'select':
      return (
        <Field label={f.label} htmlFor={id} hint={f.hint}>
          <NativeSelect id={id} disabled={disabled} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">기본</option>
            {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </NativeSelect>
        </Field>
      );
    case 'number':
      return (
        <Field label={f.label} htmlFor={id} hint={f.hint}>
          <NativeSelect id={id} disabled={disabled} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">기본</option>
            {Array.from({ length: f.max - f.min + 1 }, (_, i) => f.min + i).map((n) => <option key={n} value={n}>{n}</option>)}
          </NativeSelect>
        </Field>
      );
    case 'html':
      // 여러 값(html·htmlUrl·htmlName·htmlBytes)을 함께 바꾸므로 FieldGroup 에서 직접 그린다
      return null;
    case 'px':
      return (
        <Field label={f.label} htmlFor={id} hint={f.hint}>
          <Input
            id={id} type="number" inputMode="numeric" min={f.min} max={f.max} step={10} disabled={disabled} placeholder="예: 600"
            value={typeof value === 'number' ? String(value) : ''}
            onChange={(e) => {
              const n = Number.parseInt(e.target.value, 10);
              onChange(Number.isFinite(n) ? n : undefined);
            }}
            onBlur={(e) => {
              const n = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(n)) onChange(Math.min(f.max, Math.max(f.min, n)));
            }}
          />
        </Field>
      );
    case 'video': {
      const v = typeof value === 'string' ? value : '';
      const ok = !v || !!resolveCmsVideo(v);
      return (
        <Field label={f.label} htmlFor={id} hint={ok ? f.hint : 'YouTube 또는 Vimeo 영상 주소가 아닙니다.'}>
          <Input id={id} type="url" placeholder="https://www.youtube.com/watch?v=…" disabled={disabled} aria-invalid={!ok} value={v} onChange={(e) => onChange(e.target.value)} />
        </Field>
      );
    }
    case 'text':
    case 'link':
      return (
        <Field label={f.label} htmlFor={id} hint={f.kind === 'link' ? (f.hint ?? '/로 시작하는 내부 경로 또는 https:// 주소') : f.hint}>
          <Input id={id} disabled={disabled} maxLength={f.kind === 'text' ? f.max : 1000} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
        </Field>
      );
    case 'textarea':
    case 'markdown':
      return (
        <Field label={f.label} htmlFor={id} hint={f.hint ?? (f.kind === 'markdown' ? '# 제목, - 목록, **굵게**, [링크](https://...) 지원' : undefined)}>
          {f.kind === 'markdown'
            ? <MarkdownEditor id={id} disabled={disabled} rows={8} maxLength={f.max} value={(value as string) ?? ''} onChange={onChange} />
            : <Textarea id={id} disabled={disabled} rows={3} maxLength={f.max} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />}
        </Field>
      );
    case 'items': {
      const arr = Array.isArray(value) ? (value as Obj[]) : [];
      return (
        <fieldset className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium">{f.label} <span className="text-xs font-normal text-muted-foreground">({arr.length}/{f.max})</span></legend>
          {arr.map((item, i) => (
            <div key={i} className="space-y-3 rounded-md bg-muted/50 p-3" data-testid={`${id}-item`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">{f.itemLabel} {i + 1}</span>
                {!disabled && (
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${f.itemLabel} ${i + 1} 위로`} disabled={i === 0} onClick={() => onChange(moveItem(arr, i, i - 1))}><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${f.itemLabel} ${i + 1} 아래로`} disabled={i === arr.length - 1} onClick={() => onChange(moveItem(arr, i, i + 1))}><ArrowDown /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${f.itemLabel} ${i + 1} 복제`} disabled={arr.length >= f.max} onClick={() => onChange([...arr.slice(0, i + 1), structuredClone(item), ...arr.slice(i + 1)])}><Copy /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${f.itemLabel} ${i + 1} 삭제`} onClick={() => onChange(arr.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </div>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {f.fields.map((sf) => (
                  <div key={sf.name} className={cn((sf.kind === 'textarea' || sf.kind === 'image' || sf.kind === 'markdown') && 'sm:col-span-2')}>
                    <BlockFieldEditor f={sf} path={`${path}.${i}.${sf.name}`} disabled={disabled} value={item[sf.name]} onChange={(v) => onChange(arr.map((x, j) => (j === i ? { ...x, [sf.name]: v } : x)))} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!disabled && arr.length < f.max && (
            <Button type="button" variant="outline" size="sm" onClick={() => onChange([...arr, {}])}><Plus /> {f.itemLabel} 추가</Button>
          )}
        </fieldset>
      );
    }
  }
}

function FieldGroup({ fields, block, onPatch, onPatchMany, path, disabled, columns }: { fields: BlockField[]; block: Obj; onPatch: (k: string, v: unknown) => void; onPatchMany?: (o: Obj) => void; path: string; disabled?: boolean; columns?: boolean }) {
  return (
    <div className={cn('grid gap-3', columns && 'sm:grid-cols-2')}>
      {fields.map((f) => (
        <div key={f.name} className={cn(columns && ['images', 'items', 'markdown', 'textarea', 'image', 'html'].includes(f.kind) && 'sm:col-span-2')}>
          {f.kind === 'html' ? (
            <HtmlField
              id={`blk-${path}.${f.name}`} label={f.label} hint={f.hint} disabled={disabled}
              value={{ html: block.html as string | undefined, htmlUrl: block.htmlUrl as string | undefined, htmlName: block.htmlName as string | undefined, htmlBytes: block.htmlBytes as number | undefined }}
              onChange={(v) => (onPatchMany ? onPatchMany(v as Obj) : onPatch('html', v.html))}
            />
          ) : (
            <BlockFieldEditor f={f} value={block[f.name]} onChange={(v) => onPatch(f.name, v)} path={`${path}.${f.name}`} disabled={disabled} />
          )}
        </div>
      ))}
    </div>
  );
}

/** 블록 한 개 편집 (종류별 필드 + 머리말 + 레이아웃) */
function BlockEditor({ block, onChange, disabled, placementSelect }: { block: Obj; onChange: (b: Obj) => void; disabled?: boolean; placementSelect?: React.ReactNode }) {
  const type = block.type as CmsBlockType;
  const patch = (k: string, v: unknown) => onChange({ ...block, [k]: v });
  const patchMany = (o: Obj) => onChange({ ...block, ...o });
  const path = block.id as string;
  return (
    <div className="space-y-5 border-t border-border p-3 sm:p-4">
      {placementSelect}
      <section className="space-y-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">내용</h4>
        <FieldGroup fields={BLOCK_FIELDS[type] ?? []} block={block} onPatch={patch} onPatchMany={patchMany} path={path} disabled={disabled} columns />
      </section>
      {type !== 'spacer' && (
        <details className="group rounded-md border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">제목·소개 문구</summary>
          <div className="border-t border-border p-3"><FieldGroup fields={HEADER_FIELDS} block={block} onPatch={patch} path={`${path}.h`} disabled={disabled} columns /></div>
        </details>
      )}
      <details className="group rounded-md border border-border">
        <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">배경·너비·여백</summary>
        <div className="border-t border-border p-3"><FieldGroup fields={type === 'spacer' ? LAYOUT_FIELDS.filter((f) => f.name === 'bg' || f.name === 'anchor') : LAYOUT_FIELDS} block={block} onPatch={patch} path={`${path}.l`} disabled={disabled} columns /></div>
      </details>
    </div>
  );
}

/** 블록 추가 팔레트 */
function BlockPalette({ open, onOpenChange, onPick, where }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (t: CmsBlockType) => void; where?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>블록 추가</DialogTitle>
          <DialogDescription>{where ? `추가 위치: ${where}. ` : ''}추가한 뒤 위·아래로 옮기거나 끌어서 위치를 바꿀 수 있습니다.</DialogDescription>
        </DialogHeader>
        <ul className="grid max-h-[65vh] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
          {CMS_BLOCK_TYPES.map((t) => (
            <li key={t}>
              <button
                type="button"
                onClick={() => { onPick(t); onOpenChange(false); }}
                className="flex h-full w-full flex-col items-start gap-1 rounded-md border border-border p-3 text-left transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="text-sm font-semibold">{CMS_BLOCK_LABELS[t]}</span>
                <span className="text-xs text-muted-foreground">{BLOCK_DESCRIPTIONS[t]}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 페이지 구성 편집기 — 기본 구성 요소(고정·홈은 이동 가능)와 사용자 블록을 한 목록에서 배치한다.
 * 블록: 추가·복제·삭제·숨김·위/아래·끌어서 이동. 다른 페이지에서는 기본 요소 사이 위치가 곧 블록 위치(placement).
 */
export function PageBuilder({ pageKey, content, onChange, disabled }: { pageKey: string; content: Obj; onChange: (c: Obj) => void; disabled?: boolean }) {
  const rows = useMemo(() => toRows(pageKey, content), [pageKey, content]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [palette, setPalette] = useState<{ at: number; label?: string } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const blockCount = rows.filter((r) => r.kind === 'block').length;
  const ids = rows.flatMap((r) => (r.kind === 'block' ? [r.block.id as string] : []));
  const parts = pageParts(pageKey);
  const isHome = pageKey === 'home';

  const commit = (next: Row[]) => onChange(fromRows(pageKey, next, content));
  const setBlock = (i: number, b: Obj) => commit(rows.map((r, j) => (j === i ? { kind: 'block', block: b } : r)));
  const toggleOpen = (id: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const insert = (type: CmsBlockType, at: number) => {
    const block = createBlock(type, pageKey, ids);
    const next = [...rows];
    next.splice(at, 0, { kind: 'block', block });
    commit(next);
    setOpen((s) => new Set(s).add(block.id as string));
  };
  /** 기본 요소 i 다음 슬롯의 끝 위치 */
  const slotEnd = (partIndex: number) => {
    let j = partIndex + 1;
    while (j < rows.length && rows[j].kind === 'block') j++;
    return j;
  };
  /** 블록을 다른 위치(슬롯)로 — 해당 기본 요소 바로 다음 블록들의 끝으로 옮긴다 */
  const moveToSlot = (i: number, partKey: string) => {
    const without = rows.filter((_, j) => j !== i);
    const pi = without.findIndex((r) => r.kind === 'part' && r.key === partKey);
    if (pi < 0) return;
    let j = pi + 1;
    while (j < without.length && without[j].kind === 'block') j++;
    without.splice(j, 0, rows[i]);
    commit(without);
  };
  const partOf = (i: number) => {
    for (let j = i; j >= 0; j--) if (rows[j].kind === 'part') return (rows[j] as Extract<Row, { kind: 'part' }>).key;
    return parts[0]?.key;
  };

  const full = blockCount >= CMS_MAX_BLOCKS;

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3 sm:p-4" data-testid="page-builder">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold"><LayoutTemplate className="size-4" /> 페이지 구성 (블록·위치)</legend>
      <p className="text-xs text-muted-foreground">
        {isHome
          ? '기본 섹션과 직접 만든 블록을 한 목록에서 순서·표시 여부를 정합니다. 숨긴 항목은 공개 사이트에 나오지 않습니다.'
          : '회색 줄은 페이지 기본 구성입니다. 눈 모양으로 기본 구성을 숨길 수 있고, 블록은 원하는 기본 구성 사이로 옮겨 위치를 정하세요.'}
        {' '}블록 {blockCount}/{CMS_MAX_BLOCKS}
      </p>
      <ol className="space-y-2">
        {rows.map((r, i) => {
          const dropProps = {
            onDragOver: (e: React.DragEvent) => { if (drag !== null) e.preventDefault(); },
            onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag !== null) commit(moveRowTo(pageKey, rows, drag, i)); setDrag(null); },
          };
          if (r.kind === 'part') {
            return (
              <li
                key={`part-${r.key}`} {...dropProps}
                draggable={!disabled && r.movable}
                onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                data-testid={`part-${r.key}`}
                className={cn('flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border bg-muted/60 px-3 py-2 text-sm', !r.visible && 'text-muted-foreground', drag === i && 'opacity-50')}
              >
                {r.movable && !disabled && <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />}
                <Badge variant="muted">기본</Badge>
                <span className={cn('min-w-0 flex-1', !r.visible && 'line-through')}>{r.label}</span>
                {!disabled && r.movable && (
                  <>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${r.label} 위로`} disabled={!canMove(pageKey, rows, i, -1)} onClick={() => commit(moveRow(pageKey, rows, i, -1))}><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${r.label} 아래로`} disabled={!canMove(pageKey, rows, i, 1)} onClick={() => commit(moveRow(pageKey, rows, i, 1))}><ArrowDown /></Button>
                  </>
                )}
                {!disabled && (
                  <Button type="button" variant="ghost" size="icon-sm" aria-pressed={r.visible} aria-label={`${r.label} ${r.visible ? '숨기기' : '표시'}`} onClick={() => commit(rows.map((x, j) => (j === i && x.kind === 'part' ? { ...x, visible: !x.visible } : x)))}>
                    {r.visible ? <Eye /> : <EyeOff />}
                  </Button>
                )}
                {!r.visible && <Badge variant="muted">숨김</Badge>}
                {!disabled && !isHome && !full && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setPalette({ at: slotEnd(i), label: `${r.label} 다음` })}>
                    <Plus /> 여기에 블록
                  </Button>
                )}
              </li>
            );
          }
          const b = r.block;
          const id = b.id as string;
          const hidden = b.visible === false;
          const expanded = open.has(id);
          const title = CMS_BLOCK_LABELS[b.type as CmsBlockType] ?? String(b.type);
          const summary = blockSummary(b);
          return (
            <li
              key={`block-${id}`} {...dropProps}
              data-testid="builder-block" data-block-id={id} data-block-type={String(b.type)}
              className={cn('overflow-hidden rounded-md border border-border bg-background', !isHome && 'ml-3 sm:ml-6', drag === i && 'opacity-50')}
            >
              <div
                className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 sm:px-3"
                draggable={!disabled}
                onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => setDrag(null)}
              >
                {!disabled && <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />}
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-sm" aria-expanded={expanded} onClick={() => toggleOpen(id)}>
                  {expanded ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                  <span className={cn('font-medium', hidden && 'text-muted-foreground line-through')}>{title}</span>
                  {summary && <span className="truncate text-xs text-muted-foreground">{summary}</span>}
                  {hidden && <Badge variant="muted">숨김</Badge>}
                </button>
                {!disabled && (
                  <div className="flex shrink-0 items-center">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${title} 블록 위로`} disabled={!canMove(pageKey, rows, i, -1)} onClick={() => commit(moveRow(pageKey, rows, i, -1))}><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${title} 블록 아래로`} disabled={!canMove(pageKey, rows, i, 1)} onClick={() => commit(moveRow(pageKey, rows, i, 1))}><ArrowDown /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-pressed={!hidden} aria-label={`${title} 블록 ${hidden ? '표시' : '숨기기'}`} onClick={() => setBlock(i, { ...b, visible: hidden })}>
                      {hidden ? <EyeOff /> : <Eye />}
                    </Button>
                    <Button
                      type="button" variant="ghost" size="icon-sm" aria-label={`${title} 블록 복제`} disabled={full}
                      onClick={() => { const next = [...rows]; next.splice(i + 1, 0, { kind: 'block', block: duplicateBlock(b, ids) }); commit(next); }}
                    >
                      <Copy />
                    </Button>
                    <Button
                      type="button" variant="ghost" size="icon-sm" aria-label={`${title} 블록 삭제`}
                      onClick={() => window.confirm(`'${title}' 블록을 삭제할까요?\n초안 저장 전에는 '공개본으로 되돌리기'나 변경 이력으로 복구할 수 있습니다.`) && commit(rows.filter((_, j) => j !== i))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </div>
              {expanded && (
                <BlockEditor
                  block={b} disabled={disabled} onChange={(nb) => setBlock(i, nb)}
                  placementSelect={!isHome && parts.length > 1 ? (
                    <Field label="위치" htmlFor={`blk-${id}-place`} hint="이 블록이 들어갈 자리 (목록에서 위·아래로 옮겨도 바뀝니다)">
                      <NativeSelect id={`blk-${id}-place`} disabled={disabled} value={partOf(i)} onChange={(e) => moveToSlot(i, e.target.value)}>
                        {parts.map((p) => <option key={p.key} value={p.key}>{p.label} 다음</option>)}
                      </NativeSelect>
                    </Field>
                  ) : undefined}
                />
              )}
            </li>
          );
        })}
      </ol>
      {!disabled && (
        <Button type="button" size="sm" variant="outline" disabled={full} onClick={() => setPalette({ at: rows.length, label: isHome ? '맨 아래' : `${parts.at(-1)?.label ?? ''} 다음` })}>
          <Plus /> 블록 추가
        </Button>
      )}
      {full && <p className="text-xs text-amber-600">블록은 페이지당 최대 {CMS_MAX_BLOCKS}개까지 추가할 수 있습니다.</p>}
      <BlockPalette open={!!palette} onOpenChange={(v) => !v && setPalette(null)} where={palette?.label} onPick={(t) => palette && insert(t, palette.at)} />
    </fieldset>
  );
}
