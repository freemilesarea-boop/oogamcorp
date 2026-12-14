import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Feedback, OneOnOne, Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ymd } from '../hr/hr-common';
import type { CreateOneOnOneDto, FeedbackQueryDto, GiveFeedbackDto, RequestFeedbackDto, UpdateOneOnOneDto } from './reviews.dto';
import { reviewsLink } from './reviews-notifier.service';
import { ReviewsOrgService } from './reviews-org.service';

/**
 * 상시 피드백·칭찬, 피드백 요청, 1:1 미팅 노트.
 * - 공개 칭찬(PRAISE): 조직 전체가 볼 수 있다
 * - 비공개 피드백(FEEDBACK): 보낸 사람·받는 사람·받는 사람의 매니저만 (관리자 권한으로도 볼 수 없음)
 * - 1:1 노트: 매니저와 팀원 두 사람만 (관리자 권한으로도 볼 수 없음)
 */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly org: ReviewsOrgService,
  ) {}

  private async present(auth: AuthContext, rows: Feedback[]) {
    const people = await this.org.people(auth.organizationId, rows.flatMap((r) => [r.fromId, r.toId]));
    const person = (id: string) => {
      const p = people.get(id);
      return { id, name: p?.name ?? '(알 수 없음)', department: p?.department ?? null };
    };
    return rows.map((r) => ({
      id: r.id, kind: r.kind, body: r.body, createdAt: r.createdAt, from: person(r.fromId), to: person(r.toId),
      mine: r.fromId === auth.userId, requestId: r.requestId,
    }));
  }

  async list(auth: AuthContext, q: FeedbackQueryDto) {
    const box = q.box ?? 'received';
    const take = q.limit ?? 50;
    const base: Prisma.FeedbackWhereInput = { organizationId: auth.organizationId, deletedAt: null };
    let where: Prisma.FeedbackWhereInput;
    if (box === 'received') where = { ...base, toId: auth.userId };
    else if (box === 'given') where = { ...base, fromId: auth.userId };
    else if (box === 'public') where = { ...base, kind: 'PRAISE' };
    else {
      const reports = await this.org.reportsOf(auth.organizationId, auth.userId);
      if (!reports.length) return { items: [], reports: 0 };
      where = { ...base, toId: { in: reports } };
    }
    const rows = await this.prisma.feedback.findMany({ where, orderBy: { createdAt: 'desc' }, take });
    return { items: await this.present(auth, rows) };
  }

  async give(auth: AuthContext, dto: GiveFeedbackDto) {
    if (dto.toId === auth.userId) throw new BadRequestException('본인에게는 피드백을 보낼 수 없습니다.');
    if (!(await this.org.isActiveMember(auth.organizationId, dto.toId))) throw new BadRequestException('재직 중인 구성원에게만 보낼 수 있습니다.');
    const body = dto.body.trim();
    if (!body) throw new BadRequestException('내용을 입력하세요.');
    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.requestId) {
        const r = await tx.feedbackRequest.updateMany({
          where: { id: dto.requestId, organizationId: auth.organizationId, recipientId: auth.userId, requesterId: dto.toId, status: 'OPEN' },
          data: { status: 'ANSWERED', answeredAt: new Date() },
        });
        if (!r.count) throw new ConflictException('답할 수 없는 피드백 요청입니다.');
      }
      return tx.feedback.create({ data: { organizationId: auth.organizationId, fromId: auth.userId, toId: dto.toId, kind: dto.kind, body, requestId: dto.requestId ?? null } });
    });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: [dto.toId], actorId: auth.userId, type: 'SYSTEM',
      title: dto.kind === 'PRAISE' ? `${auth.name}님이 칭찬을 보냈습니다` : `${auth.name}님이 피드백을 보냈습니다`,
      body: body.slice(0, 200), link: reviewsLink('feedback'), entityId: created.id,
    });
    return (await this.present(auth, [created]))[0];
  }

  async remove(auth: AuthContext, id: string) {
    const f = await this.prisma.feedback.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!f) throw new NotFoundException('피드백을 찾을 수 없습니다.');
    if (f.fromId !== auth.userId) throw new ForbiddenException('보낸 사람만 삭제할 수 있습니다.');
    await this.prisma.feedback.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  // ───────────── 피드백 요청 ─────────────

  async requests(auth: AuthContext) {
    const [incoming, outgoing] = await Promise.all([
      this.prisma.feedbackRequest.findMany({ where: { organizationId: auth.organizationId, recipientId: auth.userId, status: 'OPEN' }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.feedbackRequest.findMany({ where: { organizationId: auth.organizationId, requesterId: auth.userId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const people = await this.org.people(auth.organizationId, [...incoming.map((r) => r.requesterId), ...outgoing.map((r) => r.recipientId)]);
    const name = (id: string) => people.get(id)?.name ?? '(알 수 없음)';
    return {
      incoming: incoming.map((r) => ({ id: r.id, requester: { id: r.requesterId, name: name(r.requesterId) }, message: r.message, createdAt: r.createdAt })),
      outgoing: outgoing.map((r) => ({ id: r.id, recipient: { id: r.recipientId, name: name(r.recipientId) }, message: r.message, status: r.status, createdAt: r.createdAt, answeredAt: r.answeredAt })),
    };
  }

  async request(auth: AuthContext, dto: RequestFeedbackDto) {
    const ids = [...new Set(dto.recipientIds)].filter((x) => x !== auth.userId);
    if (!ids.length) throw new BadRequestException('피드백을 요청할 동료를 선택하세요.');
    const active = await this.org.activeMemberIds(auth.organizationId, ids);
    if (ids.some((x) => !active.has(x))) throw new BadRequestException('재직 중인 구성원에게만 요청할 수 있습니다.');
    // 같은 사람에게 아직 답이 없는 요청이 있으면 새로 만들지 않는다
    const open = new Set((await this.prisma.feedbackRequest.findMany({
      where: { organizationId: auth.organizationId, requesterId: auth.userId, recipientId: { in: ids }, status: 'OPEN' }, select: { recipientId: true },
    })).map((r) => r.recipientId));
    const fresh = ids.filter((x) => !open.has(x));
    const message = dto.message?.trim() || null;
    if (fresh.length) {
      await this.prisma.feedbackRequest.createMany({ data: fresh.map((recipientId) => ({ organizationId: auth.organizationId, requesterId: auth.userId, recipientId, message })) });
      await this.notify.send({
        organizationId: auth.organizationId, userIds: fresh, actorId: auth.userId, type: 'SYSTEM',
        title: `${auth.name}님이 피드백을 요청했습니다`, body: message ?? undefined, link: reviewsLink('feedback'),
      });
    }
    return { requested: fresh.length, alreadyOpen: ids.length - fresh.length };
  }

  async decline(auth: AuthContext, id: string) {
    const r = await this.prisma.feedbackRequest.updateMany({ where: { id, organizationId: auth.organizationId, recipientId: auth.userId, status: 'OPEN' }, data: { status: 'DECLINED', answeredAt: new Date() } });
    if (!r.count) throw new NotFoundException('피드백 요청을 찾을 수 없습니다.');
    return { ok: true };
  }

  // ───────────── 1:1 ─────────────

  /** 1:1 상대: 내 매니저 + 내 팀원 */
  async partners(auth: AuthContext) {
    const [manager, reports] = await Promise.all([this.org.managerOf(auth.organizationId, auth.userId), this.org.reportsOf(auth.organizationId, auth.userId)]);
    const people = await this.org.people(auth.organizationId, [manager, ...reports]);
    const person = (id: string, role: 'MANAGER' | 'REPORT') => {
      const p = people.get(id);
      return { id, name: p?.name ?? '(알 수 없음)', department: p?.department ?? null, title: p?.title ?? null, role };
    };
    return [...(manager ? [person(manager, 'MANAGER')] : []), ...reports.map((r) => person(r, 'REPORT')).sort((a, b) => a.name.localeCompare(b.name, 'ko'))];
  }

  private async presentMeetings(auth: AuthContext, rows: OneOnOne[]) {
    const people = await this.org.people(auth.organizationId, rows.flatMap((r) => [r.managerId, r.reportId, r.updatedById]));
    const name = (id: string | null) => (id ? people.get(id)?.name ?? '(알 수 없음)' : null);
    return rows.map((r) => ({
      id: r.id, meetingDate: ymd(r.meetingDate), agenda: r.agenda, notes: r.notes,
      manager: { id: r.managerId, name: name(r.managerId)! }, report: { id: r.reportId, name: name(r.reportId)! },
      partner: r.managerId === auth.userId ? { id: r.reportId, name: name(r.reportId)!, role: 'REPORT' as const } : { id: r.managerId, name: name(r.managerId)!, role: 'MANAGER' as const },
      updatedAt: r.updatedAt, updatedBy: name(r.updatedById),
    }));
  }

  private mineWhere(auth: AuthContext): Prisma.OneOnOneWhereInput {
    return { organizationId: auth.organizationId, deletedAt: null, OR: [{ managerId: auth.userId }, { reportId: auth.userId }] };
  }

  async meetings(auth: AuthContext, partnerId?: string) {
    const rows = await this.prisma.oneOnOne.findMany({
      where: { ...this.mineWhere(auth), ...(partnerId ? { AND: [{ OR: [{ managerId: partnerId }, { reportId: partnerId }] }] } : {}) },
      orderBy: [{ meetingDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    return this.presentMeetings(auth, rows);
  }

  private async meetingOrThrow(auth: AuthContext, id: string) {
    // 두 당사자가 아니면 존재 자체를 숨긴다 (reviews.manage 도 예외 없음)
    const m = await this.prisma.oneOnOne.findFirst({ where: { id, ...this.mineWhere(auth) } });
    if (!m) throw new NotFoundException('1:1 기록을 찾을 수 없습니다.');
    return m;
  }

  async meeting(auth: AuthContext, id: string) {
    return (await this.presentMeetings(auth, [await this.meetingOrThrow(auth, id)]))[0];
  }

  async createMeeting(auth: AuthContext, dto: CreateOneOnOneDto) {
    if (dto.partnerId === auth.userId) throw new BadRequestException('본인과는 1:1 을 만들 수 없습니다.');
    const rel = await this.org.relationship(auth.organizationId, auth.userId, dto.partnerId);
    if (!rel) throw new ForbiddenException('1:1 은 매니저와 직속 팀원 사이에서만 만들 수 있습니다.');
    const m = await this.prisma.oneOnOne.create({
      data: {
        organizationId: auth.organizationId, managerId: rel.managerId, reportId: rel.reportId,
        meetingDate: new Date(`${dto.meetingDate}T00:00:00.000Z`), agenda: dto.agenda ?? '', createdById: auth.userId, updatedById: auth.userId,
      },
    });
    await this.notify.send({
      organizationId: auth.organizationId, userIds: [dto.partnerId], actorId: auth.userId, type: 'SYSTEM',
      title: `${auth.name}님이 1:1 미팅(${dto.meetingDate})을 만들었습니다`, body: '안건을 함께 채워 주세요.', link: `${reviewsLink('one-on-one')}&id=${m.id}`,
    });
    return (await this.presentMeetings(auth, [m]))[0];
  }

  async updateMeeting(auth: AuthContext, id: string, dto: UpdateOneOnOneDto) {
    await this.meetingOrThrow(auth, id);
    const m = await this.prisma.oneOnOne.update({
      where: { id },
      data: {
        meetingDate: dto.meetingDate ? new Date(`${dto.meetingDate}T00:00:00.000Z`) : undefined,
        agenda: dto.agenda, notes: dto.notes, updatedById: auth.userId,
      },
    });
    return (await this.presentMeetings(auth, [m]))[0];
  }

  async removeMeeting(auth: AuthContext, id: string) {
    await this.meetingOrThrow(auth, id);
    await this.prisma.oneOnOne.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }
}
