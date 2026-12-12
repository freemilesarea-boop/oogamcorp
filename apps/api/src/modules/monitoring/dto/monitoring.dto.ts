import { ErrorGroupStatus, MonitorSource } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export const PERIODS = ['24h', '7d', '30d', '90d', 'all'] as const;
export type Period = (typeof PERIODS)[number];

export class ErrorGroupQueryDto extends PaginationQueryDto {
  @IsOptional() @IsEnum(ErrorGroupStatus) status?: ErrorGroupStatus;
  @IsOptional() @IsEnum(MonitorSource) source?: MonitorSource;
  @IsOptional() @IsIn(PERIODS) period?: Period;
}

export class PeriodQueryDto {
  @IsOptional() @IsIn(PERIODS) period?: Period;
}

export class UpdateErrorGroupDto {
  @IsEnum(ErrorGroupStatus) status!: ErrorGroupStatus;
}

/** 브라우저 오류 보고 (본문 크기·필드 길이 제한. 그 외 필드는 거부) */
export class ClientErrorDto {
  @IsString() @MaxLength(1000) message!: string;
  @IsOptional() @IsString() @MaxLength(8000) stack?: string;
  /** 오류가 난 화면 경로 (쿼리는 서버에서 버린다) */
  @IsOptional() @IsString() @MaxLength(500) route?: string;
  @IsOptional() @IsIn(['error', 'unhandledrejection', 'react', 'console']) kind?: string;
}
