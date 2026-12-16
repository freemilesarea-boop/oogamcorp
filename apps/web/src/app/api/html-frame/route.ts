import { frameCsp, frameShell } from '@/components/site/html-frame';

/** "직접 만든 화면(HTML)" 블록용 격리 프레임 (내용 없는 고정 껍데기 — HTML 은 부모가 postMessage 로 전달) */
export const dynamic = 'force-static';

export function GET() {
  return new Response(frameShell(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': frameCsp(),
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
