'use client';
import { useSyncExternalStore } from 'react';

/**
 * 선택 영역 댓글 ↔ 댓글 패널 연결용 작은 전역 상태.
 * 본문의 강조를 누르거나 새 선택 영역 댓글을 달면 focusThread(id) → 문서 화면이 댓글 패널을 열고 해당 스레드로 이동한다.
 */
let focused: { id: string; nonce: number } | null = null;
const listeners = new Set<() => void>();

export function focusThread(id: string) {
  focused = { id, nonce: Date.now() };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useFocusedThread() {
  return useSyncExternalStore(subscribe, () => focused, () => null);
}
