import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityType, ReactionTarget } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EntityAccessService } from '../access/entity-access.service';

/** 이모지 1개(피부색·결합 문자 포함)만 허용 */
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\u{FE0F}|\u{200D}|\p{Emoji_Modifier}|\u{20E3}|\p{Extended_Pictographic}|\p{Regional_Indicator})*$/u;
/** 한 대상에 달 수 있는 서로 다른 이모지 수 */
const MAX_DISTINCT = 20;

export interface ReactionSummary {
  emoji: string;
  count: number;
  mine: boolean;
  users: { id: string; name: string }[];
}

/**
 * 이모지 반응 (문서·댓글). 누르면 켜고 다시 누르면 끈다.
 * 권한: 대상(문서 또는 댓글이 달린 대상)을 볼 수 있으면 반응할 수 있다.
 */
@Injectable()
export class ReactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entityAccess: EntityAccessService,
  ) {}

  static validEmoji(emoji: string): boolean {
    return emoji.length <= 16 && EMOJI_RE.test(emoji);
  }

  /** 대상 열람 권한 확인. 댓글이면 댓글이 달린 대상의 열람 권한 */
  private async assertTarget(auth: AuthContext, type: ReactionTarget, id: string) {
    if (type === 'PAGE') {
      if (!(await this.entityAccess.can(auth, 'PAGE', id, 'view'))) throw new NotFoundException('대상을 찾을 수 없습니다.');
      return;
    }
    const c = await this.prisma.comment.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null }, select: { targetType: true, targetId: true } });
    if (!c || !(await this.entityAccess.can(auth, c.targetType as EntityType, c.targetId, 'view'))) throw new NotFoundException('댓글을 찾을 수 없습니다.');
  }

  async toggle(auth: AuthContext, type: ReactionTarget, id: string, emoji: string) {
    const e = emoji.trim();
    if (!ReactionsService.validEmoji(e)) throw new BadRequestException('이모지 하나만 반응으로 남길 수 있습니다.');
    await this.assertTarget(auth, type, id);
    const existing = await this.prisma.reaction.findUnique({ where: { targetType_targetId_userId_emoji: { targetType: type, targetId: id, userId: auth.userId, emoji: e } } });
    if (existing) {
      await this.prisma.reaction.delete({ where: { id: existing.id } });
    } else {
      const distinct = await this.prisma.reaction.findMany({ where: { targetType: type, targetId: id }, distinct: ['emoji'], select: { emoji: true } });
      if (distinct.length >= MAX_DISTINCT && !distinct.some((d) => d.emoji === e)) throw new ForbiddenException('이 항목에는 더 이상 새 이모지를 추가할 수 없습니다.');
      await this.prisma.reaction.upsert({
        where: { targetType_targetId_userId_emoji: { targetType: type, targetId: id, userId: auth.userId, emoji: e } },
        update: {},
        create: { organizationId: auth.organizationId, targetType: type, targetId: id, userId: auth.userId, emoji: e },
      });
    }
    return { on: !existing, reactions: (await this.summaries(auth, type, [id])).get(id) ?? [] };
  }

  async list(auth: AuthContext, type: ReactionTarget, id: string) {
    await this.assertTarget(auth, type, id);
    return (await this.summaries(auth, type, [id])).get(id) ?? [];
  }

  /** 여러 대상의 반응 요약 (권한 확인은 호출자 책임) */
  async summaries(auth: AuthContext, type: ReactionTarget, ids: string[]): Promise<Map<string, ReactionSummary[]>> {
    const out = new Map<string, ReactionSummary[]>();
    if (!ids.length) return out;
    const rows = await this.prisma.reaction.findMany({
      where: { organizationId: auth.organizationId, targetType: type, targetId: { in: ids } },
      orderBy: { createdAt: 'asc' },
      select: { targetId: true, emoji: true, userId: true },
    });
    if (!rows.length) return out;
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } });
    const u = new Map(users.map((x) => [x.id, x]));
    for (const r of rows) {
      const list = out.get(r.targetId) ?? [];
      let s = list.find((x) => x.emoji === r.emoji);
      if (!s) {
        s = { emoji: r.emoji, count: 0, mine: false, users: [] };
        list.push(s);
      }
      s.count += 1;
      if (r.userId === auth.userId) s.mine = true;
      const usr = u.get(r.userId);
      if (usr) s.users.push(usr);
      out.set(r.targetId, list);
    }
    return out;
  }
}
