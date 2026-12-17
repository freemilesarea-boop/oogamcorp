import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import type { Extensions } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { mediaExtensions } from '../media';
import { Callout } from './callout';
import { editorBlockExtensions, type EditorBlockOptions } from './editor-extensions';
import { FileAttachment } from './file-attachment';
import { InlineComment } from './inline-comment';
import { InlineDatabase } from './inline-database';
import { buildMention, MentionView, type MentionOptionsExtra } from './mention';
import { ButtonBlock } from './button-block';
import { DateMention } from './date-mention';
import { SyncedBlock } from './synced-block';
import { SlashCommand, type SlashItem } from './slash-command';
import { DocTableCell, DocTableHeader } from './table';
import { Toggle, ToggleContent, ToggleSummary } from './toggle';
import { BlockFlow } from './block-flow';

export const SAFE_URL = /^(https?:|mailto:|tel:|\/|#)/i;

/** 공동 편집 연결 (Hocuspocus 제공자 또는 API 동기화) — Yjs 문서와 커서 공유(awareness) */
export interface CollabProvider {
  document: Y.Doc;
  awareness: Awareness | null;
}

export interface BuildOptions {
  /** 실시간 협업 (Yjs). 지정 시 히스토리는 Collaboration 확장이 담당 */
  collab?: { provider: CollabProvider; user: { name: string; color: string } };
  /** @사람·@문서 언급 (편집 모드). 없으면 렌더링만 */
  mention?: MentionOptionsExtra;
  /** 슬래시 메뉴 항목 (편집 모드에서만) */
  getSlashItems?: () => SlashItem[];
  placeholder?: string;
  /** 편집기 고도화: 블록 메뉴·링크 페이지 이동 */
  blocks?: EditorBlockOptions;
  /** 15단계: 지금 문서 (동기화 블록 권한·버튼의 하위 문서) */
  pageId?: string;
  /** 15단계: 현재 사용자 (날짜 리마인더·버튼 {{나}}) */
  currentUser?: { id: string; name: string } | null;
  /** 동기화 블록 안쪽 편집기: 동기화 블록·인라인 DB 를 넣지 않는다 */
  nested?: boolean;
}

/** 에디터/미리보기에서 공통으로 사용하는 Tiptap 확장 구성 (서버 저장 JSON 스키마와 동일해야 함) */
export function buildExtensions(opts: BuildOptions = {}): Extensions {
  const exts: Extensions = [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false, ...(opts.collab ? { history: false } : {}) }),
    Placeholder.configure({
      includeChildren: true,
      placeholder: ({ node }) => {
        if (node.type.name === 'heading') return `제목 ${node.attrs.level}`;
        if (node.type.name === 'toggleSummary') return '토글 제목';
        return opts.placeholder ?? "'/' 를 입력해 블록을 추가하세요";
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: true, cellMinWidth: 60, HTMLAttributes: { class: 'doc-table' } }),
    TableRow,
    DocTableHeader,
    DocTableCell,
    // 이미지(크기 조절·정렬·캡션)·갤러리·동영상·오디오·PDF 블록 + 업로드 자리 표시 (13단계 media/)
    ...mediaExtensions(),
    Link.configure({
      openOnClick: false,
      autolink: true,
      defaultProtocol: 'https',
      HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      isAllowedUri: (url) => SAFE_URL.test(url.trim()),
    }),
    Toggle,
    ToggleSummary,
    ToggleContent,
    BlockFlow,
    Callout,
    FileAttachment,
    opts.mention ? buildMention(opts.mention) : MentionView,
    DateMention.configure({ currentUserId: opts.currentUser?.id ?? null }),
    ButtonBlock.configure({ pageId: opts.pageId ?? null, currentUserName: opts.currentUser?.name ?? null, onOpenPage: opts.mention?.onOpenPage ?? opts.blocks?.onOpenPage }),
    InlineComment,
    ...editorBlockExtensions(opts.blocks),
  ];
  if (!opts.nested) {
    exts.push(InlineDatabase);
    exts.push(SyncedBlock.configure({
      pageId: opts.pageId ?? null,
      nestedExtensions: () => buildExtensions({ nested: true, pageId: opts.pageId, currentUser: opts.currentUser, mention: opts.mention, blocks: { onOpenPage: opts.blocks?.onOpenPage }, placeholder: '동기화 블록 내용을 입력하세요' }),
    }));
  }
  if (opts.getSlashItems) exts.push(SlashCommand.configure({ getItems: opts.getSlashItems }));
  if (opts.collab) {
    exts.push(Collaboration.configure({ document: opts.collab.provider.document, field: 'default' }));
    if (opts.collab.provider.awareness) exts.push(CollaborationCursor.configure({ provider: opts.collab.provider, user: opts.collab.user }));
  }
  return exts;
}

/** 사용자별 커서 색상 (단색 계열, 대비 확보) */
export function userColor(id: string): string {
  const palette = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#4f46e5'];
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}
