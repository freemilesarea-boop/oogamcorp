import { describe, expect, it } from 'vitest';
import { detectIos, installUi } from './install-logic';

const base = { standalone: false, ios: false, canPrompt: false, iosHintDismissed: false };

describe('installUi', () => {
  it('standalone 으로 실행 중이면 아무것도 표시하지 않는다', () => {
    expect(installUi({ ...base, standalone: true, canPrompt: true })).toBe('none');
    expect(installUi({ ...base, standalone: true, ios: true })).toBe('none');
  });
  it('설치 프롬프트를 받았으면 앱 설치 버튼', () => {
    expect(installUi({ ...base, canPrompt: true })).toBe('prompt');
  });
  it('iOS 는 공유 → 홈 화면에 추가 안내, 닫으면 숨김', () => {
    expect(installUi({ ...base, ios: true })).toBe('ios-hint');
    expect(installUi({ ...base, ios: true, iosHintDismissed: true })).toBe('none');
  });
  it('그 외 브라우저는 표시하지 않음', () => {
    expect(installUi(base)).toBe('none');
  });
});

describe('detectIos', () => {
  it('iPhone·iPad·iPadOS 데스크톱 모드를 iOS 로 본다', () => {
    expect(detectIos('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(detectIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
    expect(detectIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(detectIos('Mozilla/5.0 (Linux; Android 14; Pixel 7)', 'Linux armv8l', 5)).toBe(false);
  });
});
