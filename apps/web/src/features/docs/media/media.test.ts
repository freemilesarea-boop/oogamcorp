import { describe, expect, it } from 'vitest';
import { buildCsp, storageOrigin } from '@/middleware';
import { fileCategory, fileIdFromUrl, fileUrl, formatBytes, guessMime, isAllowedFile, mediaKind } from './file-types';
import { crc32, uniqueNames, zipParts } from './zip';

const ID = '0b6a1e2c-3d4f-4a5b-8c7d-9e0f1a2b3c4d';

describe('file type helpers', () => {
  it('guessMime prefers a browser type that matches the extension, otherwise the extension', () => {
    expect(guessMime('clip.mov', 'video/quicktime')).toBe('video/quicktime');
    expect(guessMime('voice.m4a', 'audio/x-m4a')).toBe('audio/x-m4a');
    expect(guessMime('정산.csv', 'application/vnd.ms-excel')).toBe('text/csv'); // 윈도우 csv
    expect(guessMime('보고서.hwp', '')).toBe('application/x-hwp');
    expect(guessMime('IMG_0001.JPG', 'image/jpeg')).toBe('image/jpeg');
    expect(guessMime('photo.png', 'image/jpeg')).toBe('image/png'); // 확장자 우선 → 서버가 내용으로 최종 확인
    expect(guessMime('setup.exe', 'application/x-msdownload')).toBe('');
    expect(guessMime('logo.svg', 'image/svg+xml')).toBe('');
    expect(guessMime('noext', 'video/mp4')).toBe('');
    expect(isAllowedFile('a.webm', 'video/webm')).toBe(true);
    expect(isAllowedFile('a.html', 'text/html')).toBe(false);
  });

  it('mediaKind picks the editor block', () => {
    expect(mediaKind('image/png')).toBe('image');
    expect(mediaKind('image/svg+xml')).toBe('file');
    expect(mediaKind('video/mp4')).toBe('video');
    expect(mediaKind('audio/mpeg')).toBe('audio');
    expect(mediaKind('application/pdf')).toBe('pdf');
    expect(mediaKind('application/zip')).toBe('file');
    expect(mediaKind(null)).toBe('file');
  });

  it('fileCategory matches the library filters', () => {
    expect(fileCategory('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('document');
    expect(fileCategory('application/x-hwp')).toBe('document');
    expect(fileCategory('application/x-zip-compressed')).toBe('archive');
    expect(fileCategory('audio/flac')).toBe('audio');
  });

  it('builds and parses file URLs safely', () => {
    expect(fileUrl(ID)).toBe(`/api/v1/files/${ID}/download`);
    expect(fileUrl(ID, 'attachment')).toBe(`/api/v1/files/${ID}/download?disposition=attachment`);
    expect(fileUrl('javascript:alert(1)')).toBe('');
    expect(fileIdFromUrl(`/api/v1/files/${ID}/download`)).toBe(ID);
    expect(fileIdFromUrl('https://evil.example/api/v1/files/x/download')).toBeNull();
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(500 * 1024 * 1024)).toBe('500.0 MB');
  });
});

describe('zip writer', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes a valid STORE zip with UTF-8 names', () => {
    const data = new TextEncoder().encode('hello');
    const parts = zipParts([{ name: '회의록.txt', data, date: new Date(2026, 11, 14, 10, 30, 0) }]);
    const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) {
      buf.set(p, o);
      o += p.length;
    }
    const dv = new DataView(buf.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(dv.getUint32(14, true)).toBe(crc32(data));
    const nameLen = dv.getUint16(26, true);
    expect(new TextDecoder().decode(buf.subarray(30, 30 + nameLen))).toBe('회의록.txt');
    expect(new TextDecoder().decode(buf.subarray(30 + nameLen, 30 + nameLen + 5))).toBe('hello');
    // 끝 레코드: 항목 1개, 중앙 디렉터리 오프셋
    const end = buf.length - 22;
    expect(dv.getUint32(end, true)).toBe(0x06054b50);
    expect(dv.getUint16(end + 10, true)).toBe(1);
    expect(dv.getUint32(end + 16, true)).toBe(30 + nameLen + 5);
    expect(dv.getUint32(30 + nameLen + 5, true)).toBe(0x02014b50);
  });

  it('dedupes file names', () => {
    expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'b/c.png'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf', 'b_c.png']);
  });
});

describe('CSP for storage uploads/downloads', () => {
  it('adds the https storage origin to connect/media/frame-src only', () => {
    const csp = buildCsp('n', { dev: false, storageUrl: 'https://vhxhjgartetiizfzhqxu.supabase.co', realtimeUrl: 'https://vhxhjgartetiizfzhqxu.supabase.co' });
    expect(csp).toContain("connect-src 'self' wss://vhxhjgartetiizfzhqxu.supabase.co https://vhxhjgartetiizfzhqxu.supabase.co;");
    expect(csp).toContain("media-src 'self' blob: https://vhxhjgartetiizfzhqxu.supabase.co;");
    expect(csp).toContain("frame-src 'self' https://vhxhjgartetiizfzhqxu.supabase.co https://www.youtube-nocookie.com");
    expect(csp).toContain("object-src 'none'");
    expect(buildCsp('n', { dev: false })).toContain("frame-src 'self' https://www.youtube-nocookie.com");
    expect(storageOrigin('http://insecure.example')).toBeNull();
    expect(storageOrigin('https://x.supabase.co/storage/v1')).toBe('https://x.supabase.co');
    expect(storageOrigin('nope')).toBeNull();
  });
});
