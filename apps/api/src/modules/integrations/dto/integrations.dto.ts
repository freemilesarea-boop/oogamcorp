import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsISO8601, IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';
import { ReportSeverity } from '@prisma/client';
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

export class ReportQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() @MaxLength(60) source?: string;
  @IsOptional() @Transform(upper) @IsIn(SEVERITIES) severity?: ReportSeverity;
}

// ───────────── 연동 토큰 ─────────────

export class CreateTokenDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '토큰 이름을 입력하세요.' }) @MaxLength(100) name: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(60, { message: '기본 출처는 60자 이하여야 합니다.' }) defaultSource?: string;
}
