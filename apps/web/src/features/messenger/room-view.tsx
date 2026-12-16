'use client';
import {
  ArrowLeft, Bell, BellOff, Hash, Info, Lock, LogOut, MessageSquare, MoreVertical, Pin, Search, Settings, UserPlus, Users, X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ErrorState } from '@/components/admin/states';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Avatar, Spinner } from '@/components/ui/misc';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/utils';
import {
  flattenPages, useMessageSearch, useMessages, useMessengerMutations, usePins, usePresence, useRoom, useThread, type ChatMessage, type RoomDetail,
} from './api';
import { Composer, type ComposerSubmit } from './composer';
import { RoomSettingsDialog, TaskDialog } from './dialogs';
import { dayLabel, timeLabel } from './format';
import { ImageViewerProvider } from './image-viewer';
import { MessageItem, type MessageActions } from './message';

type Panel = { kind: 'thread'; id: string } | { kind: 'members' } | { kind: 'pins' } | { kind: 'search' } | null;

const PRESENCE_DOT: Record<string, string> = { online: 'bg-green-500', away: 'bg-yellow-400', offline: 'bg-gray-300 dark:bg-gray-600' };
const PRESENCE_LABEL: Record<string, string> = { online: '접속 중', away: '자리 비움', offline: '오프라인' };

export function RoomIcon({ type, isPrivate, className }: { type: string; isPrivate?: boolean; className?: string }) {
  if (type === 'CHANNEL') return isPrivate ? <Lock className={className} /> : <Hash className={className} />;
  if (type === 'BOT') return <Bell className={className} />;
  if (type === 'GROUP') return <Users className={className} />;
  return <MessageSquare className={className} />;
}

export function RoomView({ roomId, focusMessageId, onBack, onOpenRoom }: { roomId: string; focusMessageId: string | null; onBack: () => void; onOpenRoom: (id: string, msg?: string) => void }) {
  const room = useRoom(roomId);
  const [panel, setPanel] = useState<Panel>(null);
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    setPanel(null);
  }, [roomId]);

  if (room.error) return <div className="p-6"><ErrorState error={room.error} /></div>;
  if (!room.data) return <div className="flex flex-1 items-center justify-center"><Spinner /></div>;
  const r = room.data;

  return (
    <div className="flex min-w-0 flex-1">
      <section className={cn('flex min-w-0 flex-1 flex-col', panel && 'max-xl:hidden')} aria-label={`${r.name} 대화`}>
        <RoomHeader room={r} onBack={onBack} panel={panel} setPanel={setPanel} openSettings={() => setSettings(true)} />
        <MessageList room={r} focusMessageId={focusMessageId} onThread={(id) => setPanel({ kind: 'thread', id })} />
        <RoomComposer room={r} />
      </section>
      {panel && (
        <aside className="flex w-full flex-col border-l border-border xl:w-[380px]" aria-label="보조 패널">
          {panel.kind === 'thread' && <ThreadPanel room={r} messageId={panel.id} onClose={() => setPanel(null)} />}
          {panel.kind === 'members' && <MembersPanel room={r} onClose={() => setPanel(null)} onOpenRoom={onOpenRoom} />}
          {panel.kind === 'pins' && <PinsPanel room={r} onClose={() => setPanel(null)} onJump={(id) => { setPanel(null); onOpenRoom(r.id, id); }} />}
          {panel.kind === 'search' && <SearchPanel room={r} onClose={() => setPanel(null)} onJump={(roomId, id, parentId) => { if (parentId) setPanel({ kind: 'thread', id: parentId }); else { setPanel(null); onOpenRoom(roomId, id); } }} />}
        </aside>
      )}
      {r.canManage && <RoomSettingsDialog room={r} open={settings} onOpenChange={setSettings} />}
    </div>
  );
}

