import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ReviewCycle, type ReviewCycleStatus } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ymd } from '../hr/hr-common';
import {
  asSnapshot, DEFAULT_TEMPLATE, dueOrderError, enabledStages, nextStage, normalizeTemplate, ratingDistribution, ReviewRuleError, type TemplateSnapshot,
} from './review-rules';
import type {
  CalibrateDto, CreateCycleDto, GenerateParticipantsDto, RemindDto, TemplateDto, UpdateCycleDto,
} from './reviews.dto';
import { participantLink, ReviewsNotifier } from './reviews-notifier.service';
import { ReviewsOrgService } from './reviews-org.service';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const STAGE_LABEL: Record<ReviewCycleStatus, string> = {
  DRAFT: '준비 중', SELF: '자기 평가', PEER: '동료 평가', MANAGER: '매니저 평가', CALIBRATION: '보정', RELEASED: '결과 공개', CLOSED: '종료',
};

const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : s === null ? null : undefined);

function rule<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ReviewRuleError) throw new BadRequestException(e.message);
    throw e;
  }
}

/**
 * 평가 주기·양식 관리 (reviews.manage) + 보정·내보내기 (reviews.results).
 * 최종 등급·매니저 종합 등급은 reviews.results 보유자에게만 내려준다.
 */
@Injectable()
export class ReviewsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly notifier: ReviewsNotifier,
    private readonly org: ReviewsOrgService,
  ) {}

  // ───────────── 양식 ─────────────

  async listTemplates(auth: AuthContext, archived: boolean) {
    const rows = await this.prisma.reviewTemplate.findMany({
      where: { organizationId: auth.organizationId, archivedAt: archived ? { not: null } : null },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { cycles: true } } },
    });
    return rows.map(({ _count, ...t }) => ({ ...t, cycleCount: _count.cycles }));
  }

  /** 새 양식의 시작점으로 쓰는 기본 양식 */
  defaultTemplate() {
    return DEFAULT_TEMPLATE;
  }

  async getTemplate(auth: AuthContext, id: string) {
    const t = await this.prisma.reviewTemplate.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!t) throw new NotFoundException('양식을 찾을 수 없습니다.');
    return t;
  }

  async createTemplate(auth: AuthContext, dto: TemplateDto) {
    const snap = rule(() => normalizeTemplate(dto));
    const t = await this.prisma.reviewTemplate.create({
      data: {
        organizationId: auth.organizationId, name: snap.name, description: dto.description?.trim() || null,
        ratingLabels: snap.ratingLabels, sections: snap.sections as unknown as Prisma.InputJsonValue, createdById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'review.template.created', { entityType: 'review_template', entityId: t.id, metadata: { name: t.name } });
    return t;
  }

  async updateTemplate(auth: AuthContext, id: string, dto: TemplateDto) {
    await this.getTemplate(auth, id);
    const snap = rule(() => normalizeTemplate(dto));
    const t = await this.prisma.reviewTemplate.update({
      where: { id },
      data: { name: snap.name, description: dto.description?.trim() || null, ratingLabels: snap.ratingLabels, sections: snap.sections as unknown as Prisma.InputJsonValue },
    });
    await this.audit.forUser(auth, 'review.template.updated', { entityType: 'review_template', entityId: id, metadata: { name: t.name } });
    return t;
  }

  async archiveTemplate(auth: AuthContext, id: string, archived: boolean) {
    await this.getTemplate(auth, id);
    const t = await this.prisma.reviewTemplate.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await this.audit.forUser(auth, archived ? 'review.template.archived' : 'review.template.restored', { entityType: 'review_template', entityId: id, metadata: { name: t.name } });
    return t;
  }

  private async snapshotOf(auth: AuthContext, templateId: string | null | undefined): Promise<{ templateId: string | null; snapshot: TemplateSnapshot }> {
    if (!templateId) return { templateId: null, snapshot: DEFAULT_TEMPLATE };
    const t = await this.prisma.reviewTemplate.findFirst({ where: { id: templateId, organizationId: auth.organizationId, archivedAt: null } });
    if (!t) throw new BadRequestException('사용할 수 없는 양식입니다.');
    return { templateId: t.id, snapshot: { name: t.name, ratingLabels: t.ratingLabels as string[], sections: asSnapshot({ ratingLabels: t.ratingLabels, sections: t.sections }).sections } };
  }

  // ───────────── 주기 ─────────────

  async cycleOrThrow(auth: AuthContext, id: string): Promise<ReviewCycle> {
    const c = await this.prisma.reviewCycle.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!c) throw new NotFoundException('평가 주기를 찾을 수 없습니다.');
    return c;
  }

  async listCycles(auth: AuthContext) {
    const rows = await this.prisma.reviewCycle.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: [{ createdAt: 'desc' }],
      include: { _count: { select: { participants: true } } },
    });
    return rows.map(({ _count, templateSnapshot, participantFilter: _f, ...c }) => ({
      ...this.cycleView(c as ReviewCycle), templateName: asSnapshot(templateSnapshot).name, participantCount: _count.participants,
    }));
  }

  cycleView(c: ReviewCycle) {
    return {
      id: c.id, name: c.name, type: c.type, status: c.status,
      periodStart: ymd(c.periodStart), periodEnd: ymd(c.periodEnd),
      peerEnabled: c.peerEnabled, calibrationEnabled: c.calibrationEnabled, showPeerTextWhenFew: c.showPeerTextWhenFew,
      templateId: c.templateId,
      selfDueDate: ymd(c.selfDueDate), peerDueDate: ymd(c.peerDueDate), managerDueDate: ymd(c.managerDueDate), calibrationDueDate: ymd(c.calibrationDueDate),
      stageStartedAt: c.stageStartedAt, releasedAt: c.releasedAt, closedAt: c.closedAt, createdAt: c.createdAt,
    };
  }

  private checkDates(d: { periodStart: string; periodEnd: string; selfDueDate?: string | null; peerDueDate?: string | null; managerDueDate?: string | null; calibrationDueDate?: string | null }) {
    if (d.periodStart > d.periodEnd) throw new BadRequestException('평가 기간 시작일이 종료일보다 늦습니다.');
    const err = dueOrderError(d);
    if (err) throw new BadRequestException(err);
  }

  async createCycle(auth: AuthContext, dto: CreateCycleDto) {
    this.checkDates(dto);
    const { templateId, snapshot } = await this.snapshotOf(auth, dto.templateId);
    const c = await this.prisma.reviewCycle.create({
      data: {
        organizationId: auth.organizationId, name: dto.name.trim(), type: dto.type ?? 'QUARTERLY',
        periodStart: toDate(dto.periodStart)!, periodEnd: toDate(dto.periodEnd)!,
        peerEnabled: dto.peerEnabled ?? true, calibrationEnabled: dto.calibrationEnabled ?? true, showPeerTextWhenFew: dto.showPeerTextWhenFew ?? false,
        templateId, templateSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        selfDueDate: toDate(dto.selfDueDate), peerDueDate: toDate(dto.peerDueDate), managerDueDate: toDate(dto.managerDueDate), calibrationDueDate: toDate(dto.calibrationDueDate),
        createdById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'review.cycle.created', { entityType: 'review_cycle', entityId: c.id, metadata: { name: c.name } });
    return this.cycleView(c);
  }

  async updateCycle(auth: AuthContext, id: string, dto: UpdateCycleDto) {
    const c = await this.cycleOrThrow(auth, id);
    if (c.status === 'CLOSED') throw new ConflictException('종료된 주기는 수정할 수 없습니다.');
    const draftOnly = ['type', 'periodStart', 'periodEnd', 'templateId', 'peerEnabled', 'calibrationEnabled'] as const;
    if (c.status !== 'DRAFT' && draftOnly.some((k) => dto[k] !== undefined)) {
      throw new ConflictException('시작된 주기는 이름·마감일·동료 의견 공개 설정만 바꿀 수 있습니다.');
    }
    const merged = {
      periodStart: dto.periodStart ?? ymd(c.periodStart)!, periodEnd: dto.periodEnd ?? ymd(c.periodEnd)!,
      selfDueDate: dto.selfDueDate !== undefined ? dto.selfDueDate : ymd(c.selfDueDate),
      peerDueDate: dto.peerDueDate !== undefined ? dto.peerDueDate : ymd(c.peerDueDate),
      managerDueDate: dto.managerDueDate !== undefined ? dto.managerDueDate : ymd(c.managerDueDate),
      calibrationDueDate: dto.calibrationDueDate !== undefined ? dto.calibrationDueDate : ymd(c.calibrationDueDate),
    };
    this.checkDates(merged);
    const data: Prisma.ReviewCycleUpdateInput = {
      name: dto.name?.trim(), type: dto.type, periodStart: toDate(dto.periodStart) ?? undefined, periodEnd: toDate(dto.periodEnd) ?? undefined,
      peerEnabled: dto.peerEnabled, calibrationEnabled: dto.calibrationEnabled, showPeerTextWhenFew: dto.showPeerTextWhenFew,
      selfDueDate: toDate(dto.selfDueDate), peerDueDate: toDate(dto.peerDueDate), managerDueDate: toDate(dto.managerDueDate), calibrationDueDate: toDate(dto.calibrationDueDate),
    };
    if (dto.templateId !== undefined) {
      const { templateId, snapshot } = await this.snapshotOf(auth, dto.templateId);
      data.template = templateId ? { connect: { id: templateId } } : { disconnect: true };
      data.templateSnapshot = snapshot as unknown as Prisma.InputJsonValue;
    }
    // 마감일을 바꾸면 그 단계의 마감 임박 알림을 다시 보낼 수 있게 기록 삭제
    const dueChanged = (['selfDueDate', 'peerDueDate', 'managerDueDate'] as const).some((k) => dto[k] !== undefined);
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.reviewCycle.update({ where: { id }, data });
      if (dueChanged) await tx.reviewReminder.deleteMany({ where: { cycleId: id, stage: c.status, kind: 'DUE' } });
      return u;
    });
    await this.audit.forUser(auth, 'review.cycle.updated', { entityType: 'review_cycle', entityId: id, metadata: { fields: Object.keys(dto) } });
    return this.cycleView(updated);
  }

  async deleteCycle(auth: AuthContext, id: string) {
    const c = await this.cycleOrThrow(auth, id);
    if (c.status !== 'DRAFT') throw new ConflictException('시작 전(준비 중) 주기만 삭제할 수 있습니다.');
    await this.prisma.reviewCycle.delete({ where: { id } });
    await this.audit.forUser(auth, 'review.cycle.deleted', { entityType: 'review_cycle', entityId: id, metadata: { name: c.name } });
    return { ok: true };
  }

  /** 주기 상세 + 대상자별 진행 현황 */
  async getCycle(auth: AuthContext, id: string) {
    const c = await this.cycleOrThrow(auth, id);
    const results = auth.permissions.has('reviews.results');
    const ps = await this.prisma.reviewParticipant.findMany({
      where: { cycleId: id },
      include: {
        reviews: { select: { kind: true, authorId: true, status: true, overallRating: true } },
        nominations: { select: { status: true, peerId: true } },
      },
    });
    const people = await this.org.people(auth.organizationId, ps.flatMap((p) => [p.revieweeId, p.reviewerId]));
    const rows = ps.map((p) => {
      const self = p.reviews.find((r) => r.kind === 'SELF' && r.authorId === p.revieweeId);
      const mgr = p.reviewerId ? p.reviews.find((r) => r.kind === 'MANAGER' && r.authorId === p.reviewerId) : undefined;
      const approved = p.nominations.filter((n) => n.status === 'APPROVED');
      const peerSubmitted = approved.filter((n) => p.reviews.some((r) => r.kind === 'PEER' && r.authorId === n.peerId && r.status === 'SUBMITTED')).length;
      const reviewee = people.get(p.revieweeId);
      return {
        id: p.id,
        reviewee: { id: p.revieweeId, name: reviewee?.name ?? '(알 수 없음)', title: reviewee?.title ?? null },
        department: p.departmentName,
        reviewer: p.reviewerId ? { id: p.reviewerId, name: people.get(p.reviewerId)?.name ?? '(알 수 없음)' } : null,
        self: self?.status ?? null,
        peers: { approved: approved.length, proposed: p.nominations.filter((n) => n.status === 'PROPOSED').length, submitted: peerSubmitted },
        manager: mgr?.status ?? null,
        managerRating: results && mgr?.status === 'SUBMITTED' ? mgr.overallRating : undefined,
        finalRating: results ? p.finalRating : undefined,
        acknowledgedAt: p.acknowledgedAt,
      };
    }).sort((a, b) => (a.department ?? '').localeCompare(b.department ?? '', 'ko') || a.reviewee.name.localeCompare(b.reviewee.name, 'ko'));
    const total = rows.length;
    const stats = {
      total,
      selfSubmitted: rows.filter((r) => r.self === 'SUBMITTED').length,
      peerSubmitted: rows.reduce((a, r) => a + r.peers.submitted, 0),
      peerApproved: rows.reduce((a, r) => a + r.peers.approved, 0),
      peerProposed: rows.reduce((a, r) => a + r.peers.proposed, 0),
      managerSubmitted: rows.filter((r) => r.manager === 'SUBMITTED').length,
      noReviewer: rows.filter((r) => !r.reviewer).length,
      acknowledged: rows.filter((r) => r.acknowledgedAt).length,
    };
    return {
      ...this.cycleView(c),
      template: asSnapshot(c.templateSnapshot),
      participantFilter: c.participantFilter,
      stages: enabledStages(c),
      nextStage: nextStage(c),
      canSeeRatings: results,
      participants: rows,
      stats,
    };
  }

  // ───────────── 대상자 ─────────────

  async generateParticipants(auth: AuthContext, id: string, dto: GenerateParticipantsDto) {
    const c = await this.cycleOrThrow(auth, id);
    if (c.status !== 'DRAFT') throw new ConflictException('대상자 자동 생성은 주기 시작 전에만 할 수 있습니다.');
    const statuses = dto.employmentStatuses?.length ? dto.employmentStatuses.filter((s) => s !== 'RESIGNED') : (['ACTIVE', 'ON_LEAVE'] as const);
    const members = await this.prisma.membership.findMany({
      where: {
        organizationId: auth.organizationId,
        employmentStatus: { in: [...statuses] },
        user: { status: 'ACTIVE', deletedAt: null },
        role: { key: { not: 'GUEST' } },
        ...(dto.departmentIds?.length ? { departmentId: { in: dto.departmentIds } } : {}),
      },
      select: { userId: true, departmentId: true, department: { select: { name: true } } },
    });
    const existing = new Set((await this.prisma.reviewParticipant.findMany({ where: { cycleId: id }, select: { revieweeId: true } })).map((p) => p.revieweeId));
    const fresh = members.filter((m) => !existing.has(m.userId));
    const managers = await this.org.managersOf(auth.organizationId, fresh.map((m) => m.userId));
    const r = await this.prisma.reviewParticipant.createMany({
      data: fresh.map((m) => ({
        organizationId: auth.organizationId, cycleId: id, revieweeId: m.userId, reviewerId: managers.get(m.userId) ?? null,
        departmentId: m.departmentId, departmentName: m.department?.name ?? null,
      })),
      skipDuplicates: true,
    });
    await this.prisma.reviewCycle.update({ where: { id }, data: { participantFilter: { departmentIds: dto.departmentIds ?? [], employmentStatuses: [...statuses] } } });
    await this.audit.forUser(auth, 'review.participants.generated', { entityType: 'review_cycle', entityId: id, metadata: { added: r.count } });
    return { added: r.count, total: existing.size + r.count };
  }

  async addParticipant(auth: AuthContext, id: string, userId: string) {
    const c = await this.cycleOrThrow(auth, id);
    if (!['DRAFT', 'SELF', 'PEER'].includes(c.status)) throw new ConflictException('매니저 평가 단계부터는 대상자를 추가할 수 없습니다.');
    if (!(await this.org.isActiveMember(auth.organizationId, userId))) throw new BadRequestException('재직 중인 구성원이 아닙니다.');
    const m = await this.prisma.membership.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: auth.organizationId, userId } },
      select: { departmentId: true, department: { select: { name: true } } },
    });
    const exists = await this.prisma.reviewParticipant.findUnique({ where: { cycleId_revieweeId: { cycleId: id, revieweeId: userId } } });
    if (exists) throw new ConflictException('이미 대상자입니다.');
    const p = await this.prisma.reviewParticipant.create({
      data: {
        organizationId: auth.organizationId, cycleId: id, revieweeId: userId, reviewerId: await this.org.managerOf(auth.organizationId, userId),
        departmentId: m.departmentId, departmentName: m.department?.name ?? null,
      },
    });
    await this.audit.forUser(auth, 'review.participant.added', { entityType: 'review_cycle', entityId: id, metadata: { participantId: p.id, revieweeId: userId } });
    // 자기 평가 단계에 늦게 추가된 대상자에게도 시작 알림
    if (c.status === 'SELF') {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [userId], actorId: auth.userId, type: 'SYSTEM',
        title: `[인사평가] ${c.name} — 자기 평가가 시작되었습니다`, body: '자기 평가를 작성해 주세요.', link: participantLink(p.id), entityId: c.id,
      });
    }
    return p;
  }

  private async participantOrThrow(auth: AuthContext, pid: string) {
    const p = await this.prisma.reviewParticipant.findFirst({ where: { id: pid, organizationId: auth.organizationId }, include: { cycle: true } });
    if (!p) throw new NotFoundException('평가 대상자를 찾을 수 없습니다.');
    return p;
  }

  async removeParticipant(auth: AuthContext, pid: string) {
    const p = await this.participantOrThrow(auth, pid);
    if (!['DRAFT', 'SELF'].includes(p.cycle.status)) throw new ConflictException('자기 평가 단계까지만 대상자를 뺄 수 있습니다.');
    await this.prisma.reviewParticipant.delete({ where: { id: pid } });
    await this.audit.forUser(auth, 'review.participant.removed', { entityType: 'review_cycle', entityId: p.cycleId, metadata: { participantId: pid, revieweeId: p.revieweeId } });
    return { ok: true };
  }

  async setReviewer(auth: AuthContext, pid: string, reviewerId: string | null) {
    const p = await this.participantOrThrow(auth, pid);
    if (['CALIBRATION', 'RELEASED', 'CLOSED'].includes(p.cycle.status)) throw new ConflictException('매니저 평가가 끝난 주기는 평가자를 바꿀 수 없습니다.');
    if (reviewerId === p.revieweeId) throw new BadRequestException('본인을 평가자로 지정할 수 없습니다.');
    if (reviewerId && !(await this.org.isActiveMember(auth.organizationId, reviewerId))) throw new BadRequestException('재직 중인 구성원이 아닙니다.');
    if (reviewerId && (await this.prisma.reviewPeerNomination.count({ where: { participantId: pid, peerId: reviewerId, status: { not: 'REJECTED' } } }))) {
      throw new ConflictException('동료 평가자로 지명된 사람은 매니저 평가자로 지정할 수 없습니다. 먼저 지명을 취소하세요.');
    }
    if (p.reviewerId && p.reviewerId !== reviewerId) {
      const submitted = await this.prisma.review.count({ where: { participantId: pid, kind: 'MANAGER', authorId: p.reviewerId, status: 'SUBMITTED' } });
      if (submitted) throw new ConflictException('기존 평가자가 이미 매니저 평가를 제출했습니다.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      // 기존 평가자의 임시 저장본은 정리
      if (p.reviewerId && p.reviewerId !== reviewerId) await tx.review.deleteMany({ where: { participantId: pid, kind: 'MANAGER', authorId: p.reviewerId } });
      return tx.reviewParticipant.update({ where: { id: pid }, data: { reviewerId } });
    });
    await this.audit.forUser(auth, 'review.participant.reviewer_changed', { entityType: 'review_cycle', entityId: p.cycleId, metadata: { participantId: pid, from: p.reviewerId, to: reviewerId } });
    if (reviewerId && p.cycle.status === 'MANAGER') {
      const who = (await this.org.people(auth.organizationId, [p.revieweeId])).get(p.revieweeId);
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [reviewerId], actorId: auth.userId, type: 'SYSTEM',
        title: `[인사평가] ${who?.name ?? ''}님의 매니저 평가자로 지정되었습니다`, link: participantLink(pid), entityId: p.cycleId,
      });
    }
    return { id: updated.id, reviewerId: updated.reviewerId };
  }

  // ───────────── 단계 진행 ─────────────

  async advance(auth: AuthContext, id: string) {
    const c = await this.cycleOrThrow(auth, id);
    const to = nextStage(c);
    if (!to) throw new ConflictException('이미 마지막 단계입니다.');
    if (c.status === 'DRAFT') {
      const n = await this.prisma.reviewParticipant.count({ where: { cycleId: id } });
      if (!n) throw new BadRequestException('대상자가 없습니다. 먼저 대상자를 추가하세요.');
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      // 동시 진행 방지: 상태가 그대로일 때만
      const r = await tx.reviewCycle.updateMany({
        where: { id, status: c.status },
        data: { status: to, stageStartedAt: now, ...(to === 'RELEASED' ? { releasedAt: now } : {}), ...(to === 'CLOSED' ? { closedAt: now } : {}) },
      });
      if (!r.count) throw new ConflictException('다른 사용자가 이미 단계를 바꿨습니다. 새로고침하세요.');
      if (to === 'RELEASED') {
        // 보정하지 않은 대상자는 매니저 종합 등급을 최종 등급으로
        await tx.$executeRaw`
          UPDATE "review_participants" p SET "finalRating" = r."overallRating", "updatedAt" = now()
          FROM "reviews" r
          WHERE p."cycleId" = ${id}::uuid AND p."finalRating" IS NULL
            AND r."participantId" = p."id" AND r."kind" = 'MANAGER' AND r."authorId" = p."reviewerId" AND r."status" = 'SUBMITTED'`;
      }
      return tx.reviewCycle.findUniqueOrThrow({ where: { id } });
    });
    await this.audit.forUser(auth, 'review.cycle.advanced', { entityType: 'review_cycle', entityId: id, metadata: { from: c.status, to } });
    const notified = await this.notifier.stageStarted(updated, auth.userId);
    return { ...this.cycleView(updated), notified: notified ?? 0, stageLabel: STAGE_LABEL[to] };
  }

  async remind(auth: AuthContext, id: string, dto: RemindDto) {
    const c = await this.cycleOrThrow(auth, id);
    if (!['SELF', 'PEER', 'MANAGER'].includes(c.status)) throw new ConflictException('작성 단계(자기·동료·매니저 평가)에서만 독촉할 수 있습니다.');
    const recipients = await this.notifier.nudge(c, auth.userId, dto.participantIds);
    await this.audit.forUser(auth, 'review.cycle.reminded', { entityType: 'review_cycle', entityId: id, metadata: { stage: c.status, recipients } });
    return { recipients };
  }

  // ───────────── 보정 ─────────────

  private async ratingRows(cycleId: string) {
    return this.prisma.reviewParticipant.findMany({
      where: { cycleId },
      include: { reviews: { where: { kind: 'MANAGER', status: 'SUBMITTED' }, select: { authorId: true, overallRating: true, submittedAt: true } } },
    });
  }

  async calibration(auth: AuthContext, id: string) {
    const c = await this.cycleOrThrow(auth, id);
    if (['DRAFT', 'SELF', 'PEER'].includes(c.status)) throw new ConflictException('매니저 평가 단계부터 볼 수 있습니다.');
    const ps = await this.ratingRows(id);
    const people = await this.org.people(auth.organizationId, ps.flatMap((p) => [p.revieweeId, p.reviewerId, p.calibratedById]));
    const rows = ps.map((p) => {
      const managerRating = p.reviews.find((r) => r.authorId === p.reviewerId)?.overallRating ?? null;
      const who = people.get(p.revieweeId);
      return {
        id: p.id,
        reviewee: { id: p.revieweeId, name: who?.name ?? '(알 수 없음)', title: who?.title ?? null },
        department: p.departmentName,
        reviewer: p.reviewerId ? people.get(p.reviewerId)?.name ?? null : null,
        managerRating,
        finalRating: p.finalRating,
        effectiveRating: p.finalRating ?? managerRating,
        calibrationReason: p.calibrationReason,
        calibratedAt: p.calibratedAt,
        calibratedBy: p.calibratedById ? people.get(p.calibratedById)?.name ?? null : null,
        self: p.revieweeId === auth.userId,
      };
    }).sort((a, b) => (a.department ?? '').localeCompare(b.department ?? '', 'ko') || a.reviewee.name.localeCompare(b.reviewee.name, 'ko'));
    return {
      cycle: this.cycleView(c),
      ratingLabels: asSnapshot(c.templateSnapshot).ratingLabels,
      editable: c.status === 'CALIBRATION',
      rows,
      distribution: ratingDistribution(rows.map((r) => ({ department: r.department, rating: r.effectiveRating }))),
      managerDistribution: ratingDistribution(rows.map((r) => ({ department: r.department, rating: r.managerRating }))),
    };
  }

  async calibrate(auth: AuthContext, pid: string, dto: CalibrateDto) {
    const p = await this.participantOrThrow(auth, pid);
    if (p.cycle.status !== 'CALIBRATION') throw new ConflictException('보정 단계에서만 최종 등급을 조정할 수 있습니다.');
    if (p.revieweeId === auth.userId) throw new ForbiddenException('본인의 등급은 보정할 수 없습니다.');
    const mgr = p.reviewerId
      ? await this.prisma.review.findFirst({ where: { participantId: pid, kind: 'MANAGER', authorId: p.reviewerId, status: 'SUBMITTED' }, select: { overallRating: true } })
      : null;
    const from = p.finalRating ?? mgr?.overallRating ?? null;
    const reason = dto.reason.trim();
    const updated = await this.prisma.reviewParticipant.update({
      where: { id: pid },
      data: { finalRating: dto.finalRating, calibrationReason: reason, calibratedById: auth.userId, calibratedAt: new Date() },
    });
    await this.audit.forUser(auth, 'review.calibrated', {
      entityType: 'review_participant', entityId: pid,
      metadata: { cycleId: p.cycleId, revieweeId: p.revieweeId, from, to: dto.finalRating, reason },
    });
    return { id: updated.id, finalRating: updated.finalRating, calibrationReason: updated.calibrationReason, calibratedAt: updated.calibratedAt };
  }

  // ───────────── 내보내기 ─────────────

  async exportCycle(auth: AuthContext, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const c = await this.cycleOrThrow(auth, id);
    const ps = await this.prisma.reviewParticipant.findMany({
      where: { cycleId: id },
      include: {
        reviews: { select: { kind: true, authorId: true, status: true, overallRating: true } },
        nominations: { where: { status: 'APPROVED' }, select: { peerId: true } },
      },
    });
    const people = await this.org.people(auth.organizationId, ps.flatMap((p) => [p.revieweeId, p.reviewerId]));
    const labels = asSnapshot(c.templateSnapshot).ratingLabels;
    const label = (r: number | null | undefined) => (r ? `${r} (${labels[r - 1] ?? ''})` : '');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'OOGAM';
    const ws = wb.addWorksheet('평가 결과', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(['이름', '이메일', '부서', '직함', '평가자', '자기 평가', '동료 응답/지명', '매니저 평가', '매니저 등급', '최종 등급', '보정 사유', '결과 확인', '확인 의견']).font = { bold: true };
    const rows = ps.map((p) => {
      const who = people.get(p.revieweeId);
      const self = p.reviews.find((r) => r.kind === 'SELF' && r.authorId === p.revieweeId);
      const mgr = p.reviews.find((r) => r.kind === 'MANAGER' && r.authorId === p.reviewerId);
      const peerDone = p.nominations.filter((n) => p.reviews.some((r) => r.kind === 'PEER' && r.authorId === n.peerId && r.status === 'SUBMITTED')).length;
      return [
        who?.name ?? '', who?.email ?? '', p.departmentName ?? '', who?.title ?? '',
        p.reviewerId ? people.get(p.reviewerId)?.name ?? '' : '',
        self?.status === 'SUBMITTED' ? '제출' : self ? '작성 중' : '미작성',
        `${peerDone}/${p.nominations.length}`,
        mgr?.status === 'SUBMITTED' ? '제출' : mgr ? '작성 중' : '미작성',
        label(mgr?.status === 'SUBMITTED' ? mgr.overallRating : null),
        label(p.finalRating),
        p.calibrationReason ?? '',
        p.acknowledgedAt ? ymd(p.acknowledgedAt) ?? '' : '',
        p.acknowledgeComment ?? '',
      ];
    }).sort((a, b) => String(a[2]).localeCompare(String(b[2]), 'ko') || String(a[0]).localeCompare(String(b[0]), 'ko'));
    for (const r of rows) ws.addRow(r);
    ws.columns.forEach((col, i) => { col.width = [12, 26, 14, 12, 12, 10, 12, 10, 16, 16, 30, 12, 30][i] ?? 14; });
    await this.audit.forUser(auth, 'review.cycle.exported', { entityType: 'review_cycle', entityId: id, metadata: { name: c.name, rows: rows.length } });
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename: `review-${id.slice(0, 8)}.xlsx` };
  }
}
