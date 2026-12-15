'use client';
import { api, ApiError, csrfToken } from '@/lib/api';
import { guessMime } from './file-types';

/** 서버가 등록을 마친 파일 (presentFile) */
export interface MediaFile {
  id: string;
  originalName: string;
  mimeType: string;
  detectedMime: string | null;
  size: number;
  url: string;
  scanStatus: string;
  downloadable: boolean;
}

interface UploadInit {
  uploadId: string;
  method: 'supabase-tus' | 's3-put' | 'local';
  putUrl: string;
  putHeaders?: Record<string, string>;
  tus?: { endpoint: string; headers: Record<string, string>; chunkSize: number; metadata: Record<string, string> };
}

export interface DirectUploadOptions {
  target?: { targetType: string; targetId: string };
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

export class UploadAbortedError extends Error {
  constructor() {
    super('업로드를 취소했습니다.');
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      rej(new UploadAbortedError());
    }, { once: true });
  });

/** XHR 요청 (업로드 진행률). 응답 헤더를 돌려준다 */
function xhr(
  method: string,
  url: string,
  body: Blob | null,
  headers: Record<string, string>,
  opts: { onProgress?: (loaded: number) => void; signal?: AbortSignal; withCredentials?: boolean; expect?: number[] },
): Promise<{ status: number; header: (n: string) => string | null; text: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new UploadAbortedError());
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.withCredentials = !!opts.withCredentials;
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    if (opts.onProgress) x.upload.onprogress = (e) => opts.onProgress!(e.loaded);
    const onAbort = () => x.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    x.onload = () => {
      opts.signal?.removeEventListener('abort', onAbort);
      const ok = opts.expect ? opts.expect.includes(x.status) : x.status >= 200 && x.status < 300;
      const res = { status: x.status, header: (n: string) => x.getResponseHeader(n), text: x.responseText };
      if (ok) resolve(res);
      else reject(Object.assign(new Error(errorMessage(x.status, x.responseText)), { status: x.status }));
    };
    x.onerror = () => reject(Object.assign(new Error('네트워크 오류로 업로드가 중단되었습니다.'), { status: 0 }));
    x.onabort = () => reject(new UploadAbortedError());
    x.send(body);
  });
}

function errorMessage(status: number, text: string): string {
  try {
    const m = (JSON.parse(text) as { message?: string | string[]; error?: string }).message;
    if (m) return Array.isArray(m) ? m.join('\n') : m;
  } catch {
    /* JSON 아님 */
  }
  if (status === 413) return '파일이 스토리지 크기 한도를 넘었습니다.';
  return `업로드 실패 (${status})`;
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/**
 * TUS 1.0 재개 가능 업로드 (Supabase Storage `/upload/resumable/sign`).
 * 청크(6MB)마다 PATCH, 네트워크 오류 시 HEAD 로 서버 오프셋을 확인해 이어서 올린다(최대 5회 재시도).
 */
async function tusUpload(file: File, tus: NonNullable<UploadInit['tus']>, onProgress: (n: number) => void, signal?: AbortSignal) {
  const base = { 'Tus-Resumable': '1.0.0', ...tus.headers };
  const meta = Object.entries(tus.metadata).map(([k, v]) => `${k} ${b64(v)}`).join(',');
  const created = await xhr('POST', tus.endpoint, null, { ...base, 'Upload-Length': String(file.size), 'Upload-Metadata': meta }, { signal, expect: [201] });
  const loc = created.header('Location');
  if (!loc) throw Object.assign(new Error('재개 가능 업로드를 시작할 수 없습니다.'), { status: 0, tusCreate: true });
  const location = new URL(loc, tus.endpoint).toString();
  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    const end = Math.min(offset + tus.chunkSize, file.size);
    try {
      const r = await xhr('PATCH', location, file.slice(offset, end), { ...base, 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream' }, {
        signal,
        expect: [204],
        onProgress: (n) => onProgress(offset + n),
      });
      offset = Number(r.header('Upload-Offset') ?? end);
      failures = 0;
      onProgress(offset);
    } catch (e) {
      if (e instanceof UploadAbortedError) throw e;
      failures += 1;
      const status = (e as { status?: number }).status ?? 0;
      // 4xx(서명 만료·크기 한도 등)는 재시도해도 소용없다
      if (failures > 5 || (status >= 400 && status < 500 && status !== 409)) throw e;
      await sleep(Math.min(15000, 1000 * 2 ** failures), signal);
      const h = await xhr('HEAD', location, null, base, { signal, expect: [200, 204] }).catch(() => null);
      if (h) offset = Number(h.header('Upload-Offset') ?? offset);
    }
  }
}

