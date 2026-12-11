import { Injectable } from '@nestjs/common';
import { loadConfig } from '../../../config/configuration';
import type { GoogleEvent } from './google-mapping';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'];

export class GoogleApiError extends Error {
  constructor(public readonly status: number, public readonly reason: string) {
    super(`Google API ${status}${reason ? ` (${reason})` : ''}`);
  }
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

export interface EventsPage {
  items: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

/** 구글 OAuth·캘린더 REST 호출. 테스트에서는 이 클래스를 대체한다 */
@Injectable()
export class GoogleApi {
  private async call<T>(url: string, init: RequestInit & { token?: string } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(10_000) });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      // 오류 응답에서 이유 코드만 남긴다 (토큰·본문은 기록하지 않음)
      const b = body as { error?: string | { errors?: { reason?: string }[]; status?: string } } | null;
      const reason = typeof b?.error === 'string' ? b.error : b?.error?.errors?.[0]?.reason ?? b?.error?.status ?? '';
      throw new GoogleApiError(res.status, String(reason).slice(0, 60));
    }
    return body as T;
  }

  authUrl(redirectUri: string, state: string): string {
    const c = loadConfig().google;
    const q = new URLSearchParams({
      client_id: c.clientId ?? '',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GOOGLE_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    return `${AUTH_URL}?${q}`;
  }

  exchangeCode(code: string, redirectUri: string): Promise<TokenResponse> {
    const c = loadConfig().google;
    return this.call<TokenResponse>(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: c.clientId ?? '', client_secret: c.clientSecret ?? '', redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    });
  }

  refresh(refreshToken: string): Promise<TokenResponse> {
    const c = loadConfig().google;
    return this.call<TokenResponse>(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ refresh_token: refreshToken, client_id: c.clientId ?? '', client_secret: c.clientSecret ?? '', grant_type: 'refresh_token' }),
    });
  }

  async revoke(token: string): Promise<void> {
    await this.call(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) }).catch(() => undefined);
  }

  listEvents(token: string, calendarId: string, q: { syncToken?: string; timeMin?: string; pageToken?: string }): Promise<EventsPage> {
    const p = new URLSearchParams({ maxResults: '250', showDeleted: 'true' });
    if (q.syncToken) p.set('syncToken', q.syncToken);
    else if (q.timeMin) p.set('timeMin', q.timeMin);
    if (q.pageToken) p.set('pageToken', q.pageToken);
    return this.call<EventsPage>(`${API}/calendars/${encodeURIComponent(calendarId)}/events?${p}`, { token });
  }

  insertEvent(token: string, calendarId: string, body: Record<string, unknown>): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${API}/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none`, {
      method: 'POST', token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  updateEvent(token: string, calendarId: string, eventId: string, body: Record<string, unknown>): Promise<GoogleEvent> {
    return this.call<GoogleEvent>(`${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
      method: 'PUT', token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  async deleteEvent(token: string, calendarId: string, eventId: string): Promise<void> {
    try {
      await this.call(`${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, { method: 'DELETE', token });
    } catch (e) {
      if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
      throw e;
    }
  }
}

/** id_token 의 email (토큰 엔드포인트에서 TLS 로 직접 받은 값이므로 서명 검증 없이 읽는다) */
export function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string };
    return typeof payload.email === 'string' ? payload.email.slice(0, 200) : null;
  } catch {
    return null;
  }
}
