import { Body, Controller, Delete, Get, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NotificationType, Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDefined, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUrl, IsUUID, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { timingSafeEqual } from 'node:crypto';
import { PushService } from '../../common/notify/push.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public } from '../../common/auth/decorators';
import { PaginationQueryDto, pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { DigestService } from './digest.service';
import { NotificationPreferencesService } from './notification-preferences.service';
import { CronJob } from '../monitoring/cron-job.decorator';

/** 쉼표로 구분한 목록 쿼리 → 배열 (?types=A,B 또는 ?types=A&types=B) */
const csv = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export class NotificationQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(['true', 'false']) unread?: 'true' | 'false';
  @IsOptional() @IsEnum(NotificationType) type?: NotificationType;
  /** 여러 종류 (쉼표 구분) — 분류 탭(업무·결재·공지)용 */
  @IsOptional() @Transform(csv) @IsArray() @ArrayMaxSize(50) @IsEnum(NotificationType, { each: true }) types?: NotificationType[];
  /** 제외할 종류 (쉼표 구분) — '시스템' 탭: 다른 분류에 속하지 않는 모든 종류 */
  @IsOptional() @Transform(csv) @IsArray() @ArrayMaxSize(50) @IsEnum(NotificationType, { each: true }) excludeTypes?: NotificationType[];
}

export class BulkIdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
}

export class UpdateNotificationPreferenceDto {
  @IsOptional() @IsBoolean() digestEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(23) digestHour?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsEnum(NotificationType, { each: true }) pushMutedTypes?: NotificationType[];
  @IsOptional() @IsBoolean() emailEnabled?: boolean;
}

class PushKeysDto {
  @IsString() @MaxLength(200) p256dh!: string;
  @IsString() @MaxLength(100) auth!: string;
}
export class PushSubscribeDto {
  @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(1000) endpoint!: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PushKeysDto) keys!: PushKeysDto;
}
export class PushUnsubscribeDto {
  @IsString() @MaxLength(1000) endpoint!: string;
}

const select = {
  id: true, type: true, title: true, body: true, link: true, entityType: true, entityId: true, readAt: true, createdAt: true,
} satisfies Prisma.NotificationSelect;

