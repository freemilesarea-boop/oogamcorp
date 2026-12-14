export type CycleStatus = 'DRAFT' | 'SELF' | 'PEER' | 'MANAGER' | 'CALIBRATION' | 'RELEASED' | 'CLOSED';
export type CycleType = 'QUARTERLY' | 'HALF_YEARLY' | 'ANNUAL' | 'ADHOC';
export type ReviewKind = 'SELF' | 'PEER' | 'MANAGER';
export type QuestionType = 'RATING' | 'COMPETENCY' | 'TEXT' | 'OKR';
export type WriteStatus = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED';

export interface TemplateQuestion {
  id: string;
  type: QuestionType;
  title: string;
  description?: string | null;
  required?: boolean;
  kinds?: ReviewKind[];
  scaleLabels?: string[];
  competencies?: string[];
}
export interface TemplateSection {
  id: string;
  title: string;
  description?: string | null;
  questions: TemplateQuestion[];
}
export interface TemplateSnapshot {
  name: string;
  ratingLabels: string[];
  sections: TemplateSection[];
}
export interface ReviewTemplate {
  id: string;
  name: string;
  description: string | null;
  ratingLabels: string[];
  sections: TemplateSection[];
  archivedAt: string | null;
  updatedAt: string;
  cycleCount?: number;
}

export type AnswerValue = number | string | Record<string, number>;
export type Answers = Record<string, AnswerValue>;

export interface CycleLite {
  id: string;
  name: string;
  type: CycleType;
  status: CycleStatus;
  periodStart: string;
  periodEnd: string;
  peerEnabled: boolean;
  selfDueDate: string | null;
  peerDueDate: string | null;
  managerDueDate: string | null;
}

export interface Cycle extends CycleLite {
  calibrationEnabled: boolean;
  showPeerTextWhenFew: boolean;
  templateId: string | null;
  calibrationDueDate: string | null;
  stageStartedAt: string | null;
  releasedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  templateName?: string;
  participantCount?: number;
}

export interface CycleParticipantRow {
  id: string;
  reviewee: { id: string; name: string; title: string | null };
  department: string | null;
  reviewer: { id: string; name: string } | null;
  self: 'DRAFT' | 'SUBMITTED' | null;
  peers: { approved: number; proposed: number; submitted: number };
  manager: 'DRAFT' | 'SUBMITTED' | null;
  managerRating?: number | null;
  finalRating?: number | null;
  acknowledgedAt: string | null;
}

export interface CycleDetail extends Cycle {
  template: TemplateSnapshot;
  participantFilter: { departmentIds: string[]; employmentStatuses: string[] } | null;
  stages: CycleStatus[];
  nextStage: CycleStatus | null;
  canSeeRatings: boolean;
  participants: CycleParticipantRow[];
  stats: {
    total: number; selfSubmitted: number; peerSubmitted: number; peerApproved: number; peerProposed: number;
    managerSubmitted: number; noReviewer: number; acknowledged: number;
  };
}

export interface ReviewDoc {
  id: string;
  kind: ReviewKind;
  status: 'DRAFT' | 'SUBMITTED';
  answers: Answers;
  overallRating: number | null;
  submittedAt: string | null;
  updatedAt: string;
  author?: { id: string; name: string };
}

export interface OkrObjective {
  id: string;
  title: string;
  level: string;
  status: string;
  cycleName: string;
  owned: boolean;
  progress: number;
  keyResults: { id: string; title: string; metricType: string; unit: string | null; startValue: number; targetValue: number; currentValue: number; progress: number; mine: boolean }[];
}

export interface PeerSummary {
  responded: number;
  mode: 'AGGREGATED' | 'TEXT_ONLY' | 'HIDDEN' | 'NONE';
  ratings: { questionId: string; title: string; average: number; count: number }[];
  competencies: { questionId: string; title: string; items: { name: string; average: number; count: number }[] }[];
  texts: { questionId: string; title: string; answers: string[] }[];
}

