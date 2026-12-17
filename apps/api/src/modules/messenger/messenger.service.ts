import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ChatMember, ChatRoom, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { NotifyService } from '../../common/notify/notify.service';
import { PushService } from '../../common/notify/push.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { StorageService } from '../../common/storage/storage.service';
import { presentFile } from '../files/files.service';
import { TasksService } from '../projects/tasks.service';
import { thumbKeys } from '../files/file-thumbnail';
import {
  CHANNEL_CREATE_RANK, canViewRoom, defaultChannelKey, dmKey, excerpt, isGuest, isOrgChannelAdmin, isWatching, presenceStatus,
} from './messenger-access';
import {
  AddMembersDto, CreateRoomDto, EditMessageDto, MessageToTaskDto, MessagesQueryDto, SendMessageDto, UpdateMyMembershipDto, UpdateRoomDto,
} from './messenger.dto';

const DEFAULT_CHANNEL_NAME = '전체';
const MAX_REACTION_KINDS = 30;
/** 읽음 신호를 보낼 최대 인원 (큰 채널은 읽음 신호 생략 — 화면 주기 확인으로 반영) */
const READ_SIGNAL_MAX = 50;

const userSelect = { id: true, name: true, avatarUrl: true } as const;
const messageInclude = {
  author: { select: userSelect },
  reactions: { select: { emoji: true, userId: true, user: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
  attachments: { select: { fileId: true } },
} satisfies Prisma.ChatMessageInclude;
type MessageRow = Prisma.ChatMessageGetPayload<{ include: typeof messageInclude }>;

type RoomCtx = { room: ChatRoom; member: ChatMember | null };

@Injectable()
export class MessengerService {
  private readonly logger = new Logger(MessengerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly realtime: RealtimeService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
    @Optional() private readonly push?: PushService,
  ) {}

  // ───────────── 공통 ─────────────

  /** 조직의 활성 사용자 (게스트 여부 포함) */
  private async activeUsers(auth: AuthContext, ids: string[]) {
    const unique = [...new Set(ids)].filter(Boolean);
    if (!unique.length) return new Map<string, { id: string; name: string; avatarUrl: string | null; guest: boolean }>();
    const rows = await this.prisma.membership.findMany({
      where: { organizationId: auth.organizationId, userId: { in: unique }, employmentStatus: { not: 'RESIGNED' }, user: { status: 'ACTIVE', deletedAt: null } },
      select: { role: { select: { key: true } }, user: { select: userSelect } },
    });
    return new Map(rows.map((r) => [r.user.id, { ...r.user, guest: r.role.key === 'GUEST' }]));
  }

  private async loadRoom(auth: AuthContext, roomId: string): Promise<RoomCtx> {
    // 방·참여 정보는 서로 독립이므로 한 번에 조회 (DB 왕복 1회분 절약)
    const [room, m] = await Promise.all([
      this.prisma.chatRoom.findFirst({ where: { id: roomId, organizationId: auth.organizationId } }),
      this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId: auth.userId } } }),
    ]);
    if (!room) throw new NotFoundException('대화방을 찾을 수 없습니다.');
    return { room, member: m && !m.leftAt ? m : null };
  }

  /** 열람 (참여 중이거나, 참여 전 볼 수 있는 채널) — 볼 수 없으면 존재 여부도 알리지 않는다 */
  private async requireView(auth: AuthContext, roomId: string): Promise<RoomCtx> {
    const ctx = await this.loadRoom(auth, roomId);
    if (!canViewRoom(auth, ctx.room, ctx.member)) throw new NotFoundException('대화방을 찾을 수 없습니다.');
    return ctx;
  }

  /** 참여자 전용 동작 (보내기·반응·읽음 등) */
  private async requireMember(auth: AuthContext, roomId: string, opts: { write?: boolean } = {}): Promise<RoomCtx & { member: ChatMember }> {
    const ctx = await this.requireView(auth, roomId);
    if (!ctx.member) throw new ForbiddenException('대화방에 참여한 뒤 이용할 수 있습니다.');
    if (opts.write && ctx.room.archivedAt) throw new ForbiddenException('보관된 대화방에는 메시지를 보낼 수 없습니다.');
    return ctx as RoomCtx & { member: ChatMember };
  }

  /** 방 관리 권한: 채널은 방 관리자 또는 최고관리자, 그룹은 참여자 누구나 */
  private canManage(auth: AuthContext, ctx: RoomCtx): boolean {
    if (ctx.room.type === 'CHANNEL') return isOrgChannelAdmin(auth) || (!!ctx.member && ctx.member.role !== 'MEMBER');
    if (ctx.room.type === 'GROUP') return !!ctx.member;
    return false;
  }

  private async activeMemberIds(roomId: string): Promise<string[]> {
    const rows = await this.prisma.chatMember.findMany({ where: { roomId, leftAt: null }, select: { userId: true } });
    return rows.map((r) => r.userId);
  }

  private link(roomId: string, messageId?: string) {
    return `/admin/messenger?room=${roomId}${messageId ? `&msg=${messageId}` : ''}`;
  }

  private async presentMessages(auth: AuthContext, rows: MessageRow[]) {
    const fileIds = rows.flatMap((r) => r.attachments.map((a) => a.fileId));
    const files = fileIds.length
      ? await this.prisma.file.findMany({ where: { id: { in: fileIds }, organizationId: auth.organizationId, deletedAt: null } })
      : [];
    const fileMap = new Map(files.map((f) => [f.id, f]));
    return rows.map((m) => {
      const deleted = !!m.deletedAt;
      const reactions = new Map<string, { emoji: string; count: number; mine: boolean; users: string[] }>();
      if (!deleted) {
        for (const r of m.reactions) {
          const cur = reactions.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, users: [] };
          cur.count += 1;
          cur.mine ||= r.userId === auth.userId;
          if (cur.users.length < 10) cur.users.push(r.user.name);
          reactions.set(r.emoji, cur);
        }
      }
      return {
        id: m.id,
        roomId: m.roomId,
        parentId: m.parentId,
        author: m.author,
        system: !m.authorId && !m.author,
        body: deleted ? '' : m.body,
        deleted,
        mentions: deleted ? [] : m.mentions,
        mentionAll: deleted ? false : m.mentionAll,
        link: deleted ? null : m.link,
        replyCount: m.replyCount,
        lastReplyAt: m.lastReplyAt,
        pinned: !!m.pinnedAt && !deleted,
        editedAt: m.editedAt,
        createdAt: m.createdAt,
        mine: !!m.authorId && m.authorId === auth.userId,
        reactions: [...reactions.values()],
        attachments: deleted ? [] : m.attachments.map((a) => fileMap.get(a.fileId)).filter((f) => !!f).map((f) => presentFile(f!)),
      };
    });
  }

  // ───────────── 대화방 ─────────────

  /** 회사 전체 채널 보장 + 게스트가 아닌 사용자는 자동 참여 */
  private async ensureDefaultChannel(auth: AuthContext): Promise<void> {
    if (isGuest(auth)) return;
    const room = await this.prisma.chatRoom.upsert({
      where: { dmKey: defaultChannelKey(auth.organizationId) },
      update: {},
      create: {
        organizationId: auth.organizationId, type: 'CHANNEL', name: DEFAULT_CHANNEL_NAME, topic: '회사 전체 공지·대화 채널',
        isDefault: true, dmKey: defaultChannelKey(auth.organizationId),
      },
      select: { id: true },
    });
    await this.prisma.chatMember.upsert({
      where: { roomId_userId: { roomId: room.id, userId: auth.userId } },
      update: {},
      create: { roomId: room.id, userId: auth.userId, lastReadAt: new Date() },
    });
  }

  private async unreadMap(auth: AuthContext): Promise<Map<string, { unread: number; mentions: number }>> {
    const rows = await this.prisma.$queryRaw<{ roomId: string; unread: bigint; mentions: bigint }[]>`
      SELECT m."roomId" AS "roomId",
             COUNT(msg.id) AS unread,
             COUNT(msg.id) FILTER (WHERE ${auth.userId} = ANY(msg.mentions) OR msg."mentionAll") AS mentions
      FROM chat_members m
      JOIN chat_messages msg ON msg."roomId" = m."roomId"
        AND msg."parentId" IS NULL
        AND msg."deletedAt" IS NULL
        AND msg."createdAt" > COALESCE(m."lastReadAt", m."joinedAt")
        AND msg."authorId" IS DISTINCT FROM m."userId"
      WHERE m."userId" = ${auth.userId}::uuid AND m."leftAt" IS NULL
      GROUP BY m."roomId"`;
    return new Map(rows.map((r) => [r.roomId, { unread: Number(r.unread), mentions: Number(r.mentions) }]));
  }

  async listRooms(auth: AuthContext) {
    await this.ensureDefaultChannel(auth);
    const memberships = await this.prisma.chatMember.findMany({
      where: { userId: auth.userId, leftAt: null, room: { organizationId: auth.organizationId } },
      include: {
        room: {
          include: {
            members: { where: { leftAt: null }, select: { userId: true, user: { select: userSelect } }, take: 6 },
            _count: { select: { members: { where: { leftAt: null } } } },
          },
        },
      },
    });
    const unread = await this.unreadMap(auth);
    const roomIds = memberships.map((m) => m.roomId);
    // 방별 마지막 메시지 (미리보기)
    const lasts = roomIds.length
      ? await this.prisma.$queryRaw<{ roomId: string; body: string; deleted: boolean; authorName: string | null; createdAt: Date }[]>`
          SELECT DISTINCT ON (msg."roomId") msg."roomId" AS "roomId", msg.body, (msg."deletedAt" IS NOT NULL) AS deleted,
                 u.name AS "authorName", msg."createdAt" AS "createdAt"
          FROM chat_messages msg LEFT JOIN users u ON u.id = msg."authorId"
          WHERE msg."roomId" IN (${Prisma.join(roomIds.map((id) => Prisma.sql`${id}::uuid`))}) AND msg."parentId" IS NULL
          ORDER BY msg."roomId", msg."createdAt" DESC`
      : [];
    const lastMap = new Map(lasts.map((l) => [l.roomId, l]));
    return memberships
      .map(({ room, ...m }) => {
        const others = room.members.filter((x) => x.userId !== auth.userId).map((x) => x.user);
        const u = unread.get(room.id) ?? { unread: 0, mentions: 0 };
        const last = lastMap.get(room.id);
        return {
          id: room.id,
          type: room.type,
          name: this.roomName(room, others),
          topic: room.topic,
          isPrivate: room.isPrivate,
          isDefault: room.isDefault,
          archived: !!room.archivedAt,
          muted: m.muted,
          role: m.role,
          memberCount: room._count.members,
          members: room.type === 'DM' || room.type === 'GROUP' ? others.slice(0, 5) : [],
          self: room.type === 'DM' && others.length === 0,
          unread: u.unread,
          mentionCount: u.mentions,
          lastMessageAt: room.lastMessageAt ?? room.createdAt,
          lastMessage: last ? { body: last.deleted ? '삭제된 메시지입니다.' : excerpt(last.body), authorName: last.authorName, createdAt: last.createdAt } : null,
        };
      })
      .sort((a, b) => +new Date(b.lastMessageAt) - +new Date(a.lastMessageAt));
  }

  private roomName(room: Pick<ChatRoom, 'type' | 'name'>, others: { name: string }[]): string {
    if (room.type === 'DM') return others[0]?.name ?? '나에게';
    if (room.type === 'GROUP') return room.name || others.map((o) => o.name).join(', ') || '그룹 대화';
    return room.name ?? '대화방';
  }

  async unreadSummary(auth: AuthContext) {
    const rooms = await this.prisma.chatMember.findMany({ where: { userId: auth.userId, leftAt: null, room: { organizationId: auth.organizationId } }, select: { roomId: true, muted: true } });
    const unread = await this.unreadMap(auth);
    let total = 0;
    let mentions = 0;
    for (const r of rooms) {
      const u = unread.get(r.roomId);
      if (!u) continue;
      mentions += u.mentions;
      if (!r.muted) total += u.unread;
    }
    return { total, mentions };
  }

  /** 참여하지 않은 채널 둘러보기 (공개 채널, 최고관리자는 비공개 포함) */
  async browseChannels(auth: AuthContext) {
    if (isGuest(auth)) return [];
    const rows = await this.prisma.chatRoom.findMany({
      where: {
        organizationId: auth.organizationId, type: 'CHANNEL', archivedAt: null,
        ...(isOrgChannelAdmin(auth) ? {} : { isPrivate: false }),
        members: { none: { userId: auth.userId, leftAt: null } },
      },
      select: { id: true, name: true, topic: true, isPrivate: true, _count: { select: { members: { where: { leftAt: null } } } } },
      orderBy: { name: 'asc' },
      take: 500,
    });
    return rows.map((r) => ({ id: r.id, name: r.name, topic: r.topic, isPrivate: r.isPrivate, memberCount: r._count.members }));
  }

  async getRoom(auth: AuthContext, roomId: string) {
    const ctx = await this.requireView(auth, roomId);
    const members = await this.prisma.chatMember.findMany({
      where: { roomId, leftAt: null },
      select: { userId: true, role: true, lastReadAt: true, joinedAt: true, user: { select: userSelect } },
      orderBy: { joinedAt: 'asc' },
      take: 1000,
    });
    const roleRows = await this.prisma.membership.findMany({
      where: { organizationId: auth.organizationId, userId: { in: members.map((m) => m.userId) } },
      select: { userId: true, role: { select: { key: true } } },
    });
    const guest = new Set(roleRows.filter((r) => r.role.key === 'GUEST').map((r) => r.userId));
    const others = members.filter((m) => m.userId !== auth.userId).map((m) => m.user);
    const pinnedCount = await this.prisma.chatMessage.count({ where: { roomId, pinnedAt: { not: null }, deletedAt: null } });
    const { room, member } = ctx;
    return {
      id: room.id,
      type: room.type,
      name: this.roomName(room, others),
      rawName: room.name,
      topic: room.topic,
      isPrivate: room.isPrivate,
      isDefault: room.isDefault,
      archived: !!room.archivedAt,
      createdAt: room.createdAt,
      joined: !!member,
      muted: member?.muted ?? false,
      role: member?.role ?? null,
      lastReadAt: member?.lastReadAt ?? null,
      canManage: this.canManage(auth, ctx),
      canPost: !!member && !room.archivedAt && room.type !== 'BOT',
      canInvite: this.canInvite(auth, ctx),
      canLeave: !!member && (room.type === 'CHANNEL' || room.type === 'GROUP') && !room.isDefault,
      pinnedCount,
      members: members.map((m) => ({ ...m.user, role: m.role, lastReadAt: m.lastReadAt, guest: guest.has(m.userId) })),
    };
  }

  private canInvite(auth: AuthContext, ctx: RoomCtx): boolean {
    if (isGuest(auth) || ctx.room.archivedAt || ctx.room.isDefault) return false;
    if (ctx.room.type === 'GROUP') return !!ctx.member;
    if (ctx.room.type !== 'CHANNEL') return false;
    if (ctx.room.isPrivate) return this.canManage(auth, ctx);
    return !!ctx.member || isOrgChannelAdmin(auth);
  }

  async createRoom(auth: AuthContext, dto: CreateRoomDto) {
    if (isGuest(auth)) throw new ForbiddenException('게스트는 대화방을 만들 수 없습니다.');
    const memberIds = [...new Set(dto.memberIds ?? [])].filter((id) => id !== auth.userId);
    const users = await this.activeUsers(auth, memberIds);
    if (users.size !== memberIds.length) throw new BadRequestException('초대할 수 없는 사용자가 포함되어 있습니다.');

    if (dto.type === 'CHANNEL') {
      if (auth.roleRank < CHANNEL_CREATE_RANK) throw new ForbiddenException('채널은 매니저 이상만 만들 수 있습니다.');
      const name = dto.name?.trim().replace(/^#/, '');
      if (!name) throw new BadRequestException('채널 이름을 입력하세요.');
      const dup = await this.prisma.chatRoom.count({ where: { organizationId: auth.organizationId, type: 'CHANNEL', archivedAt: null, name: { equals: name, mode: 'insensitive' } } });
      if (dup) throw new ConflictException('같은 이름의 채널이 이미 있습니다.');
      const room = await this.prisma.chatRoom.create({
        data: {
          organizationId: auth.organizationId, type: 'CHANNEL', name, topic: dto.topic?.trim() || null, isPrivate: !!dto.isPrivate,
          createdById: auth.userId, lastMessageAt: new Date(),
          members: { create: [{ userId: auth.userId, role: 'OWNER', lastReadAt: new Date() }, ...memberIds.map((userId) => ({ userId }))] },
        },
      });
      await this.audit.forUser(auth, 'chat.channel_created', { entityType: 'chat_room', entityId: room.id, metadata: { name, isPrivate: room.isPrivate } });
      await this.realtime.signal(memberIds, { kind: 'room', roomId: room.id });
      return { id: room.id };
    }

    // 그룹 대화: 게스트 제외, 본인 포함 3명 이상
    if ([...users.values()].some((u) => u.guest)) throw new BadRequestException('게스트는 채널에만 초대할 수 있습니다.');
    if (memberIds.length < 2) throw new BadRequestException('그룹 대화는 본인 포함 3명 이상이어야 합니다. 1명과는 1:1 대화를 이용하세요.');
    const room = await this.prisma.chatRoom.create({
      data: {
        organizationId: auth.organizationId, type: 'GROUP', name: dto.name?.trim() || null, createdById: auth.userId, lastMessageAt: new Date(),
        members: { create: [{ userId: auth.userId, role: 'OWNER', lastReadAt: new Date() }, ...memberIds.map((userId) => ({ userId }))] },
      },
    });
    await this.realtime.signal(memberIds, { kind: 'room', roomId: room.id });
    return { id: room.id };
  }

  /** 1:1 대화 열기 (없으면 만든다). 본인을 지정하면 '나에게' 메모 대화 */
  async openDm(auth: AuthContext, userId: string) {
    if (isGuest(auth)) throw new ForbiddenException('게스트는 1:1 대화를 사용할 수 없습니다.');
    const users = await this.activeUsers(auth, [userId]);
    const target = users.get(userId);
    if (!target) throw new NotFoundException('대화 상대를 찾을 수 없습니다.');
    if (target.guest) throw new BadRequestException('게스트와는 1:1 대화를 할 수 없습니다.');
    const key = dmKey(auth.organizationId, auth.userId, userId);
    const ids = [...new Set([auth.userId, userId])];
    const room = await this.prisma.chatRoom.upsert({
      where: { dmKey: key },
      update: {},
      create: { organizationId: auth.organizationId, type: 'DM', dmKey: key, createdById: auth.userId },
      select: { id: true },
    });
    for (const id of ids) {
      await this.prisma.chatMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId: id } },
        update: { leftAt: null },
        create: { roomId: room.id, userId: id, role: 'MEMBER' },
      });
    }
    return { id: room.id };
  }

  async updateRoom(auth: AuthContext, roomId: string, dto: UpdateRoomDto) {
    const ctx = await this.requireView(auth, roomId);
    if (!this.canManage(auth, ctx)) throw new ForbiddenException('대화방 설정을 바꿀 권한이 없습니다.');
    const data: Prisma.ChatRoomUpdateInput = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim().replace(/^#/, '');
      if (ctx.room.type === 'CHANNEL') {
        if (!name) throw new BadRequestException('채널 이름을 입력하세요.');
        const dup = await this.prisma.chatRoom.count({ where: { organizationId: auth.organizationId, type: 'CHANNEL', archivedAt: null, id: { not: roomId }, name: { equals: name, mode: 'insensitive' } } });
        if (dup) throw new ConflictException('같은 이름의 채널이 이미 있습니다.');
      }
      data.name = name || null;
    }
    if (dto.topic !== undefined) data.topic = dto.topic?.trim() || null;
    if (dto.isPrivate !== undefined) {
      if (ctx.room.type !== 'CHANNEL' || ctx.room.isDefault) throw new BadRequestException('이 대화방은 공개 여부를 바꿀 수 없습니다.');
      data.isPrivate = dto.isPrivate;
    }
    if (dto.archived !== undefined) {
      if (ctx.room.type !== 'CHANNEL' || ctx.room.isDefault) throw new BadRequestException('이 대화방은 보관할 수 없습니다.');
      data.archivedAt = dto.archived ? new Date() : null;
    }
    await this.prisma.chatRoom.update({ where: { id: roomId }, data });
    if (ctx.room.type === 'CHANNEL') {
      await this.audit.forUser(auth, 'chat.channel_updated', { entityType: 'chat_room', entityId: roomId, metadata: { fields: Object.keys(data) } });
    }
    await this.realtime.signal(await this.activeMemberIds(roomId), { kind: 'room', roomId });
    return this.getRoom(auth, roomId);
  }

  async join(auth: AuthContext, roomId: string) {
    const ctx = await this.requireView(auth, roomId);
    if (ctx.member) return { ok: true };
    if (ctx.room.type !== 'CHANNEL' || ctx.room.archivedAt) throw new ForbiddenException('참여할 수 없는 대화방입니다.');
    await this.prisma.chatMember.upsert({
      where: { roomId_userId: { roomId, userId: auth.userId } },
      update: { leftAt: null, joinedAt: new Date(), lastReadAt: new Date(), role: 'MEMBER' },
      create: { roomId, userId: auth.userId, lastReadAt: new Date() },
    });
    await this.realtime.signal(await this.activeMemberIds(roomId), { kind: 'room', roomId });
    return { ok: true };
  }

  async leave(auth: AuthContext, roomId: string) {
    const ctx = await this.requireMember(auth, roomId);
    if (!(ctx.room.type === 'CHANNEL' || ctx.room.type === 'GROUP') || ctx.room.isDefault) throw new BadRequestException('이 대화방은 나갈 수 없습니다.');
    await this.prisma.chatMember.update({ where: { id: ctx.member.id }, data: { leftAt: new Date(), role: 'MEMBER' } });
    await this.realtime.signal(await this.activeMemberIds(roomId), { kind: 'room', roomId });
    return { ok: true };
  }

  async addMembers(auth: AuthContext, roomId: string, dto: AddMembersDto) {
    const ctx = await this.requireView(auth, roomId);
    if (!this.canInvite(auth, ctx)) throw new ForbiddenException('이 대화방에 사람을 초대할 권한이 없습니다.');
    const ids = [...new Set(dto.userIds)];
    const users = await this.activeUsers(auth, ids);
    if (users.size !== ids.length) throw new BadRequestException('초대할 수 없는 사용자가 포함되어 있습니다.');
    if (ctx.room.type !== 'CHANNEL' && [...users.values()].some((u) => u.guest)) throw new BadRequestException('게스트는 채널에만 초대할 수 있습니다.');
    for (const userId of ids) {
      await this.prisma.chatMember.upsert({
        where: { roomId_userId: { roomId, userId } },
        update: { leftAt: null, joinedAt: new Date() },
        create: { roomId, userId },
      });
    }
    if (ctx.room.type === 'CHANNEL') {
      await this.audit.forUser(auth, 'chat.members_added', { entityType: 'chat_room', entityId: roomId, metadata: { userIds: ids } });
    }
    await this.realtime.signal(await this.activeMemberIds(roomId), { kind: 'room', roomId });
    return this.getRoom(auth, roomId);
  }

  async removeMember(auth: AuthContext, roomId: string, userId: string) {
    const ctx = await this.requireView(auth, roomId);
    if (userId === auth.userId) return this.leave(auth, roomId);
    if (ctx.room.isDefault || !(ctx.room.type === 'CHANNEL' || ctx.room.type === 'GROUP')) throw new BadRequestException('이 대화방에서는 내보낼 수 없습니다.');
    const canRemove = ctx.room.type === 'CHANNEL' ? this.canManage(auth, ctx) : ctx.member?.role === 'OWNER';
    if (!canRemove) throw new ForbiddenException('참여자를 내보낼 권한이 없습니다.');
    const target = await this.prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId } } });
    if (!target || target.leftAt) throw new NotFoundException('참여자를 찾을 수 없습니다.');
    await this.prisma.chatMember.update({ where: { id: target.id }, data: { leftAt: new Date(), role: 'MEMBER' } });
    if (ctx.room.type === 'CHANNEL') {
      await this.audit.forUser(auth, 'chat.member_removed', { entityType: 'chat_room', entityId: roomId, metadata: { userId } });
    }
    await this.realtime.signal([...(await this.activeMemberIds(roomId)), userId], { kind: 'room', roomId });
    return { ok: true };
  }

  async updateMyMembership(auth: AuthContext, roomId: string, dto: UpdateMyMembershipDto) {
    const ctx = await this.requireMember(auth, roomId);
    await this.prisma.chatMember.update({ where: { id: ctx.member.id }, data: { ...(dto.muted !== undefined ? { muted: dto.muted } : {}) } });
    return { ok: true };
  }

  async markRead(auth: AuthContext, roomId: string) {
    const ctx = await this.requireMember(auth, roomId);
    await this.prisma.chatMember.update({ where: { id: ctx.member.id }, data: { lastReadAt: new Date() } });
    const ids = await this.activeMemberIds(roomId);
    if (ids.length <= READ_SIGNAL_MAX) await this.realtime.signal(ids, { kind: 'read', roomId });
    return { ok: true };
  }

  // ───────────── 메시지 ─────────────

  async listMessages(auth: AuthContext, roomId: string, q: MessagesQueryDto) {
    await this.requireView(auth, roomId);
    const limit = q.limit ?? 50;
    if (q.after) {
      // 새 메시지만 (실시간 신호를 받은 화면이 최근 이후 분량만 받아 간다). 같은 시각 메시지를 놓치지 않도록 이상(>=)으로 조회
      const rows = await this.prisma.chatMessage.findMany({
        where: { roomId, parentId: null, createdAt: { gte: new Date(q.after) } },
        include: messageInclude,
        orderBy: { createdAt: 'asc' },
        take: limit + 1,
      });
      return { items: await this.presentMessages(auth, rows.slice(0, limit)), hasMore: rows.length > limit };
    }
    const rows = await this.prisma.chatMessage.findMany({
      where: { roomId, parentId: null, ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
      include: messageInclude,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    return { items: await this.presentMessages(auth, page), hasMore };
  }

  async thread(auth: AuthContext, messageId: string) {
    const first = await this.prisma.chatMessage.findUnique({ where: { id: messageId }, select: { roomId: true, parentId: true } });
    if (!first) throw new NotFoundException('메시지를 찾을 수 없습니다.');
    await this.requireView(auth, first.roomId);
    const parent = await this.prisma.chatMessage.findUnique({ where: { id: first.parentId ?? messageId }, include: messageInclude });
    if (!parent) throw new NotFoundException('메시지를 찾을 수 없습니다.');
    const replies = await this.prisma.chatMessage.findMany({ where: { parentId: parent.id }, include: messageInclude, orderBy: { createdAt: 'asc' }, take: 1000 });
    const [p, ...r] = await this.presentMessages(auth, [parent, ...replies]);
    return { parent: p, replies: r };
  }

  async pins(auth: AuthContext, roomId: string) {
    await this.requireView(auth, roomId);
    const rows = await this.prisma.chatMessage.findMany({ where: { roomId, pinnedAt: { not: null }, deletedAt: null }, include: messageInclude, orderBy: { pinnedAt: 'desc' }, take: 100 });
    return this.presentMessages(auth, rows);
  }

  async send(auth: AuthContext, roomId: string, dto: SendMessageDto) {
    const ctx = await this.requireMember(auth, roomId, { write: true });
    if (ctx.room.type === 'BOT') throw new ForbiddenException('알림함에는 메시지를 보낼 수 없습니다.');
    const body = dto.body.replace(/\r\n/g, '\n').trim();
    const fileIds = [...new Set(dto.fileIds ?? [])];
    if (!body && fileIds.length === 0) throw new BadRequestException('메시지 내용을 입력하세요.');

    if (fileIds.length && (isGuest(auth) || !auth.permissions.has('files.write'))) throw new ForbiddenException('파일을 보낼 권한이 없습니다.');

    // 서로 독립인 확인 작업은 한꺼번에 (보내기 응답 시간 단축)
    const [parent, memberIds, fileCheck] = await Promise.all([
      dto.parentId
        ? this.prisma.chatMessage.findFirst({ where: { id: dto.parentId, roomId, parentId: null, deletedAt: null }, select: { id: true, authorId: true } })
        : Promise.resolve(null),
      this.activeMemberIds(roomId),
      fileIds.length
        ? Promise.all([
            this.prisma.file.count({
              where: {
                id: { in: fileIds }, organizationId: auth.organizationId, uploadedById: auth.userId, deletedAt: null,
                targetType: 'CHAT_ROOM', targetId: roomId,
              },
            }),
            this.prisma.chatAttachment.count({ where: { fileId: { in: fileIds } } }),
          ])
        : Promise.resolve(null),
    ]);
    if (dto.parentId && !parent) throw new BadRequestException('답글을 달 메시지를 찾을 수 없습니다.');
    if (fileCheck && (fileCheck[0] !== fileIds.length || fileCheck[1] > 0)) throw new BadRequestException('첨부할 수 없는 파일이 포함되어 있습니다. 다시 올려 주세요.');

    const memberSet = new Set(memberIds);
    const mentions = [...new Set(dto.mentionIds ?? [])].filter((id) => memberSet.has(id) && id !== auth.userId);
    const mentionAll = !!dto.mentionAll && (ctx.room.type === 'CHANNEL' || ctx.room.type === 'GROUP');

    const now = new Date();
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.chatMessage.create({
        data: {
          roomId, authorId: auth.userId, parentId: parent?.id ?? null, body, mentions, mentionAll, createdAt: now,
          attachments: fileIds.length ? { create: fileIds.map((fileId) => ({ fileId })) } : undefined,
        },
        include: messageInclude,
      });
      if (parent) await tx.chatMessage.update({ where: { id: parent.id }, data: { replyCount: { increment: 1 }, lastReplyAt: now } });
      await tx.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: now } });
      await tx.chatMember.update({ where: { id: ctx.member.id }, data: { lastReadAt: now } });
      return m;
    });

    // 저장 직후 바로 "새 메시지" 신호 → 받는 사람 화면이 알림 처리를 기다리지 않고 곧바로 갱신
    const [, , [presented]] = await Promise.all([
      this.realtime.signal(memberIds, { kind: 'message', roomId, ...(parent ? {} : { op: 'new' as const }) }),
      this.notifyMessage(auth, ctx.room, msg.id, body, { mentions, mentionAll, parentAuthorId: parent?.authorId ?? null, memberIds, isReply: !!parent, hasFiles: fileIds.length > 0 }),
      this.presentMessages(auth, [msg]),
    ]);
    return presented;
  }

  /** 알림 센터: @멘션, @채널(알림 끈 사람 제외), 내 메시지에 달린 스레드 답글 */
  private async notifyMessage(
    auth: AuthContext, room: ChatRoom, messageId: string, body: string,
    o: { mentions: string[]; mentionAll: boolean; parentAuthorId: string | null; memberIds: string[]; isReply?: boolean; hasFiles?: boolean },
  ) {
    const me = await this.prisma.user.findUnique({ where: { id: auth.userId }, select: { name: true } });
    const where = room.type === 'CHANNEL' ? `#${room.name}` : room.type === 'GROUP' ? '그룹 대화' : '1:1 대화';
    const preview = excerpt(body, 100) || '(파일)';
    const link = this.link(room.id, messageId);
    let targets = [...o.mentions];
    if (o.mentionAll) {
      const muted = await this.prisma.chatMember.findMany({ where: { roomId: room.id, leftAt: null, muted: true }, select: { userId: true } });
      const mutedSet = new Set(muted.map((m) => m.userId));
      targets = [...new Set([...targets, ...o.memberIds.filter((id) => !mutedSet.has(id))])];
    }
    if (targets.length) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: targets, type: 'MENTION', actorId: auth.userId,
        title: `${me?.name ?? '누군가'}님이 ${where}에서 회원님을 언급했습니다`, body: preview, link, entityType: 'CHAT_ROOM', entityId: room.id,
      });
    }
    if (o.parentAuthorId && o.parentAuthorId !== auth.userId && !targets.includes(o.parentAuthorId) && o.memberIds.includes(o.parentAuthorId)) {
      await this.notify.send({
        organizationId: auth.organizationId, userIds: [o.parentAuthorId], type: 'COMMENT', actorId: auth.userId,
        title: `${me?.name ?? '누군가'}님이 ${where}에서 회원님의 메시지에 답글을 남겼습니다`, body: preview, link, entityType: 'CHAT_ROOM', entityId: room.id,
      });
    }
    // 일반 새 메시지: 알림 센터에는 쌓지 않고 휴대폰·PC 푸시만 (위에서 이미 알림을 받은 사람·스레드 답글 제외)
    if (!o.isReply) {
      const already = new Set([...targets, ...(o.parentAuthorId ? [o.parentAuthorId] : [])]);
      await this.pushNewMessage(auth, room, {
        recipients: o.memberIds.filter((id) => id !== auth.userId && !already.has(id)),
        senderName: me?.name ?? '새 메시지',
        preview: excerpt(body, 100) || (o.hasFiles ? '파일을 보냈습니다' : ''),
        link,
      });
    }
  }

  /**
   * 새 메시지 푸시. 받지 않는 경우:
   * - 그 대화방 알림을 끈 사람
   * - 지금 오감 화면을 보고 있는 사람 (화면에서 소리·팝업으로 알림 — 중복 방지)
   * 앱 아이콘 숫자는 받는 사람별 안 읽은 메시지 수(알림 끈 대화 제외).
   */
  private async pushNewMessage(auth: AuthContext, room: ChatRoom, m: { recipients: string[]; senderName: string; preview: string; link: string }) {
    if (!this.push?.enabled || m.recipients.length === 0) return;
    const [muted, presence] = await Promise.all([
      this.prisma.chatMember.findMany({ where: { roomId: room.id, userId: { in: m.recipients }, leftAt: null, muted: true }, select: { userId: true } }),
      this.prisma.chatPresence.findMany({ where: { userId: { in: m.recipients } }, select: { userId: true, away: true, lastSeenAt: true } }),
    ]);
    const skip = new Set(muted.map((r) => r.userId));
    const now = Date.now();
    for (const p of presence) if (isWatching(p, now)) skip.add(p.userId);
    const to = m.recipients.filter((id) => !skip.has(id));
    if (!to.length) return;
    const badges = await this.unreadTotals(auth.organizationId, to);
    const title = room.type === 'CHANNEL' ? `${m.senderName} · #${room.name}` : room.type === 'GROUP' ? `${m.senderName} · ${room.name || '그룹 대화'}` : m.senderName;
    this.push.dispatchEach(
      to.map((userId) => ({ userId, payload: { title, body: m.preview, link: m.link, tag: `chat-${room.id}`, badge: badges.get(userId) ?? 0 } })),
    );
  }

  /** 여러 사람의 안 읽은 메시지 합계 (알림 끈 대화 제외) — 한 번의 쿼리 */
  private async unreadTotals(organizationId: string, userIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<{ userId: string; unread: bigint }[]>`
      SELECT m."userId" AS "userId", COUNT(msg.id) AS unread
      FROM chat_members m
      JOIN chat_rooms r ON r.id = m."roomId" AND r."organizationId" = ${organizationId}::uuid
      JOIN chat_messages msg ON msg."roomId" = m."roomId"
        AND msg."parentId" IS NULL
        AND msg."deletedAt" IS NULL
        AND msg."createdAt" > COALESCE(m."lastReadAt", m."joinedAt")
        AND msg."authorId" IS DISTINCT FROM m."userId"
      WHERE m."userId" = ANY(${userIds}::uuid[]) AND m."leftAt" IS NULL AND m.muted = false
      GROUP BY m."userId"`;
    return new Map(rows.map((r) => [r.userId, Number(r.unread)]));
  }

  private async requireMessage(auth: AuthContext, messageId: string) {
    const msg = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!msg) throw new NotFoundException('메시지를 찾을 수 없습니다.');
    const ctx = await this.requireView(auth, msg.roomId);
    return { msg, ...ctx };
  }

  async edit(auth: AuthContext, messageId: string, dto: EditMessageDto) {
    const { msg, room, member } = await this.requireMessage(auth, messageId);
    if (msg.authorId !== auth.userId || !member) throw new ForbiddenException('본인 메시지만 수정할 수 있습니다.');
    if (msg.deletedAt) throw new BadRequestException('삭제된 메시지는 수정할 수 없습니다.');
    if (room.archivedAt) throw new ForbiddenException('보관된 대화방의 메시지는 수정할 수 없습니다.');
    const body = dto.body.replace(/\r\n/g, '\n').trim();
    if (!body) throw new BadRequestException('메시지 내용을 입력하세요.');
    const memberSet = new Set(await this.activeMemberIds(room.id));
    const mentions = dto.mentionIds ? [...new Set(dto.mentionIds)].filter((id) => memberSet.has(id) && id !== auth.userId) : msg.mentions;
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: { body, mentions, editedAt: new Date() } });
    await this.realtime.signal([...memberSet], { kind: 'message', roomId: room.id });
    const row = await this.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
    return (await this.presentMessages(auth, [row]))[0];
  }

  /** 삭제: 행은 남기고 내용·첨부·반응을 지운다("삭제됨"). 본인, 또는 채널 관리자(관리 목적, 감사 기록) */
  async remove(auth: AuthContext, messageId: string) {
    const ctx = await this.requireMessage(auth, messageId);
    const { msg, room } = ctx;
    if (msg.deletedAt) return { ok: true };
    const own = msg.authorId === auth.userId && !!ctx.member;
    const moderator = room.type === 'CHANNEL' && this.canManage(auth, ctx);
    if (!own && !moderator) throw new ForbiddenException('이 메시지를 삭제할 권한이 없습니다.');
    const attachments = await this.prisma.chatAttachment.findMany({ where: { messageId }, select: { fileId: true } });
    const files = attachments.length ? await this.prisma.file.findMany({ where: { id: { in: attachments.map((a) => a.fileId) } }, select: { id: true, storageKey: true } }) : [];
    await this.prisma.$transaction([
      this.prisma.chatMessage.update({ where: { id: messageId }, data: { body: '', mentions: [], mentionAll: false, link: null, pinnedAt: null, pinnedById: null, deletedAt: new Date() } }),
      this.prisma.chatReaction.deleteMany({ where: { messageId } }),
      this.prisma.chatAttachment.deleteMany({ where: { messageId } }),
      this.prisma.file.updateMany({ where: { id: { in: files.map((f) => f.id) } }, data: { deletedAt: new Date() } }),
    ]);
    for (const f of files) {
      await this.storage.delete(f.storageKey).catch((e) => this.logger.warn(`첨부 오브젝트 삭제 실패 ${f.id}: ${(e as Error).message}`));
      for (const k of thumbKeys(f.storageKey)) await this.storage.delete(k).catch(() => undefined);
    }
    if (!own) await this.audit.forUser(auth, 'chat.message_moderated', { entityType: 'chat_room', entityId: room.id, metadata: { messageId } });
    await this.realtime.signal(await this.activeMemberIds(room.id), { kind: 'message', roomId: room.id });
    return { ok: true };
  }

  async toggleReaction(auth: AuthContext, messageId: string, emoji: string) {
    const { msg, room, member } = await this.requireMessage(auth, messageId);
    if (!member) throw new ForbiddenException('대화방에 참여한 뒤 이용할 수 있습니다.');
    if (msg.deletedAt || room.archivedAt || room.type === 'BOT') throw new BadRequestException('반응을 남길 수 없는 메시지입니다.');
    const existing = await this.prisma.chatReaction.findUnique({ where: { messageId_userId_emoji: { messageId, userId: auth.userId, emoji } } });
    if (existing) {
      await this.prisma.chatReaction.delete({ where: { id: existing.id } });
    } else {
      const kinds = await this.prisma.chatReaction.groupBy({ by: ['emoji'], where: { messageId } });
      if (kinds.length >= MAX_REACTION_KINDS && !kinds.some((k) => k.emoji === emoji)) throw new BadRequestException('반응 종류가 너무 많습니다.');
      await this.prisma.chatReaction.create({ data: { messageId, userId: auth.userId, emoji } });
    }
    await this.realtime.signal(await this.activeMemberIds(room.id), { kind: 'message', roomId: room.id });
    return { ok: true, active: !existing };
  }

  async setPinned(auth: AuthContext, messageId: string, pinned: boolean) {
    const { msg, room, member } = await this.requireMessage(auth, messageId);
    if (!member) throw new ForbiddenException('대화방에 참여한 뒤 이용할 수 있습니다.');
    if (msg.deletedAt || room.archivedAt || room.type === 'BOT' || msg.parentId) throw new BadRequestException('고정할 수 없는 메시지입니다.');
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: pinned ? { pinnedAt: new Date(), pinnedById: auth.userId } : { pinnedAt: null, pinnedById: null } });
    await this.realtime.signal(await this.activeMemberIds(room.id), { kind: 'message', roomId: room.id });
    return { ok: true };
  }

  /** 메시지 검색: 참여 중인 대화방만 (특정 방 지정 시 그 방을 볼 수 있어야 함) */
  async search(auth: AuthContext, q: string, roomId?: string) {
    let roomIds: string[];
    if (roomId) {
      await this.requireView(auth, roomId);
      roomIds = [roomId];
    } else {
      const rows = await this.prisma.chatMember.findMany({ where: { userId: auth.userId, leftAt: null, room: { organizationId: auth.organizationId } }, select: { roomId: true } });
      roomIds = rows.map((r) => r.roomId);
    }
    if (!roomIds.length) return [];
    const rows = await this.prisma.chatMessage.findMany({
      where: { roomId: { in: roomIds }, deletedAt: null, body: { contains: q.trim(), mode: 'insensitive' } },
      include: { author: { select: userSelect }, room: { select: { id: true, type: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((m) => ({
      id: m.id, roomId: m.roomId, parentId: m.parentId, roomType: m.room.type, roomName: m.room.type === 'CHANNEL' ? m.room.name : null,
      author: m.author, snippet: excerpt(m.body, 160), createdAt: m.createdAt,
    }));
  }

  async messageToTask(auth: AuthContext, messageId: string, dto: MessageToTaskDto) {
    if (!auth.permissions.has('tasks.write')) throw new ForbiddenException('업무를 만들 권한이 없습니다.');
    const { msg, room } = await this.requireMessage(auth, messageId);
    if (msg.deletedAt) throw new BadRequestException('삭제된 메시지입니다.');
    const title = dto.title?.trim() || excerpt(msg.body, 100) || '메신저 메시지';
    const task = await this.tasks.create(auth, {
      title,
      description: `${msg.body}\n\n— 메신저에서 만든 업무: ${this.link(room.id, msg.id)}`,
      projectId: dto.projectId,
      dueDate: dto.dueDate,
      assigneeIds: dto.assigneeIds,
    });
    return { id: (task as { id: string }).id, title };
  }

  // ───────────── 접속 상태 ─────────────

  async heartbeat(auth: AuthContext, away: boolean) {
    await this.prisma.chatPresence.upsert({
      where: { userId: auth.userId },
      update: { away, lastSeenAt: new Date() },
      create: { userId: auth.userId, away, lastSeenAt: new Date() },
    });
    return { ok: true };
  }

  async presence(auth: AuthContext, ids: string[]) {
    const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200);
    if (!unique.length) return {};
    const org = await this.prisma.membership.findMany({ where: { organizationId: auth.organizationId, userId: { in: unique } }, select: { userId: true } });
    const allowed = org.map((o) => o.userId);
    const rows = await this.prisma.chatPresence.findMany({ where: { userId: { in: allowed } } });
    const map = new Map(rows.map((r) => [r.userId, r]));
    return Object.fromEntries(allowed.map((id) => [id, presenceStatus(map.get(id))]));
  }

  realtimeConfig(auth: AuthContext) {
    return this.realtime.clientConfig(auth.userId) ?? { disabled: true };
  }
}
