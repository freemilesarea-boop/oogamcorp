import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ACTIVE_STATUSES, needsApproval } from './bookings.service';
import { expandSeries, fmtKstRange, horizonEnd, isOverlapViolation, ruleViolation, seriesHasMore, type RecurrenceRule } from './reservation-rules';

/** 시작 몇 분 전까지를 알림 대상으로 볼지 — 15분 주기 크론의 지연 여유 포함 */
export const REMINDER_WINDOW_MIN = 20;

/**
 * 예약 크론 (Vercel Cron, 15분마다). 여러 번 실행해도 결과가 같다.
 *  1) 시작 15분 전 알림: 확정 예약 중 곧 시작하고 아직 알리지 않은 것 — reminderSentAt 을 먼저 표시한 1건만 발송 (중복 방지)
 *  2) 반복 예약 회차 이어 만들기: 예약 가능 기간(오늘 + 사전 예약 일수)까지. 겹치는 회차는 건너뛰고 예약자에게 알린다.
 */
@Injectable()
export class ReservationsCronService {
  private readonly logger = new Logger(ReservationsCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
  ) {}

  async run(now = new Date()) {
    const reminded = await this.reminders(now);
    const { created, skipped } = await this.materialize(now);
    return { reminded, created, skipped };
  }

  async reminders(now = new Date()): Promise<number> {
    const due = await this.prisma.booking.findMany({
      where: { status: 'CONFIRMED', reminderSentAt: null, startAt: { gt: now, lte: new Date(now.getTime() + REMINDER_WINDOW_MIN * 60_000) } },
      select: {
        id: true, organizationId: true, title: true, startAt: true, endAt: true, organizerId: true,
        resource: { select: { name: true, location: true } }, attendees: { select: { userId: true } },
      },
      take: 2000,
    });
    let sent = 0;
    for (const b of due) {
      // 먼저 '보냄'으로 표시해 동시 실행·재실행에서도 한 번만 보낸다
      const claim = await this.prisma.booking.updateMany({ where: { id: b.id, reminderSentAt: null, status: 'CONFIRMED' }, data: { reminderSentAt: now } });
      if (claim.count !== 1) continue;
      const minutes = Math.max(1, Math.round((b.startAt.getTime() - now.getTime()) / 60_000));
      try {
        await this.notify.send({
          organizationId: b.organizationId,
          userIds: [b.organizerId, ...b.attendees.map((a) => a.userId)],
          type: 'SYSTEM',
          title: `${minutes}분 후 예약: ${b.title}`,
          body: `${b.resource.name}${b.resource.location ? ` (${b.resource.location})` : ''} · ${fmtKstRange(b.startAt, b.endAt)}`,
          link: `/admin/reservations?booking=${b.id}`,
        });
        sent += 1;
      } catch (e) {
        this.logger.error(`예약 알림 실패 ${b.id}: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  async materialize(now = new Date()): Promise<{ created: number; skipped: number }> {
    const series = await this.prisma.bookingSeries.findMany({
      where: { canceledAt: null, resource: { active: true } },
      include: { resource: true },
      orderBy: { materializedTo: 'asc' },
      take: 500,
    });
    let created = 0;
    let skippedTotal = 0;
    for (const s of series) {
      const rule: RecurrenceRule = { frequency: s.frequency, interval: s.interval, untilDate: s.untilDate ? s.untilDate.toISOString().slice(0, 10) : null, count: s.count };
      if (!seriesHasMore(s.startAt, rule, s.generated)) continue;
      const occ = expandSeries({ start: s.startAt, end: s.endAt }, rule, horizonEnd(s.resource, now), s.generated);
      if (!occ.length) continue;
      let status: 'PENDING' | 'CONFIRMED' = 'CONFIRMED';
      if (needsApproval(s.resource, s.organizerId)) {
        const approved = await this.prisma.booking.count({ where: { seriesId: s.id, status: 'CONFIRMED' } });
        status = approved ? 'CONFIRMED' : 'PENDING';
      }
      const skipped: string[] = [];
      for (const o of occ) {
        if (o.start <= now || ruleViolation(s.resource, o.start, o.end, now, { skipAdvance: true })) {
          skipped.push(fmtKstRange(o.start, o.end));
          continue;
        }
        const clash = await this.prisma.booking.count({
          where: { resourceId: s.resourceId, status: { in: ACTIVE_STATUSES }, startAt: { lt: o.end }, endAt: { gt: o.start } },
        });
        if (clash) {
          skipped.push(fmtKstRange(o.start, o.end));
          continue;
        }
        try {
          const id = randomUUID();
          await this.prisma.$transaction([
            this.prisma.booking.create({
              data: { id, organizationId: s.organizationId, resourceId: s.resourceId, seriesId: s.id, title: s.title, organizerId: s.organizerId, startAt: o.start, endAt: o.end, status, note: s.note },
            }),
            this.prisma.bookingAttendee.createMany({ data: s.attendeeIds.map((userId) => ({ bookingId: id, userId })) }),
          ]);
          created += 1;
        } catch (e) {
          if (!isOverlapViolation(e)) throw e;
          skipped.push(fmtKstRange(o.start, o.end));
        }
      }
      const last = occ[occ.length - 1];
      await this.prisma.bookingSeries.update({ where: { id: s.id }, data: { generated: last.index + 1, materializedTo: last.start } });
      if (skipped.length) {
        skippedTotal += skipped.length;
        await this.notify.send({
          organizationId: s.organizationId,
          userIds: [s.organizerId],
          type: 'SYSTEM',
          title: `반복 예약 일부를 만들지 못했습니다: ${s.title}`,
          body: `${s.resource.name} · 이미 예약된 시간이거나 예약 규칙에 맞지 않습니다: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ` 외 ${skipped.length - 5}건` : ''}`,
          link: '/admin/reservations?tab=mine',
        });
      }
      if (status === 'PENDING' && occ.length > skipped.length) {
        await this.notify.send({
          organizationId: s.organizationId, userIds: s.resource.approverIds, type: 'SYSTEM', actorId: s.organizerId,
          title: `예약 승인 요청: ${s.resource.name}`, body: `${s.title} · 반복 예약 ${occ.length - skipped.length}회 추가`, link: '/admin/reservations?tab=approvals',
        });
      }
    }
    return { created, skipped: skippedTotal };
  }
}
