import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { RequirePermissions } from '../../common/auth/decorators';
import { LinkPreviewService } from './link-preview.service';

export class LinkPreviewQueryDto {
  @IsString()
  @MaxLength(2048)
  url!: string;
}

/**
 * 문서 웹 북마크용 링크 미리보기 (og:title·description·image).
 * 서버가 대신 가져오므로 SSRF 방어: http(s)만, 사설·루프백·링크로컬 주소 차단(DNS 조회 후 검사·리다이렉트마다 재검사),
 * 5초 제한, 최대 1MB, 리다이렉트 3회.
 */
@ApiTags('Documents')
@RequirePermissions('docs.read')
@Controller('link-preview')
export class LinkPreviewController {
  constructor(private readonly previews: LinkPreviewService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  get(@Query() q: LinkPreviewQueryDto) {
    return this.previews.preview(q.url);
  }
}
