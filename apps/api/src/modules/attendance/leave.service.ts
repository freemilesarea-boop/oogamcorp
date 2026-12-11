import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { EntityType, NotificationType, Prisma, type LeaveRequest } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { ActivityService } from '../../common/activity/activity.service';
import { AuditService } from '../../common/audit/audit.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { GoogleCalendarService } from '../calendar/google/google-calendar.service';
import { LEAVE_TYPE_LABELS, accrualsFor, dateOnly, isHalfDay, kstDate, leaveDays, ymd, type LeaveTypeKey } from './attendance-rules';
import { AttendanceScope } from './attendance-scope.service';
import type { AdjustLeaveDto, CreateLeaveDto, DecideDto, SetBalanceDto, StatusQueryDto } from './attendance.dto';

const LINK = '/admin/leave';
const num = (d: Prisma.Decimal | number | null | undefined) => Number(d ?? 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface Balance {
  year: number;
  granted: number;
  used: number;
  adjusted: number;
  remaining: number;
  pending: number;
  available: number;
}

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AttendanceScope,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly activity: ActivityService,
    @Optional() private readonly google?: GoogleCalendarService,
  ) {}

  // ───────────── 잔여 ─────────────

  async balance(auth: AuthContext, userId = auth.userId, year = Number(kstDate(new Date()).slice(0, 4))): Promise<Balance> {
    await this.scope.assertCanView(auth, userId);
    const policy = await this.scope.policy(auth.organizationId);
    return this.balanceOf(auth.organizationId, userId, year, policy.deductTypes);
  }

  async balanceOf(organizationId: string, userId: string, year: number, deductTypes: string[], tx: Prisma.TransactionClient = this.prisma, excludeRequestId?: string): Promise<Balance> {
    const [groups, pending] = await Promise.all([
      tx.leaveLedger.groupBy({ by: ['kind'], where: { organizationId, userId, year }, _sum: { days: true } }),
      tx.leaveRequest.aggregate({
        where: {
          organizationId, userId, status: 'PENDING', type: { in: deductTypes as LeaveTypeKey[] },
          startDate: { gte: dateOnly(`${year}-01-01`), lte: dateOnly(`${year}-12-31`) },
          ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
        },
        _sum: { days: true },
      }),
    ]);
    const by = (k: string) => num(groups.find((g) => g.kind === k)?._sum.days);
    const granted = by('GRANT');
    const used = -(by('USE') + by('RESTORE'));
    const adjusted = by('ADJUST');
    const remaining = round2(granted - used + adjusted);
    const p = num(pending._sum.days);
    return { year, granted: round2(granted), used: round2(used), adjusted: round2(adjusted), remaining, pending: round2(p), available: round2(remaining - p) };
  }

  async ledger(auth: AuthContext, userId: string, year: number) {
    await this.scope.assertCanView(auth, userId);
    const rows = await this.prisma.leaveLedger.findMany({
      where: { organizationId: auth.organizationId, userId, year },
      orderBy: { createdAt: 'asc' },
    });
    const actorIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const actors = new Map((await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return rows.map((r) => ({ id: r.id, kind: r.kind, days: num(r.days), note: r.note, requestId: r.requestId, createdAt: r.createdAt, createdBy: r.createdById ? actors.get(r.createdById) ?? null : null, auto: !!r.sourceKey && !r.createdById }));
  }

  /** 볼 수 있는 직원들의 그해 잔여 */
  async overview(auth: AuthContext, year: number) {
    const members = await this.scope.members(auth, { includeSelf: true });
    const policy = await this.scope.policy(auth.organizationId);
    const rows = [];
    for (const m of members) rows.push({ member: m, balance: await this.balanceOf(auth.organizationId, m.userId, year, policy.deductTypes) });
    return { year, rows };
  }

  // ───────────── 신청 ─────────────

  async create(auth: AuthContext, dto: CreateLeaveDto) {
    const type = dto.type as LeaveTypeKey;
    if (dto.endDate < dto.startDate) throw new BadRequestException('종료일은 시작일과 같거나 뒤여야 합니다.');
    if (dto.startDate.slice(0, 4) !== dto.endDate.slice(0, 4)) throw new BadRequestException('연도를 넘기는 휴가는 연도별로 나눠 신청해 주세요.');
    if (isHalfDay(type) && dto.startDate !== dto.endDate) throw new BadRequestException('반차는 하루만 신청할 수 있습니다.');
    if ((dateOnly(dto.endDate).getTime() - dateOnly(dto.startDate).getTime()) / 86400_000 > 92) throw new BadRequestException('한 번에 신청할 수 있는 기간은 3개월까지입니다.');
    const policy = await this.scope.policy(auth.organizationId);
    const days = leaveDays(type, dto.startDate, dto.endDate, policy.holidays);
    if (days <= 0) throw new BadRequestException('선택한 기간이 모두 주말·휴무일입니다.');
    const overlap = await this.prisma.leaveRequest.findMany({
      where: { userId: auth.userId, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: dateOnly(dto.endDate) }, endDate: { gte: dateOnly(dto.startDate) } },
      select: { type: true, startDate: true },
    });
    // 같은 날 오전 반차 + 오후 반차만 함께 허용
    const clash = overlap.some((o) => !(isHalfDay(type) && isHalfDay(o.type as LeaveTypeKey) && o.type !== type));
    if (clash) throw new ConflictException('이미 신청했거나 승인된 휴가와 기간이 겹칩니다.');
    const year = Number(dto.startDate.slice(0, 4));
    const deduct = policy.deductTypes.includes(type);
    if (deduct) {
      const b = await this.balanceOf(auth.organizationId, auth.userId, year, policy.deductTypes);
      if (b.available < days) throw new BadRequestException(`${year}년 연차가 부족합니다. (사용 가능 ${b.available}일, 신청 ${days}일)`);
    }
    const req = await this.prisma.leaveRequest.create({
      data: {
        organizationId: auth.organizationId, userId: auth.userId, type, startDate: dateOnly(dto.startDate), endDate: dateOnly(dto.endDate),
        days: new Prisma.Decimal(days), reason: dto.reason?.trim() || null,
      },
    });
    const approvers = auth.roleKey === 'OWNER' ? [] : await this.scope.approversFor(auth.organizationId, auth.userId);
    // 대표 본인이거나 승인할 사람이 없으면 바로 승인
    if (!approvers.length) {
      await this.approve(auth, req, { decision: 'APPROVE', note: '승인자 없음 — 자동 승인' }, true);
      return this.get(auth, req.id);
    }
    await this.notify.send({
      organizationId: auth.organizationId, userIds: approvers, type: NotificationType.APPROVAL_REQUESTED, actorId: auth.userId,
      title: `휴가 신청: ${auth.name} ${LEAVE_TYPE_LABELS[type]} ${this.range(req)}`,
      body: dto.reason?.slice(0, 200), link: `${LINK}?tab=approvals`,
    });
    return this.get(auth, req.id);
  }

  async get(auth: AuthContext, id: string) {
    const r = await this.prisma.leaveRequest.findFirst({ where: { id, organizationId: auth.organizationId }, include: { user: { select: { name: true } } } });
    if (!r || !(await this.scope.canView(auth, r.userId))) throw new NotFoundException('휴가 신청을 찾을 수 없습니다.');
    return this.present(r, r.user.name, await this.scope.canDecide(auth, r.userId));
  }

  /** mine: 내 신청 / approvals: 내가 처리할 수 있는 대기 건 / all: 볼 수 있는 전체 */
  async list(auth: AuthContext, view: 'mine' | 'approvals' | 'all', q: StatusQueryDto) {
    const status = q.status && q.status !== 'all' ? (q.status as 'PENDING') : undefined;
    const yearFilter = q.year ? { startDate: { gte: dateOnly(`${q.year}-01-01`), lte: dateOnly(`${q.year}-12-31`) } } : {};
    let where: Prisma.LeaveRequestWhereInput = { organizationId: auth.organizationId, ...yearFilter };
    if (view === 'mine') where = { ...where, userId: auth.userId, ...(status ? { status } : {}) };
    else {
      if (q.userId) await this.scope.assertCanView(auth, q.userId);
      const s = await this.scope.scope(auth);
      const users = q.userId ? [q.userId] : s === 'all' ? undefined : [...s];
      where = { ...where, ...(users ? { userId: { in: users } } : {}), ...(view === 'approvals' ? { status: 'PENDING' as const } : status ? { status } : {}) };
    }
    const rows = await this.prisma.leaveRequest.findMany({ where, include: { user: { select: { name: true } } }, orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }], take: 300 });
    const out = [];
    for (const r of rows) {
      const canDecide = view === 'mine' ? false : await this.scope.canDecide(auth, r.userId);
      if (view === 'approvals' && !canDecide) continue;
      out.push(this.present(r, r.user.name, canDecide));
    }
    return out;
  }

  // ───────────── 승인·반려·취소 ─────────────

  async decide(auth: AuthContext, id: string, dto: DecideDto) {
    const r = await this.prisma.leaveRequest.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!r) throw new NotFoundException('휴가 신청을 찾을 수 없습니다.');
    if (!(await this.scope.canDecide(auth, r.userId))) throw new ForbiddenException('이 휴가를 처리할 권한이 없습니다.');
    if (r.status !== 'PENDING') throw new ConflictException('이미 처리된 신청입니다.');
    if (dto.decision === 'APPROVE') await this.approve(auth, r, dto);
    else {
      const claimed = await this.prisma.leaveRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: dto.note ?? null },
      });
      if (claimed.count !== 1) throw new ConflictException('이미 처리된 신청입니다.');
      await this.audit.forUser(auth, 'leave.rejected', { entityType: 'leave_request', entityId: id });
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [r.userId], type: NotificationType.APPROVAL_CHANGES_REQUESTED, actorId: auth.userId,
        title: `휴가 반려: ${LEAVE_TYPE_LABELS[r.type as LeaveTypeKey]} ${this.range(r)}`, body: dto.note, link: LINK,
      });
    }
    return this.get(auth, id);
  }

  private async approve(auth: AuthContext, r: LeaveRequest, dto: DecideDto, auto = false) {
    const policy = await this.scope.policy(auth.organizationId);
    const type = r.type as LeaveTypeKey;
    const year = r.startDate.getUTCFullYear();
    const requester = await this.prisma.user.findUnique({ where: { id: r.userId }, select: { name: true } });
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.leaveRequest.updateMany({
        where: { id: r.id, status: 'PENDING' },
        data: { status: 'APPROVED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: dto.note ?? null },
      });
      if (claimed.count !== 1) throw new ConflictException('이미 처리된 신청입니다.');
      if (policy.deductTypes.includes(type)) {
        const b = await this.balanceOf(r.organizationId, r.userId, year, policy.deductTypes, tx, r.id);
        if (b.available < num(r.days)) throw new ConflictException(`${year}년 연차가 부족해 승인할 수 없습니다. (사용 가능 ${b.available}일) 먼저 연차를 조정해 주세요.`);
        await tx.leaveLedger.create({
          data: { organizationId: r.organizationId, userId: r.userId, year, kind: 'USE', days: new Prisma.Decimal(-num(r.days)), requestId: r.id, note: `${LEAVE_TYPE_LABELS[type]} ${this.range(r)}`, createdById: auth.userId },
        });
      }
      const ev = await tx.calendarEvent.create({
        data: {
          organizationId: r.organizationId,
          title: `${requester?.name ?? ''} ${LEAVE_TYPE_LABELS[type]}`.trim(),
          startAt: new Date(`${ymd(r.startDate)}T00:00:00.000Z`),
          endAt: new Date(`${ymd(r.endDate)}T23:59:59.999Z`),
          allDay: true,
          isPrivate: false,
          kind: 'LEAVE',
          leaveType: LEAVE_TYPE_LABELS[type],
          createdById: r.userId,
        },
      });
      await tx.leaveRequest.update({ where: { id: r.id }, data: { calendarEventId: ev.id } });
      await this.activity.record({ organizationId: r.organizationId, entityType: EntityType.EVENT, entityId: ev.id, action: 'leave.created', actorId: auth.userId, changes: { title: ev.title } }, tx);
    });
    await this.audit.forUser(auth, auto ? 'leave.auto_approved' : 'leave.approved', { entityType: 'leave_request', entityId: r.id, metadata: { days: num(r.days), type } });
    if (!auto) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [r.userId], type: NotificationType.APPROVAL_COMPLETED, actorId: auth.userId,
        title: `휴가 승인: ${LEAVE_TYPE_LABELS[type]} ${this.range(r)}`, body: dto.note, link: LINK,
      });
    }
    this.google?.schedulePush(r.organizationId);
  }

  /** 본인: 대기 건 또는 아직 시작 안 한 승인 건 취소. 관리자: 지난 승인 건도 취소 가능 */
  async cancel(auth: AuthContext, id: string) {
    const r = await this.prisma.leaveRequest.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!r) throw new NotFoundException('휴가 신청을 찾을 수 없습니다.');
    const own = r.userId === auth.userId;
    const decider = await this.scope.canDecide(auth, r.userId);
    if (!own && !decider) throw new ForbiddenException('이 휴가를 취소할 권한이 없습니다.');
    if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw new ConflictException('이미 취소·반려된 신청입니다.');
    const today = kstDate(new Date());
    if (r.status === 'APPROVED' && own && !decider && ymd(r.startDate) <= today) {
      throw new ForbiddenException('이미 시작된 휴가는 관리자에게 취소를 요청해 주세요.');
    }
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.leaveRequest.updateMany({ where: { id, status: r.status }, data: { status: 'CANCELLED', decidedAt: r.decidedAt ?? new Date(), decisionNote: r.decisionNote } });
      if (claimed.count !== 1) throw new ConflictException('상태가 바뀌었습니다. 새로고침해 주세요.');
      if (r.status !== 'APPROVED') return;
      const used = await tx.leaveLedger.aggregate({ where: { requestId: id }, _sum: { days: true } });
      const back = -num(used._sum.days);
      if (back > 0) {
        await tx.leaveLedger.create({
          data: { organizationId: r.organizationId, userId: r.userId, year: r.startDate.getUTCFullYear(), kind: 'RESTORE', days: new Prisma.Decimal(back), requestId: id, note: `취소: ${LEAVE_TYPE_LABELS[r.type as LeaveTypeKey]} ${this.range(r)}`, createdById: auth.userId },
        });
      }
      if (r.calendarEventId) await tx.calendarEvent.updateMany({ where: { id: r.calendarEventId }, data: { deletedAt: new Date() } });
    });
    await this.audit.forUser(auth, 'leave.cancelled', { entityType: 'leave_request', entityId: id, metadata: { wasApproved: r.status === 'APPROVED' } });
    if (!own) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [r.userId], type: NotificationType.SYSTEM, actorId: auth.userId,
        title: `휴가 취소됨: ${LEAVE_TYPE_LABELS[r.type as LeaveTypeKey]} ${this.range(r)}`, link: LINK,
      });
    }
    if (r.status === 'APPROVED') this.google?.schedulePush(r.organizationId);
    return this.get(auth, id);
  }

  // ───────────── 관리자 조정 ─────────────

  async adjust(auth: AuthContext, dto: AdjustLeaveDto) {
    await this.assertAdjust(auth, dto.userId);
    if (dto.days === 0) throw new BadRequestException('0일은 조정할 수 없습니다.');
    if (Math.round(dto.days * 2) !== dto.days * 2) throw new BadRequestException('0.5일 단위로 입력해 주세요.');
    await this.prisma.leaveLedger.create({
      data: { organizationId: auth.organizationId, userId: dto.userId, year: dto.year, kind: 'ADJUST', days: new Prisma.Decimal(dto.days), note: dto.note.trim(), createdById: auth.userId },
    });
    await this.audit.forUser(auth, 'leave.adjusted', { entityType: 'user', entityId: dto.userId, metadata: { year: dto.year, days: dto.days } });
    return this.balance(auth, dto.userId, dto.year);
  }

  /** 잔여를 원하는 값으로 맞춘다 (차이만큼 ADJUST) */
  async setBalance(auth: AuthContext, dto: SetBalanceDto) {
    await this.assertAdjust(auth, dto.userId);
    if (Math.round(dto.remaining * 2) !== dto.remaining * 2) throw new BadRequestException('0.5일 단위로 입력해 주세요.');
    const policy = await this.scope.policy(auth.organizationId);
    const b = await this.balanceOf(auth.organizationId, dto.userId, dto.year, policy.deductTypes);
    const diff = round2(dto.remaining - b.remaining);
    if (diff !== 0) {
      await this.prisma.leaveLedger.create({
        data: { organizationId: auth.organizationId, userId: dto.userId, year: dto.year, kind: 'ADJUST', days: new Prisma.Decimal(diff), note: dto.note.trim(), createdById: auth.userId },
      });
      await this.audit.forUser(auth, 'leave.adjusted', { entityType: 'user', entityId: dto.userId, metadata: { year: dto.year, days: diff, setTo: dto.remaining } });
    }
    return this.balance(auth, dto.userId, dto.year);
  }

  private async assertAdjust(auth: AuthContext, userId: string) {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('연차를 조정할 권한이 없습니다.');
    if (userId === auth.userId && auth.roleKey !== 'OWNER') throw new ForbiddenException('본인 연차는 다른 관리자가 조정해야 합니다.');
    if (!(await this.scope.canView(auth, userId))) throw new NotFoundException('직원을 찾을 수 없습니다.');
  }

  // ───────────── 자동 부여 ─────────────

  /** 회계연도 기준 월차·연차 자동 부여 (멱등). 크론이 매일 부른다 */
  async runAccrual(today = kstDate(new Date())): Promise<{ granted: number }> {
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    let granted = 0;
    for (const org of orgs) {
      const policy = await this.scope.policy(org.id);
      const ms = await this.prisma.membership.findMany({
        where: { organizationId: org.id, employmentStatus: { not: 'RESIGNED' }, hireDate: { not: null }, user: { deletedAt: null, status: { not: 'DISABLED' } } },
        select: { userId: true, hireDate: true, role: { select: { key: true } } },
      });
      for (const m of ms) {
        if (policy.accrualExcludeRoles.includes(m.role.key)) continue;
        const items = accrualsFor(ymd(m.hireDate!), today, policy.accrualStart);
        if (!items.length) continue;
        const r = await this.prisma.leaveLedger.createMany({
          data: items.map((a) => ({ organizationId: org.id, userId: m.userId, year: a.year, kind: 'GRANT' as const, days: new Prisma.Decimal(a.days), note: a.note, sourceKey: a.sourceKey })),
          skipDuplicates: true,
        });
        granted += r.count;
      }
    }
    if (granted) this.logger.log(`연차 자동 부여 ${granted}건`);
    return { granted };
  }

  // ───────────── 표시 ─────────────

  private range(r: Pick<LeaveRequest, 'startDate' | 'endDate'>) {
    const s = ymd(r.startDate);
    const e = ymd(r.endDate);
    return s === e ? s : `${s} ~ ${e}`;
  }

  private present(r: LeaveRequest, userName: string, canDecide: boolean) {
    const type = r.type as LeaveTypeKey;
    return {
      id: r.id, userId: r.userId, userName, type, typeLabel: LEAVE_TYPE_LABELS[type], startDate: ymd(r.startDate), endDate: ymd(r.endDate),
      days: num(r.days), reason: r.reason, status: r.status, decidedAt: r.decidedAt, decisionNote: r.decisionNote, createdAt: r.createdAt, canDecide,
    };
  }
}
