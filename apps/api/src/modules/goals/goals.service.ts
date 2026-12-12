import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type GoalCycle, type KeyResultMetric, type ObjectiveStatus } from '@prisma/client';
import {
  computeObjectiveStatus, cycleElapsed, canAlign, keyResultProgress, needsCheckIn, rollupProgress, weightedProgress, effectiveProgress,
  type GoalMetricType, type RollupNode,
} from '@oogam/shared';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EntityAccessService } from '../access/entity-access.service';
import {
  canEditKeyResult, canEditObjective, canViewAs, canViewObjective, createDenialReason, isGoalAdmin, MANAGER_RANK, objectiveVisibleWhere,
  type ObjectiveAccessFields,
} from './goals-access';
import type {
  CheckInDto, CopyCycleDto, CreateCycleDto, CreateKeyResultDto, CreateLinkDto, CreateObjectiveDto, ObjectiveQueryDto, UpdateCycleDto, UpdateKeyResultDto,
  UpdateObjectiveDto,
} from './goals.dto';

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dateOnly = (s: string) => new Date(`${s}T00:00:00.000Z`);
const num = (d: Prisma.Decimal | number | string | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const round4 = (x: number) => Math.round(x * 10000) / 10000;

const KR_INCLUDE = {
  links: { select: { id: true, taskId: true, projectId: true }, orderBy: { createdAt: 'asc' } },
  checkIns: { orderBy: { createdAt: 'desc' }, take: 1, select: { confidence: true, createdAt: true } },
} satisfies Prisma.KeyResultInclude;

const OBJECTIVE_INCLUDE = {
  cycle: true,
  keyResults: { where: { deletedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: KR_INCLUDE },
} satisfies Prisma.ObjectiveInclude;

type ObjectiveRow = Prisma.ObjectiveGetPayload<{ include: typeof OBJECTIVE_INCLUDE }>;
type KrRow = ObjectiveRow['keyResults'][number];

export interface LinkedStat { done: number; total: number }
export interface LinkView { id: string; kind: 'TASK' | 'PROJECT'; targetId: string; title: string | null; status: string | null; projectId: string | null; hidden: boolean; done?: number; total?: number }

export interface KeyResultView {
  id: string;
  objectiveId: string;
  title: string;
  metricType: KeyResultMetric;
  startValue: string;
  targetValue: string;
  currentValue: string;
  unit: string | null;
  ownerId: string;
  ownerName: string | null;
  weight: number;
  dueDate: string | null;
  position: number;
  progress: number;
  linked: LinkedStat | null;
  lastCheckInAt: Date | null;
  lastConfidence: number | null;
  needsCheckIn: boolean;
  canEdit: boolean;
  createdAt: Date;
}

export interface ObjectiveView {
  id: string;
  cycleId: string;
  cycle: { id: string; name: string; status: string; startDate: string | null; endDate: string | null };
  level: string;
  title: string;
  description: string | null;
  ownerId: string;
  ownerName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  parentId: string | null;
  parentTitle: string | null;
  visibility: string;
  status: ObjectiveStatus;
  statusManual: boolean;
  progress: number;
  keyResults: KeyResultView[];
  canEdit: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** KST 날짜 (YYYY-MM-DD) */
export function kstYmd(d: Date = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/**
 * 목표·성과 관리(OKR) — 주기, 목표, 핵심 결과(KR), 체크인, 업무 연결, 정렬 트리, 다음 주기 복사.
 * 진행률 계산은 @oogam/shared 의 순수 함수(goal-progress)를 그대로 쓴다.
 */
@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly entityAccess: EntityAccessService,
  ) {}

  // ───────────── 주기 ─────────────
  async listCycles(auth: AuthContext) {
    const cycles = await this.prisma.goalCycle.findMany({ where: { organizationId: auth.organizationId }, orderBy: [{ startDate: 'desc' }, { name: 'asc' }] });
    const counts = await this.prisma.objective.groupBy({
      by: ['cycleId'],
      where: { AND: [objectiveVisibleWhere(auth), { cycleId: { in: cycles.map((c) => c.id) } }] },
      _count: { _all: true },
    });
    const byCycle = new Map(counts.map((c) => [c.cycleId, c._count._all]));
    return cycles.map((c) => ({ ...this.cycleView(c), objectiveCount: byCycle.get(c.id) ?? 0 }));
  }

  private cycleView(c: GoalCycle) {
    return { id: c.id, name: c.name, startDate: ymd(c.startDate), endDate: ymd(c.endDate), status: c.status, closedAt: c.closedAt, createdAt: c.createdAt };
  }

  private assertAdmin(auth: AuthContext) {
    if (!isGoalAdmin(auth)) throw new ForbiddenException('목표 주기는 목표 관리 권한자(대표·경영진)만 관리할 수 있습니다.');
  }

  async createCycle(auth: AuthContext, dto: CreateCycleDto) {
    this.assertAdmin(auth);
    if (dto.endDate < dto.startDate) throw new BadRequestException('종료일은 시작일보다 빠를 수 없습니다.');
    const status = dto.status ?? 'PLANNING';
    const c = await this.prisma.goalCycle.create({
      data: {
        organizationId: auth.organizationId, name: dto.name.trim(), startDate: dateOnly(dto.startDate), endDate: dateOnly(dto.endDate),
        status, closedAt: status === 'CLOSED' ? new Date() : null, createdById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'goal.cycle.created', { entityType: 'goal_cycle', entityId: c.id, metadata: { name: c.name, status } });
    return this.cycleView(c);
  }

  async updateCycle(auth: AuthContext, id: string, dto: UpdateCycleDto) {
    this.assertAdmin(auth);
    const c = await this.cycleOrThrow(auth, id);
    const start = dto.startDate ?? ymd(c.startDate)!;
    const end = dto.endDate ?? ymd(c.endDate)!;
    if (end < start) throw new BadRequestException('종료일은 시작일보다 빠를 수 없습니다.');
    const statusChanged = dto.status !== undefined && dto.status !== c.status;
    const updated = await this.prisma.goalCycle.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.startDate ? { startDate: dateOnly(dto.startDate) } : {}),
        ...(dto.endDate ? { endDate: dateOnly(dto.endDate) } : {}),
        ...(statusChanged ? { status: dto.status, closedAt: dto.status === 'CLOSED' ? new Date() : null } : {}),
      },
    });
    if (statusChanged) {
      await this.audit.forUser(auth, 'goal.cycle.status', { entityType: 'goal_cycle', entityId: id, metadata: { name: updated.name, from: c.status, to: dto.status } });
    } else if (dto.name !== undefined || dto.startDate || dto.endDate) {
      await this.audit.forUser(auth, 'goal.cycle.updated', { entityType: 'goal_cycle', entityId: id, metadata: { name: updated.name } });
    }
    return this.cycleView(updated);
  }

  private async cycleOrThrow(auth: AuthContext, id: string) {
    const c = await this.prisma.goalCycle.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!c) throw new NotFoundException('목표 주기를 찾을 수 없습니다.');
    return c;
  }

  // ───────────── 진행률 계산 ─────────────
  /** LINKED_TASKS KR 의 연결 업무 완료/전체 수 (직접 연결 업무 ∪ 연결 프로젝트의 업무, 삭제 제외) */
  private async linkedStats(organizationId: string, krs: { id: string; metricType: KeyResultMetric; links: { taskId: string | null; projectId: string | null }[] }[]) {
    const target = krs.filter((k) => k.metricType === 'LINKED_TASKS');
    const out = new Map<string, LinkedStat>();
    if (!target.length) return out;
    const taskIds = [...new Set(target.flatMap((k) => k.links.map((l) => l.taskId).filter((x): x is string => !!x)))];
    const projectIds = [...new Set(target.flatMap((k) => k.links.map((l) => l.projectId).filter((x): x is string => !!x)))];
    const tasks = taskIds.length || projectIds.length
      ? await this.prisma.task.findMany({
          where: {
            organizationId, deletedAt: null,
            OR: [...(taskIds.length ? [{ id: { in: taskIds } }] : []), ...(projectIds.length ? [{ projectId: { in: projectIds } }] : [])],
          },
          select: { id: true, status: true, projectId: true },
        })
      : [];
    for (const k of target) {
      const tIds = new Set(k.links.map((l) => l.taskId).filter(Boolean));
      const pIds = new Set(k.links.map((l) => l.projectId).filter(Boolean));
      const mine = tasks.filter((t) => tIds.has(t.id) || (t.projectId && pIds.has(t.projectId)));
      out.set(k.id, { done: mine.filter((t) => t.status === 'DONE').length, total: mine.length });
    }
    return out;
  }

  private krProgress(kr: { metricType: KeyResultMetric; startValue: Prisma.Decimal; targetValue: Prisma.Decimal; currentValue: Prisma.Decimal }, linked?: LinkedStat) {
    return keyResultProgress({
      metricType: kr.metricType as GoalMetricType,
      startValue: num(kr.startValue), targetValue: num(kr.targetValue), currentValue: num(kr.currentValue),
      linkedDone: linked?.done, linkedTotal: linked?.total,
    });
  }

  private computeStatus(o: { statusManual: boolean; status: ObjectiveStatus; cycle: GoalCycle }, progress: number, confidences: number[], now = new Date()): ObjectiveStatus {
    if (o.statusManual) return o.status;
    return computeObjectiveStatus({ progress, elapsed: cycleElapsed(ymd(o.cycle.startDate)!, ymd(o.cycle.endDate)!, now), confidences });
  }

  /** 목표 행 → 화면용 (진행률·상태·이름·편집 가능 여부) */
  private async decorate(auth: AuthContext, rows: ObjectiveRow[]): Promise<ObjectiveView[]> {
    const allKrs = rows.flatMap((r) => r.keyResults);
    const linked = await this.linkedStats(auth.organizationId, allKrs);
    const userIds = [...new Set([...rows.map((r) => r.ownerId), ...allKrs.map((k) => k.ownerId)])];
    const deptIds = [...new Set(rows.map((r) => r.departmentId).filter((x): x is string => !!x))];
    const parentIds = [...new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x))];
    const [users, depts, parents] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      deptIds.length ? this.prisma.department.findMany({ where: { id: { in: deptIds } }, select: { id: true, name: true } }) : [],
      parentIds.length
        ? this.prisma.objective.findMany({ where: { id: { in: parentIds } }, select: { id: true, title: true, organizationId: true, ownerId: true, departmentId: true, visibility: true, level: true, deletedAt: true } })
        : [],
    ]);
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const deptName = new Map(depts.map((d) => [d.id, d.name]));
    const parentMap = new Map(parents.map((p) => [p.id, p]));
    const now = new Date();
    return rows.map((o) => {
      const krs = o.keyResults.map((k) => this.krView(auth, o, k, linked.get(k.id), userName, now));
      const progress = weightedProgress(krs.map((k) => ({ progress: k.progress, weight: k.weight })));
      const confidences = krs.map((k) => k.lastConfidence).filter((c): c is number => c !== null);
      const parent = o.parentId ? parentMap.get(o.parentId) : undefined;
      return {
        id: o.id,
        cycleId: o.cycleId,
        cycle: { id: o.cycle.id, name: o.cycle.name, status: o.cycle.status, startDate: ymd(o.cycle.startDate), endDate: ymd(o.cycle.endDate) },
        level: o.level,
        title: o.title,
        description: o.description,
        ownerId: o.ownerId,
        ownerName: userName.get(o.ownerId) ?? null,
        departmentId: o.departmentId,
        departmentName: o.departmentId ? deptName.get(o.departmentId) ?? null : null,
        parentId: o.parentId,
        // 볼 수 없는 상위 목표는 제목을 숨긴다
        parentTitle: parent && canViewObjective(auth, parent) ? parent.title : null,
        visibility: o.visibility,
        status: this.computeStatus(o, progress, confidences, now),
        statusManual: o.statusManual,
        progress: round4(progress),
        keyResults: krs,
        canEdit: canEditObjective(auth, o, o.cycle.status),
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      };
    });
  }

  private krView(auth: AuthContext, o: ObjectiveRow, k: KrRow, linked: LinkedStat | undefined, userName: Map<string, string>, now: Date): KeyResultView {
    const progress = this.krProgress(k, linked);
    return {
      id: k.id,
      objectiveId: k.objectiveId,
      title: k.title,
      metricType: k.metricType,
      startValue: k.startValue.toString(),
      targetValue: k.targetValue.toString(),
      currentValue: k.currentValue.toString(),
      unit: k.unit,
      ownerId: k.ownerId,
      ownerName: userName.get(k.ownerId) ?? null,
      weight: k.weight,
      dueDate: ymd(k.dueDate),
      position: k.position,
      progress: round4(progress),
      linked: k.metricType === 'LINKED_TASKS' ? linked ?? { done: 0, total: 0 } : null,
      lastCheckInAt: k.lastCheckInAt,
      lastConfidence: k.checkIns[0]?.confidence ?? null,
      needsCheckIn: o.cycle.status === 'ACTIVE' && progress < 1 && needsCheckIn(k.lastCheckInAt, k.createdAt, now),
      canEdit: canEditKeyResult(auth, o, k, o.cycle.status),
      createdAt: k.createdAt,
    };
  }

  // ───────────── 목표 조회 ─────────────
  async listObjectives(auth: AuthContext, q: ObjectiveQueryDto) {
    const where: Prisma.ObjectiveWhereInput = {
      AND: [
        objectiveVisibleWhere(auth),
        {
          ...(q.cycleId ? { cycleId: q.cycleId } : {}),
          ...(q.level ? { level: q.level } : {}),
          ...(q.departmentId ? { departmentId: q.departmentId } : {}),
          ...(q.mine === 'true' ? { OR: [{ ownerId: auth.userId }, { keyResults: { some: { ownerId: auth.userId, deletedAt: null } } }] } : {}),
          ...(q.q ? { title: { contains: q.q, mode: 'insensitive' as const } } : {}),
        },
      ],
    };
    const rows = await this.prisma.objective.findMany({ where, include: OBJECTIVE_INCLUDE, orderBy: [{ level: 'asc' }, { createdAt: 'asc' }], take: 500 });
    return this.decorate(auth, rows);
  }

  /** 정렬 트리 (회사 → 팀 → 개인). 볼 수 없는 상위 목표 아래의 목표는 최상위로 올린다. 롤업은 표시 전용 */
  async tree(auth: AuthContext, cycleId: string) {
    await this.cycleOrThrow(auth, cycleId);
    const rows = await this.prisma.objective.findMany({
      where: { AND: [objectiveVisibleWhere(auth), { cycleId }] }, include: OBJECTIVE_INCLUDE, orderBy: [{ level: 'asc' }, { createdAt: 'asc' }],
    });
    const views = await this.decorate(auth, rows);
    type Node = Omit<ObjectiveView, 'keyResults'> & { keyResultCount: number; rollup: number | null; effectiveProgress: number; children: Node[] };
    const nodes = new Map<string, Node>();
    for (const v of views) {
      const { keyResults, ...rest } = v;
      nodes.set(v.id, { ...rest, keyResultCount: keyResults.length, rollup: null, effectiveProgress: v.progress, children: [] });
    }
    const roots: Node[] = [];
    for (const n of nodes.values()) {
      const parent = n.parentId ? nodes.get(n.parentId) : undefined;
      if (parent) parent.children.push(n);
      else roots.push(n);
    }
    const toRollup = (n: Node): RollupNode => ({ id: n.id, progress: n.progress, hasKeyResults: n.keyResultCount > 0, status: n.status, children: n.children.map(toRollup) });
    const fill = (n: Node) => {
      n.children.forEach(fill);
      const r = toRollup(n);
      const ru = rollupProgress(r);
      n.rollup = ru === null ? null : round4(ru);
      n.effectiveProgress = round4(effectiveProgress(r));
    };
    roots.forEach(fill);
    return roots;
  }

  private async objectiveRow(auth: AuthContext, id: string): Promise<ObjectiveRow> {
    const o = await this.prisma.objective.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null }, include: OBJECTIVE_INCLUDE });
    // 볼 수 없는 목표는 존재 자체를 숨긴다
    if (!o || !canViewObjective(auth, o)) throw new NotFoundException('목표를 찾을 수 없습니다.');
    return o;
  }

  async detail(auth: AuthContext, id: string) {
    const o = await this.objectiveRow(auth, id);
    const [view] = await this.decorate(auth, [o]);
    const krIds = o.keyResults.map((k) => k.id);
    const [checkIns, childRows] = await Promise.all([
      krIds.length
        ? this.prisma.keyResultCheckIn.findMany({ where: { keyResultId: { in: krIds } }, orderBy: { createdAt: 'desc' }, take: 300 })
        : [],
      this.prisma.objective.findMany({ where: { AND: [objectiveVisibleWhere(auth), { parentId: id }] }, include: OBJECTIVE_INCLUDE, orderBy: { createdAt: 'asc' } }),
    ]);
    const authors = await this.userNames(checkIns.map((c) => c.authorId));
    const children = await this.decorate(auth, childRows);
    const childRollup = rollupProgress({
      id, progress: view.progress, hasKeyResults: view.keyResults.length > 0, status: view.status,
      children: children.map((c) => ({ id: c.id, progress: c.progress, hasKeyResults: c.keyResults.length > 0, status: c.status })),
    });
    const links = await this.linkViews(auth, o.keyResults);
    return {
      ...view,
      rollup: childRollup === null ? null : round4(childRollup),
      children: children.map(({ keyResults, ...c }) => ({ ...c, keyResultCount: keyResults.length })),
      keyResults: view.keyResults.map((k) => ({
        ...k,
        checkIns: checkIns
          .filter((c) => c.keyResultId === k.id)
          .slice(0, 50)
          .map((c) => ({ id: c.id, value: c.value.toString(), progress: Number(c.progress), confidence: c.confidence, comment: c.comment, authorId: c.authorId, authorName: authors.get(c.authorId) ?? null, createdAt: c.createdAt })),
        links: links.get(k.id) ?? [],
      })),
    };
  }

  private async userNames(ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** 연결된 업무·프로젝트 (보는 사람이 열람할 수 없는 항목은 제목을 숨긴다) */
  private async linkViews(auth: AuthContext, krs: KrRow[]) {
    const out = new Map<string, LinkView[]>();
    const taskIds = [...new Set(krs.flatMap((k) => k.links.map((l) => l.taskId).filter((x): x is string => !!x)))];
    const projectIds = [...new Set(krs.flatMap((k) => k.links.map((l) => l.projectId).filter((x): x is string => !!x)))];
    const [tasks, projects, projectTasks] = await Promise.all([
      taskIds.length ? this.prisma.task.findMany({ where: { id: { in: taskIds }, organizationId: auth.organizationId, deletedAt: null }, select: { id: true, title: true, status: true, projectId: true } }) : [],
      projectIds.length ? this.prisma.project.findMany({ where: { id: { in: projectIds }, organizationId: auth.organizationId, deletedAt: null }, select: { id: true, key: true, name: true, status: true } }) : [],
      projectIds.length
        ? this.prisma.task.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: projectIds }, deletedAt: null }, _count: { _all: true } })
        : [],
    ]);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const canTask = new Map<string, boolean>();
    for (const t of tasks) canTask.set(t.id, await this.entityAccess.can(auth, 'TASK', t.id, 'view'));
    const canProject = new Map<string, boolean>();
    for (const p of projects) canProject.set(p.id, await this.entityAccess.can(auth, 'PROJECT', p.id, 'view'));
    for (const k of krs) {
      const list = k.links.flatMap((l): LinkView[] => {
        if (l.taskId) {
          const t = taskMap.get(l.taskId);
          if (!t) return [];
          const visible = !!canTask.get(t.id);
          return [{ id: l.id, kind: 'TASK' as const, targetId: t.id, title: visible ? t.title : null, status: t.status, projectId: visible ? t.projectId : null, hidden: !visible }];
        }
        if (l.projectId) {
          const p = projectMap.get(l.projectId);
          if (!p) return [];
          const visible = !!canProject.get(p.id);
          const counts = projectTasks.filter((g) => g.projectId === p.id);
          const total = counts.reduce((n, g) => n + g._count._all, 0);
          const done = counts.filter((g) => g.status === 'DONE').reduce((n, g) => n + g._count._all, 0);
          return [{ id: l.id, kind: 'PROJECT' as const, targetId: p.id, title: visible ? `[${p.key}] ${p.name}` : null, status: p.status, projectId: visible ? p.id : null, hidden: !visible, done, total }];
        }
        return [];
      });
      out.set(k.id, list);
    }
    return out;
  }

  // ───────────── 목표 생성·수정·삭제 ─────────────
  /** 사용자 기준 열람 판단용 속성 (KR 담당자 지정 시 그 사람이 목표를 볼 수 있는지 확인) */
  private async viewerFor(organizationId: string, userId: string) {
    const m = await this.prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { roleId: true, departmentId: true, employmentStatus: true, user: { select: { status: true, deletedAt: true } } },
    });
    if (!m || m.employmentStatus === 'RESIGNED' || m.user.deletedAt || m.user.status === 'DISABLED') return null;
    const perms = await this.access.resolvePermissions({ organizationId, userId, roleId: m.roleId, departmentId: m.departmentId });
    if (!perms.has('goals.read')) return null;
    return { userId, organizationId, departmentId: m.departmentId, admin: perms.has('goals.manage') };
  }

  private async assertParent(auth: AuthContext, parentId: string, cycleId: string, level: ObjectiveAccessFields['level'], selfId?: string) {
    const parent = await this.prisma.objective.findFirst({ where: { id: parentId, organizationId: auth.organizationId, deletedAt: null } });
    if (!parent || !canViewObjective(auth, parent)) throw new BadRequestException('상위 목표를 찾을 수 없습니다.');
    if (parent.cycleId !== cycleId) throw new BadRequestException('같은 주기의 목표에만 정렬할 수 있습니다.');
    if (!canAlign(parent.level, level)) throw new BadRequestException('상위 목표는 같거나 더 높은 수준(회사 → 팀 → 개인)이어야 합니다.');
    if (selfId) {
      // 순환 방지: 새 상위에서 위로 올라가며 자기 자신이 나오면 거부
      let cur: string | null = parent.id;
      for (let i = 0; cur && i < 50; i += 1) {
        if (cur === selfId) throw new BadRequestException('자기 자신이나 하위 목표를 상위 목표로 지정할 수 없습니다.');
        const next: { parentId: string | null } | null = await this.prisma.objective.findUnique({ where: { id: cur }, select: { parentId: true } });
        cur = next?.parentId ?? null;
      }
    }
  }

  async createObjective(auth: AuthContext, dto: CreateObjectiveDto) {
    const cycle = await this.cycleOrThrow(auth, dto.cycleId);
    if (cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기에는 목표를 추가할 수 없습니다.');
    const denial = createDenialReason(auth, dto.level, dto.departmentId);
    if (denial) throw new ForbiddenException(denial);

    const ownerId = dto.ownerId ?? auth.userId;
    if (ownerId !== auth.userId && !isGoalAdmin(auth)) {
      // 팀 목표는 부서 매니저가 같은 부서원에게 맡길 수 있다. 개인 목표는 본인 것만
      if (dto.level !== 'TEAM') throw new ForbiddenException('다른 사람의 개인 목표는 만들 수 없습니다.');
    }
    const owner = await this.viewerFor(auth.organizationId, ownerId);
    if (!owner) throw new BadRequestException('담당자를 찾을 수 없습니다.');

    let departmentId: string | null = null;
    if (dto.level === 'TEAM') {
      departmentId = dto.departmentId ?? auth.departmentId;
      if (!departmentId) throw new BadRequestException('팀 목표의 부서를 선택하세요.');
      const dept = await this.prisma.department.findFirst({ where: { id: departmentId, organizationId: auth.organizationId, deletedAt: null }, select: { id: true } });
      if (!dept) throw new BadRequestException('부서를 찾을 수 없습니다.');
      if (ownerId !== auth.userId && !isGoalAdmin(auth) && owner.departmentId !== departmentId) throw new ForbiddenException('같은 부서 구성원에게만 팀 목표를 맡길 수 있습니다.');
    } else if (dto.level === 'PERSONAL') {
      departmentId = owner.departmentId;
    }
    if (dto.parentId) await this.assertParent(auth, dto.parentId, dto.cycleId, dto.level);

    const o = await this.prisma.objective.create({
      data: {
        organizationId: auth.organizationId, cycleId: dto.cycleId, level: dto.level, ownerId, departmentId, parentId: dto.parentId ?? null,
        title: dto.title.trim(), description: dto.description ?? null, visibility: dto.visibility ?? 'PUBLIC', createdById: auth.userId,
      },
    });
    if (o.level === 'COMPANY') {
      await this.audit.forUser(auth, 'goal.objective.created', { entityType: 'objective', entityId: o.id, metadata: { title: o.title, cycle: cycle.name } });
    }
    return this.detail(auth, o.id);
  }

  async updateObjective(auth: AuthContext, id: string, dto: UpdateObjectiveDto) {
    const o = await this.objectiveRow(auth, id);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 목표는 수정할 수 없습니다.');
    if (!canEditObjective(auth, o, o.cycle.status)) throw new ForbiddenException('이 목표를 수정할 권한이 없습니다.');
    const admin = isGoalAdmin(auth);
    const data: Prisma.ObjectiveUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.visibility !== undefined) data.visibility = dto.visibility;
    if (dto.status !== undefined) {
      data.status = dto.status ?? o.status;
      data.statusManual = dto.status !== null;
    }
    if (dto.ownerId !== undefined && dto.ownerId !== o.ownerId) {
      const teamLead = o.level === 'TEAM' && auth.roleRank >= MANAGER_RANK && auth.departmentId === o.departmentId;
      if (!admin && !teamLead) throw new ForbiddenException('담당자를 바꿀 권한이 없습니다.');
      const owner = await this.viewerFor(auth.organizationId, dto.ownerId);
      if (!owner) throw new BadRequestException('담당자를 찾을 수 없습니다.');
      if (!admin && owner.departmentId !== o.departmentId) throw new ForbiddenException('같은 부서 구성원에게만 팀 목표를 맡길 수 있습니다.');
      data.ownerId = dto.ownerId;
      if (o.level === 'PERSONAL') data.departmentId = owner.departmentId;
    }
    if (dto.departmentId !== undefined && dto.departmentId !== o.departmentId) {
      if (!admin || o.level !== 'TEAM') throw new ForbiddenException('팀 목표의 부서는 목표 관리 권한자만 바꿀 수 있습니다.');
      const dept = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: auth.organizationId, deletedAt: null }, select: { id: true } });
      if (!dept) throw new BadRequestException('부서를 찾을 수 없습니다.');
      data.departmentId = dto.departmentId;
    }
    if (dto.parentId !== undefined && dto.parentId !== o.parentId) {
      if (dto.parentId) await this.assertParent(auth, dto.parentId, o.cycleId, o.level, o.id);
      data.parent = dto.parentId ? { connect: { id: dto.parentId } } : { disconnect: true };
    }
    await this.prisma.objective.update({ where: { id }, data });
    if (o.level === 'COMPANY') {
      await this.audit.forUser(auth, 'goal.objective.updated', { entityType: 'objective', entityId: id, metadata: { title: dto.title ?? o.title, fields: Object.keys(dto) } });
    }
    await this.refreshStatus(id);
    return this.detail(auth, id);
  }

  async deleteObjective(auth: AuthContext, id: string) {
    const o = await this.objectiveRow(auth, id);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 목표는 삭제할 수 없습니다.');
    if (!canEditObjective(auth, o, o.cycle.status)) throw new ForbiddenException('이 목표를 삭제할 권한이 없습니다.');
    await this.prisma.$transaction([
      this.prisma.objective.update({ where: { id }, data: { deletedAt: new Date() } }),
      // 하위 목표는 정렬만 풀고 남긴다
      this.prisma.objective.updateMany({ where: { parentId: id }, data: { parentId: null } }),
    ]);
    if (o.level === 'COMPANY') await this.audit.forUser(auth, 'goal.objective.deleted', { entityType: 'objective', entityId: id, metadata: { title: o.title } });
    return { ok: true };
  }

  /** 자동 상태(statusManual=false)를 현재 진행률·자신감으로 다시 계산해 저장 (검색·알림 필터용) */
  private async refreshStatus(objectiveId: string) {
    const o = await this.prisma.objective.findUnique({ where: { id: objectiveId }, include: OBJECTIVE_INCLUDE });
    if (!o || o.statusManual) return;
    const linked = await this.linkedStats(o.organizationId, o.keyResults);
    const progress = weightedProgress(o.keyResults.map((k) => ({ progress: this.krProgress(k, linked.get(k.id)), weight: k.weight })));
    const confidences = o.keyResults.map((k) => k.checkIns[0]?.confidence).filter((c): c is number => typeof c === 'number');
    const status = this.computeStatus(o, progress, confidences);
    if (status !== o.status) await this.prisma.objective.update({ where: { id: objectiveId }, data: { status } });
  }

  // ───────────── 핵심 결과 ─────────────
  private normalizeValues(metric: KeyResultMetric, v: { startValue?: string; targetValue?: string; currentValue?: string }) {
    if (metric === 'BOOLEAN') return { startValue: '0', targetValue: '1', currentValue: v.currentValue && Number(v.currentValue) !== 0 ? '1' : '0' };
    if (metric === 'LINKED_TASKS') return { startValue: '0', targetValue: '100', currentValue: '0' };
    if (metric === 'MILESTONE') {
      const target = v.targetValue ?? '1';
      if (Number(target) < 1 || !Number.isInteger(Number(target))) throw new BadRequestException('단계(마일스톤) KR 의 목표는 1 이상의 정수여야 합니다.');
      return { startValue: '0', targetValue: target, currentValue: v.currentValue ?? '0' };
    }
    const start = v.startValue ?? '0';
    return { startValue: start, targetValue: v.targetValue ?? '100', currentValue: v.currentValue ?? start };
  }

  /** KR 담당자는 목표를 볼 수 있어야 한다 (비공개 목표는 목표 담당자·관리 권한자만) */
  private async assertKrOwner(auth: AuthContext, o: ObjectiveAccessFields, ownerId: string) {
    const viewer = await this.viewerFor(auth.organizationId, ownerId);
    if (!viewer) throw new BadRequestException('KR 담당자를 찾을 수 없습니다.');
    if (!canViewAs(viewer, o)) throw new BadRequestException('KR 담당자가 이 목표를 볼 수 없습니다. 공개 범위를 넓히거나 다른 담당자를 지정하세요.');
  }

  async createKeyResult(auth: AuthContext, objectiveId: string, dto: CreateKeyResultDto) {
    const o = await this.objectiveRow(auth, objectiveId);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 목표에는 KR 을 추가할 수 없습니다.');
    if (!canEditObjective(auth, o, o.cycle.status)) throw new ForbiddenException('이 목표에 KR 을 추가할 권한이 없습니다.');
    const ownerId = dto.ownerId ?? o.ownerId;
    if (ownerId !== o.ownerId) await this.assertKrOwner(auth, o, ownerId);
    const metric = dto.metricType ?? 'NUMBER';
    const values = this.normalizeValues(metric, dto);
    const position = o.keyResults.length ? Math.max(...o.keyResults.map((k) => k.position)) + 1 : 0;
    const kr = await this.prisma.keyResult.create({
      data: {
        objectiveId, title: dto.title.trim(), metricType: metric, ...values, unit: dto.unit ?? null, ownerId,
        weight: dto.weight ?? 1, dueDate: dto.dueDate ? dateOnly(dto.dueDate) : null, position,
      },
    });
    if (o.level === 'COMPANY') await this.audit.forUser(auth, 'goal.key_result.created', { entityType: 'key_result', entityId: kr.id, metadata: { objectiveId, title: kr.title } });
    await this.refreshStatus(objectiveId);
    return this.detail(auth, objectiveId);
  }

  private async krRow(auth: AuthContext, id: string) {
    const kr = await this.prisma.keyResult.findFirst({ where: { id, deletedAt: null, objective: { organizationId: auth.organizationId, deletedAt: null } } });
    if (!kr) throw new NotFoundException('핵심 결과를 찾을 수 없습니다.');
    const o = await this.objectiveRow(auth, kr.objectiveId);
    return { kr, o };
  }

  async updateKeyResult(auth: AuthContext, id: string, dto: UpdateKeyResultDto) {
    const { kr, o } = await this.krRow(auth, id);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 KR 은 수정할 수 없습니다.');
    if (!canEditKeyResult(auth, o, kr, o.cycle.status)) throw new ForbiddenException('이 KR 을 수정할 권한이 없습니다.');
    const data: Prisma.KeyResultUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.unit !== undefined) data.unit = dto.unit;
    if (dto.weight !== undefined) data.weight = dto.weight;
    if (dto.position !== undefined) data.position = dto.position;
    if (dto.dueDate !== undefined) data.dueDate = dto.dueDate ? dateOnly(dto.dueDate) : null;
    if (dto.metricType !== undefined || dto.startValue !== undefined || dto.targetValue !== undefined) {
      const metric = dto.metricType ?? kr.metricType;
      const values = this.normalizeValues(metric, {
        startValue: dto.startValue ?? kr.startValue.toString(),
        targetValue: dto.targetValue ?? kr.targetValue.toString(),
        currentValue: kr.currentValue.toString(),
      });
      Object.assign(data, { metricType: metric, ...values });
    }
    if (dto.ownerId !== undefined && dto.ownerId !== kr.ownerId) {
      if (!canEditObjective(auth, o, o.cycle.status)) throw new ForbiddenException('KR 담당자는 목표 편집 권한자만 바꿀 수 있습니다.');
      await this.assertKrOwner(auth, o, dto.ownerId);
      data.ownerId = dto.ownerId;
    }
    await this.prisma.keyResult.update({ where: { id }, data });
    if (o.level === 'COMPANY') await this.audit.forUser(auth, 'goal.key_result.updated', { entityType: 'key_result', entityId: id, metadata: { objectiveId: o.id, fields: Object.keys(dto) } });
    await this.refreshStatus(o.id);
    return this.detail(auth, o.id);
  }

  async deleteKeyResult(auth: AuthContext, id: string) {
    const { kr, o } = await this.krRow(auth, id);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 KR 은 삭제할 수 없습니다.');
    if (!canEditObjective(auth, o, o.cycle.status)) throw new ForbiddenException('이 KR 을 삭제할 권한이 없습니다.');
    await this.prisma.keyResult.update({ where: { id }, data: { deletedAt: new Date() } });
    if (o.level === 'COMPANY') await this.audit.forUser(auth, 'goal.key_result.deleted', { entityType: 'key_result', entityId: id, metadata: { objectiveId: o.id, title: kr.title } });
    await this.refreshStatus(o.id);
    return { ok: true };
  }

  // ───────────── 체크인 ─────────────
  async checkIn(auth: AuthContext, id: string, dto: CheckInDto) {
    const { kr, o } = await this.krRow(auth, id);
    if (o.cycle.status === 'CLOSED') throw new BadRequestException('마감된 주기의 KR 에는 체크인할 수 없습니다.');
    if (!canEditKeyResult(auth, o, kr, o.cycle.status)) throw new ForbiddenException('이 KR 에 체크인할 권한이 없습니다.');
    let value: string;
    let progress: number;
    if (kr.metricType === 'LINKED_TASKS') {
      const linked = (await this.linkedStats(auth.organizationId, [{ id: kr.id, metricType: kr.metricType, links: await this.prisma.keyResultLink.findMany({ where: { keyResultId: id } }) }])).get(id);
      progress = this.krProgress(kr, linked);
      value = String(round4(progress * 100));
    } else {
      if (dto.value === undefined) throw new BadRequestException('현재 값을 입력하세요.');
      value = dto.value;
      if (kr.metricType === 'BOOLEAN' && value !== '0' && value !== '1') throw new BadRequestException('달성 여부는 0(미달성) 또는 1(달성)이어야 합니다.');
      progress = this.krProgress({ ...kr, currentValue: new Prisma.Decimal(value) });
    }
    const now = new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      const c = await tx.keyResultCheckIn.create({
        data: { keyResultId: id, value, progress: round4(progress), confidence: dto.confidence, comment: dto.comment ?? null, authorId: auth.userId, createdAt: now },
      });
      await tx.keyResult.update({ where: { id }, data: { lastCheckInAt: now, ...(kr.metricType === 'LINKED_TASKS' ? {} : { currentValue: value }) } });
      return c;
    });
    await this.refreshStatus(o.id);
    return { id: created.id, value: created.value.toString(), progress: round4(progress), confidence: created.confidence, comment: created.comment, createdAt: created.createdAt };
  }

  async checkIns(auth: AuthContext, id: string) {
    const { kr } = await this.krRow(auth, id);
    const rows = await this.prisma.keyResultCheckIn.findMany({ where: { keyResultId: kr.id }, orderBy: { createdAt: 'asc' }, take: 500 });
    const names = await this.userNames(rows.map((r) => r.authorId));
    return rows.map((c) => ({ id: c.id, value: c.value.toString(), progress: Number(c.progress), confidence: c.confidence, comment: c.comment, authorId: c.authorId, authorName: names.get(c.authorId) ?? null, createdAt: c.createdAt }));
  }

  // ───────────── 업무·프로젝트 연결 ─────────────
  async addLink(auth: AuthContext, id: string, dto: CreateLinkDto) {
    if (!dto.taskId === !dto.projectId) throw new BadRequestException('업무 또는 프로젝트 중 하나를 지정하세요.');
    const { kr, o } = await this.krRow(auth, id);
    if (!canEditKeyResult(auth, o, kr, o.cycle.status)) throw new ForbiddenException('이 KR 을 수정할 권한이 없습니다.');
    const ok = dto.taskId ? await this.entityAccess.can(auth, 'TASK', dto.taskId, 'view') : await this.entityAccess.can(auth, 'PROJECT', dto.projectId!, 'view');
    if (!ok) throw new BadRequestException(dto.taskId ? '업무를 찾을 수 없습니다.' : '프로젝트를 찾을 수 없습니다.');
    await this.prisma.keyResultLink.create({ data: { keyResultId: id, taskId: dto.taskId ?? null, projectId: dto.projectId ?? null, createdById: auth.userId } });
    await this.refreshStatus(o.id);
    return this.detail(auth, o.id);
  }

  async removeLink(auth: AuthContext, id: string, linkId: string) {
    const { kr, o } = await this.krRow(auth, id);
    if (!canEditKeyResult(auth, o, kr, o.cycle.status)) throw new ForbiddenException('이 KR 을 수정할 권한이 없습니다.');
    const r = await this.prisma.keyResultLink.deleteMany({ where: { id: linkId, keyResultId: id } });
    if (!r.count) throw new NotFoundException('연결을 찾을 수 없습니다.');
    await this.refreshStatus(o.id);
    return { ok: true };
  }

  // ───────────── 대시보드 ─────────────
  /** '내 목표' 카드: 진행 중 주기의 내 목표 진행률 + 체크인이 필요한 내 KR */
  async mySummary(auth: AuthContext) {
    const active = { status: 'ACTIVE' as const };
    const [objectives, krObjectives] = await Promise.all([
      this.prisma.objective.findMany({
        where: { organizationId: auth.organizationId, deletedAt: null, ownerId: auth.userId, cycle: active },
        include: OBJECTIVE_INCLUDE, orderBy: [{ level: 'asc' }, { createdAt: 'asc' }], take: 20,
      }),
      this.prisma.objective.findMany({
        where: { AND: [objectiveVisibleWhere(auth), { cycle: active, keyResults: { some: { ownerId: auth.userId, deletedAt: null } } }] },
        include: OBJECTIVE_INCLUDE, take: 50,
      }),
    ]);
    const all = new Map<string, ObjectiveRow>([...objectives, ...krObjectives].map((o) => [o.id, o]));
    const views = await this.decorate(auth, [...all.values()]);
    const mine = views.filter((v) => v.ownerId === auth.userId && v.status !== 'CANCELED');
    const needCheckIn = views.flatMap((v) =>
      v.keyResults
        .filter((k) => k.ownerId === auth.userId && k.needsCheckIn && v.status !== 'CANCELED' && v.status !== 'DONE')
        .map((k) => ({ id: k.id, title: k.title, objectiveId: v.id, objectiveTitle: v.title, progress: k.progress, lastCheckInAt: k.lastCheckInAt })),
    );
    return {
      objectives: mine.map((v) => ({ id: v.id, title: v.title, level: v.level, cycleName: v.cycle.name, progress: v.progress, status: v.status, keyResultCount: v.keyResults.length })),
      needCheckIn: needCheckIn.slice(0, 10),
      needCheckInCount: needCheckIn.length,
    };
  }

  // ───────────── 다음 주기로 복사 ─────────────
  /**
   * 마감된 주기의 미완료 목표·KR 을 다른(마감 전) 주기로 복사한다.
   * - 목표 관리 권한자: 전체 미완료 목표, 그 밖: 본인이 담당한 목표만
   * - 완료(100%)·취소된 목표, 완료된 KR 은 복사하지 않는다. 숫자형 KR 은 마지막 값을 새 시작 값으로 이어 받는다.
   * - 같은 목표를 같은 대상 주기에 두 번 복사하지 않는다(copiedFromId). 상위 목표도 함께 복사되면 정렬을 이어 준다.
   */
  async copyCycle(auth: AuthContext, sourceId: string, dto: CopyCycleDto) {
    const source = await this.cycleOrThrow(auth, sourceId);
    const target = await this.cycleOrThrow(auth, dto.targetCycleId);
    if (source.id === target.id) throw new BadRequestException('다른 주기를 대상으로 선택하세요.');
    if (source.status !== 'CLOSED') throw new BadRequestException('마감된 주기만 다음 주기로 복사할 수 있습니다.');
    if (target.status === 'CLOSED') throw new BadRequestException('마감된 주기로는 복사할 수 없습니다.');
    const admin = isGoalAdmin(auth);
    if (!admin && auth.roleRank < 40) throw new ForbiddenException('목표를 복사할 권한이 없습니다.');
    const rows = await this.prisma.objective.findMany({
      where: {
        AND: [
          objectiveVisibleWhere(auth),
          { cycleId: source.id, ...(admin ? {} : { ownerId: auth.userId }), ...(dto.objectiveIds?.length ? { id: { in: dto.objectiveIds } } : {}) },
        ],
      },
      include: OBJECTIVE_INCLUDE,
      orderBy: [{ level: 'asc' }, { createdAt: 'asc' }],
    });
    const views = new Map((await this.decorate(auth, rows)).map((v) => [v.id, v]));
    const unfinished = rows.filter((r) => {
      const v = views.get(r.id)!;
      return v.status !== 'DONE' && v.status !== 'CANCELED' && v.progress < 1;
    });
    const already = await this.prisma.objective.findMany({
      where: { cycleId: target.id, copiedFromId: { in: rows.map((r) => r.id) }, deletedAt: null },
      select: { id: true, copiedFromId: true },
    });
    const idMap = new Map(already.map((a) => [a.copiedFromId!, a.id]));
    const todo = unfinished.filter((r) => !idMap.has(r.id));
    const created: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const r of todo) {
        const n = await tx.objective.create({
          data: {
            organizationId: auth.organizationId, cycleId: target.id, level: r.level, ownerId: r.ownerId, departmentId: r.departmentId,
            title: r.title, description: r.description, visibility: r.visibility, copiedFromId: r.id, createdById: auth.userId,
          },
        });
        idMap.set(r.id, n.id);
        created.push(n.id);
        const v = views.get(r.id)!;
        let position = 0;
        for (const k of r.keyResults) {
          const kv = v.keyResults.find((x) => x.id === k.id);
          if (kv && kv.progress >= 1) continue;
          const carry = k.metricType === 'NUMBER' || k.metricType === 'PERCENT' || k.metricType === 'CURRENCY';
          const nk = await tx.keyResult.create({
            data: {
              objectiveId: n.id, title: k.title, metricType: k.metricType,
              startValue: carry ? k.currentValue : k.startValue, targetValue: k.targetValue, currentValue: k.metricType === 'LINKED_TASKS' ? 0 : k.currentValue,
              unit: k.unit, ownerId: k.ownerId, weight: k.weight, dueDate: null, position: position++, copiedFromId: k.id,
            },
          });
          if (k.links.length) {
            await tx.keyResultLink.createMany({ data: k.links.map((l) => ({ keyResultId: nk.id, taskId: l.taskId, projectId: l.projectId, createdById: auth.userId })) });
          }
        }
      }
      // 정렬 이어 주기: 원본의 상위 목표도 대상 주기에 복사돼 있으면 연결
      for (const r of todo) {
        const parentNew = r.parentId ? idMap.get(r.parentId) : undefined;
        if (parentNew) await tx.objective.update({ where: { id: idMap.get(r.id)! }, data: { parentId: parentNew } });
      }
    });
    await this.audit.forUser(auth, 'goal.cycle.copied', {
      entityType: 'goal_cycle', entityId: target.id, metadata: { from: source.name, to: target.name, copied: created.length, skipped: unfinished.length - todo.length },
    });
    return { copied: created.length, skipped: unfinished.length - todo.length, objectiveIds: created };
  }
}
