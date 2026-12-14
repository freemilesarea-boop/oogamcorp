import { inflateSync } from 'fflate';

/**
 * 지연(lazy) ZIP 읽기 — 중앙 디렉터리만 먼저 읽고, 각 파일 내용은 필요할 때 Blob 조각으로 꺼낸다.
 * 노션 내보내기(첨부 포함 수 GB)를 통째로 메모리에 올리지 않기 위해 쓴다.
 * - 무압축(STORE) 항목은 Blob.slice 그대로 (복사 없음) → 큰 동영상도 그대로 업로드
 * - DEFLATE 항목은 그 파일 하나만 메모리에서 풀기
 * - ZIP64, UTF-8 플래그 없는 이름(윈도우 한글 CP949) 지원. 암호화 항목은 읽지 않음
 */

export interface ZipItem {
  name: string;
  size: number;
  compressedSize: number;
  method: number;
  encrypted: boolean;
  /** 로컬 헤더 위치 */
  offset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOC64 = 0x07064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

async function bytes(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000;

/** 파일 이름 해석: UTF-8 플래그 → UTF-8, 아니면 UTF-8 시도 후 CP949(한국어 윈도우) → 그래도 안 되면 latin1 */
export function decodeZipName(raw: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(raw);
  if (raw.every((c) => c < 0x80)) return String.fromCharCode(...raw);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    try {
      return new TextDecoder('euc-kr', { fatal: true }).decode(raw);
    } catch {
      return String.fromCharCode(...raw);
    }
  }
}

/** 중앙 디렉터리 읽기 */
export async function readZipIndex(blob: Blob): Promise<ZipItem[]> {
  const size = blob.size;
  if (size < 22) throw new Error('올바른 ZIP 파일이 아닙니다.');
  const tailStart = Math.max(0, size - 65_557);
  const tail = await bytes(blob, tailStart, size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('올바른 ZIP 파일이 아닙니다 (끝 레코드 없음).');
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    // ZIP64 끝 레코드 위치
    const locAt = eocd - 20;
    if (locAt >= 0 && u32(tail, locAt) === SIG_LOC64) {
      const z64Offset = u64(tail, locAt + 8);
      const z = await bytes(blob, z64Offset, z64Offset + 56);
      if (u32(z, 0) === SIG_EOCD64) {
        count = u64(z, 32);
        cdSize = u64(z, 40);
        cdOffset = u64(z, 48);
      }
    }
  }
  const cd = await bytes(blob, cdOffset, cdOffset + cdSize);
  const items: ZipItem[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.length; n++) {
    if (u32(cd, p) !== SIG_CEN) throw new Error('ZIP 목록이 손상되었습니다.');
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    let compressedSize = u32(cd, p + 20);
    let uncompressed = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let offset = u32(cd, p + 42);
    const name = decodeZipName(cd.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    // ZIP64 추가 필드 (0xFFFFFFFF 인 값만 순서대로 들어 있음)
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = u16(cd, e);
      const len = u16(cd, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (uncompressed === 0xffffffff) {
          uncompressed = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      e += 4 + len;
    }
    items.push({ name, size: uncompressed, compressedSize, method, encrypted: (flags & 1) !== 0, offset });
    p = extraEnd + commentLen;
  }
  return items;
}

/** 항목 내용 범위 (로컬 헤더 뒤) */
async function dataRange(blob: Blob, item: ZipItem): Promise<[number, number]> {
  const h = await bytes(blob, item.offset, item.offset + 30);
  if (u32(h, 0) !== SIG_LOCAL) throw new Error(`ZIP 항목이 손상되었습니다: ${item.name}`);
  const start = item.offset + 30 + u16(h, 26) + u16(h, 28);
  return [start, start + item.compressedSize];
}

/** 항목 내용을 Blob 으로 (STORE 는 복사 없이 조각) */
export async function zipItemBlob(blob: Blob, item: ZipItem, type = ''): Promise<Blob> {
  if (item.encrypted) throw new Error('암호가 걸린 ZIP 항목은 읽을 수 없습니다.');
  const [s, e] = await dataRange(blob, item);
  if (item.method === 0) return blob.slice(s, e, type);
  if (item.method === 8) return new Blob([inflateSync(await bytes(blob, s, e), { out: new Uint8Array(item.size) }) as BlobPart], { type });
  throw new Error(`지원하지 않는 ZIP 압축 방식(${item.method})입니다: ${item.name}`);
}

export async function zipItemBytes(blob: Blob, item: ZipItem): Promise<Uint8Array> {
  if (item.encrypted) throw new Error('암호가 걸린 ZIP 항목은 읽을 수 없습니다.');
  const [s, e] = await dataRange(blob, item);
  const raw = await bytes(blob, s, e);
  if (item.method === 0) return raw;
  if (item.method === 8) return inflateSync(raw, { out: new Uint8Array(item.size) });
  throw new Error(`지원하지 않는 ZIP 압축 방식(${item.method})입니다: ${item.name}`);
}
