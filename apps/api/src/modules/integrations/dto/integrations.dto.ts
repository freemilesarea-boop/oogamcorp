import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUrl, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { ReportSeverity, ReportStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** 'warning' 처럼 소문자로 보내도 받는다 */
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** 빈 문자열은 값이 없는 것으로 본다 */
const emptyToUndef = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value);

export const SEVERITIES = Object.values(ReportSeverity);

// ───────────── 외부 → 오감 리포트 수신 ─────────────

export class InboundReportDto {
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(60, { message: '출처는 60자 이하여야 합니다.' }) source?: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(60, { message: '종류는 60자 이하여야 합니다.' }) kind?: string;
  @IsOptional() @Transform(upper) @IsEnum(ReportSeverity, { message: 'severity 는 info, success, warning, error 중 하나여야 합니다.' }) severity?: ReportSeverity;
  @Transform(trim) @IsString() @MinLength(1, { message: '제목(title)을 입력하세요.' }) @MaxLength(200, { message: '제목은 200자 이하여야 합니다.' }) title: string;
  @IsOptional() @IsString() @MaxLength(20_000, { message: '본문은 20,000자 이하여야 합니다.' }) body?: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(2000)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: true }, { message: '링크는 https 주소여야 합니다.' })
  link?: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(200, { message: 'dedupeKey 는 200자 이하여야 합니다.' }) dedupeKey?: string;
  @IsOptional() @IsISO8601({ strict: true }, { message: 'occurredAt 은 ISO 8601 날짜·시간이어야 합니다.' }) occurredAt?: string;
  @IsOptional() @IsBoolean() notify?: boolean;
}

// ───────────── 받은 리포트 조회 ─────────────

export const REPORT_STATUSES = Object.values(ReportStatus);
/** 'new,acknowledged' 또는 ?status=NEW&status=RESOLVED 모두 받는다 */
const statusList = ({ value }: { value: unknown }) => {
  const arr = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : value;
  return Array.isArray(arr) ? arr.map((v) => String(v).trim().toUpperCase()).filter(Boolean) : arr;
};
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class ReportQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() @MaxLength(60) source?: string;
  @IsOptional() @Transform(upper) @IsIn(SEVERITIES) severity?: ReportSeverity;
  /** 처리 상태 (여러 개 가능) */
  @IsOptional() @Transform(statusList) @IsArray() @IsIn(REPORT_STATUSES, { each: true }) status?: ReportStatus[];
  /** true: 열린 것만 (신규·확인함·처리 중) */
  @IsOptional() @Transform(bool) @IsBoolean() open?: boolean;
  /** me | unassigned | 사용자 id */
  @IsOptional() @IsString() @Matches(/^(me|unassigned|[0-9a-fA-F-]{36})$/, { message: '담당자 필터는 me, unassigned 또는 사용자 id 여야 합니다.' }) assignee?: string;
  @IsOptional() @IsString() @MaxLength(60) kind?: string;
  /** 묶어 보기의 묶음 key */
  @IsOptional() @IsString() @MaxLength(2000) group?: string;
}

export class ReportGroupsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number;
  @IsOptional() @Transform(bool) @IsBoolean() open?: boolean;
  @IsOptional() @IsString() @MaxLength(60) source?: string;
}

export class ReportStatsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
  @IsOptional() @IsString() @MaxLength(60) source?: string;
}

export class UpdateReportDto {
  @IsOptional() @Transform(upper) @IsEnum(ReportStatus, { message: '상태 값이 올바르지 않습니다.' }) status?: ReportStatus;
  /** null 이면 담당자 해제 */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID('all', { message: '담당자 id 가 올바르지 않습니다.' }) assigneeId?: string | null;
}

export class BulkUpdateReportsDto extends UpdateReportDto {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200, { message: '한 번에 200건까지 처리할 수 있습니다.' }) @IsUUID('all', { each: true }) ids?: string[];
  /** ids 대신 묶음 key — 그 묶음의 열린 리포트 전체에 적용 */
  @IsOptional() @IsString() @MaxLength(2000) groupKey?: string;
}

export class CreateReportNoteDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '메모 내용을 입력하세요.' }) @MaxLength(5000, { message: '메모는 5,000자 이하여야 합니다.' }) body: string;
}

export class CreateTaskFromReportDto {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(300, { message: '업무 제목은 300자 이하여야 합니다.' }) title?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) assigneeIds?: string[];
  @IsOptional() @Transform(emptyToUndef) @IsDateString() dueDate?: string;
}

// ───────────── 연동 토큰 ─────────────

export class CreateTokenDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '토큰 이름을 입력하세요.' }) @MaxLength(100) name: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(60, { message: '기본 출처는 60자 이하여야 합니다.' }) defaultSource?: string;
}
