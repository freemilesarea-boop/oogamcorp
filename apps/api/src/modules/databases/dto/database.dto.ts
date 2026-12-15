import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { DbPropertyType, DbViewType } from '@prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

// ───────────── Databases ─────────────
export class DatabaseQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID() workspaceId?: string;
}

export class CreateDatabaseDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(16) icon?: string;
  /** 미지정 시 조직 기본 워크스페이스 */
  @IsOptional() @IsUUID() workspaceId?: string;
  /** 소속 문서 (문서 트리에서 그 문서 아래에 표시). 지정 시 워크스페이스는 문서를 따른다 */
  @IsOptional() @IsUUID() parentPageId?: string;
  /** 문서 본문 인라인 블록으로 만드는 데이터베이스 */
  @IsOptional() @IsBoolean() isInline?: boolean;
  /** 기본 제공 데이터베이스 템플릿 키 (GET /databases/builtin-templates) */
  @IsOptional() @IsString() @MaxLength(50) template?: string;
  /** 첫 보기 종류 (기본: 표) */
  @IsOptional() @IsEnum(DbViewType) viewType?: DbViewType;
}

export class UpdateDatabaseDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(16) icon?: string | null;
  /** 소속 문서 이동 (null 이면 독립 데이터베이스로) */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID() parentPageId?: string | null;
}

// ───────────── Properties ─────────────
export class CreatePropertyDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsEnum(DbPropertyType) type: DbPropertyType;
  /** 타입별 설정 (서버에서 타입별 스키마로 검증) */
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(0) position?: number;
}

export class UpdatePropertyDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsEnum(DbPropertyType) type?: DbPropertyType;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(0) position?: number;
}

export class ReorderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000) @IsUUID('all', { each: true }) orderedIds: string[];
}

/** 행 일괄 삭제·복원 */
export class RowIdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
}

// ───────────── Rows ─────────────
export class CreateRowDto {
  /** { [propertyId]: value } — 값은 속성 타입별 스키마로 서버 검증 */
  @IsOptional() @IsObject() cells?: Record<string, unknown>;
  @IsOptional() @IsNumber({ allowNaN: false, allowInfinity: false }) position?: number;
  /** 행 템플릿 (기본 속성 값 + 본문) */
  @IsOptional() @IsUUID() templateId?: string;
}

export class UpdateRowDto {
  @IsObject() cells: Record<string, unknown>;
}

export class RowQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  /** 보드/캘린더 뷰는 한 번에 더 많은 행을 필요로 하므로 최대 500 */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number = 50;
  /** 저장된 뷰의 필터/정렬(+개인 설정)을 적용 */
  @IsOptional() @IsUUID() viewId?: string;
  /** JSON 배열: [{ propertyId, operator, value? }] — 지정 시 뷰 필터를 대체 */
  @IsOptional() @IsString() @MaxLength(10_000) filters?: string;
  /** JSON 배열: [{ propertyId, direction }] — 지정 시 뷰 정렬을 대체 */
  @IsOptional() @IsString() @MaxLength(2_000) sorts?: string;
  @IsOptional() @IsIn(['and', 'or']) filterMode?: 'and' | 'or';
  /** SELECT / PERSON / CHECKBOX 속성 ID — 그룹별 개수 반환 */
  @IsOptional() @IsUUID() groupBy?: string;
  /** 제목(TITLE) 텍스트 검색 */
  @IsOptional() @IsString() @MaxLength(200) q?: string;
}

// ───────────── Views ─────────────
export class CreateViewDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsEnum(DbViewType) type: DbViewType;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  /** true 면 본인만 보는 개인 뷰 */
  @IsOptional() @IsBoolean() personal?: boolean;
  /** 문서 안 연결 보기 블록 ID — 지정 시 그 블록에서만 보이는 뷰 */
  @IsOptional() @IsUUID() blockId?: string;
}

export class ViewListQueryDto {
  /** 연결 보기 블록 ID (지정 시 그 블록의 뷰만) */
  @IsOptional() @IsUUID() blockId?: string;
}

// ───────────── Row templates ─────────────
export class CreateTemplateDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(16) icon?: string | null;
  /** { [propertyId]: value } — 행 생성과 같은 규칙으로 검증 */
  @IsOptional() @IsObject() cells?: Record<string, unknown>;
  /** 본문 (Tiptap JSON) */
  @IsOptional() @IsObject() content?: Record<string, unknown> | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateTemplateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(16) icon?: string | null;
  @IsOptional() @IsObject() cells?: Record<string, unknown>;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsObject() content?: Record<string, unknown> | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) position?: number;
}

export class UpdateViewDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsEnum(DbViewType) type?: DbViewType;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(0) position?: number;
}

export class ViewPreferenceDto {
  @IsObject() config: Record<string, unknown>;
}

// ───────────── CSV ─────────────
export class ExportQueryDto {
  @IsOptional() @IsUUID() viewId?: string;
}

export class ImportDto {
  /** JSON 본문으로 CSV 텍스트 전달 시 (multipart 의 file 필드 대신) */
  @IsOptional() @IsString() @MaxLength(5 * 1024 * 1024) csv?: string;
  /** 헤더에 없는 속성명을 TEXT 속성으로 생성 (multipart 에서는 'true'/'false' 문자열) */
  @IsOptional() @IsIn([true, false, 'true', 'false']) createMissing?: boolean | 'true' | 'false';
}
