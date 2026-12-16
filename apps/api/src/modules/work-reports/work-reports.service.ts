import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkReport, WorkReportItem, WorkReportPeriod } from '@prisma/client';
import {
  computeChange, isYmd, normalizeTaskTitle, periodEnd, periodLabel, periodStartOf, previousPeriodStart, type ReportLink,
} from '@oogam/shared';
import { AccessService } from '../../common/auth/access.service';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { presentFile } from '../files/files.service';
import { CreateWorkReportDto, UpdateWorkReportDto, WorkReportCommentDto, WorkReportItemDto, WorkReportQueryDto } from './work-reports.dto';

const LINK = (id: string) => `/admin/work-reports/${id}`;
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const dec = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
const toLinks = (v: Prisma.JsonValue): ReportLink[] =>
  Array.isArray(v)
    ? v.flatMap((x) => (x && typeof x === 'object' && !Array.isArray(x) && typeof x.url === 'string' ? [{ label: String(x.label ?? ''), url: x.url }] : []))
    : [];
const cleanLinks = (links?: { label: string; url: string }[]) =>
  (links ?? []).map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.url) as unknown as Prisma.InputJsonValue;

const USER_SELECT = { id: true, name: true, avatarUrl: true } as const;

/**
 * 주간·월간 업무 보고.
 * - 작성자 본인만 쓰고 고친다. 제출(SUBMITTED)한 보고는 workreports.read_all 권한자(매니저 이상)가 열람·코멘트한다.
 * - 같은 업무(업무명이 같은 항목)는 직전 보고의 '이번 값'을 '지난 값'으로 가져와 변화율·좋아짐/나빠짐을 계산한다.
 */
