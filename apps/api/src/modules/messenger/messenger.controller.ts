import { Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ProjectsModule } from '../projects/projects.module';
import {
  AddMembersDto, CreateRoomDto, EditMessageDto, MessageToTaskDto, MessagesQueryDto, OpenDmDto, PresenceDto, PresenceQueryDto,
  ReactionDto, SearchQueryDto, SendMessageDto, UpdateMyMembershipDto, UpdateRoomDto,
} from './messenger.dto';
import { MessengerService } from './messenger.service';

/**
 * 사내 메신저. 모든 요청은 서버에서 로그인·대화방 참여 여부를 확인한다.
 * DM·그룹·알림함은 참여자만 볼 수 있으며, 관리자용 열람 API 는 존재하지 않는다.
 */
@ApiTags('Messenger')
@RequirePermissions('workspace.access')
@Controller('messenger')
export class MessengerController {
  constructor(private readonly svc: MessengerService) {}

  @Get('realtime')
  realtime(@CurrentUser() u: AuthContext) {
    return this.svc.realtimeConfig(u);
  }

  @Get('rooms')
  rooms(@CurrentUser() u: AuthContext) {
    return this.svc.listRooms(u);
  }

  @Get('unread')
  unread(@CurrentUser() u: AuthContext) {
    return this.svc.unreadSummary(u);
  }

  @Get('channels/browse')
  browse(@CurrentUser() u: AuthContext) {
    return this.svc.browseChannels(u);
  }

  @Post('rooms')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateRoomDto) {
    return this.svc.createRoom(u, dto);
  }

  @Post('dm')
  dm(@CurrentUser() u: AuthContext, @Body() dto: OpenDmDto) {
    return this.svc.openDm(u, dto.userId);
  }

  @Get('rooms/:id')
  room(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getRoom(u, id);
  }

  @Patch('rooms/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoomDto) {
    return this.svc.updateRoom(u, id, dto);
  }

  @Post('rooms/:id/join')
  join(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.join(u, id);
  }

  @Post('rooms/:id/leave')
  leave(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.leave(u, id);
  }

  @Post('rooms/:id/members')
  addMembers(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddMembersDto) {
    return this.svc.addMembers(u, id, dto);
  }

  @Delete('rooms/:id/members/:userId')
  removeMember(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.svc.removeMember(u, id, userId);
  }

  @Patch('rooms/:id/me')
  me(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMyMembershipDto) {
    return this.svc.updateMyMembership(u, id, dto);
  }

  @Post('rooms/:id/read')
  read(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.markRead(u, id);
  }

  @Get('rooms/:id/messages')
  messages(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: MessagesQueryDto) {
    return this.svc.listMessages(u, id, q);
  }

  @Post('rooms/:id/messages')
  send(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto) {
    return this.svc.send(u, id, dto);
  }

  @Get('rooms/:id/pins')
  pins(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.pins(u, id);
  }

  @Get('messages/:id/thread')
  thread(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.thread(u, id);
  }

  @Patch('messages/:id')
  edit(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EditMessageDto) {
    return this.svc.edit(u, id, dto);
  }

  @Delete('messages/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }

  @Post('messages/:id/reactions')
  react(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactionDto) {
    return this.svc.toggleReaction(u, id, dto.emoji);
  }

  @Post('messages/:id/pin')
  pin(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setPinned(u, id, true);
  }

  @Delete('messages/:id/pin')
  unpin(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setPinned(u, id, false);
  }

  @Post('messages/:id/task')
  toTask(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageToTaskDto) {
    return this.svc.messageToTask(u, id, dto);
  }

  @Get('search')
  search(@CurrentUser() u: AuthContext, @Query() q: SearchQueryDto) {
    return this.svc.search(u, q.q, q.roomId);
  }

  @Post('presence')
  heartbeat(@CurrentUser() u: AuthContext, @Body() dto: PresenceDto) {
    return this.svc.heartbeat(u, !!dto.away);
  }

  @Get('presence')
  presence(@CurrentUser() u: AuthContext, @Query() q: PresenceQueryDto) {
    return this.svc.presence(u, q.ids.split(','));
  }
}

@Module({ imports: [ProjectsModule], controllers: [MessengerController], providers: [MessengerService], exports: [MessengerService] })
export class MessengerModule {}
