import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { open, seal } from '../../common/crypto/secret-box';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildIcs, expandIcs, type ExternalOccurrence } from './ics';

const FEED_AAD = 'calendar-feed';
const EXT_AAD = 'external-calendar';
const MAX_EXTERNAL_PER_USER = 10;
const CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_ICS_BYTES = 5 * 1024 * 1024;
/** 피드에 담는 기간: 지난 90일 ~ 앞으로 400일 */
const FEED_PAST_DAYS = 90;
const FEED_FUTURE_DAYS = 400;

/** 가져올 수 있는 iCal 주소의 호스트 (SSRF 방지: 그 외 주소는 거부) */
const ALLOWED_HOSTS = [/^calendar\.google\.com$/, /^outlook\.office365\.com$/, /^outlook\.live\.com$/, /^p\d{1,3}-caldav\.icloud\.com$/];

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function normalizeIcalUrl(raw: string): URL {
  let s = raw.trim();
  if (/^webcals?:\/\//i.test(s)) s = s.replace(/^webcals?:\/\//i, 'https://');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new BadRequestException('주소 형식이 올바르지 않습니다.');
  }
  if (u.protocol !== 'https:') throw new BadRequestException('https 주소만 사용할 수 있습니다.');
  if (u.username || u.password || (u.port && u.port !== '443')) throw new BadRequestException('사용할 수 없는 주소입니다.');
  if (!ALLOWED_HOSTS.some((r) => r.test(u.hostname))) {
    throw new BadRequestException('구글 캘린더의 "비공개 주소(iCal 형식)"만 연결할 수 있습니다.');
  }
  if (u.hostname === 'calendar.google.com' && !/^\/calendar\/ical\/.+\.ics$/.test(u.pathname)) {
    throw new BadRequestException('구글 캘린더 설정의 "비공개 주소(iCal 형식)"(…/basic.ics)를 붙여 넣어 주세요.');
  }
  return u;
}

function hintOf(u: URL): string {
  const tail = u.pathname.replace(/\/basic\.ics$/, '').slice(-6);
  return `${u.hostname} …${tail}`;
}

/** 허용 호스트에서만 iCal 을 받는다. 리디렉션은 허용 호스트로 가는 경우 2회까지 */
async function fetchIcs(url: URL): Promise<string> {
  let current = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: 'text/calendar, */*;q=0.1', 'user-agent': 'OOGAM-Workspace-Calendar/1.0' },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`리디렉션 주소 없음 (${res.status})`);
      current = normalizeIcalUrl(new URL(loc, current).toString());
      continue;
    }
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      throw new Error('주소가 만료되었거나 재설정되었습니다. 구글 캘린더에서 비공개 주소를 다시 복사해 주세요.');
    }
    if (!res.ok || !res.body) throw new Error(`가져오기 실패 (HTTP ${res.status})`);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ICS_BYTES) {
        await reader.cancel();
        throw new Error('캘린더가 너무 큽니다 (최대 5MB).');
      }
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new Error('iCal 형식이 아닙니다.');
    return text;
  }
  throw new Error('리디렉션이 너무 많습니다.');
}

@Injectable()
export class CalendarSyncService {
  constructor(private readonly prisma: PrismaService) {}

