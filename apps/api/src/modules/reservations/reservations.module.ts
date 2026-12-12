import { Module } from '@nestjs/common';
import { StorageModule } from '../../common/storage/storage.service';
import { BookingsService } from './bookings.service';
import { ReservationsCronService } from './reservations-cron.service';
import { ReservationsController, ReservationsCronController } from './reservations.controller';
import { ReservationResourcesService } from './resources.service';

/** 11단계: 회의실·장비 예약 (자원·예약 규칙·승인·반복 예약·이중 예약 방지·시작 전 알림) */
@Module({
  imports: [StorageModule],
  controllers: [ReservationsCronController, ReservationsController],
  providers: [ReservationResourcesService, BookingsService, ReservationsCronService],
})
export class ReservationsModule {}
