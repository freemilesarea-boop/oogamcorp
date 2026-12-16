'use client';

/**
 * Supabase Realtime(Phoenix 웹소켓) 최소 클라이언트 — 서버가 보내는 "새 소식 있음" 신호만 받는다.
 * 신호에는 대화 내용이 없으며, 신호를 받으면 화면이 API(권한 검사)로 다시 조회한다.
 * 연결이 끊기면 자동 재연결하고, 그동안 화면은 주기적 확인(폴링)으로 동작한다.
 */
export interface RealtimeConfig {
  url: string;
  key: string;
  topic: string;
}

export interface Signal {
  kind: 'message' | 'room' | 'read' | 'notification';
  roomId?: string;
  /** 'new' = 새 메시지가 추가되었을 뿐 (최근 이후 분량만 받아 오면 된다) */
  op?: 'new';
}

export type SignalStatus = 'off' | 'connecting' | 'live' | 'down';

type Frame = { topic?: string; event?: string; ref?: string | null; payload?: Record<string, unknown> };

export function socketUrl(cfg: RealtimeConfig): string {
  const base = cfg.url.replace(/^http/, 'ws').replace(/\/+$/, '');
  return `${base}/realtime/v1/websocket?apikey=${encodeURIComponent(cfg.key)}&vsn=1.0.0`;
}

export function joinFrame(cfg: RealtimeConfig, ref: string): Frame & { join_ref: string } {
  return {
    topic: `realtime:${cfg.topic}`,
    event: 'phx_join',
    payload: { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } },
    ref,
    join_ref: ref,
  };
}

/** 수신 프레임에서 신호를 꺼낸다 (형식이 다르면 null) */
export function parseSignal(frame: Frame, cfg: RealtimeConfig): Signal | null {
  if (frame.topic !== `realtime:${cfg.topic}` || frame.event !== 'broadcast') return null;
  const outer = frame.payload ?? {};
  const inner = (outer.payload ?? outer) as Record<string, unknown>;
  const kind = inner.kind;
  if (kind !== 'message' && kind !== 'room' && kind !== 'read' && kind !== 'notification') return null;
  const roomId = typeof inner.roomId === 'string' && /^[0-9a-f-]{36}$/i.test(inner.roomId) ? inner.roomId : undefined;
  return { kind, roomId, ...(inner.op === 'new' ? { op: 'new' as const } : {}) };
}

export function connectSignals(
  cfg: RealtimeConfig,
  onSignal: (s: Signal) => void,
  onStatus: (s: SignalStatus) => void,
  WS: typeof WebSocket = WebSocket,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let ref = 0;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let joinRef = '';

  const send = (f: object) => {
    if (ws?.readyState === WS.OPEN) ws.send(JSON.stringify(f));
  };

  const open = () => {
    if (closed) return;
    onStatus('connecting');
    try {
      ws = new WS(socketUrl(cfg));
    } catch {
      scheduleRetry();
      return;
    }
    ws.onopen = () => {
      joinRef = String(++ref);
      send(joinFrame(cfg, joinRef));
      heartbeat = setInterval(() => send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }), 25_000);
    };
    ws.onmessage = (ev) => {
      let frame: Frame;
      try {
        frame = JSON.parse(String(ev.data)) as Frame;
      } catch {
        return;
      }
      if (frame.event === 'phx_reply' && frame.ref === joinRef) {
        if ((frame.payload as { status?: string } | undefined)?.status === 'ok') {
          attempt = 0;
          onStatus('live');
        } else {
          ws?.close();
        }
        return;
      }
      if (frame.event === 'phx_error' || frame.event === 'phx_close') {
        ws?.close();
        return;
      }
      const s = parseSignal(frame, cfg);
      if (s) onSignal(s);
    };
    ws.onclose = () => {
      clearInterval(heartbeat);
      if (!closed) {
        onStatus('down');
        scheduleRetry();
      }
    };
    ws.onerror = () => ws?.close();
  };

  const scheduleRetry = () => {
    if (closed) return;
    const delay = Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
    attempt += 1;
    retry = setTimeout(open, delay);
  };

  open();
  return () => {
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(retry);
    ws?.close();
    onStatus('off');
  };
}
