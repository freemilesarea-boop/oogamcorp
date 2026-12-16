import { WorkMetricDirection, WorkReportPeriod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class WorkReportQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(WorkReportPeriod) period?: WorkReportPeriod;
  /** mine: 내 보고, all: 전체(workreports.read_all) */
  @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all';
  @IsOptional() @IsUUID() authorId?: string;
  @IsOptional() @Matches(YMD) periodStart?: string;
}

export class CreateWorkReportDto {
  @IsEnum(WorkReportPeriod) period: WorkReportPeriod;
  /** 이 날짜가 속한 주(월요일)·달(1일)로 맞춘다 */
  @Matches(YMD, { message: '날짜 형식이 올바르지 않습니다.' }) date: string;
  /** 지난 보고의 업무 항목을 불러와 '지난 값'을 채운다 (기본 true) */
  @IsOptional() @IsBoolean() copyPrevious?: boolean;
}

export class ReportLinkDto {
  @IsString() @MaxLength(200) label: string;
  @IsString() @MaxLength(2000) @Matches(/^https?:\/\/\S+$/i, { message: '링크는 http(s):// 로 시작해야 합니다.' }) url: string;
}

export class WorkReportItemDto {
  @IsString() @MinLength(1, { message: '업무명을 입력하세요.' }) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(5000) body?: string;
  @IsOptional() @IsString() @MaxLength(100) metricName?: string | null;
  @IsOptional() @IsString() @MaxLength(30) unit?: string | null;
  @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) value?: number | null;
  @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) prevValue?: number | null;
  @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) changePct?: number | null;
  @IsOptional() @IsEnum(WorkMetricDirection) direction?: WorkMetricDirection;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ReportLinkDto) links?: ReportLinkDto[];
}

export class UpdateWorkReportDto {
  @IsOptional() @IsString() @MaxLength(200) title?: string | null;
  @IsOptional() @IsString() @MaxLength(20_000) summary?: string;
  @IsOptional() @IsString() @MaxLength(20_000) issues?: string;
  @IsOptional() @IsString() @MaxLength(20_000) nextPlan?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ReportLinkDto) links?: ReportLinkDto[];
  /** 주면 업무 항목 전체를 이 목록으로 바꾼다 */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => WorkReportItemDto) items?: WorkReportItemDto[];
}

export class WorkReportCommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) body: string;
}
