import { describe, expect, it } from 'vitest';
import { FORM_BRIDGE, htmlFormToInquiry } from './html-form-bridge';
import { frameCsp, frameShell, FRAME_SANDBOX } from './html-frame';

describe('htmlFormToInquiry', () => {
  it('Contact HTML 양식 입력값을 문의 접수 형식으로 바꾼다', () => {
    expect(htmlFormToInquiry({
      type: '기타', name: ' 홍길동 ', email: 'a@b.co', phone: '010-0000-0000', company: '오감',
      message: '테스트 문의입니다 스무 자 이상 적어 봅니다', agree: 'on',
    })).toEqual({
      name: '홍길동', email: 'a@b.co', phone: '010-0000-0000', company: '오감', category: 'GENERAL',
      message: '테스트 문의입니다 스무 자 이상 적어 봅니다', privacyConsent: true,
    });
  });

  it('분류에 없는 유형은 가까운 분류 + 내용 앞에 유형을 남긴다', () => {
    const r = htmlFormToInquiry({ type: '서비스 도입', name: 'a', email: 'a@b.co', message: '도입 문의 내용입니다', agree: 'on' });
    expect(r.category).toBe('PROJECT');
    expect(r.message).toBe('[서비스 도입] 도입 문의 내용입니다');
    expect(htmlFormToInquiry({ type: '제휴·파트너십', name: 'a', email: 'a@b.co', message: 'x' }).category).toBe('PARTNERSHIP');
    expect(htmlFormToInquiry({ type: '언론·미디어', name: 'a', email: 'a@b.co', message: 'x' }).message).toBe('x');
  });

  it('동의하지 않으면 privacyConsent=false, 빈 값은 보내지 않는다', () => {
    const r = htmlFormToInquiry({ name: 'a', email: 'a@b.co', message: 'x', phone: ' ' });
    expect(r.privacyConsent).toBe(false);
    expect(r).not.toHaveProperty('phone');
    expect(r.category).toBe('GENERAL');
  });
});

describe('frame form wiring', () => {
  it('양식 submit 이벤트는 받되 실제 전송은 CSP 로 막는다', () => {
    expect(FRAME_SANDBOX).toContain('allow-forms');
    expect(FRAME_SANDBOX).not.toContain('allow-same-origin');
    expect(frameCsp()).toContain("form-action 'none'");
    expect(frameShell()).toContain("addEventListener('submit'");
    expect(frameShell().match(/<\/script>/g)).toHaveLength(1);
    expect(FORM_BRIDGE).toContain('e.preventDefault()');
    // 결과 안내는 화면 하단 고정이 아니라 전송 버튼 바로 아래에 (긴 iframe 에서 안 보이던 문제)
    expect(FORM_BRIDGE).toContain('data-oogam-note');
    expect(FORM_BRIDGE).not.toContain('position:fixed');
  });
});
