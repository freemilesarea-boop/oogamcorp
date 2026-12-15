import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createApp, createUser, login, prisma, resetDatabase, type Client } from './helpers';

/** 13단계: 문서 안 데이터베이스(인라인·소속 문서) · 행 본문 페이지 · 새 속성 타입 · 필터 그룹/상대 날짜 · 템플릿 */
describe('Databases in documents, row pages, new property types', () => {
  let app: INestApplication;
  let orgId: string;
  let alice: Client;
  let bob: Client;
  let guest: Client;
  let aliceId: string;
  let bobId: string;

  beforeAll(async () => {
    ({ organizationId: orgId } = await resetDatabase());
    app = await createApp();
    const a = await createUser(orgId, 'EMPLOYEE', { name: '앨리스' });
    const b = await createUser(orgId, 'EMPLOYEE', { name: '밥' });
    const g = await createUser(orgId, 'GUEST', { name: '게스트' });
    aliceId = a.id;
    bobId = b.id;
    alice = await login(app, a.email);
    bob = await login(app, b.email);
    guest = await login(app, g.email);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const titleOf = async (c: Client, dbId: string) => (await c.get(`/databases/${dbId}`)).body.properties.find((p: { type: string }) => p.type === 'TITLE').id as string;
  const rowIds = (res: { body: { items: { id: string }[] } }) => res.body.items.map((r) => r.id);

  describe('inline database blocks & page-owned databases', () => {
    let pageId: string;
    let privatePageId: string;
    let inlineDbId: string;
    let privateDbId: string;

    it('creates an inline database owned by a page and shows it in the page tree', async () => {
      pageId = (await alice.post('/documents', { title: '팀 위키' })).body.id;
      const res = await alice.post('/databases', { name: '할 일', parentPageId: pageId, isInline: true, viewType: 'BOARD' });
      expect(res.status).toBe(201);
      inlineDbId = res.body.id;
      expect(res.body).toMatchObject({ parentPageId: pageId, isInline: true });
      const detail = (await alice.get(`/databases/${inlineDbId}`)).body;
      expect(detail.parentPage).toMatchObject({ id: pageId, title: '팀 위키' });
      // 보드로 만들면 상태 속성과 상태 기준 보드가 함께 생긴다
      const status = detail.properties.find((p: { type: string }) => p.type === 'STATUS');
      expect(status.config.options.map((o: { group: string }) => o.group)).toEqual(['todo', 'in_progress', 'complete']);
      expect(detail.views[0]).toMatchObject({ type: 'BOARD', config: { groupBy: status.id } });
      // 블록이 든 본문 저장 (서버는 스키마 비의존 — 노드 속성 그대로 보존)
      const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '위키 본문' }] }, { type: 'inlineDatabase', attrs: { databaseId: inlineDbId, blockId: null, linked: false } }] };
      const v = (await alice.get(`/documents/${pageId}`)).body.version;
      expect((await alice.put(`/documents/${pageId}/content`, { content, baseVersion: v })).status).toBe(200);
      const saved = (await bob.get(`/documents/${pageId}`)).body.content;
      expect(saved.content[1]).toMatchObject({ type: 'inlineDatabase', attrs: { databaseId: inlineDbId } });
      // 문서 트리: 문서 아래에 데이터베이스 노드
      const tree = (await bob.get('/documents/tree')).body.items as { id: string; children: { id: string; kind?: string }[] }[];
      const node = tree.find((n) => n.id === pageId)!;
      expect(node.children).toEqual(expect.arrayContaining([expect.objectContaining({ id: inlineDbId, kind: 'database' })]));
    });

    it('page-owned database inherits the page restriction (no leak via get/list/rows/search)', async () => {
      privatePageId = (await alice.post('/documents', { title: '비공개 기획', visibility: 'PRIVATE' })).body.id;
      privateDbId = (await alice.post('/databases', { name: '비밀 프로젝트 목록', parentPageId: privatePageId, isInline: true })).body.id;
      const title = await titleOf(alice, privateDbId);
      await alice.post(`/databases/${privateDbId}/rows`, { cells: { [title]: '극비 항목 zebra-42' } });
      expect((await bob.get(`/databases/${privateDbId}`)).status).toBe(404);
      expect((await bob.get(`/databases/${privateDbId}/rows`)).status).toBe(404);
      expect(rowIds(await bob.get('/databases?pageSize=100'))).not.toContain(privateDbId);
      expect((await bob.get('/search?q=zebra-42')).body.groups).toEqual([]);
      expect(JSON.stringify((await bob.get('/search?q=비밀 프로젝트')).body)).not.toContain(privateDbId);
      // 만든 사람은 볼 수 있다
      expect((await alice.get('/search?q=zebra-42&types=rows')).body.groups[0].items[0].title).toBe('극비 항목 zebra-42');
      // 문서에 열람 권한을 받으면 볼 수 있지만 편집은 문서 편집 권한도 필요
      await alice.post(`/documents/${privatePageId}/access/grants`, { userId: bobId, access: 'VIEW' });
      expect((await bob.get(`/databases/${privateDbId}`)).status).toBe(200);
      expect((await bob.get(`/databases/${privateDbId}`)).body.access.canEdit).toBe(false);
      expect((await bob.post(`/databases/${privateDbId}/rows`, {})).status).toBe(403);
      await alice.post(`/documents/${privatePageId}/access/grants`, { userId: bobId, access: 'EDIT' });
      expect((await bob.post(`/databases/${privateDbId}/rows`, {})).status).toBe(201);
    });

    it('a linked view block to an inaccessible database reveals only the id (locked placeholder)', async () => {
      const otherPrivate = (await alice.post('/documents', { title: '앨리스 전용', visibility: 'PRIVATE' })).body.id;
      const secretDb = (await alice.post('/databases', { name: '앨리스 데이터', parentPageId: otherPrivate })).body.id;
      const shared = (await alice.post('/documents', { title: '공유 문서' })).body.id;
      const blockId = randomUUID();
      const content = { type: 'doc', content: [{ type: 'inlineDatabase', attrs: { databaseId: secretDb, blockId, linked: true } }] };
      await alice.put(`/documents/${shared}/content`, { content, baseVersion: 1 });
      // 밥은 문서는 보지만 데이터베이스는 404 (블록은 잠금 표시)
      const page = (await bob.get(`/documents/${shared}`)).body;
      expect(JSON.stringify(page.content)).not.toContain('앨리스 데이터');
      expect((await bob.get(`/databases/${secretDb}`)).status).toBe(404);
      expect((await bob.get(`/databases/${secretDb}/views?blockId=${blockId}`)).status).toBe(404);
      // 게스트(데이터베이스 권한 없음)는 공개 문서 안 인라인 데이터베이스도 볼 수 없다
      expect((await guest.get(`/documents/${pageId}`)).status).toBe(200);
      expect((await guest.get(`/databases/${inlineDbId}`)).status).toBe(403);
    });

    it('linked view blocks have their own views, hidden from the database tabs', async () => {
      const blockId = randomUUID();
      // 열람 권한만으로 연결 보기 블록의 뷰를 만들 수 있다
      const v = await bob.post(`/databases/${inlineDbId}/views`, { name: '내 표', type: 'TABLE', blockId });
      expect(v.status).toBe(201);
      expect((await bob.patch(`/databases/${inlineDbId}/views/${v.body.id}`, { name: '내 표 2' })).status).toBe(200);
      const tabs = (await bob.get(`/databases/${inlineDbId}/views`)).body.map((x: { id: string }) => x.id);
      expect(tabs).not.toContain(v.body.id);
      const block = (await bob.get(`/databases/${inlineDbId}/views?blockId=${blockId}`)).body;
      expect(block.map((x: { name: string }) => x.name)).toEqual(['내 표 2']);
      expect((await bob.del(`/databases/${inlineDbId}/views/${v.body.id}`)).status).toBe(200);
    });

    it('moves and trashes with the page (restore brings it back, purge deletes it)', async () => {
      const other = (await alice.post('/documents', { title: '보관함' })).body.id;
      expect((await alice.patch(`/databases/${inlineDbId}`, { parentPageId: other })).status).toBe(200);
      expect((await alice.get(`/databases/${inlineDbId}`)).body).toMatchObject({ parentPageId: other, isInline: false });
      expect((await alice.patch(`/databases/${inlineDbId}`, { parentPageId: privatePageId + '0' })).status).toBe(400);
      await alice.patch(`/databases/${inlineDbId}`, { parentPageId: pageId });
      // 문서 삭제 → 데이터베이스도 휴지통
      expect((await alice.del(`/documents/${pageId}`)).status).toBe(200);
      expect((await alice.get(`/databases/${inlineDbId}`)).status).toBe(404);
      expect((await alice.post(`/documents/${pageId}/restore`)).status).toBe(200);
      expect((await alice.get(`/databases/${inlineDbId}`)).status).toBe(200);
      // 영구 삭제
      await alice.del(`/documents/${pageId}`);
      expect((await alice.del(`/documents/${pageId}/permanent`)).status).toBe(200);
      expect(await prisma.database.count({ where: { id: inlineDbId } })).toBe(0);
    });

    it('rejects owning pages the user cannot edit', async () => {
      const ro = (await alice.post('/documents', { title: '읽기 전용', visibility: 'RESTRICTED' })).body.id;
      await alice.post(`/documents/${ro}/access/grants`, { userId: bobId, access: 'VIEW' });
      expect((await bob.post('/databases', { name: 'x', parentPageId: ro })).status).toBe(403);
      expect((await bob.post('/databases', { name: 'x', parentPageId: randomUUID() })).status).toBe(404);
    });
  });

  describe('row pages', () => {
    let dbId: string;
    let rowId: string;
    let rowPageId: string;
    let title: string;

    it('opens a row as a page (created on first open) and edits the body through the document API', async () => {
      dbId = (await alice.post('/databases', { name: '회의 기록' })).body.id;
      title = await titleOf(alice, dbId);
      rowId = (await alice.post(`/databases/${dbId}/rows`, { cells: { [title]: '주간 회의' } })).body.id;
      // 열람자는 아직 없는 페이지를 만들지 않는다
      await prisma.workspaceMember.updateMany({ where: { userId: bobId }, data: { role: 'MEMBER' } });
      const first = await alice.post(`/databases/${dbId}/rows/${rowId}/page`);
      expect(first.status).toBe(201);
      expect(first.body.created).toBe(true);
      rowPageId = first.body.pageId;
      expect((await alice.post(`/databases/${dbId}/rows/${rowId}/page`)).body).toEqual({ pageId: rowPageId, created: false });
      expect((await alice.get(`/databases/${dbId}/rows/${rowId}`)).body.pageId).toBe(rowPageId);
      const doc = (await bob.get(`/documents/${rowPageId}`)).body;
      expect(doc).toMatchObject({ title: '주간 회의', access: 'EDIT' });
      const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '결정: 출시일은 quokka-day 로 확정' }] }] };
      expect((await bob.put(`/documents/${rowPageId}/content`, { content: body, baseVersion: doc.version })).status).toBe(200);
      // 행 제목 변경 → 페이지 제목 동기화
      await alice.patch(`/databases/${dbId}/rows/${rowId}`, { cells: { [title]: '주간 회의 (12월)' } });
      expect((await alice.get(`/documents/${rowPageId}`)).body.title).toBe('주간 회의 (12월)');
    });

    it('row pages stay out of the doc tree/doc search but body text is found as a database item', async () => {
      const tree = JSON.stringify((await alice.get('/documents/tree')).body);
      expect(tree).not.toContain(rowPageId);
      expect(rowIds(await alice.get('/documents?q=quokka-day'))).toEqual([]);
      const s = (await bob.get('/search?q=quokka-day')).body;
      expect(s.groups.map((g: { type: string }) => g.type)).toEqual(['rows']);
      expect(s.groups[0].items[0]).toMatchObject({ id: rowId, title: '주간 회의 (12월)' });
      expect(s.groups[0].items[0].snippet).toContain('quokka-day');
      // 데이터베이스 권한이 없는 게스트는 찾지 못하고 페이지도 열 수 없다
      expect((await guest.get('/search?q=quokka-day')).body.groups).toEqual([]);
      expect((await guest.get(`/documents/${rowPageId}`)).status).toBe(404);
      // 하위 문서를 만들거나 트리로 옮길 수 없다
      expect((await alice.post('/documents', { title: 'x', parentId: rowPageId })).status).toBe(400);
    });

    it('row page access follows the database (row delete hides it, restore brings it back); comments keep working', async () => {
      const c = await bob.post('/comments', { targetType: 'DATABASE_ROW', targetId: rowId, body: '확인했습니다' });
      expect(c.status).toBe(201);
      expect((await alice.get(`/comments?targetType=DATABASE_ROW&targetId=${rowId}`)).body.items).toHaveLength(1);
      await alice.del(`/databases/${dbId}/rows/${rowId}`);
      expect((await bob.get(`/documents/${rowPageId}`)).status).toBe(404);
      expect((await bob.get(`/documents/${rowPageId}/sync`)).status).toBe(404);
      await alice.post(`/databases/${dbId}/rows/restore`, { ids: [rowId] });
      expect((await bob.get(`/documents/${rowPageId}`)).status).toBe(200);
      // 데이터베이스 편집 권한이 없으면 본문은 읽기 전용(COMMENT)
      const restricted = (await alice.post('/documents', { title: '읽기 전용 부모', visibility: 'RESTRICTED' })).body.id;
      await alice.post(`/documents/${restricted}/access/grants`, { userId: bobId, access: 'VIEW' });
      await alice.patch(`/databases/${dbId}`, { parentPageId: restricted });
      expect((await bob.get(`/documents/${rowPageId}`)).body.access).toBe('COMMENT');
      expect((await bob.put(`/documents/${rowPageId}/content`, { content: { type: 'doc', content: [] }, baseVersion: 99 })).status).toBe(403);
      expect((await bob.post(`/databases/${dbId}/rows/${rowId}/page`)).body.pageId).toBe(rowPageId);
      await alice.patch(`/databases/${dbId}`, { parentPageId: null });
    });
  });

  describe('new property types, formulas & rollups', () => {
    let dbId: string;
    const p: Record<string, string> = {};

    it('creates status / email / phone / unique id / created & edited time & by', async () => {
      dbId = (await alice.post('/databases', { name: '요청' })).body.id;
      p.title = await titleOf(alice, dbId);
      const defs: [string, string, object?][] = [
        ['상태', 'STATUS'],
        ['메일', 'EMAIL'],
        ['전화', 'PHONE'],
        ['번호', 'UNIQUE_ID', { prefix: 'REQ' }],
        ['생성', 'CREATED_TIME'],
        ['수정', 'LAST_EDITED_TIME'],
        ['생성자', 'CREATED_BY'],
        ['수정자', 'LAST_EDITED_BY'],
      ];
      for (const [name, type, config] of defs) {
        const res = await alice.post(`/databases/${dbId}/properties`, { name, type, ...(config ? { config } : {}) });
        expect(res.status).toBe(201);
        p[type] = res.body.id;
      }
      expect((await alice.post(`/databases/${dbId}/properties`, { name: 'x', type: 'UNIQUE_ID', config: { prefix: 'bad prefix!' } })).status).toBe(400);
      expect((await alice.post(`/databases/${dbId}/properties`, { name: 'y', type: 'STATUS', config: { options: [{ name: 'a', group: 'later' }] } })).status).toBe(400);
      expect((await alice.post(`/databases/${dbId}/properties`, { name: 'z', type: 'SELECT', config: { options: [{ name: 'a', group: 'todo' }] } })).status).toBe(400);
    });

    it('validates cells and fills system values', async () => {
      const bad = await alice.post(`/databases/${dbId}/rows`, { cells: { [p.EMAIL]: 'not-an-email' } });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toContain('메일');
      expect((await alice.post(`/databases/${dbId}/rows`, { cells: { [p.PHONE]: '전화번호' } })).status).toBe(400);
      expect((await alice.post(`/databases/${dbId}/rows`, { cells: { [p.CREATED_BY]: [aliceId] } })).status).toBe(400);
      expect((await alice.post(`/databases/${dbId}/rows`, { cells: { [p.UNIQUE_ID]: 3 } })).status).toBe(400);
      const r1 = await alice.post(`/databases/${dbId}/rows`, { cells: { [p.title]: '첫 요청', [p.STATUS]: 'in_progress', [p.EMAIL]: 'kim@example.com', [p.PHONE]: '010-1234-5678' } });
      expect(r1.status).toBe(201);
      expect(r1.body.cells).toMatchObject({ [p.UNIQUE_ID]: 1, [p.CREATED_BY]: [aliceId], [p.LAST_EDITED_BY]: [aliceId] });
      expect(r1.body.cells[p.CREATED_TIME].start).toBe(new Date(r1.body.createdAt).toISOString());
      const r2 = await bob.post(`/databases/${dbId}/rows`, { cells: { [p.title]: '둘째 요청', [p.STATUS]: 'done' } });
      expect(r2.body.cells[p.UNIQUE_ID]).toBe(2);
      await bob.patch(`/databases/${dbId}/rows/${r1.body.id}`, { cells: { [p.title]: '첫 요청 (수정)' } });
      const one = (await alice.get(`/databases/${dbId}/rows/${r1.body.id}`)).body;
      expect(one.cells[p.LAST_EDITED_BY]).toEqual([bobId]);
      expect(one.cells[p.CREATED_BY]).toEqual([aliceId]);
      // CSV: 고유 ID 는 접두사 포함, 생성자는 이메일
      const csv = (await alice.get(`/databases/${dbId}/export.csv`)).text;
      expect(csv).toContain('REQ-1');
      expect(csv).toContain('kim@example.com');
    });

    it('filters/sorts/groups system values ("created by me", status group, unique id)', async () => {
      const q = (filters: unknown) => alice.get(`/databases/${dbId}/rows?filters=${encodeURIComponent(JSON.stringify(filters))}`);
      expect((await q([{ propertyId: p.CREATED_BY, operator: 'contains', value: 'me' }])).body.total).toBe(1);
      expect((await q([{ propertyId: p.LAST_EDITED_BY, operator: 'equals', value: bobId }])).body.total).toBe(2);
      expect((await q([{ propertyId: p.STATUS, operator: 'in_group', value: 'complete' }])).body.items[0].cells[p.title]).toBe('둘째 요청');
      expect((await q([{ propertyId: p.UNIQUE_ID, operator: 'gte', value: 2 }])).body.total).toBe(1);
      expect((await q([{ propertyId: p.CREATED_TIME, operator: 'equals', value: { relative: 'today' } }])).body.total).toBe(2);
      expect((await q([{ propertyId: p.CREATED_TIME, operator: 'before', value: { relative: 'past_days', days: 30 } }])).body.total).toBe(0);
      const sorted = (await alice.get(`/databases/${dbId}/rows?sorts=${encodeURIComponent(JSON.stringify([{ propertyId: p.UNIQUE_ID, direction: 'desc' }]))}`)).body;
      expect(sorted.items.map((r: { number: number }) => r.number)).toEqual([2, 1]);
      const g = (await alice.get(`/databases/${dbId}/rows?groupBy=${p.STATUS}`)).body.groups;
      expect(g.map((x: { key: string; count: number }) => [x.key, x.count])).toEqual([['not_started', 0], ['in_progress', 1], ['done', 1]]);
      expect((await alice.get(`/databases/${dbId}/rows?groupBy=${p.CREATED_BY}`)).body.groups).toEqual([{ key: aliceId, count: 1 }, { key: bobId, count: 1 }]);
      // 보드 뷰 기본 그룹은 상태
      const board = (await alice.post(`/databases/${dbId}/views`, { name: '보드', type: 'BOARD' })).body;
      expect(board.config.groupBy).toBe(p.STATUS);
    });

    it('formulas and rollups read the new types', async () => {
      const f = await alice.post(`/databases/${dbId}/properties`, { name: '요약', type: 'FORMULA', config: { expression: 'prop("상태") + " / " + prop("생성자") + " #" + format(prop("번호") + 100)' } });
      expect(f.status).toBe(201);
      expect(f.body.config.resultType).toBe('TEXT');
      const days = await alice.post(`/databases/${dbId}/properties`, { name: '경과', type: 'FORMULA', config: { expression: 'dateBetween(now(), prop("생성"), "days")' } });
      expect(days.body.config.resultType).toBe('NUMBER');
      const rows = (await alice.get(`/databases/${dbId}/rows?sorts=${encodeURIComponent(JSON.stringify([{ propertyId: p.UNIQUE_ID, direction: 'asc' }]))}`)).body.items;
      expect(rows[0].cells[f.body.id]).toBe('진행 중 / 앨리스 #101');
      expect(rows[1].cells[f.body.id]).toBe('완료 / 밥 #102');
      expect(rows[0].cells[days.body.id]).toBe(0);

      // 롤업: 다른 DB 에서 상태 나열, 생성 일시 최댓값, 고유 ID 합계
      const hub = (await alice.post('/databases', { name: '묶음' })).body.id;
      const rel = (await alice.post(`/databases/${hub}/properties`, { name: '요청들', type: 'RELATION', config: { targetDatabaseId: dbId } })).body.id;
      const mk = (name: string, target: string, aggregate: string) => alice.post(`/databases/${hub}/properties`, { name, type: 'ROLLUP', config: { relationPropertyId: rel, targetPropertyId: target, aggregate } });
      const states = await mk('상태들', p.STATUS, 'show_unique');
      const latest = await mk('최근 생성', p.CREATED_TIME, 'max');
      const sum = await mk('번호 합', p.UNIQUE_ID, 'sum');
      const who = await mk('작성자들', p.CREATED_BY, 'show_unique');
      expect(latest.body.config.resultType).toBe('DATE');
      const hubTitle = await titleOf(alice, hub);
      const hr = await alice.post(`/databases/${hub}/rows`, { cells: { [hubTitle]: '묶음 1', [rel]: rows.map((r: { id: string }) => r.id) } });
      expect(hr.body.cells[states.body.id]).toBe('진행 중, 완료');
      expect(hr.body.cells[sum.body.id]).toBe(3);
      expect(hr.body.cells[who.body.id]).toBe('앨리스, 밥');
      expect(hr.body.cells[latest.body.id].start).toBe(rows[1].cells[p.CREATED_TIME].start);
    });

    it('converts status <-> select keeping options', async () => {
      const res = await alice.patch(`/databases/${dbId}/properties/${p.STATUS}`, { type: 'SELECT' });
      expect(res.status).toBe(200);
      expect(res.body.config.options[0].group).toBeUndefined();
      const back = await alice.patch(`/databases/${dbId}/properties/${p.STATUS}`, { type: 'STATUS' });
      expect(back.status).toBe(200);
      expect(back.body.config.options.every((o: { group: string }) => o.group === 'todo')).toBe(true);
      expect(back.body.cleared).toBe(0);
    });
  });

  describe('filter groups & relative dates through the API', () => {
    it('evaluates nested OR groups and validates depth', async () => {
      const dbId = (await alice.post('/databases', { name: '일정' })).body.id;
      const title = await titleOf(alice, dbId);
      const due = (await alice.post(`/databases/${dbId}/properties`, { name: '마감', type: 'DATE' })).body.id;
      const who = (await alice.post(`/databases/${dbId}/properties`, { name: '담당', type: 'PERSON' })).body.id;
      const kstToday = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
      const shift = (d: number) => new Date(Date.parse(`${kstToday}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
      await alice.post(`/databases/${dbId}/rows`, { cells: { [title]: '오늘 마감', [due]: { start: kstToday } } });
      await alice.post(`/databases/${dbId}/rows`, { cells: { [title]: '어제 마감', [due]: { start: shift(-1) }, [who]: [bobId] } });
      await alice.post(`/databases/${dbId}/rows`, { cells: { [title]: '다음 달', [due]: { start: shift(40) }, [who]: [aliceId] } });
      await alice.post(`/databases/${dbId}/rows`, { cells: { [title]: '날짜 없음', [who]: [aliceId] } });
      const filters = [
        { propertyId: due, operator: 'equals', value: { relative: 'today' } },
        { mode: 'and', filters: [{ propertyId: who, operator: 'contains', value: 'me' }, { mode: 'or', filters: [{ propertyId: due, operator: 'is_empty' }, { propertyId: due, operator: 'after', value: { relative: 'next_days', days: 30 } }] }] },
      ];
      const res = await bob.get(`/databases/${dbId}/rows?filterMode=or&filters=${encodeURIComponent(JSON.stringify(filters))}`);
      expect(res.status).toBe(200);
      expect(res.body.items.map((r: { cells: Record<string, string> }) => r.cells[title])).toEqual(['오늘 마감']);
      const mine = await alice.get(`/databases/${dbId}/rows?filterMode=or&filters=${encodeURIComponent(JSON.stringify(filters))}`);
      expect(mine.body.items.map((r: { cells: Record<string, string> }) => r.cells[title]).sort()).toEqual(['날짜 없음', '다음 달', '오늘 마감'].sort());
      const yesterday = await alice.get(`/databases/${dbId}/rows?filters=${encodeURIComponent(JSON.stringify([{ propertyId: due, operator: 'equals', value: { relative: 'yesterday' } }]))}`);
      expect(yesterday.body.items.map((r: { cells: Record<string, string> }) => r.cells[title])).toEqual(['어제 마감']);
      const tooDeep = [{ mode: 'or', filters: [{ mode: 'and', filters: [{ mode: 'or', filters: [] }] }] }];
      expect((await alice.get(`/databases/${dbId}/rows?filters=${encodeURIComponent(JSON.stringify(tooDeep))}`)).status).toBe(400);
      // 저장된 뷰 설정으로도 같은 그룹 필터
      const view = await alice.post(`/databases/${dbId}/views`, { name: '내 것', type: 'TABLE', config: { filters, filterMode: 'or' } });
      expect(view.status).toBe(201);
      expect((await bob.get(`/databases/${dbId}/rows?viewId=${view.body.id}`)).body.total).toBe(1);
      expect((await alice.post(`/databases/${dbId}/views`, { name: 'x', type: 'TABLE', config: { filters: tooDeep } })).status).toBe(400);
    });
  });

  describe('templates', () => {
    it('lists built-in database templates and creates a database from one', async () => {
      const list = (await alice.get('/databases/builtin-templates')).body as { key: string; name: string }[];
      expect(list.map((t) => t.name)).toEqual(['업무 관리', '회의록', '프로젝트 로드맵', 'CRM-lite 연락처', '콘텐츠 캘린더']);
      for (const t of list) {
        const res = await alice.post('/databases', { name: t.name, template: t.key });
        expect(res.status).toBe(201);
        const d = (await alice.get(`/databases/${res.body.id}`)).body;
        expect(d.properties.filter((p: { type: string }) => p.type === 'TITLE')).toHaveLength(1);
        expect(d.views.length).toBeGreaterThanOrEqual(2);
        expect((await alice.get(`/databases/${res.body.id}/templates`)).body.length).toBeGreaterThanOrEqual(1);
      }
      expect((await alice.post('/databases', { name: 'x', template: 'nope' })).status).toBe(400);
      const tasks = (await alice.post('/databases', { name: '팀 업무', template: 'tasks', viewType: 'TABLE' })).body.id;
      const d = (await alice.get(`/databases/${tasks}`)).body;
      expect(d.views[0].type).toBe('TABLE');
      const board = d.views.find((v: { type: string }) => v.type === 'BOARD');
      expect(board.config.groupBy).toBe(d.properties.find((p: { type: string }) => p.type === 'STATUS').id);
    });

    it('row templates: CRUD with validation, add a row from a template (cells + body)', async () => {
      const dbId = (await alice.post('/databases', { name: '팀 회의', template: 'meetings' })).body.id;
      const d = (await alice.get(`/databases/${dbId}`)).body;
      const kind = d.properties.find((p: { name: string }) => p.name === '유형');
      const title = d.properties.find((p: { type: string }) => p.type === 'TITLE').id;
      const [builtin] = (await alice.get(`/databases/${dbId}/templates`)).body;
      expect(builtin).toMatchObject({ name: '회의록', isDefault: true });
      // 템플릿으로 행 추가 → 셀 기본값 + 본문 페이지
      const row = await alice.post(`/databases/${dbId}/rows`, { templateId: builtin.id, cells: { [title]: '12월 정기 회의' } });
      expect(row.status).toBe(201);
      expect(row.body.cells[kind.id]).toBe('regular');
      expect(row.body.pageId).toBeTruthy();
      const page = (await alice.get(`/documents/${row.body.pageId}`)).body;
      expect(page.title).toBe('12월 정기 회의');
      expect(JSON.stringify(page.content)).toContain('결정 사항');
      // 사용자 템플릿
      expect((await alice.post(`/databases/${dbId}/templates`, { name: '나쁜', cells: { [kind.id]: 'nope' } })).status).toBe(400);
      expect((await alice.post(`/databases/${dbId}/templates`, { name: '나쁜 본문', content: { type: 'paragraph' } })).status).toBe(400);
      expect((await bob.post(`/databases/${dbId}/templates`, { name: '밥' })).status).toBe(201);
      expect((await guest.get(`/databases/${dbId}/templates`)).status).toBe(403);
      const t = await alice.post(`/databases/${dbId}/templates`, { name: '1:1', icon: '👥', isDefault: true, cells: { [kind.id]: 'one' }, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '근황' }] }] } });
      expect(t.status).toBe(201);
      const after = (await alice.get(`/databases/${dbId}/templates`)).body as { id: string; isDefault: boolean }[];
      expect(after.filter((x) => x.isDefault).map((x) => x.id)).toEqual([t.body.id]);
      expect((await alice.patch(`/databases/${dbId}/templates/${t.body.id}`, { name: '1:1 미팅', content: null })).body).toMatchObject({ name: '1:1 미팅', content: null });
      const r2 = await alice.post(`/databases/${dbId}/rows`, { templateId: t.body.id });
      expect(r2.body.cells[kind.id]).toBe('one');
      expect(r2.body.pageId).toBeNull();
      // 템플릿 속 선택 옵션이 지워져도 행 추가는 실패하지 않는다
      await alice.patch(`/databases/${dbId}/properties/${kind.id}`, { config: { options: [{ id: 'regular', name: '정기' }] } });
      expect((await alice.post(`/databases/${dbId}/rows`, { templateId: t.body.id })).status).toBe(201);
      expect((await alice.post(`/databases/${dbId}/rows`, { templateId: randomUUID() })).status).toBe(404);
      expect((await alice.del(`/databases/${dbId}/templates/${t.body.id}`)).status).toBe(200);
    });
  });

  describe('performance', () => {
    it('lists, filters and sorts a 5,000-row database quickly', async () => {
      const dbId = (await alice.post('/databases', { name: '대용량', template: 'tasks' })).body.id;
      const d = (await alice.get(`/databases/${dbId}`)).body;
      const title = d.properties.find((p: { type: string }) => p.type === 'TITLE').id;
      const status = d.properties.find((p: { type: string }) => p.type === 'STATUS').id;
      const due = d.properties.find((p: { name: string }) => p.name === '마감일').id;
      const N = 5000;
      const rows = Array.from({ length: N }, (_, i) => ({ id: randomUUID(), databaseId: dbId, number: i + 1, position: (i + 1) * 1024, createdById: aliceId }));
      await prisma.databaseRow.createMany({ data: rows });
      const statuses = ['todo', 'doing', 'review', 'done'];
      const cells = rows.flatMap((r, i) => [
        { rowId: r.id, propertyId: title, value: `업무 ${i}` },
        { rowId: r.id, propertyId: status, value: statuses[i % 4] },
        { rowId: r.id, propertyId: due, value: { start: `2026-${String((i % 12) + 1).padStart(2, '0')}-10` } },
      ]);
      for (let i = 0; i < cells.length; i += 5000) await prisma.databaseCell.createMany({ data: cells.slice(i, i + 5000) });
      await prisma.database.update({ where: { id: dbId }, data: { nextRowNumber: N + 1 } });
      const t0 = Date.now();
      const page = await alice.get(`/databases/${dbId}/rows?pageSize=50&page=40`);
      const t1 = Date.now();
      expect(page.body.total).toBe(N);
      expect(page.body.items).toHaveLength(50);
      const filters = [{ mode: 'or', filters: [{ propertyId: status, operator: 'in_group', value: 'complete' }, { propertyId: title, operator: 'contains', value: '업무 1' }] }];
      const sorts = [{ propertyId: due, direction: 'desc' }];
      const filtered = await alice.get(`/databases/${dbId}/rows?filters=${encodeURIComponent(JSON.stringify(filters))}&sorts=${encodeURIComponent(JSON.stringify(sorts))}&groupBy=${status}`);
      const t2 = Date.now();
      expect(filtered.status).toBe(200);
      expect(filtered.body.total).toBeGreaterThan(1250);
      // 넉넉한 상한 (CI 편차 고려) — 실제로는 수백 ms
      expect(t1 - t0).toBeLessThan(4000);
      expect(t2 - t1).toBeLessThan(4000);
      console.log(`5000 rows: page ${t1 - t0}ms, filter+sort+group ${t2 - t1}ms`);
    });
  });
});
