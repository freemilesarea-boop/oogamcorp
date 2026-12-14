import { AsyncLocalStorage } from 'node:async_hooks';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { trackPending } from '../../common/notify/push.service';

/** 자동화 작업이 실행되는 동안의 문맥 — 이 안에서 생긴 사건은 '자동화가 일으킨 사건'(actor = automation)으로 본다 */
export interface AutomationContext {
  /** 지금 실행 중인 작업이 만들어 낼 사건의 연쇄 깊이 (사람이 일으킨 사건에서 시작한 규칙의 작업 = 1) */
  depth: number;
  ruleId: string;
}
export const automationContext = new AsyncLocalStorage<AutomationContext>();

/** 이 깊이 이상의 연쇄 사건에는 규칙을 실행하지 않는다 (자동화 → 자동화 무한 반복 방지) */
export const MAX_AUTOMATION_DEPTH = 3;

export interface AutomationEvent {
  organizationId: string;
  eventType: string;
  payload: Record<string, unknown>;
  /** 사건을 일으킨 사람 (자동화가 일으킨 사건이면 null) */
  actorUserId: string | null;
  depth: number;
  viaAutomation: boolean;
}

/** AutomationRunner 를 이름으로 찾는다 (다른 모듈 → 자동화 모듈 의존 고리를 만들지 않기 위해) */
export const AUTOMATION_RUNNER = 'AUTOMATION_RUNNER';
export interface AutomationEventHandler {
  handleEvent(ev: AutomationEvent): Promise<void>;
}

/**
 * 가벼운 사내 이벤트 버스. 기존 서비스가 DB 쓰기가 끝난 뒤 한 줄로 호출한다:
 *   this.automation?.emit(orgId, 'task.created', payload, auth.userId)
 * - 호출한 쪽으로 예외를 던지지 않고, 기다리게 하지도 않는다 (응답 후 실행: trackPending + Next after(drainPending)).
 * - 규칙 일치·조건 평가·실행 기록(automation_runs)·작업 실행은 AutomationRunner 가 맡는다.
 * - 자동화 모듈이 없는 배포·테스트에서는 주입되지 않으므로 호출 측은 @Optional() 로 받는다.
 */
@Injectable()
export class AutomationEventsService {
  private readonly logger = new Logger('Automations');
  private handler: AutomationEventHandler | null | undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  private resolve(): AutomationEventHandler | null {
    if (this.handler === undefined) {
      try {
        this.handler = this.moduleRef.get<AutomationEventHandler>(AUTOMATION_RUNNER, { strict: false });
      } catch {
        this.handler = null;
      }
    }
    return this.handler;
  }

  emit(organizationId: string, eventType: string, payload: Record<string, unknown>, actorUserId?: string | null): void {
    try {
      const ctx = automationContext.getStore();
      const depth = ctx?.depth ?? 0;
      if (depth >= MAX_AUTOMATION_DEPTH) return;
      const handler = this.resolve();
      if (!handler) return;
      const ev: AutomationEvent = { organizationId, eventType, payload, actorUserId: ctx ? null : (actorUserId ?? null), depth, viaAutomation: !!ctx };
      trackPending(
        handler.handleEvent(ev).catch((e: unknown) => this.logger.error(`자동화 사건 처리 실패 (${eventType}): ${(e as Error).message}`)),
      );
    } catch (e) {
      this.logger.error(`자동화 사건 전달 실패 (${eventType}): ${(e as Error).message}`);
    }
  }
}

@Global()
@Module({ providers: [AutomationEventsService], exports: [AutomationEventsService] })
export class AutomationEventsModule {}
