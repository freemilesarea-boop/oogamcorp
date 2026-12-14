'use client';
import { useEffect, useRef, useState } from 'react';
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { api, ApiError, apiGet } from '@/lib/api';
import { connectChannel, type Channel, type ChannelConfig } from '@/lib/realtime-channel';
import type { Peer } from './use-collab';

/** 서버·다른 화면에서 온 변경 표시 (다시 보내지 않도록) */
const REMOTE = 'remote';
/** 입력을 모아 보내는 간격 */
const FLUSH_MS = 500;
/** 실시간 신호가 살아 있을 때 / 끊겼을 때 확인 간격 */
const POLL_LIVE_MS = 30_000;
const POLL_DOWN_MS = 3_000;
/** 커서 위치 전송 최소 간격 */
const AWARENESS_MS = 150;

export type DocSyncStatus = 'connecting' | 'connected' | 'disconnected' | 'unavailable' | 'disabled';

export interface DocSyncState {
  status: DocSyncStatus;
  provider: { document: Y.Doc; awareness: Awareness } | null;
  peers: Peer[];
  /** 서버 기준 편집 불가 (권한 또는 페이지 잠금) */
  readOnly: boolean;
  /** 읽기 전용이어도 선택 영역 댓글 표시(마크)만 바꾸는 변경은 보낼 수 있음 (댓글 권한, 서버가 검증) */
  canAnchor: boolean;
  /** 아직 서버에 못 보낸 변경이 있음 */
  pending: boolean;
  /** 실시간 신호 연결 여부 (아니면 몇 초마다 확인) */
  live: boolean;
  lastSavedAt: Date | null;
}

interface OpenResponse {
  state: string;
  seq: number;
  version: number;
  readOnly: boolean;
  canAnchor?: boolean;
  realtime: ChannelConfig | null;
}

export function toB64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 별도 서버 없이 API 로 공동 편집 (Yjs).
 * 편집 → 0.5초 모아 POST /documents/:id/sync, 다른 사람 변경은 실시간 신호(또는 주기 확인) 후 GET /sync/updates 로 받는다.
 * 커서 위치는 문서 채널로 직접 주고받는다 (본문은 오가지 않음).
 */
