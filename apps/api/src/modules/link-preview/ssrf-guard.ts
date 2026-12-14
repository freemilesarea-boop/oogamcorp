import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';

/**
 * SSRF 방어: 사설·루프백·링크로컬·예약 대역 주소 판별.
 * IPv4-mapped/NAT64/6to4 IPv6 안에 숨긴 IPv4 도 꺼내서 검사한다.
 */
export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isBlockedV4(ip);
  if (kind === 6) return isBlockedV6(ip);
  return true;
}

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

const V4_BLOCKS: [string, number][] = [
  ['0.0.0.0', 8], // 현재 네트워크
  ['10.0.0.0', 8], // 사설
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // 루프백
  ['169.254.0.0', 16], // 링크로컬 (클라우드 메타데이터 169.254.169.254 포함)
  ['172.16.0.0', 12], // 사설
  ['192.0.0.0', 24], // IETF 예약
  ['192.0.2.0', 24], // 문서용
  ['192.88.99.0', 24], // 6to4 릴레이
  ['192.168.0.0', 16], // 사설
  ['198.18.0.0', 15], // 벤치마크
  ['198.51.100.0', 24], // 문서용
  ['203.0.113.0', 24], // 문서용
  ['224.0.0.0', 4], // 멀티캐스트
  ['240.0.0.0', 4], // 예약 + 브로드캐스트
];
const V4_RANGES = V4_BLOCKS.map(([base, bits]) => {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { net: (v4ToInt(base) & mask) >>> 0, mask };
});

function isBlockedV4(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_RANGES.some((r) => ((n & r.mask) >>> 0) === r.net);
}

/** IPv6 → 16바이트 */
function v6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0];
  // 끝부분 IPv4 표기 (::ffff:1.2.3.4)
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  let tail: number[] = [];
  if (v4) {
    if (isIP(v4[1]) !== 4) return null;
    tail = v4[1].split('.').map(Number);
    s = s.slice(0, -v4[1].length) + '0:0';
  }
  const [head, rest] = s.split('::');
  const h = head ? head.split(':') : [];
  const r = rest !== undefined ? (rest ? rest.split(':') : []) : null;
  const groups = r === null ? h : [...h, ...Array(8 - h.length - r.length).fill('0'), ...r];
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const g of groups) {
    const v = parseInt(g || '0', 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    bytes.push(v >> 8, v & 0xff);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

function isBlockedV6(ip: string): boolean {
  const b = v6Bytes(ip);
  if (!b) return true;
  const allZero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4At = (i: number) => b.slice(i, i + 4).join('.');
  if (allZero(0, 16)) return true; // ::
  if (allZero(0, 15) && b[15] === 1) return true; // ::1
  if (allZero(0, 10) && b[10] === 0xff && b[11] === 0xff) return isBlockedV4(v4At(12)); // ::ffff:a.b.c.d
  if (allZero(0, 12)) return true; // ::a.b.c.d (폐기된 호환 주소)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return isBlockedV4(v4At(12)); // 64:ff9b::/96 NAT64
  if (b[0] === 0x20 && b[1] === 0x02) return isBlockedV4(v4At(2)); // 2002::/16 6to4
  if ((b[0] & 0xfe) === 0xfc) return true; // fc00::/7 고유 로컬
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 링크로컬
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true; // fec0::/10 (폐기된 사이트 로컬)
  if (b[0] === 0xff) return true; // 멀티캐스트
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // 2001:db8::/32 문서용
  if (b[0] === 0x01 && allZero(1, 8)) return true; // 100::/64 폐기
  return false;
}

export class BlockedAddressError extends Error {
  constructor(public readonly address: string) {
    super('허용되지 않는 주소입니다.');
  }
}

export type AddressPolicy = (ip: string) => boolean;

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => void;

/**
 * http(s).request 의 lookup 옵션용 DNS 조회: 이름이 가리키는 모든 주소를 검사하고,
 * 실제로 연결할 주소도 검사를 통과한 것만 돌려준다 (DNS 재바인딩 방지 — 검사한 주소로 바로 연결).
 */
export function guardedLookup(isAllowed: AddressPolicy = (ip) => !isBlockedAddress(ip)) {
  return (hostname: string, options: { all?: boolean; family?: number } | number, cb: LookupCb) => {
    const opts = typeof options === 'number' ? { family: options } : (options ?? {});
    dnsLookup(hostname, { all: true, family: opts.family ?? 0, verbatim: true }, (err, addresses) => {
      if (err) return cb(err, '', 0);
      const list = addresses as { address: string; family: number }[];
      if (!list.length) return cb(Object.assign(new Error('주소를 찾을 수 없습니다.'), { code: 'ENOTFOUND' }), '', 0);
      const bad = list.find((a) => !isAllowed(a.address));
      if (bad) return cb(new BlockedAddressError(bad.address), '', 0);
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}
