import { HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { IntegrationToken } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { sha256 } from '../../common/auth/tokens';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { CreateTokenDto } from './dto/integrations.dto';

export const TOKEN_PREFIX = 'oog_';
const TOKEN_RE = /^oog_[0-9a-f]{40}$/;
/** 같은 메시지로 응답한다 (없음·폐기·형식 오류를 구분해 알려주지 않음) */
const UNAUTHORIZED = '연동 토큰이 유효하지 않습니다.';
/** 토큰당 분당 요청 한도 */
export const RATE_LIMIT_PER_MINUTE = 60;

const META = { id: true, name: true, prefix: true, defaultSource: true, createdById: true, lastUsedAt: true, revokedAt: true, createdAt: true } as const;

/** 외부 연동 토큰: 원문은 발급 시 한 번만 돌려주고 SHA-256 해시만 저장한다 */
@Injectable()
export class IntegrationTokensService {
  private readonly hits = new Map<string, { windowStart: number; count: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  static generate(): string {
    return TOKEN_PREFIX + randomBytes(20).toString('hex');
  }

  async list(auth: AuthContext) {
    const rows = await this.prisma.integrationToken.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: { createdAt: 'desc' },
      select: { ...META, _count: { select: { reports: true } } },
    });
    const creators = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } });
    const names = new Map(creators.map((u) => [u.id, u.name]));
    return rows.map(({ _count, ...r }) => ({ ...r, createdByName: names.get(r.createdById) ?? null, reportCount: _count.reports }));
  }

  async create(auth: AuthContext, dto: CreateTokenDto) {
    const token = IntegrationTokensService.generate();
    const row = await this.prisma.integrationToken.create({
      data: {
        organizationId: auth.organizationId,
        name: dto.name,
        defaultSource: dto.defaultSource ?? null,
        tokenHash: sha256(token),
        prefix: token.slice(0, 8),
        createdById: auth.userId,
      },
      select: META,
    });
    await this.audit.forUser(auth, 'integration.token.created', { entityType: 'integration_token', entityId: row.id, metadata: { name: row.name, prefix: row.prefix } });
    return { ...row, token };
  }

  async revoke(auth: AuthContext, id: string) {
    const row = await this.prisma.integrationToken.findFirst({ where: { id, organizationId: auth.organizationId }, select: { id: true, name: true, prefix: true, revokedAt: true } });
    if (!row) throw new NotFoundException('토큰을 찾을 수 없습니다.');
    if (!row.revokedAt) {
      await this.prisma.integrationToken.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.forUser(auth, 'integration.token.revoked', { entityType: 'integration_token', entityId: id, metadata: { name: row.name, prefix: row.prefix } });
    }
    return { ok: true };
  }

  /** 요청 헤더의 토큰 원문 → 유효 토큰. 해시로만 조회하므로 원문 비교 타이밍이 노출되지 않는다 */
  async authenticate(raw: string | undefined): Promise<IntegrationToken> {
    const token = raw?.trim();
    if (!token || !TOKEN_RE.test(token)) throw new UnauthorizedException(UNAUTHORIZED);
    const row = await this.prisma.integrationToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row || row.revokedAt) throw new UnauthorizedException(UNAUTHORIZED);
    this.rateLimit(row.id);
    return row;
  }

  /** 토큰당 분당 요청 수 제한 (인스턴스 메모리 기준 — 서버리스에서는 인스턴스별로 적용된다) */
  private rateLimit(tokenId: string): void {
    const now = Date.now();
    const cur = this.hits.get(tokenId);
    if (!cur || now - cur.windowStart >= 60_000) {
      this.hits.set(tokenId, { windowStart: now, count: 1 });
      if (this.hits.size > 1000) for (const [k, v] of this.hits) if (now - v.windowStart >= 60_000) this.hits.delete(k);
      return;
    }
    cur.count += 1;
    if (cur.count > RATE_LIMIT_PER_MINUTE) {
      throw new HttpException('요청이 너무 많습니다. 잠시 후 다시 시도하세요.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
