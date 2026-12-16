import type { ChatMember, ChatRoom } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth.types';

/** 채널을 만들 수 있는 최소 등급 (매니저 이상) */
export const CHANNEL_CREATE_RANK = 60;
/** 모든 채널을 관리할 수 있는 등급 (최고관리자). DM·그룹·알림함은 이 등급도 볼 수 없다 */
export const CHANNEL_ADMIN_RANK = 100;

export const isGuest = (auth: AuthContext) => auth.roleKey === 'GUEST';
export const isOrgChannelAdmin = (auth: AuthContext) => auth.roleRank >= CHANNEL_ADMIN_RANK;

type RoomLike = Pick<ChatRoom, 'type' | 'isPrivate' | 'organizationId'>;
type MemberLike = Pick<ChatMember, 'leftAt'> | null | undefined;

/**
 * 대화방 열람 가능 여부 — 메신저 API 와 첨부 파일 다운로드(EntityAccess CHAT_ROOM)가 같은 규칙을 쓴다.
 * - 참여 중인 대화방: 열람 가능
 * - 공개 채널: 게스트가 아니면 참여 전에도 열람 가능
 * - 비공개 채널: 최고관리자만 참여 전 열람 가능 (채널 관리)
 * - DM·그룹·알림함: 참여자만. 회사(관리자)도 열람 경로가 없다
 */
export function canViewRoom(auth: AuthContext, room: RoomLike, member: MemberLike): boolean {
  if (room.organizationId !== auth.organizationId) return false;
  if (!auth.permissions.has('workspace.access')) return false;
  if (member && !member.leftAt) return true;
  if (room.type !== 'CHANNEL' || isGuest(auth)) return false;
  return !room.isPrivate || isOrgChannelAdmin(auth);
}

export function dmKey(organizationId: string, a: string, b: string): string {
  return `dm:${organizationId}:${[a, b].sort().join(':')}`;
}

export function defaultChannelKey(organizationId: string): string {
  return `default:${organizationId}`;
}

/** 본문 미리보기 (줄바꿈 정리 + 길이 제한) */
export function excerpt(body: string, max = 80): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}


/** 접속 상태: 2분 이내 신호 = 접속 중(자리 비움 표시 가능), 10분 이내 = 자리 비움, 그 외 = 오프라인 */
export function presenceStatus(p: { away: boolean; lastSeenAt: Date } | undefined, now = Date.now()): 'online' | 'away' | 'offline' {
  if (!p) return 'offline';
  const age = now - p.lastSeenAt.getTime();
  if (age < 2 * 60_000) return p.away ? 'away' : 'online';
  if (age < 10 * 60_000) return 'away';
  return 'offline';
}

/** 지금 오감 화면을 보고 있는지 (탭이 보이는 상태로 최근 90초 안에 접속 신호) — 이 경우 푸시 대신 화면 알림 */
export function isWatching(p: { away: boolean; lastSeenAt: Date }, now = Date.now()): boolean {
  return !p.away && now - p.lastSeenAt.getTime() < 90_000;
}
