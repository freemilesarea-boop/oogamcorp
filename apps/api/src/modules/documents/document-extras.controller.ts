import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { DocumentLibraryService } from './document-library.service';
import { DocumentSyncService } from './document-sync.service';
import { FavoriteOrderDto, SyncPullQueryDto, SyncPushDto } from './dto/document.dto';

/**
 * 문서 부가 기능: 즐겨찾기·최근 본 문서·백링크, 공동 편집 동기화.
 * (DocumentsController 의 ':id' 경로보다 먼저 등록해야 'favorites'·'recent' 가 문서 id 로 해석되지 않는다)
 */
@ApiTags('Documents')
@RequirePermissions('docs.read')
@Controller('documents')
export class DocumentExtrasController {
  constructor(
    private readonly library: DocumentLibraryService,
    private readonly sync: DocumentSyncService,
  ) {}

  @Get('favorites')
  favorites(@CurrentUser() u: AuthContext) {
    return this.library.favorites(u);
  }

  @HttpCode(200)
  @Post('favorites/order')
  reorder(@CurrentUser() u: AuthContext, @Body() dto: FavoriteOrderDto) {
    return this.library.reorderFavorites(u, dto.pageIds);
  }

  @Get('recent')
  recent(@CurrentUser() u: AuthContext) {
    return this.library.recent(u);
  }

  @Put(':id/favorite')
  addFavorite(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.addFavorite(u, id);
  }

  @Delete(':id/favorite')
  removeFavorite(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.removeFavorite(u, id);
  }

  @Get(':id/backlinks')
  backlinks(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.backlinks(u, id);
  }

  // ───── 공동 편집 동기화 ─────

  @Get(':id/sync')
  open(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.sync.open(u, id);
  }

  @Get(':id/sync/updates')
  pull(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: SyncPullQueryDto) {
    return this.sync.pull(u, id, q.since);
  }

  @RequirePermissions('docs.read', 'docs.write')
  @HttpCode(200)
  @Post(':id/sync')
  push(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SyncPushDto) {
    return this.sync.push(u, id, dto.update);
  }
}
