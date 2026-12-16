'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, BellRing, Send, Share, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiGet, apiPost } from '@/lib/api';

const SW_URL = '/sw.js';
const SW_SCOPE = '/admin';

interface PushStatus {
  enabled: boolean;
  publicKey: string | null;
  devices: number;
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** iOS 는 홈 화면에 추가한 앱(standalone)에서만 웹 푸시를 지원한다 (iOS 16.4+) */
export function iosNeedsInstall(): boolean {
  if (typeof window === 'undefined') return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

function keyToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (existing) return existing;
  await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
  return navigator.serviceWorker.ready;
}

/**
 * 관리자 화면을 열면 알림 권한과 상관없이 서비스 워커를 등록(또는 업데이트 확인)한다 — 오프라인 안내 페이지용.
 * 푸시 구독과 같은 스크립트·범위(/admin)를 쓰므로 등록은 하나만 생긴다.
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const run = () => void navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE }).catch(() => undefined);
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}

async function sendSubscription(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  await apiPost('/notifications/push/subscribe', { endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } });
}

async function subscribe(publicKey: string): Promise<void> {
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // 서버 키가 바뀐 경우(재발급) 기존 구독을 버리고 새로 만든다
  const key = keyToBytes(publicKey);
  const current = sub?.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await sendSubscription(sub);
}

/** 이 기기가 푸시를 받고 있는지 (알림 허용 + 구독 있음) */
export async function hasPushSubscription(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  return !!(await reg?.pushManager.getSubscription());
}

/** 알림 권한 요청 → 이 기기 푸시 구독 (메신저 알림 설정에서도 사용). 결과를 사용자에게 안내한다. */
export async function enablePushOnThisDevice(): Promise<boolean> {
  if (!pushSupported()) {
    toast.error(iosNeedsInstall() ? '아이폰은 Safari 공유 버튼 → 홈 화면에 추가 후, 홈 화면의 오감 앱에서 알림을 켜 주세요.' : '이 브라우저는 알림을 지원하지 않습니다.');
    return false;
  }
  const s = await apiGet<PushStatus>('/notifications/push/key').catch(() => null);
  if (!s?.enabled || !s.publicKey) {
    toast.error('서버에 휴대폰·PC 알림이 설정되어 있지 않습니다.');
    return false;
  }
  const p = await Notification.requestPermission();
  if (p !== 'granted') {
    toast.error('알림 권한이 허용되지 않았습니다. 브라우저(또는 휴대폰) 설정에서 오감 알림을 허용해 주세요.');
    return false;
  }
  try {
    await subscribe(s.publicKey);
    toast.success('이 기기에서 새 메시지 알림을 받습니다.');
    return true;
  } catch (e) {
    toast.error((e as Error).message || '알림을 켜지 못했습니다.');
    return false;
  }
}

/** 관리자 화면 공통: 알림 허용된 기기는 구독을 서버와 동기화하고, 서비스 워커 메시지로 알림 목록을 갱신 */
export function PushBridge() {
  const qc = useQueryClient();
  useEffect(() => registerServiceWorker(), []);
  useEffect(() => {
    if (!pushSupported()) return;
    const onMessage = (e: MessageEvent) => {
      const kind = (e.data as { kind?: string } | null)?.kind;
      if (kind === 'notification') void qc.invalidateQueries({ queryKey: ['notifications'] });
      if (kind === 'push-resubscribe') void sync();
    };
    const sync = async () => {
      if (Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
      if (!reg) return;
      const s = await apiGet<PushStatus>('/notifications/push/key').catch(() => null);
      if (s?.enabled && s.publicKey) await subscribe(s.publicKey).catch(() => undefined);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    void sync();
    // 앱 아이콘 숫자는 메신저 안 읽은 개수로 맞춘다 (MessengerAlerts)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [qc]);
  return null;
}

/** 알림 화면의 '이 기기에서 알림 받기' 설정 카드 */
export function PushSettingsCard() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [needsInstall, setNeedsInstall] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = useQuery({ queryKey: ['push-status'], queryFn: () => apiGet<PushStatus>('/notifications/push/status') });

  const refreshLocal = useCallback(async () => {
    const ok = pushSupported();
    setSupported(ok);
    setNeedsInstall(iosNeedsInstall());
    if (!ok) return;
    setPermission(Notification.permission);
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    setSubscribed(!!(await reg?.pushManager.getSubscription()));
  }, []);
  useEffect(() => void refreshLocal(), [refreshLocal]);

  const enable = async () => {
    if (!status.data?.publicKey) return;
    setBusy(true);
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
      if (p !== 'granted') {
        toast.error('알림 권한이 허용되지 않았습니다. 브라우저(또는 휴대폰) 설정에서 오감 알림을 허용해 주세요.');
        return;
      }
      await subscribe(status.data.publicKey);
      toast.success('이 기기에서 알림을 받습니다.');
    } catch (e) {
      toast.error((e as Error).message || '알림을 켜지 못했습니다.');
    } finally {
      setBusy(false);
      await refreshLocal();
      void status.refetch();
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await apiPost('/notifications/push/unsubscribe', { endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      toast.success('이 기기의 알림을 껐습니다.');
    } finally {
      setBusy(false);
      await refreshLocal();
      void status.refetch();
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const r = await apiPost<{ sent: number }>('/notifications/push/test');
      if (r.sent > 0) toast.success('테스트 알림을 보냈습니다.');
      else toast.error('알림을 받을 기기가 없습니다. 먼저 알림을 켜 주세요.');
    } finally {
      setBusy(false);
    }
  };

  if (status.isLoading || supported === null) return null;
  if (!status.data?.enabled) return null;

  return (
    <section className="mb-4 rounded-lg border border-border p-4" aria-label="기기 알림 설정">
      <div className="flex flex-wrap items-start gap-3">
        <Smartphone className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">휴대폰·PC 알림</p>
          {needsInstall ? (
            <p className="mt-1 text-sm text-muted-foreground">
              아이폰은 홈 화면에 추가한 앱에서만 알림을 받을 수 있습니다. Safari 아래쪽 <Share className="inline size-4 align-text-bottom" aria-label="공유" /> 버튼 → <b>홈 화면에 추가</b> 후, 홈 화면의 <b>오감</b> 앱을 열어 여기서 알림을 켜 주세요.
            </p>
          ) : !supported ? (
            <p className="mt-1 text-sm text-muted-foreground">이 브라우저는 알림을 지원하지 않습니다. Chrome·Edge·Safari 최신 버전에서 열어 주세요.</p>
          ) : permission === 'denied' ? (
            <p className="mt-1 text-sm text-muted-foreground">알림이 차단되어 있습니다. 브라우저 주소창의 사이트 설정(또는 휴대폰 설정 → 알림)에서 허용으로 바꾼 뒤 다시 시도해 주세요.</p>
          ) : subscribed ? (
            <p className="mt-1 text-sm text-muted-foreground">이 기기에서 멘션·업무·공지 알림을 받고 있습니다. (알림 받는 기기 {status.data.devices}대)</p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">앱을 닫아 두어도 멘션·업무 배정·공지 알림을 이 기기로 받습니다. 안드로이드는 Chrome 메뉴 → <b>앱 설치</b>(홈 화면에 추가)를 하면 더 편합니다.</p>
          )}
        </div>
        {supported && !needsInstall && permission !== 'denied' && (
          <div className="flex gap-2">
            {subscribed ? (
              <>
                <Button variant="outline" size="sm" onClick={test} loading={busy}><Send />테스트</Button>
                <Button variant="outline" size="sm" onClick={disable} loading={busy}><BellOff />알림 끄기</Button>
              </>
            ) : (
              <Button size="sm" onClick={enable} loading={busy}><BellRing />이 기기에서 알림 받기</Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
