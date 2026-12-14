import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, type ChecklistKind } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AutomationEventsService } from '../automations/automation-events.service';
import { addDaysYmd, memberInfos, ymd } from './hr-common';
import type { ChecklistQueryDto, CreateTemplateDto, StartChecklistDto, TemplateItemDto, UpdateTemplateDto } from './hr.dto';

export type AssigneeRole = 'EMPLOYEE' | 'MANAGER' | 'HR';
export interface TemplateItem { title: string; assigneeRole?: AssigneeRole; dueOffsetDays: number }

export const KIND_LABELS: Record<ChecklistKind, string> = { ONBOARDING: '입사', OFFBOARDING: '퇴사' };
const MY_LINK = '/admin/me/checklists';

/** 조직에 양식이 하나도 없을 때 처음 조회 시 만드는 기본 양식 */
export const DEFAULT_TEMPLATES: { kind: ChecklistKind; name: string; items: TemplateItem[] }[] = [
  {
    kind: 'ONBOARDING',
    name: '기본 입사 체크리스트',
    items: [
      { title: '근로계약서 작성', assigneeRole: 'HR', dueOffsetDays: 0 },
      { title: '4대보험 취득 신고', assigneeRole: 'HR', dueOffsetDays: 14 },
      { title: '계정·메일 발급', assigneeRole: 'HR', dueOffsetDays: 0 },
      { title: '장비 지급', assigneeRole: 'MANAGER', dueOffsetDays: 0 },
      { title: '오리엔테이션', assigneeRole: 'EMPLOYEE', dueOffsetDays: 1 },
      { title: '수습 평가', assigneeRole: 'MANAGER', dueOffsetDays: 90 },
    ],
  },
  {
    kind: 'OFFBOARDING',
    name: '기본 퇴사 체크리스트',
    items: [
      { title: '인수인계', assigneeRole: 'EMPLOYEE', dueOffsetDays: -7 },
      { title: '장비 반납', assigneeRole: 'EMPLOYEE', dueOffsetDays: 0 },
      { title: '계정 회수', assigneeRole: 'HR', dueOffsetDays: 0 },
      { title: '4대보험 상실 신고', assigneeRole: 'HR', dueOffsetDays: 14 },
      { title: '퇴직금 정산', assigneeRole: 'HR', dueOffsetDays: 14 },
      { title: '경력증명서 발급', assigneeRole: 'HR', dueOffsetDays: 0 },
    ],
  },
];

function templateItems(json: Prisma.JsonValue): TemplateItem[] {
  return Array.isArray(json) ? (json as unknown as TemplateItem[]) : [];
}

function cleanItems(items: TemplateItemDto[]): TemplateItem[] {
  return items.map((i) => ({ title: i.title, ...(i.assigneeRole ? { assigneeRole: i.assigneeRole } : {}), dueOffsetDays: i.dueOffsetDays }));
}