/** 인앱 알림: 본인 알림만 조회/변경 가능 (userId + organizationId 로 항상 제한) */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  private own(auth: AuthContext): Prisma.NotificationWhereInput {
    return { userId: auth.userId, organizationId: auth.organizationId };
  }

  async list(auth: AuthContext, q: NotificationQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const where: Prisma.NotificationWhereInput = {
      ...this.own(auth),
      ...(q.unread === 'true' ? { readAt: null } : {}),
      ...(q.type || q.types?.length || q.excludeTypes?.length
        ? {
            type: {
              ...(q.type || q.types?.length ? { in: [...new Set([...(q.type ? [q.type] : []), ...(q.types ?? [])])] } : {}),
              ...(q.excludeTypes?.length ? { notIn: q.excludeTypes } : {}),
            },
          }
        : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, select, orderBy: { createdAt: q.order === 'asc' ? 'asc' : 'desc' }, skip, take }),
      this.prisma.notification.count({ where }),
    ]);
    return paginated(items, total, page, pageSize);
  }

  async unreadCount(auth: AuthContext) {
    return { count: await this.prisma.notification.count({ where: { ...this.own(auth), readAt: null } }) };
  }

  async markRead(auth: AuthContext, id: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, ...this.own(auth) }, select: { id: true, readAt: true } });
    if (!n) throw new NotFoundException('알림을 찾을 수 없습니다.');
    if (!n.readAt) await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return { ok: true };
  }

  async readAll(auth: AuthContext) {
    const r = await this.prisma.notification.updateMany({ where: { ...this.own(auth), readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }

  /** 선택한 알림 읽음 처리 — 본인 알림만 반영되고 다른 사람의 id 는 무시된다 */
  async bulkRead(auth: AuthContext, ids: string[]) {
    const r = await this.prisma.notification.updateMany({ where: { ...this.own(auth), id: { in: ids }, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }

  /** 선택한 알림 삭제 — 본인 알림만 삭제되고 다른 사람의 id 는 무시된다 */
  async bulkDelete(auth: AuthContext, ids: string[]) {
    const r = await this.prisma.notification.deleteMany({ where: { ...this.own(auth), id: { in: ids } } });
    return { deleted: r.count };
  }

  /** 읽은 알림 모두 삭제 */
  async deleteRead(auth: AuthContext) {
    const r = await this.prisma.notification.deleteMany({ where: { ...this.own(auth), readAt: { not: null } } });
    return { deleted: r.count };
  }

  async remove(auth: AuthContext, id: string) {
    const r = await this.prisma.notification.deleteMany({ where: { id, ...this.own(auth) } });
    if (!r.count) throw new NotFoundException('알림을 찾을 수 없습니다.');
    return { ok: true };
  }
}

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly push: PushService,
    private readonly prefs: NotificationPreferencesService,
    private readonly digest: DigestService,
  ) {}

  /** 내 알림 설정 (행이 없으면 기본값) */
  @Get('preferences')
  getPreferences(@CurrentUser() u: AuthContext) {
    return this.prefs.get(u);
  }

  @Put('preferences')
  updatePreferences(@CurrentUser() u: AuthContext, @Body() dto: UpdateNotificationPreferenceDto) {
    return this.prefs.update(u, dto);
  }

  /** Vercel Cron: 아침 업무 요약 알림 (CRON_SECRET 필요, 한국 날짜 기준 사용자당 하루 1번) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록 + 모니터링 데이터 보관 기간 정리
  @CronJob('notifications.digest', { retention: true })
  @Get('digest/cron')
  async digestCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.digest.run();
  }

  /** 웹 푸시 공개키 (VAPID). 미설정 배포는 enabled=false */
  @Get('push/key')
  pushKey() {
    return this.push.publicKey();
  }

  @Get('push/status')
  async pushStatus(@CurrentUser() u: AuthContext) {
    return { ...this.push.publicKey(), devices: await this.push.count(u.userId) };
  }

  @Post('push/subscribe')
  @HttpCode(200)
  pushSubscribe(@CurrentUser() u: AuthContext, @Body() dto: PushSubscribeDto, @Headers('user-agent') ua?: string) {
    return this.push.subscribe(u.userId, { endpoint: dto.endpoint, p256dh: dto.keys.p256dh, auth: dto.keys.auth }, ua);
  }

  @Post('push/unsubscribe')
  @HttpCode(200)
  pushUnsubscribe(@CurrentUser() u: AuthContext, @Body() dto: PushUnsubscribeDto) {
    return this.push.unsubscribe(u.userId, dto.endpoint);
  }

  /** 본인 기기로 테스트 알림 발송 */
  @Post('push/test')
  @HttpCode(200)
  async pushTest(@CurrentUser() u: AuthContext) {
    return this.push.sendNow([u.userId], { title: '오감 알림 테스트', body: '이 기기에서 알림을 받을 수 있습니다.', link: '/admin/notifications', tag: 'push-test' });
  }

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: NotificationQueryDto) {
    return this.notifications.list(u, q);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() u: AuthContext) {
    return this.notifications.unreadCount(u);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentUser() u: AuthContext) {
    return this.notifications.readAll(u);
  }

  @Post('bulk-read')
  @HttpCode(200)
  bulkRead(@CurrentUser() u: AuthContext, @Body() dto: BulkIdsDto) {
    return this.notifications.bulkRead(u, dto.ids);
  }

  @Post('bulk-delete')
  @HttpCode(200)
  bulkDelete(@CurrentUser() u: AuthContext, @Body() dto: BulkIdsDto) {
    return this.notifications.bulkDelete(u, dto.ids);
  }

  /** 읽은 알림 모두 삭제 (':id' 보다 먼저 선언) */
  @Delete('read')
  deleteRead(@CurrentUser() u: AuthContext) {
    return this.notifications.deleteRead(u);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(u, id);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.remove(u, id);
  }
}
