'use client';
import { Hash, Lock } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/misc';
import { useBrowseChannels, useMessengerMutations, type ChatMessage, type RoomDetail } from './api';

export function NewRoomDialog({ open, onOpenChange, type, meId, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; type: 'CHANNEL' | 'GROUP'; meId: string; onCreated: (id: string) => void;
}) {
  const { createRoom } = useMessengerMutations();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  useEffect(() => {
    if (open) { setName(''); setTopic(''); setPrivate(false); setMembers([]); }
  }, [open]);
  const channel = type === 'CHANNEL';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{channel ? '새 채널' : '새 그룹 대화'}</DialogTitle>
          <DialogDescription>{channel ? '부서·프로젝트·주제별 대화 공간입니다. 공개 채널은 게스트를 뺀 모든 구성원이 찾아 들어올 수 있습니다.' : '본인 포함 3명 이상이 함께 대화합니다. 참여자만 볼 수 있습니다.'}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createRoom.mutate(
              { type, name: name.trim() || undefined, topic: topic.trim() || undefined, isPrivate: channel ? isPrivate : undefined, memberIds: members },
              { onSuccess: (r) => { onOpenChange(false); onCreated(r.id); } },
            );
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="room-name">{channel ? '채널 이름' : '대화 이름 (선택)'}</Label>
            <Input id="room-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required={channel} placeholder={channel ? '예: 마케팅, 프로젝트-봄시즌' : '비워 두면 참여자 이름으로 표시'} />
          </div>
          {channel && (
            <div className="space-y-1.5">
              <Label htmlFor="room-topic">설명 (선택)</Label>
              <Input id="room-topic" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>{channel ? '처음 초대할 사람 (선택)' : '함께할 사람 (2명 이상)'}</Label>
            <UserPicker value={members} onChange={setMembers} exclude={[meId]} placeholder="이름으로 찾기" />
          </div>
          {channel && (
            <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
              <span className="text-sm"><span className="font-medium">비공개 채널</span><br /><span className="text-muted-foreground">초대받은 사람만 보고 참여할 수 있습니다.</span></span>
              <Switch checked={isPrivate} onCheckedChange={setPrivate} aria-label="비공개 채널" />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" loading={createRoom.isPending} disabled={channel ? !name.trim() : members.length < 2}>만들기</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewDmDialog({ open, onOpenChange, onOpened }: { open: boolean; onOpenChange: (o: boolean) => void; onOpened: (id: string) => void }) {
  const { openDm } = useMessengerMutations();
  const [user, setUser] = useState<string[]>([]);
  useEffect(() => { if (open) setUser([]); }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>1:1 대화</DialogTitle>
          <DialogDescription>두 사람만 볼 수 있는 대화입니다. 회사(관리자)도 열람할 수 없습니다. 본인을 고르면 &apos;나에게&apos; 메모로 쓸 수 있습니다.</DialogDescription>
        </DialogHeader>
        <UserPicker value={user} onChange={setUser} multiple={false} placeholder="대화할 사람" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button disabled={!user[0]} loading={openDm.isPending} onClick={() => openDm.mutate(user[0], { onSuccess: (r) => { onOpenChange(false); onOpened(r.id); } })}>대화 시작</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BrowseChannelsDialog({ open, onOpenChange, onOpen }: { open: boolean; onOpenChange: (o: boolean) => void; onOpen: (id: string) => void }) {
  const { data = [], isLoading } = useBrowseChannels(open);
  const { join } = useMessengerMutations();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>채널 둘러보기</DialogTitle>
          <DialogDescription>아직 참여하지 않은 채널입니다. 들어가 보고 참여할 수 있습니다.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {isLoading && <li className="p-4 text-center text-sm text-muted-foreground">불러오는 중…</li>}
          {!isLoading && data.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">참여할 수 있는 다른 채널이 없습니다.</li>}
          {data.map((c) => (
            <li key={c.id} className="flex items-center gap-2 rounded-md border border-border p-2.5">
              {c.isPrivate ? <Lock className="size-4 text-muted-foreground" /> : <Hash className="size-4 text-muted-foreground" />}
              <button className="min-w-0 flex-1 text-left" onClick={() => { onOpenChange(false); onOpen(c.id); }}>
                <span className="block truncate text-sm font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{c.topic || `${c.memberCount}명 참여`}</span>
              </button>
              <Button size="sm" variant="outline" loading={join.isPending && join.variables === c.id} onClick={() => join.mutate(c.id, { onSuccess: () => { onOpenChange(false); onOpen(c.id); } })}>참여</Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function TaskDialog({ message, onOpenChange, meId }: { message: ChatMessage | null; onOpenChange: (o: boolean) => void; meId: string }) {
  const { toTask } = useMessengerMutations();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [assignees, setAssignees] = useState<string[]>([]);
  useEffect(() => {
    if (message) {
      setTitle(message.body.replace(/\s+/g, ' ').trim().slice(0, 100));
      setDue('');
      setAssignees(message.author && !message.mine ? [message.author.id] : [meId]);
    }
  }, [message, meId]);
  return (
    <Dialog open={!!message} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>업무로 만들기</DialogTitle>
          <DialogDescription>메시지 내용과 링크가 업무 설명에 들어갑니다. 담당자에게는 업무 배정 알림이 갑니다.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!message) return;
            toTask.mutate(
              { id: message.id, title: title.trim() || undefined, dueDate: due || undefined, assigneeIds: assignees },
              {
                onSuccess: (t) => {
                  onOpenChange(false);
                  toast.success(<span>업무를 만들었습니다. <Link href="/admin/my-tasks" className="underline">내 업무 보기</Link></span>);
                  void t;
                },
              },
            );
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="task-title">업무 이름</Label>
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-due">마감일 (선택)</Label>
            <Input id="task-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>담당자</Label>
            <UserPicker value={assignees} onChange={setAssignees} placeholder="담당자 선택" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" loading={toTask.isPending}>업무 만들기</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RoomSettingsDialog({ room, open, onOpenChange }: { room: RoomDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { update } = useMessengerMutations();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  useEffect(() => {
    if (open) { setName(room.rawName ?? ''); setTopic(room.topic ?? ''); setPrivate(room.isPrivate); }
  }, [open, room]);
  const channel = room.type === 'CHANNEL';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{channel ? '채널 설정' : '대화 설정'}</DialogTitle></DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate(
              { roomId: room.id, name: name.trim(), topic: topic.trim() || null, isPrivate: channel && !room.isDefault ? isPrivate : undefined },
              { onSuccess: () => { onOpenChange(false); toast.success('저장했습니다.'); } },
            );
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="rs-name">이름</Label>
            <Input id="rs-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required={channel} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rs-topic">설명</Label>
            <Input id="rs-topic" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} />
          </div>
          {channel && !room.isDefault && (
            <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
              <span className="text-sm font-medium">비공개 채널</span>
              <Switch checked={isPrivate} onCheckedChange={setPrivate} aria-label="비공개 채널" />
            </label>
          )}
          <DialogFooter className="sm:justify-between">
            {channel && !room.isDefault ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (!room.archived && !confirm('채널을 보관할까요? 보관하면 새 메시지를 보낼 수 없고, 기록은 그대로 남습니다.')) return;
                  update.mutate({ roomId: room.id, archived: !room.archived }, { onSuccess: () => onOpenChange(false) });
                }}
              >
                {room.archived ? '보관 해제' : '채널 보관'}
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
              <Button type="submit" loading={update.isPending}>저장</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
