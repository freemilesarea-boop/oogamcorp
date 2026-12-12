import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * 통합 검색 순위·후보 조회 공통 도구.
 *
 * 일치 조건은 모두 `컬럼 ILIKE '%검색어%'` 이다. pg_trgm GIN 인덱스(gin_trgm_ops)가 있으면 3자 이상 검색어는
 * 인덱스로 가속되고, 1~2자 검색어(한국어 두 글자 이름 등)는 트라이그램을 만들 수 없어 순차 비교로 처리된다 — 결과는 같다.
 * 연산자 클래스·인덱스 사용에는 확장 함수 이름 해석이 필요 없으므로 앱 연결의 search_path 와 무관하게 동작한다.
 *
 * 점수(높을수록 먼저):
 *  - 대표 필드(제목·이름): 완전 일치 1000 > 앞부분 일치 600 > 단어 시작 일치 400 > 포함 300
 *  - 보조 필드(본문·이메일 등): 앞부분 일치 120 > 포함 80 (가장 높은 것 하나)
 *  - pg_trgm word_similarity(검색어, 대표 필드) × 100 (확장 함수를 쓸 수 있을 때만)
 *  - 최신성: 50 / (1 + 경과 일수 / 30)
 */

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export interface Patterns {
  q: string;
  prefix: string;
  word: string;
  contains: string;
  /** 숫자·하이픈만으로 된 검색어(사업자번호·전화번호)의 숫자열 — 3자리 이상일 때만 */
  digits: string | null;
}

export function patterns(q: string): Patterns {
  const e = escapeLike(q);
  const d = q.replace(/[\s-]/g, '');
  return { q, prefix: `${e}%`, word: `% ${e}%`, contains: `%${e}%`, digits: /^\d{3,20}$/.test(d) ? d : null };
}

export interface RankSpec {
  /** FROM 절 (내부 상수만 — 사용자 입력 금지) */
  from: Prisma.Sql;
  /** 결과 id 컬럼 */
  id: Prisma.Sql;
  /** 조직·삭제 여부 등 고정 조건 */
  where: Prisma.Sql;
  /** 대표 필드 */
  primary: Prisma.Sql;
  /** 보조 필드 */
  secondary?: Prisma.Sql[];
  /** 숫자만 비교할 필드 (사업자번호·전화번호 — 하이픈 무시) */
  digitFields?: Prisma.Sql[];
  /** 최신성 기준 시각 (없으면 최신성 점수 없음) */
  recency?: Prisma.Sql;
  /** 동점일 때 정렬 (기본: 최신성 → id) */
  tieBreak?: Prisma.Sql;
}

/** pg_trgm 확장이 설치된 스키마 (word_similarity 를 스키마 지정으로 호출하기 위함). 없거나 권한이 없으면 null */
let trgmSchemaPromise: Promise<string | null> | null = null;

export function trgmSchema(prisma: PrismaService): Promise<string | null> {
  trgmSchemaPromise ??= (async () => {
    try {
      const rows = await prisma.$queryRaw<{ schema: string }[]>`
        SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'`;
      const schema = rows[0]?.schema;
      if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) return null;
      // USAGE 권한까지 확인 (없으면 순위 보정 없이 동작)
      await prisma.$queryRawUnsafe(`SELECT "${schema}".word_similarity('a', 'b')`);
      return schema;
    } catch {
      return null;
    }
  })();
  return trgmSchemaPromise;
}

/** 테스트용: 확장 감지 결과 초기화 */
export function resetTrgmSchemaCache() {
  trgmSchemaPromise = null;
}

function anyIlike(fields: Prisma.Sql[], pattern: string): Prisma.Sql {
  return Prisma.join(fields.map((f) => Prisma.sql`${f} ILIKE ${pattern}`), ' OR ');
}

function digitsMatch(spec: RankSpec, p: Patterns): Prisma.Sql | null {
  if (!p.digits || !spec.digitFields?.length) return null;
  const like = `%${p.digits}%`;
  return Prisma.join(spec.digitFields.map((f) => Prisma.sql`regexp_replace(coalesce(${f}, ''), '[^0-9]', '', 'g') LIKE ${like}`), ' OR ');
}

