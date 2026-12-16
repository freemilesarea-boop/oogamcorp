import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MeetingActionItem, MeetingNote, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { pageArgs, paginated } from '../../common/dto/pagination.dto';
import { NotifyService } from '../../common/notify/notify.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { presentFile } from '../files/files.service';
import { TasksService } from '../projects/tasks.service';
import { CreateMeetingDto, MeetingQueryDto, UpdateMeetingDto } from './meetings.dto';

const LINK = (id: string) => `/admin/meetings/${id}`;
const USER = { id: true, name: true, avatarUrl: true } as const;
const DAY = 86_400_000;
const dateOnly = (s?: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null);
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toLinks = (v: Prisma.JsonValue) =>
  Array.isArray(v)
    ? v.flatMap((x) => (x && typeof x === 'object' && !Array.isArray(x) && typeof x.url === 'string' ? [{ label: String(x.label ?? ''), url: x.url }] : []))
    : [];

type NoteWithAccess = MeetingNote & { attendees: { userId: string }[] };

/**
 * 회의록.
 * - 작성자·참석자: 보고 고친다 (같이 쓰는 회의록). 삭제는 작성자만.
 * - '공유'하면 참석자에게 알림. 공개 범위가 '전체'면 공유 후 워크스페이스 모두가 본다.
 * - 할 일은 '업무로 등록'하면 담당자의 내 업무에 들어가고, 업무가 완료되면 할 일도 완료로 보인다.
 */
