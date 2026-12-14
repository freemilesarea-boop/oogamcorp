import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { reqMeta } from '../../common/utils/request';
import { CommentQueryDto, CreateCommentDto, ResolveCommentDto, UpdateCommentDto } from './comments.dto';
import { CommentsService } from './comments.service';
import { ReactionDto } from '../documents/dto/document-share.dto';
import { ReactionsService } from './reactions.service';

/** 범용 댓글 API. 대상별 접근 판단은 서버(EntityAccessService)에서 수행 */
@ApiTags('Comments')
@RequirePermissions('workspace.access')
@Controller('comments')
export class CommentsController {
  constructor(
    private readonly comments: CommentsService,
    private readonly reactions: ReactionsService,
  ) {}

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: CommentQueryDto) {
    return this.comments.list(u, q);
  }

  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateCommentDto) {
    return this.comments.create(u, dto);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCommentDto) {
    return this.comments.update(u, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.comments.remove(u, id, reqMeta(req));
  }

  /** 이모지 반응 켜기/끄기 (댓글 대상 열람 권한) */
  @HttpCode(200)
  @Post(':id/reactions')
  react(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactionDto) {
    return this.reactions.toggle(u, 'COMMENT', id, dto.emoji);
  }

  @HttpCode(200)
  @Post(':id/resolve')
  resolve(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveCommentDto) {
    return this.comments.resolve(u, id, dto);
  }
}

@Module({ controllers: [CommentsController], providers: [CommentsService, ReactionsService], exports: [CommentsService, ReactionsService] })
export class CommentsModule {}
