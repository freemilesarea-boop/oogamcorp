import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { GoalCycleStatus, KeyResultMetric, ObjectiveLevel, ObjectiveStatus, ObjectiveVisibility } from '@prisma/client';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };
/** KR 값: 정수 14자리 + 소수점 4자리까지 (음수 허용) */
const VALUE_REGEX = /^-?\d{1,14}(\.\d{1,4})?$/;
const VALUE_MSG = { message: '값은 소수점 4자리까지의 숫자여야 합니다.' };

/** 숫자·숫자 문자열 → 문자열 (Decimal 저장용) */
const toValueString = ({ value }: { value: unknown }) => (typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);

// ───────────── 주기 ─────────────
export class CreateCycleDto {
  @IsString() @MinLength(1) @MaxLength(60) name: string;
  @Matches(DATE_REGEX, DATE_MSG) startDate: string;
  @Matches(DATE_REGEX, DATE_MSG) endDate: string;
  @IsOptional() @IsEnum(GoalCycleStatus) status?: GoalCycleStatus;
}

export class UpdateCycleDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) startDate?: string;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) endDate?: string;
  @IsOptional() @IsEnum(GoalCycleStatus) status?: GoalCycleStatus;
}

export class CopyCycleDto {
  @IsUUID() targetCycleId: string;
  /** 비우면 복사할 수 있는 미완료 목표 전체 */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) objectiveIds?: string[];
}

// ───────────── 목표 ─────────────
export class ObjectiveQueryDto {
  @IsOptional() @IsUUID() cycleId?: string;
  @IsOptional() @IsEnum(ObjectiveLevel) level?: ObjectiveLevel;
  /** true: 내가 담당하거나 내가 담당한 KR 이 있는 목표만 */
  @IsOptional() @IsIn(['true', 'false']) mine?: 'true' | 'false';
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class TreeQueryDto {
  @IsUUID() cycleId: string;
}

export class CreateObjectiveDto {
  @IsUUID() cycleId: string;
  @IsEnum(ObjectiveLevel) level: ObjectiveLevel;
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) description?: string | null;
  /** 비우면 본인 */
  @IsOptional() @IsUUID() ownerId?: string;
  /** 팀 목표의 부서 (비우면 본인 부서) */
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
  @IsOptional() @IsEnum(ObjectiveVisibility) visibility?: ObjectiveVisibility;
}

export class UpdateObjectiveDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
  @IsOptional() @IsEnum(ObjectiveVisibility) visibility?: ObjectiveVisibility;
  /** 상태 직접 지정 (null 이면 자동 계산으로 되돌림) */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsEnum(ObjectiveStatus) status?: ObjectiveStatus | null;
}

// ───────────── 핵심 결과 ─────────────
export class CreateKeyResultDto {
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @IsEnum(KeyResultMetric) metricType?: KeyResultMetric;
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) startValue?: string;
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) targetValue?: string;
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) currentValue?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) unit?: string | null;
  /** 비우면 목표 담당자 */
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) weight?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DATE_REGEX, DATE_MSG) dueDate?: string | null;
}

export class UpdateKeyResultDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsEnum(KeyResultMetric) metricType?: KeyResultMetric;
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) startValue?: string;
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) targetValue?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) unit?: string | null;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) weight?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DATE_REGEX, DATE_MSG) dueDate?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) position?: number;
}

export class CheckInDto {
  /** 연결된 업무(LINKED_TASKS) KR 은 생략 — 진행률이 자동 계산된다 */
  @IsOptional() @Transform(toValueString) @Matches(VALUE_REGEX, VALUE_MSG) value?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10) confidence: number;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) comment?: string | null;
}

export class CreateLinkDto {
  @IsOptional() @IsUUID() taskId?: string;
  @IsOptional() @IsUUID() projectId?: string;
}
