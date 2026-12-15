import { Controller, Delete, Get, Headers, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Put, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { EntityType, NotificationType, Prisma } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { EntityAccessService } from '../access/entity-access.service';
import { CronJob } from '../monitoring/cron-job.decorator';
import { DocumentAccessService } from './document-access.service';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const NODE_ID_RE = /^[a-z0-9]{6,24}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 문서에서 다루는 리마인더 최대 개수 */
const MAX_REMINDERS = 100;
/** 문서 변경 구독 알림 최소 간격 */
export const SUBSCRIPTION_THROTTLE_MS = 30 * 60 * 1000;
/** 시간 없는 날짜 리마인더의 알림 시각 (KST) */
const DEFAULT_HOUR = 9;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export interface DateReminderRef {
  nodeId: string;
  /** 리마인더를 건 사람 (노드 속성) */
  userId: string;
  remindAt: Date;
  label: string;
}

/** KST 날짜·시각 → UTC 시각 */
export function kstToDate(date: string, time: string | null): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time ? time.split(':').map(Number) : [DEFAULT_HOUR, 0];
  return new Date(Date.UTC(y, m - 1, d, hh - 9, mm));
}

export function dateLabel(date: string, time: string | null): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}년 ${m}월 ${d}일 (${wd})${time ? ` ${time}` : ''}`;
}

/**
 * 본문의 날짜 멘션 중 리마인더가 켜진 것.
 * dateMention 노드: attrs { date: 'YYYY-MM-DD', time: 'HH:mm' | null, reminder: boolean, reminderId, remindUserId }
 */
export function collectDateReminders(doc: unknown): DateReminderRef[] {
  const out = new Map<string, DateReminderRef>();
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object' || out.size >= MAX_REMINDERS) return;
    const obj = n as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    const a = obj.attrs;
    if (obj.type === 'dateMention' && a && a.reminder === true) {
      const date = typeof a.date === 'string' && DATE_RE.test(a.date) ? a.date : null;
      const time = typeof a.time === 'string' && TIME_RE.test(a.time) ? a.time : null;
      const nodeId = typeof a.reminderId === 'string' && NODE_ID_RE.test(a.reminderId) ? a.reminderId : null;
      const userId = typeof a.remindUserId === 'string' && UUID_RE.test(a.remindUserId) ? a.remindUserId.toLowerCase() : null;
      const at = date ? kstToDate(date, time) : null;
      if (date && nodeId && userId && at && !Number.isNaN(at.getTime())) out.set(nodeId, { nodeId, userId, remindAt: at, label: dateLabel(date, time) });
    }
    if (Array.isArray(obj.content)) for (const c of obj.content) walk(c);
  };
  walk(doc);
  return [...out.values()];
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * 15단계: 날짜 멘션 리마인더 · 문서 변경 구독.
 *  - 본문 저장 시(syncPage) 리마인더 목록을 본문과 맞춘다. 새 리마인더는 저장한 사람 본인 것만 받는다
 *    (남의 이름으로 리마인더를 걸어 알림을 보내는 것 방지). 이미 있던 리마인더는 처음 건 사람을 유지한다.
 *  - 크론(5분마다)이 시각이 된 리마인더를 알림함 + 메신저 '오감 알림'으로 보낸다 (그때도 문서를 볼 수 있는 사람만).
 *  - 구독자에게는 다른 사람이 문서를 고치면 문서당 30분에 한 번 알린다.
 */
@Injectable()
export class PageRemindersService {
  private readonly logger = new Logger(PageRemindersService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly entityAccess: EntityAccessService,
    private readonly notify: NotifyService,
  ) {}

  /** 본문 저장 후처리 (PageEffectsService.apply 에서 호출) */
  async syncPage(tx: Prisma.TransactionClient, actor: { organizationId: string; userId: string; name: string }, page: { id: string; title: string }, content: unknown) {
    const refs = collectDateReminders(content);
    const existing = await tx.pageReminder.findMany({ where: { pageId: page.id } });
    const byNode = new Map(existing.map((r) => [r.nodeId, r]));
    const keep = new Set<string>();
    for (const ref of refs) {
      const prev = byNode.get(ref.nodeId);
      if (prev) {
        keep.add(prev.id);
        if (prev.remindAt.getTime() !== ref.remindAt.getTime() || prev.label !== ref.label) {
          await tx.pageReminder.update({ where: { id: prev.id }, data: { remindAt: ref.remindAt, label: ref.label, sentAt: null } });
        }
      } else if (ref.userId === actor.userId.toLowerCase()) {
        const created = await tx.pageReminder.create({
          data: { organizationId: actor.organizationId, pageId: page.id, nodeId: ref.nodeId, userId: actor.userId, remindAt: ref.remindAt, label: ref.label },
        });
        keep.add(created.id);
      }
    }
    const gone = existing.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (gone.length) await tx.pageReminder.deleteMany({ where: { id: { in: gone } } });
    await this.notifySubscribers(tx, actor, page);
  }

  private async notifySubscribers(tx: Prisma.TransactionClient, actor: { organizationId: string; userId: string; name: string }, page: { id: string; title: string }) {
    const cutoff = new Date(Date.now() - SUBSCRIPTION_THROTTLE_MS);
    const subs = await tx.pageSubscription.findMany({
      where: { pageId: page.id, userId: { not: actor.userId }, OR: [{ lastNotifiedAt: null }, { lastNotifiedAt: { lt: cutoff } }] },
      take: 200,
    });
    if (!subs.length) return;
    const full = await tx.page.findUnique({ where: { id: page.id } });
    if (!full || full.deletedAt) return;
    const recipients: string[] = [];
    for (const s of subs) {
      const ctx = await this.contextFor(actor.organizationId, s.userId);
      if (ctx && (await this.entityAccess.pageLevel(ctx, full))) recipients.push(s.userId);
    }
    await tx.pageSubscription.updateMany({ where: { id: { in: subs.map((s) => s.id) } }, data: { lastNotifiedAt: new Date() } });
    if (!recipients.length) return;
    await this.notify.send({
      organizationId: actor.organizationId,
      userIds: recipients,
      type: NotificationType.SYSTEM,
      title: `${actor.name}님이 구독 중인 문서를 수정했습니다`,
      body: page.title || '제목 없음',
      link: `/admin/docs/${page.id}`,
      entityType: EntityType.PAGE,
      entityId: page.id,
      actorId: actor.userId,
    }, tx);
  }

  /** 크론: 시각이 된 리마인더 발송 (한 번에 최대 200건, 하루 넘게 지난 건 알리지 않고 정리) */
  async run() {
    const now = new Date();
    const stale = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const due = await this.prisma.pageReminder.findMany({
      where: { sentAt: null, remindAt: { lte: now } },
      orderBy: { remindAt: 'asc' },
      take: 200,
      include: { page: true },
    });
    let sent = 0;
    let skipped = 0;
    for (const r of due) {
      // 먼저 발송 표시 (중복 발송 방지 — 동시에 두 크론이 돌아도 한 번만)
      const claimed = await this.prisma.pageReminder.updateMany({ where: { id: r.id, sentAt: null }, data: { sentAt: now } });
      if (!claimed.count) continue;
      if (r.remindAt < stale || r.page.deletedAt) { skipped++; continue; }
      const ctx = await this.contextFor(r.organizationId, r.userId);
      if (!ctx || !(await this.entityAccess.pageLevel(ctx, r.page))) { skipped++; continue; }
      try {
        await this.notify.send({
          organizationId: r.organizationId,
          userIds: [r.userId],
          type: NotificationType.SYSTEM,
          title: `⏰ 리마인더: ${r.label}`,
          body: r.page.title || '제목 없음',
          link: `/admin/docs/${r.pageId}`,
          entityType: EntityType.PAGE,
          entityId: r.pageId,
          messenger: true,
        });
        sent++;
      } catch (e) {
        this.logger.error(`리마인더 발송 실패 ${r.id}: ${(e as Error).message}`);
        await this.prisma.pageReminder.update({ where: { id: r.id }, data: { sentAt: null } });
      }
    }
    return { due: due.length, sent, skipped };
  }

  async subscription(auth: AuthContext, pageId: string) {
    const s = await this.prisma.pageSubscription.findUnique({ where: { pageId_userId: { pageId, userId: auth.userId } } });
    return { subscribed: !!s };
  }

  async setSubscription(auth: AuthContext, pageId: string, on: boolean) {
    if (on) {
      await this.prisma.pageSubscription.upsert({ where: { pageId_userId: { pageId, userId: auth.userId } }, create: { pageId, userId: auth.userId }, update: {} });
    } else {
      await this.prisma.pageSubscription.deleteMany({ where: { pageId, userId: auth.userId } });
    }
    return { subscribed: on };
  }

  /** 내 리마인더 (예정된 것) */
  async mine(auth: AuthContext) {
    const rows = await this.prisma.pageReminder.findMany({
      where: { organizationId: auth.organizationId, userId: auth.userId, sentAt: null, page: { deletedAt: null } },
      orderBy: { remindAt: 'asc' },
      take: 50,
      include: { page: { select: { id: true, title: true, icon: true } } },
    });
    return rows.map((r) => ({ id: r.id, remindAt: r.remindAt, label: r.label, page: r.page }));
  }

  private async contextFor(organizationId: string, userId: string): Promise<AuthContext | null> {
    const m = await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } }, include: { role: true, user: true } });
    if (!m || m.employmentStatus === 'RESIGNED' || m.user.status !== 'ACTIVE' || m.user.deletedAt) return null;
    const permissions = await this.access.resolvePermissions({ organizationId, userId, roleId: m.roleId, departmentId: m.departmentId });
    return {
      sessionId: '', csrfToken: '', userId, organizationId, membershipId: m.id, email: m.user.email, name: m.user.name,
      roleKey: m.role.key, roleRank: m.role.rank, departmentId: m.departmentId, permissions,
      mfa: { enabled: false, verified: true, required: false },
    };
  }
}

/** 크론 — 클래스 단위 권한이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Documents')
@Controller('documents')
export class PageRemindersCronController {
  constructor(private readonly reminders: PageRemindersService) {}

  /** Vercel Cron: 5분마다, 시각이 된 날짜 리마인더 발송 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('docs.reminders')
  @Get('reminders/cron')
  async cron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.reminders.run();
  }
}

@ApiTags('Documents')
@RequirePermissions('docs.read')
@Controller('documents')
export class PageRemindersController {
  constructor(
    private readonly reminders: PageRemindersService,
    private readonly docAccess: DocumentAccessService,
  ) {}

  @Get('reminders/mine')
  mine(@CurrentUser() u: AuthContext) {
    return this.reminders.mine(u);
  }

  @Get(':id/subscription')
  async subscription(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.docAccess.require(u, id, 'view');
    return this.reminders.subscription(u, id);
  }

  @HttpCode(200)
  @Put(':id/subscription')
  async subscribe(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.docAccess.require(u, id, 'view');
    return this.reminders.setSubscription(u, id, true);
  }

  @Delete(':id/subscription')
  unsubscribe(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.setSubscription(u, id, false);
  }
}
