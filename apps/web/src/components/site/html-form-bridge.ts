/**
 * "직접 만든 화면(HTML)" 안의 <form> 을 사이트 문의 접수로 연결.
 *
 * 격리 프레임은 사이트 주소로 직접 전송할 수 없으므로(CSP form-action 'none'),
 * 프레임 스크립트가 submit 을 가로채 입력값만 부모에게 넘기고, 부모 화면이 공개 문의 API 로 접수한 뒤 결과를 돌려준다.
 */

/** 프레임 → 부모: 양식 입력값 */
export const FRAME_FORM = 'oogam-html-form';
/** 부모 → 프레임: 접수 결과 */
export const FRAME_FORM_RESULT = 'oogam-html-form-result';

export type InquiryCategory = 'PROJECT' | 'PARTNERSHIP' | 'CAREER' | 'PRESS' | 'GENERAL';

export interface InquiryInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  category: InquiryCategory;
  message: string;
  privacyConsent: boolean;
  website?: string;
}

/** 문의 유형 글자 → 접수 분류 (한국어 이름·영문 값 모두) */
const CATEGORY_LABELS: [RegExp, InquiryCategory][] = [
  [/^(project|프로젝트)/i, 'PROJECT'],
  [/^(partnership|제휴|파트너)/i, 'PARTNERSHIP'],
  [/^(career|채용|recruit)/i, 'CAREER'],
  [/^(press|언론|미디어|media)/i, 'PRESS'],
  [/^(general|기타|etc)/i, 'GENERAL'],
];

/** 분류와 정확히 같은 유형 이름 (내용 앞에 따로 남길 필요 없음) */
const CANONICAL = /^(project|partnership|career|press|general|프로젝트 문의|제휴·파트너십|채용|언론·미디어|기타)$/i;

const pick = (f: Record<string, string>, names: string[]): string => {
  for (const n of names) {
    const v = f[n];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
};

/** HTML 양식 입력값(name → 값)을 공개 문의 접수 형식으로 */
export function htmlFormToInquiry(fields: Record<string, string>): InquiryInput {
  const f: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) if (typeof v === 'string') f[k.toLowerCase()] = v;
  const type = pick(f, ['type', 'category', 'inquirytype', '문의유형', '문의 유형']);
  const known = CATEGORY_LABELS.find(([re]) => re.test(type));
  const category: InquiryCategory = known ? known[1] : type ? 'PROJECT' : 'GENERAL';
  let message = pick(f, ['message', 'content', 'body', 'msg', '문의내용', '내용']);
  // 분류에 딱 맞지 않는 유형(예: 서비스 도입)은 내용 앞에 남겨 둔다
  if (type && !CANONICAL.test(type)) {
    message = `[${type.slice(0, 40)}] ${message}`;
  }
  const consent = pick(f, ['agree', 'privacy', 'privacyconsent', 'consent', 'privacy_consent']);
  const phone = pick(f, ['phone', 'tel', 'mobile', '연락처']);
  const company = pick(f, ['company', 'organization', 'org', '회사']);
  const website = pick(f, ['website', 'url']);
  return {
    name: pick(f, ['name', 'fullname', '이름']).slice(0, 100),
    email: pick(f, ['email', 'mail', '이메일']).slice(0, 254),
    ...(phone ? { phone } : {}),
    ...(company ? { company: company.slice(0, 200) } : {}),
    category,
    message: message.slice(0, 5000),
    privacyConsent: !!consent && !/^(false|0|off|no)$/i.test(consent),
    ...(website ? { website } : {}),
  };
}

type FormInfo = { token: string; consentVersion: string };

async function fetchFormInfo(): Promise<FormInfo | null> {
  try {
    const res = await fetch('/api/v1/public/inquiries/form', { credentials: 'same-origin', cache: 'no-store' });
    return res.ok ? ((await res.json()) as FormInfo) : null;
  } catch {
    return null;
  }
}

