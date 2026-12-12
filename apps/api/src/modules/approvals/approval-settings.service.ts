import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalType, Prisma, type ApprovalRule, type ApprovalTemplate } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateRuleDto, CreateTemplateDto, RuleStepDto, RuleStepKind, TemplateQueryDto, UpdateRuleDto, UpdateTemplateDto,
} from './dto/approval-settings.dto';

type Db = Prisma.TransactionClient | PrismaService;

export interface RuleStep { kind: RuleStepKind; userId?: string; roleKey?: string }

/** 결재선 단계 해석 결과 (작성 화면 미리보기·관리 화면 표시용) */
export interface ResolvedStep {
  kind: RuleStepKind;
  userId?: string;
  roleKey?: string;
  /** 해석된 결재자 (없으면 건너뜀) */
  approverId: string | null;
  /** 건너뛴 이유 (기안자 본인·중복·대상 없음) */
  skipped?: 'requester' | 'duplicate' | 'unresolved';
}

export interface RuleMatch {
  rule: { id: string; name: string; description: string | null; locked: boolean } | null;
  approverIds: string[];
  steps: ResolvedStep[];
}

/** 활성 구성원 조건: 퇴사 아님 + 계정 활성 */
const activeMember = (organizationId: string): Prisma.MembershipWhereInput => ({
  organizationId,
  employmentStatus: { not: 'RESIGNED' },
  user: { status: 'ACTIVE', deletedAt: null },
});

const userLite = { select: { id: true, name: true, email: true, avatarUrl: true } } as const;

/**
 * 결재 양식 템플릿 + 전결 규정(위임 전결).
 *
 * 규정 매칭: 같은 문서 종류 + 금액 구간(최소 이상, 최대 미만, 금액 미입력은 0원) + 기안자 부서(지정 시).
 * 여러 개가 맞으면 "가장 구체적인" 규정 하나를 쓴다:
 *   1) 부서 지정 규정 > 전 부서 규정
 *   2) 금액 구간이 있는 규정 > 구간 없는 규정
 *   3) 우선순위(priority) 작은 값
 *   4) 먼저 만든 규정
 */
