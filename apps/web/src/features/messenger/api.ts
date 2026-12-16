'use client';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { api, apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { uploadDirect } from '@/features/docs/media/upload-client';
import { connectSignals, type RealtimeConfig, type Signal, type SignalStatus } from './realtime';

export type RoomType = 'CHANNEL' | 'DM' | 'GROUP' | 'BOT';
export interface UserLite { id: string; name: string; avatarUrl: string | null }

export interface RoomListItem {
  id: string;
  type: RoomType;
  name: string;
  topic: string | null;
  isPrivate: boolean;
  isDefault: boolean;
  archived: boolean;
  muted: boolean;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  memberCount: number;
  members: UserLite[];
  self: boolean;
  unread: number;
  mentionCount: number;
  lastMessageAt: string;
  lastMessage: { body: string; authorName: string | null; createdAt: string } | null;
}

export interface RoomDetail {
  id: string;
  type: RoomType;
  name: string;
  rawName: string | null;
  topic: string | null;
  isPrivate: boolean;
  isDefault: boolean;
  archived: boolean;
  joined: boolean;
  muted: boolean;
  role: string | null;
  lastReadAt: string | null;
  canManage: boolean;
  canPost: boolean;
  canInvite: boolean;
  canLeave: boolean;
  pinnedCount: number;
  members: (UserLite & { role: string; lastReadAt: string | null; guest: boolean })[];
}

export interface Attachment {
  id: string;
  originalName: string;
  mimeType: string;
  detectedMime: string | null;
  size: number;
  downloadable: boolean;
  url: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  parentId: string | null;
  author: UserLite | null;
  system: boolean;
  body: string;
  deleted: boolean;
  mentions: string[];
  mentionAll: boolean;
  link: string | null;
  replyCount: number;
  lastReplyAt: string | null;
  pinned: boolean;
  editedAt: string | null;
  createdAt: string;
  mine: boolean;
  reactions: { emoji: string; count: number; mine: boolean; users: string[] }[];
  attachments: Attachment[];
  /** 보내는 중 (서버 응답 전 화면에 먼저 보여 주는 임시 메시지) */
  pending?: boolean;
}

export interface SearchHit {
  id: string;
  roomId: string;
  parentId: string | null;
  roomType: RoomType;
  roomName: string | null;
  author: UserLite | null;
  snippet: string;
  createdAt: string;
}

type Page = { items: ChatMessage[]; hasMore: boolean };
type Pages = InfiniteData<Page, string | undefined>;
type SendVars = { roomId: string; body: string; parentId?: string; mentionIds?: string[]; mentionAll?: boolean; fileIds?: string[] };

/** 가장 최근 페이지(pages[0]) 끝에 메시지를 넣거나 같은 id 를 바꾼다 */
export function upsertLatest(data: Pages | undefined, msg: ChatMessage, replaceId?: string): Pages | undefined {
  if (!data || data.pages.length === 0) return data;
  const [first, ...rest] = data.pages;
  const items = first.items.filter((m) => m.id !== msg.id && m.id !== replaceId);
  return { ...data, pages: [{ ...first, items: [...items, msg] }, ...rest] };
}

/** 가장 최근에 받은(보내는 중이 아닌) 메시지 시각 — 새 메시지 조회의 기준점 */
export function latestCreatedAt(data: Pages | undefined): string | undefined {
  const items = data?.pages[0]?.items ?? [];
  for (let i = items.length - 1; i >= 0; i--) if (!items[i].pending) return items[i].createdAt;
  return undefined;
}

/**
 * 새로 받은 메시지들을 최근 페이지에 합친다.
 * 이미 있는 id 는 최신 내용으로 바꾸고, 내가 보낸 "보내는 중" 임시 메시지는 같은 내용의 실제 메시지로 대체한다.
 */
export function mergeNewMessages(data: Pages | undefined, incoming: ChatMessage[]): Pages | undefined {
  if (!data || data.pages.length === 0 || incoming.length === 0) return data;
  const [first, ...rest] = data.pages;
  let items = [...first.items];
  for (const m of incoming) {
    const at = items.findIndex((x) => x.id === m.id);
    if (at >= 0) {
      items[at] = m;
      continue;
    }
    if (m.mine) {
      const temp = items.findIndex((x) => x.pending && x.body === m.body);
      if (temp >= 0) items.splice(temp, 1);
    }
    items.push(m);
  }
  const done = items.filter((x) => !x.pending).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  items = [...done, ...items.filter((x) => x.pending)];
  return { ...data, pages: [{ ...first, items }, ...rest] };
}

export function removeFromPages(data: Pages | undefined, id: string): Pages | undefined {
  if (!data) return data;
  return { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((m) => m.id !== id) })) };
}

