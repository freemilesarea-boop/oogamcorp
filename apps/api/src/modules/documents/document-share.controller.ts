import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { reqMeta } from '../../common/utils/request';
import { ReactionsService } from '../comments/reactions.service';
import { contentDisposition } from '../files/file-policy';
import { DocumentExportService } from './document-export.service';
import { DocumentPageOptionsService } from './document-page-options.service';
import { DocumentPublicLinkService } from './document-public-link.service';
import { ExportQueryDto, PageOptionsDto, PublicLinkDto, ReactionDto } from './dto/document-share.dto';

/**
 * 13단계 문서 공유·내보내기·협업 부가 기능:
 * 공개 웹 링크 관리, 페이지 옵션(전체 너비·작은 글씨·잠금), 페이지 정보, 내보내기(md/html/zip/인쇄), 문서 이모지 반응.
 */
@ApiTags('Documents')
@RequirePermissions('docs.read')
@Controller('documents')
export class DocumentShareController {
  constructor(
    private readonly links: DocumentPublicLinkService,
    private readonly options: DocumentPageOptionsService,
    private readonly exporter: DocumentExportService,
    private readonly reactions: ReactionsService,
  ) {}

  // ───── 공개 웹 링크 ─────

  @Get(':id/public-link')
  getLink(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.get(u, id);
  }

  /** 웹에 공개 / 설정 변경 (편집 권한 + docs.share_public) */
  @RequirePermissions('docs.read', 'docs.write', 'docs.share_public')
  @Put(':id/public-link')
  upsertLink(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublicLinkDto, @Req() req: Request) {
    return this.links.upsert(u, id, dto, reqMeta(req));
  }

  /** 공개 중지 (편집 권한) — 즉시 404 */
  @RequirePermissions('docs.read', 'docs.write')
  @Delete(':id/public-link')
  revokeLink(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.links.revoke(u, id, reqMeta(req));
  }

  // ───── 페이지 옵션 / 정보 ─────

  @RequirePermissions('docs.read', 'docs.write')
  @Patch(':id/options')
  setOptions(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PageOptionsDto, @Req() req: Request) {
    return this.options.setOptions(u, id, dto, reqMeta(req));
  }

  @Get(':id/info')
  info(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.options.info(u, id);
  }

  // ───── 내보내기 ─────

  /** 인쇄(PDF 저장) 화면용 렌더링 결과 */
  @Get(':id/export/print')
  print(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.exporter.print(u, id, reqMeta(req));
  }

  /** Markdown / HTML 파일, 또는 하위 문서·첨부를 포함한 zip */
  @Get(':id/export')
  async export(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ExportQueryDto, @Req() req: Request, @Res() res: Response) {
    const r = await this.exporter.export(u, id, q.format, q.subpages === '1' || q.subpages === 'true', reqMeta(req));
    res.setHeader('Content-Type', r.contentType);
    res.setHeader('Content-Length', String(r.body.length));
    res.setHeader('Content-Disposition', contentDisposition('attachment', r.filename));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.end(r.body);
  }

  // ───── 문서 이모지 반응 ─────

  @Get(':id/reactions')
  listReactions(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reactions.list(u, 'PAGE', id);
  }

  @HttpCode(200)
  @Post(':id/reactions')
  react(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactionDto) {
    return this.reactions.toggle(u, 'PAGE', id, dto.emoji);
  }
}
