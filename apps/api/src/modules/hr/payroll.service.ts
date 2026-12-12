import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma, type Payslip } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { normalizePolicy } from '../attendance/attendance-rules';
import { POLICY_KEY } from '../attendance/attendance-scope.service';
import { AttendanceService } from '../attendance/attendance.service';
import { companyInfo, memberInfos, monthLastDay, ymd, type MemberInfo } from './hr-common';
import type { CreatePayrollRunDto, UpdatePayslipDto } from './hr.dto';
import { computeTotals, money, suggestDeductions, type PayItem } from './payroll-math';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function payslipLink(id: string): string {
  return `/admin/me/payslips/${id}`;
}

export interface AttendanceFigures {
  workDays: number | null;
  workMinutes: number | null;
  overtimeMinutes: number | null;
  nightMinutes: number | null;
  holidayMinutes: number | null;
}
const NO_FIGURES: AttendanceFigures = { workDays: null, workMinutes: null, overtimeMinutes: null, nightMinutes: null, holidayMinutes: null };

function itemsOf(json: Prisma.JsonValue): PayItem[] {
  return Array.isArray(json) ? (json as unknown as PayItem[]) : [];
}

function presentSlip(p: Payslip, member?: MemberInfo) {
  return {
    id: p.id,
    runId: p.runId,
    userId: p.userId,
    name: member?.name ?? '(알 수 없음)',
    email: member?.email ?? null,
    department: member?.department ?? null,
    title: member?.title ?? null,
    employeeNumber: member?.employeeNumber ?? null,
    items: itemsOf(p.items),
    grossPay: money(p.grossPay),
    totalDeduction: money(p.totalDeduction),
    netPay: money(p.netPay),
    workDays: p.workDays,
    workMinutes: p.workMinutes,
    overtimeMinutes: p.overtimeMinutes,
    nightMinutes: p.nightMinutes,
    holidayMinutes: p.holidayMinutes,
    memo: p.memo,
    viewedAt: p.viewedAt,
    updatedAt: p.updatedAt,
  };
}

/**
 * 급여명세서 (payroll.manage). 월별 묶음(run)을 만들면 재직자마다 명세서를 미리 채우고,
 * 발행하면 직원이 본인 명세서를 볼 수 있다. 명세서 금액은 감사 로그에 남기지 않는다(ID·월만).
 */
