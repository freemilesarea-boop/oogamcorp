import { createHmac } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { webhookUrlError } from '@oogam/shared';

/** 다시 시도하면 성공할 수 있는 실패 (네트워크·시간 초과·5xx·429) */
export class RetryableError extends Error {}

/** 내부망·루프백·링크 로컬·메타데이터·사설·예약 대역 (SSRF 차단) */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 6) {
    // IPv4 매핑·호환 주소(::ffff:…, ::a.b.c.d)는 우회 경로가 될 수 있어 모두 차단 (공인 IPv4 는 A 레코드로 연결)
    if (/^::(ffff:)?[0-9a-f.:]*$/i.test(address) && address !== '::') return true;
    return blocked.check(address, 'ipv6');
  }
  return blocked.check(address, 'ipv4');
}

export type Resolver = (host: string) => Promise<LookupAddress[]>;
const defaultResolver: Resolver = (host) =>
  new Promise((resolve, reject) => dnsLookup(host, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))));

export interface WebhookResult {
  status: number;
}

/**
 * 웹훅 발송. https 만, DNS 확인 후 모든 주소가 공인 주소일 때만, 확인한 주소로 고정해 연결(DNS 재바인딩 방지),
 * 리다이렉트를 따라가지 않고, 5초 제한, 응답 본문은 읽지 않는다(최대 4KB 버림).
 * 서명: X-Oogam-Timestamp + X-Oogam-Signature: sha256=HMAC(secret, `${timestamp}.${body}`)
 */
export class WebhookSender {
  constructor(
    private readonly resolver: Resolver = defaultResolver,
    private readonly timeoutMs = 5_000,
  ) {}

  /** 주소 검사 + 연결할 IP 결정 (차단 대상이면 예외 — 재시도하지 않음) */
  async resolveTarget(url: string): Promise<{ url: URL; address: string; family: 4 | 6 }> {
    const err = webhookUrlError(url);
    if (err) throw new Error(err);
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (/^(localhost|metadata(\.google\.internal)?)$/i.test(host) || /\.(localhost|internal|local)$/i.test(host)) throw new Error('내부 주소로는 보낼 수 없습니다.');
    let addrs: LookupAddress[];
    if (isIP(host)) addrs = [{ address: host, family: isIP(host) as 4 | 6 }];
    else {
      try {
        addrs = await this.resolver(host);
      } catch {
        throw new RetryableError('주소를 찾을 수 없습니다(DNS).');
      }
    }
    if (!addrs.length) throw new RetryableError('주소를 찾을 수 없습니다(DNS).');
    if (addrs.some((a) => isBlockedAddress(a.address))) throw new Error('내부망·사설 주소로는 보낼 수 없습니다.');
    return { url: u, address: addrs[0].address, family: addrs[0].family === 6 ? 6 : 4 };
  }

  static sign(secret: string, timestamp: string, body: string): string {
    return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
  }

  async send(url: string, body: Record<string, unknown>, secret?: string | null): Promise<WebhookResult> {
    const target = await this.resolveTarget(url);
    const json = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(json)),
      'user-agent': 'OOGAM-Automations/1.0',
      'x-oogam-timestamp': ts,
    };
    if (secret) headers['x-oogam-signature'] = WebhookSender.sign(secret, ts, json);
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpsRequest(
        {
          protocol: 'https:', hostname: target.url.hostname, port: 443, path: `${target.url.pathname}${target.url.search}`, method: 'POST', headers,
          servername: isIP(target.url.hostname) ? undefined : target.url.hostname,
          // 검사한 주소로만 연결 (DNS 재바인딩 방지)
          lookup: ((_h: string, o: { all?: boolean }, cb: (e: Error | null, a: unknown, f?: number) => void) =>
            o?.all ? cb(null, [{ address: target.address, family: target.family }]) : cb(null, target.address, target.family)) as never,
          timeout: this.timeoutMs,
        },
        (res) => {
          let read = 0;
          res.on('data', (c: Buffer) => {
            read += c.length;
            if (read > 4096) res.destroy();
          });
          res.on('end', () => resolve(res.statusCode ?? 0));
          res.on('close', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('timeout', () => req.destroy(new RetryableError('응답 시간(5초)을 넘었습니다.')));
      req.on('error', (e) => reject(e instanceof RetryableError ? e : new RetryableError(`연결 실패: ${e.message}`)));
      req.end(json);
    });
    if (status >= 300 && status < 400) throw new Error(`리다이렉트 응답(${status})은 따라가지 않습니다.`);
    if (status === 429 || status >= 500) throw new RetryableError(`상대 서버 오류 (${status})`);
    if (status >= 400 || status === 0) throw new Error(`상대 서버가 거부했습니다 (${status})`);
    return { status };
  }
}
