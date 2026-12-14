import type { Editor } from '@tiptap/react';
import { Calendar, GalleryHorizontalEnd, GanttChart, KanbanSquare, Link2, List, Table2 } from 'lucide-react';
import { toast } from 'sonner';
import { createDatabase } from '@/features/databases/api';
import type { ViewType } from '@/features/databases/types';
import type { SlashItem } from './slash-command';

const GROUP = 'database' as const;

const INLINE_KINDS: { key: string; type: ViewType; title: string; description: string; icon: SlashItem['icon']; keywords: string[] }[] = [
  { key: 'db-table', type: 'TABLE', title: '표 데이터베이스(인라인)', description: '이 문서 안에 표 형식 데이터베이스', icon: Table2, keywords: ['database', 'db', 'table', '데이터베이스', '표', '디비'] },
  { key: 'db-board', type: 'BOARD', title: '보드', description: '상태별 칸반 보드 데이터베이스', icon: KanbanSquare, keywords: ['database', 'board', 'kanban', '보드', '칸반', '데이터베이스'] },
  { key: 'db-calendar', type: 'CALENDAR', title: '캘린더', description: '날짜별 캘린더 데이터베이스', icon: Calendar, keywords: ['database', 'calendar', '캘린더', '달력', '데이터베이스'] },
  { key: 'db-list', type: 'LIST', title: '리스트', description: '목록 형식 데이터베이스', icon: List, keywords: ['database', 'list', '리스트', '목록', '데이터베이스'] },
  { key: 'db-gallery', type: 'GALLERY', title: '갤러리', description: '카드 형식 데이터베이스', icon: GalleryHorizontalEnd, keywords: ['database', 'gallery', '갤러리', '카드', '데이터베이스'] },
  { key: 'db-timeline', type: 'TIMELINE', title: '타임라인', description: '기간 막대 형식 데이터베이스', icon: GanttChart, keywords: ['database', 'timeline', 'gantt', '타임라인', '간트', '데이터베이스'] },
];

const newBlockId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

/** 새 인라인 데이터베이스를 만들고(문서 소속) 현재 위치에 블록 삽입 */
export async function insertNewInlineDatabase(editor: Editor, pageId: string, type: ViewType) {
  const pos = editor.state.selection.from;
  const id = toast.loading('데이터베이스를 만드는 중…');
  try {
    const db = await createDatabase({ name: '제목 없는 데이터베이스', parentPageId: pageId, isInline: true, viewType: type });
    const at = Math.min(pos, editor.state.doc.content.size);
    editor.chain().focus().insertContentAt(at, { type: 'inlineDatabase', attrs: { databaseId: db.id, blockId: null, linked: false } }).run();
    toast.success('데이터베이스를 추가했습니다.', { id });
  } catch (e) {
    toast.error((e as Error).message, { id });
  }
}

/** 슬래시 메뉴 '데이터베이스' 그룹 */
export function databaseSlashItems(pageId: string): SlashItem[] {
  return [
    ...INLINE_KINDS.map((k) => ({
      key: k.key,
      group: GROUP,
      title: k.title,
      description: k.description,
      keywords: k.keywords,
      icon: k.icon,
      run: (e: Editor) => void insertNewInlineDatabase(e, pageId, k.type),
    })),
    {
      key: 'db-linked',
      group: GROUP,
      title: '기존 데이터베이스 연결',
      description: '다른 데이터베이스를 이 문서에 별도 보기로 표시 (linked view)',
      keywords: ['database', 'linked', 'link', '연결', '데이터베이스', '링크'],
      icon: Link2,
      run: (e: Editor) => e.chain().focus().insertInlineDatabase({ databaseId: null, blockId: newBlockId(), linked: true }).run(),
    },
  ];
}