/** 양식 토큰을 미리 받아 두고(작성 시간 검사), 제출 시 공개 문의 API 로 접수 */
export function createInquirySender() {
  let info: Promise<FormInfo | null> | null = null;
  let busy = false;
  const load = () => { info = fetchFormInfo(); };
  return {
    prepare() { if (!info) load(); },
    async send(fields: Record<string, string>): Promise<{ ok: boolean; message: string }> {
      if (busy) return { ok: false, message: '접수 중입니다. 잠시만 기다려 주세요.' };
      busy = true;
      try {
        const input = htmlFormToInquiry(fields);
        const form = (await (info ?? (load(), info))) ?? (await (load(), info));
        if (!form) return { ok: false, message: '문의 양식을 불러오지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.' };
        const res = await fetch('/api/v1/public/inquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ ...input, formToken: form.token, consentVersion: form.consentVersion }),
        });
        if (res.ok) {
          load(); // 다음 문의용 새 토큰
          return { ok: true, message: '문의가 접수되었습니다. 남겨 주신 연락처로 답변드리겠습니다.' };
        }
        if (res.status === 400) load();
        if (res.status === 429) return { ok: false, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' };
        const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
        const msg = Array.isArray(body?.message) ? body.message.join('\n') : body?.message;
        return { ok: false, message: res.status === 400 && msg ? msg : '문의 접수에 실패했습니다. 잠시 후 다시 시도해 주세요.' };
      } catch {
        return { ok: false, message: '네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' };
      } finally {
        busy = false;
      }
    },
  };
}

/**
 * 프레임에 붙이는 양식 연결 스크립트.
 * - submit 을 가로채 입력값을 부모에게 보낸다 (브라우저 기본 검사(required 등)는 그대로 동작)
 * - 결과가 오면 양식에 'oogam:form-result' 이벤트를 보내고, HTML 이 직접 처리하지 않으면 기본 안내를 띄운다
 * - 성공하면 양식을 비운다 (숨은 값(선택한 문의 유형 등)은 화면 표시와 맞도록 유지)
 */
export const FORM_BRIDGE = `<script>(function(){var seq=0,pending={};function note(f,msg,ok){var old=f.querySelector('[data-oogam-note]');if(old)old.remove();var n=document.createElement('div');n.setAttribute('role','status');n.setAttribute('data-oogam-note','1');n.textContent=msg;n.style.cssText='display:block;width:fit-content;max-width:100%;box-sizing:border-box;margin:16px 0 0;padding:14px 22px;border-radius:14px;font:600 14px/1.5 system-ui,sans-serif;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.18);background:'+(ok?'#141414':'#c62828');var bs=f.querySelectorAll('button[type=submit],input[type=submit],button:not([type])');var a=bs.length?bs[bs.length-1]:null;if(a&&a.parentNode)a.parentNode.insertBefore(n,a.nextSibling);else f.appendChild(n);try{n.scrollIntoView({block:'nearest',behavior:'smooth'})}catch(x){}setTimeout(function(){n.remove()},8000)}document.addEventListener('submit',function(e){var f=e.target;if(!f||f.tagName!=='FORM')return;e.preventDefault();if(f.getAttribute('data-oogam-sending'))return;var fields={};var fd=new FormData(f);fd.forEach(function(v,k){if(typeof v==='string'&&!(k in fields))fields[k]=v});var id=++seq;pending[id]=f;f.setAttribute('data-oogam-sending','1');var bs=f.querySelectorAll('button[type=submit],input[type=submit],button:not([type])');bs.forEach(function(b){b.setAttribute('data-oogam-was',b.disabled?'1':'0');b.disabled=true});parent.postMessage({type:'${FRAME_FORM}',id:id,fields:fields},'*')},true);addEventListener('message',function(e){if(e.source!==parent||!e.data||e.data.type!=='${FRAME_FORM_RESULT}')return;var f=pending[e.data.id];if(!f)return;delete pending[e.data.id];f.removeAttribute('data-oogam-sending');var ok=!!e.data.ok;if(ok){var hid=[].slice.call(f.querySelectorAll('input[type=hidden]')).map(function(x){return[x,x.value]});f.reset();hid.forEach(function(p){p[0].value=p[1]})}f.querySelectorAll('[data-oogam-was]').forEach(function(b){b.disabled=b.getAttribute('data-oogam-was')==='1';b.removeAttribute('data-oogam-was')});f.querySelectorAll('input,textarea,select').forEach(function(x){x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}))});var ev=new CustomEvent('oogam:form-result',{bubbles:true,cancelable:true,detail:{ok:ok,message:String(e.data.message||'')}});if(f.dispatchEvent(ev))note(f,String(e.data.message||(ok?'접수되었습니다.':'전송에 실패했습니다.')),ok)})})();</script>`;
