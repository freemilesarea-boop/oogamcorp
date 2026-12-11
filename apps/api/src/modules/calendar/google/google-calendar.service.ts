import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { CalendarEvent, GoogleCalendarLink, GoogleEventLink, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import type { AuthContext } from '../../../common/auth/auth.types';
import { open, seal } from '../../../common/crypto/secret-box';
import { trackPending } from '../../../common/notify/push.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { loadConfig } from '../../../config/configuration';
import { emailFromIdToken, GoogleApi, GoogleApiError } from './google-api';
import { fromGoogle, sameFields, toGoogle, type GoogleEvent, type MappedFields } from './google-mapping';

const TOKEN_AAD = 'google-calendar-token';
const STATE_AAD = 'google-oauth-state';
const EPOCH = new Date(0);
const PULL_WINDOW_DAYS = 30;
const MAX_PUSH = 400;
const MIN_SYNC_INTERVAL_MS = 60_000;

export interface SyncResult {
  pulled: number;
  pushed: number;
  deleted: number;
  skipped?: boolean;
}

type EventWithAttendees = CalendarEvent & { attendees: { userId: string; response: string }[]; resources: { resourceId: string }[] };

function mapped(e: CalendarEvent): MappedFields {
  return { title: e.title, description: e.description, location: e.location, startAt: e.startAt, endAt: e.endAt, allDay: e.allDay, recurrence: e.recurrence, exdates: e.exdates };
}

/**
 * 구글 캘린더 양방향 동기화 (사용자별 기본 캘린더).
 * - 오감 → 구글: 본인이 만든 일정과 초대받은(거절하지 않은) 일정을 보낸다. 다른 사람 비공개 일정은 보내지 않는다.
 * - 구글 → 오감: 오감에서 보낸 일정의 변경은 작성자 본인일 때만 반영(아니면 오감 내용으로 되돌림),
 *   구글에서 새로 만든 일정은 본인 '비공개' 일정으로 가져온다.
 * - 같은 일정이 양쪽에서 바뀌었으면 오감 쪽을 우선한다.
 */
@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger('GoogleCalendar');
  private readonly running = new Map<string, Promise<SyncResult>>();

  constructor(private readonly prisma: PrismaService, private readonly api: GoogleApi) {}

  get configured(): boolean {
    return loadConfig().google.enabled;
  }

  // ───────────────────────── 연결 ─────────────────────────

  async status(auth: AuthContext) {
    const link = await this.prisma.googleCalendarLink.findUnique({ where: { userId: auth.userId } });
    return {
      configured: this.configured,
      connected: !!link,
      email: link?.googleEmail ?? null,
      lastSyncedAt: link?.lastSyncedAt ?? null,
      lastError: link?.lastError ?? null,
    };
  }

  /** 구글 동의 화면 주소와, 브라우저에 묶을 1회용 값(nonce) */
  connectUrl(auth: AuthContext, redirectUri: string): { url: string; nonce: string } {
    if (!this.configured) throw new BadRequestException('구글 캘린더 연동이 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.');
    const nonce = randomBytes(16).toString('base64url');
    const state = seal(JSON.stringify({ u: auth.userId, o: auth.organizationId, n: nonce, exp: Date.now() + 10 * 60_000 }), STATE_AAD);
    return { url: this.api.authUrl(redirectUri, state), nonce };
  }

  async completeConnect(auth: AuthContext, code: string, state: string, nonce: string | undefined, redirectUri: string): Promise<void> {
    let s: { u: string; o: string; n: string; exp: number };
    try {
      s = JSON.parse(open(state, STATE_AAD));
    } catch {
      throw new BadRequestException('잘못된 연결 요청입니다.');
    }
    if (s.u !== auth.userId || s.o !== auth.organizationId || !nonce || s.n !== nonce || s.exp < Date.now()) {
      throw new BadRequestException('연결 요청이 만료되었거나 다른 브라우저에서 시작되었습니다. 다시 시도해 주세요.');
    }
    const tok = await this.api.exchangeCode(code, redirectUri);
    if (!tok.refresh_token) throw new BadRequestException('구글에서 오프라인 접근 권한을 받지 못했습니다. 다시 시도해 주세요.');
    if (!(tok.scope ?? '').includes('calendar.events')) throw new BadRequestException('캘린더 접근 권한에 동의해 주세요.');
    const email = emailFromIdToken(tok.id_token) ?? '(알 수 없음)';
    const existing = await this.prisma.googleCalendarLink.findUnique({ where: { userId: auth.userId } });
    const data = {
      googleEmail: email,
      refreshTokenSealed: seal(tok.refresh_token, TOKEN_AAD),
      accessTokenSealed: seal(tok.access_token, TOKEN_AAD),
      accessExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
      lastError: null,
    };
    if (existing && existing.googleEmail !== email) {
      // 다른 구글 계정으로 바꾸면 처음부터 다시 맞춘다
      await this.prisma.googleEventLink.deleteMany({ where: { userId: auth.userId } });
      await this.prisma.googleCalendarLink.update({ where: { userId: auth.userId }, data: { ...data, syncToken: null, pushedThrough: null, lastSyncedAt: null } });
    } else if (existing) {
      await this.prisma.googleCalendarLink.update({ where: { userId: auth.userId }, data });
    } else {
      await this.prisma.googleCalendarLink.create({ data: { ...data, organizationId: auth.organizationId, userId: auth.userId } });
    }
    trackPending(this.sync(auth.userId, { force: true }));
  }

  async disconnect(auth: AuthContext) {
    const link = await this.prisma.googleCalendarLink.findUnique({ where: { userId: auth.userId } });
    if (!link) throw new NotFoundException('연결된 구글 캘린더가 없습니다.');
    try {
      await this.api.revoke(open(link.refreshTokenSealed, TOKEN_AAD));
    } catch {
      /* 이미 해제된 토큰 */
    }
    // 구글에서 가져온 일정은 오감에 남겨 두고, 대응 관계만 지운다
    await this.prisma.$transaction([
      this.prisma.googleEventLink.deleteMany({ where: { userId: auth.userId } }),
      this.prisma.googleCalendarLink.delete({ where: { userId: auth.userId } }),
    ]);
    return { ok: true };
  }

  // ───────────────────────── 동기화 진입점 ─────────────────────────

  /** 오감 일정이 바뀐 뒤: 연결된 사용자에게 보내기만 (응답을 막지 않음) */
  schedulePush(organizationId: string): void {
    if (!this.configured) return;
    trackPending(
      this.prisma.googleCalendarLink
        .findMany({ where: { organizationId }, select: { userId: true } })
        .then((links) => Promise.all(links.map((l) => this.sync(l.userId, { pull: false, force: true }).catch(() => undefined)))),
    );
  }

  /** 화면에서 '지금 동기화' 또는 캘린더 열 때 (1분 안에 이미 했으면 건너뜀) */
  async syncNow(auth: AuthContext, force = false): Promise<SyncResult> {
    if (!this.configured) throw new BadRequestException('구글 캘린더 연동이 설정되지 않았습니다.');
    const link = await this.prisma.googleCalendarLink.findUnique({ where: { userId: auth.userId }, select: { id: true } });
    if (!link) throw new NotFoundException('연결된 구글 캘린더가 없습니다.');
    return this.sync(auth.userId, { force });
  }

  /** 크론: 연결된 모든 사용자 */
  async syncAll(): Promise<{ users: number; failed: number }> {
    if (!this.configured) return { users: 0, failed: 0 };
    const links = await this.prisma.googleCalendarLink.findMany({ select: { userId: true } });
    let failed = 0;
    for (const l of links) await this.sync(l.userId, { force: true }).catch(() => failed++);
    return { users: links.length, failed };
  }

  sync(userId: string, opts: { pull?: boolean; force?: boolean } = {}): Promise<SyncResult> {
    const key = `${userId}:${opts.pull === false ? 'push' : 'full'}`;
    const cur = this.running.get(key);
    if (cur) return cur;
    const p = this.run(userId, opts).finally(() => this.running.delete(key));
    this.running.set(key, p);
    return p;
  }

  private async run(userId: string, opts: { pull?: boolean; force?: boolean }): Promise<SyncResult> {
    const link = await this.prisma.googleCalendarLink.findUnique({ where: { userId } });
    if (!link) return { pulled: 0, pushed: 0, deleted: 0, skipped: true };
    if (!opts.force && link.lastSyncedAt && Date.now() - link.lastSyncedAt.getTime() < MIN_SYNC_INTERVAL_MS) {
      return { pulled: 0, pushed: 0, deleted: 0, skipped: true };
    }
    const result: SyncResult = { pulled: 0, pushed: 0, deleted: 0 };
    try {
      const token = await this.accessToken(link);
      if (opts.pull !== false) result.pulled = await this.pull(link, token);
      const pushed = await this.push(link, token);
      result.pushed = pushed.pushed;
      result.deleted = pushed.deleted;
      await this.prisma.googleCalendarLink.update({ where: { userId }, data: { lastSyncedAt: new Date(), lastError: null } });
      // 구글에서 바뀐 일정을 다른 참석자의 구글 캘린더에도 전한다
      if (result.pulled > 0) this.schedulePush(link.organizationId);
      return result;
    } catch (e) {
      const msg = e instanceof GoogleApiError
        ? e.reason === 'invalid_grant' || e.status === 401
          ? '구글 연결이 해제되었습니다. 다시 연결해 주세요.'
          : `구글 캘린더 오류 (${e.status})`
        : '동기화 중 오류가 발생했습니다.';
      this.logger.warn(`동기화 실패: ${e instanceof GoogleApiError ? e.message : (e as Error).message}`);
      await this.prisma.googleCalendarLink.update({ where: { userId }, data: { lastError: msg } }).catch(() => undefined);
      throw e;
    }
  }

  private async accessToken(link: GoogleCalendarLink): Promise<string> {
    if (link.accessTokenSealed && link.accessExpiresAt && link.accessExpiresAt.getTime() > Date.now()) {
      return open(link.accessTokenSealed, TOKEN_AAD);
    }
    const tok = await this.api.refresh(open(link.refreshTokenSealed, TOKEN_AAD));
    await this.prisma.googleCalendarLink.update({
      where: { id: link.id },
      data: {
        accessTokenSealed: seal(tok.access_token, TOKEN_AAD),
        accessExpiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
        ...(tok.refresh_token ? { refreshTokenSealed: seal(tok.refresh_token, TOKEN_AAD) } : {}),
      },
    });
    return tok.access_token;
  }

  private viewUrl(eventId: string): string | undefined {
    const base = (process.env.PUBLIC_SITE_URL ?? '').replace(/\/$/, '');
    return base ? `${base}/admin/calendar?event=${eventId}` : undefined;
  }

  // ───────────────────────── 구글 → 오감 ─────────────────────────

  private async pull(link: GoogleCalendarLink, token: string): Promise<number> {
    const items: GoogleEvent[] = [];
    let syncToken = link.syncToken ?? undefined;
    let nextSyncToken: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      items.length = 0;
      let pageToken: string | undefined;
      try {
        do {
          const page = await this.api.listEvents(token, link.calendarId, syncToken
            ? { syncToken, pageToken }
            : { timeMin: new Date(Date.now() - PULL_WINDOW_DAYS * 86_400_000).toISOString(), pageToken });
          items.push(...(page.items ?? []));
          pageToken = page.nextPageToken;
          nextSyncToken = page.nextSyncToken ?? nextSyncToken;
        } while (pageToken && items.length < 5000);
        break;
      } catch (e) {
        // 동기화 토큰 만료 → 처음부터 다시
        if (e instanceof GoogleApiError && e.status === 410 && syncToken) {
          syncToken = undefined;
          continue;
        }
        throw e;
      }
    }
    // 반복 일정 본체를 회차 예외보다 먼저 처리
    items.sort((a, b) => Number(!!a.recurringEventId) - Number(!!b.recurringEventId));
    let changed = 0;
    for (const g of items) {
      try {
        if (await this.applyGoogle(link, g)) changed++;
      } catch (e) {
        this.logger.warn(`구글 일정 반영 실패: ${(e as Error).message}`);
      }
    }
    await this.prisma.googleCalendarLink.update({ where: { id: link.id }, data: { syncToken: nextSyncToken ?? null } });
    return changed;
  }

  private async findLink(userId: string, g: GoogleEvent): Promise<(GoogleEventLink & { event: CalendarEvent }) | null> {
    const byGoogle = await this.prisma.googleEventLink.findUnique({ where: { userId_googleEventId: { userId, googleEventId: g.id } }, include: { event: true } });
    if (byGoogle) return byGoogle;
    // 오감이 보낸 일정인데 대응 기록이 없는 경우(재연결 등): 오감 id 로 다시 잇는다
    const oogamId = g.extendedProperties?.private?.oogamEventId;
    if (!oogamId || !/^[0-9a-f-]{36}$/i.test(oogamId)) return null;
    const link = await this.prisma.googleCalendarLink.findUnique({ where: { userId }, select: { organizationId: true } });
    const ev = await this.prisma.calendarEvent.findFirst({
      where: { id: oogamId, organizationId: link?.organizationId, OR: [{ createdById: userId }, { attendees: { some: { userId } } }] },
    });
    if (!ev) return null;
    await this.prisma.googleEventLink.deleteMany({ where: { userId, eventId: ev.id } });
    const created = await this.prisma.googleEventLink.create({
      data: { userId, eventId: ev.id, googleEventId: g.id, origin: 'OOGAM', oogamUpdatedAt: EPOCH, googleUpdated: null },
    });
    return { ...created, event: ev };
  }

  /** 구글 일정 하나를 오감에 반영. 바뀐 것이 있으면 true */
  private async applyGoogle(link: GoogleCalendarLink, g: GoogleEvent): Promise<boolean> {
    const userId = link.userId;
    const row = await this.findLink(userId, g);
    if (row?.ignored) return false;
    if (row && g.updated && row.googleUpdated === g.updated) return false; // 오감이 보낸 그대로

    // 반복 일정의 한 회차
    if (g.recurringEventId) return this.applyInstance(link, g, row);

    if (g.status === 'cancelled') {
      if (!row) return false;
      if (row.event.createdById === userId && !row.event.deletedAt) {
        await this.prisma.calendarEvent.update({ where: { id: row.eventId }, data: { deletedAt: new Date() } });
        await this.prisma.googleEventLink.delete({ where: { id: row.id } });
        return true;
      }
      // 참석자가 자기 구글에서 지운 일정: 다시 보내지 않는다
      await this.prisma.googleEventLink.update({ where: { id: row.id }, data: { ignored: true } });
      return false;
    }

    const f = fromGoogle(g);
    if (!f) return false;

    if (row) {
      const ev = await this.prisma.calendarEvent.findUnique({ where: { id: row.eventId }, include: { resources: { select: { resourceId: true } } } });
      if (!ev || ev.deletedAt) return false;
      const forceRepush = () => this.prisma.googleEventLink.update({ where: { id: row.id }, data: { oogamUpdatedAt: EPOCH } });
      if (ev.createdById !== userId) {
        // 작성자가 아니면 구글 쪽 수정은 반영하지 않고 오감 내용으로 되돌린다
        await forceRepush();
        return false;
      }
      if (sameFields(f, mapped(ev))) {
        await this.prisma.googleEventLink.update({ where: { id: row.id }, data: { googleUpdated: g.updated ?? null } });
        return false;
      }
      // 오감에서도 바뀌었으면 오감 우선
      if (ev.updatedAt.getTime() > row.oogamUpdatedAt.getTime()) return false;
      // 회의실을 잡은 일정의 시간 변경은 중복 예약 검사가 필요하므로 오감에서만 바꾼다
      const timeChanged = f.startAt.getTime() !== ev.startAt.getTime() || f.endAt.getTime() !== ev.endAt.getTime() || f.allDay !== ev.allDay || (f.recurrence ?? '') !== (ev.recurrence ?? '');
      if (timeChanged && ev.resources.length) {
        await forceRepush();
        return false;
      }
      const data: Prisma.CalendarEventUpdateInput = ev.kind === 'LEAVE' ? { ...f, title: ev.title } : { ...f };
      const updated = await this.prisma.calendarEvent.update({ where: { id: ev.id }, data });
      await this.prisma.googleEventLink.update({ where: { id: row.id }, data: { oogamUpdatedAt: updated.updatedAt, googleUpdated: g.updated ?? null } });
      return true;
    }

    // 구글에서 새로 만든 일정 → 본인 비공개 일정으로 가져온다
    const created = await this.prisma.calendarEvent.create({
      data: { organizationId: link.organizationId, createdById: userId, isPrivate: true, kind: 'EVENT', ...f },
    });
    await this.prisma.googleEventLink.create({
      data: { userId, eventId: created.id, googleEventId: g.id, origin: 'GOOGLE', oogamUpdatedAt: created.updatedAt, googleUpdated: g.updated ?? null },
    });
    return true;
  }

  private async applyInstance(link: GoogleCalendarLink, g: GoogleEvent, row: (GoogleEventLink & { event: CalendarEvent }) | null): Promise<boolean> {
    const userId = link.userId;
    const master = await this.prisma.googleEventLink.findUnique({
      where: { userId_googleEventId: { userId, googleEventId: g.recurringEventId! } },
      include: { event: true },
    });
    if (!master || master.event.deletedAt || master.event.createdById !== userId) return false;
    const orig = g.originalStartTime?.dateTime ? new Date(g.originalStartTime.dateTime) : g.originalStartTime?.date ? new Date(`${g.originalStartTime.date}T00:00:00.000Z`) : null;
    if (!orig || Number.isNaN(orig.getTime())) return false;
    const addExdate = async () => {
      if (master.event.exdates.some((x) => x.getTime() === orig.getTime())) return;
      const u = await this.prisma.calendarEvent.update({ where: { id: master.eventId }, data: { exdates: { push: orig } } });
      await this.prisma.googleEventLink.update({ where: { id: master.id }, data: { oogamUpdatedAt: u.updatedAt } });
    };

    if (g.status === 'cancelled') {
      await addExdate();
      if (row && !row.event.deletedAt) {
        await this.prisma.calendarEvent.update({ where: { id: row.eventId }, data: { deletedAt: new Date() } });
        await this.prisma.googleEventLink.delete({ where: { id: row.id } });
      }
      return true;
    }
    const f = fromGoogle(g);
    if (!f) return false;
    if (row) {
      if (row.event.deletedAt || row.event.createdById !== userId || sameFields(f, mapped(row.event))) return false;
      const u = await this.prisma.calendarEvent.update({ where: { id: row.eventId }, data: { ...f, recurrence: null, exdates: [] } });
      await this.prisma.googleEventLink.update({ where: { id: row.id }, data: { oogamUpdatedAt: u.updatedAt, googleUpdated: g.updated ?? null } });
      return true;
    }
    await addExdate();
    const m = master.event;
    const created = await this.prisma.calendarEvent.create({
      data: {
        organizationId: m.organizationId, createdById: userId, isPrivate: m.isPrivate, kind: m.kind, leaveType: m.leaveType,
        projectId: m.projectId, departmentId: m.departmentId, seriesId: m.id, originalStartAt: orig, ...f, recurrence: null, exdates: [],
      },
    });
    await this.prisma.googleEventLink.create({
      data: { userId, eventId: created.id, googleEventId: g.id, origin: master.origin, oogamUpdatedAt: created.updatedAt, googleUpdated: g.updated ?? null },
    });
    return true;
  }

  // ───────────────────────── 오감 → 구글 ─────────────────────────

  private involved(ev: EventWithAttendees, userId: string): boolean {
    if (ev.deletedAt) return false;
    if (ev.createdById === userId) return true;
    if (ev.isPrivate) return false;
    return ev.attendees.some((a) => a.userId === userId && a.response !== 'DECLINED');
  }

  private async push(link: GoogleCalendarLink, token: string): Promise<{ pushed: number; deleted: number }> {
    const userId = link.userId;
    const startedAt = new Date();
    const since = link.pushedThrough;
    const mine: Prisma.CalendarEventWhereInput = {
      OR: [{ createdById: userId }, { attendees: { some: { userId } } }, { googleLinks: { some: { userId } } }],
    };
    const where: Prisma.CalendarEventWhereInput = since
      ? { organizationId: link.organizationId, AND: [mine, { OR: [{ updatedAt: { gt: since } }, { attendees: { some: { userId, updatedAt: { gt: since } } } }, { googleLinks: { some: { userId, oogamUpdatedAt: EPOCH } } }] }] }
      : { organizationId: link.organizationId, AND: [mine, { deletedAt: null }, { OR: [{ endAt: { gte: new Date(Date.now() - PULL_WINDOW_DAYS * 86_400_000) } }, { recurrence: { not: null } }] }] };
    const events = await this.prisma.calendarEvent.findMany({
      where,
      include: { attendees: { select: { userId: true, response: true } }, resources: { select: { resourceId: true } } },
      orderBy: { updatedAt: 'asc' },
      take: MAX_PUSH,
    });
    const links = new Map(
      (await this.prisma.googleEventLink.findMany({ where: { userId, eventId: { in: events.map((e) => e.id) } } })).map((l) => [l.eventId, l]),
    );
    let pushed = 0;
    let deleted = 0;
    for (const ev of events) {
      const row = links.get(ev.id);
      if (row?.ignored) continue;
      if (!this.involved(ev, userId)) {
        if (row) {
          await this.api.deleteEvent(token, link.calendarId, row.googleEventId);
          await this.prisma.googleEventLink.delete({ where: { id: row.id } });
          deleted++;
        }
        continue;
      }
      if (row && row.oogamUpdatedAt.getTime() === ev.updatedAt.getTime()) continue;
      const body = toGoogle(ev, this.viewUrl(ev.id));
      let res: GoogleEvent;
      try {
        res = row ? await this.api.updateEvent(token, link.calendarId, row.googleEventId, body) : await this.api.insertEvent(token, link.calendarId, body);
      } catch (e) {
        // 구글에서 지워진 일정: 작성자면 다시 만들고, 참석자면 더 보내지 않는다
        if (row && e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) {
          if (ev.createdById !== userId) {
            await this.prisma.googleEventLink.update({ where: { id: row.id }, data: { ignored: true } });
            continue;
          }
          res = await this.api.insertEvent(token, link.calendarId, body);
        } else {
          throw e;
        }
      }
      await this.prisma.googleEventLink.upsert({
        where: { userId_eventId: { userId, eventId: ev.id } },
        update: { googleEventId: res.id, googleUpdated: res.updated ?? null, oogamUpdatedAt: ev.updatedAt },
        create: { userId, eventId: ev.id, googleEventId: res.id, origin: 'OOGAM', googleUpdated: res.updated ?? null, oogamUpdatedAt: ev.updatedAt },
      });
      pushed++;
    }
    // 한 번에 다 못 보냈으면 다음에 이어서 보내도록 마지막 처리 시각까지만 기록
    const through = events.length >= MAX_PUSH ? events[events.length - 1].updatedAt : startedAt;
    await this.prisma.googleCalendarLink.update({ where: { id: link.id }, data: { pushedThrough: through } });
    return { pushed, deleted };
  }
}
