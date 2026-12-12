import { PrintShell } from '@/features/hr/print-shell';

/** 인쇄 전용 화면 (워크스페이스 메뉴 없이 A4 문서만) */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <PrintShell>{children}</PrintShell>;
}
