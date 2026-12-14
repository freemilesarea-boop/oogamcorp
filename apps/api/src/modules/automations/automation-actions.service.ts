import { BadRequestException, Injectable } from '@nestjs/common';
import type { CommentTarget, Priority } from '@prisma/client';
import {
  kstYmd, renderTemplate, TEMPLATE_LIMITS, type AutomationAction, type AutomationField, type AutomationTriggerDef, type NotifyRecipients,
} from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';
import { open } from '../../common/crypto/secret-box';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CalendarService } from '../calendar/calendar.service';
import { CommentsService } from '../comments/comments.service';
import { MessengerService } from '../messenger/messenger.service';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../projects/tasks.service';
import { WebhookSender } from './webhook-sender';

export const WEBHOOK_SECRET_AAD = 'automation-webhook';
const MAX_RECIPIENTS = 200;

export interface ActionContext {
  owner: AuthContext;
  def: AutomationTriggerDef;
  payload: Record<string, unknown>;
  actorUserId: string | null;
  rule: { id: string; name: string; webhookSecretSealed: string | null };
  runId: string;
  now: Date;
}

export interface ActionOutcome {
  ref?: string;
  message?: string;
}

/** 미리보기(테스트 실행)용: 실제로 무엇을 할지 사람이 읽을 수 있게 */
export interface ActionPreview {
  index: number;
  type: AutomationAction['type'];
  summary: string;
  rendered: Record<string, unknown>;
  warnings: string[];
}

const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * 자동화 작업 실행기. 각 작업은 규칙 소유자의 인증 문맥(owner)으로 기존 서비스를 호출하므로
 * 프로젝트 편집 권한·채널 참여·댓글 대상 접근 같은 검사가 사람이 직접 할 때와 똑같이 적용된다.
 */
