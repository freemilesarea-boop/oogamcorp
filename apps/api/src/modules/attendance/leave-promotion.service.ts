import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, type LeavePromotion } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { AuditService } from '../../common/audit/audit.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { addDays, dateOnly, isWorkday, isYmd, kstDate, promotionRoundDue, ymd, type AttendancePolicy } from './attendance-rules';
import { AttendanceScope } from './attendance-scope.service';
import { LeaveService } from './leave.service';

const LINK = '/admin/leave';
const MANAGE_LINK = '/admin/leave?tab=promotion';
const num = (d: Prisma.Decimal | number | null | undefined) => Number(d ?? 0);

export interface PromotionRunResult {
  organizations: number;
  notified: number;
  skipped: number;
}

/**
 * 연차 사용 촉진 (근로기준법 제61조), 회계연도(1~12월) 기준.
 * - 1차(기본 7/1): 미사용 연차가 있는 직원에게 남은 일수를 알리고 10일 안에 사용 계획을 내게 한다
 * - 2차(기본 11/1): 여전히 남은 직원에게 회사가 사용 시기를 지정한다고 알리고, 관리자에게 지정할 대상을 알린다
 * - 관리자가 사용 시기를 지정하면 직원에게 통보한다
 * 모든 통보·계획·지정은 leave_promotions 에 추가 전용으로 남긴다 (법적 증빙).
 * 입사 1년 미만 직원의 월차 촉진(제61조 제2항)은 다루지 않는다.
 */