function RoomHeader({ room, onBack, panel, setPanel, openSettings }: { room: RoomDetail; onBack: () => void; panel: Panel; setPanel: (p: Panel) => void; openSettings: () => void }) {
  const me = useMe();
  const { mute, leave } = useMessengerMutations();
  const others = room.members.filter((m) => m.id !== me.user.id);
  const presence = usePresence(room.type === 'DM' ? others.map((o) => o.id) : []);
  const dmStatus = room.type === 'DM' && others[0] ? presence.data?.[others[0].id] : undefined;
  const toggle = (p: Exclude<Panel, null>) => setPanel(panel?.kind === p.kind ? null : p);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
      <button onClick={onBack} className="rounded p-1.5 hover:bg-muted md:hidden" aria-label="대화 목록으로"><ArrowLeft className="size-5" /></button>
      <RoomIcon type={room.type} isPrivate={room.isPrivate} className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[15px] font-semibold">{room.name}{room.archived && <span className="ml-2 text-xs font-normal text-muted-foreground">(보관됨)</span>}</h2>
        <p className="truncate text-xs text-muted-foreground">
          {room.type === 'DM' ? (dmStatus ? PRESENCE_LABEL[dmStatus] : '1:1 대화 · 두 사람만 볼 수 있습니다') : room.type === 'BOT' ? '업무 배정·마감 알림' : room.topic || `${room.members.length}명 참여`}
        </p>
      </div>
      {room.type !== 'DM' && room.type !== 'BOT' && (
        <Button variant="ghost" size="sm" onClick={() => toggle({ kind: 'members' })} aria-pressed={panel?.kind === 'members'} aria-label={`참여자 ${room.members.length}명`}>
          <Users />{room.members.length}
        </Button>
      )}
      {room.pinnedCount > 0 && (
        <Button variant="ghost" size="sm" onClick={() => toggle({ kind: 'pins' })} aria-pressed={panel?.kind === 'pins'} aria-label={`고정 메시지 ${room.pinnedCount}개`}>
          <Pin />{room.pinnedCount}
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" onClick={() => toggle({ kind: 'search' })} aria-label="이 대화에서 검색"><Search /></Button>
      {room.joined && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="대화방 메뉴"><MoreVertical /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => mute.mutate({ roomId: room.id, muted: !room.muted })}>
              {room.muted ? <><Bell className="size-4" />알림 켜기</> : <><BellOff className="size-4" />알림 끄기</>}
            </DropdownMenuItem>
            {room.type === 'DM' && <DropdownMenuItem onSelect={() => setPanel({ kind: 'members' })}><Info className="size-4" />대화 정보</DropdownMenuItem>}
            {room.canManage && <DropdownMenuItem onSelect={openSettings}><Settings className="size-4" />{room.type === 'CHANNEL' ? '채널 설정' : '대화 설정'}</DropdownMenuItem>}
            {room.canLeave && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-danger" onSelect={() => { if (confirm('이 대화방에서 나갈까요?')) leave.mutate(room.id, { onSuccess: onBack }); }}>
                  <LogOut className="size-4" />나가기
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </header>
  );
}

/** 메시지 묶기: 같은 사람이 5분 안에 이어서 보낸 메시지는 이름·사진 생략 */
function isCompact(prev: ChatMessage | undefined, m: ChatMessage): boolean {
  if (!prev || prev.deleted !== m.deleted) return false;
  if ((prev.author?.id ?? 'system') !== (m.author?.id ?? 'system')) return false;
  if (dayLabel(prev.createdAt) !== dayLabel(m.createdAt)) return false;
  return new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
}

function useMessageActions(room: RoomDetail, onThread?: (id: string) => void) {
  const mut = useMessengerMutations();
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [taskFor, setTaskFor] = useState<ChatMessage | null>(null);
  const me = useMe();
  const actions: MessageActions = {
    onReact: (m, emoji) => mut.react.mutate({ id: m.id, roomId: room.id, emoji }),
    onReply: onThread ? (m) => onThread(m.id) : undefined,
    onEdit: (m) => setEditing(m),
    onDelete: (m) => { if (confirm('메시지를 삭제할까요? "삭제된 메시지입니다"로 표시되고 첨부 파일도 지워집니다.')) mut.remove.mutate({ id: m.id, roomId: room.id }); },
    onPin: room.type !== 'BOT' ? (m) => mut.pin.mutate({ id: m.id, roomId: room.id, pinned: !m.pinned }) : undefined,
    onTask: me.permissions.includes('tasks.write') ? (m) => setTaskFor(m) : undefined,
  };
  const taskDialog = <TaskDialog message={taskFor} onOpenChange={(o) => !o && setTaskFor(null)} meId={me.user.id} />;
  return { actions, editing, setEditing, taskDialog, mut };
}

function MessageList({ room, focusMessageId, onThread }: { room: RoomDetail; focusMessageId: string | null; onThread: (id: string) => void }) {
  const me = useMe();
  const q = useMessages(room.id);
  const messages = useMemo(() => flattenPages(q.data), [q.data]);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const loadingOlder = useRef(false);
  const { actions, editing, setEditing, taskDialog, mut } = useMessageActions(room, onThread);
  const canModerate = room.type === 'CHANNEL' && room.canManage;
  const lastId = messages[messages.length - 1]?.id;

  // 새 메시지: 맨 아래를 보고 있었으면 따라 내려간다 / 이전 메시지 로드 시 위치 유지
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (loadingOlder.current) {
      el.scrollTop = el.scrollHeight - prevHeight.current;
      loadingOlder.current = false;
    } else if (atBottom.current && !focusMessageId) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, lastId, focusMessageId]);

  // 링크로 들어온 메시지로 이동
  useEffect(() => {
    if (!focusMessageId || !messages.length) return;
    const el = document.getElementById(`msg-${focusMessageId}`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      atBottom.current = false;
    }
  }, [focusMessageId, messages.length]);

  // 읽음 처리: 화면이 보이고 맨 아래 근처일 때
  const markRead = useCallback(() => {
    if (!room.joined || document.visibilityState !== 'visible' || !lastId) return;
    mut.read.mutate(room.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id, room.joined, lastId]);
  useEffect(() => {
    markRead();
    const onVis = () => markRead();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [markRead]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 120 && q.hasNextPage && !q.isFetchingNextPage) {
      prevHeight.current = el.scrollHeight;
      loadingOlder.current = true;
      void q.fetchNextPage();
    }
  };

  // DM·그룹: 내 메시지를 아직 안 읽은 사람 수
  const others = room.members.filter((m) => m.id !== me.user.id);
  const showReceipts = (room.type === 'DM' || room.type === 'GROUP') && others.length > 0;
  const unreadBy = (m: ChatMessage) => (showReceipts ? others.filter((o) => !o.lastReadAt || new Date(o.lastReadAt) < new Date(m.createdAt)).length : null);
  const lastMineId = [...messages].reverse().find((m) => m.mine && !m.deleted)?.id;

  if (q.error) return <div className="flex-1 p-6"><ErrorState error={q.error} /></div>;
  return (
    <ImageViewerProvider messages={messages}>
    <div ref={scroller} onScroll={onScroll} className="flex-1 overflow-y-auto pb-3" role="log" aria-live="polite" aria-label="메시지 목록">
      {q.isLoading && <div className="flex justify-center p-8"><Spinner /></div>}
      {q.isFetchingNextPage && <div className="flex justify-center p-2"><Spinner className="size-3" /></div>}
      {!q.isLoading && !q.hasNextPage && <RoomIntro room={room} />}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const newDay = !prev || dayLabel(prev.createdAt) !== dayLabel(m.createdAt);
        return (
          <div key={m.id}>
            {newDay && (
              <div className="my-3 flex items-center gap-3 px-4 text-xs text-muted-foreground" role="separator">
                <span className="h-px flex-1 bg-border" />{dayLabel(m.createdAt)}<span className="h-px flex-1 bg-border" />
              </div>
            )}
            {editing?.id === m.id ? (
              <div className="px-4 py-1.5">
                <Composer
                  roomId={room.id}
                  members={room.members}
                  initial={m.body}
                  autoFocus
                  allowFiles={false}
                  allowAll={false}
                  placeholder="메시지 수정"
                  submitLabel="저장"
                  onCancel={() => setEditing(null)}
                  onSubmit={(v) => mut.edit.mutateAsync({ id: m.id, roomId: room.id, body: v.body, mentionIds: [...new Set([...m.mentions, ...v.mentionIds])] }).then(() => setEditing(null))}
                />
              </div>
            ) : (
              <MessageItem
                m={m}
                room={room}
                compact={!newDay && isCompact(prev, m)}
                actions={actions}
                highlight={m.id === focusMessageId}
                readCount={m.id === lastMineId ? unreadBy(m) : null}
                canModerate={canModerate}
              />
            )}
          </div>
        );
      })}
      {taskDialog}
    </div>
    </ImageViewerProvider>
  );
}

