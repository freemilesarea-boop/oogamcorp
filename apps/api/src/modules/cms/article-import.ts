import { decodeEntities, parsePreview } from '../link-preview/link-preview.service';

/** 기사 주소에서 뽑은 뉴스·인사이트 초안 (저장하지 않는다 — 편집 화면에 채워 넣고 사람이 확인) */
export interface ArticleDraft {
  title: string | null;
  excerpt: string | null;
  /** 원본 대표 이미지 주소 (https 만) */
  imageUrl: string | null;
  source: string | null;
  sourceUrl: string;
  /** ISO 문자열 */
  publishedAt: string | null;
}

/** 도메인 → 언론사 이름 (og:site_name 이 영어·도메인인 곳이 많아 우선 적용) */
const OUTLETS: Record<string, string> = {
  'chosun.com': '조선일보', 'biz.chosun.com': '조선비즈', 'sportschosun.com': '스포츠조선', 'tvchosun.com': 'TV조선',
  'joongang.co.kr': '중앙일보', 'donga.com': '동아일보', 'ichannela.com': '채널A', 'hani.co.kr': '한겨레', 'khan.co.kr': '경향신문',
  'hankookilbo.com': '한국일보', 'segye.com': '세계일보', 'kmib.co.kr': '국민일보', 'munhwa.com': '문화일보', 'seoul.co.kr': '서울신문',
  'mk.co.kr': '매일경제', 'mbn.co.kr': 'MBN', 'hankyung.com': '한국경제', 'wowtv.co.kr': '한국경제TV', 'sedaily.com': '서울경제',
  'edaily.co.kr': '이데일리', 'mt.co.kr': '머니투데이', 'asiae.co.kr': '아시아경제', 'heraldcorp.com': '헤럴드경제', 'fnnews.com': '파이낸셜뉴스',
  'yna.co.kr': '연합뉴스', 'yonhapnewstv.co.kr': '연합뉴스TV', 'newsis.com': '뉴시스', 'news1.kr': '뉴스1', 'newspim.com': '뉴스핌',
  'nocutnews.co.kr': '노컷뉴스', 'ohmynews.com': '오마이뉴스', 'kbs.co.kr': 'KBS', 'imbc.com': 'MBC', 'sbs.co.kr': 'SBS', 'jtbc.co.kr': 'JTBC',
  'ytn.co.kr': 'YTN', 'etnews.com': '전자신문', 'zdnet.co.kr': '지디넷코리아', 'bloter.net': '블로터', 'inews24.com': '아이뉴스24',
  'ddaily.co.kr': '디지털데일리', 'thebell.co.kr': '더벨', 'platum.kr': '플래텀', 'venturesquare.net': '벤처스퀘어', 'besuccess.com': '비석세스',
  'sportsseoul.com': '스포츠서울', 'osen.co.kr': 'OSEN', 'xportsnews.com': '엑스포츠뉴스', 'starnewskorea.com': '스타뉴스', 'tenasia.co.kr': '텐아시아',
  'mydaily.co.kr': '마이데일리', 'isplus.com': '일간스포츠', 'newsen.com': '뉴스엔', 'topstarnews.net': '톱스타뉴스', 'dispatch.co.kr': '디스패치',
  'koreaherald.com': '코리아헤럴드', 'koreatimes.co.kr': '코리아타임스', 'koreajoongangdaily.joins.com': '코리아중앙데일리',
};

/** 포털(네이버·다음) 기사면 원래 언론사를 따로 찾아야 한다 */
const PORTALS = /(^|\.)(naver\.com|daum\.net)$/;

export function outletFromHost(host: string): string | null {
  const h = host.toLowerCase().replace(/^www\./, '');
  const parts = h.split('.');
  // 가장 긴 접미사부터 (biz.chosun.com → chosun.com)
  for (let i = 0; i < parts.length - 1; i++) {
    const name = OUTLETS[parts.slice(i).join('.')];
    if (name) return name;
  }
  return null;
}

