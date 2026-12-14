import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, type Survey, type SurveyOption, type SurveyQuestion } from '@prisma/client';
import { ROLE_RANK } from '@oogam/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { AutomationEventsService } from '../automations/automation-events.service';
import {
  ANONYMOUS_THRESHOLD_MESSAGE, AnswerValidationError, aggregate, answerCell, shuffle, canViewResults, effectiveStatus, resultsLocked, validateAnswers,
  type NormalizedAnswer, type RuleQuestion, type StoredAnswer,
} from './survey-rules';
import type { CreatePollDto, CreateSurveyDto, SubmitResponseDto, SurveyQueryDto, SurveyQuestionDto, UpdateSurveyDto } from './surveys.dto';
import { surveyAudienceWhere } from './survey-visibility';

type QuestionWithOptions = SurveyQuestion & { options: SurveyOption[] };
type SurveyFull = Survey & { questions: QuestionWithOptions[] };

const ACTIVE_MEMBER = { employmentStatus: { not: 'RESIGNED' as const }, user: { status: 'ACTIVE' as const, deletedAt: null } };
const CHOICE_TYPES = new Set(['SINGLE_CHOICE', 'MULTI_CHOICE', 'RANKING']);

export const ymdDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function toRuleQuestions(qs: QuestionWithOptions[]): RuleQuestion[] {
  return qs.map((q) => ({
    id: q.id, order: q.order, type: q.type, title: q.title, required: q.required, scaleMin: q.scaleMin, scaleMax: q.scaleMax, allowOther: q.allowOther,
    options: q.options.map((o) => ({ id: o.id, label: o.label, order: o.order })),
  }));
}

export function toStored(a: { questionId: string; optionIds: string[]; otherText: string | null; text: string | null; number: number | null; date: Date | null }): StoredAnswer {
  return { questionId: a.questionId, optionIds: a.optionIds, otherText: a.otherText, text: a.text, number: a.number, date: ymdDate(a.date) };
}

/**
 * 사내 설문·투표.
 *
 * 익명 설문 보호
 *  - 응답(survey_responses)에는 응답자 id·제출 시각을 저장하지 않는다 (DB 트리거로도 강제). id 는 무작위 UUID.
 *  - 1인 1응답은 별도 참여 테이블(survey_participations: surveyId+userId, 시각 없음)로 강제하며, 두 테이블을 잇는 컬럼은 없다.
 *  - 제출 트랜잭션 끝에 같은 설문의 참여·응답·답변 행을 모두 다시 써서, 시스템 컬럼(xmin)으로 순서·짝을 맞추지 못하게 한다.
 *  - 응답 3명 미만이면 결과·내보내기를 막는다(작성자 포함). 마감 전 응답 수정은 실명 설문만 가능.
 */
