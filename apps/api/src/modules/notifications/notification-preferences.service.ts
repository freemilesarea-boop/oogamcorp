import { Injectable } from '@nestjs/common';
import type { NotificationType } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';

export interface NotificationPreferenceView {
  digestEnabled: boolean;
  digestHour: number;
  pushMutedTypes: NotificationType[];
  emailEnabled: boolean;
  /** 이 배포에서 알림 이메일을 보내는지 (SMTP 사용) — 꺼져 있으면 이메일 설정은 의미 없음 */
  emailAvailable: boolean;
}

const DEFAULTS = { digestEnabled: true, digestHour: 8, pushMutedTypes: [] as NotificationType[], emailEnabled: true };

/** 개인 알림 설정: 본인 것만 읽고 바꾼다 (userId + organizationId) */
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  private view(row: { digestEnabled: boolean; digestHour: number; pushMutedTypes: NotificationType[]; emailEnabled: boolean } | null): NotificationPreferenceView {
    const r = row ?? DEFAULTS;
    return {
      digestEnabled: r.digestEnabled,
      digestHour: r.digestHour,
      pushMutedTypes: r.pushMutedTypes,
      emailEnabled: r.emailEnabled,
      emailAvailable: loadConfig().smtp.enabled,
    };
  }

  async get(auth: AuthContext): Promise<NotificationPreferenceView> {
    const row = await this.prisma.notificationPreference.findUnique({
      where: { organizationId_userId: { organizationId: auth.organizationId, userId: auth.userId } },
    });
    return this.view(row);
  }

  async update(
    auth: AuthContext,
    dto: { digestEnabled?: boolean; digestHour?: number; pushMutedTypes?: NotificationType[]; emailEnabled?: boolean },
  ): Promise<NotificationPreferenceView> {
    const data = {
      ...(dto.digestEnabled !== undefined ? { digestEnabled: dto.digestEnabled } : {}),
      ...(dto.digestHour !== undefined ? { digestHour: dto.digestHour } : {}),
      ...(dto.pushMutedTypes !== undefined ? { pushMutedTypes: [...new Set(dto.pushMutedTypes)] } : {}),
      ...(dto.emailEnabled !== undefined ? { emailEnabled: dto.emailEnabled } : {}),
    };
    const row = await this.prisma.notificationPreference.upsert({
      where: { organizationId_userId: { organizationId: auth.organizationId, userId: auth.userId } },
      update: data,
      create: { organizationId: auth.organizationId, userId: auth.userId, ...data },
    });
    return this.view(row);
  }
}