export interface ParticipantView {
  id: string;
  cycle: CycleLite & { calibrationEnabled: boolean };
  reviewee: { id: string; name: string; department: string | null; title: string | null };
  reviewer: { id: string; name: string } | null;
  viewer: { reviewee: boolean; manager: boolean; admin: boolean };
  template: TemplateSnapshot;
  okr: OkrObjective[];
  self: ReviewDoc | null;
  manager: ReviewDoc | null;
  acknowledgedAt: string | null;
  acknowledgeComment: string | null;
  can: { writeSelf: boolean; writeManager: boolean; nominate: boolean; approve: boolean; acknowledge: boolean };
  maxPeers: number;
  finalRating: number | null;
  // 본인
  myNominations?: { id: string; peer: { id: string; name: string }; status: 'PROPOSED' | 'APPROVED' | 'REJECTED' }[];
  peerSummary?: PeerSummary | null;
  // 매니저·관리자
  calibrationReason?: string | null;
  nominations?: { id: string; peer: { id: string; name: string }; nominatedBy: { id: string; name: string }; status: 'PROPOSED' | 'APPROVED' | 'REJECTED'; submitted: boolean }[];
  peers?: ReviewDoc[];
}

export interface PeerViewData {
  id: string;
  cycle: { id: string; name: string; status: CycleStatus; periodStart: string; periodEnd: string; peerDueDate: string | null };
  reviewee: { id: string; name: string; department: string | null; title: string | null };
  template: TemplateSnapshot;
  okr: OkrObjective[];
  review: ReviewDoc | null;
  can: { write: boolean };
}

export interface PersonLite { id: string; name: string; department: string | null; title: string | null }

export interface MyReviews {
  mine: { participantId: string; cycle: CycleLite; selfStatus: WriteStatus; released: boolean; acknowledgedAt: string | null }[];
  toWrite: { participantId: string; kind: ReviewKind; cycle: CycleLite; reviewee: PersonLite | null; status: WriteStatus; writable: boolean; dueDate: string | null }[];
  team: {
    participantId: string; cycle: CycleLite; reviewee: PersonLite; selfStatus: WriteStatus; managerStatus: WriteStatus;
    peers: { approved: number; proposed: number; submitted: number }; acknowledgedAt: string | null;
  }[];
  pendingApprovals: number;
}

export interface FeedbackItem {
  id: string;
  kind: 'PRAISE' | 'FEEDBACK';
  body: string;
  createdAt: string;
  from: { id: string; name: string; department: string | null };
  to: { id: string; name: string; department: string | null };
  mine: boolean;
  requestId: string | null;
}

export interface FeedbackRequests {
  incoming: { id: string; requester: { id: string; name: string }; message: string | null; createdAt: string }[];
  outgoing: { id: string; recipient: { id: string; name: string }; message: string | null; status: 'OPEN' | 'ANSWERED' | 'DECLINED'; createdAt: string; answeredAt: string | null }[];
}

export interface OneOnOne {
  id: string;
  meetingDate: string;
  agenda: string;
  notes: string;
  manager: { id: string; name: string };
  report: { id: string; name: string };
  partner: { id: string; name: string; role: 'MANAGER' | 'REPORT' };
  updatedAt: string;
  updatedBy: string | null;
}

export interface Partner { id: string; name: string; department: string | null; title: string | null; role: 'MANAGER' | 'REPORT' }

export interface CalibrationData {
  cycle: Cycle;
  ratingLabels: string[];
  editable: boolean;
  rows: {
    id: string; reviewee: { id: string; name: string; title: string | null }; department: string | null; reviewer: string | null;
    managerRating: number | null; finalRating: number | null; effectiveRating: number | null; calibrationReason: string | null;
    calibratedAt: string | null; calibratedBy: string | null; self: boolean;
  }[];
  distribution: { departments: DistributionRow[]; overall: DistributionRow };
  managerDistribution: { departments: DistributionRow[]; overall: DistributionRow };
}
export interface DistributionRow { department: string; counts: number[]; total: number; average: number | null }