@Injectable()
export class WorkReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  private presentItem(i: WorkReportItem) {
    const value = dec(i.value);
    const prevValue = dec(i.prevValue);
    const changePct = dec(i.changePct);
    return {
      id: i.id,
      position: i.position,
      title: i.title,
      body: i.body,
      metricName: i.metricName,
      unit: i.unit,
      value,
      prevValue,
      changePct,
      direction: i.direction,
      links: toLinks(i.links),
      change: computeChange({ value, prevValue, changePct, direction: i.direction }),
    };
  }

  private summarize(items: WorkReportItem[]) {
    const c = { improved: 0, worse: 0, same: 0, none: 0 };
    for (const i of items) c[this.presentItem(i).change.outcome]++;
    return { itemCount: items.length, ...c };
  }

  private presentBase(r: WorkReport) {
    const start = ymdOf(r.periodStart);
    return {
      id: r.id,
      period: r.period,
      periodStart: start,
      periodEnd: periodEnd(r.period, start),
      periodLabel: periodLabel(r.period, start),
      status: r.status,
      title: r.title,
      submittedAt: r.submittedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      authorId: r.authorId,
    };
  }

  /** 열람 가능한 보고 (작성자 본인, 또는 전체 열람 권한자에게 제출된 보고) */
  private async findViewable(auth: AuthContext, id: string) {
    const r = await this.prisma.workReport.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!r) throw new NotFoundException('업무 보고를 찾을 수 없습니다.');
    const mine = r.authorId === auth.userId;
    if (!mine && !(r.status === 'SUBMITTED' && auth.permissions.has('workreports.read_all'))) {
      throw new NotFoundException('업무 보고를 찾을 수 없습니다.');
    }
    return { report: r, mine };
  }

  private async findOwn(auth: AuthContext, id: string) {
    const { report, mine } = await this.findViewable(auth, id);
    if (!mine) throw new ForbiddenException('본인이 작성한 보고만 고칠 수 있습니다.');
    return report;
  }

  async list(auth: AuthContext, q: WorkReportQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const scope = q.scope ?? 'mine';
    if (scope === 'all' && !auth.permissions.has('workreports.read_all')) {
      throw new ForbiddenException('전체 업무 보고를 볼 권한이 없습니다.');
    }
    if (q.periodStart && !isYmd(q.periodStart)) throw new BadRequestException('날짜 형식이 올바르지 않습니다.');
    const where: Prisma.WorkReportWhereInput = {
      organizationId: auth.organizationId,
      deletedAt: null,
      ...(q.period ? { period: q.period } : {}),
      ...(q.periodStart ? { periodStart: dateOf(q.periodStart) } : {}),
      ...(scope === 'mine'
        ? { authorId: auth.userId }
        : {
            ...(q.authorId ? { authorId: q.authorId } : {}),
            OR: [{ status: 'SUBMITTED' }, { authorId: auth.userId }],
          }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workReport.findMany({
        where,
        orderBy: [{ periodStart: 'desc' }, { updatedAt: 'desc' }],
        skip,
        take,
        include: {
          author: { select: USER_SELECT },
          items: { orderBy: { position: 'asc' } },
          _count: { select: { comments: { where: { deletedAt: null } } } },
        },
      }),
      this.prisma.workReport.count({ where }),
    ]);
    return paginated(
      rows.map((r) => ({
        ...this.presentBase(r),
        author: r.author,
        summaryPreview: r.summary.slice(0, 160),
        counts: this.summarize(r.items),
        commentCount: r._count.comments,
      })),
      total,
      page,
      pageSize,
    );
  }

  /** 이번 주·이번 달 등 기간을 정해 보고를 만든다. 이미 있으면 그 보고를 돌려준다. */
  async create(auth: AuthContext, dto: CreateWorkReportDto) {
    if (!isYmd(dto.date)) throw new BadRequestException('날짜 형식이 올바르지 않습니다.');
    const start = periodStartOf(dto.period, dto.date);
    const existing = await this.prisma.workReport.findUnique({
      where: { authorId_period_periodStart: { authorId: auth.userId, period: dto.period, periodStart: dateOf(start) } },
    });
    if (existing && !existing.deletedAt) return { id: existing.id, created: false };

    const prev = dto.copyPrevious === false ? null : await this.previousReport(auth.userId, dto.period, start);
    const id = await this.prisma.$transaction(async (tx) => {
      // 지웠던 같은 기간 보고는 완전히 정리하고 새로 만든다 (기간당 하나)
      if (existing) await tx.workReport.delete({ where: { id: existing.id } });
      const r = await tx.workReport.create({
        data: {
          organizationId: auth.organizationId,
          authorId: auth.userId,
          period: dto.period,
          periodStart: dateOf(start),
          items: prev
            ? {
                create: prev.items.map((i, n) => ({
                  position: n,
                  title: i.title,
                  body: '',
                  metricName: i.metricName,
                  unit: i.unit,
                  prevValue: i.value,
                  direction: i.direction,
                })),
              }
            : undefined,
        },
      });
      return r.id;
    });
    await this.audit.forUser(auth, 'work_report.created', { entityType: 'work_report', entityId: id, metadata: { period: dto.period, periodStart: start } });
    return { id, created: true };
  }

  private previousReport(authorId: string, period: WorkReportPeriod, start: string) {
    return this.prisma.workReport.findFirst({
      where: { authorId, period, periodStart: dateOf(previousPeriodStart(period, start)), deletedAt: null },
      include: { items: { orderBy: { position: 'asc' } } },
    });
  }

  async get(auth: AuthContext, id: string) {
    const { report, mine } = await this.findViewable(auth, id);
    const start = ymdOf(report.periodStart);
    const [author, items, comments, files, prev] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: report.authorId }, select: USER_SELECT }),
      this.prisma.workReportItem.findMany({ where: { reportId: id }, orderBy: { position: 'asc' } }),
      this.prisma.workReportComment.findMany({
        where: { reportId: id, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        include: { author: { select: { id: true, name: true, avatarUrl: true } } },
      }),
      this.prisma.file.findMany({
        where: { organizationId: auth.organizationId, targetType: 'WORK_REPORT', targetId: id, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.workReport.findFirst({
        where: { authorId: report.authorId, period: report.period, periodStart: dateOf(previousPeriodStart(report.period, start)), deletedAt: null },
        select: { id: true, periodStart: true, status: true },
      }),
    ]);
    const prevVisible = prev && (mine || prev.status === 'SUBMITTED');
    return {
      ...this.presentBase(report),
      author,
      summary: report.summary,
      issues: report.issues,
      nextPlan: report.nextPlan,
      links: toLinks(report.links),
      items: items.map((i) => this.presentItem(i)),
      counts: this.summarize(items),
      comments: comments.map((c) => ({ ...c, canDelete: c.authorId === auth.userId })),
      attachments: files.map((f) => ({ ...presentFile(f), isImage: (f.detectedMime ?? f.mimeType).startsWith('image/') })),
      previous: prevVisible
        ? { id: prev.id, periodStart: ymdOf(prev.periodStart), periodLabel: periodLabel(report.period, ymdOf(prev.periodStart)) }
        : null,
      canEdit: mine && auth.permissions.has('workreports.write'),
      canComment: true,
    };
  }

  async update(auth: AuthContext, id: string, dto: UpdateWorkReportDto) {
    const report = await this.findOwn(auth, id);
    const start = ymdOf(report.periodStart);
    let items: Prisma.WorkReportItemCreateManyInput[] | undefined;
    if (dto.items) {
      const prev = await this.previousReport(report.authorId, report.period, start);
      const prevByTitle = new Map((prev?.items ?? []).map((i) => [normalizeTaskTitle(i.title), i]));
      items = dto.items.map((i: WorkReportItemDto, n) => {
        // 지난 값을 비워 보내면(undefined) 직전 보고의 같은 업무 값을 쓴다
        const same = prevByTitle.get(normalizeTaskTitle(i.title));
        const prevValue = i.prevValue !== undefined ? i.prevValue : same?.value ?? null;
        return {
          reportId: id,
          position: n,
          title: i.title.trim(),
          body: i.body ?? '',
          metricName: i.metricName?.trim() || null,
          unit: i.unit?.trim() || null,
          value: i.value ?? null,
          prevValue,
          changePct: i.changePct ?? null,
          direction: i.direction ?? same?.direction ?? 'HIGHER',
          links: cleanLinks(i.links),
        };
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.workReport.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
          ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
          ...(dto.issues !== undefined ? { issues: dto.issues } : {}),
          ...(dto.nextPlan !== undefined ? { nextPlan: dto.nextPlan } : {}),
          ...(dto.links !== undefined ? { links: cleanLinks(dto.links) } : {}),
        },
      });
      if (items) {
        await tx.workReportItem.deleteMany({ where: { reportId: id } });
        if (items.length) await tx.workReportItem.createMany({ data: items });
      }
    });
    return this.get(auth, id);
  }

  async submit(auth: AuthContext, id: string) {
    const report = await this.findOwn(auth, id);
    if (report.status === 'SUBMITTED') return this.get(auth, id);
    await this.prisma.workReport.update({ where: { id }, data: { status: 'SUBMITTED', submittedAt: new Date() } });
    const label = periodLabel(report.period, ymdOf(report.periodStart));
    const readers = await this.access.usersWithPermission(auth.organizationId, 'workreports.read_all');
    await this.notify.send({
      organizationId: auth.organizationId,
      userIds: readers,
      actorId: auth.userId,
      type: 'SYSTEM',
      title: `${auth.name}님이 ${report.period === 'WEEKLY' ? '주간' : '월간'} 업무 보고를 제출했습니다`,
      body: label,
      link: LINK(id),
      entityType: 'WORK_REPORT',
      entityId: id,
    });
    await this.audit.forUser(auth, 'work_report.submitted', { entityType: 'work_report', entityId: id });
    return this.get(auth, id);
  }

  /** 제출 취소 — 다시 임시저장으로 */
  async unsubmit(auth: AuthContext, id: string) {
    await this.findOwn(auth, id);
    await this.prisma.workReport.update({ where: { id }, data: { status: 'DRAFT', submittedAt: null } });
    return this.get(auth, id);
  }

  async remove(auth: AuthContext, id: string) {
    await this.findOwn(auth, id);
    await this.prisma.workReport.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.forUser(auth, 'work_report.deleted', { entityType: 'work_report', entityId: id });
    return { ok: true };
  }

  async addComment(auth: AuthContext, id: string, dto: WorkReportCommentDto) {
    const { report, mine } = await this.findViewable(auth, id);
    const body = dto.body.trim();
    if (!body) throw new BadRequestException('내용을 입력하세요.');
    const c = await this.prisma.workReportComment.create({
      data: { reportId: id, authorId: auth.userId, body },
      include: { author: { select: { id: true, name: true, avatarUrl: true } } },
    });
    // 남이 쓰면 작성자에게, 작성자가 답하면 그동안 코멘트한 사람들에게 알린다
    const recipients = mine
      ? (await this.prisma.workReportComment.findMany({ where: { reportId: id, deletedAt: null }, select: { authorId: true }, distinct: ['authorId'] })).map((x) => x.authorId)
      : [report.authorId];
    await this.notify.send({
      organizationId: auth.organizationId,
      userIds: recipients,
      actorId: auth.userId,
      type: 'COMMENT',
      title: `${auth.name}님이 업무 보고에 코멘트를 남겼습니다`,
      body: body.slice(0, 120),
      link: LINK(id),
      entityType: 'WORK_REPORT',
      entityId: id,
    });
    return { ...c, canDelete: true };
  }

  async removeComment(auth: AuthContext, id: string, commentId: string) {
    await this.findViewable(auth, id);
    const c = await this.prisma.workReportComment.findFirst({ where: { id: commentId, reportId: id, deletedAt: null } });
    if (!c) throw new NotFoundException('코멘트를 찾을 수 없습니다.');
    if (c.authorId !== auth.userId) throw new ForbiddenException('본인 코멘트만 지울 수 있습니다.');
    await this.prisma.workReportComment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
    return { ok: true };
  }
}
