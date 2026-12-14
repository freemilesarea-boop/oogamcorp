import { createHash, createHmac } from 'node:crypto';

/** RFC 3986 인코딩 (AWS SigV4 규칙) */
export function rfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data, 'utf8').digest();
const sha256hex = (data: string) => createHash('sha256').update(data, 'utf8').digest('hex');

export interface PresignInput {
  method: 'GET' | 'PUT' | 'HEAD';
  /** 전체 URL (쿼리 없이): https://host/path */
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  expiresInSec: number;
  /** 추가 쿼리 (response-content-disposition 등) */
  query?: Record<string, string>;
  now?: Date;
  service?: string;
}

/**
 * AWS Signature V4 쿼리 서명(사전 서명 URL). 의존성 없이 구현 — 서명 헤더는 host 만 사용하고 본문은 UNSIGNED-PAYLOAD.
 * (AWS 문서의 예제 벡터로 단위 테스트됨)
 */
export function presignUrl(input: PresignInput): string {
  const u = new URL(input.url);
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8);
  const service = input.service ?? 's3';
  const scope = `${date}/${input.region}/${service}/aws4_request`;
  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${input.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.max(1, Math.min(604800, Math.floor(input.expiresInSec)))),
    'X-Amz-SignedHeaders': 'host',
    ...(input.query ?? {}),
  };
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${rfc3986(k)}=${rfc3986(params[k])}`)
    .join('&');
  // 경로는 세그먼트별 인코딩 (S3 는 이중 인코딩하지 않음)
  const canonicalUri = u.pathname.split('/').map((seg) => rfc3986(decodeURIComponent(seg))).join('/') || '/';
  const canonicalRequest = [input.method, canonicalUri, canonicalQuery, `host:${u.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${input.secretAccessKey}`, date);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  return `${u.protocol}//${u.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