@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // ───────────── 관리자 ─────────────

  async listRuns(auth: AuthContext) {
    const runs = await this.prisma.payrollRun.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: { month: 'desc' },
      include: { _count: { select: { payslips: true } } },
    });
    const sums = await this.prisma.payslip.groupBy({
      by: ['runId'],
      where: { runId: { in: runs.map((r) => r.id) } },
      _sum: { grossPay: true, netPay: true },
    });
    const viewed = await this.prisma.payslip.groupBy({
      by: ['runId'],
      where: { runId: { in: runs.map((r) => r.id) }, viewedAt: { not: null } },
      _count: { _all: true },
    });
    const sumBy = new Map(sums.map((s) => [s.runId, s._sum]));
    const viewedBy = new Map(viewed.map((v) => [v.runId, v._count._all]));
    return runs.map(({ _count, ...r }) => ({
      ...this.presentRun(r),
      payslipCount: _count.payslips,
      viewedCount: viewedBy.get(r.id) ?? 0,
      grossTotal: money(sumBy.get(r.id)?.grossPay ?? new Prisma.Decimal(0)),
      netTotal: money(sumBy.get(r.id)?.netPay ?? new Prisma.Decimal(0)),
    }));
  }

  private presentRun(r: { id: string; month: string; payDate: Date; status: string; publishedAt: Date | null; publishedById: string | null; createdById: string; createdAt: Date; updatedAt: Date }) {
    return { id: r.id, month: r.month, payDate: ymd(r.payDate), status: r.status, publishedAt: r.publishedAt, publishedById: r.publishedById, createdById: r.createdById, createdAt: r.createdAt, updatedAt: r.updatedAt };
  }

  private async findRun(auth: AuthContext, id: string) {
    const run = await this.prisma.payrollRun.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!run) throw new NotFoundException('급여명세서 묶음을 찾을 수 없습니다.');
    return run;
  }

  async createRun(auth: AuthContext, dto: CreatePayrollRunDto) {
    const exists = await this.prisma.payrollRun.findUnique({ where: { organizationId_month: { organizationId: auth.organizationId, month: dto.month } }, select: { id: true } });
    if (exists) throw new ConflictException(`${dto.month} 급여명세서가 이미 있습니다.`);
    const monthEnd = monthLastDay(dto.month);
    const members = [...(await memberInfos(this.prisma, auth.organizationId)).values()]
      .filter((m) => m.active && (!m.hireDate || m.hireDate <= monthEnd))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

    // 직전 달 이전 명세서 중 가장 최근 것의 항목을 복사 (없으면 빈 항목)
    const previous = await this.prisma.payslip.findMany({
      where: { organizationId: auth.organizationId, userId: { in: members.map((m) => m.userId) }, run: { month: { lt: dto.month } } },
      orderBy: { run: { month: 'desc' } },
      select: { userId: true, items: true },
    });
    const prevItems = new Map<string, PayItem[]>();
    for (const p of previous) if (!prevItems.has(p.userId)) prevItems.set(p.userId, itemsOf(p.items));

    const figures = await this.attendanceFigures(auth.organizationId, dto.month, members.map((m) => m.userId));

    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payrollRun.create({
        data: { organizationId: auth.organizationId, month: dto.month, payDate: new Date(dto.payDate), createdById: auth.userId },
      });
      if (members.length) {
        await tx.payslip.createMany({
          data: members.map((m) => {
            const items = prevItems.get(m.userId) ?? [];
            const totals = computeTotals(items);
            return {
              organizationId: auth.organizationId,
              runId: created.id,
              userId: m.userId,
              items: items as unknown as Prisma.InputJsonValue,
              ...totals,
              ...(figures.get(m.userId) ?? NO_FIGURES),
            };
          }),
        });
      }
      return created;
    });
    await this.audit.forUser(auth, 'payroll.run.created', { entityType: 'payroll_run', entityId: run.id, metadata: { month: run.month, payslips: members.length } });
    return this.getRun(auth, run.id);
  }

  /** 근태 모듈이 있으면 월 근무 집계를 가져온다 (없거나 실패하면 빈 값) */
  private async attendanceFigures(organizationId: string, month: string, userIds: string[]): Promise<Map<string, AttendanceFigures>> {
    const out = new Map<string, AttendanceFigures>();
    let att: AttendanceService;
    try {
      att = this.moduleRef.get(AttendanceService, { strict: false });
    } catch {
      return out;
    }
    try {
      const row = await this.prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: POLICY_KEY } } });
      const policy = normalizePolicy(row?.value);
      for (const userId of userIds) {
        const { summary } = await att.monthFor(organizationId, userId, month, policy);
        if (summary.attendedDays === 0 && summary.workMinutes === 0) continue;
        out.set(userId, {
          workDays: summary.attendedDays,
          workMinutes: summary.workMinutes,
          overtimeMinutes: summary.overtimeMinutes,
          nightMinutes: summary.nightMinutes,
          holidayMinutes: summary.holidayMinutes,
        });
      }
    } catch (e) {
      this.logger.warn(`근태 집계를 가져오지 못했습니다: ${(e as Error).message}`);
    }
    return out;
  }

  async getRun(auth: AuthContext, id: string) {
    const run = await this.findRun(auth, id);
    const slips = await this.prisma.payslip.findMany({ where: { runId: run.id } });
    const members = await memberInfos(this.prisma, auth.organizationId, slips.map((s) => s.userId));
    const payslips = slips.map((s) => presentSlip(s, members.get(s.userId))).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const sum = (k: 'grossPay' | 'totalDeduction' | 'netPay') => money(slips.reduce((a, s) => a.add(s[k]), new Prisma.Decimal(0)));
    return { ...this.presentRun(run), payslips, totals: { grossPay: sum('grossPay'), totalDeduction: sum('totalDeduction'), netPay: sum('netPay') } };
  }

  async updateRun(auth: AuthContext, id: string, payDate: string) {
    const run = await this.findRun(auth, id);
    if (run.status !== 'DRAFT') throw new BadRequestException('발행된 급여명세서는 고칠 수 없습니다. 발행을 취소한 뒤 고치세요.');
    await this.prisma.payrollRun.update({ where: { id }, data: { payDate: new Date(payDate) } });
    await this.audit.forUser(auth, 'payroll.run.updated', { entityType: 'payroll_run', entityId: id, metadata: { month: run.month } });
    return this.getRun(auth, id);
  }

  async deleteRun(auth: AuthContext, id: string) {
    const run = await this.findRun(auth, id);
    if (run.status !== 'DRAFT') throw new BadRequestException('발행된 급여명세서는 삭제할 수 없습니다. 먼저 발행을 취소하세요.');
    await this.prisma.payrollRun.delete({ where: { id } });
    await this.audit.forUser(auth, 'payroll.run.deleted', { entityType: 'payroll_run', entityId: id, metadata: { month: run.month } });
    return { ok: true };
  }

  async updatePayslip(auth: AuthContext, id: string, dto: UpdatePayslipDto) {
    const slip = await this.prisma.payslip.findFirst({ where: { id, organizationId: auth.organizationId }, include: { run: true } });
    if (!slip) throw new NotFoundException('급여명세서를 찾을 수 없습니다.');
    if (slip.run.status !== 'DRAFT') throw new BadRequestException('발행된 급여명세서는 고칠 수 없습니다. 발행을 취소한 뒤 고치세요.');
    const items: PayItem[] = dto.items.map((i) => ({ kind: i.kind, code: i.code, label: i.label, amount: new Prisma.Decimal(i.amount).toString() }));
    const totals = computeTotals(items);
    if (totals.netPay.isNegative()) throw new BadRequestException('공제 합계가 지급 합계보다 클 수 없습니다.');
    const updated = await this.prisma.payslip.update({
      where: { id },
      data: { items: items as unknown as Prisma.InputJsonValue, ...totals, ...(dto.memo !== undefined ? { memo: dto.memo?.trim() || null } : {}) },
    });
    await this.audit.forUser(auth, 'payroll.payslip.updated', { entityType: 'payslip', entityId: id, metadata: { runId: slip.runId, month: slip.run.month } });
    const members = await memberInfos(this.prisma, auth.organizationId, [updated.userId]);
    return presentSlip(updated, members.get(updated.userId));
  }

  suggest(gross: string, incomeTax?: string) {
    return { ...suggestDeductions(gross, incomeTax), note: '제안값입니다. 2026년 4대보험 근로자 부담 요율로 계산했으며(10원 미만 절사), 소득세는 간이세액표를 확인해 직접 입력하세요.' };
  }

  async publish(auth: AuthContext, id: string) {
    const run = await this.findRun(auth, id);
    if (run.status === 'PUBLISHED') throw new BadRequestException('이미 발행된 급여명세서입니다.');
    const slips = await this.prisma.payslip.findMany({ where: { runId: id }, select: { id: true, userId: true } });
    if (slips.length === 0) throw new BadRequestException('발행할 명세서가 없습니다.');
    await this.prisma.payrollRun.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: auth.userId } });
    for (const s of slips) {
      try {
        await this.notify.send({
          organizationId: auth.organizationId,
          userIds: [s.userId],
          type: 'SYSTEM',
          title: `${run.month} 급여명세서가 발행되었습니다`,
          link: payslipLink(s.id),
          entityId: s.id,
        });
      } catch (e) {
        this.logger.error(`급여명세서 알림 실패: ${(e as Error).message}`);
      }
    }
    await this.audit.forUser(auth, 'payroll.run.published', { entityType: 'payroll_run', entityId: id, metadata: { month: run.month, payslips: slips.length } });
    return this.getRun(auth, id);
  }

  async unpublish(auth: AuthContext, id: string) {
    const run = await this.findRun(auth, id);
    if (run.status !== 'PUBLISHED') throw new BadRequestException('발행되지 않은 급여명세서입니다.');
    const viewed = await this.prisma.payslip.count({ where: { runId: id, viewedAt: { not: null } } });
    await this.prisma.payrollRun.update({ where: { id }, data: { status: 'DRAFT', publishedAt: null, publishedById: null } });
    await this.audit.forUser(auth, 'payroll.run.unpublished', { entityType: 'payroll_run', entityId: id, metadata: { month: run.month, viewed } });
    return this.getRun(auth, id);
  }

  async exportRun(auth: AuthContext, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const run = await this.getRun(auth, id);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'OOGAM';
    wb.created = new Date();
    const ws = wb.addWorksheet(`급여 ${run.month}`, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    // 항목 열: 지급 → 공제 순, 처음 나온 순서대로
    const cols: { key: string; label: string; kind: string }[] = [];
    for (const kind of ['EARNING', 'DEDUCTION']) {
      for (const p of run.payslips) for (const it of p.items) {
        const key = `${it.kind}:${it.code}:${it.label}`;
        if (it.kind === kind && !cols.some((c) => c.key === key)) cols.push({ key, label: `${it.kind === 'EARNING' ? '[지급]' : '[공제]'} ${it.label}`, kind });
      }
    }
    const NUM = '#,##0.##';
    ws.columns = [
      { header: '이름', key: 'name', width: 12 },
      { header: '이메일', key: 'email', width: 26 },
      { header: '부서', key: 'dept', width: 12 },
      { header: '직함', key: 'title', width: 10 },
      { header: '근무일', key: 'workDays', width: 8 },
      { header: '근무시간(h)', key: 'work', width: 10 },
      { header: '연장(h)', key: 'overtime', width: 8 },
      { header: '야간(h)', key: 'night', width: 8 },
      { header: '휴일(h)', key: 'holiday', width: 8 },
      ...cols.map((c, i) => ({ header: c.label, key: `c${i}`, width: 14, style: { numFmt: NUM } })),
      { header: '지급 합계', key: 'gross', width: 14, style: { numFmt: NUM } },
      { header: '공제 합계', key: 'deduction', width: 14, style: { numFmt: NUM } },
      { header: '실지급액', key: 'net', width: 14, style: { numFmt: NUM } },
      { header: '메모', key: 'memo', width: 30 },
    ];
    const h = (min: number | null) => (min == null ? '' : Math.round((min / 60) * 100) / 100);
    for (const p of run.payslips) {
      const amounts: Record<string, number> = {};
      cols.forEach((c, i) => {
        const total = p.items.filter((it) => `${it.kind}:${it.code}:${it.label}` === c.key).reduce((a, it) => a.add(it.amount), new Prisma.Decimal(0));
        amounts[`c${i}`] = total.toNumber();
      });
      ws.addRow({
        name: p.name, email: p.email ?? '', dept: p.department ?? '', title: p.title ?? '',
        workDays: p.workDays ?? '', work: h(p.workMinutes), overtime: h(p.overtimeMinutes), night: h(p.nightMinutes), holiday: h(p.holidayMinutes),
        ...amounts,
        gross: Number(p.grossPay), deduction: Number(p.totalDeduction), net: Number(p.netPay), memo: p.memo ?? '',
      });
    }
    ws.getRow(1).font = { bold: true };
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit.forUser(auth, 'payroll.run.exported', { entityType: 'payroll_run', entityId: id, metadata: { month: run.month, payslips: run.payslips.length } });
    return { buffer, filename: `payroll-${run.month}.xlsx` };
  }

  // ───────────── 직원 본인 ─────────────

  async myPayslips(auth: AuthContext) {
    const rows = await this.prisma.payslip.findMany({
      where: { organizationId: auth.organizationId, userId: auth.userId, run: { status: 'PUBLISHED' } },
      include: { run: { select: { month: true, payDate: true, publishedAt: true } } },
      orderBy: { run: { month: 'desc' } },
    });
    return rows.map((p) => ({
      id: p.id, month: p.run.month, payDate: ymd(p.run.payDate), publishedAt: p.run.publishedAt,
      grossPay: money(p.grossPay), totalDeduction: money(p.totalDeduction), netPay: money(p.netPay), viewedAt: p.viewedAt,
    }));
  }

  async myPayslip(auth: AuthContext, id: string) {
    const p = await this.prisma.payslip.findFirst({
      where: { id, organizationId: auth.organizationId, userId: auth.userId, run: { status: 'PUBLISHED' } },
      include: { run: { select: { month: true, payDate: true, publishedAt: true } } },
    });
    if (!p) throw new NotFoundException('급여명세서를 찾을 수 없습니다.');
    let viewedAt = p.viewedAt;
    if (!viewedAt) {
      viewedAt = new Date();
      await this.prisma.payslip.update({ where: { id }, data: { viewedAt } });
      await this.audit.forUser(auth, 'payroll.payslip.viewed', { entityType: 'payslip', entityId: id, metadata: { runId: p.runId, month: p.run.month } });
    }
    // 이 명세서 알림은 읽음 처리
    await this.prisma.notification
      .updateMany({ where: { organizationId: auth.organizationId, userId: auth.userId, readAt: null, link: payslipLink(id) }, data: { readAt: new Date() } })
      .catch(() => undefined);
    const [members, company] = await Promise.all([memberInfos(this.prisma, auth.organizationId, [auth.userId]), companyInfo(this.prisma, auth.organizationId)]);
    return {
      ...presentSlip({ ...p, viewedAt }, members.get(auth.userId)),
      month: p.run.month,
      payDate: ymd(p.run.payDate),
      publishedAt: p.run.publishedAt,
      company: { name: company.name, legalName: company.legalName, representative: company.representative, businessNumber: company.businessNumber, address: company.address },
    };
  }
}
