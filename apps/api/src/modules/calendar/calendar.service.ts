import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityType, NotificationType, Prisma } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { calendarBookings, type CalendarBookingItem } from '../reservations/calendar-feed';
import { eventVisibleWhere, grantedIds, taskVisibleWhere } from '../search/visibility';
import { CreateEventDto, DeleteEventQueryDto, EventRangeQueryDto, RespondDto, UpdateEventDto, type SeriesScope } from './dto/calendar.dto';
import { expand, isOccurrence, isValidRule, truncateRule, withoutCount, type Occurrence } from './recurrence';

const MAX_RANGE_DAYS = 400;
/** 회의실 겹침 검사 범위 (반복 예약은 앞으로 1년까지 확인) */
const CONFLICT_WINDOW_MS = 366 * 86_400_000;
const userSelect = { select: { id: true, name: true, email: true, avatarUrl: true } } as const;
const eventInclude = {
  attendees: { select: { userId: true, response: true, user: userSelect }, orderBy: { createdAt: 'asc' } },
  resources: { select: { resource: { select: { id: true, name: true, kind: true, location: true, color: true } } } },
} satisfies Prisma.CalendarEventInclude;
type EventFull = Prisma.CalendarEventGetPayload<{ include: typeof eventInclude }>;
const LEAVE_LABEL_DEFAULT = '휴가';

/** 종일 일정은 날짜(YYYY-MM-DD) 기준으로 UTC 00:00 ~ 23:59:59.999 로 정규화한다 */
function normalizeTimes(startAt: string, endAt: string, allDay: boolean) {
  const start = allDay ? new Date(`${startAt.slice(0, 10)}T00:00:00.000Z`) : new Date(startAt);
  const end = allDay ? new Date(`${endAt.slice(0, 10)}T23:59:59.999Z`) : new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException('일시 형식이 올바르지 않습니다.');
  if (end < start) throw new BadRequestException('종료 일시는 시작 일시 이후여야 합니다.');
  return { start, end };
}

