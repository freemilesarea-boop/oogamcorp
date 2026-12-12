import { Prisma } from '@prisma/client';
import { cleanPath, describeError, fingerprint, hourBucket, normalizeMessage, scrub, stackFrames, topFrame } from './monitoring.util';

describe('monitoring util', () => {
  it('scrubs emails, tokens, passwords and connection strings', () => {
    const s = scrub(
      'user kim@oogam.co.kr failed; Authorization: Bearer abc.def-123; password=hunter2 token: "tok_123"; ' +
        'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig; postgresql://app:pw@db.host/x; key sb_secret_abcdefghijk; ' +
        'raw 9f8e7d6c5b4a39281706f5e4d3c2b1a0aa11bb22',
    );
    expect(s).not.toMatch(/kim@oogam/);
    expect(s).not.toMatch(/hunter2/);
    expect(s).not.toMatch(/tok_123/);
    expect(s).not.toMatch(/abc\.def-123/);
    expect(s).not.toMatch(/eyJhbGci/);
    expect(s).not.toMatch(/app:pw/);
    expect(s).not.toMatch(/sb_secret_abc/);
    expect(s).not.toMatch(/9f8e7d6c5b4a/);
    expect(s).toContain('[email]');
    expect(s).toContain('postgresql://***@db.host/x');
  });

  it('keeps file paths in stack frames readable', () => {
    const line = 'at ClientsService.find (/home/user/oogamcorp/apps/api/src/modules/crm/clients.service.ts:12:5)';
    expect(scrub(line)).toBe(line);
  });

  it('normalizes ids and numbers so variants group together', () => {
    const a = normalizeMessage('Row 123 not found for 2f1c9a8e-1111-4222-8333-444455556666');
    const b = normalizeMessage('Row 98 not found for 7a1c9a8e-1111-4222-8333-444455556666');
    expect(a).toBe(b);
  });

  it('fingerprint ignores line numbers, paths and bundle hashes', () => {
    const f1 = stackFrames('Error: x\n    at foo (/app/dist/a.js:10:5)\n    at bar (/app/node_modules/x/y.js:1:1)');
    const f2 = stackFrames('Error: x\n    at foo (/srv/build/a.js:99:1)');
    expect(topFrame(f1)).toBe(topFrame(f2));
    expect(fingerprint('API', 'boom 1', f1)).toBe(fingerprint('API', 'boom 2', f2));
    const w1 = stackFrames('render@https://site/_next/static/chunks/page-3f2a9c1b8d.js?v=1:1:200');
    const w2 = stackFrames('render@https://site/_next/static/chunks/page-77aa00bb11.js:1:900');
    expect(fingerprint('WEB', 'x', w1)).toBe(fingerprint('WEB', 'x', w2));
    expect(fingerprint('WEB', 'x', [], '/a')).not.toBe(fingerprint('WEB', 'x', [], '/b'));
    expect(fingerprint('API', 'x', f1)).not.toBe(fingerprint('WEB', 'x', f1));
  });

  it('describeError drops Prisma query arguments and keeps only frames in stack', () => {
    const err = new Prisma.PrismaClientKnownRequestError(
      'Invalid `prisma.user.create()` invocation:\n\n{ data: { email: "a@b.co", passwordHash: "secret" } }\n\nUnique constraint failed on the fields: (`email`)',
      { code: 'P2002', clientVersion: '6' },
    );
    const d = describeError(err);
    expect(d.message).toBe('P2002 Unique constraint failed on the fields: (`email`)');
    expect(d.stack ?? '').not.toMatch(/passwordHash|a@b\.co/);
  });

  it('cleanPath strips query strings and hashes', () => {
    expect(cleanPath('/admin/docs/1?token=abc#x')).toBe('/admin/docs/1');
    expect(cleanPath('')).toBeNull();
  });

  it('hourBucket truncates to the UTC hour', () => {
    expect(hourBucket(new Date('2026-12-12T05:42:13.123Z')).toISOString()).toBe('2026-12-12T05:00:00.000Z');
  });
});
