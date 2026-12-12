/** PWA 설치 안내 판단 (순수 함수 — 단위 테스트 대상) */
export type InstallUi = 'none' | 'prompt' | 'ios-hint';

export const IOS_HINT_KEY = 'oogam-ios-install-hint';

export interface InstallEnv {
  /** 이미 홈 화면 앱(standalone)으로 실행 중 */
  standalone: boolean;
  /** iPhone·iPad (beforeinstallprompt 미지원) */
  ios: boolean;
  /** beforeinstallprompt 이벤트를 받아 둠 (Chrome·Edge·삼성 인터넷 등) */
  canPrompt: boolean;
  /** iOS 안내를 닫은 적 있음 (localStorage) */
  iosHintDismissed: boolean;
}

export function installUi(env: InstallEnv): InstallUi {
  if (env.standalone) return 'none';
  if (env.canPrompt) return 'prompt';
  if (env.ios && !env.iosHintDismissed) return 'ios-hint';
  return 'none';
}

/** iPadOS 13+ 는 데스크톱 Safari 처럼 MacIntel 로 보이므로 터치 지점 수로 구분 */
export function detectIos(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  return /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}
