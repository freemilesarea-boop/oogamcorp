import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf,
} from 'class-validator';
import { AttendeeResponse, CalendarResourceKind, EventKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

/** 휴가·부재 종류 */
export const LEAVE_TYPES = ['연차', '오전 반차', '오후 반차', '병가', '경조사', '공가', '외근', '출장', '재택'] as const;

/** RRULE (RFC 5545) 형태만 저장. 시간 계산은 한국 시간 기준 (recurrence.ts) */
const RRULE = /^(RRULE:)?FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Za-z0-9,+\-:]+)*$/;

export class EventRangeQueryDto {
  @IsDateString() from: string;
  @IsDateString() to: string;
  /** 'tasks' 지정 시 내 업무 마감일을 읽기 전용 항목으로 함께 반환 */
  @IsOptional() @IsIn(['tasks']) include?: 'tasks';
  /** mine: 내 담당/개인 업무(기본), visible: 열람 가능한 프로젝트 업무 전체 */
  @IsOptional() @IsIn(['mine', 'visible']) taskScope?: 'mine' | 'visible';
  /** true 면 내가 만들었거나 참석하는 일정만 */
  @IsOptional() @IsIn(['true', 'false']) mine?: 'true' | 'false';
  /** 이 회의실·장비 예약만 */
  @IsOptional() @IsUUID() resourceId?: string;
}

export class CreateEventDto {
  /** 휴가는 비워 두면 '이름 + 종류' 로 자동 */
  @ValidateIf((o: CreateEventDto) => o.kind !== 'LEAVE' || !!o.title) @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsString() @MaxLength(300) location?: string;
  @IsDateString() startAt: string;
  @IsDateString() endAt: string;
  @IsOptional() @IsBoolean() allDay?: boolean;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsString() @MaxLength(500) @Matches(RRULE, { message: 'recurrence 는 RRULE 형식이어야 합니다(예: FREQ=WEEKLY;BYDAY=MO).' }) recurrence?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) attendeeIds?: string[];
  @IsOptional() @IsEnum(EventKind) kind?: EventKind;
  @IsOptional() @IsIn(LEAVE_TYPES as unknown as string[]) leaveType?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) resourceIds?: string[];
}

/** 반복 일정 수정·삭제 범위: 이 일정만 / 이 일정과 이후 / 모든 일정 */
export type SeriesScope = 'this' | 'following' | 'all';

export class UpdateEventDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(300) location?: string | null;
  @IsOptional() @IsDateString() startAt?: string;
  @IsOptional() @IsDateString() endAt?: string;
  @IsOptional() @IsBoolean() allDay?: boolean;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  @IsOptional() @IsUUID() projectId?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(500) @Matches(RRULE, { message: 'recurrence 는 RRULE 형식이어야 합니다(예: FREQ=WEEKLY;BYDAY=MO).' }) recurrence?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) attendeeIds?: string[];
  @IsOptional() @IsEnum(EventKind) kind?: EventKind;
  @IsOptional() @IsIn(LEAVE_TYPES as unknown as string[]) leaveType?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) resourceIds?: string[];
  /** 반복 일정일 때 필수: 범위 + 대상 회차의 원래 시작 시각 */
  @IsOptional() @IsIn(['this', 'following', 'all']) scope?: SeriesScope;
  @IsOptional() @IsDateString() occurrenceStart?: string;
}

export class DeleteEventQueryDto {
  @IsOptional() @IsIn(['this', 'following', 'all']) scope?: SeriesScope;
  @IsOptional() @IsDateString() occurrenceStart?: string;
}

export class RespondDto {
  @IsEnum(AttendeeResponse) @IsIn(['ACCEPTED', 'DECLINED', 'TENTATIVE']) response: AttendeeResponse;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export class AddExternalCalendarDto {
  @IsString() @MaxLength(100) name: string;
  /** 구글 캘린더 '비공개 주소(iCal 형식)' */
  @IsString() @MinLength(10) @MaxLength(1000) url: string;
  @IsOptional() @Matches(HEX_COLOR) color?: string;
}

export class UpdateExternalCalendarDto {
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @Matches(HEX_COLOR) color?: string;
}

export class ExternalRangeQueryDto {
  @IsDateString() from: string;
  @IsDateString() to: string;
}

export class CreateResourceDto {
  @IsOptional() @IsEnum(CalendarResourceKind) kind?: CalendarResourceKind;
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) capacity?: number | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @Matches(HEX_COLOR) color?: string | null;
}

export class UpdateResourceDto {
  @IsOptional() @IsEnum(CalendarResourceKind) kind?: CalendarResourceKind;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) capacity?: number | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @Matches(HEX_COLOR) color?: string | null;
}
