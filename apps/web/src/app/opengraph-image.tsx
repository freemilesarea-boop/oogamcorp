import { ImageResponse } from 'next/og';

/** 기본 공유(OG) 이미지 — 브랜드 문구만 사용 (외부 폰트 없이 기본 글꼴, 영문). 빌드 시 정적 생성 */
export const alt = 'OOGAM — Ideas Become Impact.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          background: '#0a0a0a', color: '#ffffff', padding: '72px 80px',
        }}
      >
        <div style={{ display: 'flex', fontSize: 28, letterSpacing: 8, color: 'rgba(255,255,255,0.55)' }}>AI EDUCATION · AI MUSIC MEDIA · AI TECHNOLOGY</div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 84, fontWeight: 700, letterSpacing: -3, lineHeight: 1.05 }}>Ideas Become Impact.</div>
        </div>
        <div style={{ display: 'flex', fontSize: 190, fontWeight: 800, letterSpacing: -12, lineHeight: 0.8 }}>OOGAM</div>
      </div>
    ),
    size,
  );
}
