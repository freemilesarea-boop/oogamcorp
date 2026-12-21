import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import { isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import { BlockedAddressError, guardedLookup, isBlockedAddress, type AddressPolicy } from './ssrf-guard';

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

export interface FetchOptions {
  /** 전체 제한 시간 (기본 5초) */
  timeoutMs?: number;
  /** 읽을 최대 바이트 (기본 1MB) */
  maxBytes?: number;
  /** 최대 리다이렉트 (기본 3) */
  maxRedirects?: number;
  /** 주소 허용 정책 (테스트에서만 바꾼다 — 기본: 사설·루프백·링크로컬 차단) */
  isAllowed?: AddressPolicy;
  /** 허용 포트 (테스트에서만 바꾼다 — 기본: 기본 포트·80·443·8080·8443) */
  allowedPorts?: string[];
  /** 본문을 읽을 Content-Type (기본: HTML) — 다르면 본문 없이 돌려준다 */
  contentTypes?: RegExp;
}

export const PREVIEW_TIMEOUT_MS = 5_000;
export const PREVIEW_MAX_BYTES = 1024 * 1024;
const DEFAULT_PORTS = ['', '80', '443', '8080', '8443'];
const USER_AGENT = 'Mozilla/5.0 (compatible; OOGAM-LinkPreview/1.0)';

const HTML_TYPES = /text\/html|application\/xhtml/i;

export class PreviewFetchError extends Error {}

/** 요청 가능한 주소인지 (스킴·포트·자격 증명·IP 리터럴 검사). 통과하면 URL 반환 */
export function validateTarget(raw: string, isAllowed: AddressPolicy = (ip) => !isBlockedAddress(ip), ports: string[] = DEFAULT_PORTS): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new PreviewFetchError('올바른 주소가 아닙니다.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new PreviewFetchError('http(s) 주소만 사용할 수 있습니다.');
  if (u.username || u.password) throw new PreviewFetchError('계정 정보가 포함된 주소는 사용할 수 없습니다.');
  if (!ports.includes(u.port)) throw new PreviewFetchError('허용되지 않는 포트입니다.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host.endsWith('.localhost') || host === 'localhost') throw new PreviewFetchError('허용되지 않는 주소입니다.');
  // IP 리터럴은 DNS 조회를 거치지 않으므로 여기서 직접 검사
  if (isIP(host) && !isAllowed(host)) throw new PreviewFetchError('허용되지 않는 주소입니다.');
  // 10진수·16진수 표기 IPv4 (예: http://2130706433/) — URL 파서가 정규화하지만 남은 경우 차단
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) throw new PreviewFetchError('허용되지 않는 주소입니다.');
  return u;
}

interface RawResponse {
  url: string;
  contentType: string;
  body: Buffer;
}

/** 한 번의 요청 (리다이렉트는 따라가지 않고 Location 을 돌려준다) */
function requestOnce(u: URL, opts: Required<FetchOptions>, deadline: number): Promise<{ status: number; location?: string; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new PreviewFetchError('시간 초과'));
    const req = mod.request(
      u,
      {
        method: 'GET',
        lookup: guardedLookup(opts.isAllowed) as unknown as typeof import('node:dns').lookup,
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'ko,en;q=0.8' },
        timeout: remaining,
        // 프록시·에이전트 연결 재사용 없이 매번 검사한 주소로 직접 연결
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, location: res.headers.location, contentType, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > opts.maxBytes * 4) {
          res.destroy();
          return reject(new PreviewFetchError('응답이 너무 큽니다.'));
        }
        // HTML 이 아니면 본문을 읽지 않는다
        if (!opts.contentTypes.test(contentType)) {
          res.destroy();
          return resolve({ status, contentType, body: Buffer.alloc(0) });
        }
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let stream: Readable = res;
        if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(createGunzip());
        else if (enc === 'deflate') stream = res.pipe(createInflate());
        else if (enc === 'br') stream = res.pipe(createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status, contentType, body: Buffer.concat(chunks) });
        };
        stream.on('data', (c: Buffer) => {
          if (done) return;
          // 최대 크기까지만 읽고 끊는다 (압축 폭탄 포함)
          const room = opts.maxBytes - size;
          chunks.push(c.length > room ? c.subarray(0, room) : c);
          size += Math.min(c.length, room);
          if (size >= opts.maxBytes) {
            finish();
            res.destroy();
          }
        });
        stream.on('end', finish);
        stream.on('error', (e) => (done ? undefined : reject(new PreviewFetchError(e.message))));
        res.on('error', (e) => (done ? undefined : reject(new PreviewFetchError(e.message))));
      },
    );
    req.on('timeout', () => req.destroy(new PreviewFetchError('시간 초과')));
    req.on('error', (e) => reject(e instanceof BlockedAddressError ? new PreviewFetchError('허용되지 않는 주소입니다.') : e instanceof PreviewFetchError ? e : new PreviewFetchError(e.message)));
    req.end();
  });
}

