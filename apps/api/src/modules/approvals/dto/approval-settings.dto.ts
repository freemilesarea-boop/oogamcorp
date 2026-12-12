import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
  MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { ApprovalType } from '@prisma/client';
import { AMOUNT_REGEX } from '../../finance/dto/finance.dto';

const AMOUNT_MSG = { message: '금액은 소수점 2자리까지의 숫자 문자열이어야 합니다.' };
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

// ───────────── 결재 양식 ─────────────

export class TemplateQueryDto {
  /** true: 사용 중지된 양식 포함 (approvals.manage 필요) */
  @IsOptional() @IsIn(['true', 'false']) includeInactive?: 'true' | 'false';
}

export class CreateTemplateDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '양식 이름을 입력하세요.' }) @MaxLength(100) name: string;
  @IsOptional() @IsEnum(ApprovalType) type?: ApprovalType;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(200) titleTemplate?: string | null;
  @IsOptional() @IsString() @MaxLength(20_000) bodyTemplate?: string;
  @IsOptional() @IsBoolean() amountRequired?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10, { message: '결재자는 최대 10명입니다.' }) @ArrayUnique({ message: '결재자가 중복되었습니다.' })
  @IsUUID('all', { each: true })
  defaultApproverIds?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

export class UpdateTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsEnum(ApprovalType) type?: ApprovalType;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(200) titleTemplate?: string | null;
  @IsOptional() @IsString() @MaxLength(20_000) bodyTemplate?: string;
  @IsOptional() @IsBoolean() amountRequired?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique({ message: '결재자가 중복되었습니다.' }) @IsUUID('all', { each: true })
  defaultApproverIds?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

// ───────────── 전결 규정 ─────────────

export const RULE_STEP_KINDS = ['USER', 'ROLE', 'DEPT_HEAD'] as const;
export type RuleStepKind = (typeof RULE_STEP_KINDS)[number];

/** 결재선 단계: 특정 사용자 / 역할(가장 먼저 입사한 활성 구성원) / 기안자 부서장 */
export class RuleStepDto {
  @IsIn(RULE_STEP_KINDS) kind: RuleStepKind;
  @ValidateIf((o: RuleStepDto) => o.kind === 'USER') @IsUUID() userId?: string;
  @ValidateIf((o: RuleStepDto) => o.kind === 'ROLE') @IsString() @MinLength(1) @MaxLength(50) roleKey?: string;
}

/** 전결권자(최종 결재자): 기안자 부서장 / 역할 / 특정 사용자 */
export class FinalApproverDto {
  @IsIn(RULE_STEP_KINDS) kind: RuleStepKind;
  @ValidateIf((o: FinalApproverDto) => o.kind === 'USER') @IsUUID() userId?: string;
  @ValidateIf((o: FinalApproverDto) => o.kind === 'ROLE') @IsString() @MinLength(1) @MaxLength(50) roleKey?: string;
}

export class CreateRuleDto {
  @Transform(trim) @IsString() @MinLength(1, { message: '규정 이름을 입력하세요.' }) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsEnum(ApprovalType) type: ApprovalType;
  @IsOptional() @Matches(AMOUNT_REGEX, AMOUNT_MSG) minAmount?: string | null;
  @IsOptional() @Matches(AMOUNT_REGEX, AMOUNT_MSG) maxAmount?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
  /** 결재선 직접 지정 규정의 단계 (전결권자 지정 규정이면 생략) */
  @ValidateIf((o: CreateRuleDto) => !o.finalApprover)
  @IsArray() @ArrayMinSize(1, { message: '결재선 단계를 1개 이상 지정하세요.' }) @ArrayMaxSize(10, { message: '결재선 단계는 최대 10개입니다.' })
  @ValidateNested({ each: true }) @Type(() => RuleStepDto)
  steps?: RuleStepDto[];
  /** 전결권자 지정 규정: 기안자 부서장 계통으로 결재선을 자동 구성하고 이 결재자에서 끊는다 */
  @IsOptional() @ValidateNested() @Type(() => FinalApproverDto) finalApprover?: FinalApproverDto | null;
  @IsOptional() @IsBoolean() locked?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) priority?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateRuleDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsEnum(ApprovalType) type?: ApprovalType;
  @IsOptional() @Matches(AMOUNT_REGEX, AMOUNT_MSG) minAmount?: string | null;
  @IsOptional() @Matches(AMOUNT_REGEX, AMOUNT_MSG) maxAmount?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => RuleStepDto)
  steps?: RuleStepDto[];
  /** null 을 보내면 결재선 직접 지정 규정으로 바꾼다 (이때 steps 필요) */
  @IsOptional() @ValidateNested() @Type(() => FinalApproverDto) finalApprover?: FinalApproverDto | null;
  @IsOptional() @IsBoolean() locked?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) priority?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

/** 결재 작성 화면: 종류·금액으로 적용될 전결 규정과 결재선 미리보기 */
export class MatchRuleQueryDto {
  @IsEnum(ApprovalType) type: ApprovalType;
  @IsOptional() @Matches(AMOUNT_REGEX, AMOUNT_MSG) amount?: string;
}
