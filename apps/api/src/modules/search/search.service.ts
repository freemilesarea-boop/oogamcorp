import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type EntityType } from '@prisma/client';
import type { PermissionKey } from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { EntityAccessService } from '../access/entity-access.service';
import { collectRanked, patterns, rankedIds, trgmSchema, type Patterns, type RankSpec, type RankedPage } from './ranking';
import { grantedIds, projectVisibleWhere, taskVisibleWhere } from './visibility';
import { objectiveVisibleWhere } from '../goals/goals-access';
import { surveyAudienceWhere } from '../surveys/survey-visibility';

/** 결과 그룹 순서 = 이 배열 순서 */
export const SEARCH_TYPES = [
  'pages', 'tasks', 'projects', 'clients', 'contracts', 'contacts', 'employees', 'announcements', 'files', 'reports', 'databases', 'rows',
  'goals',
  'resources',
  'surveys',
  'assets',
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
export const SEARCH_LABELS: Record<SearchType, string> = {
  pages: '문서', tasks: '업무', projects: '프로젝트', clients: '거래처', contracts: '계약', contacts: '거래처 담당자', employees: '직원',
  announcements: '공지', files: '파일', reports: '받은 리포트', databases: '데이터베이스', rows: '데이터베이스 항목',
  goals: '목표',
  resources: '회의실·장비',
  surveys: '설문',
  assets: '자산',
};

export interface SearchHit { type: SearchType; id: string; title: string; snippet: string | null; href: string; meta?: string | null; updatedAt?: Date | null }
export interface SearchGroup { type: SearchType; label: string; items: SearchHit[]; offset: number; hasMore: boolean }

const TASK_STATUS: Record<string, string> = { TODO: '할 일', IN_PROGRESS: '진행 중', REVIEW: '검토', DONE: '완료' };
const PROJECT_STATUS: Record<string, string> = { PLANNING: '계획', ACTIVE: '진행 중', ON_HOLD: '보류', COMPLETED: '완료', CANCELLED: '취소' };
const CLIENT_KIND: Record<string, string> = { STORE: '매장', FRANCHISE_HQ: '가맹본사', PARTNER: '파트너', VENDOR: '공급처', INDIVIDUAL: '개인', OTHER: '기타' };
const CLIENT_STATUS: Record<string, string> = { LEAD: '잠재', ACTIVE: '거래 중', PAUSED: '일시 중단', ENDED: '거래 종료' };
const CONTRACT_STATUS: Record<string, string> = { DRAFT: '작성 중', ACTIVE: '진행 중', EXPIRED: '만료', TERMINATED: '해지' };
const ASSET_STATUS: Record<string, string> = { IN_STOCK: '재고', ASSIGNED: '지급 중', IN_REPAIR: '수리 중', LOST: '분실', DISPOSED: '폐기' };
const REPORT_STATUS: Record<string, string> = { NEW: '신규', ACKNOWLEDGED: '확인함', IN_PROGRESS: '처리 중', RESOLVED: '해결', IGNORED: '무시' };
const OBJECTIVE_LEVEL: Record<string, string> = { COMPANY: '회사 목표', TEAM: '팀 목표', PERSONAL: '개인 목표' };

/** 일치 위치 주변 문맥 발췌 */
export function snippet(text: string | null | undefined, q: string, radius = 60): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return flat.length > radius * 2 ? `${flat.slice(0, radius * 2)}…` : flat || null;
  const start = Math.max(0, i - radius);
  const end = Math.min(flat.length, i + q.length + radius);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const join = (parts: (string | null | undefined)[], sep = ' · ') => parts.filter(Boolean).join(sep) || null;
const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
const uuidList = (ids: string[]) => Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));

/** 거래처 후보 조회 조건 (EXPLAIN 인덱스 테스트에서도 사용) */
export function clientsSpec(organizationId: string): RankSpec {
  return {
    from: Prisma.sql`clients t`, id: Prisma.sql`t.id`,
    where: Prisma.sql`t."organizationId" = ${organizationId}::uuid AND t."deletedAt" IS NULL`,
    primary: Prisma.sql`t.name`,
    secondary: [Prisma.sql`t.representative`, Prisma.sql`t."businessNumber"`, Prisma.sql`t.email`, Prisma.sql`t.phone`],
    digitFields: [Prisma.sql`t."businessNumber"`, Prisma.sql`t.phone`], recency: Prisma.sql`t."updatedAt"`,
  };
}

