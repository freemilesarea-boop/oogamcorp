import { Module } from '@nestjs/common';
import { DocumentAccessService } from './document-access.service';
import { DocumentExtrasController } from './document-extras.controller';
import { DocumentLibraryService } from './document-library.service';
import { DocumentSyncService } from './document-sync.service';
import { PageEffectsService } from './page-effects.service';
import { DocumentSharingService } from './document-sharing.service';
import { DocumentVersionsService } from './document-versions.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

/** 문서(위키) — 페이지 트리, 자동 저장, 버전, 휴지통, 공유, 즐겨찾기·최근·백링크, API 기반 공동 편집 (별도 서버 방식은 src/collab.ts) */
@Module({
  controllers: [DocumentExtrasController, DocumentsController],
  providers: [DocumentsService, DocumentVersionsService, DocumentSharingService, DocumentAccessService, DocumentSyncService, DocumentLibraryService, PageEffectsService],
  exports: [DocumentAccessService],
})
export class DocumentsModule {}
