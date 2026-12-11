import { INestApplication } from '@nestjs/common';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

type Row = { id: string; cells: Record<string, unknown> };

describe('Databases: formula & rollup', () => {
  let app: INestApplication;
  let orgId: string;
  let a: Client;
  let b: Client;

  // 프로젝트(대상) ← 업무(원본: 관계 + 롤업)
  let projDb: string;
  let taskDb: string;
  const P: Record<string, string> = {};
  const T: Record<string, string> = {};
  const projRows: Record<string, string> = {};

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const ua = await createUser(orgId, 'EMPLOYEE', { name: '에이' });
    const ub = await createUser(orgId, 'EMPLOYEE', { name: '비' });
    a = await login(app, ua.email);
    b = await login(app, ub.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const titleOf = async (db: string) => (await a.get(`/databases/${db}`)).body.properties.find((p: { type: string }) => p.type === 'TITLE').id as string;
  const addProp = async (db: string, name: string, type: string, config?: Record<string, unknown>) => {
    const r = await a.post(`/databases/${db}/properties`, { name, type, ...(config ? { config } : {}) });
    if (r.status !== 201) throw new Error(`${name}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as { id: string; config: Record<string, unknown> };
  };
  const rows = async (db: string, q = '') => (await a.get(`/databases/${db}/rows${q}`)).body.items as Row[];

  it('builds projects and tasks with a formula', async () => {
    projDb = (await a.post('/databases', { name: '프로젝트' })).body.id;
    P.title = await titleOf(projDb);
    P.budget = (await addProp(projDb, '예산', 'NUMBER')).id;
    P.done = (await addProp(projDb, '완료', 'CHECKBOX')).id;
    P.due = (await addProp(projDb, '마감일', 'DATE')).id;
    const f = await addProp(projDb, '부가세 포함', 'FORMULA', { expression: 'round(prop("예산") * 1.1)' });
    expect(f.config).toMatchObject({ resultType: 'NUMBER' });
    P.vat = f.id;
    P.label = (await addProp(projDb, '상태', 'FORMULA', { expression: 'if(prop("완료"), "✅ 끝", "진행 " + prop("예산"))' })).id;
    for (const [k, budget, done] of [['홈페이지', 1000, true], ['영상', 2500, false], ['행사', null, false]] as const) {
      const cells: Record<string, unknown> = { [P.title]: k, [P.done]: done, [P.due]: { start: '2026-12-20' } };
      if (budget !== null) cells[P.budget] = budget;
      projRows[k] = (await a.post(`/databases/${projDb}/rows`, { cells })).body.id;
    }
    const list = await rows(projDb);
    const by = Object.fromEntries(list.map((r) => [r.cells[P.title], r.cells]));
    expect(by['홈페이지'][P.vat]).toBe(1100);
    expect(by['홈페이지'][P.label]).toBe('✅ 끝');
    expect(by['영상'][P.label]).toBe('진행 2500');
    expect(by['행사'][P.vat]).toBeUndefined();
    // 한 행 조회에도 계산 값
    const one = await a.get(`/databases/${projDb}/rows/${projRows['영상']}`);
    expect(one.body.cells[P.vat]).toBe(2750);
  });

  it('filters and sorts by computed values; refuses writing them', async () => {
    const filtered = await rows(projDb, `?filters=${encodeURIComponent(JSON.stringify([{ propertyId: P.vat, operator: 'gt', value: 2000 }]))}`);
    expect(filtered.map((r) => r.cells[P.title])).toEqual(['영상']);
    const sorted = await rows(projDb, `?sorts=${encodeURIComponent(JSON.stringify([{ propertyId: P.vat, direction: 'desc' }]))}`);
    expect(sorted.map((r) => r.cells[P.title])).toEqual(['영상', '홈페이지', '행사']);
    const w = await a.patch(`/databases/${projDb}/rows/${projRows['영상']}`, { cells: { [P.vat]: 1 } });
    expect(w.status).toBe(400);
    expect(w.body.message).toContain('계산 속성');
  });

  it('validates expressions, rejects cycles, follows renames', async () => {
    const bad = await a.post(`/databases/${projDb}/properties`, { name: '오류', type: 'FORMULA', config: { expression: 'prop("없는 속성") + 1' } });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('없는 속성');
    expect((await a.post(`/databases/${projDb}/properties`, { name: '해킹', type: 'FORMULA', config: { expression: 'constructor("return 1")' } })).status).toBe(400);
    // A → B → A 순환
    const x = await addProp(projDb, 'X', 'FORMULA', { expression: '1' });
    await addProp(projDb, 'Y', 'FORMULA', { expression: 'prop("X") + 1' });
    const cyc = await a.patch(`/databases/${projDb}/properties/${x.id}`, { config: { expression: 'prop("Y") + 1' } });
    expect(cyc.status).toBe(400);
    expect(cyc.body.message).toContain('순환');
    // 이름 변경 → 수식이 따라감
    expect((await a.patch(`/databases/${projDb}/properties/${P.budget}`, { name: '총 예산' })).status).toBe(200);
    const vat = (await a.get(`/databases/${projDb}`)).body.properties.find((p: { id: string }) => p.id === P.vat);
    expect(vat.config.expression).toBe('round(prop("총 예산") * 1.1)');
    expect((await rows(projDb)).find((r) => r.id === projRows['영상'])!.cells[P.vat]).toBe(2750);
    // 참조 속성 삭제 → 오류로 표시, 값 없음
    expect((await a.del(`/databases/${projDb}/properties/${P.done}`)).status).toBe(200);
    const label = (await a.get(`/databases/${projDb}`)).body.properties.find((p: { id: string }) => p.id === P.label);
    expect(label.config.error).toContain('완료');
    expect((await rows(projDb)).every((r) => r.cells[P.label] === undefined)).toBe(true);
  });

  it('rolls up related rows (sum, count, percent, min date, show_unique)', async () => {
    taskDb = (await a.post('/databases', { name: '업무' })).body.id;
    T.title = await titleOf(taskDb);
    T.hours = (await addProp(taskDb, '시간', 'NUMBER')).id;
    T.done = (await addProp(taskDb, '완료', 'CHECKBOX')).id;
    T.proj = (await addProp(taskDb, '프로젝트', 'RELATION', { targetDatabaseId: projDb })).id;
    // 역방향: 프로젝트 쪽에 업무 관계 + 롤업
    P.tasks = (await addProp(projDb, '업무', 'RELATION', { targetDatabaseId: taskDb })).id;
    const sum = await addProp(projDb, '총 시간', 'ROLLUP', { relationPropertyId: P.tasks, targetPropertyId: T.hours, aggregate: 'sum' });
    expect(sum.config.resultType).toBe('NUMBER');
    P.sum = sum.id;
    P.cnt = (await addProp(projDb, '업무 수', 'ROLLUP', { relationPropertyId: P.tasks, targetPropertyId: T.title, aggregate: 'count' })).id;
    P.pct = (await addProp(projDb, '진행률', 'ROLLUP', { relationPropertyId: P.tasks, targetPropertyId: T.done, aggregate: 'percent_checked' })).id;
    P.names = (await addProp(projDb, '업무 목록', 'ROLLUP', { relationPropertyId: P.tasks, targetPropertyId: T.title, aggregate: 'show_unique' })).id;
    // 롤업 결과를 쓰는 수식
    P.left = (await addProp(projDb, '남은 업무', 'FORMULA', { expression: 'prop("업무 수") - round(prop("업무 수") * prop("진행률") / 100)' })).id;
    const ids: string[] = [];
    for (const [t, h, d] of [['기획', 3, true], ['디자인', 5, false], ['개발', 8, false]] as const) {
      ids.push((await a.post(`/databases/${taskDb}/rows`, { cells: { [T.title]: t, [T.hours]: h, [T.done]: d } })).body.id);
    }
    await a.patch(`/databases/${projDb}/rows/${projRows['영상']}`, { cells: { [P.tasks]: ids } });
    // 삭제된 업무는 빠진다
    await a.del(`/databases/${taskDb}/rows/${ids[2]}`);
    const r = (await rows(projDb)).find((x) => x.id === projRows['영상'])!;
    expect(r.cells).toMatchObject({ [P.sum]: 8, [P.cnt]: 2, [P.pct]: 50, [P.names]: '기획, 디자인', [P.left]: 1 });
    const empty = (await rows(projDb)).find((x) => x.id === projRows['행사'])!;
    expect(empty.cells[P.cnt]).toBe(0);
    // 롤업 기준 필터
    const f = await rows(projDb, `?filters=${encodeURIComponent(JSON.stringify([{ propertyId: P.sum, operator: 'gte', value: 1 }]))}`);
    expect(f.map((x) => x.id)).toEqual([projRows['영상']]);
    // 잘못된 롤업 설정
    expect((await a.post(`/databases/${projDb}/properties`, { name: 'bad', type: 'ROLLUP', config: { relationPropertyId: P.vat, targetPropertyId: T.hours, aggregate: 'sum' } })).status).toBe(400);
  });

  it('masks rollups when the target database is not visible', async () => {
    // 업무 DB 를 b 가 속하지 않은 워크스페이스로 옮기고, b 에게 프로젝트 DB 만 공유
    const ws = await prisma.workspace.create({ data: { organizationId: orgId, name: '비공개', slug: `private-${Date.now()}` } });
    await prisma.database.update({ where: { id: taskDb }, data: { workspaceId: ws.id } });
    const bId = (await b.get('/auth/me')).body.user.id;
    const projWs = (await prisma.database.findUniqueOrThrow({ where: { id: projDb } })).workspaceId;
    const isMember = await prisma.workspaceMember.count({ where: { workspaceId: projWs, userId: bId } });
    if (!isMember) await prisma.workspaceMember.create({ data: { workspaceId: projWs, userId: bId } });
    const forB = (await b.get(`/databases/${projDb}/rows`)).body.items as Row[];
    const r = forB.find((x) => x.id === projRows['영상'])!;
    expect(r.cells[P.sum]).toBeUndefined();
    expect(r.cells[P.names]).toBeUndefined();
    // 같은 DB 수식은 그대로 계산
    expect(r.cells[P.vat]).toBe(2750);
    // a 는 여전히 보인다 (워크스페이스 멤버 아님 → 확인용으로 a 도 멤버 추가)
    const aId = (await a.get('/auth/me')).body.user.id;
    await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: aId } });
    expect((await rows(projDb)).find((x) => x.id === projRows['영상'])!.cells[P.sum]).toBe(8);
  });
});
