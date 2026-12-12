'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiGet, apiPatch, apiPost } from '@/lib/api';

export type ResourceType = 'ROOM' | 'EQUIPMENT' | 'VEHICLE' | 'OTHER';
export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELED';
export type SeriesScope = 'this' | 'all';
interface UserRef { id: string; name: string; avatarUrl: string | null }

export const RESOURCE_TYPE_LABEL: Record<ResourceType, string> = { ROOM: '회의실', EQUIPMENT: '장비', VEHICLE: '차량', OTHER: '기타' };
export const STATUS_LABEL: Record<BookingStatus, string> = { PENDING: '승인 대기', CONFIRMED: '확정', REJECTED: '거절', CANCELED: '취소' };

export interface Resource {
  id: string;
  type: ResourceType;
  name: string;
  location: string | null;
  capacity: number | null;
  description: string | null;
  hasPhoto: boolean;
  photoFileId?: string | null;
  active: boolean;
  minDurationMin: number;
  maxDurationMin: number;
  openMinute: number;
  closeMinute: number;
  maxAdvanceDays: number;
  requiresApproval: boolean;
  approvers: UserRef[];
  allowedRoleKeys: string[];
  allowedDepartmentIds: string[];
  canBook: boolean;
  isApprover: boolean;
}

export interface Booking {
  id: string;
  title: string;
  note: string | null;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  seriesId: string | null;
  detached: boolean;
  resource: { id: string; name: string; type: ResourceType; location: string | null };
  organizer: UserRef;
  attendees: UserRef[];
  decisionNote: string | null;
  cancelReason: string | null;
  isMine: boolean;
  canEdit: boolean;
  canCancel: boolean;
  canDecide: boolean;
}

export interface ResourceInput {
  name?: string;
  type?: ResourceType;
  location?: string | null;
  capacity?: number | null;
  description?: string | null;
  photoFileId?: string | null;
  active?: boolean;
  minDurationMin?: number;
  maxDurationMin?: number;
  openMinute?: number;
  closeMinute?: number;
  maxAdvanceDays?: number;
  requiresApproval?: boolean;
  approverIds?: string[];
  allowedRoleKeys?: string[];
  allowedDepartmentIds?: string[];
}

export interface BookingInput {
  resourceId: string;
  title: string;
  startAt: string;
  endAt: string;
  note?: string | null;
  attendeeIds?: string[];
  recurrence?: { frequency: 'DAILY' | 'WEEKLY'; interval?: number; untilDate?: string; count?: number };
}
export type BookingPatch = Partial<Omit<BookingInput, 'resourceId' | 'recurrence'>> & { id: string; scope?: SeriesScope };

const KEY = ['reservations'] as const;

export function useResources(inactive = false) {
  return useQuery({ queryKey: [...KEY, 'resources', inactive], queryFn: () => apiGet<Resource[]>('/reservations/resources', inactive ? { inactive: 'true' } : undefined) });
}

export function useBookingsRange(from: string, to: string, resourceId?: string) {
  return useQuery({
    queryKey: [...KEY, 'range', from, to, resourceId ?? null],
    placeholderData: keepPreviousData,
    queryFn: () => apiGet<Booking[]>('/reservations/bookings', { from, to, resourceId: resourceId || undefined }),
  });
}

export function useMyBookings(when: 'upcoming' | 'past') {
  return useQuery({ queryKey: [...KEY, 'mine', when], queryFn: () => apiGet<Booking[]>('/reservations/bookings/mine', { when }) });
}

export function useApprovals(enabled: boolean) {
  return useQuery({ queryKey: [...KEY, 'approvals'], enabled, queryFn: () => apiGet<Booking[]>('/reservations/bookings/approvals') });
}

export function useBooking(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'booking', id], enabled: !!id, queryFn: () => apiGet<Booking>(`/reservations/bookings/${id}`) });
}

export function useReservationMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ['calendar', 'events'] });
  };
  const onError = (e: unknown) => toast.error((e as Error).message);
  return {
    create: useMutation({
      mutationFn: (b: BookingInput) => apiPost<Booking & { occurrences: number }>('/reservations/bookings', b),
      onSuccess: (r) => {
        toast.success(r.status === 'PENDING' ? '예약을 요청했습니다. 승인자가 확인하면 확정됩니다.' : `예약했습니다.${r.occurrences > 1 ? ` (반복 ${r.occurrences}회)` : ''}`);
        refresh();
      },
    }),
    update: useMutation({
      mutationFn: ({ id, ...b }: BookingPatch) => apiPatch<Booking>(`/reservations/bookings/${id}`, b),
      onSuccess: () => { toast.success('예약을 수정했습니다.'); refresh(); },
    }),
    cancel: useMutation({
      mutationFn: ({ id, ...b }: { id: string; scope?: SeriesScope; reason?: string | null }) => apiPost<Booking>(`/reservations/bookings/${id}/cancel`, b),
      onSuccess: () => { toast.success('예약을 취소했습니다.'); refresh(); },
      onError,
    }),
    decide: useMutation({
      mutationFn: ({ id, approve, ...b }: { id: string; approve: boolean; scope?: SeriesScope; note?: string | null }) =>
        apiPost<Booking>(`/reservations/bookings/${id}/${approve ? 'approve' : 'reject'}`, b),
      onSuccess: (r) => { toast.success(r.status === 'CONFIRMED' ? '예약을 승인했습니다.' : '예약을 거절했습니다.'); refresh(); },
      onError,
    }),
    saveResource: useMutation({
      mutationFn: ({ id, ...b }: ResourceInput & { id?: string }) => (id ? apiPatch<Resource>(`/reservations/resources/${id}`, b) : apiPost<Resource>('/reservations/resources', b)),
      onSuccess: (_r, v) => { toast.success(v.id ? '자원을 저장했습니다.' : '자원을 등록했습니다.'); refresh(); },
    }),
  };
}
