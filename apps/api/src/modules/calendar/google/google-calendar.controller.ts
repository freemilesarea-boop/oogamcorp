import { Controller, Delete, Get, Headers, HttpCode, NotFoundException, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../../common/auth/decorators';
import { loadConfig } from '../../../config/configuration';
import { GoogleCalendarService } from './google-calendar.service';
import { CronJob } from '../../monitoring/cron-job.decorator';

const NONCE_COOKIE = 'oogam_gcal_state';
const CALLBACK_PATH = '/api/v1/calendar/google/callback';

/** 이 요청이 들어온 주소 기준의 콜백 URL (구글 콘솔에 등록된 주소와 같아야 구글이 받아 준다) */
function redirectUri(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  return `${proto}://${host}${CALLBACK_PATH}`;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@ApiTags('Calendar')
@RequirePermissions('calendar.read')
@Controller('calendar/google')
export class GoogleCalendarController {
  constructor(private readonly google: GoogleCalendarService) {}

  @Get('status')
  status(@CurrentUser() u: AuthContext) {
    return this.google.status(u);
  }

  /** 구글 동의 화면 주소. 브라우저에 1회용 값을 쿠키로 묶어 다른 브라우저에서 콜백을 쓰지 못하게 한다 */
  @Post('connect')
  @HttpCode(200)
  connect(@CurrentUser() u: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { url, nonce } = this.google.connectUrl(u, redirectUri(req));
    res.cookie(NONCE_COOKIE, nonce, { httpOnly: true, secure: loadConfig().cookie.secure, sameSite: 'lax', path: '/api/v1/calendar/google', maxAge: 10 * 60_000 });
    return { url };
  }

  /** 구글 동의 후 돌아오는 곳 (로그인 세션 필요) */
  @Get('callback')
  async callback(
    @CurrentUser() u: AuthContext,
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    const nonce = (req.cookies as Record<string, string> | undefined)?.[NONCE_COOKIE];
    res.clearCookie(NONCE_COOKIE, { path: '/api/v1/calendar/google' });
    if (error || !code || !state) return res.redirect(302, '/admin/calendar?google=cancelled');
    try {
      await this.google.completeConnect(u, code.slice(0, 1000), state.slice(0, 2000), nonce, redirectUri(req));
      return res.redirect(302, '/admin/calendar?google=connected');
    } catch {
      return res.redirect(302, '/admin/calendar?google=error');
    }
  }

  @Post('sync')
  @HttpCode(200)
  sync(@CurrentUser() u: AuthContext, @Query('force') force?: string) {
    return this.google.syncNow(u, force === 'true');
  }

  @Delete()
  disconnect(@CurrentUser() u: AuthContext) {
    return this.google.disconnect(u);
  }

  /** Vercel Cron (CRON_SECRET 이 있을 때만). 연결된 모든 사용자 동기화 */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('calendar.google')
  @Get('cron')
  async cron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.google.syncAll();
  }
}
