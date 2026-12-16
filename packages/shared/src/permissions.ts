import type { SystemRole } from './roles';

/**
 * 권한 키 정의. 서버(API)에서 모든 접근 제어의 기준이 된다.
 * sensitive=true 인 권한은 재무·인사 등 민감 정보로, 명시적으로 부여된 사용자만 접근한다.
 */
export const PERMISSIONS = {
  'workspace.access': { module: 'workspace', label: '워크스페이스 접근', sensitive: false },
  'docs.read': { module: 'docs', label: '문서 열람', sensitive: false },
  'docs.write': { module: 'docs', label: '문서 작성/편집', sensitive: false },
  'docs.manage': { module: 'docs', label: '모든 문서 관리(권한 우회)', sensitive: false },
  'docs.share_public': { module: 'docs', label: '문서 외부 공개(웹 공유 링크)', sensitive: false },
  'databases.read': { module: 'databases', label: '데이터베이스 열람', sensitive: false },
  'databases.write': { module: 'databases', label: '데이터베이스 편집', sensitive: false },
  'projects.read': { module: 'projects', label: '프로젝트 열람', sensitive: false },
  'projects.write': { module: 'projects', label: '프로젝트 생성/편집', sensitive: false },
  'projects.manage': { module: 'projects', label: '모든 프로젝트 관리', sensitive: false },
  'tasks.write': { module: 'projects', label: '업무 생성/편집', sensitive: false },
  'calendar.read': { module: 'calendar', label: '캘린더 열람', sensitive: false },
  'calendar.write': { module: 'calendar', label: '일정 생성/편집', sensitive: false },
  'approvals.request': { module: 'approvals', label: '결재 요청', sensitive: false },
  'approvals.read_all': { module: 'approvals', label: '전체 결재 문서 열람', sensitive: true },
  'approvals.manage': { module: 'approvals', label: '결재 양식·전결 규정 관리', sensitive: false },
  'finance.read': { module: 'finance', label: '재무 정보 열람', sensitive: true },
  'finance.write': { module: 'finance', label: '재무 거래/예산 등록', sensitive: true },
  'finance.approve': { module: 'finance', label: '예산/지출 승인', sensitive: true },
  'employees.read': { module: 'employees', label: '직원 목록 열람', sensitive: false },
  'employees.manage': { module: 'employees', label: '직원 계정 관리/초대', sensitive: false },
  'hr.sensitive.read': { module: 'employees', label: '민감 인사정보(급여 등) 열람', sensitive: true },
  'hr.sensitive.write': { module: 'employees', label: '민감 인사정보(급여 등) 수정', sensitive: true },
  'attendance.use': { module: 'attendance', label: '출퇴근 기록·휴가 신청(본인)', sensitive: false },
  'attendance.manage': { module: 'attendance', label: '전 직원 근태·휴가 열람/승인·연차 조정', sensitive: true },
  'teams.manage': { module: 'teams', label: '부서 관리', sensitive: false },
  'announcements.read': { module: 'announcements', label: '공지 열람', sensitive: false },
  'announcements.write': { module: 'announcements', label: '공지 작성', sensitive: false },
  'files.read': { module: 'files', label: '파일 열람', sensitive: false },
  'files.write': { module: 'files', label: '파일 업로드', sensitive: false },
  'cms.read': { module: 'cms', label: 'CMS 열람', sensitive: false },
  'cms.write': { module: 'cms', label: 'CMS 편집', sensitive: false },
  'cms.publish': { module: 'cms', label: 'CMS 게시 승인', sensitive: false },
  'cms.inquiries': { module: 'cms', label: '문의 접수 관리(개인정보)', sensitive: true },
  'audit.read': { module: 'settings', label: '감사 로그 열람', sensitive: true },
  'settings.manage': { module: 'settings', label: '시스템 설정 변경', sensitive: true },
  'permissions.manage': { module: 'settings', label: '역할·권한 정책 관리', sensitive: true },
  'reports.read': { module: 'reports', label: '받은 리포트 열람', sensitive: true },
  'integrations.manage': { module: 'settings', label: '외부 연동 토큰 관리', sensitive: true },
  'reports.manage': { module: 'reports', label: '받은 리포트 처리(상태·담당자)', sensitive: true },
  'crm.read': { module: 'crm', label: '거래처·계약 열람', sensitive: false },
  'crm.write': { module: 'crm', label: '거래처·계약 등록/편집', sensitive: false },
  'crm.contracts.amount': { module: 'crm', label: '계약 금액 열람', sensitive: true },
  'payroll.manage': { module: 'payroll', label: '급여명세서 작성·발행', sensitive: true },
  'system.monitor': { module: 'settings', label: '시스템 상태(오류·성능) 모니터링', sensitive: true },
  // 11단계: 목표·성과 관리(OKR)
  'goals.read': { module: 'goals', label: '목표(OKR) 열람·내 목표 작성', sensitive: false },
  'goals.manage': { module: 'goals', label: '목표 주기·회사 목표 관리(전체 목표 열람)', sensitive: false },
  'reservations.read': { module: 'reservations', label: '회의실·장비 예약(조회·예약)', sensitive: false },
  'reservations.manage': { module: 'reservations', label: '예약 자원 관리·예약 취소(관리자)', sensitive: false },
  // 11단계: 사내 설문·투표
  'surveys.read': { module: 'surveys', label: '설문·투표 열람·응답', sensitive: false },
  'surveys.create': { module: 'surveys', label: '설문·투표 만들기', sensitive: false },
  // 11단계: 비품·자산 관리 (구입가·감가상각은 assets.cost 권한자만)
  'assets.read': { module: 'assets', label: '비품·자산 열람', sensitive: false },
  'assets.manage': { module: 'assets', label: '비품·자산 등록/지급·반납/폐기', sensitive: false },
  'assets.cost': { module: 'assets', label: '자산 구입가·감가상각 열람', sensitive: true },
  // 12단계: 인사평가·피드백 (매니저는 권한이 아니라 관계(평가자 지정)로 팀원 평가를 본다)
  'reviews.read': { module: 'reviews', label: '인사평가(내 평가·작성할 평가)·피드백·1:1', sensitive: false },
  'reviews.manage': { module: 'reviews', label: '평가 주기·양식 관리, 전체 평가 열람·보정', sensitive: false },
  'reviews.results': { module: 'reviews', label: '전 직원 최종 평가 등급 열람·내보내기', sensitive: true },
  // 12단계: 업무 자동화 규칙
  'automations.read': { module: 'automations', label: '업무 자동화 규칙·실행 기록 열람', sensitive: false },
  'automations.manage': { module: 'automations', label: '업무 자동화 규칙 만들기·편집', sensitive: false },
  // 16단계: 주간·월간 업무 보고
  'workreports.write': { module: 'workreports', label: '업무 보고(주간·월간) 작성', sensitive: false },
  'workreports.read_all': { module: 'workreports', label: '전체 업무 보고 열람·코멘트', sensitive: false },
  // 17단계: 회의록
  'meetings.write': { module: 'meetings', label: '회의록 작성·열람(참석했거나 전체 공개된 회의록)', sensitive: false },
  'meetings.read_all': { module: 'meetings', label: '모든 회의록 열람(참석자 한정 포함)', sensitive: true },
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

const COLLAB: PermissionKey[] = [
  'workspace.access', 'docs.read', 'docs.write', 'databases.read', 'databases.write',
  'projects.read', 'tasks.write', 'calendar.read', 'calendar.write', 'approvals.request',
  'employees.read', 'announcements.read', 'files.read', 'files.write', 'attendance.use',
  'reservations.read', 'workreports.write', 'meetings.write',
];

/** 시스템 역할 기본 권한 (시드 시 role_permissions 로 저장되며 이후 관리자 화면에서 변경 가능) */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRole, PermissionKey[]> = {
  OWNER: [...PERMISSION_KEYS],
  EXECUTIVE: [
    ...COLLAB, 'docs.manage', 'docs.share_public', 'projects.write', 'projects.manage', 'approvals.read_all', 'approvals.manage',
    'finance.read', 'finance.write', 'finance.approve', 'employees.manage', 'teams.manage',
    'announcements.write', 'cms.read', 'cms.write', 'cms.publish', 'cms.inquiries', 'audit.read',
    'attendance.manage', 'reports.read',
    'reports.manage',
    'crm.read', 'crm.write', 'crm.contracts.amount',
    'system.monitor',
    'goals.read', 'goals.manage',
    'reservations.manage',
    'surveys.read', 'surveys.create',
    'assets.read', 'assets.manage', 'assets.cost',
    'reviews.read', 'reviews.manage', 'reviews.results',
    'automations.read', 'automations.manage',
    'workreports.read_all',
  ],
  MANAGER: [...COLLAB, 'docs.share_public', 'projects.write', 'announcements.write', 'cms.read', 'cms.write', 'crm.read', 'crm.write', 'goals.read', 'reservations.manage', 'surveys.read', 'surveys.create', 'assets.read', 'reviews.read', 'automations.read', 'workreports.read_all'],
  EMPLOYEE: [...COLLAB, 'goals.read', 'surveys.read', 'reviews.read'],
  GUEST: ['workspace.access', 'docs.read', 'projects.read', 'announcements.read', 'files.read', 'goals.read', 'reservations.read', 'surveys.read'],
};
