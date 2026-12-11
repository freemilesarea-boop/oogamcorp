import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityType, Prisma, Priority, Task, WorkTemplate } from '@prisma/client';
import { ActivityService } from '../../common/activity/activity.service';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ApplyTaskTemplateDto, CreateProjectFromTemplateDto, SaveTemplateDto, TemplateQueryDto } from './dto/template.dto';
import { ProjectAccessService } from './project-access.service';
import { userSummary } from './projects.repository';
import { ProjectsService } from './projects.service';
import { addDaysYmd, diffDays, kstToday, toYmd, type RecurrenceRule } from './recurrence';
import { TasksService } from './tasks.service';

/** 업무 템플릿 내용 */
export interface TaskTemplateContent {
  title: string;
  description: string | null;
  priority: Priority;
  checklist: string[];
  subtasks: { title: string; description: string | null; priority: Priority; checklist: string[] }[];
  /** 기준일 대비 시작일 오프셋 (null: 시작일 없음) */
  startOffsetDays: number | null;
  /** 기준일 대비 마감일 오프셋 (null: 마감일 없음) */
  dueOffsetDays: number | null;
  recurrence: RecurrenceRule | null;
}

/** 프로젝트 템플릿 내용 (오프셋은 프로젝트 시작일 기준 일수) */
export interface ProjectTemplateContent {
  description: string | null;
  priority: Priority;
  durationDays: number | null;
  milestones: { key: string; name: string; description: string | null; offsetDays: number | null }[];
  /** 상위 업무가 하위 업무보다 앞에 오도록 정렬되어 있다 */
  tasks: {
    key: string; parentKey: string | null; milestoneKey: string | null;
    title: string; description: string | null; priority: Priority; checklist: string[];
    startOffsetDays: number | null; dueOffsetDays: number | null; dependsOn: string[];
  }[];
}

