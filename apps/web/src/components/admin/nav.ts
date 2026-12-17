import type { PermissionKey } from '@oogam/shared';
import {
  Bell, Building2, Calendar, CalendarCheck, Clock, MessagesSquare, CheckSquare, Database, FileText, Folder, FolderKanban, Globe, Handshake, Inbox, LayoutDashboard, Megaphone, Settings, Stamp, Users, Wallet,
  ClipboardCheck, Receipt, UserRound, DoorOpen,
  Target,
  ClipboardList,
  Package,
  MessageSquareHeart,
  Workflow,
  NotebookPen,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** 메뉴 표시 조건 (UX). 실제 접근 제어는 API 가 강제 */
  perm?: PermissionKey;
  shortcut?: string;
  /** 사이드바 구역 제목. 바로 앞 항목과 다를 때 제목을 표시한다 */
  section?: string;
  children?: { href: string; label: string; perm?: PermissionKey }[];
}

export const NAV: NavItem[] = [
  { href: '/admin', label: '대시보드', icon: LayoutDashboard, shortcut: 'G D' },
  { href: '/admin/messenger', label: '메신저', icon: MessagesSquare, perm: 'workspace.access', shortcut: 'G M' },
  { href: '/admin/my-tasks', label: '내 업무', icon: CheckSquare, perm: 'projects.read', shortcut: 'G T' },
  { href: '/admin/projects', label: '프로젝트', icon: FolderKanban, perm: 'projects.read', shortcut: 'G P' },
  { href: '/admin/docs', label: '문서', icon: FileText, perm: 'docs.read', shortcut: 'G O' },
  { href: '/admin/databases', label: '데이터베이스', icon: Database, perm: 'databases.read' },
  { href: '/admin/calendar', label: '캘린더', icon: Calendar, perm: 'calendar.read', shortcut: 'G C' },
  // 11단계: 목표·성과 관리(OKR)
  { href: '/admin/goals', label: '목표', icon: Target, perm: 'goals.read' },
  { href: '/admin/work-reports', label: '업무 보고', icon: NotebookPen, perm: 'workreports.write' },
  { href: '/admin/meetings', label: '회의록', icon: ScrollText, perm: 'meetings.write' },
  // 11단계: 회의실·장비 예약
  { href: '/admin/reservations', label: '예약', icon: DoorOpen, perm: 'reservations.read' },
  { href: '/admin/attendance', label: '출퇴근', icon: Clock, perm: 'attendance.use' },
  { href: '/admin/leave', label: '휴가', icon: CalendarCheck, perm: 'attendance.use' },
  { href: '/admin/approvals', label: '전자결재', icon: Stamp, perm: 'approvals.request' },
  {
    href: '/admin/finance', label: '재무', icon: Wallet, perm: 'finance.read',
    children: [
      { href: '/admin/finance', label: '재무 대시보드' },
      { href: '/admin/finance/revenue', label: '총 매출' },
      { href: '/admin/finance/budgets', label: '예산' },
      { href: '/admin/finance/transactions', label: '매출·지출' },
      { href: '/admin/finance/business-report', label: '경영 리포트' },
    ],
  },
  {
    href: '/admin/crm', label: '거래처', icon: Handshake, perm: 'crm.read',
    children: [
      { href: '/admin/crm', label: '거래처' },
      { href: '/admin/crm/contracts', label: '계약' },
    ],
  },
  { href: '/admin/employees', label: '직원', icon: Users, perm: 'employees.read' },
  { href: '/admin/teams', label: '부서', icon: Building2, perm: 'employees.read' },
  { href: '/admin/announcements', label: '공지', icon: Megaphone, perm: 'announcements.read' },
  { href: '/admin/files', label: '파일', icon: Folder, perm: 'files.read' },
  // 11단계: 사내 설문·투표
  { href: '/admin/surveys', label: '설문', icon: ClipboardList, perm: 'surveys.read' },
  { href: '/admin/reports', label: '받은 리포트', icon: Inbox, perm: 'reports.read' },
  // 12단계: 업무 자동화 규칙
  { href: '/admin/automations', label: '업무 자동화', icon: Workflow, perm: 'automations.read' },
  // 9단계: 인사 고도화
  { href: '/admin/hr/payroll', label: '급여명세서', icon: Receipt, perm: 'payroll.manage' },
  { href: '/admin/hr/checklists', label: '입사·퇴사', icon: ClipboardCheck, perm: 'employees.manage' },
  // 12단계: 인사평가·피드백 (주기 관리 하위 메뉴는 reviews.manage)
  {
    href: '/admin/reviews', label: '평가·피드백', icon: MessageSquareHeart, perm: 'reviews.read',
    children: [
      { href: '/admin/reviews', label: '내 평가·피드백' },
      { href: '/admin/reviews/cycles', label: '평가 주기 관리', perm: 'reviews.manage' },
      { href: '/admin/reviews/templates', label: '평가 양식', perm: 'reviews.manage' },
    ],
  },
  {
    href: '/admin/me', label: '내 정보', icon: UserRound,
    children: [
      { href: '/admin/me/payslips', label: '내 급여명세서' },
      { href: '/admin/me/certificates', label: '증명서 발급' },
      { href: '/admin/me/checklists', label: '내 체크리스트' },
      { href: '/admin/me/assets', label: '내 자산' },
    ],
  },
  // 11단계: 비품·자산 관리 (구입가·감가상각은 assets.cost)
  {
    href: '/admin/assets', label: '자산', icon: Package, perm: 'assets.read',
    children: [
      { href: '/admin/assets', label: '자산 목록' },
      { href: '/admin/assets/categories', label: '분류 설정' },
      { href: '/admin/assets/import', label: 'CSV 가져오기', perm: 'assets.manage' },
    ],
  },
  {
    href: '/admin/cms', label: '홈페이지 CMS', icon: Globe, perm: 'cms.read',
    children: [
      { href: '/admin/cms', label: 'CMS 개요' },
      { href: '/admin/cms/pages', label: '페이지·사이트 설정' },
      { href: '/admin/cms/business-areas', label: '사업 영역' },
      { href: '/admin/cms/brands', label: '브랜드·포트폴리오' },
      { href: '/admin/cms/posts', label: '뉴스·채용' },
      { href: '/admin/cms/inquiries', label: '문의 접수', perm: 'cms.inquiries' },
    ],
  },
  {
    href: '/admin/settings', label: '설정', icon: Settings,
    children: [
      { href: '/admin/settings', label: '내 계정' },
      { href: '/admin/settings/permissions', label: '역할·권한', perm: 'permissions.manage' },
      { href: '/admin/settings/audit-logs', label: '감사 로그', perm: 'audit.read' },
      { href: '/admin/settings/integrations', label: '외부 연동', perm: 'integrations.manage' },
      // 10단계: 오류·성능 모니터링 (백오피스 여부와 무관한 핵심 관리 화면)
      { href: '/admin/system', label: '시스템 상태', perm: 'system.monitor' },
    ],
  },
];

