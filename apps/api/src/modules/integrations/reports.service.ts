import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type IntegrationToken } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import type { InboundReportDto, ReportQueryDto } from './dto/integrations.dto';
import { decodeGroupKey, markdownToChatText, OPEN_STATUSES, postsToMessenger, reportLink, reportRoomKey, reportRoomName } from './report-rules';
import { ReportWorkflowService } from './report-workflow.service';

export { reportLink };

const DEDUPE_WINDOW_MS = 24 * 60 * 60_000;
const LIST_BODY_LIMIT = 500;

/** 알림 미리보기용: 마크다운 기호를 대략 걷어낸 일반 텍스트 */
export function stripMarkdown(md: string, max = 300): string {
  const text = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.*?)\1/g, '$2')
    .replace(/^\s*([-*_]\s*){3,}$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const LIST_SELECT = {
  id: true, source: true, kind: true, severity: true, title: true, body: true, link: true, dedupeKey: true, occurredAt: true, createdAt: true, tokenId: true,
  status: true, assigneeId: true, resolvedAt: true, resolvedById: true, statusChangedAt: true, assignee: { select: { id: true, name: true } },
} as const;

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
    private readonly workflow: ReportWorkflowService,
    private readonly realtime: RealtimeService,
  ) {}

  /** 외부 수신. 24시간 안에 같은 dedupeKey 가 있으면 기존 리포트를 돌려준다 */
  async receive(token: IntegrationToken, dto: InboundReportDto, meta: { ip?: string; userAgent?: string }): Promise<{ id: string; duplicate: boolean }> {
    const organizationId = token.organizationId;
    if (dto.dedupeKey) {
      const existing = await this.prisma.inboundReport.findFirst({
        where: { organizationId, dedupeKey: dto.dedupeKey, createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (existing) {
        await this.touch(token.id);
        return { id: existing.id, duplicate: true };
      }
    }
    const source = (dto.source ?? token.defaultSource ?? token.name).slice(0, 60);
    const report = await this.prisma.inboundReport.create({
      data: {
        organizationId,
        tokenId: token.id,
        source,
        kind: dto.kind ?? null,
        severity: dto.severity ?? 'INFO',
        title: dto.title,
        body: dto.body ?? '',
        link: dto.link ?? null,
        dedupeKey: dto.dedupeKey ?? null,
        occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
      },
      select: { id: true, organizationId: true, source: true, kind: true, title: true, body: true, severity: true, dedupeKey: true },
    });
    await this.touch(token.id);
    await this.audit.log({
      action: 'integration.report.received',
      organizationId,
      actorId: null,
      entityType: 'inbound_report',
      entityId: report.id,
      metadata: { tokenId: token.id, tokenPrefix: token.prefix, source, kind: dto.kind ?? null, severity: report.severity },
      ...meta,
    });
    // 복구 알림이면 짝이 되는 열린 장애 알림을 자동 해결 (실패해도 수신은 계속)
    try {
      await this.workflow.autoResolve(report);
    } catch (e) {
      this.logger.error(`자동 해결 실패: ${(e as Error).message}`);
    }
    // 출처별 메신저 대화방(예: "듣다 리포트")에 모든 리포트를 메시지로 기록 (실패해도 수신은 계속)
    try {
      await this.postToReportRoom(report);
    } catch (e) {
      this.logger.error(`리포트 대화방 기록 실패: ${(e as Error).message}`);
    }
    if (dto.notify !== false) {
      try {
        const userIds = await this.access.usersWithPermission(organizationId, 'reports.read');
        await this.notify.send({
          organizationId,
          userIds,
          type: 'REPORT',
          title: `[${source}] ${report.title}`,
          body: stripMarkdown(report.body) || undefined,
          link: reportLink(report.id),
          entityId: report.id,
          messenger: postsToMessenger(report.kind),
        });
      } catch (e) {
        // 알림 실패가 수신 자체를 깨뜨리지 않도록 한다
        this.logger.error(`리포트 알림 발송 실패: ${(e as Error).message}`);
      }
    }
    return { id: report.id, duplicate: false };
  }

  /**
   * 출처별 리포트 대화방: 비공개 채널, 구성원 = 리포트 열람 권한(reports.read) 보유자.
   * 리포트가 올 때마다 구성원을 권한과 맞춘다 (권한이 생기면 참여, 없어지면 나감).
   */
  private async postToReportRoom(report: { id: string; organizationId: string; source: string; title: string; body: string; severity: string }): Promise<void> {
    const { organizationId, source } = report;
    const readers = new Set(await this.access.usersWithPermission(organizationId, 'reports.read'));
    const now = new Date();
    const room = await this.prisma.chatRoom.upsert({
      where: { dmKey: reportRoomKey(organizationId, source) },
      update: { lastMessageAt: now, archivedAt: null },
      create: {
        organizationId, type: 'CHANNEL', isPrivate: true, name: reportRoomName(source),
        topic: `${source}에서 보낸 점검·경보 리포트가 자동으로 올라옵니다.`,
        dmKey: reportRoomKey(organizationId, source), lastMessageAt: now,
      },
      select: { id: true, members: { select: { userId: true, leftAt: true } } },
    });
    const active = new Set(room.members.filter((m) => !m.leftAt).map((m) => m.userId));
    const joinAt = new Date(now.getTime() - 1000);
    for (const userId of readers) {
      if (active.has(userId)) continue;
      await this.prisma.chatMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId } },
        update: { leftAt: null, joinedAt: joinAt },
        create: { roomId: room.id, userId, role: 'MEMBER', joinedAt: joinAt },
      });
    }
    const gone = [...active].filter((id) => !readers.has(id));
    if (gone.length) {
      await this.prisma.chatMember.updateMany({ where: { roomId: room.id, userId: { in: gone } }, data: { leftAt: now } });
    }
    const mark = report.severity === 'ERROR' ? '🔴 ' : report.severity === 'WARNING' ? '🟠 ' : report.severity === 'SUCCESS' ? '🟢 ' : '';
    const text = [`${mark}${report.title}`, markdownToChatText(report.body)].filter(Boolean).join('\n\n');
    await this.prisma.chatMessage.create({ data: { roomId: room.id, authorId: null, body: text.slice(0, 4000), link: reportLink(report.id), createdAt: now } });
    await this.realtime.signal([...readers], { kind: 'room', roomId: room.id });
  }

  private async touch(tokenId: string): Promise<void> {
    await this.prisma.integrationToken.update({ where: { id: tokenId }, data: { lastUsedAt: new Date() } });
  }

  async list(auth: AuthContext, q: ReportQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    let statuses = q.status?.length ? q.status : undefined;
    if (q.open) statuses = statuses ? statuses.filter((s) => OPEN_STATUSES.includes(s)) : OPEN_STATUSES;
    let groupIds: string[] | undefined;
    if (q.group) {
      const g = decodeGroupKey(q.group);
      groupIds = g ? await this.workflow.idsInGroup(auth.organizationId, g) : [];
    }
    const where: Prisma.InboundReportWhereInput = {
      organizationId: auth.organizationId,
      ...(q.source ? { source: q.source } : {}),
      ...(q.severity ? { severity: q.severity } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(statuses ? { status: { in: statuses } } : {}),
      ...(q.assignee === 'me' ? { assigneeId: auth.userId } : q.assignee === 'unassigned' ? { assigneeId: null } : q.assignee ? { assigneeId: q.assignee } : {}),
      ...(groupIds ? { id: { in: groupIds } } : {}),
      ...(q.q
        ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.inboundReport.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take, select: LIST_SELECT }),
      this.prisma.inboundReport.count({ where }),
    ]);
    const items = rows.map((r) => ({
      ...r,
      body: r.body.length > LIST_BODY_LIMIT ? `${r.body.slice(0, LIST_BODY_LIMIT)}…` : r.body,
      bodyLength: r.body.length,
    }));
    return paginated(items, total, page, pageSize);
  }

  async get(auth: AuthContext, id: string) {
    const r = await this.prisma.inboundReport.findFirst({
      where: { id, organizationId: auth.organizationId },
      select: { ...LIST_SELECT, token: { select: { id: true, name: true, prefix: true } } },
    });
    if (!r) throw new NotFoundException('리포트를 찾을 수 없습니다.');
    // 이 리포트의 알림은 읽음 처리 (실패해도 무시)
    await this.prisma.notification
      .updateMany({
        where: { organizationId: auth.organizationId, userId: auth.userId, type: 'REPORT', readAt: null, OR: [{ entityId: id }, { link: reportLink(id) }] },
        data: { readAt: new Date() },
      })
      .catch(() => undefined);
    return { ...r, bodyLength: r.body.length };
  }

  async sources(auth: AuthContext) {
    const rows = await this.prisma.inboundReport.groupBy({
      by: ['source'],
      where: { organizationId: auth.organizationId },
      _count: { _all: true },
      _max: { createdAt: true },
    });
    return rows
      .map((r) => ({ source: r.source, count: r._count._all, latestAt: r._max.createdAt }))
      .sort((a, b) => (b.latestAt?.getTime() ?? 0) - (a.latestAt?.getTime() ?? 0));
  }

  async remove(auth: AuthContext, id: string) {
    const r = await this.prisma.inboundReport.findFirst({ where: { id, organizationId: auth.organizationId }, select: { id: true, source: true, title: true } });
    if (!r) throw new NotFoundException('리포트를 찾을 수 없습니다.');
    await this.prisma.inboundReport.delete({ where: { id } });
    await this.audit.forUser(auth, 'integration.report.deleted', { entityType: 'inbound_report', entityId: id, metadata: { source: r.source, title: r.title } });
    return { ok: true };
  }
}
