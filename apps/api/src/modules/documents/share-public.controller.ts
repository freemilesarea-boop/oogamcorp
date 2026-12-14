import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public, SkipCsrf } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { INLINE_TYPES, contentDisposition } from '../files/file-policy';
import { ShareUnlockDto } from './dto/document-share.dto';
import { SharePublicService } from './share-public.service';

/** 테스트 환경에서는 제한을 완화 (운영/개발은 IP 당 제한) */
const limit = (n: number) => () => (loadConfig().env === 'test' ? 10_000 : n);
/** 공개 보기 열람 증명 쿠키 (경로를 /s/<token> 으로 한정해 다른 링크·사내 화면에는 보내지 않는다) */
export const SHARE_ACCESS_COOKIE = 'oogam_share_access';

function noIndex(res: Response) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * 공개 웹 공유 (인증 없음, IP 당 요청 제한). 웹의 /s/[token] 서버 렌더링 화면이 호출한다.
 * 비밀번호 링크: POST unlock → 열람 증명 쿠키(HttpOnly, Path=/s/<token>) → 웹 서버가 X-Share-Access 헤더로 전달.
 */
@ApiTags('Public share')
@Public()
@Controller('share')
export class SharePublicController {
  constructor(private readonly share: SharePublicService) {}

  @Throttle({ default: { limit: limit(120), ttl: 60_000 } })
  @Get(':token')
  async view(@Param('token') token: string, @Headers('x-share-access') access: string | undefined, @Res({ passthrough: true }) res: Response) {
    noIndex(res);
    return this.share.view(token, undefined, access);
  }

  @Throttle({ default: { limit: limit(120), ttl: 60_000 } })
  @Get(':token/pages/:pageId')
  async subpage(@Param('token') token: string, @Param('pageId', ParseUUIDPipe) pageId: string, @Headers('x-share-access') access: string | undefined, @Res({ passthrough: true }) res: Response) {
    noIndex(res);
    return this.share.view(token, pageId, access);
  }

  /** 비밀번호 확인 (IP 당 분당 10회) */
  @SkipCsrf()
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  @HttpCode(200)
  @Post(':token/unlock')
  async unlock(@Param('token') token: string, @Body() dto: ShareUnlockDto, @Res({ passthrough: true }) res: Response) {
    noIndex(res);
    const r = await this.share.unlock(token, dto.password);
    const cfg = loadConfig();
    res.cookie(SHARE_ACCESS_COOKIE, r.access, { httpOnly: true, sameSite: 'lax', secure: cfg.cookie.secure, path: `/s/${r.token}`, maxAge: r.maxAge * 1000 });
    return { ok: true };
  }

  /** 공개 보기 안의 이미지·첨부 (링크·파일별 서명 URL) */
  @Throttle({ default: { limit: limit(300), ttl: 60_000 } })
  @Get(':token/files/:fileId')
  async file(@Param('token') token: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Query('e') e: string | undefined, @Query('s') s: string | undefined, @Res() res: Response) {
    const { file, stream } = await this.share.file(token, fileId, e, s);
    const inline = INLINE_TYPES.has(file.mime);
    res.setHeader('Content-Type', inline ? file.mime : 'application/octet-stream');
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', file.name));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  }
}
