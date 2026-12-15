'use client';
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { isUuid } from './file-types';

export interface FileStatus {
  status: 'ok' | 'deleted' | 'blocked' | 'missing' | 'loading' | 'error';
  name?: string;
  size?: number;
  mime?: string;
}

/**
 * 편집기 블록용 파일 상태 일괄 조회 (GET /files/batch?ids=…).
 * 큰 문서에 파일 블록이 많아도 30ms 안에 요청된 ID 를 최대 100개씩 묶어 한 번에 조회한다.
 */
const cache = new Map<string, FileStatus>();
const listeners = new Map<string, Set<(s: FileStatus) => void>>();
let queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(id: string, s: FileStatus) {
  cache.set(id, s);
  listeners.get(id)?.forEach((fn) => fn(s));
}

async function flush() {
  timer = null;
  const ids = [...queue];
  queue = new Set();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    try {
      const res = await apiGet<Record<string, FileStatus>>('/files/batch', { ids: chunk.join(',') });
      for (const id of chunk) emit(id, res[id] ?? { status: 'missing' });
    } catch {
      for (const id of chunk) emit(id, { status: 'error' });
    }
  }
}

function request(id: string) {
  if (cache.has(id)) return;
  cache.set(id, { status: 'loading' });
  queue.add(id);
  if (!timer) timer = setTimeout(() => void flush(), 30);
}

/** 업로드 직후 등 이미 아는 상태를 미리 채운다 */
export function primeFileStatus(id: string, s: FileStatus) {
  emit(id, s);
}

/** 삭제 등으로 상태가 바뀌면 다시 조회 */
export function invalidateFileStatus(id: string) {
  cache.delete(id);
  if (listeners.get(id)?.size) request(id);
}

export function useFileStatus(fileId: string | null | undefined): FileStatus | null {
  const valid = isUuid(fileId) ? fileId : null;
  const [s, setS] = useState<FileStatus | null>(() => (valid ? cache.get(valid) ?? null : null));
  useEffect(() => {
    if (!valid) return;
    const set = listeners.get(valid) ?? new Set();
    listeners.set(valid, set);
    set.add(setS);
    request(valid);
    setS(cache.get(valid) ?? { status: 'loading' });
    return () => {
      set.delete(setS);
    };
  }, [valid]);
  return valid ? s : null;
}