  private feedUrl(token: string) {
    const base = (process.env.PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
    return `${base}/api/v1/calendar/feed/${token}.ics`;
  }

  // ───────────── 내보내기: 오감 일정 → 구글 캘린더 구독 ─────────────

  async getFeed(auth: AuthContext) {
    const feed = await this.prisma.calendarFeed.findUnique({ where: { userId: auth.userId } });
    if (!feed) return { url: null, createdAt: null, lastAccessedAt: null };
    return { url: this.feedUrl(open(feed.tokenSealed, FEED_AAD)), createdAt: feed.createdAt, lastAccessedAt: feed.lastAccessedAt };
  }

  /** 새 주소 발급(기존 주소는 즉시 무효) */
  async rotateFeed(auth: AuthContext) {
    const token = randomBytes(32).toString('base64url');
    const data = { tokenHash: sha256(token), tokenSealed: seal(token, FEED_AAD), lastAccessedAt: null };
    const feed = await this.prisma.calendarFeed.upsert({
      where: { userId: auth.userId },
      create: { organizationId: auth.organizationId, userId: auth.userId, ...data },
      update: data,
    });
    return { url: this.feedUrl(token), createdAt: feed.createdAt, lastAccessedAt: null };
  }

  async deleteFeed(auth: AuthContext) {
    await this.prisma.calendarFeed.deleteMany({ where: { userId: auth.userId } });
    return { ok: true };
  }

  /** 공개 구독 주소 (토큰이 곧 인증). 활성 구성원이 아니면 404 */
  async renderFeed(token: string): Promise<string> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new NotFoundException();
    const feed = await this.prisma.calendarFeed.findUnique({ where: { tokenHash: sha256(token) } });
    if (!feed) throw new NotFoundException();
    const member = await this.prisma.membership.findFirst({
      where: { organizationId: feed.organizationId, userId: feed.userId, user: { status: 'ACTIVE' } },
      select: { user: { select: { name: true } } },
    });
    if (!member) throw new NotFoundException();
    const now = new Date();
    const from = new Date(now.getTime() - FEED_PAST_DAYS * 86_400_000);
    const to = new Date(now.getTime() + FEED_FUTURE_DAYS * 86_400_000);
    const events = await this.prisma.calendarEvent.findMany({
      where: {
        organizationId: feed.organizationId,
        deletedAt: null,
        // 내가 만든 일정 + 초대받아 거절하지 않은 일정 (반복 일정은 기간과 무관하게 포함)
        OR: [{ createdById: feed.userId }, { attendees: { some: { userId: feed.userId, response: { not: 'DECLINED' } } } }],
        AND: [{ OR: [{ startAt: { lt: to }, endAt: { gte: from } }, { recurrence: { not: null } }] }],
      },
      orderBy: { startAt: 'asc' },
      take: 3000,
    });
    // 접근 기록은 1시간에 한 번만 갱신 (구글이 자주 가져감)
    if (!feed.lastAccessedAt || now.getTime() - feed.lastAccessedAt.getTime() > 3_600_000) {
      await this.prisma.calendarFeed.update({ where: { id: feed.id }, data: { lastAccessedAt: now } }).catch(() => undefined);
    }
    const base = (process.env.PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
    return buildIcs(
      `오감 일정 (${member.user.name})`,
      events.map((e) => ({ ...e, url: `${base}/admin/calendar?event=${e.id}` })),
      now,
    );
  }

  // ───────────── 가져오기: 구글 캘린더 → 오감 (본인에게만 읽기 전용) ─────────────

  private present(c: { id: string; name: string; color: string; urlHint: string; fetchedAt: Date | null; lastError: string | null; createdAt: Date }) {
    return { id: c.id, name: c.name, color: c.color, urlHint: c.urlHint, fetchedAt: c.fetchedAt, lastError: c.lastError, createdAt: c.createdAt };
  }

  async listExternal(auth: AuthContext) {
    const rows = await this.prisma.externalCalendar.findMany({ where: { userId: auth.userId, organizationId: auth.organizationId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => this.present(r));
  }

  async addExternal(auth: AuthContext, dto: { name: string; url: string; color?: string }) {
    const count = await this.prisma.externalCalendar.count({ where: { userId: auth.userId } });
    if (count >= MAX_EXTERNAL_PER_USER) throw new BadRequestException(`외부 캘린더는 최대 ${MAX_EXTERNAL_PER_USER}개까지 연결할 수 있습니다.`);
    const url = normalizeIcalUrl(dto.url);
    // 저장 전에 실제로 받아 보고 형식을 확인한다
    let text: string;
    try {
      text = await fetchIcs(url);
      expandIcs(text, new Date(), new Date(Date.now() + 86_400_000));
    } catch (e) {
      throw new BadRequestException(`캘린더를 가져오지 못했습니다: ${(e as Error).message}`);
    }
    const row = await this.prisma.externalCalendar.create({
      data: {
        organizationId: auth.organizationId,
        userId: auth.userId,
        name: dto.name.trim() || '구글 캘린더',
        color: dto.color ?? '#4285f4',
        urlSealed: seal(url.toString(), EXT_AAD),
        urlHint: hintOf(url),
        cacheIcs: text,
        fetchedAt: new Date(),
      },
    });
    return this.present(row);
  }

  async updateExternal(auth: AuthContext, id: string, dto: { name?: string; color?: string }) {
    const row = await this.requireExternal(auth, id);
    const updated = await this.prisma.externalCalendar.update({
      where: { id: row.id },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() || row.name } : {}), ...(dto.color ? { color: dto.color } : {}) },
    });
    return this.present(updated);
  }

