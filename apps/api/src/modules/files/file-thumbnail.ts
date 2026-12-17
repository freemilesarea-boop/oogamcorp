import { createHash } from 'node:crypto';

/**
 * 이미지 미리보기(썸네일).
 * 메신저·뷰어가 원본(수 MB) 대신 작은 WebP 를 받도록 서버가 한 번 만들어 스토리지에 저장하고,
 * 브라우저는 같은 주소를 오래 캐시한다 (파일 내용은 ID 별로 바뀌지 않음).
 */
export const THUMB_WIDTHS = ['480', '960', '1600'] as const;
export type ThumbWidth = (typeof THUMB_WIDTHS)[number];

/** 썸네일을 만드는 원본 형식 (GIF 는 움직임이 사라지므로 원본 그대로) */
export const THUMB_SOURCE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

/** 이보다 큰 원본은 서버 메모리 보호를 위해 썸네일을 만들지 않고 원본으로 보낸다 */
export const THUMB_MAX_SOURCE_BYTES = 60 * 1024 * 1024;
/** 디코딩 픽셀 상한 (압축 폭탄 방지) */
export const THUMB_MAX_INPUT_PIXELS = 100_000_000;

/** 썸네일 형식을 바꾸면 올린다 → 새 키로 다시 만들어진다 */
const THUMB_VERSION = 'v1';

/**
 * 썸네일 저장 키: 원본과 같은 <orgId>/<yyyy>/<mm>/ 아래, 원본 키·폭에서 결정적으로 만든 UUID 모양 이름.
 * (스토리지 키 형식 검사를 그대로 통과하고, 사용자 입력은 들어가지 않는다)
 */
export function thumbKey(storageKey: string, width: ThumbWidth): string {
  const [org, y, m] = storageKey.split('/');
  const h = createHash('sha256').update(`thumb:${THUMB_VERSION}:${storageKey}:${width}`).digest('hex');
  return `${org}/${y}/${m}/${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function thumbKeys(storageKey: string): string[] {
  return THUMB_WIDTHS.map((w) => thumbKey(storageKey, w));
}

/** 동시에 만드는 썸네일 수 제한 (서버 CPU·메모리 보호) */
export class Limiter {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    // 자리가 없으면 기다렸다가 끝난 작업의 자리를 그대로 넘겨받는다
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }
}
