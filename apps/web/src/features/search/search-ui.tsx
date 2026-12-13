'use client';
import {
  Building2, CheckSquare, ClipboardList, Contact, Database, DoorOpen, FileSignature, FileText, FolderKanban, Inbox, Megaphone, Package, Paperclip, Rows3, Target, User, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { highlightParts, isDirectHref, type SearchType } from './search-utils';

export const SEARCH_TYPE_ICONS: Record<SearchType, LucideIcon> = {
  pages: FileText, tasks: CheckSquare, projects: FolderKanban, clients: Building2, contracts: FileSignature, contacts: Contact,
  employees: User, announcements: Megaphone, files: Paperclip, reports: Inbox, databases: Database, rows: Rows3,
  goals: Target,
  resources: DoorOpen,
  surveys: ClipboardList,
  assets: Package,
};

/** 검색어 강조 (React 텍스트 노드로만 렌더링 — HTML 주입 없음) */
export function Highlight({ text, q }: { text: string; q: string }) {
  const parts = highlightParts(text, q);
  return (
    <>
      {parts.map((p, i) =>
        p.match ? (
          <mark key={i} className="rounded-sm bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-700/60">{p.text}</mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** 결과 링크: 화면 경로는 클라이언트 이동, 파일 다운로드(API) 는 일반 링크 */
export function ResultLink({ href, className, children, onClick, ...rest }: { href: string; className?: string; children: React.ReactNode; onClick?: () => void } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  if (isDirectHref(href)) {
    return <a href={href} className={cn(className)} onClick={onClick} {...rest}>{children}</a>;
  }
  return <Link href={href} className={cn(className)} onClick={onClick} {...rest}>{children}</Link>;
}
