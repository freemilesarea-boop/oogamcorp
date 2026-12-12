import { BadRequestException, Injectable } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { Workbook } from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ASSET_STATUS_LABEL, ymd, toCsv } from './asset-utils';
import { assetInclude, AssetsRepository } from './assets.repository';
import { AssetsService } from './assets.service';
import { ExportQueryDto } from './dto/assets.dto';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAX_IMPORT_ROWS = 2000;

/** CSV 가져오기 머리글 (한국어) → 필드. '*' 는 필수 */
export const IMPORT_COLUMNS = [
  { header: '자산명*', key: 'name' },
  { header: '분류*', key: 'category' },
  { header: '자산번호', key: 'tag' },
  { header: '시리얼번호', key: 'serialNumber' },
  { header: '제조사', key: 'manufacturer' },
  { header: '모델', key: 'model' },
  { header: '상태', key: 'status' },
  { header: '사용자 이메일', key: 'assigneeEmail' },
  { header: '위치', key: 'location' },
  { header: '구입일', key: 'purchaseDate' },
  { header: '구입처', key: 'vendor' },
  { header: '구입가', key: 'purchaseCost' },
  { header: '내용연수(개월)', key: 'usefulLifeMonths' },
  { header: '보증 만료일', key: 'warrantyEndDate' },
  { header: '라이선스 만료일', key: 'licenseExpiryDate' },
  { header: '라이선스 수량', key: 'licenseSeats' },
  { header: '메모', key: 'notes' },
] as const;
type ImportKey = (typeof IMPORT_COLUMNS)[number]['key'];

/** 머리글 별칭 (* 없이, 공백 무시) */
const HEADER_ALIASES: Record<string, ImportKey> = Object.fromEntries([
  ...IMPORT_COLUMNS.map((c) => [c.header.replace(/[*\s]/g, ''), c.key]),
  ['이름', 'name'], ['품명', 'name'], ['분류코드', 'category'], ['자산태그', 'tag'], ['시리얼', 'serialNumber'], ['S/N', 'serialNumber'],
  ['사용자', 'assigneeEmail'], ['이메일', 'assigneeEmail'], ['구입금액', 'purchaseCost'], ['내용연수', 'usefulLifeMonths'], ['비고', 'notes'],
]) as Record<string, ImportKey>;

const STATUS_FROM_LABEL: Record<string, 'IN_STOCK' | 'IN_REPAIR' | 'ASSIGNED'> = {
  '': 'IN_STOCK', 재고: 'IN_STOCK', IN_STOCK: 'IN_STOCK', '수리 중': 'IN_REPAIR', 수리중: 'IN_REPAIR', IN_REPAIR: 'IN_REPAIR', '지급 중': 'ASSIGNED', 지급중: 'ASSIGNED', ASSIGNED: 'ASSIGNED',
};

export interface ImportRow {
  line: number;
  values: Partial<Record<ImportKey, string>>;
  errors: string[];
  /** 검증을 통과한 값 (커밋에 사용) */
  parsed?: {
    name: string; categoryId: string; categoryName: string; tag: string | null; serialNumber: string | null; manufacturer: string | null; model: string | null;
    status: 'IN_STOCK' | 'IN_REPAIR' | 'ASSIGNED'; assigneeId: string | null; location: string | null; purchaseDate: Date | null; vendor: string | null;
    purchaseCost: string | null; usefulLifeMonths: number | null; warrantyEndDate: Date | null; licenseExpiryDate: Date | null; licenseSeats: number | null; notes: string | null;
  };
}

const MAX_LEN: Partial<Record<ImportKey, number>> = { name: 200, serialNumber: 100, manufacturer: 100, model: 100, location: 200, vendor: 100, notes: 5000 };

/** 'YYYY-MM-DD' 또는 'YYYY.MM.DD'·'YYYY/MM/DD' → Date (없는 날짜는 null) */
function looseDate(s: string): Date | null {
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || ymd(d) !== iso ? null : d;
}

