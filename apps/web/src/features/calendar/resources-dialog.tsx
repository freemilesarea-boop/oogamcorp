'use client';
import { Archive, ArchiveRestore, DoorOpen, Projector } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { useResourceMutations, useResources, type ResourceKind } from './api';

export const RESOURCE_KIND_LABEL: Record<ResourceKind, string> = { ROOM: '회의실', EQUIPMENT: '장비' };
export const ResourceIcon = ({ kind, className }: { kind: ResourceKind; className?: string }) =>
  kind === 'ROOM' ? <DoorOpen className={className} aria-hidden /> : <Projector className={className} aria-hidden />;

/** 회의실·장비 관리 (매니저 이상). 삭제 대신 보관: 지난 예약 기록은 남는다 */
export function ResourcesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const list = useResources(true);
  const m = useResourceMutations();
  const [kind, setKind] = useState<ResourceKind>('ROOM');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [capacity, setCapacity] = useState('');

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    m.create.mutate(
      { kind, name: name.trim(), location: location.trim() || null, capacity: capacity ? Number(capacity) : null },
      { onSuccess: () => { setName(''); setLocation(''); setCapacity(''); } },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>회의실·장비</DialogTitle>
          <DialogDescription>일정에서 예약할 수 있는 회의실과 장비입니다. 같은 시간에 두 번 예약할 수 없습니다.</DialogDescription>
        </DialogHeader>
        <form onSubmit={add} className="grid gap-2 sm:grid-cols-[7rem_1fr_1fr_6rem_auto] sm:items-end">
          <Field label="종류" htmlFor="rs-kind">
            <NativeSelect id="rs-kind" value={kind} onChange={(e) => setKind(e.target.value as ResourceKind)}>
              <option value="ROOM">회의실</option>
              <option value="EQUIPMENT">장비</option>
            </NativeSelect>
          </Field>
          <Field label="이름" htmlFor="rs-name"><Input id="rs-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={kind === 'ROOM' ? '예: 대회의실' : '예: 빔프로젝터'} /></Field>
          <Field label="위치" htmlFor="rs-loc"><Input id="rs-loc" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="예: 3층" /></Field>
          <Field label="정원" htmlFor="rs-cap"><Input id="rs-cap" type="number" min={1} max={1000} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></Field>
          <Button type="submit" loading={m.create.isPending} disabled={!name.trim()}>추가</Button>
        </form>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {(list.data ?? []).length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">아직 등록된 회의실·장비가 없습니다.</li>}
          {(list.data ?? []).map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <ResourceIcon kind={r.kind} className="size-4 shrink-0 text-muted-foreground" />
              <span className={r.archivedAt ? 'text-muted-foreground line-through' : 'font-medium'}>{r.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {RESOURCE_KIND_LABEL[r.kind]}{r.location ? ` · ${r.location}` : ''}{r.capacity ? ` · ${r.capacity}명` : ''}
              </span>
              {r.archivedAt && <Badge variant="muted">보관됨</Badge>}
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => m.archive.mutate({ id: r.id, archived: !r.archivedAt })}
                aria-label={`${r.name} ${r.archivedAt ? '복원' : '보관'}`}
              >
                {r.archivedAt ? <><ArchiveRestore />복원</> : <><Archive />보관</>}
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
