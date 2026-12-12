'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';

export type AttendeeResponse = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';

export interface CalendarEvent {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  isPrivate: boolean;
  projectId: string | null;
  departmentId: string | null;
  recurrence: string | null;
  createdById: string;
  attendees: { id: string; name: string; email: string; avatarUrl: string | null; response: AttendeeResponse }[];
  myResponse: AttendeeResponse | null;
  canEdit: boolean;
  kind?: EventKind;
  leaveType?: string | null;
  /** 반복 일정의 회차 시작 (반복이 아니면 null) */
  occurrenceStart?: string | null;
  recurring?: boolean;
  seriesId?: string | null;
  resources?: ResourceRef[];
}

export type EventKind = 'EVENT' | 'LEAVE';
export type SeriesScope = 'this' | 'following' | 'all';
export type ResourceKind = 'ROOM' | 'EQUIPMENT';
export interface ResourceRef { id: string; name: string; kind: ResourceKind; location: string | null; color: string | null }
export interface CalendarResource extends ResourceRef { capacity: number | null; description: string | null; position: number; archivedAt: string | null }

export const LEAVE_TYPES = ['연차', '오전 반차', '오후 반차', '병가', '경조사', '공가', '외근', '출장', '재택'] as const;
export const SCOPE_LABELS: Record<SeriesScope, string> = { this: '이 일정만', following: '이 일정과 이후 일정', all: '모든 반복 일정' };

/** 화면에서 회차를 구분하는 키 (반복 일정은 id 가 같고 회차 시작이 다르다) */
export const occKey = (e: Pick<CalendarEvent, 'id' | 'occurrenceStart'>) => (e.occurrenceStart ? `${e.id}@${e.occurrenceStart}` : e.id);

export interface TaskItem {
  id: string;
  title: string;
  dueDate: string;
  status: string;
  priority: string;
  project: { id: string; key: string; name: string } | null;
  href: string;
}

/** 11단계: 내 회의실·장비 예약 (읽기 전용, 예약 화면에서 관리) */
export interface BookingItem {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  status: 'PENDING' | 'CONFIRMED';
  resource: { id: string; name: string; type: string; location: string | null };
  href: string;
}

export interface EventInput {
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  isPrivate: boolean;
  recurrence?: string | null;
  attendeeIds: string[];
  kind?: EventKind;
  leaveType?: string | null;
  resourceIds?: string[];
}

export type EventPatch = Partial<EventInput> & { id: string; scope?: SeriesScope; occurrenceStart?: string | null };

export const RESPONSE_LABELS: Record<AttendeeResponse, string> = { PENDING: '응답 대기', ACCEPTED: '수락', DECLINED: '거절', TENTATIVE: '미정' };

export function useEvents(from: Date, to: Date, opts: { tasks: boolean; mine: boolean; resourceId?: string }) {
  return useQuery({
    queryKey: ['calendar', 'events', from.toISOString(), to.toISOString(), opts],
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiGet<{ events: CalendarEvent[]; tasks: TaskItem[]; bookings?: BookingItem[] }>('/calendar/events', {
        from: from.toISOString(),
        to: to.toISOString(),
        include: opts.tasks ? 'tasks' : undefined,
        mine: opts.mine ? 'true' : undefined,
        resourceId: opts.resourceId || undefined,
      }),
  });
}

export function useEvent(id: string | null) {
  return useQuery({ queryKey: ['calendar', 'event', id], enabled: !!id, queryFn: () => apiGet<CalendarEvent>(`/calendar/events/${id}`) });
}

export function useInvitations() {
  return useQuery({ queryKey: ['calendar', 'invitations'], queryFn: () => apiGet<CalendarEvent[]>('/calendar/invitations') });
}

export function useCalendarMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['calendar'] });
  const onError = (e: unknown) => toast.error((e as Error).message);
  return {
    create: useMutation({ mutationFn: (body: EventInput) => apiPost<CalendarEvent>('/calendar/events', body), onSuccess: () => { toast.success('일정을 만들었습니다.'); void refresh(); }, onError }),
    update: useMutation({ mutationFn: ({ id, ...body }: EventPatch) => apiPatch<CalendarEvent>(`/calendar/events/${id}`, body), onSuccess: () => { toast.success('일정을 저장했습니다.'); void refresh(); }, onError, onSettled: () => void refresh() }),
    remove: useMutation({
      mutationFn: ({ id, scope, occurrenceStart }: { id: string; scope?: SeriesScope; occurrenceStart?: string | null }) =>
        apiDelete(`/calendar/events/${id}${scope ? `?${new URLSearchParams({ scope, ...(occurrenceStart ? { occurrenceStart } : {}) })}` : ''}`),
      onSuccess: () => { toast.success('일정을 삭제했습니다.'); void refresh(); },
      onError,
    }),
    respond: useMutation({
      mutationFn: ({ id, response }: { id: string; response: Exclude<AttendeeResponse, 'PENDING'> }) => apiPost<CalendarEvent>(`/calendar/events/${id}/respond`, { response }),
      onSuccess: refresh,
      onError,
    }),
  };
}

export function useResources(archived = false) {
  return useQuery({
    queryKey: ['calendar', 'resources', archived],
    staleTime: 5 * 60_000,
    queryFn: () => apiGet<CalendarResource[]>('/calendar/resources', archived ? { archived: 'true' } : undefined),
  });
}

export interface ResourceInput { kind?: ResourceKind; name?: string; location?: string | null; capacity?: number | null; description?: string | null; color?: string | null }

export function useResourceMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['calendar', 'resources'] });
  const onError = (e: unknown) => toast.error((e as Error).message);
  return {
    create: useMutation({ mutationFn: (b: ResourceInput) => apiPost<CalendarResource>('/calendar/resources', b), onSuccess: refresh, onError }),
    update: useMutation({ mutationFn: ({ id, ...b }: ResourceInput & { id: string }) => apiPatch<CalendarResource>(`/calendar/resources/${id}`, b), onSuccess: refresh, onError }),
    archive: useMutation({ mutationFn: ({ id, archived }: { id: string; archived: boolean }) => apiPost<CalendarResource>(`/calendar/resources/${id}/${archived ? 'archive' : 'restore'}`), onSuccess: refresh, onError }),
  };
}

export interface LeaveToday { id: string; title: string; leaveType: string | null; startAt: string; endAt: string; allDay: boolean; userId: string }
export function useLeaveToday() {
  return useQuery({ queryKey: ['calendar', 'leave', 'today'], staleTime: 5 * 60_000, queryFn: () => apiGet<LeaveToday[]>('/calendar/leave/today') });
}
