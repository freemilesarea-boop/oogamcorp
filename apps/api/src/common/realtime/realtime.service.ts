import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { loadConfig } from '../../config/configuration';

export interface RealtimeClientConfig {
  /** Supabase 프로젝트 주소 (https://xxx.supabase.co) */
  url: string;
  /** 공개(publishable) 키 — 브라우저에 노출되어도 되는 키 */
  key: string;
  /** 이 사용자 전용 신호 채널 이름 (추측 불가) */
  topic: string;
}

/** 신호 내용: 어느 방에 무슨 변화가 있는지만. 메시지 본문·작성자 등은 절대 넣지 않는다 */
export interface RealtimeSignal {
  roomId?: string;
  kind: 'message' | 'room' | 'read' | 'notification';
  /** 'new' = 새 메시지 추가만 (화면이 최근 이후 분량만 받아 가면 된다) */
  op?: 'new';
}

/**
 * 실시간 "새 소식 있음" 신호 (Supabase Realtime Broadcast).
 * - 사용자별 채널 이름은 서버 비밀키 HMAC 으로 만들어 추측할 수 없다.
 * - 신호에는 내용이 없으므로 채널이 노출되어도 대화 내용은 새지 않는다. 화면은 신호를 받으면 API(권한 검사)로 다시 조회한다.
 * - 설정(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_PUBLISHABLE_KEY)이 없으면 비활성 — 화면은 주기적 확인으로 동작한다.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);

  private settings() {
    const cfg = loadConfig();
    const url = cfg.storage.supabaseUrl?.replace(/\/+$/, '');
    const serviceKey = cfg.storage.supabaseKey;
    const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || undefined;
    if (!url || !serviceKey || !publicKey || process.env.REALTIME_DISABLED === '1') return null;
    return { url, serviceKey, publicKey, secret: cfg.encryptionKey };
  }

  topicFor(userId: string, secret = loadConfig().encryptionKey): string {
    return 'oogam-u-' + createHmac('sha256', secret).update(`realtime-topic:${userId}`).digest('base64url').slice(0, 32);
  }

  /** 문서 공동 편집 채널 이름 (문서별, 추측 불가). 열람 권한이 있는 사람에게만 알려 준다 */
  docTopicFor(pageId: string, secret = loadConfig().encryptionKey): string {
    return 'oogam-d-' + createHmac('sha256', secret).update(`realtime-doc:${pageId}`).digest('base64url').slice(0, 32);
  }

  /** 문서 채널 접속 정보 (설정이 없으면 null → 화면은 주기적 확인으로 동작) */
  docClientConfig(pageId: string): RealtimeClientConfig | null {
    const s = this.settings();
    if (!s) return null;
    return { url: s.url, key: s.publicKey, topic: this.docTopicFor(pageId, s.secret) };
  }

  /** 문서 변경 신호: 순번만 보낸다 (내용 없음 — 화면이 API 로 변경분을 받아 간다) */
  async signalDoc(pageId: string, seq: number): Promise<void> {
    const s = this.settings();
    if (!s) return;
    await this.post(s, [{ topic: this.docTopicFor(pageId, s.secret), event: 'doc', payload: { kind: 'doc', seq } }]);
  }

  clientConfig(userId: string): RealtimeClientConfig | null {
    const s = this.settings();
    if (!s) return null;
    return { url: s.url, key: s.publicKey, topic: this.topicFor(userId, s.secret) };
  }

  /** 대상 사용자들에게 신호 전송 (실패해도 요청은 성공 처리 — 화면의 주기 확인이 보완) */
  async signal(userIds: string[], signal: RealtimeSignal): Promise<void> {
    const s = this.settings();
    const ids = [...new Set(userIds)].filter(Boolean);
    if (!s || ids.length === 0) return;
    const payload = { kind: signal.kind, ...(signal.roomId ? { roomId: signal.roomId } : {}), ...(signal.op ? { op: signal.op } : {}) };
    const messages = ids.map((id) => ({ topic: this.topicFor(id, s.secret), event: 'signal', payload }));
    await this.post(s, messages);
  }

  private async post(s: { url: string; serviceKey: string }, messages: { topic: string; event: string; payload: object }[]): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    try {
      for (let i = 0; i < messages.length; i += 100) {
        const res = await fetch(`${s.url}/realtime/v1/api/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: s.serviceKey, Authorization: `Bearer ${s.serviceKey}` },
          body: JSON.stringify({ messages: messages.slice(i, i + 100) }),
          signal: ctrl.signal,
        });
        if (!res.ok) this.logger.warn(`실시간 신호 전송 실패: HTTP ${res.status}`);
      }
    } catch (e) {
      this.logger.warn(`실시간 신호 전송 실패: ${(e as Error).name}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

@Global()
@Module({ providers: [RealtimeService], exports: [RealtimeService] })
export class RealtimeModule {}