@Injectable()
export class LeavePromotionService {
  private readonly logger = new Logger(LeavePromotionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AttendanceScope,
    private readonly leave: LeaveService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  // ───────────── 실행 (크론·수동) ─────────────

  /** 크론: 정책의 촉진일(+14일 따라잡기)이면 그 차수를 실행. 사용자·연도·차수마다 한 번만 */
  async runDue(today = kstDate(new Date())): Promise<PromotionRunResult> {
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    const out: PromotionRunResult = { organizations: 0, notified: 0, skipped: 0 };
    for (const org of orgs) {
      const policy = await this.scope.policy(org.id);
      const round = promotionRoundDue(today, policy);
      if (!round) continue;
      const r = await this.runRound(org.id, Number(today.slice(0, 4)), round, policy, today, null);
      out.organizations++;
      out.notified += r.notified;
      out.skipped += r.skipped;
    }
    if (out.notified) this.logger.log(`연차 사용 촉진 통보 ${out.notified}건`);
    return out;
  }

  /** 관리자 수동 실행 (올해) */
  async runManual(auth: AuthContext, round: 1 | 2) {
    this.assertManager(auth);
    const today = kstDate(new Date());
    const year = Number(today.slice(0, 4));
    const policy = await this.scope.policy(auth.organizationId);
    if (round === 2) {
      const first = await this.prisma.leavePromotion.count({ where: { organizationId: auth.organizationId, year, round: 1, kind: 'NOTICE' } });
      if (!first) throw new BadRequestException('1차 촉진을 먼저 실행해 주세요.');
    }
    const r = await this.runRound(auth.organizationId, year, round, policy, today, auth.userId);
    await this.audit.forUser(auth, 'leave.promotion_run', { metadata: { year, round, ...r } });
    return { year, round, ...r };
  }

  /** 대상: 재직 중(퇴사·비활성 제외), 자동 부여 제외 역할(대표 등)이 아니고, 그해 미사용 연차가 남은 직원 */
  async runRound(organizationId: string, year: number, round: 1 | 2, policy: AttendancePolicy, today: string, actorId: string | null) {
    const sourceKey = `notice:${year}:${round}`;
    const targets = await this.eligible(organizationId, year, policy);
    const done = new Set(
      (await this.prisma.leavePromotion.findMany({ where: { organizationId, year, sourceKey }, select: { userId: true } })).map((r) => r.userId),
    );
    let notified = 0;
    let skipped = 0;
    for (const t of targets) {
      if (done.has(t.userId)) { skipped++; continue; }
      const due = round === 1 ? addDays(today, policy.promotionReplyDays) : null;
      let row: LeavePromotion;
      try {
        row = await this.prisma.leavePromotion.create({
          data: {
            organizationId, userId: t.userId, year, round, kind: 'NOTICE', unusedDays: new Prisma.Decimal(t.unused),
            dueDate: due ? dateOnly(due) : null, createdById: actorId, sourceKey,
            memo: round === 1 ? `${year}년 미사용 연차 ${t.unused}일 — ${due}까지 사용 계획 제출 요청` : `${year}년 미사용 연차 ${t.unused}일 — 회사가 사용 시기 지정 예정`,
          },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') { skipped++; continue; }
        throw e;
      }
      const days = `${t.unused}일`;
      await this.notify.send({
        // 수동 실행한 관리자 본인도 대상이면 받아야 하므로 actorId 를 넘기지 않는다
        organizationId, userIds: [t.userId], type: NotificationType.SYSTEM,
        title: round === 1
          ? `[연차 사용 촉진] ${year}년 미사용 연차 ${days} — ${due}까지 사용 계획을 제출해 주세요`
          : `[연차 사용 촉진 2차] ${year}년 미사용 연차 ${days} — 회사가 사용 시기를 지정합니다`,
        body: round === 1
          ? `근로기준법 제61조에 따른 연차 사용 촉진 안내입니다. ${year}년 연차 중 ${days}이 남아 있습니다. ${due}까지 휴가 화면의 ‘사용 계획 제출’에서 사용할 날짜를 알려 주세요. 계획을 내지 않으면 회사가 사용 시기를 지정해 통보할 수 있고, 사용하지 않은 연차는 보상되지 않을 수 있습니다.`
          : `근로기준법 제61조에 따른 2차 촉진 안내입니다. ${year}년 연차 중 ${days}이 아직 남아 있어 회사가 사용 시기를 지정해 통보합니다. 지정된 날에 쉬지 않으면 남은 연차는 보상되지 않을 수 있습니다.`,
        link: LINK,
      });
      await this.prisma.leavePromotion.update({ where: { id: row.id }, data: { deliveredAt: new Date() } });
      notified++;
    }
    if (round === 2 && notified) {
      const managers = await this.scope.managerIds(organizationId);
      await this.notify.send({
        organizationId, userIds: managers, type: NotificationType.SYSTEM,
        title: `[연차 사용 촉진 2차] ${year}년 사용 시기 지정 대상 ${notified}명`,
        body: '미사용 연차가 남은 직원의 사용 시기를 지정해 통보해 주세요.',
        link: MANAGE_LINK,
      });
    }
    return { notified, skipped, targets: targets.length };
  }

  private async eligible(organizationId: string, year: number, policy: AttendancePolicy) {
    const ms = await this.prisma.membership.findMany({
      where: { organizationId, employmentStatus: { not: 'RESIGNED' }, user: { deletedAt: null, status: 'ACTIVE' } },
      select: { userId: true, role: { select: { key: true } } },
    });
    const out: { userId: string; unused: number }[] = [];
    for (const m of ms) {
      if (policy.accrualExcludeRoles.includes(m.role.key)) continue;
      const b = await this.leave.balanceOf(organizationId, m.userId, year, policy.deductTypes);
      if (b.remaining > 0) out.push({ userId: m.userId, unused: b.remaining });
    }
    return out;
  }

  // ───────────── 직원: 내 촉진 내역 + 사용 계획 제출 ─────────────

  async mine(auth: AuthContext, year: number) {
    const rows = await this.prisma.leavePromotion.findMany({ where: { organizationId: auth.organizationId, userId: auth.userId, year }, orderBy: { createdAt: 'asc' } });
    const notice1 = rows.find((r) => r.kind === 'NOTICE' && r.round === 1) ?? null;
    return {
      year,
      canSubmitPlan: !!notice1,
      records: rows.map((r) => this.present(r)),
    };
  }

  async submitPlan(auth: AuthContext, dto: { year: number; dates: string[]; memo?: string }) {
    const notice = await this.prisma.leavePromotion.findFirst({ where: { organizationId: auth.organizationId, userId: auth.userId, year: dto.year, kind: 'NOTICE', round: 1 } });
    if (!notice) throw new BadRequestException(`${dto.year}년 연차 사용 촉진 통보를 받지 않았습니다.`);
    const policy = await this.scope.policy(auth.organizationId);
    const b = await this.leave.balanceOf(auth.organizationId, auth.userId, dto.year, policy.deductTypes);
    const dates = this.validDates(dto.dates, dto.year, policy, b.remaining);
    const row = await this.prisma.leavePromotion.create({
      data: {
        organizationId: auth.organizationId, userId: auth.userId, year: dto.year, round: 1, kind: 'PLAN', unusedDays: new Prisma.Decimal(b.remaining),
        dates: dates.map(dateOnly), memo: dto.memo?.trim() || null, createdById: auth.userId,
      },
    });
    const approvers = await this.scope.approversFor(auth.organizationId, auth.userId);
    await this.notify.send({
      organizationId: auth.organizationId, userIds: approvers, type: NotificationType.SYSTEM, actorId: auth.userId,
      title: `연차 사용 계획 제출: ${auth.name} (${dates.length}일)`, body: dates.join(', '), link: MANAGE_LINK,
    });
    const saved = await this.prisma.leavePromotion.update({ where: { id: row.id }, data: { deliveredAt: new Date() } });
    await this.audit.forUser(auth, 'leave.promotion_plan_submitted', { entityType: 'leave_promotion', entityId: row.id, metadata: { year: dto.year, days: dates.length, late: !!notice.dueDate && kstDate(new Date()) > ymd(notice.dueDate) } });
    return this.present(saved);
  }

  // ───────────── 관리자: 현황·사용 시기 지정·내보내기 ─────────────

  async overview(auth: AuthContext, year: number) {
    this.assertManager(auth);
    const policy = await this.scope.policy(auth.organizationId);
    const members = await this.scope.members(auth, { includeSelf: true, includeResigned: false });
    const rows = await this.prisma.leavePromotion.findMany({ where: { organizationId: auth.organizationId, year }, orderBy: { createdAt: 'asc' } });
    const byUser = new Map<string, LeavePromotion[]>();
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
    const out = [];
    for (const m of members) {
      const recs = byUser.get(m.userId) ?? [];
      const excluded = policy.accrualExcludeRoles.includes(m.roleKey);
      if (excluded && !recs.length) continue;
      const b = await this.leave.balanceOf(auth.organizationId, m.userId, year, policy.deductTypes);
      const last = (kind: string, round?: number) => [...recs].reverse().find((r) => r.kind === kind && (round === undefined || r.round === round));
      const n1 = last('NOTICE', 1);
      const plan = last('PLAN');
      const n2 = last('NOTICE', 2);
      const des = last('DESIGNATION');
      out.push({
        member: m,
        unusedNow: b.remaining,
        excluded,
        notice1: n1 ? this.present(n1) : null,
        plan: plan ? this.present(plan) : null,
        planLate: !!(plan && n1?.dueDate && kstDate(plan.createdAt) > ymd(n1.dueDate)),
        notice2: n2 ? this.present(n2) : null,
        designation: des ? this.present(des) : null,
        /** 2차 지정이 필요한 직원: 1차 통보를 받았고, 아직 남았는데 지정하지 않음 */
        needsDesignation: !!n1 && b.remaining > 0 && !des,
      });
    }
    return {
      year,
      policy: { firstDate: policy.promotionFirstDate, secondDate: policy.promotionSecondDate, replyDays: policy.promotionReplyDays },
      rows: out,
    };
  }

  async designate(auth: AuthContext, dto: { userId: string; year: number; dates: string[]; memo?: string }) {
    this.assertManager(auth);
    if (dto.userId === auth.userId && auth.roleKey !== 'OWNER') throw new ForbiddenException('본인 연차 사용 시기는 다른 관리자가 지정해야 합니다.');
    if (!(await this.scope.canView(auth, dto.userId))) throw new NotFoundException('직원을 찾을 수 없습니다.');
    const first = await this.prisma.leavePromotion.findFirst({ where: { organizationId: auth.organizationId, userId: dto.userId, year: dto.year, kind: 'NOTICE', round: 1 }, select: { id: true } });
    if (!first) throw new ConflictException('1차 촉진 통보 기록이 없는 직원은 사용 시기를 지정할 수 없습니다.');
    const policy = await this.scope.policy(auth.organizationId);
    const b = await this.leave.balanceOf(auth.organizationId, dto.userId, dto.year, policy.deductTypes);
    if (b.remaining <= 0) throw new BadRequestException('남은 연차가 없습니다.');
    const dates = this.validDates(dto.dates, dto.year, policy, b.remaining);
    const row = await this.prisma.leavePromotion.create({
      data: {
        organizationId: auth.organizationId, userId: dto.userId, year: dto.year, round: 2, kind: 'DESIGNATION', unusedDays: new Prisma.Decimal(b.remaining),
        dates: dates.map(dateOnly), memo: dto.memo?.trim() || null, createdById: auth.userId,
      },
    });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: [dto.userId], type: NotificationType.SYSTEM, actorId: auth.userId,
      title: `[연차 사용 시기 지정] ${dto.year}년 미사용 연차 ${b.remaining}일 — ${dates.length}일 지정`,
      body: `근로기준법 제61조에 따라 회사가 연차 사용 시기를 지정합니다: ${dates.join(', ')}.${dto.memo ? ` (${dto.memo.trim()})` : ''} 지정된 날에 휴가를 신청해 주세요.`,
      link: LINK,
    });
    const saved = await this.prisma.leavePromotion.update({ where: { id: row.id }, data: { deliveredAt: new Date() } });
    await this.audit.forUser(auth, 'leave.promotion_designated', { entityType: 'user', entityId: dto.userId, metadata: { year: dto.year, dates } });
    return this.present(saved);
  }

  async exportCsv(auth: AuthContext, year: number): Promise<string> {
    this.assertManager(auth);
    const rows = await this.prisma.leavePromotion.findMany({
      where: { organizationId: auth.organizationId, year },
      include: { user: { select: { name: true, email: true } } },
      orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }],
    });
    const actorIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const actors = new Map((await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const KIND: Record<string, string> = { NOTICE: '촉진 통보', PLAN: '사용 계획 제출', DESIGNATION: '사용 시기 지정' };
    const lines = [['이름', '이메일', '연도', '차수', '구분', '당시 미사용(일)', '날짜', '계획 제출 기한', '내용', '처리자', '기록 시각(KST)', '알림 전달 시각(KST)', '기록 ID']];
    for (const r of rows) {
      lines.push([
        r.user.name, r.user.email, String(r.year), `${r.round}차`, KIND[r.kind] ?? r.kind, String(num(r.unusedDays)),
        r.dates.map(ymd).join(' '), r.dueDate ? ymd(r.dueDate) : '', r.memo ?? '',
        r.createdById ? actors.get(r.createdById) ?? r.createdById : '자동(시스템)', kstStamp(r.createdAt), r.deliveredAt ? kstStamp(r.deliveredAt) : '', r.id,
      ]);
    }
    await this.audit.forUser(auth, 'leave.promotion_exported', { metadata: { year, rows: rows.length } });
    return '﻿' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // ───────────── 도우미 ─────────────

  private assertManager(auth: AuthContext) {
    if (!this.scope.isManager(auth)) throw new ForbiddenException('연차 사용 촉진을 관리할 권한이 없습니다.');
  }

  /** 그해 안, 오늘 이후의 근무일만. 남은 일수(올림)까지 */
  private validDates(raw: string[], year: number, policy: AttendancePolicy, remaining: number): string[] {
    const today = kstDate(new Date());
    const dates = [...new Set(raw)].sort();
    if (!dates.length) throw new BadRequestException('날짜를 하나 이상 골라 주세요.');
    for (const d of dates) {
      if (!isYmd(d) || Number(d.slice(0, 4)) !== year) throw new BadRequestException(`${year}년 날짜만 고를 수 있습니다: ${d}`);
      if (d < today) throw new BadRequestException(`지난 날짜는 고를 수 없습니다: ${d}`);
      if (!isWorkday(d, policy.holidays)) throw new BadRequestException(`주말·휴무일은 고를 수 없습니다: ${d}`);
    }
    if (dates.length > Math.max(1, Math.ceil(remaining))) throw new BadRequestException(`남은 연차(${remaining}일)보다 많은 날짜를 골랐습니다.`);
    return dates;
  }

  private present(r: LeavePromotion) {
    return {
      id: r.id, userId: r.userId, year: r.year, round: r.round, kind: r.kind, unusedDays: num(r.unusedDays),
      dates: r.dates.map(ymd), memo: r.memo, dueDate: r.dueDate ? ymd(r.dueDate) : null,
      auto: !r.createdById, deliveredAt: r.deliveredAt, createdAt: r.createdAt,
    };
  }
}

function kstStamp(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
}

function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
