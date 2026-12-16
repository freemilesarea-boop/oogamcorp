import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';

export const MAX_BODY = 4000;

export class CreateRoomDto {
  @IsIn(['CHANNEL', 'GROUP']) type: 'CHANNEL' | 'GROUP';
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(300) topic?: string;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds?: string[];
}

export class UpdateRoomDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(300) topic?: string | null;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class OpenDmDto {
  @IsUUID() userId: string;
}

export class AddMembersDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) userIds: string[];
}

export class UpdateMyMembershipDto {
  @IsOptional() @IsBoolean() muted?: boolean;
}

export class MessagesQueryDto {
  /** 이 시각 이전 메시지 (더 보기) */
  @IsOptional() @IsDateString() before?: string;
  /** 이 시각 이후(포함) 새 메시지만 — 실시간 갱신용 */
  @IsOptional() @IsDateString() after?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class SendMessageDto {
  @IsString() @MaxLength(MAX_BODY) body: string;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) mentionIds?: string[];
  @IsOptional() @IsBoolean() mentionAll?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) fileIds?: string[];
}

export class EditMessageDto {
  @IsString() @MinLength(1) @MaxLength(MAX_BODY) body: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) mentionIds?: string[];
}

export class ReactionDto {
  /** 이모지 1개 (최대 16자, 공백·꺾쇠 불가) */
  @IsString() @MinLength(1) @MaxLength(16) @Matches(/^[^\s<>]+$/) emoji: string;
}

export class SearchQueryDto {
  @IsString() @MinLength(1) @MaxLength(100) q: string;
  @IsOptional() @IsUUID() roomId?: string;
}

export class PresenceDto {
  @IsOptional() @IsBoolean() away?: boolean;
}

export class PresenceQueryDto {
  /** 쉼표로 구분한 사용자 id (최대 200) */
  @IsString() @MaxLength(200 * 37) @Matches(/^[0-9a-f,-]*$/i) ids: string;
}

export class MessageToTaskDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(300) title?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) assigneeIds?: string[];
}
