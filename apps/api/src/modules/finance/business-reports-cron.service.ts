import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addMonths, formatKRW, kstTodayYmd, lastDayOfMonth, type DateRange } from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BusinessReportsService, changeRate } from './business-reports.service';
import { fromMinor } from './finance.repository';

export const MONTHLY_SUMMARY = 'MONTHLY_SUMMARY';
/** 받는 사람: 최고관리자·경영진 */
const RECIPIENT_ROLES = ['OWNER', 'EXECUTIVE'];
/** 매월 1일에 보내되, 크론이 빠졌을 때를 위해 3일까지는 재시도한다 */
const CATCH_UP_DAYS = 3;

const pad = (n: number) => String(n).padStart(2, '0');
const pct = (v: number | null) => (v == null ? '' : ` (전월 대비 ${v > 0 ? '+' : ''}${v}%)`);

/**
 * 월간 경영 요약 알림 (Vercel Cron 매일 실행, 한국 날짜 1~3일에만 동작).
 * 조직·월마다 business_report_runs 에 (organizationId, kind, period) 고유 행을 먼저 만들고 같은 트랜잭션에서 알림을 보낸다 —
 * 여러 번 실행하거나 동시에 실행해도 한 번만 보낸다.
 */
@Injectable()
export class BusinessReportsCronService {
  private readonly logger = new Logger(BusinessReportsCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: BusinessReportsService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  async run(now = new Date(), opts: { force?: boolean } = {}) {
    const today = kstTodayYmd(now);
    const [y, mo, d] = today.split('-').map(Number);
    const target = addMonths(y, mo, -1);
    const period = `${target.year}-${pad(target.month)}`;
    const result = { date: today, period, sent: 0, skipped: 0, recipients: 0 };
    if (d > CATCH_UP_DAYS && !opts.force) return { ...result, reason: 'not_due' };

    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    for (const org of orgs) {
      try {
        const done = await this.prisma.businessReportRun.count({ where: { organizationId: org.id, kind: MONTHLY_SUMMARY, period } });
        if (done) {
          result.skipped += 1;
          continue;
        }
        const n = await this.sendFor(org.id, target.year, target.month);
        if (n == null) result.skipped += 1;
        else {
          result.sent += 1;
          result.recipients += n;
        }
      } catch (e) {
        this.logger.error(`월간 경영 요약 실패 ${org.id}: ${(e as Error).message}`);
      }
    }
    return result;
  }

  /** 한 조직의 지난달 요약 발송. 이미 보냈으면 null, 보냈으면 받는 사람 수 */
  async sendFor(organizationId: string, year: number, month: number): Promise<number | null> {
    const period = `${year}-${pad(month)}`;
    const range: DateRange = { from: `${period}-01`, to: `${period}-${pad(lastDayOfMonth(year, month))}` };
    const prevM = addMonths(year, month, -1);
    const prevP = `${prevM.year}-${pad(prevM.month)}`;
    const prevRange: DateRange = { from: `${prevP}-01`, to: `${prevP}-${pad(lastDayOfMonth(prevM.year, prevM.month))}` };

    const [cur, prev, budget, clients, pending, members] = await Promise.all([
      this.reports.totals({ organizationId, range }),
      this.reports.totals({ organizationId, range: prevRange }),
      this.reports.budgetVsActual({ organizationId, range }),
      this.reports.byClient({ organizationId, range }, { includeContractAmount: false }),
      this.prisma.financialTransaction.count({ where: { organizationId, deletedAt: null, status: 'PENDING', type: 'EXPENSE' } }),
      this.prisma.membership.findMany({
        where: { organizationId, employmentStatus: { not: 'RESIGNED' }, role: { key: { in: RECIPIENT_ROLES } }, user: { status: 'ACTIVE', deletedAt: null } },
        select: { userId: true },
      }),
    ]);
    const net = cur.revenue - cur.expense;
    const prevNet = prev.revenue - prev.expense;
    const over = budget.filter((l) => l.actual > l.periodBudget).length;
    const top = clients.rows.find((c) => c.revenue > 0n) ?? null;
    const summary = {
      revenue: fromMinor(cur.revenue),
      expense: fromMinor(cur.expense),
      net: fromMinor(net),
      revenueChange: changeRate(cur.revenue, prev.revenue),
      expenseChange: changeRate(cur.expense, prev.expense),
      netChange: changeRate(net, prevNet),
      overBudgetLines: over,
      pendingExpenses: pending,
      topClient: top ? { id: top.id, name: top.name, revenue: fromMinor(top.revenue) } : null,
    };
    const recipients = [...new Set(members.map((x) => x.userId))];
    const body = [
      `수입 ${formatKRW(summary.revenue)}${pct(summary.revenueChange)}`,
      `지출 ${formatKRW(summary.expense)}${pct(summary.expenseChange)}`,
      `손익 ${formatKRW(summary.net)}`,
      `예산 초과 항목 ${over}건`,
      `승인 대기 지출 ${pending}건`,
      ...(top ? [`최대 매출 거래처 ${top.name} ${formatKRW(fromMinor(top.revenue))}`] : []),
    ].join(' · ');

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.businessReportRun.create({
          data: { organizationId, kind: MONTHLY_SUMMARY, period, summary: summary as unknown as Prisma.InputJsonValue, recipientCount: recipients.length },
        });
        await this.notify.send({
          organizationId,
          userIds: recipients,
          type: 'SYSTEM',
          title: `지난달 경영 요약 (${year}년 ${month}월)`,
          body,
          link: `/admin/finance/business-report?from=${range.from}&to=${range.to}`,
        }, tx);
        await this.audit.log({ action: 'finance.business_report.monthly_sent', organizationId, metadata: { period, recipients: recipients.length } }, tx);
      });
    } catch (e) {
      // 동시에 실행된 다른 크론이 먼저 보냄
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
    return recipients.length;
  }
}
