import { describe, expect, it } from 'vitest';
import { checkHtmlFile, htmlTitle } from '@/features/cms/html-field';
import { FRAME_SANDBOX, frameCsp, frameHeight, frameShell, HEIGHT_REPORTER } from './html-frame';

describe('직접 만든 화면(HTML) 격리 프레임', () => {
  it('never grants same-origin access — in the iframe attribute or the frame document itself', () => {
    expect(FRAME_SANDBOX).toContain('allow-scripts');
    expect(FRAME_SANDBOX).not.toContain('allow-same-origin');
    const csp = frameCsp();
    expect(csp.startsWith(`sandbox ${FRAME_SANDBOX};`)).toBe(true);
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("form-action 'none'");
  });

  it('keeps the shell script intact (the embedded reporter cannot close it early)', () => {
    const shell = frameShell();
    expect(shell.match(/<\/script>/g)).toHaveLength(1);
    expect(shell).toContain('e.source!==parent');
    expect(HEIGHT_REPORTER).toContain('</script>');
    expect(shell).toContain("closest('a[href]')");
    // mailto·tel 은 프레임 안이 아니라 _top 으로 (프레임 안에서 열면 브라우저가 차단)
    expect(shell).toContain("(web&&(pv||u.host!==location.host))?'_blank':'_top'");
  });

  it('works out the frame height for each mode', () => {
    expect(frameHeight('screen', { mobile: false })).toBe('100svh');
    expect(frameHeight('fixed', { mobile: false, height: 640, mobileHeight: 420 })).toBe('640px');
    expect(frameHeight('fixed', { mobile: true, height: 640, mobileHeight: 420 })).toBe('420px');
    expect(frameHeight('fixed', { mobile: true, height: 640 })).toBe('640px');
    expect(frameHeight('fixed', { mobile: false, height: 5 })).toBe('80px');
    expect(frameHeight('auto', { mobile: false, reported: 512 })).toBe('512px');
    expect(frameHeight(undefined, { mobile: false })).toBe('300px');
    expect(frameHeight('auto', { mobile: false, reported: 7474 })).toBe('7474px');
    expect(frameHeight('auto', { mobile: false, reported: 99_999 })).toBe('40000px');
  });

  it('checks attached files and reads the page title', () => {
    expect(checkHtmlFile('banner.html', 9)).toBeNull();
    expect(checkHtmlFile('banner.HTM', 9)).toBeNull();
    expect(checkHtmlFile('banner.svg', 6)).toMatch(/HTML 파일/);
    expect(checkHtmlFile('big.html', 5_947_005)).toBeNull();
    expect(checkHtmlFile('big.html', 10_000_000)).toBeNull();
    expect(checkHtmlFile('huge.html', 10_000_001)).toMatch(/너무 큽니다/);
    expect(checkHtmlFile('empty.html', 0)).toMatch(/빈 파일/);
    expect(htmlTitle('<html><head><title> 움직이는 배너 </title></head></html>')).toBe('움직이는 배너');
    expect(htmlTitle('<p>no title</p>')).toBe('');
  });
});
