import { THUMB_WIDTHS, type ThumbWidth } from './file-thumbnail';
import { EntityType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

/** 파일을 연결할 대상 (선택). targetType 과 targetId 는 함께 지정해야 한다 */
export class UploadFileDto {
  @ValidateIf((o: UploadFileDto) => o.targetId !== undefined || o.targetType !== undefined) @IsEnum(EntityType) targetType?: EntityType;
  @ValidateIf((o: UploadFileDto) => o.targetId !== undefined || o.targetType !== undefined) @IsUUID() targetId?: string;
}

export class FileQueryDto extends PaginationQueryDto {
  @ValidateIf((o: FileQueryDto) => o.targetId !== undefined || o.targetType !== undefined) @IsEnum(EntityType) targetType?: EntityType;
  @ValidateIf((o: FileQueryDto) => o.targetId !== undefined || o.targetType !== undefined) @IsUUID() targetId?: string;
  @IsOptional() @IsIn(['true', 'false']) mine?: 'true' | 'false';
}

/** 대용량 직접 업로드 시작 */
export class InitUploadDto {
  @IsString() @MinLength(1) @MaxLength(300) name!: string;
  @Type(() => Number) @IsInt() @Min(1) size!: number;
  @IsString() @MinLength(3) @MaxLength(150) mimeType!: string;
  @ValidateIf((o: InitUploadDto) => o.targetId !== undefined || o.targetType !== undefined) @IsEnum(EntityType) targetType?: EntityType;
  @ValidateIf((o: InitUploadDto) => o.targetId !== undefined || o.targetType !== undefined) @IsUUID() targetId?: string;
}

export const DOWNLOAD_DISPOSITIONS = ['inline', 'attachment'] as const;
export class DownloadQueryDto {
  @IsOptional() @IsIn(DOWNLOAD_DISPOSITIONS) disposition?: (typeof DOWNLOAD_DISPOSITIONS)[number];
  /** '1': /url 에서 이미 집계한 내려받기 (중복 집계 방지) */
  @IsOptional() @IsIn(['1']) nocount?: '1';
}

export class ThumbQueryDto {
  /** 미리보기 폭(px): 480·960 = 메신저 말풍선(일반·고해상도 화면), 1600 = 이미지 뷰어 */
  @IsOptional() @IsIn(THUMB_WIDTHS) w?: ThumbWidth;
}

export class FileBatchQueryDto {
  /** 쉼표 구분 파일 ID (최대 100) */
  @IsString() @MaxLength(3800) ids!: string;
}

export const FILE_CATEGORIES = ['image', 'video', 'audio', 'pdf', 'document', 'archive', 'other'] as const;
/** 파일 모아보기: 문서(페이지) 트리 또는 워크스페이스 전체 */
export class FileLibraryQueryDto extends PaginationQueryDto {
  /** 지정 시 이 문서와 하위 문서의 파일 */
  @IsOptional() @IsUUID() pageId?: string;
  @IsOptional() @IsUUID() workspaceId?: string;
  @IsOptional() @IsIn(FILE_CATEGORIES) type?: (typeof FILE_CATEGORIES)[number];
  @IsOptional() @IsUUID() uploadedById?: string;
}
