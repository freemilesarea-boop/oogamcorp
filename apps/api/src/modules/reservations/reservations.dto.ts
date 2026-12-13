import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { BookingFrequency, ReservationResourceType } from '@prisma/client';

const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

class ResourceFields {
  @IsOptional() @IsEnum(ReservationResourceType) type?: ReservationResourceType;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(100) location?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) capacity?: number | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(2000) description?: string | null;
  /** files 모듈에 올린 이미지 ID (null 이면 사진 삭제) */
  @IsOptional() @IsUUID() photoFileId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(1440) minDurationMin?: number;
  @IsOptional() @IsInt() @Min(5) @Max(1440) maxDurationMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) openMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) closeMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(366) maxAdvanceDays?: number;
  @IsOptional() @IsBoolean() requiresApproval?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) approverIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsIn(['OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'], { each: true }) allowedRoleKeys?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) allowedDepartmentIds?: string[];
}

export class CreateResourceDto extends ResourceFields {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
}

export class UpdateResourceDto extends ResourceFields {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
}

export class RecurrenceDto {
  @IsEnum(BookingFrequency) frequency: BookingFrequency;
  @IsOptional() @IsInt() @Min(1) @Max(30) interval?: number;
  /** 한국 날짜 YYYY-MM-DD (포함) */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '종료일은 YYYY-MM-DD 형식이어야 합니다.' }) untilDate?: string;
  @IsOptional() @IsInt() @Min(1) @Max(200) count?: number;
}

export class CreateBookingDto {
  @IsUUID() resourceId: string;
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsDateString() startAt: string;
  @IsDateString() endAt: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(2000) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) attendeeIds?: string[];
  @IsOptional() @ValidateNested() @Type(() => RecurrenceDto) recurrence?: RecurrenceDto;
}

export type SeriesScope = 'this' | 'all';

export class UpdateBookingDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsDateString() startAt?: string;
  @IsOptional() @IsDateString() endAt?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(2000) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) attendeeIds?: string[];
  /** 반복 예약: this = 이 회차만, all = 이 회차 이후 전체 */
  @IsOptional() @IsIn(['this', 'all']) scope?: SeriesScope;
}

export class CancelBookingDto {
  @IsOptional() @IsIn(['this', 'all']) scope?: SeriesScope;
  /** 관리자가 다른 사람의 예약을 취소할 때 필수 */
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(500) reason?: string | null;
}

export class DecideBookingDto {
  @IsOptional() @IsIn(['this', 'all']) scope?: SeriesScope;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(500) note?: string | null;
}

export class BookingRangeQueryDto {
  @IsDateString() from: string;
  @IsDateString() to: string;
  @IsOptional() @IsUUID() resourceId?: string;
}

export class MyBookingsQueryDto {
  /** upcoming: 앞으로의 예약(기본), past: 지난 예약 */
  @IsOptional() @IsIn(['upcoming', 'past']) when?: 'upcoming' | 'past';
}

export class ResourceListQueryDto {
  @IsOptional() @IsIn(['true', 'false']) inactive?: 'true' | 'false';
}