@Injectable()
export class AutomationActionsService {
  webhook = new WebhookSender();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly messenger: MessengerService,
    private readonly calendar: CalendarService,
    private readonly comments: CommentsService,
  ) {}

  private render(tpl: string | undefined, ctx: Pick<ActionContext, 'payload' | 'def' | 'now'>, max: number): string {
    return renderTemplate(tpl ?? '', ctx.payload, ctx.def.fields, { maxLength: max, now: ctx.now }).trim();
  }

  /** payload 사용자 필드 값 → id 목록 */
  private fieldUsers(payload: Record<string, unknown>, fields: string[] | undefined, defFields: AutomationField[]): string[] {
    const out: string[] = [];
    for (const f of fields ?? []) {
      if (!defFields.some((d) => d.key === f && (d.type === 'user' || d.type === 'users'))) continue;
      const v = payload[f];
      if (Array.isArray(v)) out.push(...v.map(String));
      else if (typeof v === 'string' && v) out.push(v);
    }
    return out;
  }

  /** 조직의 활성 구성원만 남긴다 */
  private async activeMembers(organizationId: string, ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return [];
    const rows = await this.prisma.membership.findMany({
      where: { organizationId, userId: { in: unique }, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async notifyRecipients(organizationId: string, r: NotifyRecipients, payload: Record<string, unknown>, actorUserId: string | null, defFields: AutomationField[]): Promise<string[]> {
    const ids = [...(r.users ?? []), ...this.fieldUsers(payload, r.fields, defFields)];
    if (r.actor && actorUserId) ids.push(actorUserId);
    if (r.roles?.length || r.departments?.length) {
      const rows = await this.prisma.membership.findMany({
        where: {
          organizationId, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null },
          OR: [...(r.roles?.length ? [{ role: { key: { in: r.roles } } }] : []), ...(r.departments?.length ? [{ departmentId: { in: r.departments } }] : [])],
        },
        select: { userId: true },
        take: MAX_RECIPIENTS * 2,
      });
      ids.push(...rows.map((m) => m.userId));
    }
    return (await this.activeMembers(organizationId, ids)).slice(0, MAX_RECIPIENTS);
  }

  private entityLink(ctx: Pick<ActionContext, 'def' | 'payload'>): string | undefined {
    const id = ctx.def.entity ? ctx.payload[ctx.def.entity.idField] : undefined;
    if (typeof id !== 'string') return undefined;
    return ctx.def.entity!.type === 'TASK' ? `/admin/my-tasks?task=${id}` : `/admin/projects/${id}`;
  }

  private assigneeIds(a: Extract<AutomationAction, { type: 'create_task' }>, ctx: Pick<ActionContext, 'payload' | 'def' | 'actorUserId'> & { ownerId: string }): string[] {
    const as = a.assignee ?? { mode: 'none' };
    if (as.mode === 'owner') return [ctx.ownerId];
    if (as.mode === 'actor') return ctx.actorUserId ? [ctx.actorUserId] : [];
    if (as.mode === 'user') return as.userId ? [as.userId] : [];
    if (as.mode === 'field') return this.fieldUsers(ctx.payload, as.field ? [as.field] : [], ctx.def.fields);
    return [];
  }

  private eventTimes(a: Extract<AutomationAction, { type: 'create_event' }>, now: Date) {
    const day = addDays(kstYmd(now), a.dayOffset);
    const start = new Date(`${day}T${a.time}:00+09:00`);
    return { start, end: new Date(start.getTime() + a.durationMinutes * 60_000) };
  }

  /** 작업 1개 실행. 실패는 예외로 알린다 (RetryableError 만 재시도) */
  async execute(action: AutomationAction, ctx: ActionContext): Promise<ActionOutcome> {
    const org = ctx.owner.organizationId;
    switch (action.type) {
      case 'notify': {
        const userIds = await this.notifyRecipients(org, action.recipients, ctx.payload, ctx.actorUserId, ctx.def.fields);
        if (!userIds.length) return { message: '받는 사람이 없어 보내지 않았습니다.' };
        await this.notify.send({
          organizationId: org, userIds, type: 'SYSTEM',
          title: this.render(action.title, ctx, TEMPLATE_LIMITS.title) || ctx.rule.name,
          body: this.render(action.body, ctx, TEMPLATE_LIMITS.body) || undefined,
          link: action.link || this.entityLink(ctx),
        });
        return { message: `${userIds.length}명에게 알림` };
      }
      case 'create_task': {
        const assignees = await this.activeMembers(org, this.assigneeIds(action, { ...ctx, ownerId: ctx.owner.userId }));
        const title = this.render(action.title, ctx, TEMPLATE_LIMITS.title);
        if (!title) throw new BadRequestException('업무 제목이 비어 있습니다.');
        const t = await this.tasks.create(ctx.owner, {
          title,
          projectId: action.projectId ?? undefined,
          description: this.render(action.description, ctx, TEMPLATE_LIMITS.body) || undefined,
          assigneeIds: assignees.slice(0, 20),
          dueDate: action.dueOffsetDays === undefined || action.dueOffsetDays === null ? undefined : addDays(kstYmd(ctx.now), action.dueOffsetDays),
          priority: (action.priority as Priority | undefined) ?? undefined,
        });
        return { ref: t.id, message: `업무 "${title}" 생성` };
      }
      case 'create_project': {
        const name = this.render(action.name, ctx, TEMPLATE_LIMITS.name);
        if (!name) throw new BadRequestException('프로젝트 이름이 비어 있습니다.');
        const [manager] = await this.activeMembers(org, this.fieldUsers(ctx.payload, action.managerField ? [action.managerField] : [], ctx.def.fields));
        const p = await this.projects.create(ctx.owner, { name, description: this.render(action.description, ctx, TEMPLATE_LIMITS.body) || undefined, managerId: manager ?? ctx.owner.userId });
        return { ref: p.id, message: `프로젝트 "${name}" 생성` };
      }
      case 'post_message': {
        const room = await this.prisma.chatRoom.findFirst({ where: { id: action.roomId, organizationId: org, archivedAt: null }, select: { type: true } });
        if (!room || room.type !== 'CHANNEL') throw new BadRequestException('메신저 채널을 찾을 수 없습니다.');
        const body = this.render(action.body, ctx, TEMPLATE_LIMITS.body);
        if (!body) throw new BadRequestException('메시지가 비어 있습니다.');
        const m = await this.messenger.send(ctx.owner, action.roomId, { body: `[자동화] ${body}` });
        return { ref: (m as { id?: string })?.id, message: '채널에 메시지 게시' };
      }
      case 'create_event': {
        const { start, end } = this.eventTimes(action, ctx.now);
        const attendees = await this.activeMembers(org, [...(action.attendeeUserIds ?? []), ...this.fieldUsers(ctx.payload, action.attendeeFields, ctx.def.fields)]);
        const title = this.render(action.title, ctx, TEMPLATE_LIMITS.title);
        if (!title) throw new BadRequestException('일정 제목이 비어 있습니다.');
        const ev = await this.calendar.create(ctx.owner, {
          title, description: this.render(action.description, ctx, TEMPLATE_LIMITS.body) || undefined,
          startAt: start.toISOString(), endAt: end.toISOString(), attendeeIds: attendees.slice(0, 200),
        });
        return { ref: (ev as { id?: string })?.id, message: `일정 "${title}" 등록` };
      }
      case 'add_comment': {
        const entity = ctx.def.entity;
        const targetId = entity ? ctx.payload[entity.idField] : undefined;
        if (!entity || typeof targetId !== 'string') throw new BadRequestException('댓글을 달 대상이 없습니다.');
        const body = this.render(action.body, ctx, TEMPLATE_LIMITS.body);
        if (!body) throw new BadRequestException('댓글이 비어 있습니다.');
        const c = await this.comments.create(ctx.owner, { targetType: entity.type as CommentTarget, targetId, body: `[자동화] ${body}` });
        return { ref: c.id, message: '댓글 작성' };
      }
      case 'webhook': {
        const secret = action.sign && ctx.rule.webhookSecretSealed ? open(ctx.rule.webhookSecretSealed, WEBHOOK_SECRET_AAD) : null;
        const res = await this.webhook.send(action.url, {
          event: ctx.def.key, ruleId: ctx.rule.id, runId: ctx.runId, occurredAt: ctx.now.toISOString(), data: ctx.payload,
        }, secret);
        return { message: `웹훅 응답 ${res.status}` };
      }
    }
  }

  /** 부작용 없이 렌더링 결과만 (테스트 실행) */
  async preview(actions: AutomationAction[], ctx: Pick<ActionContext, 'payload' | 'def' | 'now' | 'actorUserId'> & { owner: AuthContext }): Promise<ActionPreview[]> {
    const org = ctx.owner.organizationId;
    const names = async (ids: string[]) => {
      if (!ids.length) return [];
      const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { name: true } });
      return rows.map((r) => r.name);
    };
    const out: ActionPreview[] = [];
    for (const [index, a] of actions.entries()) {
      const warnings: string[] = [];
      let summary = '';
      let rendered: Record<string, unknown> = {};
      switch (a.type) {
        case 'notify': {
          const ids = await this.notifyRecipients(org, a.recipients, ctx.payload, ctx.actorUserId, ctx.def.fields);
          const who = await names(ids.slice(0, 20));
          if (!ids.length) warnings.push('이 예시 사건에서는 받는 사람이 없습니다.');
          rendered = { title: this.render(a.title, ctx, TEMPLATE_LIMITS.title), body: this.render(a.body, ctx, TEMPLATE_LIMITS.body), recipients: who, recipientCount: ids.length, link: a.link || this.entityLink(ctx) || null };
          summary = `${ids.length}명에게 알림: ${rendered.title as string}`;
          break;
        }
        case 'create_task': {
          const ids = await this.activeMembers(org, this.assigneeIds(a, { ...ctx, ownerId: ctx.owner.userId }));
          const project = a.projectId ? await this.prisma.project.findFirst({ where: { id: a.projectId, organizationId: org, deletedAt: null }, select: { name: true } }) : null;
          if (a.projectId && !project) warnings.push('프로젝트를 찾을 수 없습니다.');
          rendered = {
            title: this.render(a.title, ctx, TEMPLATE_LIMITS.title), description: this.render(a.description, ctx, TEMPLATE_LIMITS.body), project: project?.name ?? (a.projectId ? null : '개인 업무'),
            assignees: await names(ids), dueDate: a.dueOffsetDays === undefined || a.dueOffsetDays === null ? null : addDays(kstYmd(ctx.now), a.dueOffsetDays),
          };
          summary = `업무 만들기: ${rendered.title as string}`;
          break;
        }
        case 'create_project': {
          const [manager] = await this.activeMembers(org, this.fieldUsers(ctx.payload, a.managerField ? [a.managerField] : [], ctx.def.fields));
          rendered = { name: this.render(a.name, ctx, TEMPLATE_LIMITS.name), description: this.render(a.description, ctx, TEMPLATE_LIMITS.body), manager: (await names([manager ?? ctx.owner.userId]))[0] ?? null };
          summary = `프로젝트 만들기: ${rendered.name as string}`;
          break;
        }
        case 'post_message': {
          const room = await this.prisma.chatRoom.findFirst({ where: { id: a.roomId, organizationId: org }, select: { name: true } });
          if (!room) warnings.push('채널을 찾을 수 없습니다.');
          rendered = { channel: room?.name ?? null, body: `[자동화] ${this.render(a.body, ctx, TEMPLATE_LIMITS.body)}` };
          summary = `#${room?.name ?? '?'} 채널에 메시지`;
          break;
        }
        case 'create_event': {
          const { start, end } = this.eventTimes(a, ctx.now);
          const ids = await this.activeMembers(org, [...(a.attendeeUserIds ?? []), ...this.fieldUsers(ctx.payload, a.attendeeFields, ctx.def.fields)]);
          rendered = { title: this.render(a.title, ctx, TEMPLATE_LIMITS.title), startAt: start.toISOString(), endAt: end.toISOString(), attendees: await names(ids) };
          summary = `일정 만들기: ${rendered.title as string}`;
          break;
        }
        case 'add_comment':
          rendered = { target: ctx.def.entity?.type ?? null, body: `[자동화] ${this.render(a.body, ctx, TEMPLATE_LIMITS.body)}` };
          summary = '사건 대상에 댓글';
          break;
        case 'webhook': {
          rendered = { url: a.url, signed: !!a.sign, body: { event: ctx.def.key, ruleId: '(규칙 ID)', runId: '(실행 ID)', occurredAt: ctx.now.toISOString(), data: ctx.payload } };
          summary = `POST ${a.url}`;
          warnings.push('테스트 실행에서는 실제로 보내지 않습니다.');
          break;
        }
      }
      out.push({ index, type: a.type, summary, rendered, warnings });
    }
    return out;
  }
}
