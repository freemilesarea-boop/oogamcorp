import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuthContext } from '../../common/auth/auth.types';
import { outletFromHost, parseArticle, parseArticleDate } from './article-import';
import { ArticleImportService } from './article-import.service';
import type { MediaService } from './media.service';

describe('기사 주소로 채우기: 파싱', () => {
  it('og 태그·언론사 표·제목 꼬리 제거·날짜', () => {
    const html = `<html><head>
      <title>무시됨</title>
      <meta property="og:title" content="오감, 신규 브랜드 &quot;듣다&quot; 출시 - 중앙일보">
      <meta property="og:description" content="  오디오 콘텐츠
        플랫폼을 선보였다.  ">
      <meta property="og:image" content="https://img.joongang.co.kr/a.jpg">
      <meta property="og:site_name" content="The JoongAng">
      <meta property="og:url" content="https://www.joongang.co.kr/article/123">
      <meta property="article:published_time" content="2026-12-20T09:30:00+09:00">
    </head><body></body></html>`;
    expect(parseArticle(html, 'https://www.joongang.co.kr/article/123?utm=x')).toEqual({
      title: '오감, 신규 브랜드 "듣다" 출시',
      excerpt: '오디오 콘텐츠 플랫폼을 선보였다.',
      imageUrl: 'https://img.joongang.co.kr/a.jpg',
      source: '중앙일보',
      sourceUrl: 'https://www.joongang.co.kr/article/123',
      publishedAt: '2026-12-20T00:30:00.000Z',
    });
  });

  it('네이버 뉴스: 기사 작성 언론사를 쓴다', () => {
    const html = `<head><meta property="og:title" content="제목"><meta property="og:site_name" content="네이버 뉴스">
      <meta property="og:article:author" content="연합뉴스 | 네이버"></head>`;
    expect(parseArticle(html, 'https://n.news.naver.com/mnews/article/001/0001').source).toBe('연합뉴스');
  });

  it('JSON-LD 에서 제목·날짜·언론사', () => {
    const html = `<head><title>x</title><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"블록체인 기사","datePublished":"2026-11-02 14:05","publisher":{"@type":"Organization","name":"테크뉴스"}}]}</script></head>`;
    const r = parseArticle(html, 'https://unknown-news.example/a');
    expect(r.title).toBe('블록체인 기사');
    expect(r.source).toBe('테크뉴스');
    expect(r.publishedAt).toBe('2026-11-02T05:05:00.000Z');
  });

  it('한글 사이트명, 없으면 도메인', () => {
    expect(parseArticle('<head><meta property="og:title" content="a"><meta property="og:site_name" content="오감일보"></head>', 'https://ogam.example/a').source).toBe('오감일보');
    expect(parseArticle('<head><title>a</title></head>', 'https://www.ogam.example/a').source).toBe('ogam.example');
  });

  it('도메인 → 언론사', () => {
    expect(outletFromHost('biz.chosun.com')).toBe('조선비즈');
    expect(outletFromHost('www.chosun.com')).toBe('조선일보');
    expect(outletFromHost('m.mk.co.kr')).toBe('매일경제');
    expect(outletFromHost('example.com')).toBeNull();
  });

  it('날짜 표기', () => {
    expect(parseArticleDate('20241212093000')).toBe('2024-12-12T00:30:00.000Z');
    expect(parseArticleDate('2024.12.12')).toBe('2024-12-11T15:00:00.000Z');
    expect(parseArticleDate('2024-12-12T09:30:00Z')).toBe('2024-12-12T09:30:00.000Z');
    expect(parseArticleDate('언젠가')).toBeNull();
    expect(parseArticleDate(null)).toBeNull();
  });
});

describe('기사 주소로 채우기: 가져오기', () => {
  let server: http.Server;
  let port: number;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex');
  const uploaded: Buffer[] = [];
  const media = {
    maxBytes: () => 4 * 1024 * 1024,
    upload: jest.fn(async (_a: AuthContext, f: { buffer: Buffer }) => {
      uploaded.push(f.buffer);
      return { url: 'https://storage.example/cms/x.webp' };
    }),
  } as unknown as MediaService;
  const auth = { organizationId: 'org', userId: 'u' } as AuthContext;
  let svc: ArticleImportService;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/euckr') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=euc-kr' });
        // "기사" (EUC-KR)
        res.end(Buffer.concat([Buffer.from('<html><head><meta property="og:title" content="'), Buffer.from('b1e2bbe7', 'hex'), Buffer.from('"></head></html>')]));
      } else if (req.url === '/notitle') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><head></head></html>');
      } else if (req.url === '/img.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(png);
      } else if (req.url === '/svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end('<svg/>');
      } else {
        res.writeHead(403);
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    svc = new ArticleImportService(media);
    svc.fetchOptions = { isAllowed: () => true, allowedPorts: [String(port)] };
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('EUC-KR 페이지', async () => {
    const r = await svc.import(auth, `http://127.0.0.1:${port}/euckr`);
    expect(r.title).toBe('기사');
    expect(r.coverImageUrl).toBeNull();
  });

  it('제목이 없거나 접근이 막히면 안내 오류', async () => {
    await expect(svc.import(auth, `http://127.0.0.1:${port}/notitle`)).rejects.toThrow('제목');
    await expect(svc.import(auth, `http://127.0.0.1:${port}/blocked`)).rejects.toThrow('자동 접근');
  });

  it('기본 정책에서는 내부 주소를 거부', async () => {
    const plain = new ArticleImportService(media);
    await expect(plain.import(auth, 'http://127.0.0.1/a')).rejects.toThrow('허용되지 않는');
    await expect(plain.import(auth, 'file:///etc/passwd')).rejects.toThrow('http(s)');
  });

  it('대표 이미지는 받아서 이미지 업로드로 저장, 이미지가 아니면 건너뜀', async () => {
    const copy = (u: string) => (svc as unknown as { copyImage(a: AuthContext, u: string, alt: string): Promise<string | null> }).copyImage(auth, u, '제목');
    expect(await copy(`http://127.0.0.1:${port}/img.png`)).toBe('https://storage.example/cms/x.webp');
    expect(uploaded[0].equals(png)).toBe(true);
    expect(await copy(`http://127.0.0.1:${port}/svg`)).toBeNull();
    expect(await copy(`http://127.0.0.1:${port}/blocked`)).toBeNull();
  });
});
