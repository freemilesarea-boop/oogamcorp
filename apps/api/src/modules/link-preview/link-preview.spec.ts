import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { fetchHtml, parsePreview, PreviewFetchError, validateTarget } from './link-preview.service';
import { BlockedAddressError, guardedLookup, isBlockedAddress } from './ssrf-guard';

describe('SSRF 가드: 주소 판별', () => {
  it.each([
    '127.0.0.1', '127.255.255.254', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'ff02::1', 'not-an-ip',
  ])('차단: %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '192.169.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2002:0808:0808::'])('허용: %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it('주소 형식 검사: 스킴·포트·계정·IP 리터럴', () => {
    expect(validateTarget('https://example.com/a?b=1').hostname).toBe('example.com');
    for (const bad of [
      'file:///etc/passwd', 'ftp://example.com/', 'gopher://x', 'javascript:alert(1)', 'http://user:pw@example.com/', 'http://example.com:22/',
      'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://2130706433/', 'http://0x7f000001/', 'http://localhost/', 'http://app.localhost/', 'not a url',
    ]) {
      expect(() => validateTarget(bad)).toThrow(PreviewFetchError);
    }
  });

  it('DNS 조회 결과가 루프백이면 연결 전에 차단 (lookup 단계)', async () => {
    const err = await new Promise<Error | null>((resolve) => guardedLookup()('localhost', {}, (e) => resolve(e)));
    expect(err).toBeInstanceOf(BlockedAddressError);
  });
});

describe('링크 미리보기 가져오기', () => {
  let server: http.Server;
  let port: number;
  const big = `<html><head><title>큰 문서</title></head><body>${'x'.repeat(3 * 1024 * 1024)}</body></html>`;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? '/';
      if (url === '/page') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><title>기본 제목</title>
          <meta property="og:title" content="오감 &amp; 문서">
          <meta name="description" content="설명입니다">
          <meta property="og:image" content="https://cdn.example.com/a.png">
          <meta property="og:site_name" content="OOGAM"></head><body>본문</body></html>`);
      } else if (url === '/gzip') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
        res.end(gzipSync('<html><head><title>압축됨</title></head></html>'));
      } else if (url === '/to-meta') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
      } else if (url === '/to-private-name') {
        res.writeHead(301, { Location: 'http://localhost/' });
        res.end();
      } else if (url === '/to-page') {
        res.writeHead(302, { Location: '/page' });
        res.end();
      } else if (url === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        res.end();
      } else if (url === '/big') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(big);
      } else if (url === '/hang') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.write('<html><head>');
        // 응답을 끝내지 않음
      } else if (url === '/pdf') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        res.end('%PDF-1.4');
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  // 테스트 서버(127.0.0.1)만 예외로 허용하고 나머지는 기본 정책
  const opts = () => ({ isAllowed: (ip: string) => ip === '127.0.0.1' || !isBlockedAddress(ip), allowedPorts: ['', '80', '443', String(port)] });

  it('기본 정책에서는 테스트 서버(루프백)도 차단', async () => {
    await expect(fetchHtml(`http://127.0.0.1:${port}/page`, { allowedPorts: [String(port)] })).rejects.toThrow('허용되지 않는 주소');
  });

  it('og 메타 추출 + 상대 리다이렉트 따라가기', async () => {
    const res = await fetchHtml(`http://127.0.0.1:${port}/to-page`, opts());
    expect(res.url).toBe(`http://127.0.0.1:${port}/page`);
    const p = parsePreview(res.body.toString('utf8'), res.url);
    expect(p).toEqual({ title: '오감 & 문서', description: '설명입니다', image: 'https://cdn.example.com/a.png', siteName: 'OOGAM' });
  });

  it('gzip 응답도 해제해 읽는다', async () => {
    const res = await fetchHtml(`http://127.0.0.1:${port}/gzip`, opts());
    expect(parsePreview(res.body.toString('utf8'), res.url).title).toBe('압축됨');
  });

  it('사설 주소(메타데이터)·사설 이름으로의 리다이렉트는 차단', async () => {
    await expect(fetchHtml(`http://127.0.0.1:${port}/to-meta`, opts())).rejects.toThrow('허용되지 않는 주소');
    await expect(fetchHtml(`http://127.0.0.1:${port}/to-private-name`, opts())).rejects.toThrow('허용되지 않는 주소');
  });

  it('리다이렉트 횟수 제한', async () => {
    await expect(fetchHtml(`http://127.0.0.1:${port}/loop`, opts())).rejects.toThrow('리다이렉트');
  });

  it('최대 1MB 까지만 읽는다', async () => {
    const res = await fetchHtml(`http://127.0.0.1:${port}/big`, opts());
    expect(res.body.length).toBe(1024 * 1024);
    expect(parsePreview(res.body.toString('utf8'), res.url).title).toBe('큰 문서');
  });

  it('제한 시간 초과', async () => {
    const started = Date.now();
    await expect(fetchHtml(`http://127.0.0.1:${port}/hang`, { ...opts(), timeoutMs: 300 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('HTML 이 아니면 본문을 읽지 않는다', async () => {
    const res = await fetchHtml(`http://127.0.0.1:${port}/pdf`, opts());
    expect(res.body.length).toBe(0);
  });

  it('미리보기 이미지는 https·비IP 주소만', () => {
    expect(parsePreview('<meta property="og:image" content="http://x.com/a.png">', 'https://x.com').image).toBeNull();
    expect(parsePreview('<meta property="og:image" content="https://10.0.0.1/a.png">', 'https://x.com').image).toBeNull();
    expect(parsePreview('<meta property="og:image" content="/img/a.png">', 'https://x.com/p').image).toBe('https://x.com/img/a.png');
  });
});
