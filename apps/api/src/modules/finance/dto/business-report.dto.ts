import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { COMPARE_MODES, REPORT_PRESETS, type CompareMode, type ReportPreset } from '@oogam/shared';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YMD_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };

/**
 * 경영 리포트 조회 조건.
 * from·to 를 둘 다 주면 사용자 지정 기간, 아니면 preset(기본: 이번 달, 한국 날짜 기준).
 */
export class BusinessReportQueryDto {
  @IsOptional() @IsIn(REPORT_PRESETS) preset?: ReportPreset;
  @IsOptional() @Matches(YMD, YMD_MSG) from?: string;
  @IsOptional() @Matches(YMD, YMD_MSG) to?: string;
  /** 비교 기간: 직전 기간(기본) / 전년 동기 / 없음 */
  @IsOptional() @IsIn(COMPARE_MODES) compare?: CompareMode;
  @IsOptional() @IsUUID() businessUnitId?: string;
  /** 거래처 상위 N (기본 10) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) top?: number;
}
