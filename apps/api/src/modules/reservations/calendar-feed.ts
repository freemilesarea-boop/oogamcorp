import type { BookingStatus, PrismaClient, Prisma, ReservationResourceType } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';

export interface CalendarBookingItem {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date;
  status: BookingStatus;
  resource: { id: string; name: string; type: ReservationResourceType; location: string | null };
  href: string;
}

/**
 * 캘린더 화면에 함께 보여 줄 '내 예약' (예약자 또는 참석자, 승인 대기·확정만) — 읽기 전용 항목.
 * 캘린더 일정(calendar_events)과 별개라 구글 캘린더 동기화 대상이 아니다.
 */
export async function calendarBookings(db: PrismaClient | Prisma.TransactionClient, auth: AuthContext, from: Date, to: Date): Promise<CalendarBookingItem[]> {
  if (!auth.permissions.has('reservations.read')) return [];
  const rows = await db.booking.findMany({
    where: {
      organizationId: auth.organizationId,
      status: { in: ['PENDING', 'CONFIRMED'] },
      startAt: { lt: to },
      endAt: { gt: from },
      OR: [{ organizerId: auth.userId }, { attendees: { some: { userId: auth.userId } } }],
    },
    select: { id: true, title: true, startAt: true, endAt: true, status: true, resource: { select: { id: true, name: true, type: true, location: true } } },
    orderBy: { startAt: 'asc' },
    take: 1000,
  });
  return rows.map((b) => ({ ...b, href: `/admin/reservations?booking=${b.id}` }));
}