@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  private involved(auth: AuthContext, n: NoteWithAccess) {
    return n.createdById === auth.userId || n.attendees.some((a) => a.userId === auth.userId);
  }

  private visibleWhere(auth: AuthContext): Prisma.MeetingNoteWhereInput {
    const base: Prisma.MeetingNoteWhereInput = { organizationId: auth.organizationId, deletedAt: null };
    if (auth.permissions.has('meetings.read_all')) return base;
    return {
      ...base,
      OR: [
        { createdById: auth.userId },
        { attendees: { some: { userId: auth.userId } } },
        { status: 'SHARED', visibility: 'COMPANY' },
      ],
    };
  }

  private async find(auth: AuthContext, id: string, need: 'view' | 'edit' | 'owner') {
    const n = await this.prisma.meetingNote.findFirst({
      where: { id, organizationId: auth.organizationId, deletedAt: null },
      include: { attendees: { select: { userId: true } } },
    });
    if (!n) throw new NotFoundException('회의록을 찾을 수 없습니다.');
    const involved = this.involved(auth, n);
    const canView = involved || auth.permissions.has('meetings.read_all') || (n.status === 'SHARED' && n.visibility === 'COMPANY');
    if (!canView) throw new NotFoundException('회의록을 찾을 수 없습니다.');
    if (need === 'edit' && !involved) throw new ForbiddenException('작성자와 참석자만 고칠 수 있습니다.');
    if (need === 'owner' && n.createdById !== auth.userId) throw new ForbiddenException('작성자만 할 수 있습니다.');
    return { note: n, involved };
  }

  private async assertMembers(auth: AuthContext, ids: string[]) {
    if (!ids.length) return;
    const n = await this.prisma.membership.count({ where: { organizationId: auth.organizationId, userId: { in: ids } } });
    if (n !== ids.length) throw new BadRequestException('워크스페이스 구성원만 참석자·담당자로 지정할 수 있습니다.');
  }

  /** 할 일 상태: 연결된 업무가 완료면 완료 */
  private async presentItems(items: (MeetingActionItem & { assignee: { id: string; name: string; avatarUrl: string | null } | null })[]) {
    const taskIds = items.map((i) => i.taskId).filter(Boolean) as string[];
    const tasks = taskIds.length
      ? await this.prisma.task.findMany({ where: { id: { in: taskIds }, deletedAt: null }, select: { id: true, status: true } })
      : [];
    const st = new Map(tasks.map((t) => [t.id, t.status]));
    return items.map((i) => {
      const taskStatus = i.taskId ? st.get(i.taskId) ?? null : null;
      return {
        id: i.id,
        position: i.position,
        text: i.text,
        assignee: i.assignee,
        dueDate: ymd(i.dueDate),
        done: i.done || taskStatus === 'DONE',
        task: i.taskId && taskStatus ? { id: i.taskId, status: taskStatus } : null,
      };
    });
  }

  async list(auth: AuthContext, q: MeetingQueryDto) {
    const { skip, take, page, pageSize } = pageArgs(q);
    const term = q.q?.trim();
    const where: Prisma.MeetingNoteWhereInput = {
      AND: [
        this.visibleWhere(auth),
        q.scope === 'all' ? {} : { OR: [{ createdById: auth.userId }, { attendees: { some: { userId: auth.userId } } }] },
        term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { notes: { contains: term, mode: 'insensitive' } }, { decisions: { contains: term, mode: 'insensitive' } }] } : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.meetingNote.findMany({
        where,
        orderBy: { meetingAt: 'desc' },
        skip,
        take,
        include: {
          createdBy: { select: USER },
          attendees: { include: { user: { select: USER } } },
          actionItems: { select: { done: true, taskId: true } },
        },
      }),
      this.prisma.meetingNote.count({ where }),
    ]);
    const taskIds = rows.flatMap((r) => r.actionItems.map((i) => i.taskId).filter(Boolean)) as string[];
    const doneTasks = new Set(
      taskIds.length ? (await this.prisma.task.findMany({ where: { id: { in: taskIds }, status: 'DONE' }, select: { id: true } })).map((t) => t.id) : [],
    );
    return paginated(
      rows.map((r) => ({
        id: r.id,
        title: r.title,
        meetingAt: r.meetingAt,
        endAt: r.endAt,
        location: r.location,
        status: r.status,
        visibility: r.visibility,
        createdBy: r.createdBy,
        attendees: r.attendees.map((a) => a.user),
        decisionsPreview: r.decisions.slice(0, 160),
        actionCount: r.actionItems.length,
        actionDone: r.actionItems.filter((i) => i.done || (i.taskId && doneTasks.has(i.taskId))).length,
      })),
      total,
      page,
      pageSize,
    );
  }

  /** 회의록 쓰기에 불러올 수 있는 내 캘린더 일정 (최근 14일 ~ 내일) */
  async eventCandidates(auth: AuthContext) {
    const now = Date.now();
    const events = await this.prisma.calendarEvent.findMany({
      where: {
        organizationId: auth.organizationId,
        deletedAt: null,
        kind: 'EVENT',
        allDay: false,
        startAt: { gte: new Date(now - 14 * DAY), lte: new Date(now + 2 * DAY) },
        OR: [{ createdById: auth.userId }, { attendees: { some: { userId: auth.userId } } }],
      },
      orderBy: { startAt: 'desc' },
      take: 30,
      select: { id: true, title: true, startAt: true, endAt: true, location: true, _count: { select: { attendees: true } } },
    });
    const notes = events.length
      ? await this.prisma.meetingNote.findMany({ where: { eventId: { in: events.map((e) => e.id) }, deletedAt: null }, select: { id: true, eventId: true } })
      : [];
    const byEvent = new Map(notes.map((n) => [n.eventId, n.id]));
    return events.map(({ _count, ...e }) => ({ ...e, attendeeCount: _count.attendees, noteId: byEvent.get(e.id) ?? null }));
  }

  async create(auth: AuthContext, dto: CreateMeetingDto) {
    let data: Prisma.MeetingNoteUncheckedCreateInput = {
      organizationId: auth.organizationId,
      createdById: auth.userId,
      title: dto.title?.trim() || '회의',
      meetingAt: dto.meetingAt ? new Date(dto.meetingAt) : new Date(),
    };
    let attendeeIds: string[] = [auth.userId];
    if (dto.eventId) {
      const ev = await this.prisma.calendarEvent.findFirst({
        where: {
          id: dto.eventId,
          organizationId: auth.organizationId,
          deletedAt: null,
          OR: [{ createdById: auth.userId }, { attendees: { some: { userId: auth.userId } } }],
        },
        include: { attendees: { select: { userId: true } } },
      });
      if (!ev) throw new NotFoundException('일정을 찾을 수 없습니다.');
      const existing = await this.prisma.meetingNote.findFirst({
        where: { ...this.visibleWhere(auth), eventId: ev.id },
        select: { id: true },
      });
      if (existing) return { id: existing.id, created: false };
      data = { ...data, eventId: ev.id, title: dto.title?.trim() || ev.title, meetingAt: ev.startAt, endAt: ev.endAt, location: ev.location };
      attendeeIds = [...new Set([auth.userId, ev.createdById, ...ev.attendees.map((a) => a.userId)])];
    }
    const n = await this.prisma.meetingNote.create({
      data: { ...data, attendees: { create: attendeeIds.map((userId) => ({ userId })) } },
    });
    await this.audit.forUser(auth, 'meeting_note.created', { entityType: 'meeting_note', entityId: n.id, metadata: { eventId: dto.eventId ?? null } });
    return { id: n.id, created: true };
  }

  async get(auth: AuthContext, id: string) {
    const { note, involved } = await this.find(auth, id, 'view');
    const [createdBy, attendees, items, files] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: note.createdById }, select: USER }),
      this.prisma.meetingAttendee.findMany({ where: { noteId: id }, include: { user: { select: USER } } }),
      this.prisma.meetingActionItem.findMany({ where: { noteId: id }, orderBy: { position: 'asc' }, include: { assignee: { select: USER } } }),
      this.prisma.file.findMany({ where: { organizationId: auth.organizationId, targetType: 'MEETING_NOTE', targetId: id, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      id: note.id,
      title: note.title,
      meetingAt: note.meetingAt,
      endAt: note.endAt,
      location: note.location,
      eventId: note.eventId,
      visibility: note.visibility,
      status: note.status,
      sharedAt: note.sharedAt,
      externalAttendees: note.externalAttendees,
      agenda: note.agenda,
      notes: note.notes,
      decisions: note.decisions,
      links: toLinks(note.links),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      createdBy,
      attendees: attendees.map((a) => a.user).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
      actionItems: await this.presentItems(items),
      attachments: files.map((f) => ({ ...presentFile(f), isImage: (f.detectedMime ?? f.mimeType).startsWith('image/') })),
      canEdit: involved && auth.permissions.has('meetings.write'),
      canDelete: note.createdById === auth.userId,
      canCreateTasks: involved && auth.permissions.has('tasks.write'),
    };
  }

  async update(auth: AuthContext, id: string, dto: UpdateMeetingDto) {
    const { note } = await this.find(auth, id, 'edit');
    if (dto.baseUpdatedAt && new Date(dto.baseUpdatedAt).getTime() !== note.updatedAt.getTime()) {
      throw new ConflictException('다른 참석자가 먼저 회의록을 고쳤습니다. 새로 불러온 뒤 다시 저장하세요.');
    }
    const meetingAt = dto.meetingAt ? new Date(dto.meetingAt) : note.meetingAt;
    const endAt = dto.endAt === undefined ? note.endAt : dto.endAt ? new Date(dto.endAt) : null;
    if (endAt && endAt < meetingAt) throw new BadRequestException('종료 시각이 시작보다 빠릅니다.');

    let attendeeIds: string[] | undefined;
    if (dto.attendeeIds) {
      // 작성자는 항상 참석자로 남는다 (편집 권한 유지)
      attendeeIds = [...new Set([note.createdById, ...dto.attendeeIds])];
      await this.assertMembers(auth, attendeeIds);
    }
    if (dto.actionItems) {
      const assignees = [...new Set(dto.actionItems.map((i) => i.assigneeId).filter(Boolean))] as string[];
      await this.assertMembers(auth, assignees);
    }
    const before = new Set(note.attendees.map((a) => a.userId));

    await this.prisma.$transaction(async (tx) => {
      await tx.meetingNote.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          meetingAt,
          endAt,
          ...(dto.location !== undefined ? { location: dto.location?.trim() || null } : {}),
          ...(dto.visibility ? { visibility: dto.visibility } : {}),
          ...(dto.externalAttendees !== undefined ? { externalAttendees: dto.externalAttendees } : {}),
          ...(dto.agenda !== undefined ? { agenda: dto.agenda } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.decisions !== undefined ? { decisions: dto.decisions } : {}),
          ...(dto.links !== undefined
            ? { links: dto.links.filter((l) => l.url.trim()).map((l) => ({ label: l.label.trim() || l.url.trim(), url: l.url.trim() })) }
            : {}),
        },
      });
      if (attendeeIds) {
        await tx.meetingAttendee.deleteMany({ where: { noteId: id, userId: { notIn: attendeeIds } } });
        await tx.meetingAttendee.createMany({ data: attendeeIds.map((userId) => ({ noteId: id, userId })), skipDuplicates: true });
      }
      if (dto.actionItems) {
        const existing = await tx.meetingActionItem.findMany({ where: { noteId: id } });
        const byId = new Map(existing.map((e) => [e.id, e]));
        const keep = new Set<string>();
        for (const [position, i] of dto.actionItems.entries()) {
          const data = {
            position,
            text: i.text.trim(),
            assigneeId: i.assigneeId ?? null,
            dueDate: dateOnly(i.dueDate),
            done: i.done ?? false,
          };
          const prev = i.id ? byId.get(i.id) : undefined;
          if (prev) {
            keep.add(prev.id);
            await tx.meetingActionItem.update({ where: { id: prev.id }, data });
          } else {
            keep.add((await tx.meetingActionItem.create({ data: { ...data, noteId: id }, select: { id: true } })).id);
          }
        }
        await tx.meetingActionItem.deleteMany({ where: { noteId: id, id: { notIn: [...keep] } } });
      }
    });

    // 공유된 회의록에 새로 추가된 참석자에게 알린다
    if (note.status === 'SHARED' && attendeeIds) {
      const added = attendeeIds.filter((u) => !before.has(u));
      await this.notifyShared(auth, id, dto.title ?? note.title, added);
    }
    return this.get(auth, id);
  }

  private notifyShared(auth: AuthContext, id: string, title: string, userIds: string[]) {
    return this.notify.send({
      organizationId: auth.organizationId,
      userIds,
      actorId: auth.userId,
      type: 'SYSTEM',
      title: `회의록이 공유되었습니다: ${title}`,
      body: `${auth.name}님이 회의록을 공유했습니다.`,
      link: LINK(id),
      entityType: 'MEETING_NOTE',
      entityId: id,
    });
  }

  /** 참석자에게 공유 (다시 누르면 다시 알린다) */
  async share(auth: AuthContext, id: string) {
    const { note } = await this.find(auth, id, 'edit');
    await this.prisma.meetingNote.update({ where: { id }, data: { status: 'SHARED', sharedAt: new Date() } });
    await this.notifyShared(auth, id, note.title, note.attendees.map((a) => a.userId));
    await this.audit.forUser(auth, 'meeting_note.shared', { entityType: 'meeting_note', entityId: id });
    return this.get(auth, id);
  }

  async remove(auth: AuthContext, id: string) {
    await this.find(auth, id, 'owner');
    await this.prisma.meetingNote.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.forUser(auth, 'meeting_note.deleted', { entityType: 'meeting_note', entityId: id });
    return { ok: true };
  }

  /** 할 일을 업무로 등록 (담당자 배정·마감일, 설명에 회의록 링크). itemId 없으면 아직 등록 안 한 할 일 전부 */
  async createTasks(auth: AuthContext, id: string, itemId?: string) {
    const { note } = await this.find(auth, id, 'edit');
    if (!auth.permissions.has('tasks.write')) throw new ForbiddenException('업무를 만들 권한이 없습니다.');
    const items = await this.prisma.meetingActionItem.findMany({
      where: { noteId: id, taskId: null, done: false, ...(itemId ? { id: itemId } : {}) },
      orderBy: { position: 'asc' },
    });
    if (itemId && !items.length) throw new BadRequestException('이미 업무로 등록했거나 완료한 할 일입니다.');
    const when = note.meetingAt.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });
    let created = 0;
    for (const i of items) {
      const t = await this.tasks.create(auth, {
        title: i.text.slice(0, 300),
        description: `회의록 「${note.title}」(${when})에서 정한 할 일입니다.\n${LINK(id)}`,
        ...(i.dueDate ? { dueDate: ymd(i.dueDate)! } : {}),
        ...(i.assigneeId ? { assigneeIds: [i.assigneeId] } : { assigneeIds: [auth.userId] }),
      });
      await this.prisma.meetingActionItem.update({ where: { id: i.id }, data: { taskId: t.id } });
      created++;
    }
    return { created, note: await this.get(auth, id) };
  }
}
