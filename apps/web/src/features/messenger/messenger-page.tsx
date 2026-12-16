'use client';
import { ROLE_RANK, type SystemRole } from '@oogam/shared';
import { Compass, Hash, MessageSquarePlus, Plus, Search, Users, Wifi, WifiOff, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { ErrorState } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Avatar, Spinner } from '@/components/ui/misc';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { AlertSettingsMenu } from './alerts';
import { useMessageSearch, useRooms, useSignalStatus, type RoomListItem } from './api';
import { BrowseChannelsDialog, NewDmDialog, NewRoomDialog } from './dialogs';
import { dayLabel, timeLabel } from './format';
import { RoomIcon, RoomView } from './room-view';

export function MessengerPage() {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const roomId = params.get('room');
  const focusMsg = params.get('msg');
  const rooms = useRooms();
  const [dialog, setDialog] = useState<'channel' | 'group' | 'dm' | 'browse' | null>(null);
  const [filter, setFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const guest = me.role.key === 'GUEST';
  const canCreateChannel = (ROLE_RANK[me.role.key as SystemRole] ?? 0) >= 60;

  const open = useCallback((id: string, msg?: string) => {
    const sp = new URLSearchParams({ room: id });
    if (msg) sp.set('msg', msg);
    router.push(`${pathname}?${sp.toString()}`);
  }, [pathname, router]);

  // 방을 지정하지 않았으면 전체 채널(또는 최근 대화)을 연다 (넓은 화면)
  const fallback = rooms.data?.find((r) => r.isDefault)?.id ?? rooms.data?.[0]?.id ?? null;
  const active = roomId ?? (typeof window !== 'undefined' && window.innerWidth >= 768 ? fallback : null);

  const groups = useMemo(() => {
    const list = (rooms.data ?? []).filter((r) => !filter || r.name.toLowerCase().includes(filter.toLowerCase()));
    return {
      channels: list.filter((r) => r.type === 'CHANNEL').sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name, 'ko')),
      direct: list.filter((r) => r.type === 'DM' || r.type === 'GROUP'),
      bot: list.filter((r) => r.type === 'BOT'),
    };
  }, [rooms.data, filter]);

  return (
    <div className="flex h-[calc(100dvh-3.5rem-var(--tabbar-h))] overflow-hidden">
      <aside className={cn('flex w-full shrink-0 flex-col border-r border-border bg-gray-50/60 dark:bg-white/[0.02] md:w-72', active && 'max-md:hidden')} aria-label="대화 목록">
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <h1 className="text-[15px] font-semibold">메신저</h1>
          <div className="flex items-center gap-1">
            <ConnectionBadge />
            <AlertSettingsMenu />
            {!guest && (
              <DropdownMenu>
                <DropdownMenuTrigger className="rounded-md p-1.5 hover:bg-muted" aria-label="새 대화"><Plus className="size-4" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onSelect={() => setDialog('dm')}><MessageSquarePlus className="size-4" />1:1 대화</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('group')}><Users className="size-4" />그룹 대화</DropdownMenuItem>
                  {canCreateChannel && <DropdownMenuItem onSelect={() => setDialog('channel')}><Hash className="size-4" />새 채널</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => setDialog('browse')}><Compass className="size-4" />채널 둘러보기</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        <form className="border-b border-border p-2" role="search" onSubmit={(e) => { e.preventDefault(); setSearchQ(filter.trim()); }}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => { setFilter(e.target.value); if (!e.target.value) setSearchQ(''); }}
              placeholder="대화 찾기 · Enter로 메시지 검색"
              aria-label="대화 찾기 또는 메시지 검색"
              maxLength={100}
              className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-7 text-[13px] focus:outline-none focus:ring-2 focus:ring-ring/15"
            />
            {filter && <button type="button" onClick={() => { setFilter(''); setSearchQ(''); }} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground" aria-label="지우기"><X className="size-3.5" /></button>}
          </div>
        </form>
        <div className="flex-1 overflow-y-auto py-2">
          {searchQ ? (
            <GlobalSearch q={searchQ} onOpen={(r, m) => { open(r, m); }} />
          ) : rooms.error && !rooms.data ? (
            <div className="space-y-2 p-3">
              <ErrorState error={rooms.error} />
              <Button size="sm" variant="outline" className="w-full" loading={rooms.isFetching} onClick={() => rooms.refetch()}>다시 불러오기</Button>
            </div>
          ) : !rooms.data ? (
            <div className="flex justify-center p-6"><Spinner /></div>
          ) : (
            <>
              <RoomSection title="채널" rooms={groups.channels} active={active} onOpen={open} />
              {!guest && <RoomSection title="다이렉트 메시지" rooms={groups.direct} active={active} onOpen={open} empty={<button onClick={() => setDialog('dm')} className="px-4 text-left text-[13px] text-muted-foreground hover:text-foreground">+ 1:1 대화 시작하기</button>} />}
              {groups.bot.length > 0 && <RoomSection title="알림함" rooms={groups.bot} active={active} onOpen={open} />}
              {guest && groups.channels.length === 0 && <p className="px-4 text-[13px] text-muted-foreground">초대받은 채널이 없습니다.</p>}
            </>
          )}
        </div>
      </aside>

      <div className={cn('flex min-w-0 flex-1', !active && 'max-md:hidden')}>
        {active ? (
          <RoomView key={active} roomId={active} focusMessageId={focusMsg} onBack={() => router.push(pathname)} onOpenRoom={open} />
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">대화를 선택하세요.</div>
        )}
      </div>

      <NewRoomDialog open={dialog === 'channel'} onOpenChange={(o) => !o && setDialog(null)} type="CHANNEL" meId={me.user.id} onCreated={(id) => open(id)} />
      <NewRoomDialog open={dialog === 'group'} onOpenChange={(o) => !o && setDialog(null)} type="GROUP" meId={me.user.id} onCreated={(id) => open(id)} />
      <NewDmDialog open={dialog === 'dm'} onOpenChange={(o) => !o && setDialog(null)} onOpened={(id) => open(id)} />
      <BrowseChannelsDialog open={dialog === 'browse'} onOpenChange={(o) => !o && setDialog(null)} onOpen={(id) => open(id)} />
    </div>
  );
}