  async removeExternal(auth: AuthContext, id: string) {
    const row = await this.requireExternal(auth, id);
    await this.prisma.externalCalendar.delete({ where: { id: row.id } });
    return { ok: true };
  }

  private async requireExternal(auth: AuthContext, id: string) {
    const row = await this.prisma.externalCalendar.findFirst({ where: { id, userId: auth.userId, organizationId: auth.organizationId } });
    if (!row) throw new NotFoundException('연결된 캘린더를 찾을 수 없습니다.');
    return row;
  }

  /** 캐시가 오래됐으면 다시 받는다. 실패하면 이전 캐시를 그대로 쓰고 오류를 기록 */
  private async ensureFresh(row: Awaited<ReturnType<CalendarSyncService['requireExternal']>>, force = false) {
    if (!force && row.cacheIcs && row.fetchedAt && Date.now() - row.fetchedAt.getTime() < CACHE_TTL_MS) return row;
    try {
      const text = await fetchIcs(normalizeIcalUrl(open(row.urlSealed, EXT_AAD)));
      return await this.prisma.externalCalendar.update({ where: { id: row.id }, data: { cacheIcs: text, fetchedAt: new Date(), lastError: null } });
    } catch (e) {
      const msg = ((e as Error).name === 'TimeoutError' ? '응답 시간 초과' : (e as Error).message).slice(0, 300);
      return await this.prisma.externalCalendar.update({ where: { id: row.id }, data: { lastError: msg, ...(force ? {} : { fetchedAt: new Date() }) } });
    }
  }

  async refreshExternal(auth: AuthContext, id: string) {
    const row = await this.ensureFresh(await this.requireExternal(auth, id), true);
    return this.present(row);
  }

  /** 기간 안의 외부 일정 (연결한 본인만) */
  async externalEvents(auth: AuthContext, fromIso: string, toIso: string) {
    const from = new Date(fromIso);
    const to = new Date(toIso);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new BadRequestException('조회 기간이 올바르지 않습니다.');
    if (to.getTime() - from.getTime() > 400 * 86_400_000) throw new BadRequestException('조회 범위는 최대 400일입니다.');
    const rows = await this.prisma.externalCalendar.findMany({ where: { userId: auth.userId, organizationId: auth.organizationId }, orderBy: { createdAt: 'asc' } });
    const fresh = await Promise.all(rows.map((r) => this.ensureFresh(r)));
    const calendars = fresh.map((r) => {
      let events: (ExternalOccurrence & { id: string })[] = [];
      let error = r.lastError;
      if (r.cacheIcs) {
        try {
          events = expandIcs(r.cacheIcs, from, to).map((e) => ({ ...e, id: `${r.id}:${e.uid}:${e.startAt}` }));
        } catch (err) {
          error = `캘린더 형식 오류: ${(err as Error).message}`.slice(0, 300);
        }
      }
      return { ...this.present(r), lastError: error, events };
    });
    return { calendars };
  }
}