/** 단일 PUT (S3 사전 서명 / Supabase 서명 업로드 / local API). 네트워크 오류는 2번 재시도 */
async function putUpload(url: string, file: File, headers: Record<string, string>, onProgress: (n: number) => void, signal?: AbortSignal, sameOrigin = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      await xhr('PUT', url, file, headers, { onProgress, signal, withCredentials: sameOrigin });
      return;
    } catch (e) {
      if (e instanceof UploadAbortedError || attempt >= 2 || (e as { status?: number }).status !== 0) throw e;
      await sleep(1500 * (attempt + 1), signal);
    }
  }
}

/**
 * 대용량 직접 업로드: 서버에 업로드 시작 요청(권한·크기·형식 확인) → 스토리지로 직접 전송 → 완료 요청(서버 검증 후 등록).
 * 서버리스 요청 본문 한도(약 4.5MB)를 거치지 않으므로 동영상·큰 PDF 도 올릴 수 있다.
 */
export async function uploadDirect(file: File, opts: DirectUploadOptions = {}): Promise<MediaFile> {
  const mimeType = guessMime(file.name, file.type);
  if (!mimeType) throw new ApiError(415, '지원하지 않는 파일 형식입니다. (이미지, 동영상, 오디오, PDF, 오피스·한글 문서, 텍스트, CSV, ZIP)');
  if (file.size === 0) throw new ApiError(400, '빈 파일은 업로드할 수 없습니다.');
  const init = await api<UploadInit>('/files/uploads', {
    method: 'POST',
    json: { name: file.name, size: file.size, mimeType, ...(opts.target ?? {}) },
    signal: opts.signal,
  });
  const progress = (n: number) => opts.onProgress?.(Math.min(n, file.size), file.size);
  try {
    if (init.method === 'local') {
      const t = csrfToken();
      await putUpload(init.putUrl, file, { 'Content-Type': 'application/octet-stream', ...(t ? { 'X-CSRF-Token': t } : {}) }, progress, opts.signal, true);
    } else if (init.method === 'supabase-tus' && init.tus) {
      try {
        await tusUpload(file, init.tus, progress, opts.signal);
      } catch (e) {
        // 재개 가능 업로드를 시작조차 못 했으면(엔드포인트 미지원 등) 같은 서명으로 단일 업로드
        if (e instanceof UploadAbortedError || !(e as { tusCreate?: boolean; status?: number }).tusCreate && (e as { status?: number }).status !== 404 && (e as { status?: number }).status !== 405) throw e;
        await putUpload(init.putUrl, file, init.putHeaders ?? {}, progress, opts.signal);
      }
    } else {
      await putUpload(init.putUrl, file, init.putHeaders ?? {}, progress, opts.signal);
    }
    progress(file.size);
    return await api<MediaFile>(`/files/uploads/${init.uploadId}/complete`, { method: 'POST', json: {}, signal: opts.signal });
  } catch (e) {
    if (e instanceof UploadAbortedError || (e instanceof DOMException && e.name === 'AbortError')) {
      void api(`/files/uploads/${init.uploadId}`, { method: 'DELETE' }).catch(() => undefined);
      throw new UploadAbortedError();
    }
    throw e;
  }
}
