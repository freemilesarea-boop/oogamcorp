import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { CreateMeetingDto, MeetingQueryDto, UpdateMeetingDto } from './meetings.dto';
import { MeetingsService } from './meetings.service';

@ApiTags('Meetings')
@RequirePermissions('meetings.write')
@Controller('meeting-notes')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: MeetingQueryDto) {
    return this.meetings.list(u, q);
  }

  @Get('event-candidates')
  candidates(@CurrentUser() u: AuthContext) {
    return this.meetings.eventCandidates(u);
  }

  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateMeetingDto) {
    return this.meetings.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.get(u, id);
  }

  @Put(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMeetingDto) {
    return this.meetings.update(u, id, dto);
  }

  @Post(':id/share')
  @HttpCode(200)
  share(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.share(u, id);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.remove(u, id);
  }

  /** 할 일 전부(아직 등록 안 한 것)를 업무로 등록 */
  @Post(':id/tasks')
  @HttpCode(200)
  createTasks(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.createTasks(u, id);
  }

  @Post(':id/action-items/:itemId/task')
  @HttpCode(200)
  createTask(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string) {
    return this.meetings.createTasks(u, id, itemId);
  }
}
