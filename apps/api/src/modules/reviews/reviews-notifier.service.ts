import { Injectable, Logger } from '@nestjs/common';
import type { ReviewCycle, ReviewCycleStatus } from '@prisma/client';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReviewsOrgService } from './reviews-org.service';

export const reviewsLink = (tab?: string) => (tab ? `/admin/reviews?tab=${tab}` : '/admin/reviews');
export const participantLink = (id: string) => `/admin/reviews/participants/${id}`;
export const peerLink = (id: string) => `/admin/reviews/participants/${id}/peer`;

const STAGE_TITLE: Partial<Record<ReviewCycleStatus, string>> = {
  SELF: '자기 평가',
  PEER: '동료 평가',
  MANAGER: '매니저 평가',
};

export interface PendingWriter {
  userId: string;
  participantIds: string[];
}

/**
 * 인사평가 알림 — 단계 시작·마감 임박·독촉·결과 공개.
 * 단계 시작·마감 임박은 review_reminders 에 (주기, 단계, 종류)를 먼저 기록(claim)한 뒤 보낸다: 크론이 여러 번 돌아도 한 번만.
 */
@Injectable()
export class ReviewsNotifier {
  private readonly logger = new Logger(ReviewsNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly org: ReviewsOrgService,
  ) {}

  /** (주기, 단계, 종류) 발송 기록을 선점. 이미 있으면 false */
  async claim(cycleId: string, stage: ReviewCycleStatus, kind: 'START' | 'DUE'): Promise<boolean> {
    const r = await this.prisma.reviewReminder.createMany({ data: [{ cycleId, stage, kind }], skipDuplicates: true });
    return r.count > 0;
  }

  /** 현재 단계에서 아직 제출하지 않은 작성자 (재직자만) */
  async pendingWriters(cycle: Pick<ReviewCycle, 'id' | 'organizationId' | 'status'>, participantIds?: string[]): Promise<PendingWriter[]> {
    const where = { cycleId: cycle.id, ...(participantIds?.length ? { id: { in: participantIds } } : {}) };
    const ps = await this.prisma.reviewParticipant.findMany({
      where,
      select: {
        id: true, revieweeId: true, reviewerId: true,
        reviews: { where: { status: 'SUBMITTED' }, select: { kind: true, authorId: true } },
        nominations: { where: { status: 'APPROVED' }, select: { peerId: true } },
      },
    });
    const map = new Map<string, string[]>();
    const add = (userId: string | null, pid: string) => {
      if (!userId) return;
      map.set(userId, [...(map.get(userId) ?? []), pid]);
    };
    for (const p of ps) {
      const done = (kind: string, author: string) => p.reviews.some((r) => r.kind === kind && r.authorId === author);
      if (cycle.status === 'SELF' && !done('SELF', p.revieweeId)) add(p.revieweeId, p.id);
      if (cycle.status === 'PEER') for (const n of p.nominations) if (!done('PEER', n.peerId)) add(n.peerId, p.id);
      if (cycle.status === 'MANAGER' && p.reviewerId && !done('MANAGER', p.reviewerId)) add(p.reviewerId, p.id);
    }
    const active = await this.org.activeMemberIds(cycle.organizationId, [...map.keys()]);
    return [...map.entries()].filter(([u]) => active.has(u)).map(([userId, ids]) => ({ userId, participantIds: ids }));
  }

  private linkFor(stage: ReviewCycleStatus, w: PendingWriter): string {
    if (w.participantIds.length !== 1) return reviewsLink('write');
    return stage === 'PEER' ? peerLink(w.participantIds[0]) : participantLink(w.participantIds[0]);
  }

  /** 미제출자에게 알림. 반환: 받은 사람 수 */
  async sendPending(cycle: ReviewCycle, title: string, body: string, participantIds?: string[], actorId?: string): Promise<number> {
    const writers = await this.pendingWriters(cycle, participantIds);
    let n = 0;
    for (const w of writers) {
      if (w.userId === actorId) continue;
      try {
        await this.notify.send({ organizationId: cycle.organizationId, userIds: [w.userId], type: 'SYSTEM', title, body, link: this.linkFor(cycle.status, w), entityId: cycle.id });
        n += 1;
      } catch (e) {
        this.logger.error(`평가 알림 실패 ${cycle.id}: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** 단계 시작 알림 (주기·단계당 한 번). 반환: 받은 사람 수 (이미 보냈으면 null) */
  async stageStarted(cycle: ReviewCycle, actorId?: string): Promise<number | null> {
    const stage = cycle.status;
    if (!['SELF', 'PEER', 'MANAGER', 'RELEASED'].includes(stage)) return 0;
    if (!(await this.claim(cycle.id, stage, 'START'))) return null;
    if (stage === 'RELEASED') return this.released(cycle);
    const due = this.dueLabel(cycle, stage);
    return this.sendPending(cycle, `[인사평가] ${cycle.name} — ${STAGE_TITLE[stage]}가 시작되었습니다`, `${STAGE_TITLE[stage]}를 작성해 주세요.${due}`, undefined, actorId);
  }

  /** 마감 임박 알림 (주기·단계당 한 번) */
  async dueSoon(cycle: ReviewCycle): Promise<number | null> {
    const stage = cycle.status;
    if (!STAGE_TITLE[stage]) return 0;
    if (!(await this.claim(cycle.id, stage, 'DUE'))) return null;
    return this.sendPending(cycle, `[인사평가 마감 임박] ${cycle.name} — ${STAGE_TITLE[stage]}`, `아직 제출하지 않은 ${STAGE_TITLE[stage]}가 있습니다.${this.dueLabel(cycle, stage)}`);
  }

  /** 관리자 독촉 (기록 없이 매번) */
  async nudge(cycle: ReviewCycle, actorId: string, participantIds?: string[]): Promise<number> {
    const stage = cycle.status;
    if (!STAGE_TITLE[stage]) return 0;
    return this.sendPending(cycle, `[인사평가 독촉] ${cycle.name} — ${STAGE_TITLE[stage]}를 제출해 주세요`, `인사 담당자가 제출을 요청했습니다.${this.dueLabel(cycle, stage)}`, participantIds, actorId);
  }

  private dueLabel(cycle: ReviewCycle, stage: ReviewCycleStatus): string {
    const d = stage === 'SELF' ? cycle.selfDueDate : stage === 'PEER' ? cycle.peerDueDate : stage === 'MANAGER' ? cycle.managerDueDate : null;
    return d ? ` 마감: ${d.toISOString().slice(0, 10)}` : '';
  }

  /** 결과 공개: 피평가자마다 본인 결과 링크 */
  private async released(cycle: ReviewCycle): Promise<number> {
    const ps = await this.prisma.reviewParticipant.findMany({ where: { cycleId: cycle.id }, select: { id: true, revieweeId: true } });
    const active = await this.org.activeMemberIds(cycle.organizationId, ps.map((p) => p.revieweeId));
    let n = 0;
    for (const p of ps) {
      if (!active.has(p.revieweeId)) continue;
      try {
        await this.notify.send({
          organizationId: cycle.organizationId, userIds: [p.revieweeId], type: 'SYSTEM',
          title: `[인사평가] ${cycle.name} 결과가 공개되었습니다`, body: '평가 결과를 확인하고 확인 버튼을 눌러 주세요.',
          link: participantLink(p.id), entityId: cycle.id,
        });
        n += 1;
      } catch (e) {
        this.logger.error(`결과 공개 알림 실패 ${p.id}: ${(e as Error).message}`);
      }
    }
    return n;
  }
}