/** 자산 가져오기(CSV 미리보기·검증·일괄 등록)와 내보내기(CSV·XLSX) */
@Injectable()
export class AssetIoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: AssetsRepository,
    private readonly assets: AssetsService,
    private readonly audit: AuditService,
  ) {}

  template(): string {
    return toCsv(IMPORT_COLUMNS.map((c) => c.header), [
      ['맥북 프로 14', 'NB', '', 'C02XK0ABCD', 'Apple', 'MacBook Pro 14 M3', '재고', '', '본사 3층', '2026-03-02', '애플 공식몰', '2890000', '48', '2027-03-01', '', '', ''],
    ]);
  }

  /** CSV → 행별 검증. 머리글은 한국어 (필수: 자산명·분류) */
  async validate(auth: AuthContext, csv: string): Promise<{ rows: ImportRow[]; headerErrors: string[] }> {
    let records: string[][];
    try {
      records = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true, trim: true }) as string[][];
    } catch (e) {
      throw new BadRequestException(`CSV 를 읽을 수 없습니다: ${(e as Error).message}`);
    }
    if (records.length < 2) throw new BadRequestException('머리글과 1행 이상의 데이터가 필요합니다.');
    if (records.length - 1 > MAX_IMPORT_ROWS) throw new BadRequestException(`한 번에 ${MAX_IMPORT_ROWS.toLocaleString('ko-KR')}행까지 가져올 수 있습니다.`);
    const header = records[0].map((h) => HEADER_ALIASES[h.replace(/[*\s]/g, '')] ?? null);
    const headerErrors: string[] = [];
    if (!header.includes('name')) headerErrors.push('"자산명" 열이 없습니다.');
    if (!header.includes('category')) headerErrors.push('"분류" 열이 없습니다.');
    const unknown = records[0].filter((_, i) => !header[i] && records[0][i]);
    if (unknown.length) headerErrors.push(`알 수 없는 열은 무시합니다: ${unknown.join(', ')}`);
    const fatal = headerErrors.filter((e) => !e.startsWith('알 수 없는'));
    if (fatal.length) return { rows: [], headerErrors };

    const canCost = auth.permissions.has('assets.cost');
    const [categories, existingTags] = await Promise.all([
      this.prisma.assetCategory.findMany({ where: { organizationId: auth.organizationId }, select: { id: true, name: true, code: true, isSoftware: true } }),
      this.prisma.asset.findMany({ where: { organizationId: auth.organizationId }, select: { tag: true } }),
    ]);
    const catBy = new Map<string, (typeof categories)[number]>();
    for (const c of categories) { catBy.set(c.name.toLowerCase(), c); catBy.set(c.code.toLowerCase(), c); }
    const tags = new Set(existingTags.map((t) => t.tag));

    const rawRows = records.slice(1).map((r, i) => {
      const values: Partial<Record<ImportKey, string>> = {};
      header.forEach((k, idx) => { if (k && r[idx] !== undefined && r[idx] !== '') values[k] = r[idx]; });
      return { line: i + 2, values };
    });
    const emails = [...new Set(rawRows.map((r) => r.values.assigneeEmail?.toLowerCase()).filter(Boolean))] as string[];
    const members = emails.length
      ? await this.prisma.membership.findMany({
          where: { organizationId: auth.organizationId, employmentStatus: { not: 'RESIGNED' }, user: { email: { in: emails, mode: 'insensitive' }, status: 'ACTIVE', deletedAt: null } },
          select: { userId: true, user: { select: { email: true } } },
        })
      : [];
    const memberBy = new Map(members.map((m) => [m.user.email.toLowerCase(), m.userId]));

    const seenTags = new Set<string>();
    const rows: ImportRow[] = rawRows.map(({ line, values }) => {
      const errors: string[] = [];
      const v = (k: ImportKey) => values[k]?.trim() || null;
      for (const [k, max] of Object.entries(MAX_LEN) as [ImportKey, number][]) if ((values[k]?.length ?? 0) > max) errors.push(`${k === 'name' ? '자산명' : k}은(는) ${max}자 이하여야 합니다.`);
      const name = v('name');
      if (!name) errors.push('자산명이 비어 있습니다.');
      const cat = v('category') ? catBy.get(v('category')!.toLowerCase()) : undefined;
      if (!v('category')) errors.push('분류가 비어 있습니다.');
      else if (!cat) errors.push(`분류를 찾을 수 없습니다: ${v('category')} (분류 이름 또는 접두어)`);
      const tag = v('tag');
      if (tag) {
        if (!/^[A-Za-z0-9-]{2,40}$/.test(tag)) errors.push('자산번호는 영문·숫자·하이픈 2~40자여야 합니다.');
        else if (tags.has(tag)) errors.push(`이미 사용 중인 자산번호입니다: ${tag}`);
        else if (seenTags.has(tag)) errors.push(`파일 안에서 자산번호가 중복됩니다: ${tag}`);
        seenTags.add(tag);
      }
      const statusLabel = v('status') ?? '';
      let status = STATUS_FROM_LABEL[statusLabel];
      if (!status) errors.push(`상태는 재고·수리 중·지급 중 중 하나여야 합니다: ${statusLabel}`);
      const email = v('assigneeEmail');
      let assigneeId: string | null = null;
      if (email) {
        assigneeId = memberBy.get(email.toLowerCase()) ?? null;
        if (!assigneeId) errors.push(`재직 중인 직원을 찾을 수 없습니다: ${email}`);
        if (status === 'IN_REPAIR') errors.push('수리 중 자산에는 사용자를 지정할 수 없습니다.');
        status = 'ASSIGNED';
      } else if (status === 'ASSIGNED') errors.push('지급 중 자산은 사용자 이메일이 필요합니다.');
      const date = (k: ImportKey, label: string) => {
        const s = v(k);
        if (!s) return null;
        const d = looseDate(s);
        if (!d) errors.push(`${label}이(가) 올바른 날짜(YYYY-MM-DD)가 아닙니다: ${s}`);
        return d;
      };
      const purchaseDate = date('purchaseDate', '구입일');
      const warrantyEndDate = date('warrantyEndDate', '보증 만료일');
      const licenseExpiryDate = date('licenseExpiryDate', '라이선스 만료일');
      let purchaseCost: string | null = null;
      const costRaw = v('purchaseCost');
      if (costRaw) {
        const c = costRaw.replace(/[,\s원₩]/g, '');
        if (!canCost) errors.push('구입가를 입력할 권한이 없습니다. 구입가 열을 비우세요.');
        else if (!/^\d{1,16}(\.\d{1,2})?$/.test(c)) errors.push(`구입가가 올바른 금액이 아닙니다: ${costRaw}`);
        else purchaseCost = c;
      }
      const int = (k: ImportKey, label: string, min: number, max: number) => {
        const s = v(k);
        if (!s) return null;
        const n = Number(s.replace(/,/g, ''));
        if (!Number.isInteger(n) || n < min || n > max) { errors.push(`${label}은(는) ${min}~${max} 사이 정수여야 합니다: ${s}`); return null; }
        return n;
      };
      const usefulLifeMonths = int('usefulLifeMonths', '내용연수(개월)', 1, 600);
      const licenseSeats = int('licenseSeats', '라이선스 수량', 0, 1_000_000);
      if (cat && !cat.isSoftware && (licenseExpiryDate || licenseSeats != null)) errors.push('라이선스 만료일·수량은 소프트웨어 분류에서만 입력할 수 있습니다.');
      const row: ImportRow = { line, values, errors };
      if (!errors.length) {
        row.parsed = {
          name: name!, categoryId: cat!.id, categoryName: cat!.name, tag, serialNumber: v('serialNumber'), manufacturer: v('manufacturer'), model: v('model'),
          status: status!, assigneeId, location: v('location'), purchaseDate, vendor: v('vendor'), purchaseCost, usefulLifeMonths,
          warrantyEndDate, licenseExpiryDate, licenseSeats, notes: v('notes'),
        };
      }
      return row;
    });
    return { rows, headerErrors };
  }

  async preview(auth: AuthContext, csv: string) {
    const { rows, headerErrors } = await this.validate(auth, csv);
    return {
      headerErrors,
      total: rows.length,
      valid: rows.filter((r) => !r.errors.length).length,
      invalid: rows.filter((r) => r.errors.length).length,
      rows: rows.map((r) => ({ line: r.line, values: r.values, errors: r.errors, category: r.parsed?.categoryName ?? null, status: r.parsed?.status ?? null })),
    };
  }

  /** 전부 유효할 때만 한 트랜잭션으로 등록 (하나라도 오류면 아무것도 등록하지 않는다) */
  async commit(auth: AuthContext, csv: string) {
    const { rows, headerErrors } = await this.validate(auth, csv);
    const bad = rows.filter((r) => r.errors.length);
    if (!rows.length || bad.length) {
      throw new BadRequestException({
        message: rows.length ? `오류가 있는 행이 ${bad.length}개 있습니다. 미리보기에서 고친 뒤 다시 올리세요.` : headerErrors.join(' '),
        errors: bad.slice(0, 50).map((r) => ({ line: r.line, errors: r.errors })),
      });
    }
    const created = await this.prisma.$transaction(
      async (tx) => {
        const ids: string[] = [];
        for (const r of rows) {
          const p = r.parsed!;
          const tag = p.tag || (await this.repo.nextTag(tx, auth.organizationId, p.categoryId));
          const a = await tx.asset.create({
            data: {
              organizationId: auth.organizationId, categoryId: p.categoryId, tag, name: p.name, serialNumber: p.serialNumber, manufacturer: p.manufacturer, model: p.model,
              status: p.status, assigneeId: p.assigneeId, location: p.location, purchaseDate: p.purchaseDate, vendor: p.vendor, purchaseCost: p.purchaseCost,
              usefulLifeMonths: p.usefulLifeMonths, warrantyEndDate: p.warrantyEndDate, licenseExpiryDate: p.licenseExpiryDate, licenseSeats: p.licenseSeats,
              notes: p.notes, createdById: auth.userId,
            },
          });
          if (p.assigneeId) {
            await tx.assetAssignment.create({ data: { organizationId: auth.organizationId, assetId: a.id, userId: p.assigneeId, note: 'CSV 가져오기', assignedById: auth.userId } });
          }
          ids.push(a.id);
        }
        await this.audit.forUser(auth, 'asset.imported', { entityType: 'asset', metadata: { count: ids.length, assigned: rows.filter((r) => r.parsed!.assigneeId).length } }, tx);
        return ids;
      },
      { timeout: 60_000 },
    );
    return { created: created.length };
  }

  // ───────────── 내보내기 ─────────────

  private async exportRows(auth: AuthContext, q: ExportQueryDto) {
    const rows = await this.prisma.asset.findMany({ where: this.assets.where(auth, q), orderBy: this.assets.orderBy(q), include: assetInclude, take: 20_000 });
    return this.assets.present(auth, rows);
  }

  private columns(canCost: boolean) {
    return [
      { header: '자산번호', key: 'tag', width: 16 },
      { header: '자산명', key: 'name', width: 28 },
      { header: '분류', key: 'category', width: 14 },
      { header: '상태', key: 'status', width: 10 },
      { header: '사용자', key: 'assignee', width: 12 },
      { header: '위치', key: 'location', width: 18 },
      { header: '설치 거래처', key: 'client', width: 18 },
      { header: '시리얼번호', key: 'serialNumber', width: 20 },
      { header: '제조사', key: 'manufacturer', width: 14 },
      { header: '모델', key: 'model', width: 20 },
      { header: '구입일', key: 'purchaseDate', width: 12 },
      { header: '구입처', key: 'vendor', width: 16 },
      ...(canCost ? [{ header: '구입가', key: 'purchaseCost', width: 14, money: true }, { header: '장부가액', key: 'bookValue', width: 14, money: true }] : []),
      { header: '내용연수(개월)', key: 'life', width: 12 },
      { header: '보증 만료일', key: 'warrantyEndDate', width: 12 },
      { header: '라이선스 만료일', key: 'licenseExpiryDate', width: 12 },
      { header: '라이선스 수량', key: 'licenseSeats', width: 10 },
      { header: '다음 점검일', key: 'nextInspectionDate', width: 12 },
      { header: '메모', key: 'notes', width: 30 },
    ];
  }

  async export(auth: AuthContext, q: ExportQueryDto): Promise<{ filename: string; contentType: string; body: string | Buffer }> {
    const items = await this.exportRows(auth, q);
    const canCost = auth.permissions.has('assets.cost');
    const cols = this.columns(canCost);
    const record = (a: (typeof items)[number]): Record<string, string | number | null> => ({
      tag: a.tag, name: a.name, category: a.category.name, status: ASSET_STATUS_LABEL[a.status], assignee: a.assignee?.name ?? null, location: a.location,
      client: a.client?.name ?? null, serialNumber: a.serialNumber, manufacturer: a.manufacturer, model: a.model, purchaseDate: a.purchaseDate, vendor: a.vendor,
      ...(canCost ? { purchaseCost: (a as { purchaseCost?: string | null }).purchaseCost ?? null, bookValue: (a as { bookValue?: string | null }).bookValue ?? null } : {}),
      life: a.effectiveUsefulLifeMonths, warrantyEndDate: a.warrantyEndDate, licenseExpiryDate: a.licenseExpiryDate, licenseSeats: a.licenseSeats,
      nextInspectionDate: a.nextInspectionDate, notes: a.notes,
    });
    await this.audit.forUser(auth, 'asset.exported', { metadata: { count: items.length, format: q.format ?? 'csv', cost: canCost } });
    if (q.format === 'xlsx') {
      const wb = new Workbook();
      wb.creator = 'OOGAM';
      const ws = wb.addWorksheet('자산');
      ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width, style: 'money' in c && c.money ? { numFmt: '#,##0' } : {} }));
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      for (const a of items) {
        const r = record(a);
        if (canCost) {
          r.purchaseCost = r.purchaseCost == null ? null : Number(r.purchaseCost);
          r.bookValue = r.bookValue == null ? null : Number(r.bookValue);
        }
        ws.addRow(r);
      }
      const buffer = Buffer.from(await wb.xlsx.writeBuffer());
      return { filename: '자산.xlsx', contentType: XLSX_MIME, body: buffer };
    }
    return {
      filename: '자산.csv',
      contentType: 'text/csv; charset=utf-8',
      body: toCsv(cols.map((c) => c.header), items.map((a) => { const r = record(a); return cols.map((c) => r[c.key]); })),
    };
  }
}

