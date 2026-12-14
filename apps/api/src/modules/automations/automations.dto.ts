import { AutomationRunStatus } from '@prisma/client';
import { AUTOMATION_TRIGGER_KEYS } from '@oogam/shared';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

/** 트리거 설정·조건·작업의 세부 형식은 @oogam/shared validateRule 로 검증한다 (필드 정의와 함께) */
export class CreateRuleDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsIn(AUTOMATION_TRIGGER_KEYS) triggerType: string;
  @IsOptional() @IsObject() triggerConfig?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) conditions?: Record<string, unknown>[];
  @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) actions: Record<string, unknown>[];
}

export class UpdateRuleDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsIn(AUTOMATION_TRIGGER_KEYS) triggerType?: string;
  @IsOptional() @IsObject() triggerConfig?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) conditions?: Record<string, unknown>[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) actions?: Record<string, unknown>[];
}

export class SetEnabledDto {
  @IsBoolean() enabled: boolean;
}

export class DryRunDto {
  @IsIn(AUTOMATION_TRIGGER_KEYS) triggerType: string;
  @IsOptional() @IsObject() triggerConfig?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) conditions?: Record<string, unknown>[];
  @IsArray() @ArrayMaxSize(10) @IsObject({ each: true }) actions: Record<string, unknown>[];
  /** 예시 사건 (비우면 트리거의 기본 예시) */
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
}

export class RunQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(AutomationRunStatus) status?: AutomationRunStatus;
}