/** 입사·퇴사 체크리스트. 양식·시작은 employees.manage, 담당자는 본인 할 일을 완료 처리, 대상 직원은 본인 체크리스트를 본다 */
@Injectable()
export class ChecklistsService {
  private readonly logger = new Logger(ChecklistsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  // ───────────── 양식 ─────────────

  async templates(auth: AuthContext) {
    await this.ensureDefaults(auth.organizationId);
    const rows = await this.prisma.checklistTemplate.findMany({ where: { organizationId: auth.organizationId }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }] });
    return rows.map((t) => ({ ...t, items: templateItems(t.items) }));
  }

  /** 기본 양식을 한 번만 만든다 (동시 요청은 advisory lock 으로 직렬화) */
  private async ensureDefaults(organizationId: string) {
    const count = await this.prisma.checklistTemplate.count({ where: { organizationId } });
    if (count > 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`checklist-defaults:${organizationId}`}))`;
      if ((await tx.checklistTemplate.count({ where: { organizationId } })) > 0) return;
      for (const t of DEFAULT_TEMPLATES) {
        await tx.checklistTemplate.create({ data: { organizationId, kind: t.kind, name: t.name, items: t.items as unknown as Prisma.InputJsonValue } });
      }
    });
  }

  async createTemplate(auth: AuthContext, dto: CreateTemplateDto) {
    const t = await this.prisma.checklistTemplate.create({
      data: { organizationId: auth.organizationId, kind: dto.kind, name: dto.name, items: cleanItems(dto.items) as unknown as Prisma.InputJsonValue, isActive: dto.isActive ?? true },
    });
    await this.audit.forUser(auth, 'hr.checklist_template.created', { entityType: 'checklist_template', entityId: t.id, metadata: { kind: t.kind, name: t.name } });
    return { ...t, items: templateItems(t.items) };
  }

  private async findTemplate(auth: AuthContext, id: string) {
    const t = await this.prisma.checklistTemplate.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!t) throw new NotFoundException('체크리스트 양식을 찾을 수 없습니다.');
    return t;
  }

  async updateTemplate(auth: AuthContext, id: string, dto: UpdateTemplateDto) {
    await this.findTemplate(auth, id);
    const t = await this.prisma.checklistTemplate.update({
      where: { id },
      data: { name: dto.name, isActive: dto.isActive, ...(dto.items ? { items: cleanItems(dto.items) as unknown as Prisma.InputJsonValue } : {}) },
    });
    await this.audit.forUser(auth, 'hr.checklist_template.updated', { entityType: 'checklist_template', entityId: id, metadata: { fields: Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined) } });
    return { ...t, items: templateItems(t.items) };
  }

  async deleteTemplate(auth: AuthContext, id: string) {
    const t = await this.findTemplate(auth, id);
    await this.prisma.checklistTemplate.delete({ where: { id } });
    await this.audit.forUser(auth, 'hr.checklist_template.deleted', { entityType: 'checklist_template', entityId: id, metadata: { kind: t.kind, name: t.name } });
    return { ok: true };
  }

  // ───────────── 체크리스트 ─────────────

  async start(auth: AuthContext, dto: StartChecklistDto) {
    const members = await memberInfos(this.prisma, auth.organizationId, [dto.userId]);
    const subject = members.get(dto.userId);
    if (!subject) throw new BadRequestException('직원을 찾을 수 없습니다.');
    await this.ensureDefaults(auth.organizationId);
    const template = dto.templateId
      ? await this.prisma.checklistTemplate.findFirst({ where: { id: dto.templateId, organizationId: auth.organizationId } })
      : await this.prisma.checklistTemplate.findFirst({ where: { organizationId: auth.organizationId, kind: dto.kind, isActive: true }, orderBy: { createdAt: 'asc' } });
    if (!template) throw new BadRequestException('사용할 체크리스트 양식이 없습니다.');
    if (template.kind !== dto.kind) throw new BadRequestException('양식 종류가 체크리스트 종류와 다릅니다.');
    const items = [...templateItems(template.items), ...cleanItems(dto.extraItems ?? [])];
    if (items.length === 0) throw new BadRequestException('양식에 할 일이 없습니다.');

    // MANAGER → 대상 직원 부서장 (없거나 퇴사했으면 시작한 사람), HR·미지정 → 시작한 사람, EMPLOYEE → 대상 직원
    let managerId = auth.userId;
    if (subject.departmentId) {
      const dept = await this.prisma.department.findFirst({ where: { id: subject.departmentId, organizationId: auth.organizationId, deletedAt: null }, select: { managerId: true } });
      if (dept?.managerId && dept.managerId !== dto.userId) {
        const mgr = (await memberInfos(this.prisma, auth.organizationId, [dept.managerId])).get(dept.managerId);
        if (mgr?.active) managerId = dept.managerId;
      }
    }
    const assigneeFor = (role?: AssigneeRole) => (role === 'EMPLOYEE' ? dto.userId : role === 'MANAGER' ? managerId : auth.userId);

    const checklist = await this.prisma.employeeChecklist.create({
      data: {
        organizationId: auth.organizationId,
        userId: dto.userId,
        kind: dto.kind,
        templateId: template.id,
        startDate: new Date(dto.startDate),
        createdById: auth.userId,
        items: {
          create: items.map((it, i) => ({
            title: it.title,
            assigneeId: assigneeFor(it.assigneeRole),
            dueDate: new Date(addDaysYmd(dto.startDate, Number(it.dueOffsetDays) || 0)),
            order: i,
          })),
        },
      },
      include: { items: true },
    });
    await this.audit.forUser(auth, 'hr.checklist.started', { entityType: 'employee_checklist', entityId: checklist.id, metadata: { kind: dto.kind, userId: dto.userId, templateId: template.id, items: items.length } });
    if (dto.kind === 'ONBOARDING') this.automation?.emit(auth.organizationId, 'hr.employee_joined', { userId: dto.userId, name: subject.name, departmentName: subject.department ?? null, startDate: dto.startDate }, auth.userId);

    const counts = new Map<string, number>();
    for (const it of checklist.items) if (it.assigneeId) counts.set(it.assigneeId, (counts.get(it.assigneeId) ?? 0) + 1);
    for (const [userId, n] of counts) {
      try {
        await this.notify.send({
          organizationId: auth.organizationId,
          userIds: [userId],
          actorId: auth.userId,
          type: 'SYSTEM',
          title: `${subject.name} 님의 ${KIND_LABELS[dto.kind]} 체크리스트가 시작되었습니다`,
          body: `맡은 할 일 ${n}건이 있습니다.`,
          link: MY_LINK,
          entityId: checklist.id,
        });
      } catch (e) {
        this.logger.error(`체크리스트 알림 실패: ${(e as Error).message}`);
      }
    }
    return this.detail(auth, checklist.id);
  }

  async list(auth: AuthContext, q: ChecklistQueryDto) {
    const status = q.status ?? 'open';
    const rows = await this.prisma.employeeChecklist.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.userId ? { userId: q.userId } : {}),
        ...(status === 'open' ? { completedAt: null } : status === 'done' ? { completedAt: { not: null } } : {}),
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      include: { items: { select: { doneAt: true } }, template: { select: { name: true } } },
    });
    const members = await memberInfos(this.prisma, auth.organizationId, [...new Set(rows.map((r) => r.userId))]);
    return rows.map(({ items, template, ...c }) => ({
      ...c,
      startDate: ymd(c.startDate),
      templateName: template?.name ?? null,
      subject: { id: c.userId, name: members.get(c.userId)?.name ?? '(알 수 없음)', department: members.get(c.userId)?.department ?? null },
      total: items.length,
      done: items.filter((i) => i.doneAt).length,
    }));
  }

  async detail(auth: AuthContext, id: string) {
    const c = await this.prisma.employeeChecklist.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { items: { orderBy: { order: 'asc' } }, template: { select: { name: true } } },
    });
    if (!c) throw new NotFoundException('체크리스트를 찾을 수 없습니다.');
    const allowed = auth.permissions.has('employees.manage') || c.userId === auth.userId || c.items.some((i) => i.assigneeId === auth.userId);
    if (!allowed) throw new NotFoundException('체크리스트를 찾을 수 없습니다.');
    const ids = [c.userId, ...c.items.flatMap((i) => [i.assigneeId, i.doneById]).filter((x): x is string => !!x)];
    const members = await memberInfos(this.prisma, auth.organizationId, [...new Set(ids)]);
    const person = (uid: string | null) => (uid ? { id: uid, name: members.get(uid)?.name ?? '(알 수 없음)' } : null);
    return {
      id: c.id, kind: c.kind, startDate: ymd(c.startDate), completedAt: c.completedAt, createdAt: c.createdAt, createdById: c.createdById,
      templateName: c.template?.name ?? null,
      subject: { ...person(c.userId)!, department: members.get(c.userId)?.department ?? null },
      items: c.items.map((i) => ({
        id: i.id, title: i.title, dueDate: ymd(i.dueDate), doneAt: i.doneAt, order: i.order,
        assignee: person(i.assigneeId), doneBy: person(i.doneById),
        canToggle: i.assigneeId === auth.userId || auth.permissions.has('employees.manage'),
      })),
      total: c.items.length,
      done: c.items.filter((i) => i.doneAt).length,
    };
  }

  async remove(auth: AuthContext, id: string) {
    const c = await this.prisma.employeeChecklist.findFirst({ where: { id, organizationId: auth.organizationId }, select: { id: true, kind: true, userId: true } });
    if (!c) throw new NotFoundException('체크리스트를 찾을 수 없습니다.');
    await this.prisma.employeeChecklist.delete({ where: { id } });
    await this.audit.forUser(auth, 'hr.checklist.deleted', { entityType: 'employee_checklist', entityId: id, metadata: { kind: c.kind, userId: c.userId } });
    return { ok: true };
  }

  async toggle(auth: AuthContext, itemId: string, done: boolean) {
    const item = await this.prisma.employeeChecklistItem.findFirst({ where: { id: itemId, checklist: { organizationId: auth.organizationId } }, include: { checklist: { select: { id: true, userId: true } } } });
    if (!item) throw new NotFoundException('할 일을 찾을 수 없습니다.');
    if (item.assigneeId !== auth.userId && !auth.permissions.has('employees.manage')) throw new ForbiddenException('담당자만 완료 처리할 수 있습니다.');
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeChecklistItem.update({ where: { id: itemId }, data: done ? { doneAt: item.doneAt ?? new Date(), doneById: item.doneAt ? item.doneById : auth.userId } : { doneAt: null, doneById: null } });
      const open = await tx.employeeChecklistItem.count({ where: { checklistId: item.checklistId, doneAt: null } });
      await tx.employeeChecklist.update({ where: { id: item.checklistId }, data: { completedAt: open === 0 ? new Date() : null } });
    });
    await this.audit.forUser(auth, done ? 'hr.checklist_item.done' : 'hr.checklist_item.reopened', { entityType: 'employee_checklist_item', entityId: itemId, metadata: { checklistId: item.checklistId } });
    return this.detail(auth, item.checklistId);
  }

  // ───────────── 본인 ─────────────

  /** 내가 담당인 미완료 할 일 */
  async myItems(auth: AuthContext) {
    const items = await this.prisma.employeeChecklistItem.findMany({
      where: { assigneeId: auth.userId, doneAt: null, checklist: { organizationId: auth.organizationId } },
      include: { checklist: { select: { id: true, kind: true, userId: true, startDate: true } } },
      orderBy: [{ dueDate: 'asc' }, { order: 'asc' }],
      take: 200,
    });
    const members = await memberInfos(this.prisma, auth.organizationId, [...new Set(items.map((i) => i.checklist.userId))]);
    return items.map((i) => ({
      id: i.id, title: i.title, dueDate: ymd(i.dueDate),
      checklist: { id: i.checklist.id, kind: i.checklist.kind, startDate: ymd(i.checklist.startDate), subject: { id: i.checklist.userId, name: members.get(i.checklist.userId)?.name ?? '(알 수 없음)' } },
    }));
  }

  async myItemCount(auth: AuthContext) {
    const count = await this.prisma.employeeChecklistItem.count({ where: { assigneeId: auth.userId, doneAt: null, checklist: { organizationId: auth.organizationId } } });
    return { count };
  }

  /** 내가 대상인 체크리스트 (예: 내 입사 체크리스트) */
  async mine(auth: AuthContext) {
    const rows = await this.prisma.employeeChecklist.findMany({ where: { organizationId: auth.organizationId, userId: auth.userId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    return Promise.all(rows.map((r) => this.detail(auth, r.id)));
  }
}
