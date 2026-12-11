import { Body, Controller, Delete, Get, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NotificationType, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDefined, IsEnum, IsIn, IsObject, IsOptional, IsString, IsUrl, MaxLength, ValidateNested } from 'class-validator';
import { PushService } from '../../common/notify/push.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/decorators';
import { PaginationQueryDto, pageArgs, paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';

export class NotificationQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(['true', 'false']) unread?: 'true' | 'false';
  @IsOptional() @IsEnum(NotificationType) type?: NotificationType;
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
      ...(q.type ? { type: q.type } : {}),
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
  ) {}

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
