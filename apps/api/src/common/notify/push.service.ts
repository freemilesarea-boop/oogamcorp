import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import webpush from 'web-push';
import { loadConfig } from '../../config/configuration';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 서버리스 환경에서 응답 후에도 끝까지 실행해야 하는 비동기 작업 모음.
 * Next 라우트가 after() 로 drainPending() 을 기다려 함수가 먼저 종료되지 않게 한다.
 */
const PENDING_KEY = '__oogamPending';
type PendingSet = Set<Promise<unknown>>;
function pendingSet(): PendingSet {
  const g = globalThis as unknown as Record<string, PendingSet | undefined>;
  return (g[PENDING_KEY] ??= new Set());
}
export function trackPending(p: Promise<unknown>): void {
  const set = pendingSet();
  const tracked = p.catch(() => undefined).finally(() => set.delete(tracked));
  set.add(tracked);
}
export async function drainPending(): Promise<void> {
  const set = pendingSet();
  while (set.size) await Promise.allSettled([...set]);
}

/** 알려진 브라우저 푸시 서비스만 허용 (임의 URL 로의 서버 요청 차단) */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

export interface PushPayload {
  title: string;
  body?: string;
  link?: string;
  tag?: string;
  /** 앱 아이콘에 표시할 숫자 (안 읽은 메시지 수). 없으면 점만 표시 */
  badge?: number;
}

const MAX_SUBSCRIPTIONS_PER_USER = 10;

@Injectable()
export class PushService {
  private readonly logger = new Logger('Push');
  constructor(private readonly prisma: PrismaService) {}

  get enabled(): boolean {
    return loadConfig().push.enabled;
  }

  publicKey(): { enabled: boolean; publicKey: string | null } {
    const c = loadConfig().push;
    return { enabled: c.enabled, publicKey: c.enabled ? (c.publicKey ?? null) : null };
  }

  async subscribe(userId: string, sub: { endpoint: string; p256dh: string; auth: string }, userAgent?: string) {
    if (!isAllowedPushEndpoint(sub.endpoint)) throw new BadRequestException('지원하지 않는 푸시 서비스입니다.');
    // 같은 기기에서 다른 계정으로 로그인한 경우 구독을 새 사용자에게 넘긴다
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      update: { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: userAgent?.slice(0, 300) ?? null },
      create: { userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, userAgent: userAgent?.slice(0, 300) ?? null },
    });
    const all = await this.prisma.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (all.length > MAX_SUBSCRIPTIONS_PER_USER) {
      await this.prisma.pushSubscription.deleteMany({ where: { id: { in: all.slice(MAX_SUBSCRIPTIONS_PER_USER).map((s) => s.id) } } });
    }
    return { ok: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
    return { ok: true };
  }

  async count(userId: string) {
    return this.prisma.pushSubscription.count({ where: { userId } });
  }

  /** 응답을 막지 않고 백그라운드로 발송 (서버리스에서는 after() 가 완료를 기다림) */
  dispatch(userIds: string[], payload: PushPayload): void {
    if (!this.enabled || userIds.length === 0) return;
    // 트랜잭션 커밋 이후에 실행되도록 한 틱 미룬다
    trackPending(new Promise((r) => setImmediate(r)).then(() => this.sendNow(userIds, payload)));
  }

  /** 받는 사람마다 내용(예: 아이콘 숫자)이 다른 푸시를 백그라운드로 발송 */
  dispatchEach(items: { userId: string; payload: PushPayload }[]): void {
    if (!this.enabled || items.length === 0) return;
    trackPending(new Promise((r) => setImmediate(r)).then(() => Promise.all(items.map((i) => this.sendNow([i.userId], i.payload)))));
  }

  async sendNow(userIds: string[], payload: PushPayload): Promise<{ sent: number; removed: number }> {
    const c = loadConfig().push;
    if (!c.enabled || !c.publicKey || !c.privateKey) return { sent: 0, removed: 0 };
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId: { in: userIds } } });
    const body = JSON.stringify({
      title: payload.title.slice(0, 120),
      body: payload.body?.slice(0, 300),
      link: payload.link && payload.link.startsWith('/') ? payload.link : '/admin/notifications',
      tag: payload.tag,
      ...(typeof payload.badge === 'number' ? { badge: Math.max(0, Math.min(9999, Math.floor(payload.badge))) } : {}),
    });
    let sent = 0;
    const dead: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
            vapidDetails: { subject: c.subject, publicKey: c.publicKey!, privateKey: c.privateKey! },
            TTL: 60 * 60 * 24,
            urgency: 'high',
            timeout: 8000,
          });
          sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) dead.push(s.id);
          else this.logger.warn(`푸시 발송 실패 (status ${status ?? 'n/a'})`);
        }
      }),
    );
    if (dead.length) await this.prisma.pushSubscription.deleteMany({ where: { id: { in: dead } } });
    if (sent) {
      await this.prisma.pushSubscription.updateMany({
        where: { id: { in: subs.filter((s) => !dead.includes(s.id)).map((s) => s.id) } },
        data: { lastUsedAt: new Date() },
      });
    }
    return { sent, removed: dead.length };
  }
}
