import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ArticleImportService } from './article-import.service';

export class ArticleImportDto {
  @IsString()
  @MaxLength(2048)
  url!: string;
}

/** 기사 주소로 뉴스·인사이트 채우기 — 저장하지 않고 초안만 돌려준다 (공개 사이트 캐시 무효화 대상 아님) */
@ApiTags('CMS')
@RequirePermissions('cms.read', 'cms.write')
@Controller('cms/article-import')
export class CmsArticleImportController {
  constructor(private readonly articles: ArticleImportService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  run(@CurrentUser() u: AuthContext, @Body() dto: ArticleImportDto) {
    return this.articles.import(u, dto.url);
  }
}
