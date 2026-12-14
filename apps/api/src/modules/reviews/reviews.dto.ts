import { EmploymentStatus, FeedbackKind, ReviewCycleType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };

// ───────────── 양식 ─────────────
/** sections 는 review-rules.normalizeTemplate 에서 상세 검증 */
export class TemplateDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(5) ratingLabels?: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) sections: unknown[];
}

export class TemplateQueryDto {
  @IsOptional() @IsIn(['0', '1']) archived?: '0' | '1';
}

// ───────────── 주기 ─────────────
export class CreateCycleDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @IsEnum(ReviewCycleType) type?: ReviewCycleType;
  @Matches(DATE_REGEX, DATE_MSG) periodStart: string;
  @Matches(DATE_REGEX, DATE_MSG) periodEnd: string;
  /** 비우면 기본 양식 */
  @IsOptional() @IsUUID() templateId?: string | null;
  @IsOptional() @IsBoolean() peerEnabled?: boolean;
  @IsOptional() @IsBoolean() calibrationEnabled?: boolean;
  @IsOptional() @IsBoolean() showPeerTextWhenFew?: boolean;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) selfDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) peerDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) managerDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) calibrationDueDate?: string | null;
}

/** 작성 중(DRAFT)에는 모든 항목, 진행 중에는 이름·마감일·익명 설정만 */
export class UpdateCycleDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) name?: string;
  @IsOptional() @IsEnum(ReviewCycleType) type?: ReviewCycleType;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) periodStart?: string;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) periodEnd?: string;
  @IsOptional() @IsUUID() templateId?: string | null;
  @IsOptional() @IsBoolean() peerEnabled?: boolean;
  @IsOptional() @IsBoolean() calibrationEnabled?: boolean;
  @IsOptional() @IsBoolean() showPeerTextWhenFew?: boolean;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) selfDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) peerDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) managerDueDate?: string | null;
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) calibrationDueDate?: string | null;
}

export class GenerateParticipantsDto {
  /** 비우면 전 부서 */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) departmentIds?: string[];
  /** 비우면 재직(ACTIVE)·휴직(ON_LEAVE) 모두 */
  @IsOptional() @IsArray() @IsEnum(EmploymentStatus, { each: true }) employmentStatuses?: EmploymentStatus[];
}

export class AddParticipantDto {
  @IsUUID() userId: string;
}

export class SetReviewerDto {
  @IsOptional() @IsUUID() reviewerId: string | null;
}

export class RemindDto {
  /** 비우면 현재 단계의 모든 미제출자 */
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) participantIds?: string[];
}

export class CalibrateDto {
  @IsInt() @Min(1) @Max(5) finalRating: number;
  @IsString() @MinLength(2) @MaxLength(1000) reason: string;
}

// ───────────── 평가서 ─────────────
export class SaveReviewDto {
  @IsObject() answers: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(1) @Max(5) overallRating?: number | null;
  /** true 면 제출 (이후 수정 불가) */
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class NominatePeersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsUUID('all', { each: true }) peerIds: string[];
}

export class DecideNominationDto {
  @IsBoolean() approve: boolean;
}

export class AcknowledgeDto {
  @IsOptional() @IsString() @MaxLength(2000) comment?: string | null;
}

// ───────────── 상시 피드백 ─────────────
export class FeedbackQueryDto {
  @IsOptional() @IsIn(['received', 'given', 'public', 'team']) box?: 'received' | 'given' | 'public' | 'team';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class GiveFeedbackDto {
  @IsUUID() toId: string;
  @IsEnum(FeedbackKind) kind: FeedbackKind;
  @IsString() @MinLength(1) @MaxLength(2000) body: string;
  /** 피드백 요청에 대한 답이면 그 요청 */
  @IsOptional() @IsUUID() requestId?: string;
}

export class RequestFeedbackDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) recipientIds: string[];
  @IsOptional() @IsString() @MaxLength(1000) message?: string | null;
}

// ───────────── 1:1 ─────────────
export class OneOnOneQueryDto {
  @IsOptional() @IsUUID() partnerId?: string;
}

export class CreateOneOnOneDto {
  @IsUUID() partnerId: string;
  @Matches(DATE_REGEX, DATE_MSG) meetingDate: string;
  @IsOptional() @IsString() @MaxLength(10000) agenda?: string;
}

export class UpdateOneOnOneDto {
  @IsOptional() @Matches(DATE_REGEX, DATE_MSG) meetingDate?: string;
  @IsOptional() @IsString() @MaxLength(10000) agenda?: string;
  @IsOptional() @IsString() @MaxLength(20000) notes?: string;
}
