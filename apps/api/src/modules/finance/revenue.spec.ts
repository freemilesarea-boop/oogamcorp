import { alternatePoolerUrl, configuredRevenueFeeds, feedConnectionUrl, pushSourceFor, redactError } from './revenue-sources';
import { cleanFeedRows, isPoolerTenantMissing, type FeedRow } from './revenue.service';

const row = (over: Partial<FeedRow> = {}): FeedRow => ({
  external_id: 'enroll:1', category: '강의', product: 'AI 음원 강의', amount: '550000.00', refund_amount: '0.00',
  status: 'PAID', paid_at: '2026-12-01T03:00:00.000Z', canceled_at: null, payapp_mul_no: '123', updated_at: null, ...over,
});

describe('총 매출 피드', () => {
  it('접속 주소가 있는 서비스만 고른다', () => {
    expect(configuredRevenueFeeds({ REVENUE_FEED_SRR_URL: 'postgresql://a', REVENUE_FEED_DEUDDA_URL: '  ' } as NodeJS.ProcessEnv)).toEqual({ SRR: 'postgresql://a' });
  });

  it('연동 토큰의 기본 출처로 보내 주는 서비스를 찾는다 (읽어 오는 서비스는 안 됨)', () => {
    expect(pushSourceFor(' 247Streams ')?.key).toBe('STREAMS247');
    expect(pushSourceFor('E2UM')).toBeNull();
    expect(pushSourceFor('srr.kr')).toBeNull();
    expect(pushSourceFor(null)).toBeNull();
  });

  it('Supabase 풀러 주소에는 pgbouncer·연결 1개 설정을 붙인다', () => {
    const u = new URL(feedConnectionUrl('postgresql://r.abc:pw@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres'));
    expect(u.searchParams.get('pgbouncer')).toBe('true');
    expect(u.searchParams.get('connection_limit')).toBe('1');
    expect(feedConnectionUrl('postgresql://oogam@localhost/oogam_e2e?host=/var/tmp')).toBe('postgresql://oogam@localhost/oogam_e2e?host=/var/tmp');
  });

  it('풀러 클러스터(aws-0/aws-1)를 바꾼 주소를 만든다', () => {
    expect(alternatePoolerUrl('postgresql://r:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres')).toBe('postgresql://r:p@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres');
    expect(alternatePoolerUrl('postgresql://localhost/x')).toBeNull();
  });

  it('풀러가 프로젝트를 못 찾는 오류를 알아본다', () => {
    expect(isPoolerTenantMissing('FATAL: (ENOTFOUND) tenant/user oogam_revenue_reader.abc not found')).toBe(true);
    expect(isPoolerTenantMissing('FATAL: Tenant or user not found')).toBe(true);
    expect(isPoolerTenantMissing('password authentication failed for user')).toBe(false);
  });

  it('오류 메시지에서 접속 주소·비밀번호를 지운다', () => {
    const msg = redactError('Can\'t reach postgresql://r.abc:secretpw@host:6543/postgres password=abc&x=1');
    expect(msg).not.toContain('secretpw');
    expect(msg).not.toContain('abc&');
  });

  it('이상한 줄은 버리고 중복은 한 번만 넣는다', () => {
    const out = cleanFeedRows([
      row(),
      row(),
      row({ external_id: 'enroll:2', amount: 'abc' }),
      row({ external_id: 'enroll:3', paid_at: 'nope' }),
      row({ external_id: 'enroll:4', status: 'weird', category: '' }),
      row({ external_id: '  ' }),
    ]);
    expect(out.map((r) => r.external_id)).toEqual(['enroll:1', 'enroll:4']);
    expect(out[1]).toMatchObject({ status: 'PAID', category: '기타' });
  });
});
