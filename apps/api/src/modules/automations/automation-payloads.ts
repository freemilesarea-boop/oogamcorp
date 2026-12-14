/**
 * 기존 서비스가 사건을 보낼 때 쓰는 payload 생성기 (트리거 필드 정의: @oogam/shared automations.ts).
 * 호출 측 코드를 한 줄로 유지하기 위해 여기에 모아 둔다. 날짜 전용 값은 YYYY-MM-DD, 시각은 ISO 문자열.
 */
const ymd = (d: Date | string | null | undefined) => (!d ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

interface TaskLike {
  id: string;
  title: string;
  projectId: string | null;
  status: string;
  priority: string;
  dueDate: Date | null;
  createdById: string;
  assignees?: { user: { id: string; name: string } }[];
  project?: { name: string } | null;
}

export function taskPayload(t: TaskLike, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    taskId: t.id,
    title: t.title,
    projectId: t.projectId,
    projectName: t.project?.name ?? null,
    status: t.status,
    priority: t.priority,
    dueDate: ymd(t.dueDate),
    assigneeIds: (t.assignees ?? []).map((a) => a.user.id),
    assigneeNames: (t.assignees ?? []).map((a) => a.user.name).join(', '),
    creatorId: t.createdById,
    ...extra,
  };
}

export function projectPayload(p: { id: string; key: string; name: string; priority: string; managerId: string | null; createdById: string }, extra: Record<string, unknown> = {}) {
  return { projectId: p.id, projectKey: p.key, name: p.name, priority: p.priority, managerId: p.managerId, creatorId: p.createdById, ...extra };
}

export function contractPayload(c: { id: string; number: string | null; title: string; clientId: string; ownerId: string | null; startDate: Date | string | null; endDate: Date | string | null; client?: { name: string } | null }, extra: Record<string, unknown> = {}) {
  return {
    contractId: c.id, number: c.number, title: c.title, clientId: c.clientId, clientName: c.client?.name ?? null,
    ownerId: c.ownerId, startDate: ymd(c.startDate), endDate: ymd(c.endDate), ...extra,
  };
}

export function approvalPayload(r: { id: string; number: string; title: string; type: string; requesterId: string }, extra: Record<string, unknown> = {}) {
  return { approvalId: r.id, number: r.number, title: r.title, type: r.type, requesterId: r.requesterId, ...extra };
}

export function bookingPayload(b: { id: string; title: string; startAt: Date; endAt: Date; organizerId: string }, extra: Record<string, unknown> = {}) {
  return { bookingId: b.id, title: b.title, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString(), organizerId: b.organizerId, ...extra };
}
