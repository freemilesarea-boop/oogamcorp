import { Module } from '@nestjs/common';
import { StorageModule } from '../../common/storage/storage.service';
import { CommentsModule } from '../comments/comments.module';
import { DocumentExportService } from './document-export.service';
import { DocumentPageOptionsService } from './document-page-options.service';
import { DocumentPublicLinkService } from './document-public-link.service';
import { DocumentShareController } from './document-share.controller';
import { SharePublicController } from './share-public.controller';
import { SharePublicService } from './share-public.service';
import { DocumentAccessService } from './document-access.service';
import { DocumentExtrasController } from './document-extras.controller';
import { DocumentLibraryService } from './document-library.service';
import { DocumentSyncService } from './document-sync.service';
import { PageEffectsService } from './page-effects.service';
import { DocumentSharingService } from './document-sharing.service';
import { DocumentVersionsService } from './document-versions.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { SyncedBlocksController, SyncedBlocksService } from './synced-blocks';
import { PageRemindersController, PageRemindersCronController, PageRemindersService } from './page-reminders';

/** 문서(위키) — 페이지 트리, 자동 저장, 버전, 휴지통, 공유, 즐겨찾기·최근·백링크, API 기반 공동 편집 (별도 서버 방식은 src/collab.ts) */
@Module({
  // 13단계: 공개 웹 공유·내보내기·페이지 옵션·반응 (StorageModule: 공개 보기/내보내기 첨부, CommentsModule: 반응)
  imports: [StorageModule, CommentsModule],
  controllers: [PageRemindersCronController, PageRemindersController, SyncedBlocksController, DocumentExtrasController, DocumentShareController, SharePublicController, DocumentsController],
  providers: [DocumentsService, DocumentVersionsService, DocumentSharingService, DocumentAccessService, DocumentSyncService, DocumentLibraryService, PageEffectsService,
    DocumentPublicLinkService, DocumentPageOptionsService, DocumentExportService, SharePublicService, SyncedBlocksService, PageRemindersService],
  exports: [DocumentAccessService],
})
export class DocumentsModule {}
