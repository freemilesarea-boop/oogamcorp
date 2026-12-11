import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { CalendarResourcesService } from './calendar-resources.service';
import { CalendarService } from './calendar.service';
import { GoogleCalendarService } from './google/google-calendar.service';
import { CreateEventDto, CreateResourceDto, DeleteEventQueryDto, EventRangeQueryDto, RespondDto, UpdateEventDto, UpdateResourceDto } from './dto/calendar.dto';

@ApiTags('Calendar')
@RequirePermissions('calendar.read')
@Controller('calendar')
export class CalendarController {
  constructor(
    private readonly calendar: CalendarService,
    private readonly resources: CalendarResourcesService,
    private readonly google: GoogleCalendarService,
  ) {}

  /** 일정이 바뀌면 구글 캘린더를 연결한 사람들에게 보낸다 (응답 후 백그라운드) */
  private async thenPush<T>(u: AuthContext, p: Promise<T>): Promise<T> {
    const r = await p;
    this.google.schedulePush(u.organizationId);
    return r;
  }

  /** 회의실·장비 */
  @Get('resources')
  listResources(@CurrentUser() u: AuthContext, @Query('archived') archived?: string) {
    return this.resources.list(u, archived === 'true');
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Post('resources')
  createResource(@CurrentUser() u: AuthContext, @Body() dto: CreateResourceDto) {
    return this.resources.create(u, dto);
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Patch('resources/:id')
  updateResource(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateResourceDto) {
    return this.resources.update(u, id, dto);
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Post('resources/:id/archive')
  archiveResource(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.resources.archive(u, id, true);
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Post('resources/:id/restore')
  restoreResource(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.resources.archive(u, id, false);
  }

  /** 오늘 휴가·부재 */
  @Get('leave/today')
  leaveToday(@CurrentUser() u: AuthContext) {
    return this.calendar.leaveToday(u);
  }

  /** 기간 조회: 열람 가능한 일정 (+ include=tasks 시 업무 마감일, 읽기 전용) */
  @Get('events')
  range(@CurrentUser() u: AuthContext, @Query() q: EventRangeQueryDto) {
    return this.calendar.range(u, q);
  }

  @Get('invitations')
  invitations(@CurrentUser() u: AuthContext) {
    return this.calendar.invitations(u);
  }

  @Get('events/:id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.calendar.get(u, id);
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Post('events')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateEventDto) {
    return this.thenPush(u, this.calendar.create(u, dto));
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Patch('events/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEventDto) {
    return this.thenPush(u, this.calendar.update(u, id, dto));
  }

  @RequirePermissions('calendar.read', 'calendar.write')
  @Delete('events/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: DeleteEventQueryDto) {
    return this.thenPush(u, this.calendar.remove(u, id, q));
  }

  /** 참석 응답 (초대받은 사용자, calendar.read 만 필요) */
  @Post('events/:id/respond')
  respond(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RespondDto) {
    return this.thenPush(u, this.calendar.respond(u, id, dto));
  }
}
