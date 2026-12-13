import { SurveyAnonymity, SurveyAudience, SurveyQuestionType, SurveyResultsVisibility } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class SurveyQueryDto extends PaginationQueryDto {
  /** open: 진행 중(예정 포함) · mine: 내가 만든 · closed: 마감 */
  @IsOptional() @IsIn(['open', 'mine', 'closed']) tab?: 'open' | 'mine' | 'closed';
}

export class QuestionOptionDto {
  @IsString() @MinLength(1) @MaxLength(300) label: string;
}

export class SurveyQuestionDto {
  @IsEnum(SurveyQuestionType) type: SurveyQuestionType;
  @IsString() @MinLength(1) @MaxLength(500) title: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsBoolean() required?: boolean;
  /** 척도형: 1–5 또는 0–10 */
  @IsOptional() @IsIn([0, 1]) scaleMin?: number | null;
  @IsOptional() @IsIn([5, 10]) scaleMax?: number | null;
  @IsOptional() @IsString() @MaxLength(50) scaleMinLabel?: string | null;
  @IsOptional() @IsString() @MaxLength(50) scaleMaxLabel?: string | null;
  @IsOptional() @IsBoolean() allowOther?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => QuestionOptionDto) options?: QuestionOptionDto[];
}

export class CreateSurveyDto {
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsEnum(SurveyAudience) audience?: SurveyAudience;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) audienceDeptIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) audienceUserIds?: string[];
  @IsOptional() @IsEnum(SurveyAnonymity) anonymity?: SurveyAnonymity;
  @IsOptional() @IsDateString() opensAt?: string | null;
  @IsOptional() @IsDateString() closesAt?: string | null;
  @IsOptional() @IsBoolean() allowEdit?: boolean;
  @IsOptional() @IsEnum(SurveyResultsVisibility) resultsVisibility?: SurveyResultsVisibility;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SurveyQuestionDto) questions: SurveyQuestionDto[];
}

/** 작성 중(DRAFT)에는 모든 항목, 진행 중(OPEN)에는 제목·설명·마감 시각만 바꿀 수 있다 */
export class UpdateSurveyDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsEnum(SurveyAudience) audience?: SurveyAudience;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) audienceDeptIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) audienceUserIds?: string[];
  @IsOptional() @IsEnum(SurveyAnonymity) anonymity?: SurveyAnonymity;
  @IsOptional() @IsDateString() opensAt?: string | null;
  @IsOptional() @IsDateString() closesAt?: string | null;
  @IsOptional() @IsBoolean() allowEdit?: boolean;
  @IsOptional() @IsEnum(SurveyResultsVisibility) resultsVisibility?: SurveyResultsVisibility;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SurveyQuestionDto) questions?: SurveyQuestionDto[];
}

export class AnswerDto {
  @IsUUID() questionId: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) optionIds?: string[];
  @IsOptional() @IsString() @MaxLength(1000) otherText?: string | null;
  @IsOptional() @IsString() @MaxLength(10_000) text?: string | null;
  @IsOptional() @IsInt() @Min(-1000) @Max(1000) number?: number | null;
  @IsOptional() @IsString() @MaxLength(10) date?: string | null;
}

export class SubmitResponseDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AnswerDto) answers: AnswerDto[];
}

/** 공지에 붙이는 빠른 투표 (한 문항) */
export class CreatePollDto {
  @IsUUID() announcementId: string;
  @IsString() @MinLength(1) @MaxLength(200) question: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(20) @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(300, { each: true }) options: string[];
  @IsOptional() @IsBoolean() multiple?: boolean;
  @IsOptional() @IsEnum(SurveyAnonymity) anonymity?: SurveyAnonymity;
  @IsOptional() @IsEnum(SurveyResultsVisibility) resultsVisibility?: SurveyResultsVisibility;
  @IsOptional() @IsDateString() closesAt?: string | null;
}

export class PollQueryDto {
  @IsUUID() announcementId: string;
}

export class ExportQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}
