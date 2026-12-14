import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { BookingStatus, Prisma, type ReservationResource } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AutomationEventsService } from '../automations/automation-events.service';
import { bookingPayload } from '../automations/automation-payloads';
import {
  expandSeries, fmtKstRange, horizonEnd, isOverlapViolation, recurrenceError, ruleViolation, type Occurrence, type RecurrenceRule,
} from './reservation-rules';
import { BookingRangeQueryDto, CancelBookingDto, CreateBookingDto, DecideBookingDto, MyBookingsQueryDto, UpdateBookingDto } from './reservations.dto';
import { ReservationResourcesService, canBook, canManage } from './resources.service';

export const ACTIVE_STATUSES: BookingStatus[] = ['PENDING', 'CONFIRMED'];
const MAX_RANGE_DAYS = 62;
const userSelect = { select: { id: true, name: true, avatarUrl: true } } as const;
export const bookingInclude = {
  resource: { select: { id: true, name: true, type: true, location: true, requiresApproval: true, approverIds: true, active: true } },
  organizer: userSelect,
  attendees: { select: { user: userSelect }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.BookingInclude;
type BookingFull = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;
type Tx = Prisma.TransactionClient;
type Range = { start: Date; end: Date };

/** 승인이 필요한 예약인지 (자원이 승인 필요 + 예약자가 그 자원의 승인자가 아님) */
export const needsApproval = (r: Pick<ReservationResource, 'requiresApproval' | 'approverIds'>, userId: string) =>
  r.requiresApproval && !r.approverIds.includes(userId);

/**
 * 회의실·장비 예약. 같은 자원의 활성 예약은 DB 배제 제약(bookings_no_overlap)으로 겹칠 수 없고,
 * 서비스에서도 먼저 겹침을 확인해 '이미 예약된 시간입니다 (시각)' 안내를 돌려준다.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resources: ReservationResourcesService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  present(auth: AuthContext, b: BookingFull, now = new Date()) {
    const active = ACTIVE_STATUSES.includes(b.status);
    const mine = b.organizerId === auth.userId;
    return {
      id: b.id,
      title: b.title,
      note: b.note,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      seriesId: b.seriesId,
      detached: b.detached,
      resource: { id: b.resource.id, name: b.resource.name, type: b.resource.type, location: b.resource.location },
      organizer: b.organizer,
      attendees: b.attendees.map((a) => a.user),
      decisionNote: b.decisionNote,
      decidedAt: b.decidedAt,
      cancelReason: b.cancelReason,
      canceledAt: b.canceledAt,
      isMine: mine,
      canEdit: mine && active && b.startAt > now,
      canCancel: active && ((mine && b.startAt > now) || canManage(auth)),
      canDecide: b.status === 'PENDING' && b.resource.approverIds.includes(auth.userId),
    };
  }

  private link(id: string) {
    return `/admin/reservations?booking=${id}`;
  }

  async require(auth: AuthContext, id: string): Promise<BookingFull> {
    const b = await this.prisma.booking.findFirst({ where: { id, organizationId: auth.organizationId }, include: bookingInclude });
    if (!b) throw new NotFoundException('예약을 찾을 수 없습니다.');
    return b;
  }

  async get(auth: AuthContext, id: string) {
    return this.present(auth, await this.require(auth, id));
  }

  private async assertAttendees(auth: AuthContext, ids?: string[]) {
    if (!ids?.length) return;
    const uniq = [...new Set(ids)];
    const n = await this.prisma.membership.count({ where: { organizationId: auth.organizationId, userId: { in: uniq } } });
    if (n !== uniq.length) throw new BadRequestException('조직에 속하지 않은 참석자가 포함되어 있습니다.');
  }

  /** 겹치는 활성 예약 하나 (없으면 null) */
  async findConflict(db: Tx, resourceId: string, ranges: Range[], excludeIds: string[] = []) {
    if (!ranges.length) return null;
    return db.booking.findFirst({
      where: {
        resourceId,
        status: { in: ACTIVE_STATUSES },
        ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
        OR: ranges.map((r) => ({ startAt: { lt: r.end }, endAt: { gt: r.start } })),
      },
      select: { id: true, startAt: true, endAt: true, organizer: { select: { name: true } } },
      orderBy: { startAt: 'asc' },
    });
  }

  private conflictError(c: { startAt: Date; endAt: Date; organizer: { name: string } } | null): ConflictException {
    return new ConflictException(c ? `이미 예약된 시간입니다 (${fmtKstRange(c.startAt, c.endAt)} · ${c.organizer.name})` : '이미 예약된 시간입니다.');
  }

  /** 트랜잭션 실행 — 배제 제약 위반(동시 예약 경합)은 겹친 예약 시각을 담은 409 로 바꾼다 */
  private async guarded<T>(resourceId: string, ranges: Range[], excludeIds: string[], fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!isOverlapViolation(e)) throw e;
      throw this.conflictError(await this.findConflict(this.prisma, resourceId, ranges, excludeIds));
    }
  }

  private bookingLine(resourceName: string, start: Date, end: Date, count = 1) {
    return `${resourceName} · ${fmtKstRange(start, end)}${count > 1 ? ` 외 반복 ${count - 1}회` : ''}`;
  }

  private async notifyApprovers(auth: AuthContext, r: { name: string; approverIds: string[] }, b: { id: string; title: string; startAt: Date; endAt: Date }, count = 1) {
    await this.notify.send({
      organizationId: auth.organizationId,
      userIds: r.approverIds,
      type: 'SYSTEM',
      title: `예약 승인 요청: ${r.name}`,
      body: `${auth.name} · ${b.title} · ${this.bookingLine(r.name, b.startAt, b.endAt, count)}`,
      link: '/admin/reservations?tab=approvals',
      actorId: auth.userId,
    });
  }

  // ───────────── 생성 ─────────────
  async create(auth: AuthContext, dto: CreateBookingDto) {
    const resource = await this.resources.require(auth, dto.resourceId);
    if (!resource.active) throw new BadRequestException('사용이 중지된 자원은 예약할 수 없습니다.');
    if (!canBook(auth, resource)) throw new ForbiddenException('이 자원을 예약할 수 있는 역할·부서가 아닙니다.');
    const now = new Date();
    const start = new Date(dto.startAt);
    const end = new Date(dto.endAt);
    const first = ruleViolation(resource, start, end, now);
    if (first) throw new BadRequestException(first);
    await this.assertAttendees(auth, dto.attendeeIds);

    let occ: Occurrence[] = [{ index: 0, start, end }];
    let rule: RecurrenceRule | null = null;
    if (dto.recurrence) {
      rule = { frequency: dto.recurrence.frequency, interval: dto.recurrence.interval ?? 1, untilDate: dto.recurrence.untilDate ?? null, count: dto.recurrence.count ?? null };
      const err = recurrenceError(start, rule);
      if (err) throw new BadRequestException(err);
      occ = expandSeries({ start, end }, rule, horizonEnd(resource, now));
      for (const o of occ) {
        const v = ruleViolation(resource, o.start, o.end, now);
        if (v) throw new BadRequestException(`${fmtKstRange(o.start, o.end)}: ${v}`);
      }
    }
    const ranges = occ.map((o) => ({ start: o.start, end: o.end }));
    const conflict = await this.findConflict(this.prisma, resource.id, ranges);
    if (conflict) throw this.conflictError(conflict);

    const status: BookingStatus = needsApproval(resource, auth.userId) ? 'PENDING' : 'CONFIRMED';
    const attendeeIds = [...new Set(dto.attendeeIds ?? [])].filter((id) => id !== auth.userId);
    const title = dto.title.trim();
    const ids = occ.map(() => randomUUID());
    await this.guarded(resource.id, ranges, [], () =>
      this.prisma.$transaction(async (tx) => {
        let seriesId: string | null = null;
        if (rule) {
          const s = await tx.bookingSeries.create({
            data: {
              organizationId: auth.organizationId, resourceId: resource.id, organizerId: auth.userId, title, note: dto.note ?? null, attendeeIds,
              frequency: rule.frequency, interval: rule.interval, startAt: start, endAt: end,
              untilDate: rule.untilDate ? new Date(`${rule.untilDate}T00:00:00Z`) : null, count: rule.count ?? null,
              generated: occ[occ.length - 1].index + 1, materializedTo: occ[occ.length - 1].start,
            },
          });
          seriesId = s.id;
        }
        await tx.booking.createMany({
          data: occ.map((o, i) => ({
            id: ids[i], organizationId: auth.organizationId, resourceId: resource.id, seriesId, title, organizerId: auth.userId,
            startAt: o.start, endAt: o.end, status, note: dto.note ?? null,
          })),
        });
        if (attendeeIds.length) await tx.bookingAttendee.createMany({ data: ids.flatMap((bookingId) => attendeeIds.map((userId) => ({ bookingId, userId }))) });
      }),
    );

    const created = { id: ids[0], title, startAt: start, endAt: end };
    if (status === 'CONFIRMED') this.automation?.emit(auth.organizationId, 'booking.confirmed', bookingPayload({ ...created, organizerId: auth.userId }, { resourceName: resource.name }), auth.userId);
    if (status === 'PENDING') await this.notifyApprovers(auth, resource, created, occ.length);
    else if (attendeeIds.length) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: attendeeIds, type: 'SYSTEM', actorId: auth.userId,
        title: `예약이 확정되었습니다: ${title}`, body: `${auth.name} · ${this.bookingLine(resource.name, start, end, occ.length)}`, link: this.link(ids[0]),
      });
    }
    return { ...(await this.get(auth, ids[0])), occurrences: occ.length };
  }

  // ───────────── 수정 ─────────────
  async update(auth: AuthContext, id: string, dto: UpdateBookingDto) {
    const b = await this.require(auth, id);
    const now = new Date();
    if (b.organizerId !== auth.userId) throw new ForbiddenException('예약한 사람만 수정할 수 있습니다.');
    if (!ACTIVE_STATUSES.includes(b.status)) throw new BadRequestException('취소되었거나 거절된 예약은 수정할 수 없습니다.');
    if (b.startAt <= now) throw new BadRequestException('이미 시작한 예약은 수정할 수 없습니다.');
    await this.assertAttendees(auth, dto.attendeeIds);
    const resource = await this.prisma.reservationResource.findUniqueOrThrow({ where: { id: b.resourceId } });
    const newStart = dto.startAt ? new Date(dto.startAt) : b.startAt;
    const newEnd = dto.endAt ? new Date(dto.endAt) : b.endAt;
    const timeChanged = newStart.getTime() !== b.startAt.getTime() || newEnd.getTime() !== b.endAt.getTime();
    const attendeeIds = dto.attendeeIds ? [...new Set(dto.attendeeIds)].filter((u) => u !== auth.userId) : undefined;
    const toPending = timeChanged && needsApproval(resource, auth.userId);
    const fields = {
      ...(dto.title ? { title: dto.title.trim() } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
    };
    const replaceAttendees = async (tx: Tx, bookingIds: string[]) => {
      if (!attendeeIds) return;
      await tx.bookingAttendee.deleteMany({ where: { bookingId: { in: bookingIds } } });
      if (attendeeIds.length) await tx.bookingAttendee.createMany({ data: bookingIds.flatMap((bookingId) => attendeeIds.map((userId) => ({ bookingId, userId }))) });
    };

    if (dto.scope === 'all' && b.seriesId) {
      const seriesId = b.seriesId;
      const targets = await this.prisma.booking.findMany({
        where: { seriesId, status: { in: ACTIVE_STATUSES }, startAt: { gte: b.startAt } },
        orderBy: { startAt: 'asc' },
      });
      const shift = newStart.getTime() - b.startAt.getTime();
      const duration = newEnd.getTime() - newStart.getTime();
      const moves = targets
        .filter((t) => t.id === b.id || !t.detached)
        .map((t) => ({ id: t.id, start: new Date(t.startAt.getTime() + shift), end: new Date(t.startAt.getTime() + shift + duration) }));
      if (timeChanged) {
        for (const m of moves) {
          const v = ruleViolation(resource, m.start, m.end, now, { skipAdvance: m.id !== b.id });
          if (v) throw new BadRequestException(`${fmtKstRange(m.start, m.end)}: ${v}`);
        }
        const c = await this.findConflict(this.prisma, b.resourceId, moves, targets.map((t) => t.id));
        if (c) throw this.conflictError(c);
      }
      const targetIds = targets.map((t) => t.id);
      await this.guarded(b.resourceId, moves, targetIds, () =>
        this.prisma.$transaction(async (tx) => {
          // 여러 회차를 옮기는 동안 서로 잠시 겹칠 수 있으므로 커밋 시점에 한 번에 검사
          if (timeChanged) await tx.$executeRawUnsafe('SET CONSTRAINTS "bookings_no_overlap" DEFERRED');
          if (Object.keys(fields).length) await tx.booking.updateMany({ where: { id: { in: targetIds } }, data: fields });
          if (timeChanged) {
            for (const m of moves) {
              await tx.booking.update({ where: { id: m.id }, data: { startAt: m.start, endAt: m.end, reminderSentAt: null, ...(toPending ? { status: 'PENDING' } : {}) } });
            }
          }
          await replaceAttendees(tx, targetIds);
          const series = await tx.bookingSeries.findUniqueOrThrow({ where: { id: seriesId } });
          await tx.bookingSeries.update({
            where: { id: seriesId },
            data: {
              ...fields,
              ...(attendeeIds ? { attendeeIds } : {}),
              ...(timeChanged ? { startAt: new Date(series.startAt.getTime() + shift), endAt: new Date(series.startAt.getTime() + shift + duration) } : {}),
            },
          });
        }),
      );
      if (toPending) await this.notifyApprovers(auth, resource, { id: b.id, title: fields.title ?? b.title, startAt: newStart, endAt: newEnd }, moves.length);
      return { ...(await this.get(auth, id)), updated: targetIds.length };
    }

    if (timeChanged) {
      const v = ruleViolation(resource, newStart, newEnd, now);
      if (v) throw new BadRequestException(v);
      const c = await this.findConflict(this.prisma, b.resourceId, [{ start: newStart, end: newEnd }], [b.id]);
      if (c) throw this.conflictError(c);
    }
    await this.guarded(b.resourceId, [{ start: newStart, end: newEnd }], [b.id], () =>
      this.prisma.$transaction(async (tx) => {
        await tx.booking.update({
          where: { id: b.id },
          data: {
            ...fields,
            ...(timeChanged ? { startAt: newStart, endAt: newEnd, reminderSentAt: null, detached: !!b.seriesId || b.detached } : {}),
            ...(toPending ? { status: 'PENDING' } : {}),
          },
        });
        await replaceAttendees(tx, [b.id]);
      }),
    );
    if (toPending) await this.notifyApprovers(auth, resource, { id: b.id, title: fields.title ?? b.title, startAt: newStart, endAt: newEnd });
    return { ...(await this.get(auth, id)), updated: 1 };
  }

  private async recipients(bookingIds: string[]) {
    const rows = await this.prisma.booking.findMany({ where: { id: { in: bookingIds } }, select: { organizerId: true, attendees: { select: { userId: true } } } });
    return [...new Set(rows.flatMap((r) => [r.organizerId, ...r.attendees.map((a) => a.userId)]))];
  }

  // ───────────── 취소 ─────────────
  /** 예약자: 시작 전까지 언제든. 관리자(reservations.manage): 누구의 예약이든 사유를 적고 취소 (감사 로그) */
  async cancel(auth: AuthContext, id: string, dto: CancelBookingDto) {
    const b = await this.require(auth, id);
    const now = new Date();
    if (!ACTIVE_STATUSES.includes(b.status)) throw new BadRequestException('이미 취소되었거나 거절된 예약입니다.');
    const isOrganizer = b.organizerId === auth.userId;
    const started = b.startAt <= now;
    let adminCancel = false;
    if (isOrganizer && !started) adminCancel = false;
    else if (canManage(auth)) {
      adminCancel = true;
      if (!dto.reason) throw new BadRequestException('다른 사람의 예약이나 이미 시작한 예약을 취소하려면 사유를 입력하세요.');
    } else if (isOrganizer) throw new BadRequestException('이미 시작한 예약은 취소할 수 없습니다.');
    else throw new ForbiddenException('예약한 사람 또는 예약 관리자만 취소할 수 있습니다.');

    const all = dto.scope === 'all' && !!b.seriesId;
    const targets = all
      ? await this.prisma.booking.findMany({ where: { seriesId: b.seriesId, status: { in: ACTIVE_STATUSES }, startAt: { gte: b.startAt } }, select: { id: true } })
      : [{ id: b.id }];
    const ids = targets.map((t) => t.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: { id: { in: ids }, status: { in: ACTIVE_STATUSES } },
        data: { status: 'CANCELED', canceledAt: now, canceledById: auth.userId, cancelReason: dto.reason ?? null },
      });
      if (all && b.seriesId) await tx.bookingSeries.update({ where: { id: b.seriesId }, data: { canceledAt: now } });
      if (adminCancel) {
        await this.audit.forUser(auth, 'reservation.booking.admin_canceled', {
          entityType: 'booking', entityId: b.id,
          metadata: { title: b.title, resource: b.resource.name, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString(), organizerId: b.organizerId, reason: dto.reason, count: ids.length },
        }, tx);
      }
    });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: await this.recipients(ids), type: 'SYSTEM', actorId: auth.userId,
      title: `예약이 취소되었습니다: ${b.title}`,
      body: `${this.bookingLine(b.resource.name, b.startAt, b.endAt, ids.length)}${dto.reason ? ` · 사유: ${dto.reason}` : ''}`,
      link: this.link(b.id),
    });
    return { ...(await this.get(auth, id)), canceled: ids.length };
  }

  // ───────────── 승인·거절 (자원별 승인자) ─────────────
  async decide(auth: AuthContext, id: string, dto: DecideBookingDto, approve: boolean) {
    const b = await this.require(auth, id);
    if (!b.resource.approverIds.includes(auth.userId)) throw new ForbiddenException('이 자원의 승인자만 처리할 수 있습니다.');
    if (b.status !== 'PENDING') throw new BadRequestException('승인 대기 중인 예약이 아닙니다.');
    const targets = dto.scope === 'all' && b.seriesId
      ? await this.prisma.booking.findMany({ where: { seriesId: b.seriesId, status: 'PENDING' }, select: { id: true } })
      : [{ id: b.id }];
    const ids = targets.map((t) => t.id);
    const now = new Date();
    await this.prisma.booking.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { status: approve ? 'CONFIRMED' : 'REJECTED', decidedById: auth.userId, decidedAt: now, decisionNote: dto.note ?? null },
    });
    if (approve) this.automation?.emit(auth.organizationId, 'booking.confirmed', bookingPayload(b, { resourceName: b.resource.name }), auth.userId);
    await this.notify.send({
      organizationId: auth.organizationId, userIds: await this.recipients(ids), type: 'SYSTEM', actorId: auth.userId,
      title: `${approve ? '예약이 확정되었습니다' : '예약이 거절되었습니다'}: ${b.title}`,
      body: `${this.bookingLine(b.resource.name, b.startAt, b.endAt, ids.length)}${dto.note ? ` · ${dto.note}` : ''}`,
      link: this.link(b.id),
    });
    return { ...(await this.get(auth, id)), decided: ids.length };
  }

  // ───────────── 조회 ─────────────
  /** 타임라인: 기간 안의 활성 예약 (사용 중인 자원만) */
  async range(auth: AuthContext, q: BookingRangeQueryDto) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to <= from) throw new BadRequestException('to 는 from 이후여야 합니다.');
    if ((to.getTime() - from.getTime()) / 86_400_000 > MAX_RANGE_DAYS) throw new BadRequestException(`조회 범위는 최대 ${MAX_RANGE_DAYS}일입니다.`);
    const rows = await this.prisma.booking.findMany({
      where: {
        organizationId: auth.organizationId,
        status: { in: ACTIVE_STATUSES },
        startAt: { lt: to },
        endAt: { gt: from },
        resource: { active: true },
        ...(q.resourceId ? { resourceId: q.resourceId } : {}),
      },
      include: bookingInclude,
      orderBy: { startAt: 'asc' },
      take: 3000,
    });
    const now = new Date();
    return rows.map((b) => this.present(auth, b, now));
  }

  /** 내 예약 (예약자 또는 참석자) */
  async mine(auth: AuthContext, q: MyBookingsQueryDto) {
    const now = new Date();
    const past = q.when === 'past';
    const rows = await this.prisma.booking.findMany({
      where: {
        organizationId: auth.organizationId,
        OR: [{ organizerId: auth.userId }, { attendees: { some: { userId: auth.userId } } }],
        ...(past ? { endAt: { lt: now } } : { endAt: { gte: now } }),
      },
      include: bookingInclude,
      orderBy: { startAt: past ? 'desc' : 'asc' },
      take: past ? 100 : 300,
    });
    return rows.map((b) => this.present(auth, b, now));
  }

  /** 내가 승인자인 자원의 승인 대기 예약 */
  async approvals(auth: AuthContext) {
    const now = new Date();
    const rows = await this.prisma.booking.findMany({
      where: { organizationId: auth.organizationId, status: 'PENDING', endAt: { gte: now }, resource: { approverIds: { has: auth.userId } } },
      include: bookingInclude,
      orderBy: { startAt: 'asc' },
      take: 300,
    });
    return rows.map((b) => this.present(auth, b, now));
  }
}
