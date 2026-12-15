import { BadRequestException, ForbiddenException, Injectable, PayloadTooLargeException } from '@nestjs/common';
import { EntityType, Prisma } from '@prisma/client';
import * as Y from 'yjs';
import { ActivityService } from '../../common/activity/activity.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { extractText, sanitizeDoc } from '../../common/utils/tiptap';
import { DocumentAccessService, LEVEL_RANK } from './document-access.service';
import { stripInlineComments } from './page-render';
import { assertUnlocked } from './page-lock';
import { PageEffectsService } from './page-effects.service';
import { jsonToYdoc, toBytes, ydocToJson } from './ydoc';

/** 자동 스냅샷 최소 간격 (documents.service 와 같은 값) */
const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60_000;
/** 한 번에 보낼 수 있는 변경분 최대 크기 (바이트) */
const MAX_UPDATE_BYTES = 512 * 1024;
/** 문서 상태 최대 크기 */
const MAX_STATE_BYTES = 8 * 1024 * 1024;
/** 이보다 많은 변경분이 밀려 있으면 전체 상태를 보낸다 */
const MAX_MERGE = 400;
/** 변경 기록 보관 기간 (이보다 오래 접속이 끊긴 화면은 전체 상태로 다시 맞춘다) */
const UPDATE_RETENTION_MS = 24 * 60 * 60_000;

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

function decode(input: string, max: number): Uint8Array {
  if (typeof input !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(input)) throw new BadRequestException('변경분 형식이 올바르지 않습니다.');
  const buf = Buffer.from(input, 'base64');
  if (buf.byteLength > max) throw new PayloadTooLargeException('한 번에 보내는 변경이 너무 큽니다.');
  return new Uint8Array(buf);
}

/**
 * 문서 공동 편집 — 별도 서버 없이 API 로 Yjs 변경분을 주고받는다.
 *  1) 화면은 GET /sync 로 전체 상태와 마지막 순번(seq)을 받는다.
 *  2) 편집하면 변경분을 모아(0.5초) POST /sync 로 보낸다. 서버는 권한 확인 후 DB 상태에 합치고 순번을 매긴다.
 *  3) 서버는 문서 채널(Supabase Realtime)에 "seq N 생김" 신호만 보낸다 (내용 없음).
 *  4) 신호를 받은 화면은 GET /sync/updates?since=마지막순번 으로 변경분을 받아 합친다. 신호가 끊기면 주기적으로 확인한다.
 * Yjs(CRDT)라 같은 변경을 두 번 받거나 순서가 바뀌어도 결과가 같다 → 충돌 경고 없이 동시 편집.
 */
