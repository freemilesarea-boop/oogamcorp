'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, Check, MessageCircle, Smartphone, Volume2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { enablePushOnThisDevice, hasPushSubscription, pushSupported } from '@/features/push/push';
import { useRooms, useUnread, type RoomListItem } from './api';

/**
 * 메신저 새 메시지 알림 (화면을 보고 있을 때)
 * - 소리(띵동) + 화면 오른쪽 아래 팝업, 누르면 그 대화로 이동
 * - 탭이 숨겨져 있고 이 기기에 푸시가 없으면 시스템 알림 (푸시가 있으면 서버 푸시가 대신 울림 — 중복 방지)
 * - 앱 아이콘 숫자·브라우저 탭 제목 "(3) …" 에 안 읽은 메시지 수
 * 화면을 보고 있는 동안에는 서버가 푸시를 보내지 않는다 (isWatching).
 */

// ───────────── 설정 (이 기기·브라우저에 저장) ─────────────

export interface AlertPrefs {
  sound: boolean;
  popup: boolean;
}
const PREFS_KEY = 'oogam.messenger.alerts';
const DEFAULT_PREFS: AlertPrefs = { sound: true, popup: true };
const prefListeners = new Set<() => void>();
let prefsCache: AlertPrefs | null = null;

export function parsePrefs(raw: string | null): AlertPrefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<AlertPrefs>) : {};
    return { sound: v.sound !== false, popup: v.popup !== false };
  } catch {
    return DEFAULT_PREFS;
  }
}
function readPrefs(): AlertPrefs {
  if (prefsCache) return prefsCache;
  try {
    prefsCache = parsePrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    prefsCache = DEFAULT_PREFS;
  }
  return prefsCache;
}
function writePrefs(p: AlertPrefs) {
  prefsCache = p;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* 저장 불가(사생활 모드 등)여도 이번 방문 동안은 적용 */
  }
  prefListeners.forEach((l) => l());
}
export function useAlertPrefs(): [AlertPrefs, (p: AlertPrefs) => void] {
  const prefs = useSyncExternalStore(
    (l) => {
      prefListeners.add(l);
      const onStorage = (e: StorageEvent) => {
        if (e.key === PREFS_KEY) {
          prefsCache = null;
          l();
        }
      };
      window.addEventListener('storage', onStorage);
      return () => {
        prefListeners.delete(l);
        window.removeEventListener('storage', onStorage);
      };
    },
    readPrefs,
    () => DEFAULT_PREFS,
  );
  return [prefs, writePrefs];
}

// ───────────── 소리 ─────────────

let audio: AudioContext | null = null;
function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  audio ??= new Ctor();
  return audio;
}
/** 브라우저는 사용자가 화면을 한 번 누른 뒤에만 소리를 허용한다 → 첫 클릭·키 입력 때 오디오를 깨워 둔다 */
function unlockAudioOnce() {
  const unlock = () => {
    const c = audioContext();
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}
let lastChime = 0;
/** 짧은 "띵동" (파일 없이 생성). 1.5초 안에 여러 개가 와도 한 번만 */
export function playChime(): void {
  const c = audioContext();
  if (!c || c.state !== 'running') return;
  const now = Date.now();
  if (now - lastChime < 1500) return;
  lastChime = now;
  const t0 = c.currentTime;
  for (const [freq, start] of [[880, 0], [1318.5, 0.13]] as const) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + start);
    gain.gain.exponentialRampToValueAtTime(0.22, t0 + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + 0.45);
    osc.connect(gain).connect(c.destination);
    osc.start(t0 + start);
    osc.stop(t0 + start + 0.5);
  }
}

// ───────────── 새 메시지 판별 (순수 함수 — 테스트 대상) ─────────────

/** 안 읽은 수가 늘어난 대화 (알림 끈 대화·지금 보고 있는 대화 제외), 최근 메시지 순 */
export function roomsWithNewMessages(prev: ReadonlyMap<string, number>, rooms: readonly RoomListItem[], watchingRoomId: string | null): RoomListItem[] {
  return rooms
    .filter((r) => !r.muted && !r.archived && r.id !== watchingRoomId && r.unread > (prev.get(r.id) ?? 0) && r.lastMessage)
    .sort((a, b) => (b.lastMessage!.createdAt > a.lastMessage!.createdAt ? 1 : -1));
}

/** 탭 제목 앞에 "(3) " — 이미 붙은 숫자는 바꾼다 */
export function titleWithCount(title: string, n: number): string {
  const base = title.replace(/^\(\d+\+?\)\s/, '');
  return n > 0 ? `(${n > 99 ? '99+' : n}) ${base}` : base;
}

export function alertText(r: RoomListItem): { title: string; body: string } {
  const author = r.lastMessage?.authorName ?? '오감 알림';
  const title = r.type === 'CHANNEL' ? `${author} · #${r.name}` : r.type === 'GROUP' ? `${author} · ${r.name}` : r.type === 'DM' ? author : r.name;
  return { title, body: r.lastMessage?.body || '파일을 보냈습니다' };
}

/** 지금 화면에 열려 보이는 대화 (메신저 화면 + 탭이 보일 때만) */
function watchingRoom(rooms: readonly RoomListItem[]): string | null {
  if (document.visibilityState !== 'visible' || !location.pathname.startsWith('/admin/messenger')) return null;
  const q = new URLSearchParams(location.search).get('room');
  if (q) return q;
  // 넓은 화면은 방을 고르지 않아도 기본 채널이 열려 있다 (messenger-page 와 같은 규칙)
  return window.innerWidth >= 768 ? (rooms.find((r) => r.isDefault)?.id ?? rooms[0]?.id ?? null) : null;
}