// ───────────── 실시간 신호 상태 (앱 전체 1개 연결) ─────────────

let status: SignalStatus = 'off';
const listeners = new Set<() => void>();
function setStatus(s: SignalStatus) {
  status = s;
  listeners.forEach((l) => l());
}
export function useSignalStatus(): SignalStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
    () => 'off',
  );
}

/** 실시간 연결이 살아 있으면 드물게, 끊겼으면 자주 확인 (탭이 보일 때만) */
export function usePollInterval(fast: number, slow = 60_000): number {
  const s = useSignalStatus();
  return s === 'live' ? slow : fast;
}

/** 셸에 한 번 마운트: 신호를 받으면 관련 화면 데이터를 다시 불러온다 */
export function useMessengerSignals(enabled: boolean) {
  const qc = useQueryClient();
  const cfg = useQuery({
    queryKey: ['messenger', 'realtime'],
    queryFn: () => apiGet<RealtimeConfig | { disabled: true }>('/messenger/realtime'),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    const c = cfg.data;
    if (!enabled || !c || 'disabled' in c) return;
    const onSignal = (s: Signal) => {
      if (s.kind === 'notification') {
        qc.invalidateQueries({ queryKey: ['notifications'] });
      }
      qc.invalidateQueries({ queryKey: ['messenger', 'unread'] });
      // 누가 읽었다는 신호는 읽음 표시(방 정보)만 바뀐다 — 대화 목록 전체를 다시 부를 필요 없음
      if (s.kind === 'read') {
        if (s.roomId) qc.invalidateQueries({ queryKey: ['messenger', 'room', s.roomId] });
        return;
      }
      qc.invalidateQueries({ queryKey: ['messenger', 'rooms'] });
      // 새 메시지: 열려 있는 방이면 최근 이후 분량만 받아 붙인다 (50개 전체 재조회 대신)
      if (s.kind === 'message' && s.op === 'new' && s.roomId) {
        void pullNew(s.roomId);
        return;
      }
      if (s.roomId) {
        qc.invalidateQueries({ queryKey: ['messenger', 'room', s.roomId] });
        qc.invalidateQueries({ queryKey: ['messenger', 'messages', s.roomId] });
        qc.invalidateQueries({ queryKey: ['messenger', 'thread'] });
        qc.invalidateQueries({ queryKey: ['messenger', 'pins', s.roomId] });
      }
    };
    const pulling = new Map<string, Promise<void>>();
    const again = new Set<string>();
    const pullNew = (roomId: string): Promise<void> => {
      // 같은 방 조회가 진행 중이면 끝난 뒤 한 번 더 (신호가 몰려도 요청은 최대 2개)
      if (pulling.has(roomId)) {
        again.add(roomId);
        return pulling.get(roomId)!;
      }
      const key = ['messenger', 'messages', roomId];
      const run = (async () => {
        const after = latestCreatedAt(qc.getQueryData<Pages>(key));
        const state = qc.getQueryState(key);
        if (!after || !state || qc.getQueryCache().find({ queryKey: key })?.getObserversCount() === 0) {
          // 화면에 없는 방이거나 아직 불러온 적 없으면 다음에 열 때 새로 불러오도록 표시만
          qc.invalidateQueries({ queryKey: key });
          return;
        }
        try {
          const page = await apiGet<Page>(`/messenger/rooms/${roomId}/messages`, { after, limit: 100 });
          if (page.hasMore) qc.invalidateQueries({ queryKey: key });
          else qc.setQueryData<Pages>(key, (d) => mergeNewMessages(d, page.items));
        } catch {
          qc.invalidateQueries({ queryKey: key });
        }
      })().finally(() => {
        pulling.delete(roomId);
        if (again.delete(roomId)) void pullNew(roomId);
      });
      pulling.set(roomId, run);
      return run;
    };
    return connectSignals(c, onSignal, setStatus);
  }, [enabled, cfg.data, qc]);
}