@Injectable()
export class SurveysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
    private readonly announcements: AnnouncementsService,
    @Optional() private readonly automation?: AutomationEventsService,
  ) {}

  /** 자동화: 설문 마감 사건 (응답 수 포함) */
  private async emitClosed(s: { id: string; organizationId: string; title: string; kind: string; authorId: string }, auto: boolean, actorId: string | null) {
    if (!this.automation) return;
    const responseCount = await this.prisma.surveyParticipation.count({ where: { surveyId: s.id } });
    this.automation.emit(s.organizationId, 'survey.closed', { surveyId: s.id, title: s.title, kind: s.kind, authorId: s.authorId, responseCount, auto }, actorId);
  }

  // ───────────── 권한·대상 ─────────────

  /** 작성자 또는 OWNER/EXECUTIVE */
  canManage(auth: AuthContext, s: Pick<Survey, 'authorId'>): boolean {
    return s.authorId === auth.userId || auth.roleRank >= ROLE_RANK.EXECUTIVE;
  }

  /** 이 사용자가 설문 대상인지 (초안은 대상 없음) */
  async inAudience(auth: AuthContext, s: Pick<Survey, 'status' | 'audience' | 'audienceDeptIds' | 'audienceUserIds' | 'announcementId'>): Promise<boolean> {
    if (s.status === 'DRAFT') return false;
    switch (s.audience) {
      case 'ALL': return true;
      case 'DEPARTMENTS': return !!auth.departmentId && s.audienceDeptIds.includes(auth.departmentId);
      case 'USERS': return s.audienceUserIds.includes(auth.userId);
      case 'ANNOUNCEMENT': {
        if (!s.announcementId || !auth.permissions.has('announcements.read')) return false;
        const n = await this.prisma.announcement.count({ where: { AND: [{ id: s.announcementId }, await this.announcements.visibleWhere(auth)] } });
        return n > 0;
      }
    }
  }

  /** 대상자 사용자 id (활성 구성원만). 공지 투표는 공지 열람 범위를 따른다 */
  async audienceUserIds(s: Pick<Survey, 'organizationId' | 'audience' | 'audienceDeptIds' | 'audienceUserIds' | 'announcementId'>): Promise<string[]> {
    const base = { organizationId: s.organizationId, ...ACTIVE_MEMBER };
    let where: Prisma.MembershipWhereInput;
    switch (s.audience) {
      case 'ALL': where = base; break;
      case 'DEPARTMENTS': where = { ...base, departmentId: { in: s.audienceDeptIds } }; break;
      case 'USERS': where = { ...base, userId: { in: s.audienceUserIds } }; break;
      case 'ANNOUNCEMENT': {
        const a = s.announcementId ? await this.prisma.announcement.findUnique({ where: { id: s.announcementId }, select: { scope: true, departmentId: true } }) : null;
        if (!a || a.scope === 'PROJECT') return [];
        where = a.scope === 'DEPARTMENT' ? { ...base, departmentId: a.departmentId } : base;
        break;
      }
    }
    return (await this.prisma.membership.findMany({ where, select: { userId: true } })).map((m) => m.userId);
  }

  /** 목록에 보이는 설문: 대상자이거나 작성자. OWNER/EXECUTIVE 는 전체 (공지 투표는 '내가 만든'에서만) */
  private listWhere(auth: AuthContext): Prisma.SurveyWhereInput {
    if (auth.roleRank >= ROLE_RANK.EXECUTIVE) return { organizationId: auth.organizationId, deletedAt: null };
    return { OR: [{ organizationId: auth.organizationId, deletedAt: null, authorId: auth.userId }, surveyAudienceWhere(auth)] };
  }

  // ───────────── 자동 마감 ─────────────

  /** 마감 시각이 지난 진행 중 설문을 마감 (조회 시 지연 마감 + 크론). 마감된 id 목록 */
  async closeExpired(organizationId?: string, now = new Date()): Promise<string[]> {
    const due = await this.prisma.survey.findMany({
      where: { ...(organizationId ? { organizationId } : {}), status: 'OPEN', deletedAt: null, closesAt: { lte: now } },
      select: { id: true, organizationId: true, title: true, kind: true, authorId: true },
      take: 500,
    });
    const closed: string[] = [];
    for (const s of due) {
      const res = await this.prisma.survey.updateMany({ where: { id: s.id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: now } });
      if (res.count) {
        closed.push(s.id);
        await this.audit.log({ action: 'survey.closed', organizationId: s.organizationId, entityType: 'survey', entityId: s.id, metadata: { auto: true } });
        await this.emitClosed(s, true, null);
      }
    }
    return closed;
  }

  // ───────────── 조회 ─────────────

  async list(auth: AuthContext, q: SurveyQueryDto) {
    await this.closeExpired(auth.organizationId);
    const { skip, take, page, pageSize } = pageArgs(q);
    const tab = q.tab ?? 'open';
    const where: Prisma.SurveyWhereInput = {
      AND: [
        this.listWhere(auth),
        tab === 'mine' ? { authorId: auth.userId } : { kind: 'SURVEY' },
        tab === 'open' ? { status: 'OPEN' } : tab === 'closed' ? { status: 'CLOSED' } : {},
        q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.survey.findMany({
        where,
        orderBy: tab === 'open' ? [{ closesAt: { sort: 'asc', nulls: 'last' } }, { publishedAt: 'desc' }] : [{ updatedAt: 'desc' }],
        skip,
        take,
        include: { _count: { select: { questions: true, participations: true } } },
      }),
      this.prisma.survey.count({ where }),
    ]);
    const ids = rows.map((r) => r.id);
    const [mine, authors] = await Promise.all([
      this.prisma.surveyParticipation.findMany({ where: { userId: auth.userId, surveyId: { in: ids } }, select: { surveyId: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.authorId))] } }, select: { id: true, name: true } }),
    ]);
    const responded = new Set(mine.map((m) => m.surveyId));
    const authorById = new Map(authors.map((a) => [a.id, a]));
    const now = new Date();
    return paginated(
      rows.map(({ _count, ...r }) => ({
        id: r.id, kind: r.kind, title: r.title, description: r.description, anonymity: r.anonymity, audience: r.audience, status: r.status,
        effectiveStatus: effectiveStatus(r, now), opensAt: r.opensAt, closesAt: r.closesAt, publishedAt: r.publishedAt, updatedAt: r.updatedAt,
        author: authorById.get(r.authorId) ?? null, questionCount: _count.questions, responded: responded.has(r.id),
        canManage: this.canManage(auth, r),
        responseCount: this.canManage(auth, r) ? _count.participations : undefined,
      })),
      total, page, pageSize,
    );
  }

  private async load(auth: AuthContext, id: string): Promise<SurveyFull> {
    const s = await this.prisma.survey.findFirst({
      where: { id, organizationId: auth.organizationId, deletedAt: null },
      include: { questions: { orderBy: { order: 'asc' }, include: { options: { orderBy: { order: 'asc' } } } } },
    });
    if (!s) throw new NotFoundException('설문을 찾을 수 없습니다.');
    return s;
  }

  /** 열람 가능 확인: 관리자이거나 대상자 */
  private async requireVisible(auth: AuthContext, id: string) {
    await this.closeExpired(auth.organizationId);
    const s = await this.load(auth, id);
    const manage = this.canManage(auth, s);
    const audience = await this.inAudience(auth, s);
    if (!manage && !audience) throw new NotFoundException('설문을 찾을 수 없습니다.');
    return { s, manage, audience };
  }

  private async hasResponded(surveyId: string, userId: string) {
    return (await this.prisma.surveyParticipation.count({ where: { surveyId, userId } })) > 0;
  }

  async get(auth: AuthContext, id: string) {
    const { s, manage, audience } = await this.requireVisible(auth, id);
    return this.present(auth, s, manage, audience);
  }

  private async present(auth: AuthContext, s: SurveyFull, manage: boolean, audience: boolean) {
    const now = new Date();
    const status = effectiveStatus(s, now);
    const responded = await this.hasResponded(s.id, auth.userId);
    // 내 응답: 실명 설문만 (익명은 응답과 사람을 잇지 않으므로 다시 보여줄 수 없다)
    let myAnswers: StoredAnswer[] | null = null;
    if (responded && s.anonymity === 'NAMED') {
      const r = await this.prisma.surveyResponse.findUnique({ where: { surveyId_respondentId: { surveyId: s.id, respondentId: auth.userId } }, include: { answers: true } });
      myAnswers = r ? r.answers.map(toStored) : null;
    }
    const responseCount = await this.prisma.surveyParticipation.count({ where: { surveyId: s.id } });
    const resultsVisible = canViewResults({ canManage: manage, inAudience: audience, responded, closed: status === 'CLOSED', visibility: s.resultsVisibility });
    const [author, depts, users] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: s.authorId }, select: { id: true, name: true } }),
      s.audienceDeptIds.length ? this.prisma.department.findMany({ where: { id: { in: s.audienceDeptIds } }, select: { id: true, name: true } }) : [],
      manage && s.audienceUserIds.length ? this.prisma.user.findMany({ where: { id: { in: s.audienceUserIds } }, select: { id: true, name: true } }) : [],
    ]);
    return {
      id: s.id, kind: s.kind, title: s.title, description: s.description, author,
      audience: s.audience, audienceDepartments: depts, audienceUsers: manage ? users : undefined, audienceUserCount: s.audienceUserIds.length,
      announcementId: s.announcementId, anonymity: s.anonymity, status: s.status, effectiveStatus: status,
      opensAt: s.opensAt, closesAt: s.closesAt, allowEdit: s.allowEdit, resultsVisibility: s.resultsVisibility,
      publishedAt: s.publishedAt, closedAt: s.closedAt, createdAt: s.createdAt, updatedAt: s.updatedAt,
      questions: s.questions.map((q) => ({
        id: q.id, order: q.order, type: q.type, title: q.title, description: q.description, required: q.required,
        scaleMin: q.scaleMin, scaleMax: q.scaleMax, scaleMinLabel: q.scaleMinLabel, scaleMaxLabel: q.scaleMaxLabel, allowOther: q.allowOther,
        options: q.options.map((o) => ({ id: o.id, order: o.order, label: o.label })),
      })),
      canManage: manage,
      inAudience: audience,
      responded,
      canRespond: audience && status === 'OPEN' && !responded,
      canEditResponse: audience && status === 'OPEN' && responded && s.anonymity === 'NAMED' && s.allowEdit,
      myAnswers,
      resultsVisible,
      responseCount: manage || resultsVisible ? responseCount : undefined,
    };
  }

  // ───────────── 작성·수정 ─────────────

  /** 문항 정의 검증 (선택형 보기 2개 이상, 척도 1–5/0–10 등) */
  private checkQuestions(questions: SurveyQuestionDto[]) {
    questions.forEach((q, i) => {
      const n = `${i + 1}번 문항`;
      const opts = (q.options ?? []).map((o) => o.label.trim()).filter(Boolean);
      if (CHOICE_TYPES.has(q.type)) {
        if (opts.length < 2) throw new BadRequestException(`${n}: 보기를 2개 이상 입력하세요.`);
        if (new Set(opts).size !== opts.length) throw new BadRequestException(`${n}: 같은 보기가 있습니다.`);
      }
      if (q.type === 'SCALE') {
        const min = q.scaleMin ?? 1;
        const max = q.scaleMax ?? 5;
        if (!((min === 1 && max === 5) || (min === 0 && max === 10))) throw new BadRequestException(`${n}: 척도는 1–5 또는 0–10 만 지원합니다.`);
      }
      if (q.allowOther && !['SINGLE_CHOICE', 'MULTI_CHOICE'].includes(q.type)) throw new BadRequestException(`${n}: ‘기타’ 입력은 선택형 문항에만 쓸 수 있습니다.`);
    });
  }

  private questionCreates(questions: SurveyQuestionDto[]): Prisma.SurveyQuestionCreateWithoutSurveyInput[] {
    return questions.map((q, i) => {
      const scale = q.type === 'SCALE';
      return {
        order: i,
        type: q.type,
        title: q.title.trim(),
        description: q.description?.trim() || null,
        required: q.required ?? false,
        scaleMin: scale ? q.scaleMin ?? 1 : null,
        scaleMax: scale ? q.scaleMax ?? 5 : null,
        scaleMinLabel: scale ? q.scaleMinLabel?.trim() || null : null,
        scaleMaxLabel: scale ? q.scaleMaxLabel?.trim() || null : null,
        allowOther: ['SINGLE_CHOICE', 'MULTI_CHOICE'].includes(q.type) ? q.allowOther ?? false : false,
        options: CHOICE_TYPES.has(q.type)
          ? { create: (q.options ?? []).map((o) => o.label.trim()).filter(Boolean).map((label, j) => ({ order: j, label })) }
          : undefined,
      };
    });
  }

  /** 대상·익명·기간 설정 검증 및 정규화 */
  private async settings(auth: AuthContext, dto: CreateSurveyDto | UpdateSurveyDto, cur?: Survey) {
    const audience = dto.audience ?? cur?.audience ?? 'ALL';
    if (audience === 'ANNOUNCEMENT') throw new BadRequestException('공지 투표는 공지 화면에서 만드세요.');
    const anonymity = dto.anonymity ?? cur?.anonymity ?? 'NAMED';
    let deptIds = dto.audienceDeptIds ?? cur?.audienceDeptIds ?? [];
    let userIds = dto.audienceUserIds ?? cur?.audienceUserIds ?? [];
    if (audience === 'DEPARTMENTS') {
      deptIds = [...new Set(deptIds)];
      const ok = await this.prisma.department.count({ where: { id: { in: deptIds }, organizationId: auth.organizationId, deletedAt: null } });
      if (!deptIds.length || ok !== deptIds.length) throw new BadRequestException('대상 부서를 확인하세요.');
    } else deptIds = [];
    if (audience === 'USERS') {
      userIds = [...new Set(userIds)];
      const ok = await this.prisma.membership.count({ where: { organizationId: auth.organizationId, userId: { in: userIds } } });
      if (!userIds.length || ok !== userIds.length) throw new BadRequestException('대상 사용자를 확인하세요.');
    } else userIds = [];
    const allowEdit = dto.allowEdit ?? cur?.allowEdit ?? false;
    if (anonymity === 'ANONYMOUS' && allowEdit) {
      throw new BadRequestException('익명 설문은 응답과 응답자를 연결하지 않으므로 마감 전 응답 수정을 허용할 수 없습니다.');
    }
    const opensAt = dto.opensAt !== undefined ? (dto.opensAt ? new Date(dto.opensAt) : null) : cur?.opensAt ?? null;
    const closesAt = dto.closesAt !== undefined ? (dto.closesAt ? new Date(dto.closesAt) : null) : cur?.closesAt ?? null;
    if (opensAt && closesAt && closesAt <= opensAt) throw new BadRequestException('마감 시각은 시작 시각보다 뒤여야 합니다.');
    return {
      audience, anonymity, audienceDeptIds: deptIds, audienceUserIds: userIds, allowEdit, opensAt, closesAt,
      resultsVisibility: dto.resultsVisibility ?? cur?.resultsVisibility ?? 'AFTER_CLOSE',
    };
  }

  async create(auth: AuthContext, dto: CreateSurveyDto) {
    this.checkQuestions(dto.questions);
    const st = await this.settings(auth, dto);
    const s = await this.prisma.survey.create({
      data: {
        organizationId: auth.organizationId, kind: 'SURVEY', title: dto.title.trim(), description: dto.description?.trim() || null, authorId: auth.userId,
        ...st, status: 'DRAFT', questions: { create: this.questionCreates(dto.questions) },
      },
    });
    await this.audit.forUser(auth, 'survey.created', { entityType: 'survey', entityId: s.id, metadata: { anonymity: s.anonymity } });
    return this.get(auth, s.id);
  }

  private async requireManage(auth: AuthContext, id: string) {
    await this.closeExpired(auth.organizationId);
    const s = await this.load(auth, id);
    if (!this.canManage(auth, s)) {
      if (!(await this.inAudience(auth, s))) throw new NotFoundException('설문을 찾을 수 없습니다.');
      throw new ForbiddenException('설문을 관리할 권한이 없습니다.');
    }
    return s;
  }

  async update(auth: AuthContext, id: string, dto: UpdateSurveyDto) {
    const s = await this.requireManage(auth, id);
    if (s.status === 'CLOSED') throw new BadRequestException('마감된 설문은 수정할 수 없습니다.');
    if (s.status === 'OPEN') {
      // 진행 중: 응답 해석이 바뀌지 않는 항목만
      const locked = (['audience', 'audienceDeptIds', 'audienceUserIds', 'anonymity', 'opensAt', 'allowEdit', 'resultsVisibility', 'questions'] as const).filter((k) => dto[k] !== undefined);
      if (locked.length) throw new BadRequestException('진행 중인 설문은 제목·설명·마감 시각만 바꿀 수 있습니다.');
      const closesAt = dto.closesAt !== undefined ? (dto.closesAt ? new Date(dto.closesAt) : null) : s.closesAt;
      if (closesAt && closesAt <= new Date()) throw new BadRequestException('마감 시각은 지금 이후여야 합니다.');
      const reminderReset = closesAt && closesAt.getTime() - Date.now() > 24 * 3600_000 && closesAt.getTime() !== s.closesAt?.getTime();
      await this.prisma.survey.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          closesAt,
          ...(reminderReset || !closesAt ? { reminderSentAt: null } : {}),
        },
      });
      return this.get(auth, id);
    }
    if (dto.questions) this.checkQuestions(dto.questions);
    const st = await this.settings(auth, dto, s);
    await this.prisma.$transaction(async (tx) => {
      await tx.survey.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...st,
        },
      });
      if (dto.questions) {
        await tx.surveyQuestion.deleteMany({ where: { surveyId: id } });
        for (const q of this.questionCreates(dto.questions)) await tx.surveyQuestion.create({ data: { ...q, survey: { connect: { id } } } });
      }
    });
    return this.get(auth, id);
  }

  async publish(auth: AuthContext, id: string) {
    const s = await this.requireManage(auth, id);
    if (s.status !== 'DRAFT') throw new BadRequestException('작성 중인 설문만 시작할 수 있습니다.');
    if (!s.questions.length) throw new BadRequestException('문항을 하나 이상 추가하세요.');
    const now = new Date();
    if (s.closesAt && s.closesAt <= now) throw new BadRequestException('마감 시각이 이미 지났습니다.');
    const res = await this.prisma.survey.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'OPEN', publishedAt: now } });
    if (!res.count) throw new ConflictException('이미 시작된 설문입니다.');
    await this.audit.forUser(auth, 'survey.opened', { entityType: 'survey', entityId: id, metadata: { anonymity: s.anonymity, audience: s.audience } });
    if (!s.opensAt || s.opensAt <= now) await this.notifyOpened(id, now);
    return this.get(auth, id);
  }

  /** '설문 시작' 알림 — openNotifiedAt 으로 한 번만 (발행 직후 또는 예약 시작 시 크론) */
  async notifyOpened(id: string, now = new Date()): Promise<number> {
    const claimed = await this.prisma.survey.updateMany({ where: { id, status: 'OPEN', openNotifiedAt: null, deletedAt: null }, data: { openNotifiedAt: now } });
    if (!claimed.count) return 0;
    const s = await this.prisma.survey.findUniqueOrThrow({ where: { id } });
    if (s.kind === 'POLL') return 0; // 공지 투표는 공지 알림으로 충분
    const userIds = await this.audienceUserIds(s);
    await this.notify.send({
      organizationId: s.organizationId, userIds, type: 'SYSTEM',
      title: `[설문] ${s.title}`,
      body: s.closesAt ? `마감: ${kstLabel(s.closesAt)}${s.anonymity === 'ANONYMOUS' ? ' · 익명 설문' : ''}` : s.anonymity === 'ANONYMOUS' ? '익명 설문' : '설문에 참여해 주세요.',
      link: `/admin/surveys/${s.id}`, actorId: s.authorId,
    });
    return userIds.filter((u) => u !== s.authorId).length;
  }

  async close(auth: AuthContext, id: string) {
    const s = await this.requireManage(auth, id);
    if (s.status !== 'OPEN') throw new BadRequestException('진행 중인 설문만 마감할 수 있습니다.');
    const res = await this.prisma.survey.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    if (res.count) {
      await this.audit.forUser(auth, 'survey.closed', { entityType: 'survey', entityId: id });
      await this.emitClosed(s, false, auth.userId);
    }
    return this.get(auth, id);
  }

  async remove(auth: AuthContext, id: string) {
    await this.requireManage(auth, id);
    await this.prisma.survey.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.forUser(auth, 'survey.deleted', { entityType: 'survey', entityId: id });
    return { ok: true };
  }

  // ───────────── 응답 ─────────────

  private validate(s: SurveyFull, dto: SubmitResponseDto): NormalizedAnswer[] {
    try {
      return validateAnswers(toRuleQuestions(s.questions), dto.answers);
    } catch (e) {
      if (e instanceof AnswerValidationError) throw new BadRequestException({ message: e.message, errors: e.errors });
      throw e;
    }
  }

  private answerRows(responseId: string, answers: NormalizedAnswer[]): Prisma.SurveyAnswerCreateManyInput[] {
    return answers.map((a) => ({
      responseId, questionId: a.questionId, optionIds: a.optionIds, otherText: a.otherText, text: a.text, number: a.number,
      date: a.date ? new Date(`${a.date}T00:00:00Z`) : null,
    }));
  }

  async submit(auth: AuthContext, id: string, dto: SubmitResponseDto) {
    const { s, audience } = await this.requireVisible(auth, id);
    if (!audience) throw new ForbiddenException('이 설문의 대상이 아닙니다.');
    const status = effectiveStatus(s);
    if (status === 'SCHEDULED') throw new BadRequestException('아직 시작되지 않은 설문입니다.');
    if (status !== 'OPEN') throw new BadRequestException('마감된 설문입니다.');
    const answers = this.validate(s, dto);
    const anonymous = s.anonymity === 'ANONYMOUS';
    try {
      await this.prisma.$transaction(async (tx) => {
        if (anonymous) {
          // 같은 설문 제출을 직렬화 (아래 일괄 재기록의 교착 방지)
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`survey:${s.id}`}))`;
        }
        await tx.surveyParticipation.create({ data: { surveyId: s.id, userId: auth.userId } });
        const r = await tx.surveyResponse.create({
          data: anonymous ? { surveyId: s.id } : { surveyId: s.id, respondentId: auth.userId, submittedAt: new Date() },
          select: { id: true },
        });
        if (answers.length) await tx.surveyAnswer.createMany({ data: this.answerRows(r.id, answers) });
        if (anonymous) {
          // 참여·응답·답변 행을 모두 이 트랜잭션으로 다시 써서 xmin 으로 제출 순서·짝을 맞추지 못하게 한다
          await tx.$executeRaw`UPDATE survey_participations SET "surveyId" = "surveyId" WHERE "surveyId" = ${s.id}::uuid`;
          await tx.$executeRaw`UPDATE survey_responses SET "surveyId" = "surveyId" WHERE "surveyId" = ${s.id}::uuid`;
          await tx.$executeRaw`UPDATE survey_answers a SET "questionId" = a."questionId" FROM survey_responses r WHERE a."responseId" = r.id AND r."surveyId" = ${s.id}::uuid`;
        }
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('이미 응답한 설문입니다.');
      throw e;
    }
    return { ok: true };
  }

  /** 마감 전 응답 수정 — 실명 + 수정 허용 설문만 */
  async editResponse(auth: AuthContext, id: string, dto: SubmitResponseDto) {
    const { s, audience } = await this.requireVisible(auth, id);
    if (!audience) throw new ForbiddenException('이 설문의 대상이 아닙니다.');
    if (s.anonymity === 'ANONYMOUS') throw new BadRequestException('익명 설문은 응답을 수정할 수 없습니다.');
    if (!s.allowEdit) throw new BadRequestException('응답 수정을 허용하지 않는 설문입니다.');
    if (effectiveStatus(s) !== 'OPEN') throw new BadRequestException('마감된 설문입니다.');
    const r = await this.prisma.surveyResponse.findUnique({ where: { surveyId_respondentId: { surveyId: s.id, respondentId: auth.userId } }, select: { id: true } });
    if (!r) throw new NotFoundException('제출한 응답이 없습니다.');
    const answers = this.validate(s, dto);
    await this.prisma.$transaction([
      this.prisma.surveyAnswer.deleteMany({ where: { responseId: r.id } }),
      this.prisma.surveyAnswer.createMany({ data: this.answerRows(r.id, answers) }),
      this.prisma.surveyResponse.update({ where: { id: r.id }, data: { editedAt: new Date() } }),
    ]);
    return { ok: true };
  }

  // ───────────── 결과 ─────────────

  /** 결과 열람 가능 여부 확인 후 설문·응답 수 */
  private async requireResults(auth: AuthContext, id: string) {
    const { s, manage, audience } = await this.requireVisible(auth, id);
    const responded = await this.hasResponded(s.id, auth.userId);
    const ok = canViewResults({ canManage: manage, inAudience: audience, responded, closed: effectiveStatus(s) === 'CLOSED', visibility: s.resultsVisibility });
    if (!ok) throw new ForbiddenException('아직 결과를 볼 수 없습니다.');
    const responseCount = await this.prisma.surveyResponse.count({ where: { surveyId: s.id } });
    return { s, manage, responseCount };
  }

  async results(auth: AuthContext, id: string) {
    const { s, manage, responseCount } = await this.requireResults(auth, id);
    const participantCount = await this.prisma.surveyParticipation.count({ where: { surveyId: s.id } });
    const audienceIds = s.audience === 'ANNOUNCEMENT' ? null : await this.audienceUserIds(s);
    const base = {
      surveyId: s.id, anonymity: s.anonymity, responseCount: participantCount,
      audienceCount: audienceIds?.length ?? null,
      responseRate: audienceIds?.length ? Math.round((participantCount / audienceIds.length) * 1000) / 10 : null,
    };
    if (resultsLocked(s.anonymity, responseCount)) {
      return { ...base, locked: true, lockedMessage: ANONYMOUS_THRESHOLD_MESSAGE, questions: [], departments: manage ? [] : undefined };
    }
    const answers = await this.prisma.surveyAnswer.findMany({
      where: { response: { surveyId: s.id } },
      select: { questionId: true, optionIds: true, otherText: true, text: true, number: true, date: true },
    });
    return {
      ...base,
      locked: false,
      lockedMessage: null,
      questions: aggregate(toRuleQuestions(s.questions), answers.map(toStored)),
      departments: manage && audienceIds ? await this.departmentRates(s, audienceIds) : undefined,
    };
  }

  /**
   * 부서별 응답률 (관리자 전용). 익명 설문은 응답 3명 이상인 부서만 숫자를 보이고 나머지는 한 줄로 묶는다.
   * 참여 테이블만 사용하므로 응답 내용과는 연결되지 않는다.
   */
  private async departmentRates(s: Survey, audienceIds: string[]) {
    const [members, parts] = await Promise.all([
      this.prisma.membership.findMany({ where: { organizationId: s.organizationId, userId: { in: audienceIds } }, select: { userId: true, departmentId: true, department: { select: { name: true } } } }),
      this.prisma.surveyParticipation.findMany({ where: { surveyId: s.id }, select: { userId: true } }),
    ]);
    const done = new Set(parts.map((p) => p.userId));
    const rows = new Map<string, { departmentId: string | null; name: string; audience: number; responded: number }>();
    for (const m of members) {
      const key = m.departmentId ?? 'none';
      const r = rows.get(key) ?? { departmentId: m.departmentId, name: m.department?.name ?? '부서 없음', audience: 0, responded: 0 };
      r.audience += 1;
      if (done.has(m.userId)) r.responded += 1;
      rows.set(key, r);
    }
    const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    if (s.anonymity === 'NAMED') return list.map((r) => ({ ...r, rate: r.audience ? Math.round((r.responded / r.audience) * 1000) / 10 : 0, hidden: false }));
    const out: { departmentId: string | null; name: string; audience: number; responded: number | null; rate: number | null; hidden: boolean }[] = [];
    let small = { audience: 0, responded: 0, count: 0 };
    for (const r of list) {
      if (r.responded >= 3) out.push({ ...r, rate: Math.round((r.responded / r.audience) * 1000) / 10, hidden: false });
      else small = { audience: small.audience + r.audience, responded: small.responded + r.responded, count: small.count + 1 };
    }
    if (small.count) {
      const show = small.responded >= 3;
      out.push({
        departmentId: null, name: `그 외 ${small.count}개 부서 (부서별 응답 3명 미만)`, audience: small.audience,
        responded: show ? small.responded : null, rate: show ? Math.round((small.responded / small.audience) * 1000) / 10 : null, hidden: !show,
      });
    }
    return out;
  }

  /**
   * 내보내기 데이터. 실명: 응답자별 행(이름·이메일·부서·제출 시각) / 익명: 답변만, 순서를 섞고 시각 없음.
   * 익명 설문은 응답 3명 미만이면 거부.
   */
  async exportRows(auth: AuthContext, id: string): Promise<{ title: string; header: string[]; rows: string[][]; anonymity: string }> {
    const { s, manage, responseCount } = await this.requireResults(auth, id);
    if (!manage) throw new ForbiddenException('작성자·관리자만 내보낼 수 있습니다.');
    if (resultsLocked(s.anonymity, responseCount)) throw new ForbiddenException(ANONYMOUS_THRESHOLD_MESSAGE);
    const qs = toRuleQuestions(s.questions);
    const responses = await this.prisma.surveyResponse.findMany({
      where: { surveyId: s.id },
      select: { respondentId: true, submittedAt: true, editedAt: true, answers: { select: { questionId: true, optionIds: true, otherText: true, text: true, number: true, date: true } } },
      orderBy: s.anonymity === 'NAMED' ? { submittedAt: 'asc' } : { id: 'asc' },
    });
    const cells = (answers: { questionId: string; optionIds: string[]; otherText: string | null; text: string | null; number: number | null; date: Date | null }[]) => {
      const m = new Map(answers.map((a) => [a.questionId, toStored(a)]));
      return qs.map((q) => answerCell(q, m.get(q.id)));
    };
    const qHeader = qs.map((q, i) => `${i + 1}. ${q.title}`);
    await this.audit.forUser(auth, 'survey.exported', { entityType: 'survey', entityId: s.id, metadata: { anonymity: s.anonymity, rows: responses.length } });
    if (s.anonymity === 'ANONYMOUS') {
      return { title: s.title, anonymity: s.anonymity, header: qHeader, rows: shuffle(responses.map((r) => cells(r.answers))) };
    }
    const ids = responses.map((r) => r.respondentId!).filter(Boolean);
    const people = await this.prisma.membership.findMany({
      where: { organizationId: s.organizationId, userId: { in: ids } },
      select: { userId: true, user: { select: { name: true, email: true } }, department: { select: { name: true } } },
    });
    const byUser = new Map(people.map((p) => [p.userId, p]));
    return {
      title: s.title, anonymity: s.anonymity,
      header: ['응답자', '이메일', '부서', '제출 시각', '수정 시각', ...qHeader],
      rows: responses.map((r) => {
        const p = byUser.get(r.respondentId!);
        return [p?.user.name ?? '', p?.user.email ?? '', p?.department?.name ?? '', r.submittedAt ? kstLabel(r.submittedAt) : '', r.editedAt ? kstLabel(r.editedAt) : '', ...cells(r.answers)];
      }),
    };
  }

  // ───────────── 공지 빠른 투표 ─────────────

  async createPoll(auth: AuthContext, dto: CreatePollDto) {
    const a = await this.prisma.announcement.findFirst({ where: { AND: [{ id: dto.announcementId }, await this.announcements.visibleWhere(auth)] } });
    if (!a) throw new NotFoundException('공지를 찾을 수 없습니다.');
    const editable = auth.permissions.has('announcements.write') && (a.authorId === auth.userId || auth.roleRank >= ROLE_RANK.EXECUTIVE);
    if (!editable) throw new ForbiddenException('이 공지에 투표를 붙일 권한이 없습니다.');
    const options = dto.options.map((o) => o.trim()).filter(Boolean);
    if (options.length < 2 || new Set(options).size !== options.length) throw new BadRequestException('서로 다른 보기를 2개 이상 입력하세요.');
    const closesAt = dto.closesAt ? new Date(dto.closesAt) : null;
    const now = new Date();
    if (closesAt && closesAt <= now) throw new BadRequestException('마감 시각은 지금 이후여야 합니다.');
    const s = await this.prisma.survey.create({
      data: {
        organizationId: auth.organizationId, kind: 'POLL', title: dto.question.trim(), authorId: auth.userId,
        audience: 'ANNOUNCEMENT', announcementId: a.id, anonymity: dto.anonymity ?? 'NAMED', status: 'OPEN', closesAt,
        resultsVisibility: dto.resultsVisibility ?? 'AFTER_RESPONSE', publishedAt: now, openNotifiedAt: now,
        questions: { create: [{ order: 0, type: dto.multiple ? 'MULTI_CHOICE' : 'SINGLE_CHOICE', title: dto.question.trim(), required: true, options: { create: options.map((label, i) => ({ order: i, label })) } }] },
      },
    });
    await this.audit.forUser(auth, 'survey.opened', { entityType: 'survey', entityId: s.id, metadata: { kind: 'POLL', announcementId: a.id, anonymity: s.anonymity } });
    return this.get(auth, s.id);
  }

  /** 공지에 붙은 투표 (상세 + 볼 수 있으면 결과) */
  async pollsFor(auth: AuthContext, announcementId: string) {
    const rows = await this.prisma.survey.findMany({
      where: { organizationId: auth.organizationId, deletedAt: null, kind: 'POLL', announcementId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    const out = [];
    for (const r of rows) {
      try {
        const detail = await this.get(auth, r.id);
        out.push({ ...detail, results: detail.resultsVisible ? await this.results(auth, r.id) : null });
      } catch (e) {
        if (!(e instanceof NotFoundException)) throw e;
      }
    }
    return out;
  }
}

/** 한국 시각 'YYYY-MM-DD HH:mm' */
export function kstLabel(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
}
