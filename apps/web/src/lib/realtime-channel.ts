'use client';

/**
 * Supabase Realtime(Phoenix 웹소켓) 채널 하나에 접속해 broadcast 를 주고받는 최소 클라이언트.
 * 문서 공동 편집에서 "변경 있음(seq)" 신호 수신과 커서 위치(awareness) 교환에 쓴다.
 * 내용(본문)은 이 채널로 오가지 않는다 — 본문 변경분은 항상 API(권한 검사)를 거친다.
 */
export interface ChannelConfig {
  url: string;
  key: string;
  topic: string;
}

export type ChannelStatus = 'connecting' | 'live' | 'down' | 'off';

export interface Channel {
  /** 같은 채널의 다른 접속자에게 보내기 (연결 전이면 버림) */
  send: (event: string, payload: Record<string, unknown>) => void;
  close: () => void;
}

type Frame = { topic?: string; event?: string; ref?: string | null; join_ref?: string | null; payload?: Record<string, unknown> };

export function channelSocketUrl(cfg: ChannelConfig): string {
  const base = cfg.url.replace(/^http/, 'ws').replace(/\/+$/, '');
  return `${base}/realtime/v1/websocket?apikey=${encodeURIComponent(cfg.key)}&vsn=1.0.0`;
}

export function connectChannel(
  cfg: ChannelConfig,
  handlers: { onBroadcast: (event: string, payload: Record<string, unknown>) => void; onStatus?: (s: ChannelStatus) => void; onJoined?: () => void },
  WS: typeof WebSocket = WebSocket,
): Channel {
  const topic = `realtime:${cfg.topic}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let joined = false;
  let attempt = 0;
  let ref = 0;
  let joinRef = '';
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const raw = (f: Frame) => {
    if (ws?.readyState === WS.OPEN) ws.send(JSON.stringify(f));
  };

  const open = () => {
    if (closed) return;
    handlers.onStatus?.('connecting');
    try {
      ws = new WS(channelSocketUrl(cfg));
    } catch {
      scheduleRetry();
      return;
    }
    ws.onopen = () => {
      joinRef = String(++ref);
      raw({
        topic,
        event: 'phx_join',
        payload: { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } },
        ref: joinRef,
        join_ref: joinRef,
      });
      heartbeat = setInterval(() => raw({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }), 25_000);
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
          joined = true;
          handlers.onStatus?.('live');
          handlers.onJoined?.();
        } else {
          ws?.close();
        }
        return;
      }
      if (frame.topic !== topic) return;
      if (frame.event === 'phx_error' || frame.event === 'phx_close') {
        ws?.close();
        return;
      }
      if (frame.event === 'broadcast') {
        const outer = frame.payload ?? {};
        const event = typeof outer.event === 'string' ? outer.event : '';
        const inner = (outer.payload ?? {}) as Record<string, unknown>;
        if (event && inner && typeof inner === 'object') handlers.onBroadcast(event, inner);
      }
    };
    ws.onclose = () => {
      joined = false;
      clearInterval(heartbeat);
      if (!closed) {
        handlers.onStatus?.('down');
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
  return {
    send: (event, payload) => {
      if (!joined) return;
      raw({ topic, event: 'broadcast', payload: { type: 'broadcast', event, payload }, ref: String(++ref), join_ref: joinRef });
    },
    close: () => {
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(retry);
      ws?.close();
      handlers.onStatus?.('off');
    },
  };
}