@Injectable()
export class ApprovalSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ───────────────────────── 양식 ─────────────────────────

  private presentTemplate(t: ApprovalTemplate) {
    return {
      id: t.id,
      name: t.name,
      type: t.type,
      description: t.description,
      titleTemplate: t.titleTemplate,
      bodyTemplate: t.bodyTemplate,
      amountRequired: t.amountRequired,
      defaultApproverIds: t.defaultApproverIds,
      isActive: t.isActive,
      sortOrder: t.sortOrder,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  async listTemplates(auth: AuthContext, q: TemplateQueryDto) {
    const all = q.includeInactive === 'true';
    if (all && !auth.permissions.has('approvals.manage')) throw new ForbiddenException('결재 양식 관리 권한이 없습니다.');
    const rows = await this.prisma.approvalTemplate.findMany({
      where: { organizationId: auth.organizationId, ...(all ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => this.presentTemplate(t));
  }

  /** 기본 결재선 검증: 같은 조직의 활성 구성원만 */
  private async assertActiveUsers(organizationId: string, ids: string[], db: Db = this.prisma) {
    if (!ids.length) return;
    const count = await db.membership.count({ where: { ...activeMember(organizationId), userId: { in: ids } } });
    if (count !== new Set(ids).size) throw new BadRequestException('조직의 활성 구성원만 결재자로 지정할 수 있습니다.');
  }

  async createTemplate(auth: AuthContext, dto: CreateTemplateDto) {
    await this.assertActiveUsers(auth.organizationId, dto.defaultApproverIds ?? []);
    const t = await this.prisma.approvalTemplate.create({
      data: {
        organizationId: auth.organizationId,
        name: dto.name,
        type: dto.type ?? 'GENERAL',
        description: dto.description ?? null,
        titleTemplate: dto.titleTemplate ?? null,
        bodyTemplate: dto.bodyTemplate ?? '',
        amountRequired: dto.amountRequired ?? false,
        defaultApproverIds: dto.defaultApproverIds ?? [],
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        createdById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'approval.template.created', { entityType: 'approval_template', entityId: t.id, metadata: { name: t.name } });
    return this.presentTemplate(t);
  }

  async updateTemplate(auth: AuthContext, id: string, dto: UpdateTemplateDto) {
    const before = await this.prisma.approvalTemplate.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!before) throw new NotFoundException('결재 양식을 찾을 수 없습니다.');
    if (dto.defaultApproverIds) await this.assertActiveUsers(auth.organizationId, dto.defaultApproverIds);
    const t = await this.prisma.approvalTemplate.update({
      where: { id },
      data: {
        name: dto.name,
        type: dto.type,
        description: dto.description,
        titleTemplate: dto.titleTemplate,
        bodyTemplate: dto.bodyTemplate,
        amountRequired: dto.amountRequired,
        defaultApproverIds: dto.defaultApproverIds,
        isActive: dto.isActive,
        sortOrder: dto.sortOrder,
      },
    });
    const action = dto.isActive === false && before.isActive ? 'approval.template.disabled' : 'approval.template.updated';
    await this.audit.forUser(auth, action, { entityType: 'approval_template', entityId: id, metadata: { name: t.name } });
    return this.presentTemplate(t);
  }

  /** 결재 작성 시 사용할 양식 (활성·같은 조직) */
  async removeTemplate(auth: AuthContext, id: string) {
    const t = await this.prisma.approvalTemplate.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!t) throw new NotFoundException('결재 양식을 찾을 수 없습니다.');
    const used = await this.prisma.approvalRequest.count({ where: { templateId: id } });
    if (used) throw new ConflictException(`이 양식으로 작성된 결재가 ${used}건 있어 삭제할 수 없습니다. 대신 사용 중지하세요.`);
    await this.prisma.approvalTemplate.delete({ where: { id } });
    await this.audit.forUser(auth, 'approval.template.deleted', { entityType: 'approval_template', entityId: id, metadata: { name: t.name } });
    return { ok: true };
  }

  async activeTemplate(organizationId: string, id: string) {
    const t = await this.prisma.approvalTemplate.findFirst({ where: { id, organizationId, isActive: true } });
    if (!t) throw new BadRequestException('결재 양식을 찾을 수 없거나 사용 중지되었습니다.');
    return t;
  }

  // ───────────────────────── 전결 규정 ─────────────────────────

  private async presentRules(organizationId: string, rules: ApprovalRule[]) {
    const steps = rules.flatMap((r) => r.steps as unknown as RuleStep[]);
    const userIds = [...new Set(steps.map((s) => s.userId).filter(Boolean) as string[])];
    const deptIds = [...new Set(rules.map((r) => r.departmentId).filter(Boolean) as string[])];
    const [users, depts, roles] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, ...userLite }) : [],
      deptIds.length ? this.prisma.department.findMany({ where: { id: { in: deptIds }, organizationId }, select: { id: true, name: true } }) : [],
      this.prisma.role.findMany({ where: { organizationId }, select: { key: true, name: true } }),
    ]);
    const u = new Map(users.map((x) => [x.id, x]));
    const d = new Map(depts.map((x) => [x.id, x]));
    const rl = new Map(roles.map((x) => [x.key, x.name]));
    return rules.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      type: r.type,
      minAmount: r.minAmount ? r.minAmount.toFixed(2) : null,
      maxAmount: r.maxAmount ? r.maxAmount.toFixed(2) : null,
      departmentId: r.departmentId,
      department: r.departmentId ? d.get(r.departmentId) ?? null : null,
      steps: (r.steps as unknown as RuleStep[]).map((s) => ({
        kind: s.kind,
        userId: s.userId ?? null,
        roleKey: s.roleKey ?? null,
        user: s.userId ? u.get(s.userId) ?? null : null,
        roleName: s.roleKey ? rl.get(s.roleKey) ?? s.roleKey : null,
      })),
      locked: r.locked,
      priority: r.priority,
      isActive: r.isActive,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  async listRules(auth: AuthContext) {
    const rules = await this.prisma.approvalRule.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: [{ type: 'asc' }, { priority: 'asc' }, { createdAt: 'asc' }],
    });
    return this.presentRules(auth.organizationId, rules);
  }

  private async validateRule(auth: AuthContext, r: { minAmount: string | null; maxAmount: string | null; departmentId: string | null; steps: RuleStepDto[] }) {
    const min = r.minAmount == null ? null : new Prisma.Decimal(r.minAmount);
    const max = r.maxAmount == null ? null : new Prisma.Decimal(r.maxAmount);
    if ((min && min.isNegative()) || (max && max.isNegative())) throw new BadRequestException('금액은 0 이상이어야 합니다.');
    if (min && max && !min.lessThan(max)) throw new BadRequestException('최소 금액은 최대 금액보다 작아야 합니다.');
    if (r.departmentId && !(await this.prisma.department.count({ where: { id: r.departmentId, organizationId: auth.organizationId, deletedAt: null } }))) {
      throw new BadRequestException('부서를 찾을 수 없습니다.');
    }
    const steps: RuleStep[] = r.steps.map((s) => (
      s.kind === 'USER' ? { kind: 'USER', userId: s.userId } : s.kind === 'ROLE' ? { kind: 'ROLE', roleKey: s.roleKey } : { kind: 'DEPT_HEAD' }
    ));
    const userIds = steps.filter((s) => s.kind === 'USER').map((s) => s.userId!);
    await this.assertActiveUsers(auth.organizationId, [...new Set(userIds)]);
    const roleKeys = [...new Set(steps.filter((s) => s.kind === 'ROLE').map((s) => s.roleKey!))];
    if (roleKeys.length) {
      const n = await this.prisma.role.count({ where: { organizationId: auth.organizationId, key: { in: roleKeys } } });
      if (n !== roleKeys.length) throw new BadRequestException('역할을 찾을 수 없습니다.');
    }
    return steps;
  }

  async createRule(auth: AuthContext, dto: CreateRuleDto) {
    const steps = await this.validateRule(auth, { minAmount: dto.minAmount ?? null, maxAmount: dto.maxAmount ?? null, departmentId: dto.departmentId ?? null, steps: dto.steps });
    const r = await this.prisma.approvalRule.create({
      data: {
        organizationId: auth.organizationId,
        name: dto.name,
        description: dto.description ?? null,
        type: dto.type,
        minAmount: dto.minAmount ?? null,
        maxAmount: dto.maxAmount ?? null,
        departmentId: dto.departmentId ?? null,
        steps: steps as unknown as Prisma.InputJsonValue,
        locked: dto.locked ?? false,
        priority: dto.priority ?? 100,
        isActive: dto.isActive ?? true,
        createdById: auth.userId,
      },
    });
    await this.audit.forUser(auth, 'approval.rule.created', { entityType: 'approval_rule', entityId: r.id, metadata: { name: r.name, type: r.type, locked: r.locked } });
    return (await this.presentRules(auth.organizationId, [r]))[0];
  }

  async updateRule(auth: AuthContext, id: string, dto: UpdateRuleDto) {
    const before = await this.prisma.approvalRule.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!before) throw new NotFoundException('전결 규정을 찾을 수 없습니다.');
    const merged = {
      minAmount: dto.minAmount === undefined ? before.minAmount?.toFixed(2) ?? null : dto.minAmount,
      maxAmount: dto.maxAmount === undefined ? before.maxAmount?.toFixed(2) ?? null : dto.maxAmount,
      departmentId: dto.departmentId === undefined ? before.departmentId : dto.departmentId,
      steps: dto.steps ?? (before.steps as unknown as RuleStepDto[]),
    };
    const steps = await this.validateRule(auth, merged);
    const r = await this.prisma.approvalRule.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        type: dto.type,
        minAmount: merged.minAmount,
        maxAmount: merged.maxAmount,
        departmentId: merged.departmentId,
        steps: steps as unknown as Prisma.InputJsonValue,
        locked: dto.locked,
        priority: dto.priority,
        isActive: dto.isActive,
      },
    });
    await this.audit.forUser(auth, 'approval.rule.updated', { entityType: 'approval_rule', entityId: id, metadata: { name: r.name, locked: r.locked, isActive: r.isActive } });
    return (await this.presentRules(auth.organizationId, [r]))[0];
  }

  async removeRule(auth: AuthContext, id: string) {
    const r = await this.prisma.approvalRule.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!r) throw new NotFoundException('전결 규정을 찾을 수 없습니다.');
    const res = await this.prisma.approvalRule.deleteMany({ where: { id, organizationId: auth.organizationId } });
    if (!res.count) throw new ConflictException('이미 삭제된 규정입니다.');
    await this.audit.forUser(auth, 'approval.rule.deleted', { entityType: 'approval_rule', entityId: id, metadata: { name: r.name } });
    return { ok: true };
  }

  // ───────────────────────── 매칭·결재선 해석 ─────────────────────────

  /** 역할의 결재자: 기안자를 제외한 활성 구성원 중 가장 먼저 입사한 사람(입사일 → 등록일 → ID 순으로 결정) */
  private async resolveRole(organizationId: string, roleKey: string, requesterId: string): Promise<string | null> {
    const m = await this.prisma.membership.findFirst({
      where: { ...activeMember(organizationId), role: { key: roleKey }, userId: { not: requesterId } },
      orderBy: [{ hireDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { userId: 'asc' }],
      select: { userId: true },
    });
    return m?.userId ?? null;
  }

  /** 기안자 부서장. 기안자가 부서장이거나 부서장이 비활성이면 상위 부서의 부서장 */
  private async resolveDeptHead(organizationId: string, requesterId: string): Promise<string | null> {
    const m = await this.prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: requesterId } },
      select: { departmentId: true },
    });
    let deptId = m?.departmentId ?? null;
    for (let depth = 0; deptId && depth < 10; depth++) {
      const d = await this.prisma.department.findFirst({
        where: { id: deptId, organizationId, deletedAt: null },
        select: { managerId: true, parentId: true },
      });
      if (!d) return null;
      if (d.managerId && d.managerId !== requesterId) {
        const ok = await this.prisma.membership.count({ where: { ...activeMember(organizationId), userId: d.managerId } });
        if (ok) return d.managerId;
      }
      deptId = d.parentId;
    }
    return null;
  }

  /** 규정 단계 → 결재자 목록. 기안자 본인은 건너뛰고 중복은 첫 단계만 남긴다 */
  async resolveSteps(organizationId: string, requesterId: string, steps: RuleStep[]): Promise<{ approverIds: string[]; steps: ResolvedStep[] }> {
    const out: string[] = [];
    const resolved: ResolvedStep[] = [];
    for (const s of steps) {
      let id: string | null = null;
      if (s.kind === 'USER' && s.userId) {
        const ok = await this.prisma.membership.count({ where: { ...activeMember(organizationId), userId: s.userId } });
        id = ok ? s.userId : null;
      } else if (s.kind === 'ROLE' && s.roleKey) {
        id = await this.resolveRole(organizationId, s.roleKey, requesterId);
      } else if (s.kind === 'DEPT_HEAD') {
        id = await this.resolveDeptHead(organizationId, requesterId);
      }
      const base = { kind: s.kind, ...(s.userId ? { userId: s.userId } : {}), ...(s.roleKey ? { roleKey: s.roleKey } : {}) };
      if (!id) resolved.push({ ...base, approverId: null, skipped: 'unresolved' });
      else if (id === requesterId) resolved.push({ ...base, approverId: null, skipped: 'requester' });
      else if (out.includes(id)) resolved.push({ ...base, approverId: id, skipped: 'duplicate' });
      else {
        out.push(id);
        resolved.push({ ...base, approverId: id });
      }
    }
    return { approverIds: out, steps: resolved };
  }

  /** 기안자·문서 종류·금액에 가장 구체적으로 맞는 활성 규정 */
  async findRule(organizationId: string, requesterId: string, type: ApprovalType, amount: string | null | undefined): Promise<ApprovalRule | null> {
    const m = await this.prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: requesterId } },
      select: { departmentId: true },
    });
    const deptId = m?.departmentId ?? null;
    const amt = new Prisma.Decimal(amount || '0');
    const rules = await this.prisma.approvalRule.findMany({
      where: { organizationId, type, isActive: true, OR: [{ departmentId: null }, ...(deptId ? [{ departmentId: deptId }] : [])] },
    });
    const hits = rules.filter((r) => (!r.minAmount || amt.greaterThanOrEqualTo(r.minAmount)) && (!r.maxAmount || amt.lessThan(r.maxAmount)));
    const score = (r: ApprovalRule) => (r.departmentId ? 2 : 0) + (r.minAmount || r.maxAmount ? 1 : 0);
    hits.sort((a, b) => score(b) - score(a) || a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    return hits[0] ?? null;
  }

  async match(organizationId: string, requesterId: string, type: ApprovalType, amount: string | null | undefined): Promise<RuleMatch> {
    const rule = await this.findRule(organizationId, requesterId, type, amount);
    if (!rule) return { rule: null, approverIds: [], steps: [] };
    const r = await this.resolveSteps(organizationId, requesterId, rule.steps as unknown as RuleStep[]);
    return { rule: { id: rule.id, name: rule.name, description: rule.description, locked: rule.locked }, ...r };
  }

  /** 작성 화면용 미리보기 (결재자 이름 포함) */
  async preview(auth: AuthContext, type: ApprovalType, amount: string | undefined) {
    const m = await this.match(auth.organizationId, auth.userId, type, amount);
    const ids = [...new Set(m.steps.map((s) => s.approverId).filter(Boolean) as string[])];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, ...userLite }) : [];
    const u = new Map(users.map((x) => [x.id, x]));
    return { ...m, steps: m.steps.map((s) => ({ ...s, approver: s.approverId ? u.get(s.approverId) ?? null : null })) };
  }

  /**
   * 잠긴 규정 강제: 맞는 규정이 잠겨 있고 해석된 결재선이 있으면 결재선이 정확히 같아야 한다.
   * 반환: 적용된 규정 ID (없으면 null)
   */
  async enforce(organizationId: string, requesterId: string, type: ApprovalType, amount: string | null | undefined, approverIds: string[]): Promise<string | null> {
    const m = await this.match(organizationId, requesterId, type, amount);
    if (!m.rule) return null;
    if (m.rule.locked && m.approverIds.length) {
      const same = m.approverIds.length === approverIds.length && m.approverIds.every((id, i) => approverIds[i] === id);
      if (!same) throw new BadRequestException(`전결 규정 「${m.rule.name}」에 따라 결재선을 바꿀 수 없습니다. 규정의 결재선을 사용하세요.`);
    }
    return m.rule.id;
  }
}
