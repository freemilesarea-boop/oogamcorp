import type { Editor } from '@tiptap/react';
import type { LucideIcon } from 'lucide-react';

/**
 * 선택 영역 서식 메뉴(버블 메뉴)에 다른 모듈이 버튼을 추가하는 확장 지점.
 * 예) 선택 영역 댓글: 자기 모듈에서 `bubbleMenuExtras.push({ key: 'comment', label: '댓글', icon: MessageSquare, run })`
 * 하거나, 이 배열에 한 줄 추가한다. 버튼은 서식 버튼 오른쪽에 order 순으로 표시된다.
 */
export interface BubbleMenuExtra {
  key: string;
  label: string;
  icon: LucideIcon;
  /** 클릭 시 실행 (선택 영역은 editor.state.selection) */
  run: (editor: Editor) => void;
  /** 표시 여부 (기본: 항상) */
  isVisible?: (editor: Editor) => boolean;
  /** 눌림 상태 */
  isActive?: (editor: Editor) => boolean;
  /** 정렬 순서 (작을수록 앞, 기본 100) */
  order?: number;
  /** 버튼 옆에 글자도 표시 (예: '댓글') */
  showLabel?: boolean;
}

export const bubbleMenuExtras: BubbleMenuExtra[] = [];

/** 중복 key 는 교체 */
export function registerBubbleMenuExtra(extra: BubbleMenuExtra): void {
  const i = bubbleMenuExtras.findIndex((e) => e.key === extra.key);
  if (i >= 0) bubbleMenuExtras[i] = extra;
  else bubbleMenuExtras.push(extra);
}