/**
 * 오감 워크스페이스 배포 메뉴: 사내 협업 기능을 맨 위 구역에, 홈페이지 CMS·설정을 '관리' 구역에 둔다.
 * 재무·전자결재는 이 배포에 없으므로 표시하지 않는다(화면·API 는 미들웨어에서 404).
 */
const WS = '오감 워크스페이스';
const byHref = (href: string) => NAV.find((n) => n.href === href)!;
export const WORKSPACE_NAV: NavItem[] = [
  { ...byHref('/admin'), label: '홈', section: WS },
  { ...byHref('/admin/messenger'), section: WS },
  { ...byHref('/admin/my-tasks'), section: WS },
  { ...byHref('/admin/calendar'), section: WS },
  { ...byHref('/admin/reservations'), section: WS },
  { ...byHref('/admin/docs'), section: WS },
  { ...byHref('/admin/databases'), section: WS },
  { ...byHref('/admin/projects'), section: WS },
  { ...byHref('/admin/goals'), section: WS },
  { ...byHref('/admin/work-reports'), section: WS },
  { ...byHref('/admin/meetings'), section: WS },
  { ...byHref('/admin/announcements'), section: WS },
  { ...byHref('/admin/files'), section: WS },
  { ...byHref('/admin/surveys'), section: WS },
  {
    ...byHref('/admin/employees'), label: '구성원', section: WS,
    children: [
      { href: '/admin/employees', label: '구성원·초대' },
      { href: '/admin/teams', label: '부서' },
    ],
  },
  { ...byHref('/admin/reports'), section: '관리' },
  { ...byHref('/admin/automations'), section: '관리' },
  { ...byHref('/admin/cms'), section: '관리' },
  { ...byHref('/admin/settings'), section: '관리' },
];

