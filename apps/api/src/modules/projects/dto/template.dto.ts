import { IsDateString, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class TemplateQueryDto {
  @IsOptional() @IsIn(['TASK', 'PROJECT']) kind?: 'TASK' | 'PROJECT';
}

export class SaveTemplateDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class ApplyTaskTemplateDto {
  @IsUUID() projectId: string;
  /** 기준일 (기본: 오늘). 시작일은 기준일, 마감일은 기준일 + 마감 오프셋 */
  @IsOptional() @IsDateString() baseDate?: string;
  @IsOptional() @IsUUID() milestoneId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(300) title?: string;
}

export class CreateProjectFromTemplateDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @Matches(/^[A-Z][A-Z0-9]{1,9}$/, { message: '키는 영문 대문자로 시작하는 2~10자여야 합니다.' }) key?: string;
  @IsDateString() startDate: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() managerId?: string;
}
