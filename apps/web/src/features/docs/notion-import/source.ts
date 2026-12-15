import { readZipIndex, zipItemBlob, zipItemBytes } from './zip-reader';

/**
 * 가져오기 원본: 노션 내보내기 zip(안의 zip 포함) 또는 직접 고른 파일들.
 * 텍스트(.md/.csv/.html)는 계획 단계에서 미리 읽고, 첨부 파일은 업로드할 때 하나씩 꺼낸다.
 */
export interface SourceEntry {
  /** 내보내기 안 상대 경로 (NFC 정규화, '/' 구분) */
  path: string;
  size: number;
  blob: (type?: string) => Promise<Blob>;
  text: () => Promise<string>;
}

const decoder = new TextDecoder('utf-8');
export const isTextPath = (p: string) => /\.(md|markdown|csv|html?)$/i.test(p);
const skipName = (path: string) => {
  const name = path.split('/').pop() ?? path;
  return !name || path.endsWith('/') || path.startsWith('__MACOSX/') || path.includes('/__MACOSX/') || name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';
};

/** 경로 정규화: 역슬래시·NFD(맥)·앞의 ./ 정리 */
export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.?\/+/, '').normalize('NFC');
}

function stripBom(s: string) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/** 텍스트 디코딩: UTF-8 (BOM 제거). 잘못된 UTF-8 이면 CP949 시도 (윈도우 엑셀 CSV) */
export function decodeText(data: Uint8Array): string {
  try {
    return stripBom(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(data);
    } catch {
      return stripBom(decoder.decode(data));
    }
  }
}

/** ZIP Blob → 항목들. 최상위의 zip(노션의 Part-N.zip 분할)은 펼친다. 페이지 폴더 안의 zip 은 첨부 파일로 둔다 */
export async function zipEntries(zip: Blob, depth = 0): Promise<SourceEntry[]> {
  const items = await readZipIndex(zip);
  const out: SourceEntry[] = [];
  for (const item of items) {
    const path = normalizePath(item.name);
    if (skipName(path)) continue;
    if (/\.zip$/i.test(path) && !path.includes('/') && depth < 2) {
      const inner = await zipItemBlob(zip, item, 'application/zip');
      out.push(...(await zipEntries(inner, depth + 1)));
      continue;
    }
    out.push({
      path,
      size: item.size,
      blob: (type) => zipItemBlob(zip, item, type),
      text: async () => decodeText(await zipItemBytes(zip, item)),
    });
  }
  return out;
}

/** 브라우저 File 목록(zip 또는 폴더/개별 파일) → 항목들 */
export async function readSource(files: File[]): Promise<SourceEntry[]> {
  const out: SourceEntry[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      out.push(...(await zipEntries(f)));
      continue;
    }
    const path = normalizePath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
    if (skipName(path)) continue;
    out.push({
      path,
      size: f.size,
      blob: async (type) => (type && f.type !== type ? new Blob([f], { type }) : f),
      text: async () => decodeText(new Uint8Array(await f.arrayBuffer())),
    });
  }
  // 같은 경로가 여러 번이면 마지막 것
  const byPath = new Map(out.map((e) => [e.path, e]));
  return [...byPath.values()];
}

/** 테스트·메모리 원본용 */
export function memoryEntry(path: string, data: Uint8Array | string): SourceEntry {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return {
    path: normalizePath(path),
    size: bytes.length,
    blob: async (type) => new Blob([bytes as BlobPart], { type: type ?? '' }),
    text: async () => decodeText(bytes),
  };
}
