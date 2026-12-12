export interface DashboardData {
  tasks: {
    open: number; overdue: number; today: number; week: number;
    upcoming: { id: string; title: string; status: string; priority: string; dueDate: string | null; project: { id: string; key: string; name: string } | null }[];
  };
  projects: { id: string; key: string; name: string; status: string; progress: number; endDate: string | null; updatedAt: string; _count: { tasks: number } }[];
  approvals: {
    count: number;
    /** 근태 승인 대기(휴가·출퇴근 정정) 건수 */
    attendanceCount?: number;
    items: { stepId: string; order: number; id: string; number: string; title: string; type: string; submittedAt: string | null; requester: { id: string; name: string } | null }[];
  };
  documents: { id: string; title: string; icon: string | null; updatedAt: string }[];
  announcements: { id: string; title: string; scope: string; pinned: boolean; read: boolean; publishedAt: string; author: { name: string } | null }[];
  unreadNotifications: number;
  finance: null | {
    month: string; currency: string; revenue: string; expense: string; net: string;
    previous: { revenue: string; expense: string; net: string };
  };
  /** '오늘' 묶음 (한국 날짜 기준). 이전 API 응답에는 없을 수 있다 */
  today?: DashboardToday;
}

export interface TodayEvent {
  id: string;
  title: string;
  location: string | null;
  kind: 'EVENT' | 'LEAVE' | string;
  allDay: boolean;
  startAt: string;
  endAt: string;
  /** 반복 일정 회차 시작 시각 (단일 일정은 null) */
  occurrenceStart: string | null;
  /** 내가 만든 일정인지 (아니면 참석자) */
  organizer: boolean;
}

export interface TodayTask {
  id: string; title: string; status: string; priority: string; dueDate: string | null;
  project: { id: string; key: string; name: string } | null;
  overdue: boolean;
}

export interface TodayAttendanceItem {
  kind: 'LEAVE' | 'CORRECTION';
  id: string;
  userName: string | null;
  label: string;
  date: string;
  createdAt: string;
}

export interface DashboardToday {
  date: string;
  /** 받은 리포트 중 열린 것: 내 담당 / 미배정 (권한이 없으면 null) */
  reports?: { mine: number; unassigned: number } | null;
  events: TodayEvent[];
  tasks: { overdueCount: number; dueTodayCount: number; items: TodayTask[] };
  approvals: { count: number; items: DashboardData['approvals']['items'] };
  /** 근태 승인 대기 (근태 권한·모듈이 없으면 null) */
  attendance: null | { leave: number; corrections: number; total: number; items: TodayAttendanceItem[] };
  /** 내 휴가 신청: 대기 + 최근 3일 안에 결정된 것 (근태 권한이 없으면 null) */
  myLeave: null | { id: string; type: string; typeLabel: string; startDate: string; endDate: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; decidedAt: string | null }[];
  /** 오늘 내 출퇴근 (근태 권한·모듈이 없으면 null) */
  clock: null | { date: string; clockInAt: string | null; clockOutAt: string | null; leave: string | null; openYesterday: { workDate: string; clockInAt: string | null } | null };
}