interface Ctx { auth: AuthContext; q: string; p: Patterns; trgm: string | null; take: number; offset: number }

/**
 * 권한 인지 통합 검색 (PostgreSQL ILIKE + pg_trgm GIN 인덱스, 점수 정렬).
 * - 유형별 쿼리는 병렬 실행하고, 각 유형은 해당 모듈의 목록 API 와 같은 열람 규칙을 적용한다.
 *   (문서는 상위 문서 제한 상속까지 EntityAccessService.pageLevel() 로, 파일은 연결 대상 열람 권한으로 건별 재검증)
 * - 꺼진 모듈(DISABLED_PERMISSION_PREFIXES, 백오피스 미사용 배포의 crm.* 등)은 세션 권한에서 이미 빠지지만 여기서도 한 번 더 막는다.
 * - 계약 금액·민감 인사정보는 검색 대상·응답에 포함하지 않는다.
 * - 페이지 나누기: offset/limit 은 유형별로 적용되고 그룹마다 hasMore 를 돌려준다.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entityAccess: EntityAccessService,
  ) {}

  private can(auth: AuthContext, perm: PermissionKey): boolean {
    if (!auth.permissions.has(perm)) return false;
    return !loadConfig().disabledPermissionPrefixes.some((d) => perm.startsWith(d));
  }

  async search(auth: AuthContext, rawQ: string, typesParam?: string, limit = 8, offset = 0) {
    const q = (rawQ ?? '').trim().replace(/\s+/g, ' ');
    if (q.length < 2) throw new BadRequestException('검색어는 2자 이상 입력하세요.');
    if (q.length > 100) throw new BadRequestException('검색어는 100자 이하여야 합니다.');
    const requested = typesParam ? typesParam.split(',').map((t) => t.trim()).filter(Boolean) : [...SEARCH_TYPES];
    const invalid = requested.filter((t) => !(SEARCH_TYPES as readonly string[]).includes(t));
    if (invalid.length) throw new BadRequestException(`지원하지 않는 검색 유형: ${invalid.join(', ')}`);
    const types = new Set(requested as SearchType[]);
    const ctx: Ctx = {
      auth, q, p: patterns(q), trgm: await trgmSchema(this.prisma),
      take: Math.min(Math.max(limit, 1), 50), offset: Math.min(Math.max(offset, 0), 500),
    };

    const runners: Record<SearchType, (c: Ctx) => Promise<RankedPage<SearchHit>>> = {
      pages: (c) => this.pages(c),
      tasks: (c) => this.tasks(c),
      projects: (c) => this.projects(c),
      clients: (c) => this.clients(c),
      contracts: (c) => this.contracts(c),
      contacts: (c) => this.contacts(c),
      employees: (c) => this.employees(c),
      announcements: (c) => this.announcements(c),
      files: (c) => this.files(c),
      reports: (c) => this.reports(c),
      databases: (c) => this.databases(c),
      rows: (c) => this.rows(c),
      goals: (c) => this.goals(c),
      resources: (c) => this.resources(c),
      surveys: (c) => this.surveys(c),
      assets: (c) => this.assets(c),
    };
    const groups: SearchGroup[] = await Promise.all(
      SEARCH_TYPES.filter((t) => types.has(t)).map(async (type) => {
        const r = await runners[type](ctx);
        return { type, label: SEARCH_LABELS[type], items: r.items, offset: ctx.offset, hasMore: r.hasMore };
      }),
    );
    const nonEmpty = groups.filter((g) => g.items.length > 0);
    return { q, total: nonEmpty.reduce((n, g) => n + g.items.length, 0), groups: nonEmpty };
  }

  /** 점수순 후보 → 권한 필터 → 결과 변환 */
  private run<T extends { id: string }>(
    c: Ctx,
    spec: RankSpec,
    load: (ids: string[]) => Promise<T[]>,
    toHit: (row: T) => SearchHit,
    accept?: (row: T) => Promise<boolean>,
  ): Promise<RankedPage<SearchHit>> {
    return collectRanked(
      (limit, offset) => rankedIds(this.prisma, spec, c.p, c.trgm, limit, offset),
      async (ids) => byId(await load(ids)),
      c.offset,
      c.take,
      accept,
    ).then((r) => ({ items: r.items.map(toHit), hasMore: r.hasMore }));
  }

  private orgWhere(c: Ctx, alias = 't', softDelete = true) {
    const a = Prisma.raw(alias);
    return softDelete
      ? Prisma.sql`${a}."organizationId" = ${c.auth.organizationId}::uuid AND ${a}."deletedAt" IS NULL`
      : Prisma.sql`${a}."organizationId" = ${c.auth.organizationId}::uuid`;
  }

  // ───────────── 문서 ─────────────
  private async pages(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'docs.read')) return { items: [], hasMore: false };
    const granted = await grantedIds(this.prisma, auth, 'PAGE');
    return this.run(
      c,
      // 데이터베이스 행 본문 페이지는 '데이터베이스 항목'에서 데이터베이스 권한으로 검색한다
      { from: Prisma.sql`pages t`, id: Prisma.sql`t.id`, where: Prisma.sql`${this.orgWhere(c)} AND t."databaseRowId" IS NULL`, primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t."contentText"`], recency: Prisma.sql`t."updatedAt"` },
      (ids) =>
        this.prisma.page.findMany({
          where: {
            id: { in: ids },
            organizationId: auth.organizationId,
            deletedAt: null,
            ...(auth.permissions.has('docs.manage')
              ? {}
              : {
                  OR: [
                    { createdById: auth.userId },
                    { visibility: 'WORKSPACE', workspace: { members: { some: { userId: auth.userId } } } },
                    ...(granted.length ? [{ id: { in: granted } }] : []),
                  ],
                }),
          },
          select: { id: true, organizationId: true, workspaceId: true, createdById: true, visibility: true, parentId: true, title: true, icon: true, contentText: true, updatedAt: true },
        }),
      (p) => ({
        type: 'pages', id: p.id, title: `${p.icon ? `${p.icon} ` : ''}${p.title || '제목 없음'}`,
        snippet: snippet(p.contentText, c.q), href: `/admin/docs/${p.id}`, updatedAt: p.updatedAt,
      }),
      // 상속 규칙까지 포함한 최종 판정 (WHERE 는 후보 축소용)
      async (p) => !!(await this.entityAccess.pageLevel(auth, p)),
    );
  }

  // ───────────── 프로젝트·업무 ─────────────
  private async projects(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'projects.read')) return { items: [], hasMore: false };
    const visible = projectVisibleWhere(auth, await grantedIds(this.prisma, auth, 'PROJECT'));
    return this.run(
      c,
      { from: Prisma.sql`projects t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.name`, secondary: [Prisma.sql`t.key`, Prisma.sql`t.description`], recency: Prisma.sql`t."updatedAt"` },
      (ids) => this.prisma.project.findMany({ where: { AND: [visible, { id: { in: ids } }] }, select: { id: true, key: true, name: true, description: true, status: true, updatedAt: true } }),
      (p) => ({ type: 'projects', id: p.id, title: `[${p.key}] ${p.name}`, snippet: snippet(p.description, c.q), href: `/admin/projects/${p.id}`, meta: PROJECT_STATUS[p.status] ?? p.status, updatedAt: p.updatedAt }),
    );
  }

  private async tasks(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'projects.read')) return { items: [], hasMore: false };
    const visible = taskVisibleWhere(auth, await grantedIds(this.prisma, auth, 'PROJECT'));
    return this.run(
      c,
      { from: Prisma.sql`tasks t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t.description`], recency: Prisma.sql`t."updatedAt"` },
      (ids) =>
        this.prisma.task.findMany({
          where: { AND: [visible, { id: { in: ids } }] },
          select: { id: true, title: true, description: true, status: true, projectId: true, project: { select: { key: true, name: true } }, updatedAt: true },
        }),
      (t) => ({
        type: 'tasks', id: t.id, title: t.title, snippet: snippet(t.description, c.q),
        href: t.projectId ? `/admin/projects/${t.projectId}?task=${t.id}` : `/admin/my-tasks?task=${t.id}`,
        meta: join([t.project?.key, TASK_STATUS[t.status] ?? t.status]), updatedAt: t.updatedAt,
      }),
    );
  }

  // ───────────── 거래처·계약 (crm.read) ─────────────
  private async clients(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'crm.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      clientsSpec(c.auth.organizationId),
      (ids) =>
        this.prisma.client.findMany({
          where: { id: { in: ids }, organizationId: c.auth.organizationId, deletedAt: null },
          select: { id: true, name: true, kind: true, status: true, representative: true, businessNumber: true, phone: true, email: true, updatedAt: true },
        }),
      (r) => ({
        type: 'clients', id: r.id, title: r.name,
        snippet: join([r.representative ? `대표 ${r.representative}` : null, r.businessNumber, r.phone, r.email]),
        meta: join([CLIENT_KIND[r.kind], CLIENT_STATUS[r.status]]), href: `/admin/crm/${r.id}`, updatedAt: r.updatedAt,
      }),
    );
  }

  private async contacts(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'crm.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      {
        from: Prisma.sql`client_contacts t JOIN clients cl ON cl.id = t."clientId"`, id: Prisma.sql`t.id`, where: this.orgWhere(c, 'cl'),
        primary: Prisma.sql`t.name`, secondary: [Prisma.sql`t.email`, Prisma.sql`t.phone`, Prisma.sql`t.title`],
        digitFields: [Prisma.sql`t.phone`], recency: Prisma.sql`t."updatedAt"`,
      },
      (ids) =>
        this.prisma.clientContact.findMany({
          where: { id: { in: ids }, client: { organizationId: c.auth.organizationId, deletedAt: null } },
          select: { id: true, name: true, title: true, phone: true, email: true, updatedAt: true, client: { select: { id: true, name: true } } },
        }),
      (r) => ({
        type: 'contacts', id: r.id, title: r.name, snippet: join([r.title, r.phone, r.email]), meta: r.client.name,
        href: `/admin/crm/${r.client.id}`, updatedAt: r.updatedAt,
      }),
    );
  }

  /** 계약: 제목·번호·거래처명. 금액은 권한과 무관하게 검색 결과에 포함하지 않는다. */
  private async contracts(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'crm.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      {
        from: Prisma.sql`contracts t JOIN clients cl ON cl.id = t."clientId"`, id: Prisma.sql`t.id`,
        where: Prisma.sql`${this.orgWhere(c)} AND cl."deletedAt" IS NULL`,
        primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t.number`, Prisma.sql`cl.name`], recency: Prisma.sql`t."updatedAt"`,
      },
      (ids) =>
        this.prisma.contract.findMany({
          where: { id: { in: ids }, organizationId: c.auth.organizationId, deletedAt: null, client: { deletedAt: null } },
          select: { id: true, title: true, number: true, status: true, startDate: true, endDate: true, updatedAt: true, client: { select: { name: true } } },
        }),
      (r) => ({
        type: 'contracts', id: r.id, title: r.title,
        snippet: join([r.client.name, r.number, r.endDate ? `${ymd(r.startDate)} ~ ${ymd(r.endDate)}` : `${ymd(r.startDate)} ~`]),
        meta: CONTRACT_STATUS[r.status] ?? r.status, href: `/admin/crm/contracts/${r.id}`, updatedAt: r.updatedAt,
      }),
    );
  }

  // ───────────── 직원 (디렉터리 공개 필드만) ─────────────
  /** 직원: 이름·이메일·직책·부서만 (연락처·인사 민감정보는 검색하지 않음) */
  private async employees(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'employees.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      {
        from: Prisma.sql`memberships m JOIN users u ON u.id = m."userId" LEFT JOIN departments d ON d.id = m."departmentId"`,
        id: Prisma.sql`u.id`,
        where: Prisma.sql`m."organizationId" = ${c.auth.organizationId}::uuid AND m."employmentStatus" <> 'RESIGNED' AND u."deletedAt" IS NULL AND u.status <> 'DISABLED'`,
        primary: Prisma.sql`u.name`, secondary: [Prisma.sql`u.email`, Prisma.sql`m.title`, Prisma.sql`d.name`],
        tieBreak: Prisma.sql`u.name, u.id`,
      },
      async (ids) =>
        (
          await this.prisma.membership.findMany({
            where: { organizationId: c.auth.organizationId, userId: { in: ids }, employmentStatus: { not: 'RESIGNED' }, user: { deletedAt: null, status: { not: 'DISABLED' } } },
            select: { title: true, department: { select: { name: true } }, user: { select: { id: true, name: true, email: true } } },
          })
        ).map((m) => ({ id: m.user.id, ...m })),
      (m) => ({
        type: 'employees', id: m.user.id, title: m.user.name, snippet: m.user.email,
        meta: join([m.department?.name, m.title]), href: `/admin/employees?user=${m.user.id}`,
      }),
    );
  }

  // ───────────── 공지 ─────────────
  /** 공지: 전사 공지, 내 부서 공지, 열람 가능한 프로젝트 공지, 내가 작성한 공지 */
  private async announcements(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'announcements.read')) return { items: [], hasMore: false };
    const visibleProjects = this.can(auth, 'projects.read')
      ? (await this.prisma.project.findMany({ where: projectVisibleWhere(auth, await grantedIds(this.prisma, auth, 'PROJECT')), select: { id: true } })).map((p) => p.id)
      : [];
    return this.run(
      c,
      { from: Prisma.sql`announcements t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t.body`], recency: Prisma.sql`t."publishedAt"` },
      (ids) =>
        this.prisma.announcement.findMany({
          where: {
            id: { in: ids },
            organizationId: auth.organizationId,
            deletedAt: null,
            AND: [
              { OR: [{ publishedAt: { lte: new Date() } }, { authorId: auth.userId }] },
              {
                OR: [
                  { scope: 'COMPANY' },
                  { authorId: auth.userId },
                  ...(auth.departmentId ? [{ scope: 'DEPARTMENT' as const, departmentId: auth.departmentId }] : []),
                  ...(visibleProjects.length ? [{ scope: 'PROJECT' as const, projectId: { in: visibleProjects } }] : []),
                ],
              },
            ],
          },
          select: { id: true, title: true, body: true, publishedAt: true, updatedAt: true },
        }),
      (a) => ({ type: 'announcements', id: a.id, title: a.title, snippet: snippet(a.body, c.q), href: `/admin/announcements?id=${a.id}`, meta: ymd(a.publishedAt), updatedAt: a.updatedAt }),
    );
  }

  // ───────────── 파일 ─────────────
  /** 파일: files.read + (업로더 본인 또는 연결 대상 열람 가능) — FilesService.canView 와 같은 규칙 */
  private async files(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'files.read')) return { items: [], hasMore: false };
    const page = await this.run(
      c,
      { from: Prisma.sql`files t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t."originalName"`, recency: Prisma.sql`t."createdAt"` },
      (ids) =>
        this.prisma.file.findMany({
          where: { id: { in: ids }, organizationId: auth.organizationId, deletedAt: null },
          select: { id: true, originalName: true, size: true, targetType: true, targetId: true, uploadedById: true, createdAt: true, updatedAt: true },
        }),
      (f) => ({
        type: 'files', id: f.id, title: f.originalName, snippet: null, meta: join([f.targetType ? TARGET_LABEL[f.targetType] ?? null : '내 파일', formatSize(f.size)]),
        href: f.targetType && f.targetId ? `target:${f.targetType}:${f.targetId}` : `/api/v1/files/${f.id}/download`, updatedAt: f.updatedAt,
      }),
      async (f) => f.uploadedById === auth.userId || (!!f.targetType && !!f.targetId && (await this.entityAccess.can(auth, f.targetType, f.targetId, 'view'))),
    );
    return { items: await this.resolveFileTargets(page.items), hasMore: page.hasMore };
  }

  /** 파일 연결 대상의 화면 경로 (업무·데이터베이스 행은 상위 id 조회 필요) */
  private async resolveFileTargets(hits: SearchHit[]): Promise<SearchHit[]> {
    const parse = (h: SearchHit) => (h.href.startsWith('target:') ? (h.href.split(':') as [string, EntityType, string]) : null);
    const taskIds = hits.map(parse).filter((x) => x?.[1] === 'TASK').map((x) => x![2]);
    const rowIds = hits.map(parse).filter((x) => x?.[1] === 'DATABASE_ROW').map((x) => x![2]);
    const [tasks, rows] = await Promise.all([
      taskIds.length ? this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, projectId: true } }) : [],
      rowIds.length ? this.prisma.databaseRow.findMany({ where: { id: { in: rowIds } }, select: { id: true, databaseId: true } }) : [],
    ]);
    const taskMap = byId(tasks);
    const rowMap = byId(rows);
    return hits.map((h) => {
      const t = parse(h);
      if (!t) return h;
      const [, type, id] = t;
      const download = `/api/v1/files/${h.id}/download`;
      const href = (() => {
        switch (type) {
          case 'PAGE': return `/admin/docs/${id}`;
          case 'PROJECT': return `/admin/projects/${id}`;
          case 'TASK': {
            const pid = taskMap.get(id)?.projectId;
            return pid ? `/admin/projects/${pid}?task=${id}` : `/admin/my-tasks?task=${id}`;
          }
          case 'DATABASE': return `/admin/databases/${id}`;
          case 'DATABASE_ROW': {
            const dbId = rowMap.get(id)?.databaseId;
            return dbId ? `/admin/databases/${dbId}?row=${id}` : download;
          }
          case 'ANNOUNCEMENT': return `/admin/announcements?id=${id}`;
          case 'CONTRACT': return `/admin/crm/contracts/${id}`;
          case 'ASSET': return `/admin/assets/${id}`;
          case 'WORK_REPORT': return `/admin/work-reports/${id}`;
          case 'MEETING_NOTE': return `/admin/meetings/${id}`;
          case 'EVENT': return `/admin/calendar?event=${id}`;
          default: return download;
        }
      })();
      return { ...h, href };
    });
  }

  // ───────────── 받은 리포트 (reports.read) ─────────────
  private async reports(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'reports.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      { from: Prisma.sql`inbound_reports t`, id: Prisma.sql`t.id`, where: this.orgWhere(c, 't', false), primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t.body`], recency: Prisma.sql`t."createdAt"` },
      (ids) =>
        this.prisma.inboundReport.findMany({
          where: { id: { in: ids }, organizationId: c.auth.organizationId },
          select: { id: true, title: true, body: true, source: true, status: true, createdAt: true },
        }),
      (r) => ({
        type: 'reports', id: r.id, title: r.title, snippet: snippet(r.body, c.q), meta: join([r.source, REPORT_STATUS[r.status] ?? r.status]),
        href: `/admin/reports?id=${r.id}`, updatedAt: r.createdAt,
      }),
    );
  }

  // ───────────── 데이터베이스 ─────────────
  private async visibleDatabaseWhere(auth: AuthContext): Promise<Prisma.DatabaseWhereInput> {
    const [granted, hidden] = await Promise.all([grantedIds(this.prisma, auth, 'DATABASE'), this.entityAccess.hiddenDatabaseIds(auth)]);
    return {
      organizationId: auth.organizationId,
      deletedAt: null,
      OR: [{ workspace: { members: { some: { userId: auth.userId } } } }, ...(granted.length ? [{ id: { in: granted } }] : [])],
      // 소속 문서(비공개·제한)를 볼 수 없는 데이터베이스 제외
      ...(hidden.length ? { id: { notIn: hidden } } : {}),
    };
  }

  private async databases(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'databases.read')) return { items: [], hasMore: false };
    const visible = await this.visibleDatabaseWhere(c.auth);
    return this.run(
      c,
      { from: Prisma.sql`databases t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.name`, secondary: [Prisma.sql`t.description`], recency: Prisma.sql`t."updatedAt"` },
      (ids) => this.prisma.database.findMany({ where: { AND: [visible, { id: { in: ids } }] }, select: { id: true, name: true, icon: true, description: true, updatedAt: true } }),
      (d) => ({ type: 'databases', id: d.id, title: `${d.icon ? `${d.icon} ` : ''}${d.name}`, snippet: snippet(d.description, c.q), href: `/admin/databases/${d.id}`, updatedAt: d.updatedAt }),
    );
  }

  /** 데이터베이스 행: 제목(TITLE) 셀 + 행 본문 페이지 텍스트 — 열람 가능한 데이터베이스만 SQL 에서 거른다 */
  private async rows(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'databases.read')) return { items: [], hasMore: false };
    const dbs = await this.prisma.database.findMany({ where: await this.visibleDatabaseWhere(c.auth), select: { id: true, name: true }, take: 2000 });
    if (!dbs.length) return { items: [], hasMore: false };
    const names = new Map(dbs.map((d) => [d.id, d.name]));
    const titleExpr = Prisma.sql`(cell.value #>> '{}')`;
    const from = Prisma.sql`database_rows r
      LEFT JOIN database_properties prop ON prop."databaseId" = r."databaseId" AND prop.type = 'TITLE'
      LEFT JOIN database_cells cell ON cell."rowId" = r.id AND cell."propertyId" = prop.id
      LEFT JOIN pages pg ON pg."databaseRowId" = r.id AND pg."deletedAt" IS NULL`;
    return this.run(
      c,
      {
        from,
        id: Prisma.sql`r.id`,
        where: Prisma.sql`r."databaseId" IN (${uuidList(dbs.map((d) => d.id))}) AND r."deletedAt" IS NULL`,
        primary: titleExpr, secondary: [Prisma.sql`pg."contentText"`], recency: Prisma.sql`r."updatedAt"`,
      },
      async (ids) => {
        const rows = await this.prisma.$queryRaw<{ id: string; databaseId: string; title: string | null; body: string | null; updatedAt: Date }[]>`
          SELECT r.id, r."databaseId", ${titleExpr} AS title, pg."contentText" AS body, r."updatedAt"
          FROM ${from}
          WHERE r.id IN (${uuidList(ids)}) AND r."deletedAt" IS NULL`;
        return rows;
      },
      (h) => ({
        type: 'rows', id: h.id, title: h.title || '제목 없음', snippet: h.body ? snippet(h.body, c.q) : null, meta: names.get(h.databaseId) ?? null,
        href: `/admin/databases/${h.databaseId}?row=${h.id}`, updatedAt: h.updatedAt,
      }),
    );
  }

  // ───────────── 목표 (goals.read · 공개 범위: GoalsService 와 같은 objectiveVisibleWhere) ─────────────
  private async goals(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'goals.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      { from: Prisma.sql`objectives t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.title`, secondary: [Prisma.sql`t.description`], recency: Prisma.sql`t."updatedAt"` },
      (ids) =>
        this.prisma.objective.findMany({
          where: { AND: [objectiveVisibleWhere(auth), { id: { in: ids } }] },
          select: { id: true, title: true, description: true, level: true, updatedAt: true, cycle: { select: { name: true } } },
        }),
      (o) => ({
        type: 'goals', id: o.id, title: o.title, snippet: snippet(o.description, c.q), href: `/admin/goals/${o.id}`,
        meta: join([o.cycle.name, OBJECTIVE_LEVEL[o.level] ?? o.level]), updatedAt: o.updatedAt,
      }),
    );
  }

  // ───────────── 회의실·장비 (예약 자원, reservations.read — 사용 중인 자원만) ─────────────
  private async resources(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'reservations.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      {
        from: Prisma.sql`reservation_resources t`, id: Prisma.sql`t.id`,
        where: Prisma.sql`t."organizationId" = ${c.auth.organizationId}::uuid AND t.active = true`,
        primary: Prisma.sql`t.name`, secondary: [Prisma.sql`t.location`, Prisma.sql`t.description`], recency: Prisma.sql`t."updatedAt"`,
      },
      (ids) =>
        this.prisma.reservationResource.findMany({
          where: { id: { in: ids }, organizationId: c.auth.organizationId, active: true },
          select: { id: true, name: true, type: true, location: true, capacity: true, description: true, updatedAt: true },
        }),
      (r) => ({
        type: 'resources', id: r.id, title: r.name, snippet: snippet(r.description, c.q),
        meta: join([RESOURCE_TYPE[r.type] ?? r.type, r.location, r.capacity ? `${r.capacity}명` : null]),
        href: `/admin/reservations?resource=${r.id}`, updatedAt: r.updatedAt,
      }),
    );
  }

  // ───────────── 설문 (11단계) ─────────────
  /** 설문: 내가 대상인 진행 중·마감 설문 + 내가 만든 설문(초안 포함). 공지 투표는 공지 검색으로 찾는다 */
  private async surveys(c: Ctx): Promise<RankedPage<SearchHit>> {
    const { auth } = c;
    if (!this.can(auth, 'surveys.read')) return { items: [], hasMore: false };
    const STATUS: Record<string, string> = { DRAFT: '작성 중', OPEN: '진행 중', CLOSED: '마감' };
    return this.run(
      c,
      { from: Prisma.sql`surveys t`, id: Prisma.sql`t.id`, where: this.orgWhere(c), primary: Prisma.sql`t.title`, recency: Prisma.sql`t."updatedAt"` },
      (ids) =>
        this.prisma.survey.findMany({
          where: { id: { in: ids }, kind: 'SURVEY', OR: [surveyAudienceWhere(auth), { organizationId: auth.organizationId, deletedAt: null, authorId: auth.userId }] },
          select: { id: true, title: true, description: true, status: true, closesAt: true, updatedAt: true },
        }),
      (s) => ({
        type: 'surveys', id: s.id, title: s.title, snippet: snippet(s.description, c.q),
        href: `/admin/surveys/${s.id}`, meta: join([STATUS[s.status], s.closesAt ? `마감 ${ymd(s.closesAt)}` : null]), updatedAt: s.updatedAt,
      }),
    );
  }

  // ───────────── 비품·자산 (assets.read) ─────────────
  /** 자산: 자산 번호·이름·시리얼 번호. 구입가는 권한과 무관하게 검색 결과에 포함하지 않는다 */
  private async assets(c: Ctx): Promise<RankedPage<SearchHit>> {
    if (!this.can(c.auth, 'assets.read')) return { items: [], hasMore: false };
    return this.run(
      c,
      {
        from: Prisma.sql`assets t JOIN asset_categories cat ON cat.id = t."categoryId"`, id: Prisma.sql`t.id`,
        where: this.orgWhere(c, 't', false),
        primary: Prisma.sql`t.name`, secondary: [Prisma.sql`t.tag`, Prisma.sql`t."serialNumber"`, Prisma.sql`t.model`], recency: Prisma.sql`t."updatedAt"`,
      },
      (ids) =>
        this.prisma.asset.findMany({
          where: { id: { in: ids }, organizationId: c.auth.organizationId },
          select: { id: true, tag: true, name: true, serialNumber: true, status: true, location: true, assigneeId: true, updatedAt: true, category: { select: { name: true } } },
        }),
      (a) => ({
        type: 'assets', id: a.id, title: `[${a.tag}] ${a.name}`,
        snippet: join([a.category.name, a.serialNumber ? `S/N ${a.serialNumber}` : null, a.location]),
        meta: ASSET_STATUS[a.status] ?? a.status, href: `/admin/assets/${a.id}`, updatedAt: a.updatedAt,
      }),
    );
  }
}

const RESOURCE_TYPE: Record<string, string> = { ROOM: '회의실', EQUIPMENT: '장비', VEHICLE: '차량', OTHER: '기타' };

const TARGET_LABEL: Partial<Record<EntityType, string>> = {
  PAGE: '문서 첨부', TASK: '업무 첨부', PROJECT: '프로젝트 첨부', DATABASE: '데이터베이스 첨부', DATABASE_ROW: '데이터베이스 항목 첨부',
  ANNOUNCEMENT: '공지 첨부', CONTRACT: '계약 첨부', EVENT: '일정 첨부', CHAT_ROOM: '메신저 첨부', APPROVAL: '결재 첨부',
  ASSET: '자산 첨부', WORK_REPORT: '업무 보고 첨부', MEETING_NOTE: '회의록 첨부',
};

function formatSize(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
