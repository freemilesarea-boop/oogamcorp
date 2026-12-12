import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { AMOUNT_PATTERN, MAX_PAYSLIP_ITEMS } from './payroll-math';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const AMOUNT_MSG = '금액은 0 이상의 숫자(소수 둘째 자리까지)여야 합니다.';

// ───────────── 급여명세서 ─────────────

export class CreatePayrollRunDto {
  @Matches(YM, { message: '월은 YYYY-MM 형식이어야 합니다.' }) month!: string;
  @Matches(YMD, { message: '지급일은 YYYY-MM-DD 형식이어야 합니다.' }) payDate!: string;
}

export class UpdatePayrollRunDto {
  @Matches(YMD, { message: '지급일은 YYYY-MM-DD 형식이어야 합니다.' }) payDate!: string;
}

export class PayItemDto {
  @IsIn(['EARNING', 'DEDUCTION'], { message: '항목 구분은 지급(EARNING) 또는 공제(DEDUCTION)여야 합니다.' }) kind!: 'EARNING' | 'DEDUCTION';
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(40) @Matches(/^[A-Za-z0-9_]+$/, { message: '항목 코드는 영문·숫자·밑줄만 쓸 수 있습니다.' }) code!: string;
  @Transform(trim) @IsString() @MinLength(1, { message: '항목 이름을 입력하세요.' }) @MaxLength(40, { message: '항목 이름은 40자 이하여야 합니다.' }) label!: string;
  @IsString({ message: AMOUNT_MSG }) @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG }) amount!: string;
}

export class UpdatePayslipDto {
  @IsArray() @ArrayMaxSize(MAX_PAYSLIP_ITEMS, { message: `항목은 최대 ${MAX_PAYSLIP_ITEMS}개까지 입력할 수 있습니다.` })
  @ValidateNested({ each: true }) @Type(() => PayItemDto)
  items!: PayItemDto[];
  @IsOptional() @IsString() @MaxLength(500) memo?: string | null;
}

export class SuggestDeductionsDto {
  @IsString({ message: AMOUNT_MSG }) @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG }) gross!: string;
  @IsOptional() @IsString({ message: AMOUNT_MSG }) @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG }) incomeTax?: string;
}

// ───────────── 입사·퇴사 체크리스트 ─────────────

export const CHECKLIST_KINDS = ['ONBOARDING', 'OFFBOARDING'] as const;
export const ASSIGNEE_ROLES = ['EMPLOYEE', 'MANAGER', 'HR'] as const;
export const MAX_TEMPLATE_ITEMS = 50;

export class TemplateItemDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '할 일 제목을 입력하세요.' }) @MaxLength(200) title!: string;
  @IsOptional() @IsIn(ASSIGNEE_ROLES) assigneeRole?: (typeof ASSIGNEE_ROLES)[number];
  @Type(() => Number) @IsInt() @Min(-365) @Max(365) dueOffsetDays!: number;
}

export class CreateTemplateDto {
  @IsIn(CHECKLIST_KINDS) kind!: (typeof CHECKLIST_KINDS)[number];
  @Transform(trim) @IsString() @MinLength(1, { message: '양식 이름을 입력하세요.' }) @MaxLength(100) name!: string;
  @IsArray() @ArrayMaxSize(MAX_TEMPLATE_ITEMS) @ValidateNested({ each: true }) @Type(() => TemplateItemDto) items!: TemplateItemDto[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_TEMPLATE_ITEMS) @ValidateNested({ each: true }) @Type(() => TemplateItemDto) items?: TemplateItemDto[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class StartChecklistDto {
  @IsUUID() userId!: string;
  @IsIn(CHECKLIST_KINDS) kind!: (typeof CHECKLIST_KINDS)[number];
  @IsOptional() @IsUUID() templateId?: string;
  @Matches(YMD, { message: '기준일은 YYYY-MM-DD 형식이어야 합니다.' }) startDate!: string;
  /** 양식 외에 이번에만 추가할 할 일 (예: 퇴사자 미반납 자산 '자산 반납') */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => TemplateItemDto) extraItems?: TemplateItemDto[];
}

export class ChecklistQueryDto {
  @IsOptional() @IsIn(['open', 'done', 'all']) status?: 'open' | 'done' | 'all';
  @IsOptional() @IsIn(CHECKLIST_KINDS) kind?: (typeof CHECKLIST_KINDS)[number];
  @IsOptional() @IsUUID() userId?: string;
}

export class ToggleItemDto {
  @IsBoolean() done!: boolean;
}

// ───────────── 증명서 ─────────────

export class SelfCertificateDto {
  @IsIn(['EMPLOYMENT'], { message: '본인 발급은 재직증명서만 가능합니다.' }) type!: 'EMPLOYMENT';
  @Transform(trim) @IsString() @MinLength(1, { message: '용도를 입력하세요.' }) @MaxLength(100, { message: '용도는 100자 이하여야 합니다.' }) purpose!: string;
}

export class IssueCertificateDto {
  @IsUUID() userId!: string;
  @IsIn(['EMPLOYMENT', 'CAREER']) type!: 'EMPLOYMENT' | 'CAREER';
  @Transform(trim) @IsString() @MinLength(1, { message: '용도를 입력하세요.' }) @MaxLength(100, { message: '용도는 100자 이하여야 합니다.' }) purpose!: string;
  /** 경력증명서의 퇴사일 (기록이 없으므로 발급자가 입력) */
  @IsOptional() @Matches(YMD, { message: '퇴사일은 YYYY-MM-DD 형식이어야 합니다.' }) endDate?: string;
  /** 경력증명서의 담당 업무 (선택) */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) duties?: string;
}

export class CertificateQueryDto {
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsIn(['EMPLOYMENT', 'CAREER']) type?: 'EMPLOYMENT' | 'CAREER';
}
