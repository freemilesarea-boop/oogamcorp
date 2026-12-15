import { BadRequestException, Injectable } from '@nestjs/common';
import type { DatabaseProperty, Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EntityAccessService } from '../access/entity-access.service';
import { annotate, COMPUTED_TYPES, computeRows, makePlan, type Plan, type RelatedLoader, type Row } from './formula/computed';
import { cfg, fillSystem, SYSTEM_TYPES, systemValue, type PropLike } from './schema';

const escapeName = (n: string) => n.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/** 수식·롤업 계산 (조회 시 계산, 저장 시 검증·결과 타입 기록) */
@Injectable()
export class ComputedService {
  constructor(private readonly prisma: PrismaService, private readonly entityAccess: EntityAccessService) {}

  rawProps(databaseId: string, tx: Prisma.TransactionClient = this.prisma) {
    return tx.databaseProperty.findMany({ where: { databaseId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  plan(props: PropLike[]): Promise<Plan> {
    const cache = new Map<string, Promise<PropLike[]>>();
    return makePlan(props, (id) => {
      if (!cache.has(id)) cache.set(id, this.rawProps(id));
      return cache.get(id)!;
    });
  }

  /** 응답용: 계산 속성 config 에 최신 resultType / error 반영 */
  async annotateProps<P extends DatabaseProperty>(props: P[]): Promise<P[]> {
    if (!props.some((p) => COMPUTED_TYPES.includes(p.type))) return props;
    return annotate(props, await this.plan(props));
  }

  /** rows 의 cells 에 계산 값 채우기 (제자리) */
  async fill(auth: AuthContext, props: PropLike[], rows: Row[]) {
    if (!rows.length || !props.some((p) => COMPUTED_TYPES.includes(p.type))) return;
    const plan = await this.plan(props);
    await computeRows(plan, annotate(props, plan), rows, this.loader(auth));
  }

  private loader(auth: AuthContext): RelatedLoader {
    const access = new Map<string, Promise<boolean>>();
    return {
      canView: (dbId) => {
        if (!access.has(dbId)) {
          access.set(dbId, this.prisma.database.count({ where: { id: dbId, organizationId: auth.organizationId, deletedAt: null } })
            .then((n) => (n ? this.entityAccess.can(auth, 'DATABASE', dbId, 'view') : false)));
        }
        return access.get(dbId)!;
      },
      rows: async (dbId, rowIds, target) => {
        const out = new Map<string, unknown>();
        if (target.type === 'FORMULA') {
          // 대상 DB 의 수식: 대상 행 전체 셀을 읽어 그 DB 계획으로 계산 (롤업 제외)
          const tprops = (await this.rawProps(dbId)).filter((p) => p.type !== 'ROLLUP');
          const rows = await this.prisma.databaseRow.findMany({
            where: { databaseId: dbId, id: { in: rowIds }, deletedAt: null },
            select: { id: true, number: true, createdAt: true, updatedAt: true, createdById: true, updatedById: true, cells: { select: { propertyId: true, value: true } } },
          });
          const rs = rows.map(({ cells, ...r }) => ({ ...r, cells: Object.fromEntries(cells.map((c) => [c.propertyId, c.value])) as Record<string, unknown> }));
          fillSystem(tprops, rs);
          const tplan = await this.plan(tprops);
          await computeRows(tplan, annotate(tprops, tplan), rs, { ...this.loader(auth), canView: async () => false });
          rs.forEach((r) => out.set(r.id, r.cells[target.id]));
          return out;
        }
        if (SYSTEM_TYPES.includes(target.type)) {
          const metas = await this.prisma.databaseRow.findMany({
            where: { databaseId: dbId, id: { in: rowIds }, deletedAt: null },
            select: { id: true, number: true, createdAt: true, updatedAt: true, createdById: true, updatedById: true },
          });
          metas.forEach((m) => out.set(m.id, systemValue(target.type, m) ?? undefined));
          return out;
        }
        const rows = await this.prisma.databaseRow.findMany({
          where: { databaseId: dbId, id: { in: rowIds }, deletedAt: null },
          select: { id: true, cells: { where: { propertyId: target.id }, select: { value: true } } },
        });
        rows.forEach((r) => out.set(r.id, r.cells[0]?.value ?? undefined));
        return out;
      },
      userNames: async (ids) => {
        if (!ids.length) return new Map();
        const users = await this.prisma.user.findMany({ where: { id: { in: ids }, memberships: { some: { organizationId: auth.organizationId } } }, select: { id: true, name: true } });
        return new Map(users.map((u) => [u.id, u.name]));
      },
    };
  }

  /**
   * 저장 전 검증: 이 속성이 들어간 상태로 계획을 세워 오류면 400.
   * 롤업 대상 DB 는 현재 사용자가 열람할 수 있어야 한다. 결과 타입을 config 에 기록해 돌려준다.
   */
  async validate(auth: AuthContext, existing: PropLike[], candidate: PropLike): Promise<Prisma.InputJsonValue> {
    const props = [...existing.filter((p) => p.id !== candidate.id), candidate];
    const plan = await this.plan(props);
    const info = plan.info.get(candidate.id);
    if (!info) return candidate.config as Prisma.InputJsonValue;
    if (info.error) throw new BadRequestException(`${candidate.type === 'FORMULA' ? '수식' : '롤업'} 오류: ${info.error}`);
    if (info.rollup && !(await this.loader(auth).canView(info.rollup.targetDbId))) {
      throw new BadRequestException('롤업 대상 데이터베이스를 볼 수 있는 권한이 없습니다.');
    }
    const c = { ...cfg(candidate) };
    delete c.error;
    return { ...c, resultType: info.resultType } as unknown as Prisma.InputJsonValue;
  }

  /** 속성 이름 변경 시 같은 DB 수식의 prop("이전") 을 prop("새 이름") 으로 */
  async renameInFormulas(tx: Prisma.TransactionClient, databaseId: string, from: string, to: string) {
    const formulas = await tx.databaseProperty.findMany({ where: { databaseId, type: 'FORMULA' } });
    const pattern = new RegExp(`prop\\(\\s*(["'“])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(["'”])\\s*\\)`, 'g');
    for (const f of formulas) {
      const c = cfg(f);
      if (!c.expression || !pattern.test(c.expression)) continue;
      pattern.lastIndex = 0;
      await tx.databaseProperty.update({ where: { id: f.id }, data: { config: { ...c, expression: c.expression.replace(pattern, `prop("${escapeName(to)}")`) } as unknown as Prisma.InputJsonValue } });
    }
  }

  /** 속성 변경 뒤 이 DB(와 이 DB 를 롤업하는 DB) 계산 속성의 결과 타입·오류 갱신 */
  async refresh(databaseId: string) {
    const props = await this.rawProps(databaseId);
    if (!props.some((p) => COMPUTED_TYPES.includes(p.type))) return;
    const plan = await this.plan(props);
    for (const p of props) {
      const i = plan.info.get(p.id);
      if (!i) continue;
      const c = cfg(p);
      if (c.resultType === i.resultType && (c.error ?? null) === (i.error ?? null)) continue;
      const next: Record<string, unknown> = { ...c, resultType: i.resultType };
      if (i.error) next.error = i.error;
      else delete next.error;
      await this.prisma.databaseProperty.update({ where: { id: p.id }, data: { config: next as Prisma.InputJsonValue } });
    }
  }
}
