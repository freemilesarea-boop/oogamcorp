import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { AssetMaintenanceType, AssetStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { RETURN_CONDITIONS, type ReturnCondition } from '../asset-utils';

/** 금액: 최대 16자리 정수 + 소수점 2자리 문자열 (재무·계약과 같은 규칙) */
const AMOUNT_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const AMOUNT_MSG = { message: '금액은 0 이상, 소수점 2자리까지의 숫자 문자열이어야 합니다. (예: "1500000")' };
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };

/** 빈 문자열은 null 로 (선택 입력 칸을 비웠을 때) */
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

// ───────────── 분류 ─────────────
export class CategoryFieldDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{0,29}$/, { message: '항목 키는 영문 소문자로 시작하는 30자 이하(영문 소문자·숫자·_)여야 합니다.' }) key!: string;
  @IsString() @MinLength(1) @MaxLength(40) label!: string;
  @IsIn(['text', 'number', 'date']) type!: 'text' | 'number' | 'date';
}

class CategoryFields {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1, { message: '내용연수는 1개월 이상이어야 합니다.' }) @Max(600) usefulLifeMonths?: number;
  @IsOptional() @IsBoolean() isSoftware?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CategoryFieldDto) fields?: CategoryFieldDto[];
}

export class CreateCategoryDto extends CategoryFields {
  @Transform(emptyToNull) @IsString() @MinLength(1, { message: '분류 이름을 입력하세요.' }) @MaxLength(50) name!: string;
  /** 자산 번호 접두어 (영문 대문자·숫자 2~6자) */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString() @Matches(/^[A-Z0-9]{2,6}$/, { message: '접두어는 영문 대문자·숫자 2~6자여야 합니다. (예: NB)' }) code!: string;
}

export class UpdateCategoryDto extends CategoryFields {
  @IsOptional() @Transform(emptyToNull) @IsString() @MinLength(1, { message: '분류 이름을 입력하세요.' }) @MaxLength(50) name?: string;
}

// ───────────── 자산 ─────────────
export class AssetQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsString() @MaxLength(100) location?: string;
  /** true 이면 보증·라이선스 만료 30일 이내 또는 점검 예정(지난 것 포함)만 */
  @IsOptional() @IsIn(['true', 'false']) expiring?: 'true' | 'false';
  /** true 이면 폐기된 자산도 포함 (기본은 제외, status=DISPOSED 로 폐기만 볼 수도 있다) */
  @IsOptional() @IsIn(['true', 'false']) includeDisposed?: 'true' | 'false';
}

export class ExportQueryDto extends AssetQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

class AssetFields {
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) serialNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) manufacturer?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) model?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) location?: string | null;
  @IsOptional() @IsUUID() clientId?: string | null;
  @IsOptional() @Transform(emptyToNull) @Matches(DATE_REGEX, DATE_MSG) purchaseDate?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) vendor?: string | null;
  /** assets.cost 권한이 있어야 입력할 수 있다 */
  @IsOptional() @Transform(emptyToNull) @Matches(AMOUNT_REGEX, AMOUNT_MSG) purchaseCost?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(600) usefulLifeMonths?: number | null;
  @IsOptional() @Transform(emptyToNull) @Matches(DATE_REGEX, DATE_MSG) warrantyEndDate?: string | null;
  @IsOptional() @Transform(emptyToNull) @Matches(DATE_REGEX, DATE_MSG) licenseExpiryDate?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) licenseSeats?: number | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) notes?: string | null;
  /** 분류의 추가 항목 값 { key: 값 } — 서비스에서 분류 정의로 검사 */
  @IsOptional() customFields?: Record<string, unknown>;
}

export class CreateAssetDto extends AssetFields {
  @IsUUID() categoryId!: string;
  @Transform(emptyToNull) @IsString() @MinLength(1, { message: '자산 이름을 입력하세요.' }) @MaxLength(200) name!: string;
  /** 비우면 OG-<접두어>-NNNN 자동 발급 */
  @IsOptional() @Transform(emptyToNull) @IsString() @Matches(/^[A-Za-z0-9-]{2,40}$/, { message: '자산 번호는 영문·숫자·하이픈 2~40자여야 합니다.' }) tag?: string | null;
}

export class UpdateAssetDto extends AssetFields {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MinLength(1, { message: '자산 이름을 입력하세요.' }) @MaxLength(200) name?: string;
}

// ───────────── 지급·반납·이관·상태 ─────────────
export class AssignDto {
  @IsUUID() userId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) note?: string | null;
}

export class ReturnDto {
  @IsIn(RETURN_CONDITIONS as unknown as string[], { message: '반납 상태를 선택하세요.' }) condition!: ReturnCondition;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) note?: string | null;
  /** 반납 후 상태 (기본 재고, 파손이면 수리 중으로 보낼 수 있다) */
  @IsOptional() @IsIn(['IN_STOCK', 'IN_REPAIR']) nextStatus?: 'IN_STOCK' | 'IN_REPAIR';
}

export class TransferDto {
  @IsUUID() userId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) note?: string | null;
}

export class ChangeStatusDto {
  @IsIn(['IN_STOCK', 'IN_REPAIR', 'LOST', 'DISPOSED']) status!: 'IN_STOCK' | 'IN_REPAIR' | 'LOST' | 'DISPOSED';
  /** 분실·폐기는 사유 필수 */
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) reason?: string | null;
}

// ───────────── 점검·수리 ─────────────
export class CreateMaintenanceDto {
  @Matches(DATE_REGEX, DATE_MSG) date!: string;
  @IsEnum(AssetMaintenanceType) type!: AssetMaintenanceType;
  /** 비용 — assets.cost 권한이 있어야 입력할 수 있다 */
  @IsOptional() @Transform(emptyToNull) @Matches(AMOUNT_REGEX, AMOUNT_MSG) cost?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) vendor?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) note?: string | null;
  @IsOptional() @Transform(emptyToNull) @Matches(DATE_REGEX, DATE_MSG) nextDueDate?: string | null;
}

// ───────────── 가져오기·라벨 ─────────────
export class ImportDto {
  /** CSV 원문 (UTF-8, 첫 줄 한국어 머리글). 최대 2,000행 */
  @IsString() @MinLength(1, { message: 'CSV 내용이 비어 있습니다.' }) @MaxLength(900_000, { message: 'CSV 가 너무 큽니다. 2,000행 이하로 나눠 올리세요.' }) csv!: string;
}

export class LabelsQueryDto {
  /** 쉼표로 구분한 자산 ID (최대 200개) */
  @IsString() @MaxLength(200 * 37) ids!: string;
  /** QR 이 가리킬 웹 주소의 출처 (허용된 WEB_ORIGINS 중 하나일 때만 사용) */
  @IsOptional() @IsString() @MaxLength(200) origin?: string;
}

export class OpenAssignmentsQueryDto {
  @IsUUID() userId!: string;
}