function RoomIntro({ room }: { room: RoomDetail }) {
  return (
    <div className="px-4 pb-2 pt-8">
      <RoomIcon type={room.type} isPrivate={room.isPrivate} className="mb-2 size-8 text-muted-foreground" />
      <h3 className="text-lg font-semibold">{room.type === 'CHANNEL' ? `#${room.name}` : room.name}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {room.type === 'DM' && '두 사람만 볼 수 있는 1:1 대화의 시작입니다. 회사(관리자)도 이 대화를 열람할 수 없습니다.'}
        {room.type === 'GROUP' && '참여자만 볼 수 있는 그룹 대화의 시작입니다.'}
        {room.type === 'BOT' && '업무 배정·마감 같은 알림이 이곳에 모입니다. 본인만 볼 수 있습니다.'}
        {room.type === 'CHANNEL' && (room.topic || (room.isPrivate ? '초대받은 사람만 볼 수 있는 비공개 채널입니다.' : '게스트를 제외한 구성원 누구나 찾아 들어올 수 있는 공개 채널입니다.'))}
      </p>
    </div>
  );
}

function RoomComposer({ room }: { room: RoomDetail }) {
  const me = useMe();
  const { send, join } = useMessengerMutations({ id: me.user.id, name: me.user.name, avatarUrl: me.user.avatarUrl });
  if (room.type === 'BOT') return <p className="border-t border-border p-3 text-center text-xs text-muted-foreground">알림함에는 답장할 수 없습니다.</p>;
  if (room.archived) return <p className="border-t border-border p-3 text-center text-xs text-muted-foreground">보관된 채널입니다. 기록만 볼 수 있습니다.</p>;
  if (!room.joined) {
    return (
      <div className="flex items-center justify-center gap-3 border-t border-border p-3 text-sm">
        <span className="text-muted-foreground">#{room.name} 채널을 보고 있습니다.</span>
        <Button size="sm" loading={join.isPending} onClick={() => join.mutate(room.id)}>채널 참여</Button>
      </div>
    );
  }
  const canFiles = me.role.key !== 'GUEST' && me.permissions.includes('files.write');
  const others = room.members.filter((m) => m.id !== me.user.id);
  return (
    <div className="px-3 pb-3">
      <Composer
        roomId={room.id}
        members={others}
        allowFiles={canFiles}
        allowAll={room.type === 'CHANNEL' || room.type === 'GROUP'}
        autoFocus
        placeholder={room.type === 'CHANNEL' ? `#${room.name}에 메시지 보내기` : `${room.name}에게 메시지 보내기`}
        onSubmit={(v: ComposerSubmit) => send.mutateAsync({ roomId: room.id, ...v })}
      />
      <p className="mt-1 hidden px-1 text-[11px] text-muted-foreground sm:block">Enter 보내기 · Shift+Enter 줄바꿈 · @ 로 사람 언급{canFiles && ' · 파일은 끌어다 놓거나 붙여넣기'}</p>
    </div>
  );
}

function PanelHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="닫기"><X /></Button>
    </div>
  );
}

function ThreadPanel({ room, messageId, onClose }: { room: RoomDetail; messageId: string; onClose: () => void }) {
  const me = useMe();
  const t = useThread(messageId);
  const { actions, editing, setEditing, taskDialog, mut } = useMessageActions(room);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [t.data?.replies.length]);
  const canModerate = room.type === 'CHANNEL' && room.canManage;
  return (
    <>
      <PanelHeader title="스레드" onClose={onClose} />
      <div className="flex-1 overflow-y-auto py-2">
        {t.error && <div className="p-4"><ErrorState error={t.error} /></div>}
        {!t.data && !t.error && <div className="flex justify-center p-6"><Spinner /></div>}
        {t.data && (
          <ImageViewerProvider messages={[t.data.parent, ...t.data.replies]}>
            <MessageItem m={{ ...t.data.parent, replyCount: 0 }} room={room} compact={false} actions={{ ...actions, onPin: undefined }} canModerate={canModerate} />
            <div className="my-2 flex items-center gap-2 px-4 text-xs text-muted-foreground"><span>답글 {t.data.replies.length}개</span><span className="h-px flex-1 bg-border" /></div>
            {t.data.replies.map((m, i) => editing?.id === m.id ? (
              <div key={m.id} className="px-4 py-1.5">
                <Composer roomId={room.id} members={room.members} initial={m.body} autoFocus allowFiles={false} allowAll={false} placeholder="답글 수정" submitLabel="저장" onCancel={() => setEditing(null)}
                  onSubmit={(v) => mut.edit.mutateAsync({ id: m.id, roomId: room.id, body: v.body, mentionIds: [...new Set([...m.mentions, ...v.mentionIds])] }).then(() => setEditing(null))} />
              </div>
            ) : (
              <MessageItem key={m.id} m={m} room={room} compact={isCompact(t.data!.replies[i - 1], m)} actions={{ ...actions, onPin: undefined }} canModerate={canModerate} />
            ))}
            <div ref={endRef} />
          </ImageViewerProvider>
        )}
      </div>
      {room.canPost && t.data && !t.data.parent.deleted && (
        <div className="p-3">
          <Composer
            roomId={`${room.id}:thread:${messageId}`}
            members={room.members.filter((m) => m.id !== me.user.id)}
            allowFiles={false}
            allowAll={false}
            placeholder="답글 보내기"
            onSubmit={(v) => mut.send.mutateAsync({ roomId: room.id, parentId: t.data!.parent.id, body: v.body, mentionIds: v.mentionIds })}
          />
        </div>
      )}
      {taskDialog}
    </>
  );
}

