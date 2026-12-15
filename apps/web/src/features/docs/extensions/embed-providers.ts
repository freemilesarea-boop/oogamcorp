/**
 * 임베드 허용 서비스 목록. 사용자가 입력한 주소를 정해진 형식의 임베드 주소로만 바꾼다
 * (임의 주소를 iframe 에 넣지 않음). CSP frame-src 도 아래 호스트만 허용한다 (apps/web/src/middleware.ts).
 */
export type EmbedProvider = 'youtube' | 'vimeo' | 'googleMaps' | 'figma' | 'loom';

export const EMBED_PROVIDER_LABELS: Record<EmbedProvider, string> = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  googleMaps: 'Google 지도',
  figma: 'Figma',
  loom: 'Loom',
};

/** CSP frame-src 에 넣는 호스트 (임베드 주소의 호스트와 정확히 일치해야 함) */
export const EMBED_FRAME_HOSTS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.google.com', 'https://www.figma.com', 'https://www.loom.com'];

export interface ResolvedEmbed {
  provider: EmbedProvider;
  src: string;
  /** 가로:세로 비율 (padding-top %) */
  aspect: number;
}

const ID = /^[A-Za-z0-9_-]{6,64}$/;

/** `<iframe src="…">` 붙여넣기도 허용 */
function extractUrl(input: string): string {
  const t = input.trim();
  const m = t.match(/<iframe[^>]*\ssrc=["']([^"']+)["']/i);
  return m ? m[1].replace(/&amp;/g, '&') : t;
}

export function resolveEmbed(raw: string | null | undefined): ResolvedEmbed | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(extractUrl(raw));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;

  // YouTube: watch?v=, youtu.be/, shorts/, embed/, live/
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let id: string | null = null;
    if (host === 'youtu.be') id = path.slice(1).split('/')[0];
    else if (path === '/watch') id = u.searchParams.get('v');
    else {
      const m = path.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      id = m?.[1] ?? null;
    }
    if (!id || !ID.test(id)) return null;
    const start = Number.parseInt(u.searchParams.get('t') ?? u.searchParams.get('start') ?? '', 10);
    const q = Number.isFinite(start) && start > 0 ? `?start=${start}` : '';
    return { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}${q}`, aspect: 56.25 };
  }

  // Vimeo: vimeo.com/123456, player.vimeo.com/video/123456
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = path.match(/(?:^\/video\/|^\/)(\d{4,15})(?:\/([0-9a-f]{6,20}))?/);
    if (!m) return null;
    const hash = m[2] ?? u.searchParams.get('h');
    const h = hash && /^[0-9a-f]{6,20}$/.test(hash) ? `?h=${hash}` : '';
    return { provider: 'vimeo', src: `https://player.vimeo.com/video/${m[1]}${h}`, aspect: 56.25 };
  }

  // Google 지도: 공유 → 지도 퍼가기(/maps/embed?pb=…) 또는 일반 지도 주소(/maps/place/…, /maps/@lat,lng, ?q=)
  if ((host === 'google.com' || host === 'maps.google.com') && (path.startsWith('/maps') || host === 'maps.google.com')) {
    if (path.startsWith('/maps/embed')) {
      const pb = u.searchParams.get('pb');
      if (!pb || !/^[\w!.:%*+-]+$/.test(pb)) return null;
      return { provider: 'googleMaps', src: `https://www.google.com/maps/embed?pb=${pb}`, aspect: 56.25 };
    }
    let q = u.searchParams.get('q') ?? u.searchParams.get('query');
    if (!q) {
      const place = path.match(/^\/maps\/(?:place|search)\/([^/]+)/);
      const at = path.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (place) q = decodeURIComponent(place[1].replace(/\+/g, ' '));
      else if (at) q = `${at[1]},${at[2]}`;
    }
    if (!q || q.length > 300) return null;
    return { provider: 'googleMaps', src: `https://www.google.com/maps?q=${encodeURIComponent(q)}&output=embed`, aspect: 56.25 };
  }

  // Figma: 파일·디자인·프로토타입·보드
  if (host === 'figma.com') {
    if (!/^\/(file|design|proto|board|slides)\/[A-Za-z0-9]{10,64}/.test(path)) return null;
    const clean = `https://www.figma.com${path}${u.search}`;
    return { provider: 'figma', src: `https://www.figma.com/embed?embed_host=oogam&url=${encodeURIComponent(clean)}`, aspect: 62.5 };
  }

  // Loom: loom.com/share/<id>, loom.com/embed/<id>
  if (host === 'loom.com') {
    const m = path.match(/^\/(?:share|embed)\/([0-9a-f]{16,64})/);
    if (!m) return null;
    return { provider: 'loom', src: `https://www.loom.com/embed/${m[1]}`, aspect: 62.5 };
  }
  return null;
}
