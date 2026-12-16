import { Global, Injectable, Module } from '@nestjs/common';
import { AccessLevel, EntityType, Page } from '@prisma/client';
import { AccessService } from '../../common/auth/access.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadConfig } from '../../config/configuration';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectsModule } from '../projects/projects.module';
import { TasksService } from '../projects/tasks.service';
import { canViewRoom } from '../messenger/messenger-access';

export type Need = 'view' | 'comment' | 'edit';
const RANK: Record<AccessLevel, number> = { VIEW: 1, COMMENT: 2, EDIT: 3, FULL: 4 };
const NEED_RANK: Record<Need, number> = { view: 1, comment: 2, edit: 3 };

/**
 * 엔터티 단위 접근 판단 (댓글·파일·검색·알림 링크 등 교차 모듈에서 공통 사용).
 * 모든 판단은 서버에서 수행되며 조직(organizationId) 격리를 전제로 한다.
 */
@Injectable()
export class EntityAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly projectAccess: ProjectAccessService,
    private readonly tasks: TasksService,
  ) {}

  /**
   * 문서(Page) 접근 수준.
   * - docs.manage 또는 작성자: FULL
   * - WORKSPACE 공개: 워크스페이스 구성원 → docs.write 보유 시 EDIT, 아니면 VIEW
   * - PRIVATE: 작성자만 (+명시 부여)
   * - RESTRICTED: 명시 부여(resource_grants PAGE)된 사용자/부서만
   * - 상위 문서가 RESTRICTED/PRIVATE 이면 하위 문서도 상위 문서 접근 권한을 함께 요구한다(상속)
   * - 데이터베이스 행 본문 페이지(databaseRowId)는 문서 규칙 대신 그 데이터베이스 권한을 따른다
   *   (편집 가능 → EDIT, 열람만 → COMMENT, 행이 삭제됐거나 열람 불가 → 없음)
   */
  async pageLevel(
    auth: AuthContext,
    page: Pick<Page, 'id' | 'organizationId' | 'workspaceId' | 'createdById' | 'visibility' | 'parentId'> & { databaseRowId?: string | null },
    depth = 0,
  ): Promise<AccessLevel | null> {
    if (page.organizationId !== auth.organizationId) return null;
    if (!auth.permissions.has('docs.read')) return null;
    const rowId = page.databaseRowId !== undefined
      ? page.databaseRowId
      : (await this.prisma.page.findUnique({ where: { id: page.id }, select: { databaseRowId: true } }))?.databaseRowId ?? null;
    if (rowId) return this.rowPageLevel(auth, rowId, depth);
    if (auth.permissions.has('docs.manage') || page.createdById === auth.userId) return 'FULL';
    const grant = await this.access.grantedLevel(auth, 'PAGE', page.id);
    let level: AccessLevel | null = grant;
    if (page.visibility === 'WORKSPACE') {
      const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: page.workspaceId, userId: auth.userId } } });
      if (member && member.role !== 'VIEWER') {
        const base: AccessLevel = auth.permissions.has('docs.write') ? 'EDIT' : 'VIEW';
        if (!level || RANK[base] > RANK[level]) level = base;
      } else if (member) {
        if (!level) level = 'VIEW';
      }
    }
    if (!level) return null;
    // 상위 문서 제한 상속 (최대 깊이 10)
    if (page.parentId && depth < 10) {
      const parent = await this.prisma.page.findUnique({
        where: { id: page.parentId },
        select: { id: true, organizationId: true, workspaceId: true, createdById: true, visibility: true, parentId: true, databaseRowId: true },
      });
      if (parent && parent.visibility !== 'WORKSPACE') {
        const parentLevel = await this.pageLevel(auth, parent, depth + 1);
        if (!parentLevel) return null;
        if (RANK[parentLevel] < RANK[level]) level = parentLevel;
      }
    }
    return level;
  }

  /** 행 본문 페이지 접근 수준 = 데이터베이스 권한 */
  private async rowPageLevel(auth: AuthContext, rowId: string, depth: number): Promise<AccessLevel | null> {
    const row = await this.prisma.databaseRow.findFirst({
      where: { id: rowId, deletedAt: null, database: { organizationId: auth.organizationId, deletedAt: null } },
      select: { databaseId: true },
    });
    if (!row) return null;
    if (!(await this.databaseAccess(auth, row.databaseId, 'view', depth + 1))) return null;
    return (await this.databaseAccess(auth, row.databaseId, 'edit', depth + 1)) ? 'EDIT' : 'COMMENT';
  }

  /**
   * 데이터베이스 접근.
   * - databases.read(편집은 databases.write) + 워크스페이스 구성원 또는 명시 부여(resource_grants DATABASE)
   * - 문서에 속한 데이터베이스(parentPageId)는 그 문서도 볼 수 있어야 하고, 편집은 문서 편집 권한도 필요하다
   *   (비공개·제한 문서 안 인라인 데이터베이스가 목록·검색으로 새지 않게)
   */
  async databaseAccess(auth: AuthContext, dbId: string, need: Need, depth = 0): Promise<boolean> {
    const perm = need === 'edit' ? 'databases.write' : 'databases.read';
    if (!auth.permissions.has(perm)) return false;
    const db = await this.prisma.database.findFirst({ where: { id: dbId, organizationId: auth.organizationId, deletedAt: null } });
    if (!db) return false;
    const member = await this.prisma.workspaceMember.count({ where: { workspaceId: db.workspaceId, userId: auth.userId } });
    if (!member) {
      const grant = await this.access.grantedLevel(auth, 'DATABASE', dbId);
      if (!grant || RANK[grant] < NEED_RANK[need]) return false;
    }
    if (db.parentPageId) {
      if (depth > 5) return false;
      const parent = await this.prisma.page.findFirst({
        where: { id: db.parentPageId, organizationId: auth.organizationId },
        select: { id: true, organizationId: true, workspaceId: true, createdById: true, visibility: true, parentId: true, databaseRowId: true },
      });
      if (parent) {
        const lvl = await this.pageLevel(auth, parent, depth + 1);
        if (!lvl) return false;
        if (need === 'edit' && RANK[lvl] < RANK.EDIT) return false;
      }
    }
    return true;
  }

  /**
   * 목록·검색용: 소속 문서 때문에 볼 수 없는(또는 편집할 수 없는) 데이터베이스 ID.
   * 기본 열람 조건(구성원·부여)은 호출부의 WHERE 가 담당하고, 여기서는 소속 문서 조건만 판단한다.
   */
  async hiddenDatabaseIds(auth: AuthContext, opts: { need?: Need; deleted?: boolean } = {}): Promise<string[]> {
    const dbs = await this.prisma.database.findMany({
      where: { organizationId: auth.organizationId, parentPageId: { not: null }, ...(opts.deleted ? {} : { deletedAt: null }) },
      select: { id: true, parentPageId: true },
    });
    if (!dbs.length) return [];
    const parents = await this.prisma.page.findMany({
      where: { id: { in: [...new Set(dbs.map((d) => d.parentPageId!))] }, organizationId: auth.organizationId },
      select: { id: true, organizationId: true, workspaceId: true, createdById: true, visibility: true, parentId: true, databaseRowId: true },
    });
    const ok = new Map<string, boolean>();
    for (const p of parents) {
      const lvl = await this.pageLevel(auth, p, 1);
      ok.set(p.id, !!lvl && (opts.need !== 'edit' || RANK[lvl] >= RANK.EDIT));
    }
    return dbs.filter((d) => ok.get(d.parentPageId!) === false).map((d) => d.id);
  }

  /** 엔터티 접근 가능 여부 */
  async can(auth: AuthContext, type: EntityType | 'PAGE', id: string, need: Need = 'view'): Promise<boolean> {
    switch (type) {
      case 'PAGE': {
        const page = await this.prisma.page.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
        if (!page) return false;
        const lvl = await this.pageLevel(auth, page);
        return !!lvl && RANK[lvl] >= NEED_RANK[need];
      }
      case 'TASK':
        return this.tasks.canAccess(auth, id, need === 'edit' ? 'edit' : 'view');
      case 'PROJECT': {
        try {
          await this.projectAccess.require(auth, id, need === 'edit' ? 'edit' : 'view');
          return true;
        } catch {
          return false;
        }
      }
      case 'APPROVAL': {
        if (!auth.permissions.has('approvals.request')) return false;
        const req = await this.prisma.approvalRequest.findFirst({
          where: { id, organizationId: auth.organizationId, deletedAt: null },
          select: { requesterId: true, status: true, steps: { select: { approverId: true } } },
        });
        if (!req) return false;
        const involved = req.requesterId === auth.userId || req.steps.some((s) => s.approverId === auth.userId);
        if (need === 'edit') return req.requesterId === auth.userId;
        return involved || auth.permissions.has('approvals.read_all');
      }
      case 'BUDGET':
      case 'TRANSACTION': {
        const perm = need === 'edit' ? 'finance.write' : 'finance.read';
        if (!auth.permissions.has(perm)) return false;
        const exists = type === 'BUDGET'
          ? await this.prisma.budget.count({ where: { id, organizationId: auth.organizationId, deletedAt: null } })
          : await this.prisma.financialTransaction.count({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
        return exists > 0;
      }
      case 'DATABASE':
      case 'DATABASE_ROW': {
        const dbId = type === 'DATABASE' ? id : (await this.prisma.databaseRow.findUnique({ where: { id }, select: { databaseId: true } }))?.databaseId;
        if (!dbId) return false;
        return this.databaseAccess(auth, dbId, need);
      }
      case 'ANNOUNCEMENT':
        return auth.permissions.has(need === 'edit' ? 'announcements.write' : 'announcements.read');
      case 'EVENT': {
        const ev = await this.prisma.calendarEvent.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null }, include: { attendees: { select: { userId: true } } } });
        if (!ev) return false;
        const involved = ev.createdById === auth.userId || ev.attendees.some((a) => a.userId === auth.userId);
        if (need === 'edit') return ev.createdById === auth.userId;
        return auth.permissions.has('calendar.read') && (!ev.isPrivate || involved);
      }
      case 'CHAT_ROOM': {
        // 메신저 첨부: 대화방을 볼 수 있는 사람만 (DM·그룹은 참여자만). 첨부 파일 수정·삭제는 업로더 본인만
        if (need === 'edit') return false;
        const room = await this.prisma.chatRoom.findFirst({ where: { id, organizationId: auth.organizationId }, select: { type: true, isPrivate: true, organizationId: true, archivedAt: true } });
        if (!room) return false;
        const member = await this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId: id, userId: auth.userId } }, select: { leftAt: true } });
        return canViewRoom(auth, room, member);
      }
      case 'CMS':
        return auth.permissions.has(need === 'edit' ? 'cms.write' : 'cms.read');
      case 'CONTRACT': {
        if (!auth.permissions.has(need === 'edit' ? 'crm.write' : 'crm.read')) return false;
        return (await this.prisma.contract.count({ where: { id, organizationId: auth.organizationId, deletedAt: null } })) > 0;
      }
      case 'ASSET': {
        // 자산 사진·첨부: 수정은 assets.manage, 열람은 assets.read 또는 현재 지급받은 본인 (자산 기능이 꺼진 배포는 모두 거부)
        if (loadConfig().disabledPermissionPrefixes.some((d) => 'assets.'.startsWith(d))) return false;
        const asset = await this.prisma.asset.findFirst({ where: { id, organizationId: auth.organizationId }, select: { assigneeId: true } });
        if (!asset) return false;
        if (need === 'edit') return auth.permissions.has('assets.manage');
        return auth.permissions.has('assets.read') || asset.assigneeId === auth.userId;
      }
      case 'WORK_REPORT': {
        // 업무 보고 사진·첨부: 작성자 본인은 편집, 전체 열람 권한자는 열람만
        const r = await this.prisma.workReport.findFirst({
          where: { id, organizationId: auth.organizationId, deletedAt: null },
          select: { authorId: true, status: true },
        });
        if (!r) return false;
        if (r.authorId === auth.userId) return auth.permissions.has('workreports.write');
        // 임시저장(DRAFT)은 작성자만 본다
        return need === 'view' && r.status === 'SUBMITTED' && auth.permissions.has('workreports.read_all');
      }
      case 'MEETING_NOTE': {
        // 회의록 사진·첨부: 작성자·참석자는 편집, 전체 공개로 공유된 회의록은 열람
        const m = await this.prisma.meetingNote.findFirst({
          where: { id, organizationId: auth.organizationId, deletedAt: null },
          select: { createdById: true, status: true, visibility: true, attendees: { where: { userId: auth.userId }, select: { id: true } } },
        });
        if (!m || !auth.permissions.has('meetings.write')) return false;
        const involved = m.createdById === auth.userId || m.attendees.length > 0;
        if (need === 'edit') return involved;
        return involved || auth.permissions.has('meetings.read_all') || (m.status === 'SHARED' && m.visibility === 'COMPANY');
      }
      case 'USER':
      case 'DEPARTMENT':
        return need === 'view' ? auth.permissions.has('employees.read') : auth.permissions.has('employees.manage');
      default:
        return false;
    }
  }
}

@Global()
@Module({ imports: [ProjectsModule], providers: [EntityAccessService], exports: [EntityAccessService] })
export class EntityAccessModule {}
