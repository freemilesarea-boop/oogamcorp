import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { kstToday, TodayService, type TodaySummaryCounts } from '../dashboard/today.service';

export const DIGEST_TITLE = '오늘의 업무 요약';
const CONCURRENCY = 8;

/** "마감 지남 2 · 오늘 마감 3 · 결재 대기 1 · 근태 승인 1 · 일정 2" (0 인 항목은 뺀다) */
export function digestBody(c: TodaySummaryCounts): string {
  return [
    ['마감 지남', c.overdue],
    ['오늘 마감', c.dueToday],
    ['결재 대기', c.approvals],
    ['근태 승인', c.attendance],
    ['일정', c.events],
  ]
    .filter(([, n]) => (n as number) > 0)
    .map(([label, n]) => `${label} ${n}`)
    .join(' · ');
}

/**
 * 아침 업무 요약: 활성 구성원마다 오늘 할 일 건수를 세어 하나라도 있으면 SYSTEM 알림 1건을 보낸다.
 * 중복 방지: notification_preferences.digestSentOn(한국 날짜)을 조건부 UPDATE 로 선점한 사용자에게만 보낸다
 * → 크론이 재시도되거나 동시에 두 번 실행돼도 사용자당 하루 1번.
 */
@Injectable()
export class DigestService {
  private readonly logger = new Logger('Digest');
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly today: TodayService,
    private readonly notify: NotifyService,
  ) {}

  async run(now = new Date()): Promise<{ date: string; members: number; sent: number; skipped: number; failed: number }> {
    const day = kstToday(now);
    const members = await this.prisma.membership.findMany({
      where: { employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
      include: { role: true, user: { select: { email: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const prefs = await this.prisma.notificationPreference.findMany({
      where: { userId: { in: members.map((m) => m.userId) } },
      select: { organizationId: true, userId: true, digestEnabled: true, digestSentOn: true },
    });
    const prefOf = new Map(prefs.map((p) => [`${p.organizationId}:${p.userId}`, p]));
    const eligible = members.filter((m) => {
      const p = prefOf.get(`${m.organizationId}:${m.userId}`);
      return !p || (p.digestEnabled && (!p.digestSentOn || p.digestSentOn.getTime() !== day.getTime()));
    });

    let sent = 0;
    let failed = 0;
    for (let i = 0; i < eligible.length; i += CONCURRENCY) {
      const chunk = eligible.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(chunk.map((m) => this.runOne(m, day)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) sent++;
        else if (r.status === 'rejected') {
          failed++;
          this.logger.warn(`아침 요약 실패: ${(r.reason as Error)?.message ?? r.reason}`);
        }
      }
    }
    return { date: day.toISOString().slice(0, 10), members: members.length, sent, skipped: members.length - sent - failed, failed };
  }

  private async runOne(m: Prisma.MembershipGetPayload<{ include: { role: true; user: { select: { email: true; name: true } } } }>, day: Date): Promise<boolean> {
    const permissions = await this.access.resolvePermissions({ organizationId: m.organizationId, userId: m.userId, roleId: m.roleId, departmentId: m.departmentId });
    const disabled = loadConfig().disabledPermissionPrefixes;
    if (disabled.length) for (const p of [...permissions]) if (disabled.some((d) => p.startsWith(d))) permissions.delete(p);
    // 크론용 합성 컨텍스트 (세션 아님) — 해당 사용자가 볼 수 있는 범위로만 센다
    const auth: AuthContext = {
      sessionId: '', csrfToken: '', userId: m.userId, organizationId: m.organizationId, membershipId: m.id,
      email: m.user.email, name: m.user.name, roleKey: m.role.key, roleRank: m.role.rank, departmentId: m.departmentId, permissions,
      mfa: { enabled: false, verified: true, required: false },
    };
    const counts = await this.today.counts(auth);
    const body = digestBody(counts);
    if (!body) return false;
    if (!(await this.claim(m.organizationId, m.userId, day))) return false;
    await this.notify.send({ organizationId: m.organizationId, userIds: [m.userId], type: NotificationType.SYSTEM, title: DIGEST_TITLE, body, link: '/admin' });
    return true;
  }

  /** 오늘 보낼 권리를 선점한다 (이미 오늘 보냈거나 요약을 끈 경우 false) */
  private async claim(organizationId: string, userId: string, day: Date): Promise<boolean> {
    try {
      await this.prisma.notificationPreference.create({ data: { organizationId, userId, digestSentOn: day } });
      return true;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const r = await this.prisma.notificationPreference.updateMany({
      where: { organizationId, userId, digestEnabled: true, OR: [{ digestSentOn: null }, { digestSentOn: { lt: day } }, { digestSentOn: { gt: day } }] },
      data: { digestSentOn: day },
    });
    return r.count === 1;
  }
}