/** 전자결재·재무를 연 배포: 협업 구역 다음에 '경영' 구역을 둔다 (재무는 경영진 이상 권한에게만 보임) */
const BIZ = '경영';
export const BACKOFFICE_NAV: NavItem[] = [
  ...WORKSPACE_NAV.filter((n) => n.section === WS),
  { ...byHref('/admin/attendance'), section: '근태' },
  { ...byHref('/admin/leave'), section: '근태' },
  { ...byHref('/admin/me'), section: '근태' },
  { ...byHref('/admin/hr/payroll'), section: '인사' },
  { ...byHref('/admin/hr/checklists'), section: '인사' },
  { ...byHref('/admin/reviews'), section: '인사' },
  { ...byHref('/admin/approvals'), section: BIZ },
  { ...byHref('/admin/finance'), section: BIZ },
  { ...byHref('/admin/crm'), section: BIZ },
  { ...byHref('/admin/assets'), section: BIZ },
  ...WORKSPACE_NAV.filter((n) => n.section !== WS),
];

/**
 * 홈페이지 CMS 배포(Vercel)에서 보이는 메뉴. 사내 업무 시스템 메뉴는 표시하지 않으며,
 * 해당 화면·API 는 미들웨어에서 404 로 차단된다(메뉴 숨김에만 의존하지 않음).
 */
const CMS_SITE_NAV_HREFS = new Set(['/admin/cms', '/admin/settings']);
export function visibleNav(cmsSite: boolean, workspace = false, backoffice = false): NavItem[] {
  if (!cmsSite) return NAV;
  if (workspace && backoffice) return BACKOFFICE_NAV;
  if (workspace) return WORKSPACE_NAV;
  return NAV.filter((n) => CMS_SITE_NAV_HREFS.has(n.href)).map((n) =>
    n.href === '/admin/settings' ? { ...n, children: [{ href: '/admin/settings', label: '내 계정' }, { href: '/admin/system', label: '시스템 상태', perm: 'system.monitor' }] } : n,
  );
}

export const NotificationsIcon = Bell;

const LABELS: Record<string, string> = {
  admin: '워크스페이스', messenger: '메신저', 'my-tasks': '내 업무', projects: '프로젝트', docs: '문서', databases: '데이터베이스', calendar: '캘린더',
  approvals: '전자결재', policies: '양식·규정', attendance: '출퇴근', leave: '휴가', finance: '재무', budgets: '예산', transactions: '매출·지출', employees: '직원', teams: '부서',
  announcements: '공지', files: '파일', cms: '홈페이지 CMS', brands: '브랜드', pages: '페이지', posts: '뉴스·채용',
  inquiries: '문의 접수', 'business-areas': '사업 영역', settings: '설정', permissions: '역할·권한', 'audit-logs': '감사 로그', notifications: '알림', search: '검색',
  reports: '받은 리포트', integrations: '외부 연동',
  crm: '거래처', contracts: '계약',
  system: '시스템 상태',
  hr: '인사', payroll: '급여명세서', checklists: '체크리스트', me: '내 정보', payslips: '급여명세서', certificates: '증명서',
  'business-report': '경영 리포트',
  goals: '목표',
  'work-reports': '업무 보고',
  meetings: '회의록',
  reservations: '예약',
  surveys: '설문', results: '결과', new: '새로 만들기', edit: '수정',
  assets: '자산', categories: '분류 설정', import: 'CSV 가져오기', labels: '라벨 인쇄',
  reviews: '평가·피드백', cycles: '평가 주기', templates: '평가 양식', participants: '평가', peer: '동료 평가', calibration: '보정',
  automations: '업무 자동화',
};

export function breadcrumbFor(pathname: string): { href: string; label: string }[] {
  const parts = pathname.split('/').filter(Boolean);
  const out: { href: string; label: string }[] = [];
  let acc = '';
  for (const p of parts) {
    acc += `/${p}`;
    out.push({ href: acc, label: LABELS[p] ?? (p.length > 12 ? '상세' : p) });
  }
  return out;
}
