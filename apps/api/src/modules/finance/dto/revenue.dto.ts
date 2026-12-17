import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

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
