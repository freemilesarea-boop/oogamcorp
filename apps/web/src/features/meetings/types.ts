export interface UserLite {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export type MeetingStatus = 'DRAFT' | 'SHARED';
export type MeetingVisibility = 'ATTENDEES' | 'COMPANY';

export interface MeetingListItem {
  id: string;
  title: string;
  meetingAt: string;
  endAt: string | null;
  location: string | null;
  status: MeetingStatus;
  visibility: MeetingVisibility;
  createdBy: UserLite;
  attendees: UserLite[];
  decisionsPreview: string;
  actionCount: number;
  actionDone: number;
}

export interface EventCandidate {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  location: string | null;
  attendeeCount: number;
  noteId: string | null;
}

export interface ActionItem {
  id: string;
  position: number;
  text: string;
  assignee: UserLite | null;
  dueDate: string | null;
  done: boolean;
  task: { id: string; status: 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE' } | null;
}

export interface MeetingAttachment {
  id: string;
  originalName: string;
  url: string;
  isImage: boolean;
}

export interface MeetingDetail {
  id: string;
  title: string;
  meetingAt: string;
  endAt: string | null;
  location: string | null;
  eventId: string | null;
  visibility: MeetingVisibility;
  status: MeetingStatus;
  sharedAt: string | null;
  externalAttendees: string;
  agenda: string;
  notes: string;
  decisions: string;
  links: { label: string; url: string }[];
  createdAt: string;
  updatedAt: string;
  createdBy: UserLite | null;
  attendees: UserLite[];
  actionItems: ActionItem[];
  attachments: MeetingAttachment[];
  canEdit: boolean;
  canDelete: boolean;
  canCreateTasks: boolean;
}

export const VISIBILITY_LABELS: Record<MeetingVisibility, string> = {
  ATTENDEES: '참석자만',
  COMPANY: '전체 공개',
};

export const TASK_STATUS_LABELS: Record<NonNullable<ActionItem['task']>['status'], string> = {
  TODO: '시작 전',
  IN_PROGRESS: '진행 중',
  REVIEW: '검토',
  DONE: '완료',
};