const MAX_TEMPLATE_TASKS = 500;
const ymd = (v: Date | null) => (v ? toYmd(v) : null);
const off = (v: Date | null, base: string) => (v ? diffDays(toYmd(v), base) : null);
const at = (base: string, offset: number | null) => (offset === null || offset === undefined ? null : new Date(addDaysYmd(base, offset)));
const checklistTexts = (c: Prisma.JsonValue) => (Array.isArray(c) ? c : []).map((x) => String((x as { text?: unknown })?.text ?? '')).filter(Boolean);
const toChecklist = (texts: string[]) => texts.map((text, i) => ({ id: `c${i + 1}`, text, done: false })) as unknown as Prisma.InputJsonValue;

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly activity: ActivityService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, q: TemplateQueryDto) {
    const items = await this.prisma.workTemplate.findMany({
      where: { organizationId: auth.organizationId, ...(q.kind ? { kind: q.kind } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const creators = await this.prisma.user.findMany({ where: { id: { in: [...new Set(items.map((t) => t.createdById))] } }, ...userSummary });
    const byId = new Map(creators.map((u) => [u.id, u]));
    return items.map((t) => ({
      ...t,
      createdBy: byId.get(t.createdById) ?? null,
      canDelete: t.createdById === auth.userId || auth.permissions.has('projects.manage'),
    }));
  }

  private async find(auth: AuthContext, id: string, kind?: 'TASK' | 'PROJECT'): Promise<WorkTemplate> {
    const t = await this.prisma.workTemplate.findFirst({ where: { id, organizationId: auth.organizationId, ...(kind ? { kind } : {}) } });
    if (!t) throw new NotFoundException('템플릿을 찾을 수 없습니다.');
    return t;
  }

  async remove(auth: AuthContext, id: string) {
    const t = await this.find(auth, id);
    if (t.createdById !== auth.userId && !auth.permissions.has('projects.manage')) {
      throw new ForbiddenException('다른 사람이 만든 템플릿은 삭제할 수 없습니다.');
    }
    await this.prisma.workTemplate.delete({ where: { id } });
    await this.audit.forUser(auth, 'template.deleted', { entityType: 'work_template', entityId: id });
    return { ok: true };
  }

  /** 업무를 업무 템플릿으로 저장 (체크리스트·하위 업무 포함, 날짜는 오프셋으로) */
  async saveFromTask(auth: AuthContext, taskId: string, dto: SaveTemplateDto) {
    if (!(await this.tasks.canAccess(auth, taskId, 'view'))) throw new NotFoundException('업무를 찾을 수 없습니다.');
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { subtasks: { where: { deletedAt: null }, orderBy: { position: 'asc' } } },
    });
    const base = task.startDate ? toYmd(task.startDate) : kstToday(task.createdAt);
    const content: TaskTemplateContent = {
      title: task.title,
      description: task.description,
      priority: task.priority,
      checklist: checklistTexts(task.checklist),
      subtasks: task.subtasks.map((s) => ({ title: s.title, description: s.description, priority: s.priority, checklist: checklistTexts(s.checklist) })),
      startOffsetDays: task.startDate ? 0 : null,
      dueOffsetDays: off(task.dueDate, base),
      recurrence: (task.recurrence as unknown as RecurrenceRule | null) ?? null,
    };
    return this.store(auth, 'TASK', dto, content);
  }

  /** 프로젝트를 프로젝트 템플릿으로 저장 (마일스톤·업무·의존 관계, 담당자 제외) */
  async saveFromProject(auth: AuthContext, projectId: string, dto: SaveTemplateDto) {
    // 조직 공용 템플릿으로 내용이 공개되므로 편집 권한 이상만 저장할 수 있다
    const project = await this.projectAccess.require(auth, projectId, 'edit');
    const [milestones, tasks] = await Promise.all([
      this.prisma.milestone.findMany({ where: { projectId }, orderBy: [{ position: 'asc' }, { dueDate: 'asc' }] }),
      this.prisma.task.findMany({ where: { projectId, deletedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    if (tasks.length > MAX_TEMPLATE_TASKS) throw new BadRequestException(`업무가 ${MAX_TEMPLATE_TASKS}개를 넘는 프로젝트는 템플릿으로 저장할 수 없습니다.`);
    const dated = tasks.flatMap((t) => [t.startDate, t.dueDate]).filter((x): x is Date => !!x).map(toYmd).sort();
    const base = ymd(project.startDate) ?? dated[0] ?? kstToday(project.createdAt);

    // 상위 업무 → 하위 업무 순서 (삭제된 상위의 하위 업무는 최상위로)
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const ordered: Task[] = [];
    const placed = new Set<string>();
    const place = (t: Task, depth = 0) => {
      if (placed.has(t.id) || depth > 50) return;
      const parent = t.parentId ? byId.get(t.parentId) : undefined;
      if (parent) place(parent, depth + 1);
      placed.add(t.id);
      ordered.push(t);
    };
    tasks.forEach((t) => place(t));
    const key = new Map(ordered.map((t, i) => [t.id, `t${i + 1}`]));
    const mKey = new Map(milestones.map((m, i) => [m.id, `m${i + 1}`]));
    const deps = await this.prisma.taskDependency.findMany({ where: { taskId: { in: [...key.keys()] } } });

    const content: ProjectTemplateContent = {
      description: project.description,
      priority: project.priority,
      durationDays: project.endDate ? diffDays(toYmd(project.endDate), base) : null,
      milestones: milestones.map((m) => ({ key: mKey.get(m.id)!, name: m.name, description: m.description, offsetDays: off(m.dueDate, base) })),
      tasks: ordered.map((t) => ({
        key: key.get(t.id)!,
        parentKey: t.parentId ? key.get(t.parentId) ?? null : null,
        milestoneKey: t.milestoneId ? mKey.get(t.milestoneId) ?? null : null,
        title: t.title,
        description: t.description,
        priority: t.priority,
        checklist: checklistTexts(t.checklist),
        startOffsetDays: off(t.startDate, base),
        dueOffsetDays: off(t.dueDate, base),
        dependsOn: deps.filter((x) => x.taskId === t.id && key.has(x.dependsOnId)).map((x) => key.get(x.dependsOnId)!),
      })),
    };
    return this.store(auth, 'PROJECT', dto, content);
  }

  private async store(auth: AuthContext, kind: 'TASK' | 'PROJECT', dto: SaveTemplateDto, content: TaskTemplateContent | ProjectTemplateContent) {
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.workTemplate.create({
        data: { organizationId: auth.organizationId, kind, name: dto.name, description: dto.description, content: content as unknown as Prisma.InputJsonValue, createdById: auth.userId },
      });
      await this.audit.forUser(auth, 'template.created', { entityType: 'work_template', entityId: t.id }, tx);
      return t;
    });
  }

  /** 업무 템플릿으로 프로젝트 안에 업무 만들기 */
  async applyTask(auth: AuthContext, id: string, dto: ApplyTaskTemplateDto) {
    const tpl = await this.find(auth, id, 'TASK');
    const c = tpl.content as unknown as TaskTemplateContent;
    await this.projectAccess.require(auth, dto.projectId, 'edit');
    if (dto.milestoneId) {
      const ok = await this.prisma.milestone.count({ where: { id: dto.milestoneId, projectId: dto.projectId } });
      if (!ok) throw new BadRequestException('마일스톤이 프로젝트에 속하지 않습니다.');
    }
    const base = dto.baseDate?.slice(0, 10) ?? kstToday();
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.task.findFirst({ where: { projectId: dto.projectId, parentId: null, status: 'TODO' }, orderBy: { position: 'desc' }, select: { position: true } });
      const task = await tx.task.create({
        data: {
          organizationId: auth.organizationId,
          projectId: dto.projectId,
          milestoneId: dto.milestoneId,
          title: dto.title ?? c.title,
          description: c.description,
          priority: c.priority,
          startDate: at(base, c.startOffsetDays),
          dueDate: at(base, c.dueOffsetDays),
          checklist: toChecklist(c.checklist ?? []),
          recurrence: c.recurrence ? (c.recurrence as unknown as Prisma.InputJsonValue) : undefined,
          position: (last?.position ?? 0) + 1000,
          createdById: auth.userId,
        },
      });
      for (const [i, s] of (c.subtasks ?? []).entries()) {
        await tx.task.create({
          data: {
            organizationId: auth.organizationId, projectId: dto.projectId, parentId: task.id, title: s.title, description: s.description,
            priority: s.priority, checklist: toChecklist(s.checklist ?? []), position: (i + 1) * 1000, createdById: auth.userId,
          },
        });
      }
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.TASK, entityId: task.id, action: 'task.created', actorId: auth.userId, changes: { title: task.title, templateId: tpl.id } }, tx);
      await ProjectsService.recalcProgress(tx, dto.projectId);
      return task;
    });
  }

  /** 프로젝트 템플릿으로 새 프로젝트 만들기 (모든 날짜를 시작일 기준으로 이동) */
  async createProject(auth: AuthContext, id: string, dto: CreateProjectFromTemplateDto) {
    const tpl = await this.find(auth, id, 'PROJECT');
    const c = tpl.content as unknown as ProjectTemplateContent;
    const start = dto.startDate.slice(0, 10);
    const projectDto = {
      name: dto.name,
      key: dto.key,
      description: c.description ?? undefined,
      priority: c.priority,
      departmentId: dto.departmentId,
      managerId: dto.managerId,
      startDate: start,
      endDate: c.durationDays !== null && c.durationDays !== undefined ? addDaysYmd(start, Math.max(0, c.durationDays)) : undefined,
    };
    await this.projects.validateCreate(auth, projectDto);
    return this.prisma.$transaction(async (tx) => {
      const project = await this.projects.createWithin(tx, auth, projectDto);
      const mIds = new Map<string, string>();
      for (const [i, m] of (c.milestones ?? []).entries()) {
        const row = await tx.milestone.create({ data: { projectId: project.id, name: m.name, description: m.description, dueDate: at(start, m.offsetDays), position: i } });
        mIds.set(m.key, row.id);
      }
      const tIds = new Map<string, string>();
      for (const [i, t] of (c.tasks ?? []).entries()) {
        const row = await tx.task.create({
          data: {
            organizationId: auth.organizationId,
            projectId: project.id,
            parentId: t.parentKey ? tIds.get(t.parentKey) ?? null : null,
            milestoneId: t.milestoneKey ? mIds.get(t.milestoneKey) ?? null : null,
            title: t.title,
            description: t.description,
            priority: t.priority,
            startDate: at(start, t.startOffsetDays),
            dueDate: at(start, t.dueOffsetDays),
            checklist: toChecklist(t.checklist ?? []),
            position: (i + 1) * 1000,
            createdById: auth.userId,
          },
        });
        tIds.set(t.key, row.id);
      }
      const deps = (c.tasks ?? []).flatMap((t) => (t.dependsOn ?? []).filter((k) => tIds.has(k) && k !== t.key).map((k) => ({ taskId: tIds.get(t.key)!, dependsOnId: tIds.get(k)! })));
      if (deps.length) await tx.taskDependency.createMany({ data: deps, skipDuplicates: true });
      await this.activity.record({ organizationId: auth.organizationId, entityType: EntityType.PROJECT, entityId: project.id, action: 'project.created_from_template', actorId: auth.userId, changes: { templateId: tpl.id } }, tx);
      await ProjectsService.recalcProgress(tx, project.id);
      return project;
    }, { timeout: 30_000 });
  }
}
