import { Module } from '@nestjs/common';
import { AssetCronService } from './asset-cron.service';
import { AssetIoService } from './asset-io.service';
import { AssetWorkflowService } from './asset-workflow.service';
import { AssetsController, AssetsCronController, MyAssetsController } from './assets.controller';
import { AssetsRepository } from './assets.repository';
import { AssetsService } from './assets.service';

/**
 * 11단계: 비품·자산 관리 (분류·자산 번호·지급/반납/이관·분실/폐기·점검 기록·만료 알림·CSV 가져오기/내보내기·QR 라벨·감가상각).
 * 구입가·감가상각은 재무 정보라 백오피스(NEXT_PUBLIC_BACKOFFICE_ENABLED=1) 배포에서만 올린다.
 * 컨트롤러 순서: 크론·내 자산(고정 경로)을 assets/:id 보다 먼저 등록한다.
 */
@Module({
  controllers: [AssetsCronController, MyAssetsController, AssetsController],
  providers: [AssetsRepository, AssetsService, AssetWorkflowService, AssetIoService, AssetCronService],
})
export class AssetsModule {}
