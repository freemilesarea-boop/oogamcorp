/**
 * "직접 만든 화면(HTML)" 블록의 격리 프레임.
 *
 * 보안 구조
 * - 프레임 문서는 응답 헤더 CSP `sandbox` 로 항상 고유(opaque) 출처에서 열린다 (주소를 직접 열어도 동일).
 *   → 사이트 쿠키·로그인 세션·localStorage·부모 화면 DOM 에 접근할 수 없다.
 * - 부모 쪽 iframe 에도 sandbox 를 걸고 allow-same-origin 은 절대 주지 않는다.
 * - HTML 내용은 주소에 싣지 않고, 프레임이 준비되면 부모가 postMessage 로 넘긴다(같은 부모 창에서 온 것만 받음).
 * - 프레임은 높이만 부모에게 알린다(내용에 맞춤 모드). 양식(<form>)은 입력값만 부모에게 넘겨 공개 문의로 접수한다(html-form-bridge).
 */

import { FORM_BRIDGE } from './html-form-bridge';

/** 프레임 → 부모: 준비됨 / 높이 */
export const FRAME_READY = 'oogam-html-ready';
export const FRAME_HEIGHT = 'oogam-html-height';
/** 부모 → 프레임: HTML */
export const FRAME_HTML = 'oogam-html';

/** 프레임에 허용하는 브라우저 기능: 클립보드 복사(쓰기만) */
export const FRAME_ALLOW = 'clipboard-write';

/**
 * 프레임 권한: 스크립트 실행, 양식 submit 이벤트(실제 전송은 CSP form-action 'none' 으로 막고 문의 접수 연결로 처리), 새 창 열기, 사용자가 누른 링크로만 사이트 이동 (같은 출처 권한 없음) */
export const FRAME_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation';

export function frameCsp(): string {
  return [
    `sandbox ${FRAME_SANDBOX}`,
    "default-src 'self' https: data: blob:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https: blob: data:",
    "style-src 'self' 'unsafe-inline' https: data:",
    "img-src 'self' https: data: blob:",
    "font-src 'self' https: data:",
    "media-src 'self' https: data: blob:",
    "connect-src 'self' https:",
    "frame-src https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/** 받은 HTML 끝에 붙이는 높이 알림 스크립트 */
export const HEIGHT_REPORTER = `<script>(function(){var last=0;function s(){var d=document.documentElement,b=document.body;var h=Math.ceil(Math.max(d?d.scrollHeight:0,b?b.scrollHeight:0));if(h&&h!==last){last=h;parent.postMessage({type:'${FRAME_HEIGHT}',h:h},'*')}}addEventListener('load',s);if(window.ResizeObserver){try{new ResizeObserver(s).observe(document.documentElement)}catch(e){}}setInterval(s,800);s()})();</script>`;

/**
 * 받은 HTML 끝에 붙이는 링크 보정 스크립트: target 없는 링크를 누르면
 * 사이트 안 주소는 사이트 화면 전체(_top), 외부 주소는 새 창으로 연다 (프레임 안에서만 바뀌는 것 방지).
 * 관리자 편집 미리보기(?preview=1)에서는 편집 중인 화면을 떠나지 않도록 웹 주소는 새 창으로 연다.
 * mailto:·tel: 은 화면을 떠나지 않으므로 항상 _top (프레임 안에서 열면 브라우저가 '차단됨'으로 막는다).
 */
export const LINK_FIXER = `<script>(function(){document.addEventListener('click',function(e){var t=e.target;var a=t&&t.closest?t.closest('a[href]'):null;if(!a||a.getAttribute('target'))return;var h=a.getAttribute('href')||'';if(!h||h.charAt(0)==='#'||/^javascript:/i.test(h))return;var u;try{u=new URL(h,location.href)}catch(x){return}var web=/^https?:$/.test(u.protocol);var pv=/[?&]preview=1/.test(location.search);a.setAttribute('target',(web&&(pv||u.host!==location.host))?'_blank':'_top');if(a.target==='_blank')a.setAttribute('rel','noopener noreferrer')},true)})();</script>`;

/** 프레임 껍데기 문서: 부모가 보낸 HTML 한 번만 받아 그대로 그린다 */
export function frameShell(): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>OOGAM</title></head><body style="margin:0"><script>
(function(){var done=false;addEventListener('message',function(e){if(done||e.source!==parent||!e.data||e.data.type!=='${FRAME_HTML}'||typeof e.data.html!=='string')return;done=true;var r=${JSON.stringify(HEIGHT_REPORTER + LINK_FIXER + FORM_BRIDGE).replace(/<\//g, '<\\/')};document.open();document.write(e.data.html+r);document.close();});parent.postMessage({type:'${FRAME_READY}'},'*');})();
</script></body></html>`;
}

/** 내용에 맞춤 모드의 최대 높이 (px) */
export const AUTO_MAX_HEIGHT = 40_000;

/** 높이 계산: 방식별 (px). auto 는 프레임이 알려 준 높이, 없으면 기본 */
export function frameHeight(mode: string | undefined, o: { reported?: number; height?: number; mobileHeight?: number; mobile: boolean }): string {
  if (mode === 'screen') return '100svh';
  if (mode === 'fixed') {
    const h = o.mobile ? (o.mobileHeight ?? o.height) : o.height;
    return `${Math.min(4000, Math.max(80, h ?? 600))}px`;
  }
  const r = o.reported && Number.isFinite(o.reported) ? o.reported : 0;
  // 페이지 하나를 통째로 넣는 경우도 있어 넉넉히 (넘치면 프레임 안에 스크롤이 하나 더 생긴다)
  return `${r > 0 ? Math.min(AUTO_MAX_HEIGHT, Math.max(40, r)) : 300}px`;
}
