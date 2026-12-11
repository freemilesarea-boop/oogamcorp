import { deflateRawSync } from 'node:zlib';
import { contentRisk, detectFileType, zipEntries } from './file-signature';

/** 최소 ZIP 생성기 (로컬 헤더 + 중앙 디렉터리) */
function zip(files: { name: string; data?: string; encrypted?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = deflateRawSync(Buffer.from(f.data ?? 'x'));
    const flags = 0x800 | (f.encrypted ? 1 : 0);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, data]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(flags, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const risk = (buf: Buffer) => contentRisk(buf, detectFileType(buf));
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const u16 = (s: string) => Buffer.from(s, 'utf16le');

describe('contentRisk', () => {
  const docx = (extra: string[] = []) => zip([{ name: '[Content_Types].xml' }, { name: 'word/document.xml' }, ...extra.map((name) => ({ name }))]);

  it('reads zip entry names', () => {
    expect(zipEntries(zip([{ name: 'a.txt' }, { name: '폴더/b.pdf' }])).map((e) => e.name)).toEqual(['a.txt', '폴더/b.pdf']);
  });

  it('allows clean documents and archives', () => {
    expect(risk(docx())).toBeNull();
    expect(risk(zip([{ name: 'report.pdf' }, { name: 'img/photo.jpg' }, { name: 'notes.txt' }]))).toBeNull();
    expect(risk(Buffer.concat([OLE, Buffer.alloc(64), u16('WordDocument')]))).toBeNull();
    expect(risk(Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n'))).toBeNull();
  });

  it('blocks macro office documents', () => {
    expect(risk(docx(['word/vbaProject.bin']))).toMatch(/매크로/);
    expect(risk(docx(['word/activeX/activeX1.xml']))).toMatch(/ActiveX/);
    expect(risk(Buffer.concat([OLE, Buffer.alloc(64), u16('WordDocument'), u16('Macros')]))).toMatch(/매크로/);
    expect(risk(Buffer.concat([OLE, Buffer.alloc(64), u16('Workbook'), u16('_VBA_PROJECT_CUR')]))).toMatch(/매크로/);
  });

  it('blocks archives with executables, macro docs, traversal or encryption', () => {
    expect(risk(zip([{ name: 'invoice.pdf.exe' }]))).toMatch(/실행 파일/);
    expect(risk(zip([{ name: 'docs/견적서.xlsm' }]))).toMatch(/실행 파일/);
    expect(risk(zip([{ name: 'a/run.LNK' }]))).toMatch(/실행 파일/);
    expect(risk(zip([{ name: '../../etc/passwd' }]))).toMatch(/경로/);
    expect(risk(zip([{ name: 'secret.pdf', encrypted: true }]))).toMatch(/암호/);
  });

  it('blocks active PDFs, including #-escaped names', () => {
    expect(risk(Buffer.from('%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>'))).toMatch(/자바스크립트/);
    expect(risk(Buffer.from('%PDF-1.4\n<< /S /J#61vaScript >>'))).toMatch(/자바스크립트/);
    expect(risk(Buffer.from('%PDF-1.4\n<< /S /Launch /F (cmd.exe) >>'))).toMatch(/외부 프로그램/);
    expect(risk(Buffer.from('%PDF-1.4\n<< /Names << /EmbeddedFiles 3 0 R >> >>'))).toMatch(/첨부/);
    // /JSON 같은 다른 이름은 걸리지 않는다
    expect(risk(Buffer.from('%PDF-1.4\n<< /JSONData 1 >>'))).toBeNull();
  });
});
