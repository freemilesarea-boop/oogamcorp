import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { BillingCycle, ClientActivityKind, ClientKind, ClientStatus, ContractStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

/** 금액: 최대 16자리 정수 + 소수점 2자리 문자열 (재무 모듈과 같은 규칙) */
const AMOUNT_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const AMOUNT_MSG = { message: '금액은 0 이상, 소수점 2자리까지의 숫자 문자열이어야 합니다. (예: "150000")' };
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };

/** 빈 문자열은 null 로 (선택 입력 칸을 비웠을 때) */
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

// ───────────── 거래처 ─────────────
export class ClientQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(ClientKind) kind?: ClientKind;
  @IsOptional() @IsEnum(ClientStatus) status?: ClientStatus;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsUUID() businessUnitId?: string;
  @IsOptional() @IsString() @MaxLength(30) tag?: string;
  /** true 이면 삭제된(휴지통) 거래처만 */
  @IsOptional() @IsIn(['true', 'false']) deleted?: 'true' | 'false';
}

export class ClientOptionsQueryDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsEnum(ClientKind) kind?: ClientKind;
}

class ClientFields {
  @IsOptional() @IsEnum(ClientKind) kind?: ClientKind;
  @IsOptional() @IsEnum(ClientStatus) status?: ClientStatus;
  /** 하이픈 포함 입력 허용 — 숫자 10자리만 저장 */
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) businessNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(50) representative?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsEmail({}, { message: '이메일 형식이 올바르지 않습니다.' }) @MaxLength(200) email?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(300) website?: string | null;
  @IsOptional() @IsUUID() businessUnitId?: string | null;
  @IsOptional() @IsUUID() ownerId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(30, { each: true }) tags?: string[];
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) memo?: string | null;
  @IsOptional() @IsUUID() parentId?: string | null;
}

export class CreateClientDto extends ClientFields {
  @Transform(emptyToNull) @IsString() @MinLength(1, { message: '거래처 이름을 입력하세요.' }) @MaxLength(200) name!: string;
}

export class UpdateClientDto extends ClientFields {
  @IsOptional() @Transform(emptyToNull) @IsString() @MinLength(1, { message: '거래처 이름을 입력하세요.' }) @MaxLength(200) name?: string;
}

// ───────────── 담당자 연락처 ─────────────
export class CreateContactDto {
  @Transform(emptyToNull) @IsString() @MinLength(1, { message: '이름을 입력하세요.' }) @MaxLength(100) name!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) title?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsEmail({}, { message: '이메일 형식이 올바르지 않습니다.' }) @MaxLength(200) email?: string | null;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) memo?: string | null;
}

export class UpdateContactDto {
  @IsOptional() @Transform(emptyToNull) @IsString() @MinLength(1, { message: '이름을 입력하세요.' }) @MaxLength(100) name?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) title?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsEmail({}, { message: '이메일 형식이 올바르지 않습니다.' }) @MaxLength(200) email?: string | null;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) memo?: string | null;
}

// ───────────── 응대 기록 ─────────────
export class CreateActivityDto {
  @IsEnum(ClientActivityKind) kind!: ClientActivityKind;
  /** 생략하면 지금 */
  @IsOptional() @IsDateString() occurredAt?: string;
  @IsString() @MinLength(1, { message: '내용을 입력하세요.' }) @MaxLength(5000, { message: '내용은 5000자 이내로 입력하세요.' }) summary!: string;
}

export class ActivityQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(ClientActivityKind) kind?: ClientActivityKind;
}

// ───────────── 계약 ─────────────
export class ContractQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(ContractStatus) status?: ContractStatus;
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() businessUnitId?: string;
  /** true 이면 '만료 임박'(진행 중 + 종료일까지 알림 기간 이내)만 */
  @IsOptional() @IsIn(['true', 'false']) expiring?: 'true' | 'false';
  @IsOptional() @IsIn(['true', 'false']) deleted?: 'true' | 'false';
}

class ContractFields {
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(50) number?: string | null;
  @IsOptional() @IsEnum(ContractStatus) status?: ContractStatus;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) endDate?: string | null;
  @IsOptional() @IsBoolean() autoRenew?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) noticeDays?: number;
  /** 계약 금액 — crm.contracts.amount 권한이 있어야 입력·조회할 수 있다 */
  @IsOptional() @Transform(emptyToNull) @Matches(AMOUNT_REGEX, AMOUNT_MSG) amount?: string | null;
  @IsOptional() @Matches(/^[A-Z]{3}$/, { message: '통화는 영문 대문자 3자리입니다. (예: KRW)' }) currency?: string;
  @IsOptional() @IsEnum(BillingCycle) billingCycle?: BillingCycle | null;
  @IsOptional() @IsUUID() businessUnitId?: string | null;
  @IsOptional() @IsUUID() ownerId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) memo?: string | null;
}

export class CreateContractDto extends ContractFields {
  @IsUUID() clientId!: string;
  @Transform(emptyToNull) @IsString() @MinLength(1, { message: '계약명을 입력하세요.' }) @MaxLength(200) title!: string;
  @Matches(DATE_REGEX, DATE_MSG) startDate!: string;
}

export class UpdateContractDto extends ContractFields {
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MinLength(1, { message: '계약명을 입력하세요.' }) @MaxLength(200) title?: string;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) startDate?: string;
}
