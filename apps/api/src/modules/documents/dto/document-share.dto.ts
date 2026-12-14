import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

/** 공개 웹 링크 켜기·설정 변경 */
export class PublicLinkDto {
  @IsOptional() @IsBoolean() includeSubpages?: boolean;
  /** null 이면 만료 없음 */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() expiresAt?: string | null;
  /** null·빈 문자열이면 비밀번호 제거 */
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsString() @MinLength(4) @MaxLength(100) password?: string | null;
}

export class ShareUnlockDto {
  @IsString() @MinLength(1) @MaxLength(100) password: string;
}

/** 페이지 옵션: 전체 너비 · 작은 글씨 · 잠금 */
export class PageOptionsDto {
  @IsOptional() @IsBoolean() fullWidth?: boolean;
  @IsOptional() @IsBoolean() smallText?: boolean;
  @IsOptional() @IsBoolean() locked?: boolean;
}

export class ExportQueryDto {
  @IsIn(['md', 'html', 'zip']) format: 'md' | 'html' | 'zip';
  /** zip: 하위 문서 포함 ('1' | 'true') */
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) subpages?: string;
}

export class ReactionDto {
  /** 이모지 1개 (최대 16자) */
  @IsString() @MinLength(1) @MaxLength(16) emoji: string;
}