function ConnectionBadge() {
  const s = useSignalStatus();
  const live = s === 'live';
  return (
    <span className="rounded p-1 text-muted-foreground" title={live ? '실시간 연결됨' : '실시간 연결 대기 — 몇 초마다 새 메시지를 확인합니다'} aria-label={live ? '실시간 연결됨' : '자동 확인 모드'}>
      {live ? <Wifi className="size-3.5 text-green-600" /> : <WifiOff className="size-3.5" />}
    </span>
  );
}

function RoomSection({ title, rooms, active, onOpen, empty }: { title: string; rooms: RoomListItem[]; active: string | null; onOpen: (id: string) => void; empty?: React.ReactNode }) {
  return (
    <div className="mb-3">
      <p className="px-4 pb-1 text-[11.5px] font-medium text-muted-foreground">{title}</p>
      {rooms.length === 0 && empty}
      <ul>
        {rooms.map((r) => {
          const unread = r.unread > 0 && !r.muted;
          return (
            <li key={r.id}>
              <button
                onClick={() => onOpen(r.id)}
                aria-current={active === r.id ? 'true' : undefined}
                className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13.5px]', active === r.id ? 'bg-gray-200/70 dark:bg-gray-800' : 'hover:bg-muted', r.muted && 'opacity-60')}
              >
                {r.type === 'DM' && r.members[0] ? (
                  <Avatar name={r.members[0].name} src={r.members[0].avatarUrl} className="size-5" />
                ) : (
                  <RoomIcon type={r.type} isPrivate={r.isPrivate} className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', unread && 'font-semibold')}>{r.name}{r.self && ' (나)'}</span>
                  {r.type !== 'CHANNEL' && r.lastMessage && (
                    <span className="block truncate text-xs text-muted-foreground">{r.type === 'GROUP' && r.lastMessage.authorName ? `${r.lastMessage.authorName}: ` : ''}{r.lastMessage.body || '(파일)'}</span>
                  )}
                </span>
                {r.mentionCount > 0 ? (
                  <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white" aria-label={`나를 언급 ${r.mentionCount}건`}>@{r.mentionCount}</span>
                ) : unread ? (
                  <span className="rounded-full bg-ink px-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-ink" aria-label={`안 읽음 ${r.unread}건`}>{r.unread > 99 ? '99+' : r.unread}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function GlobalSearch({ q, onOpen }: { q: string; onOpen: (roomId: string, msg: string) => void }) {
  const res = useMessageSearch(q);
  return (
    <div>
      <p className="px-4 pb-1 text-[11.5px] font-medium text-muted-foreground">&apos;{q}&apos; 메시지 검색 (참여 중인 대화만)</p>
      {res.isFetching && <div className="flex justify-center p-3"><Spinner /></div>}
      {res.data?.length === 0 && <p className="px-4 text-sm text-muted-foreground">결과가 없습니다.</p>}
      <ul>
        {res.data?.map((h) => (
          <li key={h.id}>
            <button onClick={() => onOpen(h.roomId, h.parentId ?? h.id)} className="w-full px-4 py-2 text-left hover:bg-muted">
              <span className="block text-xs text-muted-foreground">
                {h.roomName ? `#${h.roomName}` : h.roomType === 'DM' ? '1:1 대화' : h.roomType === 'BOT' ? '알림함' : '그룹 대화'} · {h.author?.name ?? '오감 알림'} · {dayLabel(h.createdAt)} {timeLabel(h.createdAt)}
              </span>
              <span className="line-clamp-2 block text-[13px]">{h.snippet}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