@Injectable()
export class DocumentSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
    private readonly realtime: RealtimeService,
    private readonly effects: PageEffectsService,
    private readonly activity: ActivityService,
  ) {}

  private canWrite(auth: AuthContext, level: string) {
    return (level === 'EDIT' || level === 'FULL') && auth.permissions.has('docs.write');
  }

  private async latestSeq(tx: Prisma.TransactionClient, pageId: string): Promise<number> {
    const last = await tx.pageUpdate.findFirst({ where: { pageId }, orderBy: { seq: 'desc' }, select: { seq: true } });
    return last?.seq ?? 0;
  }

  /**
   * 행 잠금 후 Yjs 상태를 읽는다. 아직 없으면 JSON 본문으로 한 번 만들어 저장한다
   * (모든 화면이 같은 출발점을 써야 내용이 두 번 들어가지 않는다).
   */
  private async lockedState(tx: Prisma.TransactionClient, pageId: string) {
    await tx.$queryRaw`SELECT id FROM pages WHERE id = ${pageId}::uuid FOR UPDATE`;
    const page = await tx.page.findUniqueOrThrow({ where: { id: pageId }, select: { id: true, title: true, yState: true, content: true, version: true, deletedAt: true, lockedAt: true } });
    if (page.yState) return { page, state: new Uint8Array(page.yState) };
    const doc = jsonToYdoc(page.content ?? { type: 'doc', content: [] });
    const state = toBytes(Y.encodeStateAsUpdate(doc));
    await tx.page.update({ where: { id: pageId }, data: { yState: state } });
    return { page, state };
  }

  /** 처음 열 때: 전체 상태 + 순번 + 실시간 채널 */
  async open(auth: AuthContext, pageId: string) {
    const { level, page: meta } = await this.docAccess.require(auth, pageId, 'view');
    const { state, seq, version } = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.page.findUniqueOrThrow({ where: { id: pageId }, select: { yState: true, version: true } });
      if (existing.yState) return { state: new Uint8Array(existing.yState), seq: await this.latestSeq(tx, pageId), version: existing.version };
      const { state, page } = await this.lockedState(tx, pageId);
      return { state, seq: await this.latestSeq(tx, pageId), version: page.version };
    });
    return {
      state: b64(state),
      seq,
      version,
      // 잠긴 페이지는 편집 권한자도 읽기 전용
      readOnly: !this.canWrite(auth, level) || !!meta.lockedAt,
      locked: !!meta.lockedAt,
      // 선택 영역 댓글 표시(inlineComment 마크)만 바꾸는 변경은 댓글 권한으로도 보낼 수 있다
      canAnchor: LEVEL_RANK[level] >= LEVEL_RANK.COMMENT,
      realtime: this.realtime.docClientConfig(pageId),
    };
  }

  /** since 이후 변경분. 기록이 정리됐거나 너무 많으면 전체 상태 */
  async pull(auth: AuthContext, pageId: string, since: number) {
    await this.docAccess.require(auth, pageId, 'view');
    const rows = await this.prisma.pageUpdate.findMany({
      where: { pageId, seq: { gt: since } },
      orderBy: { seq: 'asc' },
      take: MAX_MERGE + 1,
      select: { seq: true, update: true },
    });
    if (!rows.length) return { seq: since, update: null as string | null, full: null as string | null };
    // since 직후 순번이 남아 있는지 확인 (정리된 구간이 있으면 전체 상태)
    const gap = since > 0 && (await this.prisma.pageUpdate.count({ where: { pageId, seq: { lte: since } } })) === 0;
    if (rows.length > MAX_MERGE || gap || since === 0) {
      const page = await this.prisma.page.findUniqueOrThrow({ where: { id: pageId }, select: { yState: true } });
      const seq = await this.latestSeq(this.prisma, pageId);
      return { seq, update: null, full: page.yState ? b64(new Uint8Array(page.yState)) : null };
    }
    const merged = Y.mergeUpdates(rows.map((r) => new Uint8Array(r.update)));
    return { seq: rows[rows.length - 1].seq, update: b64(merged), full: null };
  }

  /** 편집 변경분 반영 */
  async push(auth: AuthContext, pageId: string, encoded: string) {
    const { level } = await this.docAccess.require(auth, pageId, 'view');
    const writer = this.canWrite(auth, level);
    // 편집 권한이 없어도 댓글 권한이 있으면 '댓글 표시 마크만 바뀐 변경'은 받는다 (아래에서 검증)
    if (!writer && LEVEL_RANK[level] < LEVEL_RANK.COMMENT) throw new ForbiddenException('이 문서를 편집할 권한이 없습니다.');
    const update = decode(encoded, MAX_UPDATE_BYTES);
    const result = await this.prisma.$transaction(async (tx) => {
      const { page, state } = await this.lockedState(tx, pageId);
      if (page.deletedAt) throw new ForbiddenException('휴지통에 있는 문서는 편집할 수 없습니다.');
      const contentOnly = !writer || !!page.lockedAt;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, state);
      const before = contentOnly ? JSON.stringify(stripInlineComments(sanitizeDoc(ydocToJson(doc)))) : '';
      try {
        Y.applyUpdate(doc, update);
      } catch {
        throw new BadRequestException('변경분을 해석할 수 없습니다.');
      }
      const full = Y.encodeStateAsUpdate(doc);
      // 이미 반영된 변경(재전송)이면 아무것도 하지 않는다
      if (Buffer.compare(Buffer.from(state), Buffer.from(full)) === 0) {
        return { seq: await this.latestSeq(tx, pageId), version: page.version, changed: false };
      }
      if (full.byteLength > MAX_STATE_BYTES) throw new PayloadTooLargeException('문서가 너무 큽니다. 내용을 나누어 저장하세요.');
      const content = sanitizeDoc(ydocToJson(doc)) as Prisma.InputJsonObject;
      if (contentOnly && JSON.stringify(stripInlineComments(content)) !== before) {
        // 잠긴 페이지 또는 댓글 권한: 본문이 바뀌는 변경은 거부
        if (page.lockedAt) assertUnlocked(page);
        throw new ForbiddenException('이 문서를 편집할 권한이 없습니다.');
      }
      const version = page.version + 1;
      await tx.page.update({
        where: { id: pageId },
        data: { yState: toBytes(full), content, contentText: extractText(content), version, ...(contentOnly ? {} : { updatedById: auth.userId }) },
      });
      const row = await tx.pageUpdate.create({ data: { pageId, update: toBytes(update), userId: auth.userId }, select: { seq: true } });
      if (!contentOnly) await this.effects.apply(tx, { organizationId: auth.organizationId, userId: auth.userId, name: auth.name }, page, content);
      const last = await tx.pageSnapshot.findFirst({ where: { pageId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      if (!last || Date.now() - last.createdAt.getTime() >= AUTO_SNAPSHOT_INTERVAL_MS) {
        await tx.pageSnapshot.create({ data: { pageId, version, title: page.title, content, yState: toBytes(full), reason: 'AUTO', createdById: auth.userId } });
        await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.PAGE, entityId: pageId, action: 'page.edited', actorId: auth.userId, changes: { version } }, tx);
        // 오래된 변경 기록 정리 (스냅샷·전체 상태가 대신한다)
        await tx.pageUpdate.deleteMany({ where: { pageId, createdAt: { lt: new Date(Date.now() - UPDATE_RETENTION_MS) } } });
      }
      return { seq: row.seq, version, changed: true };
    });
    if (result.changed) await this.realtime.signalDoc(pageId, result.seq);
    return { seq: result.seq, version: result.version };
  }

  /**
   * REST 저장·버전 복원처럼 서버가 내용을 통째로 바꾼 경우: 바뀐 부분을 변경 기록에 남겨
   * 열려 있는 화면들이 다음 확인 때 받아 가게 한다. 반환값은 순번 (신호는 트랜잭션 뒤에 signalAfter 로).
   */
  async recordReplacement(tx: Prisma.TransactionClient, pageId: string, oldState: Uint8Array, newState: Uint8Array, userId: string): Promise<number> {
    const diff = Y.diffUpdate(newState, Y.encodeStateVectorFromUpdate(oldState));
    const row = await tx.pageUpdate.create({ data: { pageId, update: toBytes(diff), userId }, select: { seq: true } });
    return row.seq;
  }

  async signalAfter(pageId: string, seq: number | null | undefined) {
    if (seq) await this.realtime.signalDoc(pageId, seq);
  }
}
