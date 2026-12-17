import {
  Body, Controller, Delete, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UnauthorizedException, UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { contentDisposition } from './file-policy';
import { FileLibraryService } from './file-library.service';
import { DownloadQueryDto, FileBatchQueryDto, FileLibraryQueryDto, FileQueryDto, InitUploadDto, ThumbQueryDto, UploadFileDto } from './files.dto';
import { FilesService } from './files.service';
import { LargeUploadService } from './large-upload.service';
import { SingleFileUploadInterceptor } from './upload.interceptor';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Range 헤더 해석 (단일 구간만). 형식이 틀리면 null(전체), 범위를 벗어나면 'invalid' */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

/** 미완료 직접 업로드 정리 Cron — 클래스 단위 권한(files.read)이 적용되지 않도록 별도 컨트롤러 (FilesController 보다 먼저 등록: files/:id 와 충돌 방지) */
@ApiTags('Files')
@Controller('files')
export class FilesCronController {
  constructor(private readonly uploads: LargeUploadService) {}

  /** Vercel Cron: 매일 04:40 KST, 만료된 미완료 업로드 오브젝트 삭제 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('files.cleanup')
  @Get('cron')
  async cron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.uploads.cleanup();
  }
}

@ApiTags('Files')
@RequirePermissions('files.read')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly uploads: LargeUploadService,
    private readonly library: FileLibraryService,
  ) {}

  @RequirePermissions('files.read', 'files.write')
  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SingleFileUploadInterceptor)
  upload(@CurrentUser() u: AuthContext, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: UploadFileDto) {
    return this.files.upload(u, file, dto);
  }

  // ── 대용량 직접 업로드 (13단계) ──
  /** 업로드 시작: 권한·크기·형식 확인 후 스토리지 서명 업로드 대상 발급 */
  @RequirePermissions('files.read', 'files.write')
  @Post('uploads')
  initUpload(@CurrentUser() u: AuthContext, @Body() dto: InitUploadDto) {
    return this.uploads.init(u, dto);
  }

  /** local 드라이버 전용 직접 업로드 수신 (본문 = 파일 바이트) */
  @RequirePermissions('files.read', 'files.write')
  @Put('uploads/:id/content')
  uploadContent(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.uploads.receiveLocal(u, id, req);
  }

  /** 업로드 완료: 오브젝트·크기·내용 서명·악성코드 검사 후 파일 등록 */
  @RequirePermissions('files.read', 'files.write')
  @Post('uploads/:id/complete')
  completeUpload(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.uploads.complete(u, id);
  }

  @RequirePermissions('files.read', 'files.write')
  @Delete('uploads/:id')
  abortUpload(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.uploads.abort(u, id);
  }

  /** 파일 모아보기 (문서 트리 / 워크스페이스) */
  @Get('library')
  libraryList(@CurrentUser() u: AuthContext, @Query() q: FileLibraryQueryDto) {
    return this.library.library(u, q);
  }

  /** 편집기 블록용 일괄 상태 */
  @Get('batch')
  batch(@CurrentUser() u: AuthContext, @Query() q: FileBatchQueryDto) {
    return this.library.batch(u, q.ids);
  }

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: FileQueryDto) {
    return this.files.list(u, q);
  }

  @Get(':id')
  meta(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.meta(u, id);
  }

  /** 짧은 수명의 다운로드 주소 (일괄 ZIP 내려받기 등 클라이언트가 직접 받을 때) */
  @Get(':id/url')
  async url(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: DownloadQueryDto) {
    const t = await this.files.downloadTarget(u, id, q.disposition);
    // local: API 직접 스트리밍 주소 (이미 집계했으므로 nocount)
    const fallback = `/api/v1/files/${id}/download?disposition=${t.attachment ? 'attachment' : 'inline'}&nocount=1`;
    return { url: t.url ?? fallback, expiresAt: t.expiresAt, name: t.file.originalName, size: t.file.size, mime: t.type };
  }

  /**
   * 이미지 미리보기 (WebP, 원본보다 훨씬 작음). 권한 확인은 다운로드와 같다.
   * 파일 내용은 ID 별로 바뀌지 않으므로 브라우저가 오래 캐시한다 → 다시 열 때 즉시 표시.
   * 썸네일을 만들 수 없는 형식(GIF 등)이면 원본 보기로 보낸다.
   */
  @Get(':id/thumb')
  async thumb(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ThumbQueryDto, @Res() res: Response) {
    const r = await this.files.thumbnail(u, id, q.w ?? '480');
    if (!r) {
      res.setHeader('Cache-Control', 'private, no-store');
      return res.redirect(302, `/api/v1/files/${id}/download?disposition=inline`);
    }
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', String(r.data.length));
    res.setHeader('Content-Disposition', contentDisposition('inline', r.file.originalName.replace(/\.[^.]*$/, '') + '.webp'));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.end(r.data);
  }

  /**
   * 다운로드/보기 — 요청마다 서버가 접근 권한을 확인한다.
   * 서명 URL 드라이버는 302 리디렉션(동영상 Range 요청은 스토리지가 직접 처리), local 은 직접 스트리밍(Range 지원).
   */
  @Get(':id/download')
  async download(
    @CurrentUser() u: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: DownloadQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // nocount=1: /url 에서 이미 센 내려받기 (중복 집계 방지)
    const t = await this.files.downloadTarget(u, id, q.disposition, { count: q.nocount !== '1' });
    if (t.url) {
      res.setHeader('Cache-Control', t.attachment ? 'private, no-store' : `private, max-age=${Math.min(60, Math.floor(loadConfig().storage.signedUrlTtlSec / 2))}`);
      res.setHeader('Referrer-Policy', 'no-referrer');
      return res.redirect(302, t.url);
    }
    const { file, type, attachment } = t;
    const range = parseRange(req.headers.range, file.size);
    if (range === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${file.size}`);
      return res.end();
    }
    const { stream } = await this.files.open(u, id, range ?? undefined, file);
    // Content-Type 은 클라이언트 선언값이 아니라 업로드 시 판별한 실제 형식을 사용
    res.setHeader('Content-Type', type);
    res.setHeader('Accept-Ranges', 'bytes');
    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
    } else {
      res.setHeader('Content-Length', String(file.size));
    }
    res.setHeader('Content-Disposition', contentDisposition(attachment ? 'attachment' : 'inline', file.originalName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (type === 'application/pdf' && !attachment) {
      // 브라우저 내장 PDF 뷰어는 sandbox CSP 에서 동작하지 않는다 → 같은 출처 iframe 에서만 표시 허용
      // (업로드 시 자바스크립트·실행·첨부가 든 PDF 는 거부됨)
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    } else if (attachment) {
      // 내려받기는 렌더링되지 않는다. (sandbox CSP 가 있으면 Chrome 이 파일 이름을 무시하고 "download" 로 저장한다)
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    } else {
      // 업로드 콘텐츠는 어떤 경우에도 스크립트 실행·외부 리소스 로드를 허용하지 않는다
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  }

  /** 악성코드 재검사 (엔진 오류로 다운로드가 차단된 파일). 업로더 본인 또는 settings.manage */
  @RequirePermissions('files.read', 'files.write')
  @Post(':id/rescan')
  rescan(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.rescan(u, id);
  }

  @RequirePermissions('files.read', 'files.write')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.remove(u, id);
  }
}