// ───────────── 조회 ─────────────

export function useUnread(enabled = true) {
  const interval = usePollInterval(20_000, 120_000);
  return useQuery({
    queryKey: ['messenger', 'unread'],
    queryFn: () => apiGet<{ total: number; mentions: number }>('/messenger/unread'),
    enabled,
    refetchInterval: interval,
  });
}

export function useRooms(enabled = true) {
  const interval = usePollInterval(10_000);
  return useQuery({ queryKey: ['messenger', 'rooms'], queryFn: () => apiGet<RoomListItem[]>('/messenger/rooms'), refetchInterval: interval, enabled });
}

export function useRoom(id: string | null) {
  const interval = usePollInterval(15_000, 120_000);
  return useQuery({
    queryKey: ['messenger', 'room', id],
    queryFn: () => apiGet<RoomDetail>(`/messenger/rooms/${id}`),
    enabled: !!id,
    refetchInterval: interval,
    retry: false,
  });
}

export function useBrowseChannels(enabled: boolean) {
  return useQuery({ queryKey: ['messenger', 'browse'], queryFn: () => apiGet<{ id: string; name: string; topic: string | null; isPrivate: boolean; memberCount: number }[]>('/messenger/channels/browse'), enabled });
}

export function useMessages(roomId: string | null) {
  const interval = usePollInterval(5_000);
  return useInfiniteQuery({
    queryKey: ['messenger', 'messages', roomId],
    enabled: !!roomId,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiGet<Page>(`/messenger/rooms/${roomId}/messages`, { before: pageParam, limit: 50 }),
    // 이전(더 오래된) 페이지: 현재 가장 오래된 메시지 시각 이전
    getNextPageParam: (last) => (last.hasMore && last.items[0] ? last.items[0].createdAt : undefined),
    refetchInterval: interval,
    retry: false,
  });
}

/** 페이지들을 시간순 메시지 목록으로 */
export function flattenPages(data: InfiniteData<Page> | undefined): ChatMessage[] {
  if (!data) return [];
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const p of [...data.pages].reverse()) {
    for (const m of p.items) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
  }
  return out;
}

export function useThread(messageId: string | null) {
  const interval = usePollInterval(5_000);
  return useQuery({
    queryKey: ['messenger', 'thread', messageId],
    queryFn: () => apiGet<{ parent: ChatMessage; replies: ChatMessage[] }>(`/messenger/messages/${messageId}/thread`),
    enabled: !!messageId,
    refetchInterval: interval,
    retry: false,
  });
}

export function usePins(roomId: string | null, enabled: boolean) {
  return useQuery({ queryKey: ['messenger', 'pins', roomId], queryFn: () => apiGet<ChatMessage[]>(`/messenger/rooms/${roomId}/pins`), enabled: !!roomId && enabled });
}

export function useMessageSearch(q: string, roomId?: string) {
  return useQuery({
    queryKey: ['messenger', 'search', q, roomId],
    queryFn: () => apiGet<SearchHit[]>('/messenger/search', { q, roomId }),
    enabled: q.trim().length > 0,
  });
}

export function usePresence(ids: string[]) {
  const key = [...new Set(ids)].sort().join(',');
  return useQuery({
    queryKey: ['messenger', 'presence', key],
    queryFn: () => apiGet<Record<string, 'online' | 'away' | 'offline'>>('/messenger/presence', { ids: key }),
    enabled: key.length > 0,
    refetchInterval: 60_000,
  });
}

