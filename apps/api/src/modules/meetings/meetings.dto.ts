import { MeetingVisibility } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class MeetingQueryDto extends PaginationQueryDto {
  /** mine: 내가 작성·참석한 회의, all: 볼 수 있는 모든 회의 */
  @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all';
}

export class MeetingLinkDto {
  @IsString() @MaxLength(200) label: string;
  @IsString() @MaxLength(2000) @Matches(/^https?:\/\/\S+$/i, { message: '링크는 http(s):// 로 시작해야 합니다.' }) url: string;
}

export class CreateMeetingDto {
  /** 캘린더 일정에서 불러오기: 제목·시간·장소·참석자를 채운다 */
  @IsOptional() @IsUUID() eventId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsISO8601() meetingAt?: string;
}

export class ActionItemDto {
  /** 기존 할 일이면 id (등록한 업무 연결 유지) */
  @IsOptional() @IsUUID() id?: string;
  @IsString() @MinLength(1, { message: '할 일 내용을 입력하세요.' }) @MaxLength(500) text: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsDateString() dueDate?: string | null;
  @IsOptional() @IsBoolean() done?: boolean;
}

export class UpdateMeetingDto {
  /** 마지막으로 불러온 updatedAt — 그 사이 다른 사람이 고쳤으면 409 */
  @IsOptional() @IsISO8601() baseUpdatedAt?: string;
  @IsOptional() @IsString() @MinLength(1, { message: '회의 제목을 입력하세요.' }) @MaxLength(200) title?: string;
  @IsOptional() @IsISO8601() meetingAt?: string;
  @IsOptional() @IsISO8601() endAt?: string | null;
  @IsOptional() @IsString() @MaxLength(200) location?: string | null;
  @IsOptional() @IsEnum(MeetingVisibility) visibility?: MeetingVisibility;
  @IsOptional() @IsString() @MaxLength(1000) externalAttendees?: string;
  @IsOptional() @IsString() @MaxLength(20_000) agenda?: string;
  @IsOptional() @IsString() @MaxLength(50_000) notes?: string;
  @IsOptional() @IsString() @MaxLength(20_000) decisions?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => MeetingLinkDto) links?: MeetingLinkDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) attendeeIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ActionItemDto) actionItems?: ActionItemDto[];
}