const roomLink = (id: string) => `/admin/messenger?room=${id}`;

// ───────────── 셸에 한 번 마운트 ─────────────

/** 안 읽은 메시지 합계 (알림 끈 대화 제외 — 서버 unreadSummary 와 같은 규칙) */
export function unreadTotal(rooms: readonly RoomListItem[]): number {
  return rooms.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0);
}

export function MessengerAlerts({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();
  const rooms = useRooms(enabled);
  const unread = useUnread(enabled);
  const [prefs] = useAlertPrefs();
  const prev = useRef<Map<string, number> | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => (enabled ? unlockAudioOnce() : undefined), [enabled]);

  // 새 메시지 → 소리·팝업 (또는 시스템 알림)
  useEffect(() => {
    const list = rooms.data;
    if (!enabled || !list) return;
    const before = prev.current;
    prev.current = new Map(list.map((r) => [r.id, r.unread]));
    if (!before) return; // 처음 불러온 목록은 알리지 않는다
    const fresh = roomsWithNewMessages(before, list, watchingRoom(list));
    if (!fresh.length) return;
    // 사이드바·하단 탭의 '메신저' 숫자도 바로 맞춘다
    void qc.invalidateQueries({ queryKey: ['messenger', 'unread'] });
    const p = prefsRef.current;
    const top = fresh[0];
    const { title, body } = alertText(top);
    if (document.visibilityState === 'visible') {
      if (p.sound) playChime();
      if (p.popup) {
        toast(title, {
          id: `chat-${top.id}`,
          description: fresh.length > 1 ? `${body}\n외 ${fresh.length - 1}개 대화에 새 메시지` : body,
          action: { label: '열기', onClick: () => router.push(roomLink(top.id)) },
          duration: 6000,
          icon: <MessageCircle className="size-4 text-accent" />,
        });
      }
      return;
    }
    // 탭이 숨겨져 있음: 이 기기에 푸시가 있으면 서버 푸시가 알림을 띄운다
    void (async () => {
      if (await hasPushSubscription()) return;
      if (p.sound) playChime();
      if (p.popup && pushSupported() && Notification.permission === 'granted') {
        const reg = await navigator.serviceWorker.getRegistration('/admin');
        await reg?.showNotification(title, { body, tag: `chat-${top.id}`, icon: '/pwa/icon-192.png', badge: '/pwa/badge-96.png', data: { link: roomLink(top.id) }, lang: 'ko' }).catch(() => undefined);
      }
    })();
  }, [enabled, rooms.data, router, qc]);

  // 앱 아이콘 숫자 + 탭 제목
  // 대화 목록이 있으면 그 합계(팝업과 같은 시점에 갱신), 없으면 요약 API
  const fromRooms = rooms.data ? unreadTotal(rooms.data) : undefined;
  const total = enabled ? (fromRooms ?? unread.data?.total ?? 0) : 0;
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (total > 0) void nav.setAppBadge?.(total).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
    const apply = () => {
      const next = titleWithCount(document.title, total);
      if (next !== document.title) document.title = next;
    };
    apply();
    // 페이지를 옮기면 Next 가 제목을 다시 쓰므로 다시 붙인다
    const titleEl = document.querySelector('head > title');
    const obs = titleEl ? new MutationObserver(apply) : null;
    if (titleEl) obs!.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => obs?.disconnect();
  }, [total]);

  return null;
}

// ───────────── 메신저 화면의 알림 설정 메뉴 ─────────────

export function AlertSettingsMenu() {
  const [prefs, setPrefs] = useAlertPrefs();
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  useEffect(() => {
    void hasPushSubscription().then(setPushOn);
  }, []);
  const toggle = (k: keyof AlertPrefs) => setPrefs({ ...prefs, [k]: !prefs[k] });
  const Mark = ({ on }: { on: boolean }) => (on ? <Check className="ml-auto size-4" /> : <span className="ml-auto text-xs text-muted-foreground">꺼짐</span>);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-md p-1.5 hover:bg-muted" aria-label="메신저 알림 설정">
        {prefs.sound || prefs.popup ? <BellRing className="size-4" /> : <Bell className="size-4 text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>새 메시지 알림 (이 기기)</DropdownMenuLabel>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); toggle('sound'); if (!prefs.sound) { const c = audioContext(); void c?.resume().then(() => { lastChime = 0; playChime(); }); } }}>
          <Volume2 className="size-4" />알림 소리<Mark on={prefs.sound} />
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); toggle('popup'); }}>
          <Bell className="size-4" />화면 팝업<Mark on={prefs.popup} />
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); const c = audioContext(); void c?.resume().then(() => { lastChime = 0; playChime(); }); }}>
          <Volume2 className="size-4" />소리 미리 듣기
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {pushOn ? (
          <DropdownMenuItem disabled><Smartphone className="size-4" />휴대폰·PC 알림 받는 중<Check className="ml-auto size-4" /></DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); void enablePushOnThisDevice().then((ok) => ok && setPushOn(true)); }}>
            <Smartphone className="size-4" />앱을 닫아도 알림 받기 (켜기)
          </DropdownMenuItem>
        )}
        <p className="px-2 pb-1.5 pt-1 text-[11.5px] leading-snug text-muted-foreground">대화방별 알림 끄기는 대화방 위쪽 메뉴에서 할 수 있습니다.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