/** 리다이렉트를 직접 따라가며 매 단계 주소를 다시 검사 */
export async function fetchHtml(raw: string, options: FetchOptions = {}): Promise<RawResponse> {
  const opts: Required<FetchOptions> = {
    timeoutMs: options.timeoutMs ?? PREVIEW_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? PREVIEW_MAX_BYTES,
    maxRedirects: options.maxRedirects ?? 3,
    isAllowed: options.isAllowed ?? ((ip) => !isBlockedAddress(ip)),
    allowedPorts: options.allowedPorts ?? DEFAULT_PORTS,
    contentTypes: options.contentTypes ?? HTML_TYPES,
  };
  const deadline = Date.now() + opts.timeoutMs;
  let url = validateTarget(raw, opts.isAllowed, opts.allowedPorts);
  for (let hop = 0; hop <= opts.maxRedirects; hop++) {
    const res = await requestOnce(url, opts, deadline);
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) throw new PreviewFetchError('잘못된 리다이렉트');
      url = validateTarget(new URL(res.location, url).toString(), opts.isAllowed, opts.allowedPorts);
      continue;
    }
    if (res.status >= 400) throw new PreviewFetchError(`응답 오류 (${res.status})`);
    return { url: url.toString(), contentType: res.contentType, body: res.body };
  }
  throw new PreviewFetchError('리다이렉트가 너무 많습니다.');
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

export function decodeBody(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 4096).toString('latin1');
  const charset = (contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8').toLowerCase();
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

const clean = (s: string | null | undefined, max: number) => {
  if (!s) return null;
  const v = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, max) : null;
};

/** HTML 에서 og/twitter/meta/title 추출 */
export function parsePreview(html: string, pageUrl: string): Omit<LinkPreview, 'url'> {
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200_000);
  const metas = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (key && content !== undefined && !metas.has(key)) metas.set(key, content);
  }
  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = clean(metas.get('og:title') ?? metas.get('twitter:title') ?? titleTag, 300);
  const description = clean(metas.get('og:description') ?? metas.get('twitter:description') ?? metas.get('description'), 500);
  const siteName = clean(metas.get('og:site_name'), 100) ?? (() => {
    try {
      return new URL(pageUrl).hostname;
    } catch {
      return null;
    }
  })();
  let image: string | null = null;
  const rawImage = metas.get('og:image:secure_url') ?? metas.get('og:image') ?? metas.get('twitter:image');
  if (rawImage) {
    try {
      const abs = new URL(decodeEntities(rawImage.trim()), pageUrl);
      // 화면에서는 https 이미지만 표시 (혼합 콘텐츠·내부망 주소 방지)
      if (abs.protocol === 'https:' && !isIP(abs.hostname.replace(/^\[|\]$/g, '')) && abs.toString().length <= 2048) image = abs.toString();
    } catch {
      /* 무시 */
    }
  }
  return { title, description, image, siteName };
}

const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX = 500;

/** 웹 북마크용 링크 미리보기 (서버에서 안전하게 가져오기 + 메모리 캐시) */
@Injectable()
export class LinkPreviewService {
  private readonly logger = new Logger(LinkPreviewService.name);
  private readonly cache = new Map<string, { at: number; value: LinkPreview }>();
  /** 테스트에서만 바꾸는 가져오기 옵션 */
  fetchOptions: FetchOptions = {};

  async preview(raw: string): Promise<LinkPreview> {
    const input = raw.trim();
    if (!input || input.length > 2048) throw new BadRequestException('주소가 올바르지 않습니다.');
    let target: URL;
    try {
      target = validateTarget(input, this.fetchOptions.isAllowed, this.fetchOptions.allowedPorts);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const key = target.toString();
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    let value: LinkPreview;
    try {
      const res = await fetchHtml(key, this.fetchOptions);
      const parsed = res.body.length ? parsePreview(decodeBody(res.body, res.contentType), res.url) : { title: null, description: null, image: null, siteName: new URL(res.url).hostname };
      value = { url: key, ...parsed };
    } catch (e) {
      if (e instanceof PreviewFetchError && /허용되지 않는/.test(e.message)) throw new BadRequestException(e.message);
      this.logger.debug(`링크 미리보기 실패: ${(e as Error).message}`);
      // 가져오지 못해도 주소 카드는 만들 수 있게 빈 미리보기 반환 (짧게만 캐시)
      value = { url: key, title: null, description: null, image: null, siteName: target.hostname };
      this.remember(key, value, CACHE_TTL_MS - 60_000);
      return value;
    }
    this.remember(key, value);
    return value;
  }

  private remember(key: string, value: LinkPreview, age = 0) {
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { at: Date.now() - age, value });
  }
}
