import { Bookmark, Columns2, Columns3, Columns4, FileSymlink, ListTree, MonitorPlay, Sigma, SquareFunction } from 'lucide-react';
import type { SlashItem } from './slash-command';

/** 편집기 고도화 블록 (단 나누기·목차·수식·북마크·임베드·링크 페이지) */
export function editorSlashItems(): SlashItem[] {
  const cols = (n: number, icon: SlashItem['icon']): SlashItem => ({
    key: `columns${n}`,
    title: `${n}단`,
    description: `${n}개 열로 나누기`,
    keywords: ['columns', 'column', 'layout', '단', '열', '나누기', `${n}col`, `${n}단`],
    icon,
    group: 'advanced',
    run: (e) => e.chain().focus().setColumns(n).run(),
  });
  return [
    {
      key: 'pageLink',
      title: '링크 페이지',
      description: '다른 문서로 가는 링크 카드',
      keywords: ['link to page', 'page', 'link', '링크', '페이지', '문서', '연결'],
      icon: FileSymlink,
      group: 'basic',
      run: (e) => e.chain().focus().insertPageLink().run(),
    },
    {
      key: 'bookmark',
      title: '웹 북마크',
      description: '링크 미리보기 카드',
      keywords: ['bookmark', 'link preview', 'url', 'web', '북마크', '링크', '미리보기', '웹'],
      icon: Bookmark,
      group: 'media',
      run: (e) => e.chain().focus().insertBookmark().run(),
    },
    {
      key: 'embed',
      title: '임베드',
      description: 'YouTube·Vimeo·Google 지도·Figma·Loom',
      keywords: ['embed', 'youtube', 'vimeo', 'video', 'map', 'google maps', 'figma', 'loom', '임베드', '유튜브', '영상', '지도', '피그마'],
      icon: MonitorPlay,
      group: 'media',
      run: (e) => e.chain().focus().insertEmbed().run(),
    },
    cols(2, Columns2),
    cols(3, Columns3),
    cols(4, Columns4),
    cols(5, Columns4),
    {
      key: 'toc',
      title: '목차',
      description: '제목으로 자동 생성되는 목차',
      keywords: ['toc', 'table of contents', 'outline', '목차', '차례'],
      icon: ListTree,
      group: 'advanced',
      run: (e) => e.chain().focus().insertTableOfContents().run(),
    },
    {
      key: 'math',
      title: '수식 블록',
      description: 'TeX 수식 (KaTeX)',
      keywords: ['math', 'equation', 'latex', 'tex', 'katex', 'formula', '수식', '방정식'],
      icon: Sigma,
      group: 'advanced',
      run: (e) => e.chain().focus().insertMathBlock().run(),
    },
    {
      key: 'mathInline',
      title: '인라인 수식',
      description: '문장 안의 수식',
      keywords: ['inline math', 'inline equation', 'math', 'latex', '인라인', '수식'],
      icon: SquareFunction,
      group: 'advanced',
      run: (e) => e.chain().focus().insertMathInline().run(),
    },
  ];
}
