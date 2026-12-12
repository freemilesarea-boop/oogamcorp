import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resetConfigCache } from '../src/config/configuration';
import { patterns, rankedSql, resetTrgmSchemaCache } from '../src/modules/search/ranking';
import { clientsSpec } from '../src/modules/search/search.service';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

interface Group { type: string; items: { id: string; title: string; href: string; meta?: string | null; snippet: string | null }[]; hasMore: boolean; offset: number }
interface Body { total: number; groups: Group[] }
const group = (b: Body, type: string) => b.groups.find((g) => g.type === type);
const titles = (b: Body, type: string) => group(b, type)?.items.map((i) => i.title) ?? [];
const q = (s: string, extra = '') => `/search?q=${encodeURIComponent(s)}${extra}`;

/** 10단계: 통합 검색 고도화 (pg_trgm, 점수 정렬, 거래처·계약·파일·리포트, 유형별 페이지) */
describe('Search phase 10', () => {
  let app: INestApplication;
  let orgId: string;
  let workspaceId: string;
  let owner: Client;
  let ownerId: string;
  let manager: Client;
  let managerId: string;
  let employee: Client;
  let employeeId: string;

  beforeAll(async () => {
    ({ organizationId: orgId, workspaceId } = await resetDatabase());
    resetTrgmSchemaCache();
    app = await createApp();
    owner = await login(app, 'owner@test.oogam');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.oogam' } })).id;
    const m = await createUser(orgId, 'MANAGER', { name: '박매니저' });
    const e = await createUser(orgId, 'EMPLOYEE', { name: '이사원' });
    managerId = m.id;
    employeeId = e.id;
    manager = await login(app, m.email);
    employee = await login(app, e.email);
  });
  afterAll(async () => {
    delete process.env.DISABLED_PERMISSION_PREFIXES;
    resetConfigCache();
    await app.close();
    await prisma.$disconnect();
  });

  const mkClient = (name: string, extra: Partial<Prisma.ClientUncheckedCreateInput> = {}) =>
    prisma.client.create({ data: { organizationId: orgId, name, createdById: ownerId, ...extra } });

  it('pg_trgm GIN indexes exist on the main searchable columns', async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`SELECT indexname FROM pg_indexes WHERE indexname LIKE '%trgm_idx'`;
    const names = rows.map((r) => r.indexname);
    for (const n of ['clients_name_trgm_idx', 'pages_contentText_trgm_idx', 'tasks_title_trgm_idx', 'contracts_title_trgm_idx', 'users_name_trgm_idx', 'files_originalName_trgm_idx', 'inbound_reports_title_trgm_idx', 'database_cells_value_text_trgm_idx']) {
      expect(names).toContain(n);
    }
  });

  it('CRM results require crm.read; contract amounts are never exposed', async () => {
    const client = await mkClient('오감상사', { representative: '김대표', businessNumber: '1234567890', phone: '02-555-1234' });
    await prisma.clientContact.create({ data: { clientId: client.id, name: '최담당', phone: '010-9876-5432', email: 'choi@ogam.example' } });
    const contract = await prisma.contract.create({
      data: { organizationId: orgId, clientId: client.id, title: '오감상사 유지보수 계약', number: 'CT-2026-001', startDate: new Date('2026-01-01'), amount: '98765432.00', createdById: ownerId },
    });

    const m = (await manager.get(q('오감상사'))).body as Body;
    expect(group(m, 'clients')?.items.map((i) => i.id)).toEqual([client.id]);
    expect(group(m, 'clients')?.items[0]).toMatchObject({ href: `/admin/crm/${client.id}`, meta: '매장 · 거래 중' });
    const ct = group(m, 'contracts')?.items[0];
    expect(ct).toMatchObject({ id: contract.id, href: `/admin/crm/contracts/${contract.id}` });
    expect(Object.keys(ct!)).not.toContain('amount');

    // 금액 열람 권한자(OWNER)도 검색 응답에는 금액이 없다
    const o = await owner.get(q('유지보수'));
    expect(group(o.body, 'contracts')?.items.map((i: { id: string }) => i.id)).toEqual([contract.id]);
    expect(JSON.stringify(o.body)).not.toMatch(/98765432|amount/);

    // 일반 구성원(EMPLOYEE): crm.read 없음 → 거래처·계약·담당자 그룹 없음 (유형 지정해도 빈 결과)
    for (const term of ['오감상사', '최담당', 'CT-2026']) {
      const r = await employee.get(q(term));
      expect(r.status).toBe(200);
      expect(r.body.groups.filter((g: Group) => ['clients', 'contracts', 'contacts'].includes(g.type))).toEqual([]);
    }
    const typed = await employee.get(q('오감상사', '&types=clients,contracts,contacts'));
    expect(typed.status).toBe(200);
    expect(typed.body.total).toBe(0);
  });

  it('Korean 2-char, partial and digit-only (hyphen-insensitive) matches', async () => {
    // 2글자
    expect(titles((await manager.get(q('오감'))).body, 'clients')).toContain('오감상사');
    // 가운데 부분 일치
    expect(titles((await manager.get(q('감상'))).body, 'clients')).toContain('오감상사');
    // 대표자명 / 담당자명 2글자
    expect(titles((await manager.get(q('대표', '&types=clients'))).body, 'clients')).toEqual(['오감상사']);
    const contact = (await manager.get(q('담당', '&types=contacts'))).body as Body;
    expect(group(contact, 'contacts')?.items[0]).toMatchObject({ title: '최담당', meta: '오감상사' });
    // 사업자번호를 하이픈 넣어 검색 / 전화번호 일부를 하이픈 없이 검색
    expect(titles((await manager.get(q('123-45-67890', '&types=clients'))).body, 'clients')).toEqual(['오감상사']);
    expect(titles((await manager.get(q('98765432', '&types=contacts'))).body, 'contacts')).toEqual(['최담당']);
    // 직원 이름 2글자 (성 + 이름 일부)
    expect(titles((await employee.get(q('매니', '&types=employees'))).body, 'employees')).toEqual(['박매니저']);
  });

  it('ranks exact > prefix > word start > contains > body-only, then recency', async () => {
    const old = new Date('2024-01-01T00:00:00Z');
    const mk = (title: string, contentText = '', updatedAt?: Date) =>
      prisma.page.create({ data: { organizationId: orgId, workspaceId, title, contentText, createdById: ownerId, visibility: 'WORKSPACE', ...(updatedAt ? { updatedAt } : {}) } });
    await mk('사내 회의록 모음');
    await mk('본문에만 있는 문서', '여기에 회의록 내용이 있음');
    await mk('회의록', '', old); // 오래됐지만 완전 일치
    await mk('회의록 작성 가이드');
    await mk('주간회의록');
    const b = (await employee.get(q('회의록', '&types=pages'))).body as Body;
    expect(titles(b, 'pages')).toEqual(['회의록', '회의록 작성 가이드', '사내 회의록 모음', '주간회의록', '본문에만 있는 문서']);
    expect(group(b, 'pages')?.items.find((i) => i.title === '본문에만 있는 문서')?.snippet).toContain('회의록');

    // 같은 등급이면 최근 수정 순
    const newer = await mk('분기 보고 B');
    await mk('분기 보고 A', '', old);
    const r = (await employee.get(q('분기 보고', '&types=pages'))).body as Body;
    expect(group(r, 'pages')?.items[0].id).toBe(newer.id);
  });

  it('document ACL: private pages and their files stay hidden from others', async () => {
    const priv = await prisma.page.create({ data: { organizationId: orgId, workspaceId, title: '사업계획 초안', contentText: '극비 사업계획', createdById: managerId, visibility: 'PRIVATE' } });
    const pub = await prisma.page.create({ data: { organizationId: orgId, workspaceId, title: '공개 사업계획', contentText: '', createdById: managerId, visibility: 'WORKSPACE' } });
    const mkFile = (name: string, uploadedById: string, targetType?: 'PAGE', targetId?: string) =>
      prisma.file.create({ data: { organizationId: orgId, storageKey: `k/${name}-${Date.now()}`, originalName: name, mimeType: 'application/pdf', size: 2048, uploadedById, targetType, targetId } });
    const privFile = await mkFile('사업계획_비공개.pdf', managerId, 'PAGE', priv.id);
    const pubFile = await mkFile('사업계획_공개.pdf', managerId, 'PAGE', pub.id);
    const ownFile = await mkFile('사업계획_내메모.pdf', employeeId);

    const mine = (await manager.get(q('사업계획'))).body as Body;
    expect(group(mine, 'pages')?.items.map((i) => i.id).sort()).toEqual([priv.id, pub.id].sort());
    expect(group(mine, 'files')?.items.map((i) => i.id).sort()).toEqual([privFile.id, pubFile.id].sort());

    const other = (await employee.get(q('사업계획'))).body as Body;
    expect(group(other, 'pages')?.items.map((i) => i.id)).toEqual([pub.id]);
    const files = group(other, 'files')!.items;
    expect(files.map((i) => i.id).sort()).toEqual([pubFile.id, ownFile.id].sort());
    expect(files.find((f) => f.id === pubFile.id)?.href).toBe(`/admin/docs/${pub.id}`);
    expect(files.find((f) => f.id === ownFile.id)?.href).toBe(`/api/v1/files/${ownFile.id}/download`);
  });

  it('inbound reports require reports.read', async () => {
    const rep = await prisma.inboundReport.create({ data: { organizationId: orgId, source: '듣다', title: '매장 재생 점검 결과', body: '강남점 응답 없음', occurredAt: new Date() } });
    const o = (await owner.get(q('재생 점검'))).body as Body;
    expect(group(o, 'reports')?.items[0]).toMatchObject({ id: rep.id, href: `/admin/reports?id=${rep.id}` });
    // 본문 2글자
    expect(titles((await owner.get(q('강남', '&types=reports'))).body, 'reports')).toEqual(['매장 재생 점검 결과']);
    expect(group((await employee.get(q('재생 점검'))).body, 'reports')).toBeUndefined();
    expect(group((await manager.get(q('재생 점검'))).body, 'reports')).toBeUndefined();
  });

  it('paginates per type with offset/limit and hasMore', async () => {
    for (let i = 0; i < 25; i++) await mkClient(`페이지테스트 거래처 ${String(i).padStart(2, '0')}`);
    const p1 = (await manager.get(q('페이지테스트', '&types=clients&limit=10'))).body as Body;
    const p2 = (await manager.get(q('페이지테스트', '&types=clients&limit=10&offset=10'))).body as Body;
    const p3 = (await manager.get(q('페이지테스트', '&types=clients&limit=10&offset=20'))).body as Body;
    expect(group(p1, 'clients')).toMatchObject({ offset: 0, hasMore: true });
    expect(group(p2, 'clients')).toMatchObject({ offset: 10, hasMore: true });
    expect(group(p3, 'clients')).toMatchObject({ offset: 20, hasMore: false });
    const all = [p1, p2, p3].flatMap((b) => group(b, 'clients')!.items.map((i) => i.id));
    expect(all).toHaveLength(25);
    expect(new Set(all).size).toBe(25);
    expect((await manager.get(q('페이지테스트', '&offset=-1'))).status).toBe(400);
    expect((await manager.get(q('페이지테스트', '&types=contacts,files,reports,rows'))).status).toBe(200);
  });

  it('modules disabled for this deployment are excluded even if the session still holds the permission', async () => {
    process.env.DISABLED_PERMISSION_PREFIXES = 'crm.';
    resetConfigCache();
    try {
      const r = (await manager.get(q('오감상사'))).body as Body;
      expect(group(r, 'clients')).toBeUndefined();
      expect(group(r, 'contracts')).toBeUndefined();
    } finally {
      delete process.env.DISABLED_PERMISSION_PREFIXES;
      resetConfigCache();
    }
    expect(group((await manager.get(q('오감상사'))).body, 'clients')).toBeDefined();
  });

  it('uses the trigram GIN index with ~2k rows and stays fast', async () => {
    const BATCH = 2000;
    const words = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '수원', '창원', '고양'];
    await prisma.client.createMany({
      data: Array.from({ length: BATCH }, (_, i) => ({
        organizationId: orgId, createdById: ownerId,
        name: `${words[i % words.length]} 가맹점 ${i}호`, representative: `대표${i}`, businessNumber: String(1000000000 + i), email: `store${i}@example.com`,
      })),
    });
    await mkClient('희귀한이름의특별거래처');
    await prisma.$executeRawUnsafe('ANALYZE clients');

    // 실제 검색 SQL 은 소규모 테이블에서 플래너가 순차 탐색을 고를 수 있으므로(그게 더 싸다), 순차 탐색을 끈 상태에서
    // 대표 필드 일치 조건이 트라이그램 GIN 인덱스로 처리되는지 확인한다 (인덱스·연산자 클래스가 ILIKE '%한글%' 에 쓰일 수 있음을 보장)
    const p = patterns('특별거래');
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRaw<{ 'QUERY PLAN': string }[]>(Prisma.sql`EXPLAIN SELECT t.id FROM clients t WHERE t.name ILIKE ${p.contains}`);
    });
    expect(plan.map((r) => r['QUERY PLAN']).join('\n')).toContain('clients_name_trgm_idx');
    // 실제 검색 SQL 도 그대로 실행 가능해야 한다
    const ranked = await prisma.$queryRaw<{ id: string }[]>(rankedSql(clientsSpec(orgId), p, null, 10, 0));
    expect(ranked).toHaveLength(1);

    const t0 = Date.now();
    const res = await manager.get(q('특별거래'));
    const ms = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(titles(res.body, 'clients')).toEqual(['희귀한이름의특별거래처']);
    // 로컬 목표는 300ms 미만 — CI 편차를 감안해 여유 있게 검사
    expect(ms).toBeLessThan(1500);

    // 2글자(트라이그램 불가) 검색도 동작하고 점수순(앞부분 일치 우선)으로 정렬된다
    const two = (await manager.get(q('서울', '&types=clients&limit=5'))).body as Body;
    expect(group(two, 'clients')?.items).toHaveLength(5);
    expect(group(two, 'clients')?.hasMore).toBe(true);
    expect(titles(two, 'clients').every((t) => t.startsWith('서울'))).toBe(true);
  });
});