const fmtKst = (d: Date) => {
  const l = new Date(d.getTime() + 9 * 3600_000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${l.getUTCMonth() + 1}월 ${l.getUTCDate()}일 ${p(l.getUTCHours())}:${p(l.getUTCMinutes())}`;
};

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly activity: ActivityService,
    private readonly notify: NotifyService,
  ) {}

  /** 응답 형태. occ 가 있으면 반복 일정의 한 회차 */
  private present(auth: AuthContext, e: EventFull, occ?: Occurrence) {
    const { attendees, resources, exdates: _exdates, ...rest } = e;
    const mine = attendees.find((a) => a.userId === auth.userId);
    const isOwner = e.createdById === auth.userId;
    return {
      ...rest,
      // 휴가 사유(메모)는 본인만
      description: e.kind === 'LEAVE' && !isOwner ? null : e.description,
      startAt: occ?.start ?? e.startAt,
      endAt: occ?.end ?? e.endAt,
      occurrenceStart: e.recurrence ? (occ?.start ?? e.startAt) : null,
      recurring: !!e.recurrence,
      attendees: attendees.map((a) => ({ ...a.user, response: a.response })),
      resources: resources.map((r) => r.resource),
      myResponse: mine?.response ?? null,
      canEdit: isOwner,
      recurrenceExpanded: !!occ && !!e.recurrence,
    };
  }

  private async requireEvent(auth: AuthContext, id: string, need: 'view' | 'edit') {
    const ev = await this.prisma.calendarEvent.findFirst({ where: { AND: [{ id }, eventVisibleWhere(auth)] }, include: eventInclude });
    if (!ev) throw new NotFoundException('일정을 찾을 수 없습니다.');
    if (need === 'edit' && ev.createdById !== auth.userId) throw new ForbiddenException('일정 작성자만 수정할 수 있습니다.');
    return ev;
  }

  private async assertRefs(auth: AuthContext, dto: { attendeeIds?: string[]; projectId?: string | null; departmentId?: string | null; resourceIds?: string[]; recurrence?: string | null }) {
    if (dto.attendeeIds?.length) {
      const ids = [...new Set(dto.attendeeIds)];
      const count = await this.prisma.membership.count({ where: { organizationId: auth.organizationId, userId: { in: ids } } });
      if (count !== ids.length) throw new BadRequestException('조직에 속하지 않은 참석자가 포함되어 있습니다.');
    }
    if (dto.projectId) await this.projectAccess.require(auth, dto.projectId, 'view').catch(() => {
      throw new BadRequestException('연결할 수 없는 프로젝트입니다.');
    });
    if (dto.departmentId) {
      const ok = await this.prisma.department.count({ where: { id: dto.departmentId, organizationId: auth.organizationId, deletedAt: null } });
      if (!ok) throw new BadRequestException('부서를 찾을 수 없습니다.');
    }
    if (dto.resourceIds?.length) {
      const ids = [...new Set(dto.resourceIds)];
      const count = await this.prisma.calendarResource.count({ where: { id: { in: ids }, organizationId: auth.organizationId, archivedAt: null } });
      if (count !== ids.length) throw new BadRequestException('예약할 수 없는 회의실·장비가 포함되어 있습니다.');
    }
    if (dto.recurrence && !isValidRule(dto.recurrence)) throw new BadRequestException('반복 규칙을 해석할 수 없습니다.');
  }

  private link(id: string) {
    return `/admin/calendar?event=${id}`;
  }

  /**
   * 회의실·장비 겹침 검사 (트랜잭션 안에서 변경을 반영한 뒤 호출 → 겹치면 예외로 되돌린다).
   * 반복 예약은 앞으로 1년 안의 회차끼리 비교한다.
   */
  private async assertNoConflicts(tx: Prisma.TransactionClient, auth: AuthContext, eventId: string) {
    const ev = await tx.calendarEvent.findUnique({ where: { id: eventId }, include: { resources: { include: { resource: true } } } });
    if (!ev || ev.deletedAt || !ev.resources.length) return;
    const from = ev.startAt;
    const to = new Date(ev.recurrence ? ev.startAt.getTime() + CONFLICT_WINDOW_MS : ev.endAt.getTime());
    const mine = expand(ev, from, to, 500);
    if (!mine.length) return;
    const resourceIds = ev.resources.map((r) => r.resourceId);
    const others = await tx.calendarEvent.findMany({
      where: {
        organizationId: ev.organizationId,
        deletedAt: null,
        id: { not: ev.id },
        resources: { some: { resourceId: { in: resourceIds } } },
        startAt: { lt: to },
        OR: [{ recurrence: { not: null } }, { endAt: { gt: from } }],
      },
      include: { resources: true, attendees: { select: { userId: true } } },
      take: 2000,
    });
    for (const o of others) {
      const shared = ev.resources.find((r) => o.resources.some((x) => x.resourceId === r.resourceId));
      if (!shared) continue;
      for (const b of expand(o, from, to, 2000)) {
        const hit = mine.find((a) => a.start < b.end && b.start < a.end);
        if (!hit) continue;
        const visible = !o.isPrivate || o.createdById === auth.userId || o.attendees.some((a) => a.userId === auth.userId);
        throw new ConflictException(`${shared.resource.name}은(는) ${fmtKst(b.start)}에 이미 예약되어 있습니다${visible ? ` (${o.title})` : ''}.`);
      }
    }
  }

  async range(auth: AuthContext, q: EventRangeQueryDto) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to <= from) throw new BadRequestException('to 는 from 이후여야 합니다.');
    if ((to.getTime() - from.getTime()) / 86_400_000 > MAX_RANGE_DAYS) throw new BadRequestException(`조회 범위는 최대 ${MAX_RANGE_DAYS}일입니다.`);
    const scope: Prisma.CalendarEventWhereInput[] = [
      eventVisibleWhere(auth),
      q.mine === 'true' ? { OR: [{ createdById: auth.userId }, { attendees: { some: { userId: auth.userId } } }] } : {},
      q.resourceId ? { resources: { some: { resourceId: q.resourceId } } } : {},
    ];
    const [singles, series] = await Promise.all([
      this.prisma.calendarEvent.findMany({
        where: { AND: [...scope, { recurrence: null, startAt: { lt: to }, endAt: { gte: from } }] },
        include: eventInclude,
        orderBy: [{ startAt: 'asc' }, { createdAt: 'asc' }],
        take: 2000,
      }),
      this.prisma.calendarEvent.findMany({
        where: { AND: [...scope, { recurrence: { not: null }, startAt: { lt: to } }] },
        include: eventInclude,
        take: 500,
      }),
    ]);
    const out = singles.map((e) => this.present(auth, e));
    for (const s of series) {
      for (const occ of expand(s, from, to, 1000)) {
        out.push(this.present(auth, s, occ));
        if (out.length >= 3000) break;
      }
    }
    out.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

    let tasks: { id: string; title: string; dueDate: Date | null; status: string; priority: string; project: { id: string; key: string; name: string } | null; href: string }[] = [];
    if (q.include === 'tasks' && auth.permissions.has('projects.read')) {
      const taskScope: Prisma.TaskWhereInput = q.taskScope === 'visible'
        ? taskVisibleWhere(auth, await grantedIds(this.prisma, auth, 'PROJECT'))
        : {
            organizationId: auth.organizationId,
            deletedAt: null,
            OR: [{ assignees: { some: { userId: auth.userId } } }, { projectId: null, createdById: auth.userId }],
          };
      const rows = await this.prisma.task.findMany({
        where: { AND: [taskScope, { dueDate: { gte: new Date(q.from.slice(0, 10)), lte: to } }] },
        select: { id: true, title: true, dueDate: true, status: true, priority: true, project: { select: { id: true, key: true, name: true } } },
        orderBy: { dueDate: 'asc' },
        take: 1000,
      });
      tasks = rows.map((t) => ({ ...t, href: t.project ? `/admin/projects/${t.project.id}?task=${t.id}` : `/admin/my-tasks?task=${t.id}` }));
    }
    // 11단계: 내 회의실·장비 예약 (읽기 전용, 자원별 보기에서는 제외)
    const bookings: CalendarBookingItem[] = q.resourceId ? [] : await calendarBookings(this.prisma, auth, from, to);
    return { events: out, tasks, bookings };
  }

  async get(auth: AuthContext, id: string) {
    return this.present(auth, await this.requireEvent(auth, id, 'view'));
  }

  /** 내가 아직 응답하지 않은 다가오는 초대 */
  async invitations(auth: AuthContext) {
    const events = await this.prisma.calendarEvent.findMany({
      where: {
        organizationId: auth.organizationId,
        deletedAt: null,
        OR: [{ endAt: { gte: new Date() } }, { recurrence: { not: null } }],
        attendees: { some: { userId: auth.userId, response: 'PENDING' } },
        createdById: { not: auth.userId },
      },
      include: eventInclude,
      orderBy: { startAt: 'asc' },
      take: 50,
    });
    return events.map((e) => this.present(auth, e));
  }

  /** 휴가는 모두에게 보이고(비공개 불가) 참석자·회의실이 없다. 제목이 없으면 '이름 + 종류' */
  private leaveFields(auth: AuthContext, dto: { kind?: string; title?: string; leaveType?: string | null }) {
    if (dto.kind !== 'LEAVE') return null;
    const type = dto.leaveType ?? LEAVE_LABEL_DEFAULT;
    return { title: dto.title?.trim() || `${auth.name} ${type}`, leaveType: type, isPrivate: false };
  }

  async create(auth: AuthContext, dto: CreateEventDto) {
    await this.assertRefs(auth, dto);
    const { start, end } = normalizeTimes(dto.startAt, dto.endAt, !!dto.allDay);
    const leave = this.leaveFields(auth, dto);
    const attendeeIds = leave ? [] : [...new Set(dto.attendeeIds ?? [])];
    const resourceIds = leave ? [] : [...new Set(dto.resourceIds ?? [])];
    const ev = await this.prisma.$transaction(async (tx) => {
      const created = await tx.calendarEvent.create({
        data: {
          organizationId: auth.organizationId,
          title: leave?.title ?? dto.title,
          description: dto.description,
          location: dto.location,
          startAt: start,
          endAt: end,
          allDay: !!dto.allDay,
          isPrivate: leave ? false : !!dto.isPrivate,
          kind: dto.kind ?? 'EVENT',
          leaveType: leave?.leaveType ?? null,
          projectId: dto.projectId,
          departmentId: dto.departmentId,
          recurrence: dto.recurrence,
          createdById: auth.userId,
        },
      });
      if (attendeeIds.length) {
        await tx.eventAttendee.createMany({
          data: attendeeIds.map((userId) => ({ eventId: created.id, userId, response: userId === auth.userId ? 'ACCEPTED' : 'PENDING' })),
        });
      }
      if (resourceIds.length) {
        await tx.eventResource.createMany({ data: resourceIds.map((resourceId) => ({ eventId: created.id, resourceId })) });
        await this.assertNoConflicts(tx, auth, created.id);
      }
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.EVENT, entityId: created.id, action: leave ? 'leave.created' : 'event.created', actorId: auth.userId, changes: { title: created.title } }, tx);
      await this.notify.send({
        organizationId: auth.organizationId,
        userIds: attendeeIds,
        type: NotificationType.SYSTEM,
        title: `일정 초대: ${created.title}`,
        body: `${auth.name}님이 일정에 초대했습니다.`,
        link: this.link(created.id),
        entityType: EntityType.EVENT,
        entityId: created.id,
        actorId: auth.userId,
      }, tx);
      return created;
    });
    return this.get(auth, ev.id);
  }

  /**
   * 수정. 반복 일정은 scope 로 범위를 정한다:
   *  - this: 이 회차만 따로 떼어 새 일정으로 (원래 반복에서는 그 회차를 뺀다)
   *  - following: 원래 반복은 이 회차 전까지로 끊고, 이 회차부터 새 반복으로
   *  - all: 반복 전체 (시간을 옮기면 모든 회차가 같은 만큼 이동)
   */
  async update(auth: AuthContext, id: string, dto: UpdateEventDto) {
    const before = await this.requireEvent(auth, id, 'edit');
    await this.assertRefs(auth, dto);
    if (before.recurrence && dto.scope && dto.scope !== 'all') {
      const at = this.occurrenceAt(before, dto.occurrenceStart);
      if (dto.scope === 'this') return this.detachOccurrence(auth, before, at, dto);
      if (at.getTime() !== before.startAt.getTime()) return this.splitSeries(auth, before, at, dto);
    }
    // 반복 전체 수정: 회차 기준 시각으로 보냈으면 같은 만큼 원래 시작에서 옮긴다
    let input = dto;
    if (before.recurrence && dto.occurrenceStart && (dto.startAt || dto.endAt)) {
      const occ = new Date(dto.occurrenceStart);
      const occEnd = new Date(occ.getTime() + (before.endAt.getTime() - before.startAt.getTime()));
      const shiftStart = dto.startAt ? new Date(dto.startAt).getTime() - occ.getTime() : 0;
      const shiftEnd = dto.endAt ? new Date(dto.endAt).getTime() - occEnd.getTime() : shiftStart;
      input = {
        ...dto,
        startAt: new Date(before.startAt.getTime() + shiftStart).toISOString(),
        endAt: new Date(before.endAt.getTime() + shiftEnd).toISOString(),
      };
    }
    await this.applyUpdate(auth, before, input);
    return this.get(auth, id);
  }

  private occurrenceAt(ev: EventFull, occurrenceStart?: string): Date {
    if (!occurrenceStart) throw new BadRequestException('반복 일정의 어느 회차인지(occurrenceStart) 알려 주세요.');
    const at = new Date(occurrenceStart);
    if (!isOccurrence(ev, at)) throw new BadRequestException('반복 일정에 없는 회차입니다.');
    return at;
  }

  private async applyUpdate(auth: AuthContext, before: EventFull, dto: UpdateEventDto, tx?: Prisma.TransactionClient) {
    const id = before.id;
    const allDay = dto.allDay ?? before.allDay;
    const timesChanged = dto.startAt !== undefined || dto.endAt !== undefined || dto.allDay !== undefined;
    const { start, end } = timesChanged
      ? normalizeTimes(dto.startAt ?? before.startAt.toISOString(), dto.endAt ?? before.endAt.toISOString(), allDay)
      : { start: before.startAt, end: before.endAt };
    const kind = dto.kind ?? before.kind;
    const leave = kind === 'LEAVE' ? this.leaveFields(auth, { kind, title: dto.title ?? before.title, leaveType: dto.leaveType ?? before.leaveType }) : null;
    const data: Prisma.CalendarEventUncheckedUpdateInput = {
      title: leave?.title ?? dto.title,
      description: dto.description,
      location: dto.location,
      startAt: start,
      endAt: end,
      allDay,
      isPrivate: leave ? false : dto.isPrivate,
      kind,
      leaveType: leave ? leave.leaveType : kind === 'EVENT' ? null : undefined,
      projectId: dto.projectId,
      departmentId: dto.departmentId,
      recurrence: dto.recurrence,
      // 반복 규칙·시작이 바뀌면 빠진 회차 목록은 더 이상 맞지 않는다
      ...(dto.recurrence !== undefined || (before.recurrence && timesChanged) ? { exdates: [] } : {}),
    };
    const changes = ActivityService.diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
    const existing = new Set(before.attendees.map((a) => a.userId));
    const nextIds = leave ? [] : dto.attendeeIds ? [...new Set(dto.attendeeIds)] : null;
    const added = nextIds ? nextIds.filter((u) => !existing.has(u)) : [];
    const removed = nextIds ? [...existing].filter((u) => !nextIds.includes(u)) : [];
    const nextResources = leave ? [] : dto.resourceIds ? [...new Set(dto.resourceIds)] : null;
    const run = async (t: Prisma.TransactionClient) => {
      await t.calendarEvent.update({ where: { id }, data });
      if (removed.length) await t.eventAttendee.deleteMany({ where: { eventId: id, userId: { in: removed } } });
      if (added.length) {
        await t.eventAttendee.createMany({ data: added.map((userId) => ({ eventId: id, userId, response: userId === auth.userId ? 'ACCEPTED' : 'PENDING' })), skipDuplicates: true });
      }
      if (nextResources) {
        await t.eventResource.deleteMany({ where: { eventId: id, resourceId: { notIn: nextResources } } });
        if (nextResources.length) await t.eventResource.createMany({ data: nextResources.map((resourceId) => ({ eventId: id, resourceId })), skipDuplicates: true });
      }
      await this.assertNoConflicts(t, auth, id);
      if (Object.keys(changes).length || added.length || removed.length) {
        await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.EVENT, entityId: id, action: 'event.updated', actorId: auth.userId, changes: { ...changes, ...(added.length ? { attendeesAdded: added } : {}), ...(removed.length ? { attendeesRemoved: removed } : {}) } }, t);
      }
      const title = (data.title as string | undefined) ?? before.title;
      await this.notify.send({ organizationId: auth.organizationId, userIds: added, type: NotificationType.SYSTEM, title: `일정 초대: ${title}`, body: `${auth.name}님이 일정에 초대했습니다.`, link: this.link(id), entityType: EntityType.EVENT, entityId: id, actorId: auth.userId }, t);
      // 일시/장소가 바뀌면 기존 참석자에게 변경 알림
      if (changes.startAt || changes.endAt || changes.location) {
        const keep = [...existing].filter((u) => !removed.includes(u));
        await this.notify.send({ organizationId: auth.organizationId, userIds: keep, type: NotificationType.SYSTEM, title: `일정 변경: ${title}`, body: '일정의 일시 또는 장소가 변경되었습니다.', link: this.link(id), entityType: EntityType.EVENT, entityId: id, actorId: auth.userId }, t);
      }
    };
    if (tx) await run(tx);
    else await this.prisma.$transaction(run);
  }

  /** 반복의 한 회차를 떼어 별도 일정으로 */
  private async detachOccurrence(auth: AuthContext, master: EventFull, at: Date, dto: UpdateEventDto) {
    const dur = master.endAt.getTime() - master.startAt.getTime();
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.calendarEvent.update({ where: { id: master.id }, data: { exdates: { push: at } } });
      const copy = await this.cloneEvent(tx, master, { startAt: at, endAt: new Date(at.getTime() + dur), recurrence: null, seriesId: master.id, originalStartAt: at });
      const fresh = await tx.calendarEvent.findUniqueOrThrow({ where: { id: copy }, include: eventInclude });
      await this.applyUpdate(auth, fresh, { ...dto, recurrence: null, scope: undefined, occurrenceStart: undefined }, tx);
      return copy;
    });
    return this.get(auth, id);
  }

  /** 이 회차부터 새 반복으로 나누기 */
  private async splitSeries(auth: AuthContext, master: EventFull, at: Date, dto: UpdateEventDto) {
    const dur = master.endAt.getTime() - master.startAt.getTime();
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.calendarEvent.update({
        where: { id: master.id },
        data: { recurrence: truncateRule(master.recurrence!, at, master.allDay), exdates: master.exdates.filter((x) => x < at) },
      });
      const copy = await this.cloneEvent(tx, master, {
        startAt: at,
        endAt: new Date(at.getTime() + dur),
        recurrence: withoutCount(master.recurrence!),
        exdates: master.exdates.filter((x) => x >= at),
      });
      const fresh = await tx.calendarEvent.findUniqueOrThrow({ where: { id: copy }, include: eventInclude });
      await this.applyUpdate(auth, fresh, { ...dto, scope: undefined, occurrenceStart: undefined }, tx);
      return copy;
    });
    return this.get(auth, id);
  }

  private async cloneEvent(tx: Prisma.TransactionClient, src: EventFull, over: Partial<Prisma.CalendarEventUncheckedCreateInput>): Promise<string> {
    const created = await tx.calendarEvent.create({
      data: {
        organizationId: src.organizationId,
        title: src.title,
        description: src.description,
        location: src.location,
        startAt: src.startAt,
        endAt: src.endAt,
        allDay: src.allDay,
        isPrivate: src.isPrivate,
        kind: src.kind,
        leaveType: src.leaveType,
        projectId: src.projectId,
        departmentId: src.departmentId,
        recurrence: src.recurrence,
        createdById: src.createdById,
        ...over,
      },
      select: { id: true },
    });
    if (src.attendees.length) {
      await tx.eventAttendee.createMany({ data: src.attendees.map((a) => ({ eventId: created.id, userId: a.userId, response: a.response })) });
    }
    if (src.resources.length) {
      await tx.eventResource.createMany({ data: src.resources.map((r) => ({ eventId: created.id, resourceId: r.resource.id })) });
    }
    return created.id;
  }

  async remove(auth: AuthContext, id: string, q: DeleteEventQueryDto = {}): Promise<{ ok: true }> {
    const ev = await this.requireEvent(auth, id, 'edit');
    const scope: SeriesScope = ev.recurrence ? q.scope ?? 'all' : 'all';
    let label = ev.title;
    if (scope === 'this') {
      const at = this.occurrenceAt(ev, q.occurrenceStart);
      await this.prisma.calendarEvent.update({ where: { id }, data: { exdates: { push: at } } });
      label = `${ev.title} (${fmtKst(at)})`;
    } else if (scope === 'following') {
      const at = this.occurrenceAt(ev, q.occurrenceStart);
      if (at.getTime() === ev.startAt.getTime()) return this.remove(auth, id, { scope: 'all' });
      await this.prisma.calendarEvent.update({ where: { id }, data: { recurrence: truncateRule(ev.recurrence!, at, ev.allDay), exdates: ev.exdates.filter((x) => x < at) } });
      // 이후 회차에서 떼어 낸 일정도 함께 취소
      await this.prisma.calendarEvent.updateMany({ where: { seriesId: id, originalStartAt: { gte: at }, deletedAt: null }, data: { deletedAt: new Date() } });
      label = `${ev.title} (${fmtKst(at)} 이후)`;
    } else {
      const now = new Date();
      await this.prisma.calendarEvent.update({ where: { id }, data: { deletedAt: now } });
      if (ev.recurrence) await this.prisma.calendarEvent.updateMany({ where: { seriesId: id, deletedAt: null }, data: { deletedAt: now } });
    }
    await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.EVENT, entityId: id, action: 'event.deleted', actorId: auth.userId, changes: { title: ev.title, scope } });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: ev.attendees.map((a) => a.userId), type: NotificationType.SYSTEM,
      title: `일정 취소: ${label}`, body: `${auth.name}님이 일정을 취소했습니다.`, entityType: EntityType.EVENT, entityId: id, actorId: auth.userId,
    });
    return { ok: true };
  }

  async respond(auth: AuthContext, id: string, dto: RespondDto) {
    const ev = await this.requireEvent(auth, id, 'view');
    if (!ev.attendees.some((a) => a.userId === auth.userId)) throw new ForbiddenException('초대받은 참석자만 응답할 수 있습니다.');
    await this.prisma.eventAttendee.update({ where: { eventId_userId: { eventId: id, userId: auth.userId } }, data: { response: dto.response } });
    const label = { ACCEPTED: '수락', DECLINED: '거절', TENTATIVE: '미정', PENDING: '대기' }[dto.response];
    await this.notify.send({
      organizationId: auth.organizationId, userIds: [ev.createdById], type: NotificationType.SYSTEM,
      title: `${auth.name}님이 일정에 ${label}했습니다`, body: ev.title, link: this.link(id), entityType: EntityType.EVENT, entityId: id, actorId: auth.userId,
    });
    return this.get(auth, id);
  }

  /** 오늘(한국 날짜) 휴가·부재 중인 사람 */
  async leaveToday(auth: AuthContext) {
    const now = new Date();
    const l = new Date(now.getTime() + 9 * 3600_000);
    const dayStartKst = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - 9 * 3600_000);
    const dayEndKst = new Date(dayStartKst.getTime() + 86_400_000);
    const { events } = await this.range(auth, { from: dayStartKst.toISOString(), to: dayEndKst.toISOString() });
    return events
      .filter((e) => e.kind === 'LEAVE')
      .map((e) => ({ id: e.id, title: e.title, leaveType: e.leaveType, startAt: e.startAt, endAt: e.endAt, allDay: e.allDay, userId: e.createdById }));
  }
}
