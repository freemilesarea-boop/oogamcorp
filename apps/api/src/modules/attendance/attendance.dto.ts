import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { LEAVE_TYPE_LABELS } from './attendance-rules';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const LEAVE_TYPES = Object.keys(LEAVE_TYPE_LABELS);

export class ClockDto {
  @IsOptional() @IsString() @MaxLength(200)
  note?: string;
}

export class MonthQueryDto {
  /** YYYY-MM (한국 기준) */
  @Matches(YM, { message: '월은 YYYY-MM 형식이어야 합니다.' })
  month!: string;

  @IsOptional() @IsUUID()
  userId?: string;
}

export class DayQueryDto {
  @IsOptional() @Matches(YMD, { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' })
  date?: string;
}

export class CreateCorrectionDto {
  @Matches(YMD, { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' })
  workDate!: string;

  /** 바꿀 출근 시각 (ISO). 비우면 그대로 */
  @IsOptional() @IsISO8601()
  clockInAt?: string;

  @IsOptional() @IsISO8601()
  clockOutAt?: string;

  @IsString() @MinLength(2) @MaxLength(500)
  reason!: string;
}

export class DecideDto {
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}

export class StatusQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'all'])
  status?: string;

  @IsOptional() @IsUUID()
  userId?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year?: number;

  /** mine(기본) · approvals(내가 처리할 대기 건) · all/team(볼 수 있는 전체) */
  @IsOptional() @IsIn(['mine', 'approvals', 'all', 'team'])
  view?: string;
}

export class CreateLeaveDto {
  @IsIn(LEAVE_TYPES)
  type!: string;

  @Matches(YMD, { message: '시작일은 YYYY-MM-DD 형식이어야 합니다.' })
  startDate!: string;

  @Matches(YMD, { message: '종료일은 YYYY-MM-DD 형식이어야 합니다.' })
  endDate!: string;

  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}

export class AdjustLeaveDto {
  @IsUUID()
  userId!: string;

  @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year!: number;

  /** 더하거나(+) 빼는(−) 일수, 0.5 단위 */
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-60) @Max(60)
  days!: number;

  @IsString() @MinLength(2) @MaxLength(200)
  note!: string;
}

export class SetBalanceDto {
  @IsUUID()
  userId!: string;

  @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year!: number;

  /** 이 연도 잔여를 이 값으로 맞춘다 (차이만큼 조정 기록) */
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(60)
  remaining!: number;

  @IsString() @MinLength(2) @MaxLength(200)
  note!: string;
}

export class UpdatePolicyDto {
  @IsOptional() @Matches(HM) earliestStart?: string;
  @IsOptional() @Matches(HM) latestStart?: string;
  @IsOptional() @IsInt() @Min(60) @Max(720) dailyMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(180) breakMinutes?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(64, { each: true }) officeIps?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(400) @Matches(YMD, { each: true }) holidays?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsIn(LEAVE_TYPES, { each: true }) deductTypes?: string[];
  @IsOptional() @Matches(YMD) accrualStart?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) accrualExcludeRoles?: string[];
  /** 연차 사용 촉진 1차·2차 통보일 (MM-DD) */
  @IsOptional() @Matches(MD, { message: '촉진일은 MM-DD 형식이어야 합니다.' }) promotionFirstDate?: string;
  @IsOptional() @Matches(MD, { message: '촉진일은 MM-DD 형식이어야 합니다.' }) promotionSecondDate?: string;
  @IsOptional() @IsInt() @Min(1) @Max(60) promotionReplyDays?: number;
}

export class ExportQueryDto {
  @Matches(YM, { message: '월은 YYYY-MM 형식이어야 합니다.' })
  month!: string;

  @IsOptional() @IsBoolean() @Type(() => Boolean)
  includeLeave?: boolean;
}

export class CloseMonthDto {
  @Matches(YM, { message: '월은 YYYY-MM 형식이어야 합니다.' })
  month!: string;
}

export class ReopenMonthDto extends CloseMonthDto {
  @IsString() @MinLength(2) @MaxLength(500)
  reason!: string;
}

export class YearQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year?: number;
}

export class RunPromotionDto {
  @Type(() => Number) @IsIn([1, 2])
  round!: 1 | 2;
}

export class PromotionPlanDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100)
  year!: number;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @Matches(YMD, { each: true, message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' })
  dates!: string[];

  @IsOptional() @IsString() @MaxLength(500)
  memo?: string;
}

export class DesignateDto extends PromotionPlanDto {
  @IsUUID()
  userId!: string;
}
