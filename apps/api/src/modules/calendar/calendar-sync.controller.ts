import { Body, Controller, Delete, Get, Header, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { CalendarSyncService } from './calendar-sync.service';
import { AddExternalCalendarDto, ExternalRangeQueryDto, UpdateExternalCalendarDto } from './dto/calendar.dto';

/** 구글 캘린더 연동 (iCal 구독 주소 내보내기 + 비공개 iCal 주소 가져오기) — 모두 본인 것만 */
@ApiTags('Calendar')
@RequirePermissions('calendar.read')
@Controller('calendar')
export class CalendarSyncController {
  constructor(private readonly sync: CalendarSyncService) {}

  @Get('feed')
  feed(@CurrentUser() u: AuthContext) {
    return this.sync.getFeed(u);
  }

  /** 구독 주소 발급/재발급 (이전 주소는 즉시 무효) */
  @HttpCode(200)
  @Post('feed')
  rotate(@CurrentUser() u: AuthContext) {
    return this.sync.rotateFeed(u);
  }

  @Delete('feed')
  removeFeed(@CurrentUser() u: AuthContext) {
    return this.sync.deleteFeed(u);
  }

  @Get('external')
  list(@CurrentUser() u: AuthContext) {
    return this.sync.listExternal(u);
  }

  @Get('external/events')
  events(@CurrentUser() u: AuthContext, @Query() q: ExternalRangeQueryDto) {
    return this.sync.externalEvents(u, q.from, q.to);
  }

  @Post('external')
  add(@CurrentUser() u: AuthContext, @Body() dto: AddExternalCalendarDto) {
    return this.sync.addExternal(u, dto);
  }

  @Patch('external/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExternalCalendarDto) {
    return this.sync.updateExternal(u, id, dto);
  }

  @HttpCode(200)
  @Post('external/:id/refresh')
  refresh(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.sync.refreshExternal(u, id);
  }

  @Delete('external/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.sync.removeExternal(u, id);
  }
}

/** 구글 캘린더가 쿠키 없이 가져가는 공개 구독 주소. 주소 속 토큰이 곧 인증 */
@ApiTags('Calendar')
@Controller('calendar/feed')
export class CalendarFeedPublicController {
  constructor(private readonly sync: CalendarSyncService) {}

  @Public()
  @Get(':file')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Robots-Tag', 'noindex')
  file(@Param('file') file: string) {
    const m = /^([A-Za-z0-9_-]+)\.ics$/.exec(file);
    if (!m) throw new NotFoundException();
    return this.sync.renderFeed(m[1]);
  }
}
