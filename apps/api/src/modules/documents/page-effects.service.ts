import { Injectable } from '@nestjs/common';
import { EntityType, NotificationType, Prisma } from '@prisma/client';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EntityAccessService } from '../access/entity-access.service';
import { PageRemindersService } from './page-reminders';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 문서에서 처리하는 멘션·링크 최대 개수 */
const MAX_REFS = 200;

export interface PageRefs {
  users: string[];
  pages: string[];
}

/**
 * 본문 JSON 에서 @사람 / @문서 참조를 모은다.
 * mention 노드: attrs { id, label, kind: 'user' | 'page' } (kind 가 없으면 사람), pageLink 블록: attrs { pageId }
 */
export function collectRefs(doc: unknown): PageRefs {
  const users = new Set<string>();
  const pages = new Set<string>();
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object' || users.size + pages.size >= MAX_REFS) return;
    const obj = n as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (obj.type === 'mention' && obj.attrs) {
      const id = obj.attrs.id;
      if (typeof id === 'string' && UUID_RE.test(id)) (obj.attrs.kind === 'page' ? pages : users).add(id.toLowerCase());
    }
    // 링크 페이지 블록도 백링크로 센다
    if (obj.type === 'pageLink' && typeof obj.attrs?.pageId === 'string' && UUID_RE.test(obj.attrs.pageId)) pages.add(obj.attrs.pageId.toLowerCase());
    if (Array.isArray(obj.content)) for (const c of obj.content) walk(c);
  };
  walk(doc);
  return { users: [...users], pages: [...pages] };
}

/**
 * 본문 저장 후처리 — REST 저장·공동 편집 동기화·버전 복원 공통.
 *  - 백링크(page_links): 본문의 @문서 참조로 통째로 다시 계산
 *  - 멘션(page_mentions): 처음 멘션된 사람에게만 알림 (문서를 볼 수 있는 사람만 — 제목 누출 방지)
 */
@Injectable()
export class PageEffectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly entityAccess: EntityAccessService,
    private readonly notify: NotifyService,
    private readonly reminders: PageRemindersService,
  ) {}

  async apply(
    tx: Prisma.TransactionClient,
    actor: { organizationId: string; userId: string; name: string },
    page: { id: string; title: string },
    content: unknown,
  ): Promise<void> {
    // 15단계: 날짜 리마인더 갱신 + 구독자 알림
    await this.reminders.syncPage(tx, actor, page, content);
    const refs = collectRefs(content);

    // 백링크: 같은 조직의 살아있는 문서만
    const targets = refs.pages.filter((id) => id !== page.id);
    const valid = targets.length
      ? (await tx.page.findMany({ where: { id: { in: targets }, organizationId: actor.organizationId }, select: { id: true } })).map((p) => p.id)
      : [];
    await tx.pageLink.deleteMany({ where: { sourceId: page.id, ...(valid.length ? { targetId: { notIn: valid } } : {}) } });
    if (valid.length) await tx.pageLink.createMany({ data: valid.map((targetId) => ({ sourceId: page.id, targetId })), skipDuplicates: true });

    // 멘션: 새로 멘션된 사람만
    const mentioned = refs.users.filter((id) => id !== actor.userId);
    if (!mentioned.length) return;
    const existing = new Set((await tx.pageMention.findMany({ where: { pageId: page.id, userId: { in: mentioned } }, select: { userId: true } })).map((m) => m.userId));
    const fresh = mentioned.filter((id) => !existing.has(id));
    if (!fresh.length) return;
    const full = await tx.page.findUnique({ where: { id: page.id } });
    if (!full) return;
    const recipients: string[] = [];
    for (const uid of fresh.slice(0, 50)) {
      const ctx = await this.contextFor(actor.organizationId, uid);
      if (!ctx) continue;
      if (!(await this.entityAccess.pageLevel(ctx, full))) continue;
      recipients.push(uid);
    }
    if (!recipients.length) return;
    await tx.pageMention.createMany({ data: recipients.map((userId) => ({ pageId: page.id, userId })), skipDuplicates: true });
    await this.notify.send({
      organizationId: actor.organizationId,
      userIds: recipients,
      type: NotificationType.MENTION,
      title: `${actor.name}님이 문서에서 회원님을 언급했습니다`,
      body: page.title || '제목 없음',
      link: `/admin/docs/${page.id}`,
      entityType: EntityType.PAGE,
      entityId: page.id,
      actorId: actor.userId,
    }, tx);
  }

  /** 다른 사용자 관점의 권한 컨텍스트 (멘션 대상의 열람 가능 여부 판단용, 세션 아님) */
  private async contextFor(organizationId: string, userId: string): Promise<AuthContext | null> {
    const m = await this.prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: { role: true, user: true },
    });
    if (!m || m.employmentStatus === 'RESIGNED' || m.user.status !== 'ACTIVE' || m.user.deletedAt) return null;
    const permissions = await this.access.resolvePermissions({ organizationId, userId, roleId: m.roleId, departmentId: m.departmentId });
    return {
      sessionId: '', csrfToken: '', userId, organizationId, membershipId: m.id, email: m.user.email, name: m.user.name,
      roleKey: m.role.key, roleRank: m.role.rank, departmentId: m.departmentId, permissions,
      mfa: { enabled: false, verified: true, required: false },
    };
  }
}