export function useDocSync(pageId: string, enabled: boolean, user: { name: string; color: string }): DocSyncState {
  const [state, setState] = useState<DocSyncState>({
    status: enabled ? 'connecting' : 'disabled', provider: null, peers: [], readOnly: false, canAnchor: false, pending: false, live: false, lastSavedAt: null,
  });
  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    if (!enabled) {
      setState((s) => ({ ...s, status: 'disabled', provider: null, peers: [] }));
      return;
    }
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    awareness.setLocalStateField('user', userRef.current);
    let stopped = false;
    let seq = 0;
    let readOnly = false;
    let canAnchor = false;
    let live = false;
    let pending: Uint8Array[] = [];
    let inflight = false;
    let pulling = false;
    let pullAgain = false;
    let failures = 0;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let awTimer: ReturnType<typeof setTimeout> | undefined;
    const changedClients = new Set<number>();
    let channel: Channel | null = null;

    const patch = (p: Partial<DocSyncState>) => {
      if (!stopped) setState((s) => ({ ...s, ...p }));
    };
    const hasPending = () => pending.length > 0 || inflight;

    const peersFrom = (): Peer[] => {
      const out: Peer[] = [];
      awareness.getStates().forEach((st, clientId) => {
        const u = (st as { user?: { name?: string; color?: string } }).user;
        if (clientId !== doc.clientID && u?.name) out.push({ clientId, name: String(u.name), color: String(u.color ?? '#000') });
      });
      return out;
    };

    const schedulePoll = () => {
      clearTimeout(pollTimer);
      if (stopped) return;
      pollTimer = setTimeout(() => {
        void pull().finally(schedulePoll);
      }, live ? POLL_LIVE_MS : POLL_DOWN_MS);
    };

    const pull = async () => {
      if (stopped) return;
      if (pulling) {
        pullAgain = true;
        return;
      }
      pulling = true;
      try {
        do {
          pullAgain = false;
          const r = await apiGet<{ seq: number; update: string | null; full: string | null }>(`/documents/${pageId}/sync/updates`, { since: seq });
          if (stopped) return;
          if (r.full) Y.applyUpdate(doc, fromB64(r.full), REMOTE);
          if (r.update) Y.applyUpdate(doc, fromB64(r.update), REMOTE);
          seq = Math.max(seq, r.seq);
        } while (pullAgain && !stopped);
        if (!hasPending()) patch({ status: 'connected' });
      } catch {
        patch({ status: 'disconnected' });
      } finally {
        pulling = false;
      }
    };

    const flush = async (keepalive = false) => {
      clearTimeout(flushTimer);
      if (stopped && !keepalive) return;
      if (inflight || pending.length === 0 || (readOnly && !canAnchor)) return;
      const update = Y.mergeUpdates(pending);
      pending = [];
      inflight = true;
      try {
        const r = await api<{ seq: number }>(`/documents/${pageId}/sync`, { method: 'POST', json: { update: toB64(update) }, keepalive });
        failures = 0;
        // 내 변경 사이에 다른 사람 변경이 끼어 있으면 받아 온다
        if (r.seq > seq + 1) void pull();
        else seq = Math.max(seq, r.seq);
        patch({ status: 'connected', lastSavedAt: new Date(), pending: pending.length > 0 });
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          // 댓글 표시만 보내는 화면이면 거부된 변경만 버리고 계속 (본문 변경은 서버가 거부)
          if (!(readOnly && canAnchor && e.status === 403)) readOnly = true;
          pending = [];
          patch({ readOnly: true, pending: false });
        } else {
          pending.unshift(update);
          failures += 1;
          patch({ status: 'disconnected', pending: true });
          flushTimer = setTimeout(() => void flush(), Math.min(30_000, 1000 * 2 ** failures));
        }
      } finally {
        inflight = false;
        if (pending.length && !stopped && failures === 0) flushTimer = setTimeout(() => void flush(), FLUSH_MS);
      }
    };

    const onUpdate = (u: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || (readOnly && !canAnchor)) return;
      pending.push(u);
      patch({ pending: true });
      if (!flushTimer || failures === 0) {
        clearTimeout(flushTimer);
        flushTimer = setTimeout(() => void flush(), FLUSH_MS);
      }
    };

    const sendAwareness = () => {
      awTimer = undefined;
      if (!channel || !changedClients.size) return;
      const u = encodeAwarenessUpdate(awareness, [...changedClients]);
      changedClients.clear();
      channel.send('awareness', { u: toB64(u) });
    };
    const onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin !== REMOTE) {
        for (const c of [...added, ...updated, ...removed]) changedClients.add(c);
        if (!awTimer) awTimer = setTimeout(sendAwareness, AWARENESS_MS);
      }
      patch({ peers: peersFrom() });
    };

    const onFocus = () => void pull();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasPending()) {
        void flush(true);
        e.preventDefault();
      }
    };

    (async () => {
      try {
        const r = await apiGet<OpenResponse>(`/documents/${pageId}/sync`);
        if (stopped) return;
        Y.applyUpdate(doc, fromB64(r.state), REMOTE);
        seq = r.seq;
        readOnly = r.readOnly;
        canAnchor = !!r.canAnchor;
        doc.on('update', onUpdate);
        awareness.on('update', onAwarenessUpdate);
        if (r.realtime) {
          channel = connectChannel(r.realtime, {
            onBroadcast: (event, payload) => {
              if (event === 'doc') {
                if (typeof payload.seq === 'number' && payload.seq > seq) void pull();
              } else if (event === 'awareness' && typeof payload.u === 'string') {
                try {
                  applyAwarenessUpdate(awareness, fromB64(payload.u), REMOTE);
                } catch {
                  /* 형식이 다른 신호는 무시 */
                }
              } else if (event === 'awareness-query') {
                channel?.send('awareness', { u: toB64(encodeAwarenessUpdate(awareness, [doc.clientID])) });
              }
            },
            onStatus: (s) => {
              const wasLive = live;
              live = s === 'live';
              patch({ live });
              if (live && !wasLive) void pull();
              if (live !== wasLive) schedulePoll();
            },
            onJoined: () => {
              channel?.send('awareness-query', {});
              channel?.send('awareness', { u: toB64(encodeAwarenessUpdate(awareness, [doc.clientID])) });
            },
          });
        }
        window.addEventListener('focus', onFocus);
        window.addEventListener('online', onFocus);
        window.addEventListener('beforeunload', onBeforeUnload);
        patch({ status: 'connected', provider: { document: doc, awareness }, readOnly, canAnchor });
        schedulePoll();
      } catch {
        if (!stopped) patch({ status: 'unavailable', provider: null });
      }
    })();

    return () => {
      void flush(true);
      stopped = true;
      clearTimeout(flushTimer);
      clearTimeout(pollTimer);
      clearTimeout(awTimer);
      try {
        removeAwarenessStates(awareness, [doc.clientID], 'local');
        channel?.send('awareness', { u: toB64(encodeAwarenessUpdate(awareness, [doc.clientID])) });
      } catch {
        /* 무시 */
      }
      channel?.close();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      window.removeEventListener('beforeunload', onBeforeUnload);
      doc.off('update', onUpdate);
      awareness.off('update', onAwarenessUpdate);
      awareness.destroy();
      doc.destroy();
    };
  }, [pageId, enabled]);

  return state;
}