/** 접속 상태 알림: 1분마다, 탭을 떠나면 자리 비움 */
export function usePresenceHeartbeat(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const beat = () => apiPost('/messenger/presence', { away: document.visibilityState !== 'visible' }).catch(() => undefined);
    beat();
    const t = setInterval(beat, 60_000);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [enabled]);
}

// ───────────── 변경 ─────────────

const onError = (e: Error) => toast.error(e.message);

export function useMessengerMutations(me?: UserLite) {
  const qc = useQueryClient();
  const refreshRoom = (roomId: string) => {
    qc.invalidateQueries({ queryKey: ['messenger', 'messages', roomId] });
    qc.invalidateQueries({ queryKey: ['messenger', 'room', roomId] });
    qc.invalidateQueries({ queryKey: ['messenger', 'thread'] });
    qc.invalidateQueries({ queryKey: ['messenger', 'pins', roomId] });
    qc.invalidateQueries({ queryKey: ['messenger', 'rooms'] });
  };
  return {
    refreshRoom,
    send: useMutation({
      mutationFn: (v: SendVars & { tempId?: string }) =>
        apiPost<ChatMessage>(`/messenger/rooms/${v.roomId}/messages`, { body: v.body, parentId: v.parentId, mentionIds: v.mentionIds, mentionAll: v.mentionAll, fileIds: v.fileIds }),
      // 서버 응답을 기다리지 않고 바로 화면에 보여 준다 (스레드 답글은 기존대로 새로 불러오기)
      onMutate: async (v) => {
        if (v.parentId || !me) return {};
        const key = ['messenger', 'messages', v.roomId];
        await qc.cancelQueries({ queryKey: key });
        const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const temp: ChatMessage = {
          id: tempId, roomId: v.roomId, parentId: null, author: me, system: false, body: v.body, deleted: false,
          mentions: v.mentionIds ?? [], mentionAll: !!v.mentionAll, link: null, replyCount: 0, lastReplyAt: null, pinned: false,
          editedAt: null, createdAt: new Date().toISOString(), mine: true, reactions: [], attachments: [], pending: true,
        };
        qc.setQueryData<Pages>(key, (d) => upsertLatest(d, temp));
        return { tempId };
      },
      onSuccess: (m, v, ctx) => {
        if (ctx?.tempId) {
          qc.setQueryData<Pages>(['messenger', 'messages', v.roomId], (d) => upsertLatest(d, m, ctx.tempId));
          qc.invalidateQueries({ queryKey: ['messenger', 'rooms'] });
          qc.invalidateQueries({ queryKey: ['messenger', 'room', v.roomId] });
        } else refreshRoom(v.roomId);
      },
      onError: (e, v, ctx) => {
        if (ctx?.tempId) qc.setQueryData<Pages>(['messenger', 'messages', v.roomId], (d) => removeFromPages(d, ctx.tempId!));
        onError(e as Error);
      },
    }),
    edit: useMutation({
      mutationFn: (v: { id: string; roomId: string; body: string; mentionIds?: string[] }) => apiPatch<ChatMessage>(`/messenger/messages/${v.id}`, { body: v.body, mentionIds: v.mentionIds }),
      onSuccess: (_m, v) => refreshRoom(v.roomId),
      onError,
    }),
    remove: useMutation({
      mutationFn: (v: { id: string; roomId: string }) => apiDelete(`/messenger/messages/${v.id}`),
      onSuccess: (_m, v) => refreshRoom(v.roomId),
      onError,
    }),
    react: useMutation({
      mutationFn: (v: { id: string; roomId: string; emoji: string }) => apiPost(`/messenger/messages/${v.id}/reactions`, { emoji: v.emoji }),
      onSuccess: (_m, v) => refreshRoom(v.roomId),
      onError,
    }),
    pin: useMutation({
      mutationFn: (v: { id: string; roomId: string; pinned: boolean }) => (v.pinned ? apiPost(`/messenger/messages/${v.id}/pin`) : apiDelete(`/messenger/messages/${v.id}/pin`)),
      onSuccess: (_m, v) => refreshRoom(v.roomId),
      onError,
    }),
    read: useMutation({
      mutationFn: (roomId: string) => apiPost(`/messenger/rooms/${roomId}/read`),
      // 대화 목록 전체를 다시 부르지 않고 그 방의 안 읽음 숫자만 바로 0 으로
      onSuccess: (_r, roomId) => {
        qc.setQueryData<RoomListItem[]>(['messenger', 'rooms'], (list) =>
          list?.map((r) => (r.id === roomId && (r.unread || r.mentionCount) ? { ...r, unread: 0, mentionCount: 0 } : r)),
        );
        qc.invalidateQueries({ queryKey: ['messenger', 'unread'] });
      },
    }),
    join: useMutation({ mutationFn: (roomId: string) => apiPost(`/messenger/rooms/${roomId}/join`), onSuccess: (_m, id) => { refreshRoom(id); qc.invalidateQueries({ queryKey: ['messenger', 'browse'] }); }, onError }),
    leave: useMutation({ mutationFn: (roomId: string) => apiPost(`/messenger/rooms/${roomId}/leave`), onSuccess: (_m, id) => refreshRoom(id), onError }),
    mute: useMutation({ mutationFn: (v: { roomId: string; muted: boolean }) => apiPatch(`/messenger/rooms/${v.roomId}/me`, { muted: v.muted }), onSuccess: (_m, v) => { refreshRoom(v.roomId); qc.invalidateQueries({ queryKey: ['messenger', 'unread'] }); }, onError }),
    update: useMutation({
      mutationFn: (v: { roomId: string; name?: string; topic?: string | null; isPrivate?: boolean; archived?: boolean }) => apiPatch<RoomDetail>(`/messenger/rooms/${v.roomId}`, { name: v.name, topic: v.topic, isPrivate: v.isPrivate, archived: v.archived }),
      onSuccess: (_m, v) => refreshRoom(v.roomId),
      onError,
    }),
    addMembers: useMutation({ mutationFn: (v: { roomId: string; userIds: string[] }) => apiPost<RoomDetail>(`/messenger/rooms/${v.roomId}/members`, { userIds: v.userIds }), onSuccess: (_m, v) => refreshRoom(v.roomId), onError }),
    removeMember: useMutation({ mutationFn: (v: { roomId: string; userId: string }) => apiDelete(`/messenger/rooms/${v.roomId}/members/${v.userId}`), onSuccess: (_m, v) => refreshRoom(v.roomId), onError }),
    createRoom: useMutation({
      mutationFn: (v: { type: 'CHANNEL' | 'GROUP'; name?: string; topic?: string; isPrivate?: boolean; memberIds: string[] }) => apiPost<{ id: string }>('/messenger/rooms', v),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['messenger', 'rooms'] }),
      onError,
    }),
    openDm: useMutation({
      mutationFn: (userId: string) => apiPost<{ id: string }>('/messenger/dm', { userId }),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['messenger', 'rooms'] }),
      onError,
    }),
    toTask: useMutation({
      mutationFn: (v: { id: string; title?: string; dueDate?: string; assigneeIds?: string[] }) => apiPost<{ id: string; title: string }>(`/messenger/messages/${v.id}/task`, { title: v.title, dueDate: v.dueDate, assigneeIds: v.assigneeIds }),
      onError,
    }),
  };
}

/** 대화방 첨부 업로드 (대화방에 연결된 비공개 파일 — 참여자만 내려받기 가능) */
/** 이보다 큰 파일은 서버리스 요청 본문 한도(약 4.5MB)를 피해 스토리지로 직접 올린다 (최대 MAX_LARGE_UPLOAD_MB) */
const DIRECT_UPLOAD_FROM = 3.5 * 1024 * 1024;

export async function uploadAttachment(roomId: string, file: File, onProgress?: (loaded: number, total: number) => void): Promise<Attachment> {
  if (file.size > DIRECT_UPLOAD_FROM) {
    return uploadDirect(file, { target: { targetType: 'CHAT_ROOM', targetId: roomId }, onProgress });
  }
  const fd = new FormData();
  fd.append('targetType', 'CHAT_ROOM');
  fd.append('targetId', roomId);
  fd.append('file', file);
  return api<Attachment>('/files', { method: 'POST', body: fd });
}
