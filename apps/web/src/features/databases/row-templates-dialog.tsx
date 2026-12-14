'use client';
import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/misc';
import { useRowTemplateMutations, useRowTemplates } from './api';
import { CellEditor } from './cells';
import { PropIcon } from './prop-icon';
import { docToText, textToDoc } from './template-body';
import { isReadonlyProp, type DbProperty, type RowTemplate } from './types';

/** 행 템플릿 관리: 기본값(속성) + 본문. '새 항목' 버튼 옆 메뉴에서 골라 쓴다 */
export function RowTemplatesDialog({ open, onOpenChange, databaseId, properties }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  databaseId: string;
  properties: DbProperty[];
}) {
  const list = useRowTemplates(databaseId);
  const m = useRowTemplateMutations(databaseId);
  const [editing, setEditing] = useState<RowTemplate | 'new' | null>(null);
  useEffect(() => {
    if (!open) setEditing(null);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>행 템플릿</DialogTitle>
          <DialogDescription>새 항목을 만들 때 속성 기본값과 본문을 미리 채웁니다. 기본 템플릿은 &lsquo;새 항목&rsquo;을 누르면 자동으로 적용됩니다.</DialogDescription>
        </DialogHeader>
        {editing ? (
          <TemplateForm
            key={editing === 'new' ? 'new' : editing.id}
            template={editing === 'new' ? null : editing}
            properties={properties}
            pending={m.create.isPending || m.update.isPending}
            onCancel={() => setEditing(null)}
            onSubmit={async (body) => {
              if (editing === 'new') await m.create.mutateAsync(body);
              else await m.update.mutateAsync({ tid: editing.id, ...body });
              setEditing(null);
            }}
          />
        ) : (
          <>
            <ul className="divide-y divide-border">
              {(list.data ?? []).map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{t.icon ? `${t.icon} ` : ''}{t.name}</span>
                  {t.isDefault && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Star className="size-3" />기본</span>}
                  <Button size="icon-sm" variant="ghost" aria-label={`${t.name} 편집`} onClick={() => setEditing(t)}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`${t.name} 삭제`} onClick={() => { if (window.confirm(`"${t.name}" 템플릿을 삭제할까요?`)) m.remove.mutate(t.id); }}><Trash2 /></Button>
                </li>
              ))}
              {list.data?.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">아직 템플릿이 없습니다.</li>}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>닫기</Button>
              <Button onClick={() => setEditing('new')}><Plus />템플릿 추가</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TemplateForm({ template, properties, pending, onCancel, onSubmit }: {
  template: RowTemplate | null;
  properties: DbProperty[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (body: { name: string; icon: string | null; cells: Record<string, unknown>; content: unknown; isDefault: boolean }) => Promise<void>;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [icon, setIcon] = useState(template?.icon ?? '');
  const [isDefault, setIsDefault] = useState(template?.isDefault ?? false);
  const [cells, setCells] = useState<Record<string, unknown>>(template?.cells ?? {});
  const initialBody = template?.content ? docToText(template.content) : '';
  const [body, setBody] = useState(initialBody);
  const editable = properties.filter((p) => !isReadonlyProp(p) && p.type !== 'FILE');
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const clean = Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== null && v !== undefined));
        void onSubmit({ name: name.trim(), icon: icon.trim() || null, cells: clean, content: body === initialBody && template ? template.content ?? null : textToDoc(body), isDefault });
      }}
    >
      <div className="grid grid-cols-[5rem_1fr] gap-3">
        <Field label="아이콘" htmlFor="tpl-icon"><Input id="tpl-icon" value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={16} placeholder="📝" /></Field>
        <Field label="이름" htmlFor="tpl-name"><Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus /></Field>
      </div>
      <div>
        <p className="mb-1 text-[13px] font-medium">속성 기본값</p>
        <dl className="grid gap-x-3 gap-y-1 rounded-md border border-border p-2 sm:grid-cols-[9rem_1fr]">
          {editable.map((p) => (
            <div key={p.id} className="contents">
              <dt className="flex items-center gap-1.5 py-1 text-sm text-muted-foreground"><PropIcon type={p.type} /><span className="truncate">{p.name}</span></dt>
              <dd className="min-w-0 text-sm"><CellEditor prop={p} value={cells[p.id]} rowId="" editable onChange={(v) => setCells((c) => ({ ...c, [p.id]: v }))} /></dd>
            </div>
          ))}
        </dl>
      </div>
      <Field label="본문" htmlFor="tpl-body" hint="줄마다 문단이 됩니다. 고치지 않으면 기존 서식이 그대로 유지됩니다.">
        <Textarea id="tpl-body" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={20000} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={isDefault} onCheckedChange={(c) => setIsDefault(c === true)} />
        기본 템플릿으로 사용
      </label>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>취소</Button>
        <Button type="submit" loading={pending}>{template ? '저장' : '추가'}</Button>
      </DialogFooter>
    </form>
  );
}
