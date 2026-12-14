import { Module } from '@nestjs/common';
import { MalwareScanner } from '../../common/storage/malware-scanner';
import { StorageModule } from '../../common/storage/storage.service';
import { DocumentsModule } from '../documents/documents.module';
import { FileLibraryService } from './file-library.service';
import { FilesController, FilesCronController } from './files.controller';
import { FilesService } from './files.service';
import { LargeUploadService } from './large-upload.service';

/** 파일 업로드/다운로드 (local / S3 / Supabase). 다운로드마다 접근 권한을 확인한다. 대용량은 스토리지 직접 업로드(서명 URL) */
@Module({
  imports: [StorageModule, DocumentsModule],
  // 크론 컨트롤러를 먼저 등록해야 GET files/cron 이 files/:id 보다 먼저 매칭된다
  controllers: [FilesCronController, FilesController],
  providers: [FilesService, MalwareScanner, LargeUploadService, FileLibraryService],
  exports: [FilesService],
})
export class FilesModule {}
