import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Review, type ReviewCycle, type ReviewKind, type ReviewParticipant, type ReviewPeerNomination } from '@prisma/client';
import { keyResultProgress, weightedProgress, type GoalMetricType } from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { canViewAs } from '../goals/goals-access';
import { ymd } from '../hr/hr-common';
import {
  asSnapshot, canNominate, canWriteKind, isReleased, MAX_PEERS, peerSummary, ReviewRuleError, validateAnswers, type Answers,
} from './review-rules';
import type { NominatePeersDto, SaveReviewDto } from './reviews.dto';
import { participantLink, peerLink } from './reviews-notifier.service';
import { ReviewsOrgService } from './reviews-org.service';

type FullParticipant = ReviewParticipant & { cycle: ReviewCycle; reviews: Review[]; nominations: ReviewPeerNomination[] };

export interface Roles {
  reviewee: boolean;
  manager: boolean;
  /** reviews.manage — 단, 본인이 피평가자인 건에는 적용하지 않는다(동료 신원 보호) */
  admin: boolean;
  /** reviews.results — 마찬가지로 본인 건 제외 */
  results: boolean;
  peer: boolean;
}

const KIND_PARAM: Record<string, ReviewKind> = { self: 'SELF', peer: 'PEER', manager: 'MANAGER' };

const num = (d: Prisma.Decimal | number) => Number(d);