function metaMap(head: string): Map<string, string> {
  const metas = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (key && content !== undefined && !metas.has(key)) metas.set(key, decodeEntities(content).trim());
  }
  return metas;
}

/** JSON-LD 의 NewsArticle·Article 객체들 */
function jsonLdArticles(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 4 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    const t = o['@type'];
    const types = Array.isArray(t) ? t : [t];
    if (types.some((x) => typeof x === 'string' && /Article|NewsArticle|ReportageNewsArticle|BlogPosting/.test(x))) out.push(o);
    if (o['@graph']) walk(o['@graph'], depth + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1].trim()), 0);
    } catch {
      /* 깨진 JSON-LD 는 무시 */
    }
  }
  return out;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** 여러 날짜 표기 → ISO. 시간대 없는 값은 한국 시간으로 본다 */
export function parseArticleDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/); // 20241212093000 (og:regDate)
  if (!m) m = v.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = m;
    const t = Date.UTC(+y, +mo - 1, +d, +h - 9, +mi, +s);
    return Number.isFinite(t) && +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? new Date(t).toISOString() : null;
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** 제목 끝의 " - 중앙일보", " | 매일경제" 같은 언론사 꼬리 제거 */
function stripTitleSuffix(title: string, names: (string | null)[]): string {
  let t = title;
  for (const n of names) {
    if (!n) continue;
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(`\\s*[-|:·–—]\\s*${esc}\\s*$`, 'i'), '').replace(new RegExp(`^\\[?${esc}\\]\\s*`, 'i'), '');
  }
  return t.trim() || title;
}

const hasHangul = (s: string | null) => !!s && /[가-힣]/.test(s);

/** 기사 HTML → 뉴스·인사이트 초안 */
export function parseArticle(html: string, pageUrl: string): ArticleDraft {
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200_000);
  const metas = metaMap(head);
  const base = parsePreview(html, pageUrl);
  const ld = jsonLdArticles(html)[0] ?? {};
  const host = (() => {
    try {
      return new URL(pageUrl).hostname;
    } catch {
      return '';
    }
  })();

  // 언론사: 포털이면 기사 작성 언론사 → 도메인 표 → 한글 og:site_name → JSON-LD publisher → og:site_name
  const publisher = ld.publisher && typeof ld.publisher === 'object' ? str((ld.publisher as Record<string, unknown>).name) : null;
  const portalAuthor = PORTALS.test(host)
    ? (metas.get('og:article:author') ?? metas.get('article:author') ?? metas.get('twitter:creator') ?? '').split('|')[0].trim() || null
    : null;
  const siteName = str(metas.get('og:site_name'));
  const source = (portalAuthor && !/^https?:/i.test(portalAuthor) ? portalAuthor : null)
    ?? outletFromHost(host)
    ?? (hasHangul(siteName) ? siteName : null)
    ?? publisher
    ?? siteName
    ?? (host.replace(/^www\./, '') || null);

  const rawTitle = str(ld.headline) ?? base.title;
  const title = rawTitle ? stripTitleSuffix(rawTitle, [source, siteName, publisher]).slice(0, 200) : null;
  const excerpt = (base.description ?? str(ld.description))?.replace(/\s+/g, ' ').slice(0, 500) ?? null;
  const publishedAt = parseArticleDate(
    metas.get('article:published_time') ?? metas.get('og:article:published_time') ?? str(ld.datePublished) ?? metas.get('og:regdate')
      ?? metas.get('datepublished') ?? metas.get('pubdate') ?? metas.get('publish-date') ?? metas.get('date'),
  );
  const canonical = (() => {
    const c = metas.get('og:url') ?? head.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*["']([^"']+)["']/i)?.[1];
    try {
      const u = c ? new URL(decodeEntities(c), pageUrl) : null;
      return u && (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString() : pageUrl;
    } catch {
      return pageUrl;
    }
  })();

  return { title, excerpt, imageUrl: base.image, source: source ? source.slice(0, 40) : null, sourceUrl: canonical.slice(0, 1000), publishedAt };
}
