'use client';
import { Download, Share, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { IOS_HINT_KEY, detectIos, installUi, type InstallUi } from './install-logic';

/** Chrome·Edge 등에서 발생하는 설치 프롬프트 이벤트 (표준 타입 없음) */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * 설치 상태 저장소 — beforeinstallprompt 는 화면이 그려지기 전에 올 수 있으므로 모듈 로드 시점부터 받아 둔다.
 */
let deferred: BeforeInstallPromptEvent | null = null;
let hintOpen = false;
let hintDismissed = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let snapshot: { canPrompt: boolean; hintOpen: boolean; hintDismissed: boolean } = { canPrompt: false, hintOpen: false, hintDismissed: false };
const refresh = () => {
  snapshot = { canPrompt: !!deferred, hintOpen, hintDismissed };
  emit();
};

if (typeof window !== 'undefined') {
  try {
    hintDismissed = localStorage.getItem(IOS_HINT_KEY) === 'dismissed';
  } catch {
    /* 저장소 차단 */
  }
  snapshot = { canPrompt: false, hintOpen, hintDismissed };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // 브라우저 기본 미니 배너 대신 메뉴의 '앱 설치' 로 안내
    deferred = e as BeforeInstallPromptEvent;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    refresh();
  });
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
const SERVER = { canPrompt: false, hintOpen: false, hintDismissed: true };

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** 현재 기기에서 보여 줄 설치 안내 종류 */
export function useInstallState(): { ui: InstallUi; ios: boolean; hintOpen: boolean } {
  const s = useSyncExternalStore(subscribe, () => snapshot, () => SERVER);
  // 표시 환경(standalone·iOS)은 클라이언트에서만 알 수 있으므로 마운트 후 계산 (hydration 불일치 방지)
  const [env, setEnv] = useState<{ standalone: boolean; ios: boolean } | null>(null);
  useEffect(() => {
    setEnv({ standalone: isStandalone(), ios: detectIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints) });
  }, []);
  if (!env) return { ui: 'none', ios: false, hintOpen: false };
  return { ui: installUi({ ...env, canPrompt: s.canPrompt, iosHintDismissed: s.hintDismissed }), ios: env.ios && !env.standalone, hintOpen: s.hintOpen };
}

async function promptInstall() {
  const e = deferred;
  if (!e) return;
  await e.prompt();
  const choice = await e.userChoice.catch(() => null);
  // 프롬프트는 한 번만 쓸 수 있다
  deferred = null;
  refresh();
  if (choice?.outcome === 'accepted') toast.success('오감 앱을 설치했습니다. 홈 화면(또는 앱 목록)에서 열 수 있어요.');
}

function dismissHint() {
  hintOpen = false;
  hintDismissed = true;
  try {
    localStorage.setItem(IOS_HINT_KEY, 'dismissed');
  } catch {
    /* 저장소 차단 */
  }
  refresh();
}

/** 계정 메뉴 항목: '앱 설치' (설치 가능할 때) / iOS 는 '홈 화면에 추가' 안내 다시 보기 */
export function InstallAppMenuItem() {
  const { ui, ios } = useInstallState();
  if (ui === 'prompt') {
    return <DropdownMenuItem onSelect={() => void promptInstall()}><Download /> 앱 설치</DropdownMenuItem>;
  }
  if (ios) {
    return (
      <DropdownMenuItem onSelect={() => { hintOpen = true; refresh(); }}>
        <Download /> 앱 설치 (홈 화면에 추가)
      </DropdownMenuItem>
    );
  }
  return null;
}

/** iPhone·iPad Safari: 공유 → 홈 화면에 추가 안내 (닫으면 다시 표시하지 않음, 계정 메뉴에서 다시 열 수 있음) */
export function IosInstallHint() {
  const { ui, ios, hintOpen: forced } = useInstallState();
  if (!ios || (ui !== 'ios-hint' && !forced)) return null;
  return (
    <div
      role="note"
      aria-label="앱 설치 안내"
      className="fixed inset-x-3 z-40 mx-auto max-w-md rounded-xl border border-border bg-background/95 p-3 pr-10 text-[13px] leading-relaxed shadow-lg backdrop-blur bottom-[calc(var(--tabbar-h,0px)+0.75rem)]"
    >
      <p className="font-medium">오감을 앱처럼 쓰기</p>
      <p className="mt-0.5 text-muted-foreground">
        Safari 아래쪽 <Share className="inline size-4 align-text-bottom" aria-label="공유" /> <b>공유</b> 버튼 → <b>홈 화면에 추가</b>를 누르면 홈 화면에서 바로 열고 알림도 받을 수 있어요.
      </p>
      <button type="button" onClick={dismissHint} className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:bg-muted" aria-label="앱 설치 안내 닫기">
        <X className="size-4" />
      </button>
    </div>
  );
}