function MembersPanel({ room, onClose, onOpenRoom }: { room: RoomDetail; onClose: () => void; onOpenRoom: (id: string) => void }) {
  const me = useMe();
  const { addMembers, removeMember, openDm } = useMessengerMutations();
  const presence = usePresence(room.members.map((m) => m.id));
  const [invite, setInvite] = useState<string[]>([]);
  const canRemove = room.type === 'CHANNEL' ? room.canManage && !room.isDefault : room.type === 'GROUP' && room.role === 'OWNER';
  return (
    <>
      <PanelHeader title={room.type === 'DM' ? '대화 정보' : `참여자 ${room.members.length}명`} onClose={onClose} />
      <div className="flex-1 overflow-y-auto p-3">
        {room.canInvite && (
          <div className="mb-4 space-y-2">
            <UserPicker value={invite} onChange={setInvite} exclude={room.members.map((m) => m.id)} placeholder="초대할 사람" />
            {invite.length > 0 && (
              <Button size="sm" className="w-full" loading={addMembers.isPending} onClick={() => addMembers.mutate({ roomId: room.id, userIds: invite }, { onSuccess: () => setInvite([]) })}>
                <UserPlus />{invite.length}명 초대
              </Button>
            )}
          </div>
        )}
        <ul className="space-y-1">
          {room.members.map((m) => {
            const st = presence.data?.[m.id] ?? 'offline';
            return (
              <li key={m.id} className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
                <span className="relative">
                  <Avatar name={m.name} src={m.avatarUrl} className="size-7" />
                  <span className={cn('absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background', PRESENCE_DOT[st])} title={PRESENCE_LABEL[st]} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {m.name}{m.id === me.user.id && ' (나)'}
                  {m.role !== 'MEMBER' && room.type === 'CHANNEL' && <span className="ml-1 text-xs text-muted-foreground">관리자</span>}
                  {m.guest && <span className="ml-1 text-xs text-muted-foreground">게스트</span>}
                </span>
                <span className="sr-only">{PRESENCE_LABEL[st]}</span>
                {m.id !== me.user.id && !m.guest && me.role.key !== 'GUEST' && room.type !== 'DM' && (
                  <button className="hidden rounded p-1 text-muted-foreground hover:bg-background group-hover:block" aria-label={`${m.name}에게 1:1 대화`} onClick={() => openDm.mutate(m.id, { onSuccess: (r) => onOpenRoom(r.id) })}>
                    <MessageSquare className="size-4" />
                  </button>
                )}
                {canRemove && m.id !== me.user.id && (
                  <button className="hidden rounded p-1 text-muted-foreground hover:bg-background group-hover:block" aria-label={`${m.name} 내보내기`} onClick={() => { if (confirm(`${m.name}님을 내보낼까요?`)) removeMember.mutate({ roomId: room.id, userId: m.id }); }}>
                    <X className="size-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function PinsPanel({ room, onClose, onJump }: { room: RoomDetail; onClose: () => void; onJump: (id: string) => void }) {
  const pins = usePins(room.id, true);
  return (
    <>
      <PanelHeader title="고정된 메시지" onClose={onClose} />
      <ul className="flex-1 space-y-2 overflow-y-auto p-3">
        {pins.data?.length === 0 && <li className="text-sm text-muted-foreground">고정된 메시지가 없습니다.</li>}
        {pins.data?.map((m) => (
          <li key={m.id}>
            <button onClick={() => onJump(m.id)} className="w-full rounded-md border border-border p-2.5 text-left hover:bg-muted">
              <span className="text-xs text-muted-foreground">{m.author?.name} · {dayLabel(m.createdAt)} {timeLabel(m.createdAt)}</span>
              <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-sm">{m.body || '(파일)'}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function SearchPanel({ room, onClose, onJump }: { room: RoomDetail; onClose: () => void; onJump: (roomId: string, id: string, parentId: string | null) => void }) {
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const res = useMessageSearch(q, room.id);
  return (
    <>
      <PanelHeader title={`'${room.name}'에서 검색`} onClose={onClose} />
      <form className="p-3" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); }}>
        <Input autoFocus value={input} onChange={(e) => setInput(e.target.value)} placeholder="검색어 입력 후 Enter" aria-label="메시지 검색어" maxLength={100} />
      </form>
      <ul className="flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {res.isFetching && <li className="flex justify-center p-3"><Spinner /></li>}
        {res.data?.length === 0 && <li className="p-3 text-sm text-muted-foreground">검색 결과가 없습니다.</li>}
        {res.data?.map((h) => (
          <li key={h.id}>
            <button onClick={() => onJump(h.roomId, h.id, h.parentId)} className="w-full rounded-md p-2 text-left hover:bg-muted">
              <span className="text-xs text-muted-foreground">{h.author?.name ?? '오감 알림'} · {dayLabel(h.createdAt)} {timeLabel(h.createdAt)}{h.parentId && ' · 스레드'}</span>
              <span className="block text-sm">{h.snippet}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