export function matchSql(spec: RankSpec, p: Patterns): Prisma.Sql {
  const parts: Prisma.Sql[] = [anyIlike([spec.primary, ...(spec.secondary ?? [])], p.contains)];
  const d = digitsMatch(spec, p);
  if (d) parts.push(d);
  return Prisma.join(parts, ' OR ');
}

export function scoreSql(spec: RankSpec, p: Patterns, trgm: string | null): Prisma.Sql {
  const P = spec.primary;
  const primary = Prisma.sql`(CASE WHEN lower(${P}) = lower(${p.q}) THEN 1000 WHEN ${P} ILIKE ${p.prefix} THEN 600 WHEN ${P} ILIKE ${p.word} THEN 400 WHEN ${P} ILIKE ${p.contains} THEN 300 ELSE 0 END)`;
  const sec = spec.secondary?.length
    ? Prisma.sql`(CASE WHEN ${anyIlike(spec.secondary, p.prefix)} THEN 120 WHEN ${anyIlike(spec.secondary, p.contains)} THEN 80 ELSE 0 END)`
    : Prisma.sql`0`;
  const d = digitsMatch(spec, p);
  const digits = d ? Prisma.sql`(CASE WHEN ${d} THEN 150 ELSE 0 END)` : Prisma.sql`0`;
  const sim = trgm ? Prisma.sql`(coalesce(${Prisma.raw(`"${trgm}"`)}.word_similarity(${p.q}, ${P}), 0) * 100)` : Prisma.sql`0`;
  const recent = spec.recency
    ? Prisma.sql`(50.0 / (1 + GREATEST(EXTRACT(EPOCH FROM (now() - ${spec.recency})), 0) / 2592000.0))`
    : Prisma.sql`0`;
  return Prisma.sql`(${primary} + ${sec} + ${digits} + ${sim} + ${recent})`;
}

/** 점수순 후보 조회 SQL (EXPLAIN 테스트에서도 사용) */
export function rankedSql(spec: RankSpec, p: Patterns, trgm: string | null, limit: number, offset: number): Prisma.Sql {
  const tie = spec.tieBreak ?? (spec.recency ? Prisma.sql`${spec.recency} DESC NULLS LAST, ${spec.id}` : spec.id);
  return Prisma.sql`
    SELECT ${spec.id} AS id
    FROM ${spec.from}
    WHERE ${spec.where} AND (${matchSql(spec, p)})
    ORDER BY ${scoreSql(spec, p, trgm)} DESC, ${tie}
    LIMIT ${limit} OFFSET ${offset}`;
}

/** 점수순 후보 id (limit/offset 창 단위) */
export async function rankedIds(prisma: PrismaService, spec: RankSpec, p: Patterns, trgm: string | null, limit: number, offset: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(rankedSql(spec, p, trgm, limit, offset));
  return rows.map((r) => r.id);
}

export interface RankedPage<T> {
  items: T[];
  hasMore: boolean;
}

const MAX_ROUNDS = 5;

/**
 * 점수순 후보를 창 단위로 가져와 권한 필터(load → accept)를 통과한 것만 순서대로 모은다.
 * - load: 후보 id 묶음 중 열람 가능한 것만 (Prisma WHERE 로 권한 조건 적용)
 * - accept: 필요할 때만 순서대로 호출되는 최종 판정 (문서 상속 제한·파일 연결 대상 등 건별 검사)
 * 권한 때문에 걸러지는 비율이 아주 높으면 최대 5개 창까지만 살펴본다.
 */
export async function collectRanked<T>(
  fetch: (limit: number, offset: number) => Promise<string[]>,
  load: (ids: string[]) => Promise<Map<string, T>>,
  offset: number,
  take: number,
  accept?: (item: T) => Promise<boolean>,
): Promise<RankedPage<T>> {
  const need = offset + take + 1;
  const window = Math.min(Math.max(need * 2, 40), 400);
  const out: T[] = [];
  let pos = 0;
  for (let round = 0; round < MAX_ROUNDS && out.length < need; round++) {
    const ids = await fetch(window, pos);
    if (!ids.length) break;
    const visible = await load(ids);
    for (const id of ids) {
      const v = visible.get(id);
      if (v === undefined) continue;
      if (accept && !(await accept(v))) continue;
      out.push(v);
      if (out.length >= need) break;
    }
    if (ids.length < window) break;
    pos += window;
  }
  return { items: out.slice(offset, offset + take), hasMore: out.length > offset + take };
}
