import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';

export type Db = Prisma.TransactionClient | PrismaService;

export interface UserRef { id: string; name: string; email: string; avatarUrl: string | null }

/** 거래처·계약 공통: 조직 격리 참조 검증, 이름 조회 */
@Injectable()
export class CrmRepository {
  constructor(readonly prisma: PrismaService) {}

  /** 담당자는 같은 조직의 재직 중인 활성 사용자여야 한다 */
  async assertOwner(auth: AuthContext, ownerId: string | null | undefined, db: Db = this.prisma) {
    if (!ownerId) return;
    const ok = await db.membership.count({
      where: { organizationId: auth.organizationId, userId: ownerId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
    });
    if (!ok) throw new BadRequestException('담당자를 찾을 수 없습니다.');
  }

  async assertBusinessUnit(auth: AuthContext, id: string | null | undefined, db: Db = this.prisma) {
    if (!id) return;
    if (!(await db.businessUnit.count({ where: { id, organizationId: auth.organizationId } }))) throw new BadRequestException('사업 구분을 찾을 수 없습니다.');
  }

  async users(ids: (string | null | undefined)[]): Promise<Map<string, UserRef>> {
    const uniq = [...new Set(ids.filter(Boolean))] as string[];
    if (!uniq.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true, email: true, avatarUrl: true } });
    return new Map(rows.map((u) => [u.id, u]));
  }
}
