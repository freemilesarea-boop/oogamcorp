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
  });

  it('works out the frame height for each mode', () => {
    expect(frameHeight('screen', { mobile: false })).toBe('100svh');
    expect(frameHeight('fixed', { mobile: false, height: 640, mobileHeight: 420 })).toBe('640px');
    expect(frameHeight('fixed', { mobile: true, height: 640, mobileHeight: 420 })).toBe('420px');
    expect(frameHeight('fixed', { mobile: true, height: 640 })).toBe('640px');
    expect(frameHeight('fixed', { mobile: false, height: 5 })).toBe('80px');
    expect(frameHeight('auto', { mobile: false, reported: 512 })).toBe('512px');
    expect(frameHeight(undefined, { mobile: false })).toBe('300px');
    expect(frameHeight('auto', { mobile: false, reported: 99_999 })).toBe('6000px');
  });

  it('checks attached files and reads the page title', () => {
    expect(checkHtmlFile('banner.html', '<p>hi</p>')).toBeNull();
    expect(checkHtmlFile('banner.HTM', '<p>hi</p>')).toBeNull();
    expect(checkHtmlFile('banner.svg', '<svg/>')).toMatch(/HTML 파일/);
    expect(checkHtmlFile('big.html', 'x'.repeat(200_001))).toMatch(/너무 큽니다/);
    expect(checkHtmlFile('empty.html', '  ')).toMatch(/빈 파일/);
    expect(htmlTitle('<html><head><title> 움직이는 배너 </title></head></html>')).toBe('움직이는 배너');
    expect(htmlTitle('<p>no title</p>')).toBe('');
  });
});
