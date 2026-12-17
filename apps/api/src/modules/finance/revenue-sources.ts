/**
 * 총 매출에 모으는 서비스 목록. 각 서비스 DB 에는 oogam_feed.revenue 뷰와 그 뷰만 읽는 계정(oogam_revenue_reader)이 있다
 * (뷰 정의: docs/revenue-feeds/*.sql). 접속 주소는 환경 변수로만 넣는다 — 새 서비스는 여기에 한 줄 추가하고 환경 변수를 넣으면 된다.
 */
export const REVENUE_SOURCES: readonly RevenueSourceDef[] = [
  { key: 'SRR', label: 'srr.kr', env: 'REVENUE_FEED_SRR_URL' },
  { key: 'DEUDDA', label: '듣다', env: 'REVENUE_FEED_DEUDDA_URL' },
  { key: 'STUDIOBODA', label: '스튜디오보다', env: 'REVENUE_FEED_STUDIOBODA_URL' },
  { key: 'E2UM', label: 'E2UM', env: 'REVENUE_FEED_E2UM_URL' },
  // DB 를 직접 읽을 수 없는 서비스: 서비스가 POST /api/v1/integrations/revenue 로 결제를 보낸다 (연동 토큰의 기본 출처 = pushName)
  { key: 'STREAMS247', label: '247streams', pushName: '247streams' },
];

export interface RevenueSourceDef {
  key: string;
  label: string;
  /** 읽어 오는 서비스: 접속 주소 환경 변수 이름 */
  env?: string;
  /** 보내 주는 서비스: 연동 토큰의 기본 출처(defaultSource) 값 */
  pushName?: string;
}

/** 연동 토큰의 기본 출처 → 보내 주는 서비스 (대소문자·공백 무시) */
export function pushSourceFor(defaultSource: string | null | undefined): RevenueSourceDef | null {
  const n = (defaultSource ?? '').trim().toLowerCase();
  if (!n) return null;
  return REVENUE_SOURCES.find((s) => s.pushName && s.pushName.toLowerCase() === n) ?? null;
}

/** 환경 변수에 접속 주소가 들어 있는 서비스만 */
export function configuredRevenueFeeds(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of REVENUE_SOURCES) {
    const url = s.env ? env[s.env]?.trim() : undefined;
    if (url) out[s.key] = url;
  }
  return out;
}

/**
 * Supabase 풀러 주소 보정: 트랜잭션 풀러(6543)는 prepared statement 를 못 쓰므로 pgbouncer=true, 연결은 1개만.
 */
export function feedConnectionUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith('pooler.supabase.com')) {
      if (!u.searchParams.has('pgbouncer') && (u.port === '6543' || u.port === '')) u.searchParams.set('pgbouncer', 'true');
      if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '1');
      if (!u.searchParams.has('connect_timeout')) u.searchParams.set('connect_timeout', '10');
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** 풀러가 프로젝트를 못 찾으면(aws-0 / aws-1 클러스터 차이) 다른 클러스터 주소를 한 번 더 시도한다 */
export function alternatePoolerUrl(url: string): string | null {
  const m = /\baws-(\d)-([a-z0-9-]+)\.pooler\.supabase\.com/.exec(url);
  if (!m) return null;
  const other = m[1] === '0' ? '1' : '0';
  return url.replace(m[0], `aws-${other}-${m[2]}.pooler.supabase.com`);
}

/** 오류 메시지에서 접속 주소·비밀번호가 새지 않게 지운다 */
export function redactError(message: string): string {
  return message
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***')
    .replace(/password=[^\s&]+/gi, 'password=***')
    .slice(0, 500);
}
