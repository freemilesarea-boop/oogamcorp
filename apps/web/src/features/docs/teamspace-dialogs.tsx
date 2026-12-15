'use client';
import { LogOut, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { UserPicker } from '@/components/admin/user-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Avatar, Spinner } from '@/components/ui/misc';
import { useMe } from '@/lib/auth';
import {
  useMoveToTeamspace, useTeamspaceActions, useTeamspaceMembers, useTeamspaces, WORKSPACE_ROLE_LABEL, type Teamspace, type WorkspaceRole,
} from './api';

const ROLES: WorkspaceRole[] = ['ADMIN', 'MEMBER', 'VIEWER'];
const ROLE_HINT: Record<WorkspaceRole, string> = {
  ADMIN: '이름·구성원 관리, 삭제',
  MEMBER: '문서 보기·작성 (문서 작성 권한이 있으면 편집)',
  VIEWER: '문서 보기만',
};

/** 팀스페이스 만들기 / 이름·아이콘·설명 수정 */
export function TeamspaceFormDialog({ open, onOpenChange, teamspace, onCreated }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  teamspace?: Teamspace | null;
  onCreated?: (t: Teamspace) => void;
}) {
  const me = useMe();
  const actions = useTeamspaceActions();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [description, setDescription] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setName(teamspace?.name ?? '');
    setIcon(teamspace?.icon ?? '');
    setDescription(teamspace?.description ?? '');
    setMemberIds([]);
  }, [open, teamspace]);
  const busy = actions.create.isPending || actions.update.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const body = { name: name.trim(), icon: icon.trim() || null, description: description.trim() || null };
    if (teamspace) {
      actions.update.mutate({ id: teamspace.id, ...body }, {
        onSuccess: () => { toast.success('팀스페이스를 수정했습니다.'); onOpenChange(false); },
        onError: (err) => toast.error((err as Error).message),
      });
    } else {
      actions.create.mutate({ ...body, members: memberIds.map((userId) => ({ userId })) }, {
        onSuccess: (t) => { toast.success(`'${t.name}' 팀스페이스를 만들었습니다.`); onOpenChange(false); onCreated?.(t); },
        onError: (err) => toast.error((err as Error).message),
      });
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{teamspace ? '팀스페이스 설정' : '팀스페이스 만들기'}</DialogTitle>
            <DialogDescription>
              {teamspace ? '이름·아이콘·설명을 바꿉니다.' : '팀·프로젝트별로 문서를 모아 두는 공간입니다. 구성원만 안의 문서를 볼 수 있습니다.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[4.5rem_1fr] gap-3">
            <Field label="아이콘" htmlFor="ts-icon">
              <Input id="ts-icon" value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={16} placeholder="📁" className="text-center" />
            </Field>
            <Field label="이름" htmlFor="ts-name">
              <Input id="ts-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 마케팅팀, 듣다 운영" autoFocus required />
            </Field>
          </div>
          <Field label="설명 (선택)" htmlFor="ts-desc">
            <Textarea id="ts-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
          </Field>
          {!teamspace && (
            <Field label="함께할 구성원" hint="만든 사람은 자동으로 관리자가 됩니다. 나중에 더 추가할 수 있습니다.">
              <UserPicker value={memberIds} onChange={setMemberIds} exclude={[me.user.id]} placeholder="구성원 선택" />
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy && <Spinner className="size-3.5" />}{teamspace ? '저장' : '만들기'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 팀스페이스 구성원 관리 (관리자) / 구성원 보기 + 나가기 (일반 구성원) */
export function TeamspaceMembersDialog({ open, onOpenChange, teamspace }: { open: boolean; onOpenChange: (v: boolean) => void; teamspace: Teamspace | null }) {
  const me = useMe();
  const members = useTeamspaceMembers(open && teamspace ? teamspace.id : null);
  const actions = useTeamspaceActions();
  const [adding, setAdding] = useState<string[]>([]);
  const [addRole, setAddRole] = useState<WorkspaceRole>('MEMBER');
  useEffect(() => { if (open) setAdding([]); }, [open]);
  if (!teamspace) return null;
  const manage = teamspace.canManage;
  const fail = (e: unknown) => toast.error((e as Error).message);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{teamspace.icon ? `${teamspace.icon} ` : ''}{teamspace.name} 구성원</DialogTitle>
          <DialogDescription>
            {teamspace.isDefault
              ? '기본 워크스페이스에는 모든 직원이 자동으로 참여합니다. 역할만 바꿀 수 있습니다.'
              : '구성원만 이 팀스페이스의 문서를 볼 수 있습니다. 문서별로 따로 공유한 사람은 그 문서만 볼 수 있습니다.'}
          </DialogDescription>
        </DialogHeader>
        {manage && !teamspace.isDefault && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center">
            <div className="flex-1">
              <UserPicker value={adding} onChange={setAdding} exclude={members.data?.map((m) => m.userId) ?? []} placeholder="추가할 사람 선택" />
            </div>
            <NativeSelect value={addRole} onChange={(e) => setAddRole(e.target.value as WorkspaceRole)} className="sm:w-32" aria-label="추가할 역할">
              {ROLES.map((r) => <option key={r} value={r}>{WORKSPACE_ROLE_LABEL[r]}</option>)}
            </NativeSelect>
            <Button
              type="button"
              disabled={!adding.length || actions.addMembers.isPending}
              onClick={() => actions.addMembers.mutate({ id: teamspace.id, members: adding.map((userId) => ({ userId, role: addRole })) }, {
                onSuccess: () => { toast.success(`${adding.length}명을 추가했습니다.`); setAdding([]); },
                onError: fail,
              })}
            >
              <UserPlus /> 추가
            </Button>
          </div>
        )}
        {members.isLoading && <div className="flex justify-center py-6"><Spinner /></div>}
        {members.isError && <p className="text-sm text-red-600">구성원 목록을 불러오지 못했습니다.</p>}
        <ul className="divide-y divide-border rounded-lg border border-border">
          {members.data?.map((m) => {
            const self = m.userId === me.user.id;
            return (
              <li key={m.userId} className="flex items-center gap-3 px-3 py-2">
                <Avatar name={m.user.name} src={m.user.avatarUrl} className="size-7" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{m.user.name}{self && <span className="ml-1 text-xs text-muted-foreground">(나)</span>}</p>
                  <p className="truncate text-xs text-muted-foreground">{m.user.email}</p>
                </div>
                {manage ? (
                  <NativeSelect
                    value={m.role}
                    onChange={(e) => actions.setRole.mutate({ id: teamspace.id, userId: m.userId, role: e.target.value as WorkspaceRole }, { onError: fail })}
                    className="h-8 w-28 text-[13px]"
                    aria-label={`${m.user.name} 역할`}
                    title={ROLE_HINT[m.role]}
                  >
                    {ROLES.map((r) => <option key={r} value={r}>{WORKSPACE_ROLE_LABEL[r]}</option>)}
                  </NativeSelect>
                ) : (
                  <span className="text-xs text-muted-foreground" title={ROLE_HINT[m.role]}>{WORKSPACE_ROLE_LABEL[m.role]}</span>
                )}
                {!teamspace.isDefault && (manage || self) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={self ? '팀스페이스 나가기' : `${m.user.name} 내보내기`}
                    title={self ? '나가기' : '내보내기'}
                    onClick={() => {
                      if (!window.confirm(self ? `'${teamspace.name}' 팀스페이스에서 나갈까요?` : `${m.user.name} 님을 내보낼까요?`)) return;
                      actions.removeMember.mutate({ id: teamspace.id, userId: m.userId }, {
                        onSuccess: () => { toast.success(self ? '팀스페이스에서 나갔습니다.' : '내보냈습니다.'); if (self) onOpenChange(false); },
                        onError: fail,
                      });
                    }}
                  >
                    {self ? <LogOut /> : <Trash2 />}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">역할: 관리자 — {ROLE_HINT.ADMIN} · 구성원 — {ROLE_HINT.MEMBER} · 보기 전용 — {ROLE_HINT.VIEWER}</p>
      </DialogContent>
    </Dialog>
  );
}

/** 문서를 다른 팀스페이스로 옮기기 (하위 문서·소속 데이터베이스 포함) */
export function MoveToTeamspaceDialog({ open, onOpenChange, page, fromWorkspaceId, onMoved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  page: { id: string; title: string } | null;
  fromWorkspaceId: string;
  onMoved?: (workspaceId: string) => void;
}) {
  const spaces = useTeamspaces();
  const move = useMoveToTeamspace();
  const targets = (spaces.data ?? []).filter((t) => t.id !== fromWorkspaceId && (t.canManage || t.role === 'ADMIN' || t.role === 'MEMBER'));
  const [target, setTarget] = useState('');
  useEffect(() => { if (open) setTarget(''); }, [open]);
  if (!page) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>다른 팀스페이스로 옮기기</DialogTitle>
          <DialogDescription>
            &lsquo;{page.title || '제목 없음'}&rsquo;과 하위 문서, 안에 있는 데이터베이스를 함께 옮깁니다. 옮긴 뒤에는 새 팀스페이스 구성원이 볼 수 있습니다.
          </DialogDescription>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">옮길 수 있는 다른 팀스페이스가 없습니다. 먼저 팀스페이스를 만들거나 구성원으로 참여하세요.</p>
        ) : (
          <Field label="옮길 팀스페이스" htmlFor="move-ts">
            <NativeSelect id="move-ts" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">선택하세요</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{t.icon ? `${t.icon} ` : ''}{t.name}</option>)}
            </NativeSelect>
          </Field>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button
            type="button"
            disabled={!target || move.isPending}
            onClick={() => move.mutate({ id: page.id, workspaceId: target }, {
              onSuccess: (r) => {
                toast.success(`옮겼습니다 (문서 ${r.pages}개${r.databases ? `, 데이터베이스 ${r.databases}개` : ''}).`);
                onOpenChange(false);
                onMoved?.(target);
              },
              onError: (e) => toast.error((e as Error).message),
            })}
          >
            {move.isPending && <Spinner className="size-3.5" />}옮기기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
