import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YMD_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };

/** 총 매출 조회 기간 (한국 날짜). 기본: 이번 달 1일 ~ 오늘 */
export class RevenueQueryDto {
  @IsOptional() @Matches(YMD, YMD_MSG) from?: string;
  @IsOptional() @Matches(YMD, YMD_MSG) to?: string;
  /** 그래프 단위. 기본: 92일 이하는 일별, 넘으면 월별 */
  @IsOptional() @IsIn(['day', 'month']) granularity?: 'day' | 'month';
}

export class RevenueEntriesQueryDto {
  @IsOptional() @Matches(YMD, YMD_MSG) from?: string;
  @IsOptional() @Matches(YMD, YMD_MSG) to?: string;
  @IsOptional() @IsString() @MaxLength(40) source?: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

// ───────────── 외부 서비스 → 총 매출 (POST /integrations/revenue) ─────────────

const MONEY = /^\d{1,15}(\.\d{1,2})?$/;
/** 숫자로 보내도 문자열로 바꿔 검사한다 */
const numToString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);

export class RevenueIngestEntryDto {
  /** 서비스 안의 결제 식별자 (같은 값으로 다시 보내면 덮어쓴다) */
  @IsString() @MinLength(1) @MaxLength(200) externalId: string;
  /** 매출 분류 (예: 월 구독, 기업 구독) */
  @IsString() @MinLength(1) @MaxLength(60) category: string;
  @IsOptional() @IsString() @MaxLength(200) product?: string;
  /** 결제 금액(원, 부가세 포함) — 숫자 또는 "19900" 같은 문자열 */
  @Transform(numToString) @Matches(MONEY, { message: 'amount 는 0 이상의 금액이어야 합니다 (소수 둘째 자리까지).' }) amount: string;
  @IsOptional() @Transform(numToString) @Matches(MONEY, { message: 'refundAmount 는 0 이상의 금액이어야 합니다.' }) refundAmount?: string;
  @IsIn(['PAID', 'CANCELED', 'REFUNDED'], { message: 'status 는 PAID, CANCELED, REFUNDED 중 하나여야 합니다.' }) status: 'PAID' | 'CANCELED' | 'REFUNDED';
  @IsISO8601({ strict: true }, { message: 'paidAt 은 ISO 8601 날짜·시간이어야 합니다.' }) paidAt: string;
  @IsOptional() @IsISO8601({ strict: true }) canceledAt?: string;
  @IsOptional() @IsString() @MaxLength(100) payappMulNo?: string;
}

export class RevenueIngestDto {
  @IsArray() @ArrayMaxSize(500, { message: '한 번에 500건까지 보낼 수 있습니다.' })
  @ValidateNested({ each: true }) @Type(() => RevenueIngestEntryDto)
  entries: RevenueIngestEntryDto[];
}