/**
 * 인사평가 — 직원 화면 (내 평가·작성할 평가·팀원 평가).
 * 접근은 권한이 아니라 관계로 판단한다: 피평가자 본인, 지정된 매니저(reviewerId), 승인된 동료, reviews.manage 보유자.
 * 피평가자에게는 어떤 경로로도 동료 평가자의 신원(이름·id·제출 여부)을 내려주지 않는다.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly org: ReviewsOrgService,
  ) {}

  rolesOf(auth: AuthContext, p: FullParticipant): Roles {
    const reviewee = p.revieweeId === auth.userId;
    return {
      reviewee,
      manager: !!p.reviewerId && p.reviewerId === auth.userId,
      admin: !reviewee && auth.permissions.has('reviews.manage'),
      results: !reviewee && auth.permissions.has('reviews.results'),
      peer: p.nominations.some((n) => n.peerId === auth.userId && n.status === 'APPROVED'),
    };
  }

  private async load(auth: AuthContext, id: string): Promise<{ p: FullParticipant; roles: Roles }> {
    const p = await this.prisma.reviewParticipant.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { cycle: true, reviews: true, nominations: { orderBy: { createdAt: 'asc' } } },
    });
    if (!p) throw new NotFoundException('평가를 찾을 수 없습니다.');
    const roles = this.rolesOf(auth, p);
    const related = roles.reviewee || roles.manager || roles.admin || roles.peer;
    // 준비 중 주기는 관리자만, 관계없는 사람에게는 존재 자체를 숨긴다
    if (!related || (p.cycle.status === 'DRAFT' && !roles.admin)) throw new NotFoundException('평가를 찾을 수 없습니다.');
    return { p, roles };
  }

  private reviewView(r: Review | undefined, opts: { hideRating?: boolean; author?: { id: string; name: string } } = {}) {
    if (!r) return null;
    return {
      id: r.id, kind: r.kind, status: r.status, answers: r.answers as Answers,
      overallRating: opts.hideRating ? null : r.overallRating,
      submittedAt: r.submittedAt, updatedAt: r.updatedAt,
      ...(opts.author ? { author: opts.author } : {}),
    };
  }

  // ───────────── OKR 결과 블록 ─────────────

  /** 피평가자의 평가 기간 목표·KR 진행률 (읽기 전용). full=false 면 목표 공개 범위를 따른다 */
  async okrFor(organizationId: string, revieweeId: string, cycle: ReviewCycle, viewer: { userId: string; departmentId: string | null; full: boolean }) {
    const rows = await this.prisma.objective.findMany({
      where: {
        organizationId, deletedAt: null,
        cycle: { startDate: { lte: cycle.periodEnd }, endDate: { gte: cycle.periodStart } },
        OR: [{ ownerId: revieweeId }, { keyResults: { some: { ownerId: revieweeId, deletedAt: null } } }],
      },
      include: {
        cycle: { select: { name: true } },
        keyResults: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { links: { select: { taskId: true, projectId: true } } } },
      },
      orderBy: [{ createdAt: 'asc' }],
      take: 50,
    });
    const visible = rows.filter((o) => viewer.full || canViewAs({ userId: viewer.userId, organizationId, departmentId: viewer.departmentId, admin: false }, o));
    // 연결 업무형 KR 진행률
    const linked = visible.flatMap((o) => o.keyResults).filter((k) => k.metricType === 'LINKED_TASKS');
    const taskIds = [...new Set(linked.flatMap((k) => k.links.map((l) => l.taskId).filter((x): x is string => !!x)))];
    const projectIds = [...new Set(linked.flatMap((k) => k.links.map((l) => l.projectId).filter((x): x is string => !!x)))];
    const tasks = taskIds.length || projectIds.length
      ? await this.prisma.task.findMany({
          where: { organizationId, deletedAt: null, OR: [...(taskIds.length ? [{ id: { in: taskIds } }] : []), ...(projectIds.length ? [{ projectId: { in: projectIds } }] : [])] },
          select: { id: true, status: true, projectId: true },
        })
      : [];
    return visible.map((o) => {
      const krs = o.keyResults.map((k) => {
        let linkedDone: number | undefined;
        let linkedTotal: number | undefined;
        if (k.metricType === 'LINKED_TASKS') {
          const t = new Set(k.links.map((l) => l.taskId).filter(Boolean));
          const pj = new Set(k.links.map((l) => l.projectId).filter(Boolean));
          const mine = tasks.filter((x) => t.has(x.id) || (x.projectId && pj.has(x.projectId)));
          linkedDone = mine.filter((x) => x.status === 'DONE').length;
          linkedTotal = mine.length;
        }
        const progress = keyResultProgress({
          metricType: k.metricType as GoalMetricType, startValue: num(k.startValue), targetValue: num(k.targetValue), currentValue: num(k.currentValue), linkedDone, linkedTotal,
        });
        return {
          id: k.id, title: k.title, metricType: k.metricType, unit: k.unit, weight: k.weight,
          startValue: num(k.startValue), targetValue: num(k.targetValue), currentValue: num(k.currentValue), progress, mine: k.ownerId === revieweeId,
        };
      });
      return {
        id: o.id, title: o.title, level: o.level, status: o.status, cycleName: o.cycle.name, owned: o.ownerId === revieweeId,
        progress: weightedProgress(krs.map((k) => ({ progress: k.progress, weight: k.weight }))),
        keyResults: krs,
      };
    });
  }

  // ───────────── 내 화면 ─────────────

  async me(auth: AuthContext) {
    const live = { status: { not: 'DRAFT' as const } };
    const [asReviewee, asManager, peerNoms] = await Promise.all([
      this.prisma.reviewParticipant.findMany({
        where: { organizationId: auth.organizationId, revieweeId: auth.userId, cycle: live },
        include: { cycle: true, reviews: { where: { kind: 'SELF', authorId: auth.userId }, select: { status: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.reviewParticipant.findMany({
        where: { organizationId: auth.organizationId, reviewerId: auth.userId, cycle: live },
        include: { cycle: true, reviews: { select: { kind: true, authorId: true, status: true } }, nominations: { select: { status: true, peerId: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.reviewPeerNomination.findMany({
        where: { peerId: auth.userId, status: 'APPROVED', participant: { organizationId: auth.organizationId, cycle: live } },
        include: { participant: { include: { cycle: true, reviews: { where: { kind: 'PEER', authorId: auth.userId }, select: { status: true } } } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const people = await this.org.people(auth.organizationId, [...asManager.map((p) => p.revieweeId), ...peerNoms.map((n) => n.participant.revieweeId)]);
    const cycleLite = (c: ReviewCycle) => ({
      id: c.id, name: c.name, type: c.type, status: c.status, periodStart: ymd(c.periodStart), periodEnd: ymd(c.periodEnd),
      peerEnabled: c.peerEnabled, selfDueDate: ymd(c.selfDueDate), peerDueDate: ymd(c.peerDueDate), managerDueDate: ymd(c.managerDueDate),
    });
    const person = (id: string) => {
      const x = people.get(id);
      return { id, name: x?.name ?? '(알 수 없음)', department: x?.department ?? null, title: x?.title ?? null };
    };
    const toWrite: {
      participantId: string; kind: ReviewKind; cycle: ReturnType<typeof cycleLite>; reviewee: ReturnType<typeof person> | null;
      status: 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED'; writable: boolean; dueDate: string | null;
    }[] = [];
    for (const p of asReviewee) {
      if (isReleased(p.cycle.status)) continue;
      toWrite.push({
        participantId: p.id, kind: 'SELF', cycle: cycleLite(p.cycle), reviewee: null,
        status: p.reviews[0]?.status ?? 'NOT_STARTED', writable: canWriteKind('SELF', p.cycle), dueDate: ymd(p.cycle.selfDueDate),
      });
    }
    for (const n of peerNoms) {
      const p = n.participant;
      if (isReleased(p.cycle.status) || !p.cycle.peerEnabled) continue;
      toWrite.push({
        participantId: p.id, kind: 'PEER', cycle: cycleLite(p.cycle), reviewee: person(p.revieweeId),
        status: p.reviews[0]?.status ?? 'NOT_STARTED', writable: canWriteKind('PEER', p.cycle), dueDate: ymd(p.cycle.peerDueDate),
      });
    }
    for (const p of asManager) {
      if (isReleased(p.cycle.status)) continue;
      const r = p.reviews.find((x) => x.kind === 'MANAGER' && x.authorId === auth.userId);
      toWrite.push({
        participantId: p.id, kind: 'MANAGER', cycle: cycleLite(p.cycle), reviewee: person(p.revieweeId),
        status: r?.status ?? 'NOT_STARTED', writable: canWriteKind('MANAGER', p.cycle), dueDate: ymd(p.cycle.managerDueDate),
      });
    }
    return {
      mine: asReviewee.map((p) => ({
        participantId: p.id, cycle: cycleLite(p.cycle), selfStatus: p.reviews[0]?.status ?? 'NOT_STARTED',
        released: isReleased(p.cycle.status), acknowledgedAt: p.acknowledgedAt,
      })),
      toWrite,
      team: asManager.map((p) => {
        const approved = p.nominations.filter((n) => n.status === 'APPROVED');
        return {
          participantId: p.id, cycle: cycleLite(p.cycle), reviewee: person(p.revieweeId),
          selfStatus: p.reviews.find((r) => r.kind === 'SELF' && r.authorId === p.revieweeId)?.status ?? 'NOT_STARTED',
          managerStatus: p.reviews.find((r) => r.kind === 'MANAGER' && r.authorId === auth.userId)?.status ?? 'NOT_STARTED',
          peers: {
            approved: approved.length,
            proposed: p.nominations.filter((n) => n.status === 'PROPOSED').length,
            submitted: approved.filter((n) => p.reviews.some((r) => r.kind === 'PEER' && r.authorId === n.peerId && r.status === 'SUBMITTED')).length,
          },
          acknowledgedAt: p.acknowledgedAt,
        };
      }),
      pendingApprovals: asManager.reduce((a, p) => a + p.nominations.filter((n) => n.status === 'PROPOSED').length, 0),
    };
  }

  // ───────────── 평가 상세 (역할별) ─────────────

  async participant(auth: AuthContext, id: string) {
    const { p, roles } = await this.load(auth, id);
    if (!roles.reviewee && !roles.manager && !roles.admin) {
      // 동료는 동료 평가 화면만
      throw new ForbiddenException({ message: '동료 평가 화면에서 작성하세요.', code: 'PEER_VIEW', peerPath: peerLink(id) });
    }
    const c = p.cycle;
    const released = isReleased(c.status);
    const snap = asSnapshot(c.templateSnapshot);
    const staff = roles.manager || roles.admin;
    // 본인에게는 본인이 지명한 사람의 이름만 조회한다
    const visibleNoms = staff ? p.nominations : p.nominations.filter((n) => n.nominatedById === auth.userId);
    const people = await this.org.people(auth.organizationId, [p.revieweeId, p.reviewerId, ...visibleNoms.flatMap((n) => [n.peerId, n.nominatedById])]);
    const name = (uid: string | null) => (uid ? people.get(uid)?.name ?? '(알 수 없음)' : null);
    const selfR = p.reviews.find((r) => r.kind === 'SELF' && r.authorId === p.revieweeId);
    const mgrR = p.reviewerId ? p.reviews.find((r) => r.kind === 'MANAGER' && r.authorId === p.reviewerId) : undefined;
    const submittedPeers = p.reviews.filter((r) => r.kind === 'PEER' && r.status === 'SUBMITTED' && p.nominations.some((n) => n.peerId === r.authorId && n.status === 'APPROVED'));

    // 자기 평가: 본인은 항상, 매니저·관리자는 제출된 것만
    const self = roles.reviewee ? this.reviewView(selfR) : selfR?.status === 'SUBMITTED' ? this.reviewView(selfR) : null;
    // 매니저 평가: 작성자·관리자는 항상(등급은 results 또는 작성자), 본인은 공개 후 제출된 것만
    let manager = null;
    if (roles.manager) manager = this.reviewView(mgrR);
    else if (roles.admin) manager = this.reviewView(mgrR, { hideRating: !roles.results });
    else if (roles.reviewee && released && mgrR?.status === 'SUBMITTED') manager = this.reviewView(mgrR);

    const reviewee = people.get(p.revieweeId);
    const okr = await this.okrFor(auth.organizationId, p.revieweeId, c, { userId: auth.userId, departmentId: auth.departmentId, full: true });

    const base = {
      id: p.id,
      cycle: {
        id: c.id, name: c.name, type: c.type, status: c.status, periodStart: ymd(c.periodStart), periodEnd: ymd(c.periodEnd),
        peerEnabled: c.peerEnabled, calibrationEnabled: c.calibrationEnabled,
        selfDueDate: ymd(c.selfDueDate), peerDueDate: ymd(c.peerDueDate), managerDueDate: ymd(c.managerDueDate),
      },
      reviewee: { id: p.revieweeId, name: reviewee?.name ?? '(알 수 없음)', department: p.departmentName ?? reviewee?.department ?? null, title: reviewee?.title ?? null },
      reviewer: p.reviewerId ? { id: p.reviewerId, name: name(p.reviewerId)! } : null,
      viewer: { reviewee: roles.reviewee, manager: roles.manager, admin: roles.admin },
      template: snap,
      okr,
      self,
      manager,
      acknowledgedAt: p.acknowledgedAt,
      acknowledgeComment: roles.reviewee || staff ? p.acknowledgeComment : null,
      can: {
        writeSelf: roles.reviewee && canWriteKind('SELF', c) && selfR?.status !== 'SUBMITTED',
        writeManager: roles.manager && canWriteKind('MANAGER', c) && mgrR?.status !== 'SUBMITTED',
        nominate: (roles.reviewee || roles.manager || roles.admin) && canNominate(c),
        approve: (roles.manager || roles.admin) && canNominate(c),
        acknowledge: roles.reviewee && released && !p.acknowledgedAt,
      },
      maxPeers: MAX_PEERS,
    };

    if (roles.reviewee) {
      // 본인: 동료 신원은 절대 내려주지 않는다 — 본인이 직접 지명한 사람만(제출 여부 없이)
      return {
        ...base,
        finalRating: released ? p.finalRating : null,
        myNominations: visibleNoms.map((n) => ({ id: n.id, peer: { id: n.peerId, name: name(n.peerId)! }, status: n.status })),
        peerSummary: released ? peerSummary(snap, submittedPeers.map((r) => r.answers as Answers), c.showPeerTextWhenFew) : null,
      };
    }
    return {
      ...base,
      finalRating: roles.results || (roles.manager && released) ? p.finalRating : null,
      calibrationReason: roles.results ? p.calibrationReason : null,
      nominations: p.nominations.map((n) => ({
        id: n.id, peer: { id: n.peerId, name: name(n.peerId)! }, nominatedBy: { id: n.nominatedById, name: name(n.nominatedById)! }, status: n.status,
        submitted: submittedPeers.some((r) => r.authorId === n.peerId),
      })),
      peers: submittedPeers.map((r) => this.reviewView(r, { author: { id: r.authorId, name: name(r.authorId)! } })),
    };
  }

  /** 동료 평가 화면: 피평가자 정보·양식·OKR(목표 공개 범위 적용)·내 평가서만 */
  async peerView(auth: AuthContext, id: string) {
    const { p, roles } = await this.load(auth, id);
    if (!roles.peer) throw new NotFoundException('평가를 찾을 수 없습니다.');
    const c = p.cycle;
    const mine = p.reviews.find((r) => r.kind === 'PEER' && r.authorId === auth.userId);
    const who = (await this.org.people(auth.organizationId, [p.revieweeId])).get(p.revieweeId);
    return {
      id: p.id,
      cycle: { id: c.id, name: c.name, status: c.status, periodStart: ymd(c.periodStart), periodEnd: ymd(c.periodEnd), peerDueDate: ymd(c.peerDueDate) },
      reviewee: { id: p.revieweeId, name: who?.name ?? '(알 수 없음)', department: who?.department ?? null, title: who?.title ?? null },
      template: asSnapshot(c.templateSnapshot),
      okr: await this.okrFor(auth.organizationId, p.revieweeId, c, { userId: auth.userId, departmentId: auth.departmentId, full: false }),
      review: this.reviewView(mine),
      can: { write: canWriteKind('PEER', c) && mine?.status !== 'SUBMITTED' },
    };
  }

  // ───────────── 작성·제출 ─────────────

  async saveReview(auth: AuthContext, id: string, kindParam: string, dto: SaveReviewDto) {
    const kind = KIND_PARAM[kindParam];
    if (!kind) throw new NotFoundException();
    const { p, roles } = await this.load(auth, id);
    const allowed = kind === 'SELF' ? roles.reviewee : kind === 'PEER' ? roles.peer : roles.manager;
    if (!allowed) throw new ForbiddenException('이 평가를 작성할 수 없습니다.');
    if (!canWriteKind(kind, p.cycle)) throw new ConflictException('지금은 이 평가의 작성 기간이 아닙니다.');
    const submit = dto.submit === true;
    const snap = asSnapshot(p.cycle.templateSnapshot);
    let answers: Answers;
    try {
      answers = validateAnswers(snap, kind, dto.answers, submit);
    } catch (e) {
      if (e instanceof ReviewRuleError) throw new BadRequestException(e.message);
      throw e;
    }
    const overallRating = kind === 'MANAGER' ? dto.overallRating ?? null : null;
    if (submit && kind === 'MANAGER' && !overallRating) throw new BadRequestException('종합 등급을 선택하세요.');
    const now = new Date();
    const data = { answers: answers as Prisma.InputJsonValue, overallRating, status: submit ? ('SUBMITTED' as const) : ('DRAFT' as const), submittedAt: submit ? now : null };
    const existing = p.reviews.find((r) => r.kind === kind && r.authorId === auth.userId);
    let saved: Review;
    if (existing) {
      // 제출된 평가서는 수정 불가 (동시 제출에도 DRAFT 일 때만 갱신)
      const r = await this.prisma.review.updateMany({ where: { id: existing.id, status: 'DRAFT' }, data });
      if (!r.count) throw new ConflictException('이미 제출한 평가는 수정할 수 없습니다.');
      saved = await this.prisma.review.findUniqueOrThrow({ where: { id: existing.id } });
    } else {
      try {
        saved = await this.prisma.review.create({ data: { organizationId: auth.organizationId, participantId: p.id, kind, authorId: auth.userId, ...data } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('다른 창에서 이미 저장했습니다. 새로고침하세요.');
        throw e;
      }
    }
    if (submit) {
      await this.audit.forUser(auth, 'review.submitted', { entityType: 'review', entityId: saved.id, metadata: { cycleId: p.cycleId, participantId: p.id, kind } });
      if (kind === 'SELF' && p.reviewerId) {
        const who = (await this.org.people(auth.organizationId, [p.revieweeId])).get(p.revieweeId);
        await this.notify.send({
          organizationId: auth.organizationId, userIds: [p.reviewerId], actorId: auth.userId, type: 'SYSTEM',
          title: `[인사평가] ${who?.name ?? ''}님이 자기 평가를 제출했습니다`, link: participantLink(p.id), entityId: p.cycleId,
        });
      }
    }
    return this.reviewView(saved);
  }

  // ───────────── 동료 지명 ─────────────

  async nominate(auth: AuthContext, id: string, dto: NominatePeersDto) {
    const { p, roles } = await this.load(auth, id);
    if (!roles.reviewee && !roles.manager && !roles.admin) throw new ForbiddenException('동료 평가자를 지명할 수 없습니다.');
    if (!canNominate(p.cycle)) throw new ConflictException('지금은 동료 평가자를 지명할 수 없습니다.');
    const ids = [...new Set(dto.peerIds)];
    if (ids.includes(p.revieweeId)) throw new BadRequestException('본인은 동료 평가자로 지정할 수 없습니다.');
    if (p.reviewerId && ids.includes(p.reviewerId)) throw new BadRequestException('매니저 평가자는 동료 평가자로 지정할 수 없습니다.');
    const active = await this.org.activeMemberIds(auth.organizationId, ids);
    if (ids.some((x) => !active.has(x))) throw new BadRequestException('재직 중인 구성원만 지명할 수 있습니다.');
    const current = new Map(p.nominations.map((n) => [n.peerId, n]));
    const fresh = ids.filter((x) => !current.has(x) || current.get(x)!.status === 'REJECTED');
    const kept = p.nominations.filter((n) => n.status !== 'REJECTED').length;
    if (kept + fresh.length > MAX_PEERS) throw new BadRequestException(`동료 평가자는 ${MAX_PEERS}명까지 지명할 수 있습니다.`);
    if (!fresh.length) return { added: 0 };
    const autoApprove = roles.manager || roles.admin;
    const now = new Date();
    const status = autoApprove ? ('APPROVED' as const) : ('PROPOSED' as const);
    await this.prisma.$transaction(async (tx) => {
      for (const peerId of fresh) {
        await tx.reviewPeerNomination.upsert({
          where: { participantId_peerId: { participantId: p.id, peerId } },
          create: { participantId: p.id, peerId, nominatedById: auth.userId, status, decidedById: autoApprove ? auth.userId : null, decidedAt: autoApprove ? now : null },
          update: { nominatedById: auth.userId, status, decidedById: autoApprove ? auth.userId : null, decidedAt: autoApprove ? now : null },
        });
      }
    });
    await this.audit.forUser(auth, 'review.peer.nominated', { entityType: 'review_participant', entityId: p.id, metadata: { cycleId: p.cycleId, count: fresh.length, approved: autoApprove } });
    const who = (await this.org.people(auth.organizationId, [p.revieweeId])).get(p.revieweeId);
    if (autoApprove) await this.notifyPeers(auth, p, fresh, who?.name ?? '');
    else if (p.reviewerId) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [p.reviewerId], actorId: auth.userId, type: 'SYSTEM',
        title: `[인사평가] ${who?.name ?? ''}님이 동료 평가자 승인을 요청했습니다`, body: `${fresh.length}명`, link: participantLink(p.id), entityId: p.cycleId,
      });
    }
    return { added: fresh.length };
  }

  private async notifyPeers(auth: AuthContext, p: FullParticipant, peerIds: string[], revieweeName: string) {
    const when = p.cycle.status === 'PEER' ? '지금 작성할 수 있습니다.' : '동료 평가 단계가 시작되면 작성할 수 있습니다.';
    await this.notify.send({
      organizationId: auth.organizationId, userIds: peerIds, actorId: auth.userId, type: 'SYSTEM',
      title: `[인사평가] ${revieweeName}님의 동료 평가자로 지정되었습니다`, body: `${p.cycle.name} — ${when}`, link: peerLink(p.id), entityId: p.cycleId,
    });
  }

  private async nominationOrThrow(auth: AuthContext, nid: string) {
    const n = await this.prisma.reviewPeerNomination.findFirst({ where: { id: nid, participant: { organizationId: auth.organizationId } } });
    if (!n) throw new NotFoundException('지명을 찾을 수 없습니다.');
    const { p, roles } = await this.load(auth, n.participantId);
    return { n, p, roles };
  }

  async decide(auth: AuthContext, nid: string, approve: boolean) {
    const { n, p, roles } = await this.nominationOrThrow(auth, nid);
    if (!roles.manager && !roles.admin) throw new ForbiddenException('매니저만 승인할 수 있습니다.');
    if (!canNominate(p.cycle)) throw new ConflictException('지금은 동료 지명을 승인할 수 없습니다.');
    if (n.status !== 'PROPOSED') throw new ConflictException('이미 처리된 지명입니다.');
    const r = await this.prisma.reviewPeerNomination.updateMany({
      where: { id: nid, status: 'PROPOSED' },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: auth.userId, decidedAt: new Date() },
    });
    if (!r.count) throw new ConflictException('이미 처리된 지명입니다.');
    await this.audit.forUser(auth, approve ? 'review.peer.approved' : 'review.peer.rejected', { entityType: 'review_participant', entityId: p.id, metadata: { cycleId: p.cycleId, nominationId: nid } });
    if (approve) {
      const who = (await this.org.people(auth.organizationId, [p.revieweeId])).get(p.revieweeId);
      await this.notifyPeers(auth, p, [n.peerId], who?.name ?? '');
    }
    return { id: nid, status: approve ? 'APPROVED' : 'REJECTED' };
  }

  async removeNomination(auth: AuthContext, nid: string) {
    const { n, p, roles } = await this.nominationOrThrow(auth, nid);
    const own = roles.reviewee && n.nominatedById === auth.userId && n.status === 'PROPOSED';
    if (!own && !roles.manager && !roles.admin) throw new ForbiddenException('이 지명을 취소할 수 없습니다.');
    if (isReleased(p.cycle.status)) throw new ConflictException('결과가 공개된 주기입니다.');
    if (p.reviews.some((r) => r.kind === 'PEER' && r.authorId === n.peerId && r.status === 'SUBMITTED')) throw new ConflictException('이미 동료 평가를 제출한 사람은 취소할 수 없습니다.');
    await this.prisma.$transaction([
      this.prisma.review.deleteMany({ where: { participantId: p.id, kind: 'PEER', authorId: n.peerId } }),
      this.prisma.reviewPeerNomination.delete({ where: { id: nid } }),
    ]);
    await this.audit.forUser(auth, 'review.peer.removed', { entityType: 'review_participant', entityId: p.id, metadata: { cycleId: p.cycleId, nominationId: nid } });
    return { ok: true };
  }

  // ───────────── 결과 확인 ─────────────

  async acknowledge(auth: AuthContext, id: string, comment?: string | null) {
    const { p, roles } = await this.load(auth, id);
    if (!roles.reviewee) throw new ForbiddenException('본인만 확인할 수 있습니다.');
    if (!isReleased(p.cycle.status)) throw new ConflictException('결과가 아직 공개되지 않았습니다.');
    const r = await this.prisma.reviewParticipant.updateMany({
      where: { id, acknowledgedAt: null },
      data: { acknowledgedAt: new Date(), acknowledgeComment: comment?.trim() || null },
    });
    if (!r.count) throw new ConflictException('이미 확인했습니다.');
    await this.audit.forUser(auth, 'review.acknowledged', { entityType: 'review_participant', entityId: id, metadata: { cycleId: p.cycleId } });
    if (p.reviewerId) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [p.reviewerId], actorId: auth.userId, type: 'SYSTEM',
        title: `[인사평가] ${auth.name}님이 평가 결과를 확인했습니다`, body: comment?.trim() || undefined, link: participantLink(id), entityId: p.cycleId,
      });
    }
    return { ok: true };
  }
}
