import { Global, Injectable, Module, Optional } from '@nestjs/common';
import { EntityType, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PushService } from './push.service';

/** 메신저 '알림함'(개인 알림 대화방)에도 보내는 알림 종류 */
const MESSENGER_TYPES: NotificationType[] = ['TASK_ASSIGNED', 'TASK_DUE', 'APPROVAL_REQUESTED', 'APPROVAL_COMPLETED', 'APPROVAL_CHANGES_REQUESTED'];

export function botRoomKey(organizationId: string, userId: string): string {
  return `bot:${organizationId}:${userId}`;
}

export interface NotifyInput {
  organizationId: string;
  userIds: string[];
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  entityType?: EntityType;
  entityId?: string;
  /** 알림을 유발한 사용자 (본인에게는 알림을 보내지 않는다) */
  actorId?: string;
  /** true 면 종류와 관계없이 메신저 '알림함'에도 보낸다 (예: 외부 정기점검 리포트) */
  messenger?: boolean;
}

/** 인앱 알림 생성 공통 서비스. 이메일은 SMTP 활성화 시 워커가 발송 */
@Injectable()
export class NotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly push?: PushService,
  ) {}

  async send(input: NotifyInput, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    const recipients = [...new Set(input.userIds)].filter((id) => id && id !== input.actorId);
    if (recipients.length === 0) return;
    const created = await Promise.all(
      recipients.map((userId) =>
        tx.notification.create({
          data: {
            organizationId: input.organizationId,
            userId,
            type: input.type,
            title: input.title.slice(0, 200),
            body: input.body?.slice(0, 1000),
            link: input.link,
            entityType: input.entityType,
            entityId: input.entityId,
          },
          select: { id: true },
        }),
      ),
    );
    for (const n of created) void this.queue.enqueueEmail(n.id);
    if (input.messenger || MESSENGER_TYPES.includes(input.type)) {
      for (const userId of recipients) await this.postToBotRoom(tx, input, userId);
    }
    await this.realtime?.signal(recipients, { kind: 'notification' });
    if (this.push?.enabled) {
      const pushTo = await this.pushRecipients(input, recipients);
      this.push.dispatch(pushTo, { title: input.title, body: input.body, link: input.link, tag: input.entityId ?? undefined });
    }
  }

  /** 이 종류의 푸시를 꺼 둔 사용자 제외 (인앱 알림은 그대로) — 수신자 전원 설정을 한 번에 조회 */
  private async pushRecipients(input: NotifyInput, recipients: string[]): Promise<string[]> {
    try {
      const muted = await this.prisma.notificationPreference.findMany({
        where: { organizationId: input.organizationId, userId: { in: recipients }, pushMutedTypes: { has: input.type } },
        select: { userId: true },
      });
      if (!muted.length) return recipients;
      const skip = new Set(muted.map((m) => m.userId));
      return recipients.filter((id) => !skip.has(id));
    } catch {
      return recipients;
    }
  }

  /** 개인 알림함 대화방에 시스템 메시지 기록 (방이 없으면 만든다) */
  private async postToBotRoom(tx: Prisma.TransactionClient, input: NotifyInput, userId: string): Promise<void> {
    const now = new Date();
    const dmKey = botRoomKey(input.organizationId, userId);
    const room = await tx.chatRoom.upsert({
      where: { dmKey },
      update: { lastMessageAt: now },
      create: { organizationId: input.organizationId, type: 'BOT', name: '오감 알림', dmKey, lastMessageAt: now },
      select: { id: true },
    });
    await tx.chatMember.upsert({
      where: { roomId_userId: { roomId: room.id, userId } },
      update: { leftAt: null },
      create: { roomId: room.id, userId, role: 'OWNER', joinedAt: new Date(now.getTime() - 1000) },
    });
    const body = [input.title, input.body].filter(Boolean).join('\n').slice(0, 2000);
    await tx.chatMessage.create({ data: { roomId: room.id, authorId: null, body, link: input.link ?? null, createdAt: now } });
  }
}

@Global()
@Module({ providers: [NotifyService, PushService], exports: [NotifyService, PushService] })
export class NotifyModule {}
