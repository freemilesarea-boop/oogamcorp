import type { Editor } from '@tiptap/react';
import { AlarmClock, CalendarDays, MousePointerClick, Repeat2 } from 'lucide-react';
import { dateCandidates } from './date-parse';
import type { SlashItem } from './slash-command';
import { createSyncedBlock } from './synced-block';

/** 15단계 슬래시 항목: 동기화 블록 · 버튼 · 날짜 · 리마인더 */
export function advancedSlashItems(pageId: string): SlashItem[] {
  const tomorrow9 = () => dateCandidates('리마인더')[0];
  const today = () => dateCandidates('오늘')[0];
  return [
    {
      key: 'synced-block',
      group: 'advanced',
      title: '동기화 블록',
      description: '여러 문서에 같은 내용을 두고 한 곳에서 고치면 모두 바뀜 (선택한 내용으로 시작)',
      keywords: ['synced', 'sync', '동기화', '싱크', '공유 블록', '복제'],
      icon: Repeat2,
      run: (e: Editor) => void createSyncedBlock(e, pageId),
    },
    {
      key: 'button-block',
      group: 'advanced',
      title: '버튼',
      description: '누르면 정해 둔 내용(할 일 등)을 넣거나 하위 문서를 만듦',
      keywords: ['button', 'template', '버튼', '템플릿', '자동'],
      icon: MousePointerClick,
      run: (e: Editor) => e.chain().focus().insertButtonBlock().run(),
    },
    {
      key: 'date-mention',
      group: 'advanced',
      title: '날짜',
      description: '오늘 날짜를 넣고 눌러서 바꿈 (@내일, @12/25 로도 넣을 수 있음)',
      keywords: ['date', 'today', '날짜', '오늘', '일정'],
      icon: CalendarDays,
      run: (e: Editor) => { const d = today(); e.chain().focus().insertDateMention({ date: d.date, time: null }).run(); },
    },
    {
      key: 'reminder',
      group: 'advanced',
      title: '리마인더',
      description: '정한 시각에 알림함·메신저로 알림 (기본: 내일 오전 9시)',
      keywords: ['reminder', 'remind', 'alarm', '리마인더', '알림', '알람'],
      icon: AlarmClock,
      run: (e: Editor) => { const d = tomorrow9(); e.chain().focus().insertDateMention({ date: d.date, time: d.time, reminder: true }).run(); },
    },
  ];
}
