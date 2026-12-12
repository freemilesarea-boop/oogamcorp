import type { GoalCycleStatus, GoalMetricType, ObjectiveLevel, ObjectiveStatus, ObjectiveVisibility } from '@oogam/shared';

export interface Cycle {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: GoalCycleStatus;
  closedAt: string | null;
  objectiveCount?: number;
}

export interface CheckIn {
  id: string;
  value: string;
  progress: number;
  confidence: number;
  comment: string | null;
  authorId: string;
  authorName: string | null;
  createdAt: string;
}

export interface KrLink {
  id: string;
  kind: 'TASK' | 'PROJECT';
  targetId: string;
  title: string | null;
  status: string | null;
  projectId: string | null;
  hidden: boolean;
  done?: number;
  total?: number;
}

export interface KeyResult {
  id: string;
  objectiveId: string;
  title: string;
  metricType: GoalMetricType;
  startValue: string;
  targetValue: string;
  currentValue: string;
  unit: string | null;
  ownerId: string;
  ownerName: string | null;
  weight: number;
  dueDate: string | null;
  position: number;
  progress: number;
  linked: { done: number; total: number } | null;
  lastCheckInAt: string | null;
  lastConfidence: number | null;
  needsCheckIn: boolean;
  canEdit: boolean;
  checkIns?: CheckIn[];
  links?: KrLink[];
}

export interface Objective {
  id: string;
  cycleId: string;
  cycle: { id: string; name: string; status: GoalCycleStatus; startDate: string | null; endDate: string | null };
  level: ObjectiveLevel;
  title: string;
  description: string | null;
  ownerId: string;
  ownerName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  parentId: string | null;
  parentTitle: string | null;
  visibility: ObjectiveVisibility;
  status: ObjectiveStatus;
  statusManual: boolean;
  progress: number;
  keyResults: KeyResult[];
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveDetail extends Objective {
  rollup: number | null;
  children: (Omit<Objective, 'keyResults'> & { keyResultCount: number })[];
}

export interface TreeNode extends Omit<Objective, 'keyResults'> {
  keyResultCount: number;
  rollup: number | null;
  effectiveProgress: number;
  children: TreeNode[];
}

export interface GoalSummary {
  objectives: { id: string; title: string; level: ObjectiveLevel; cycleName: string; progress: number; status: ObjectiveStatus; keyResultCount: number }[];
  needCheckIn: { id: string; title: string; objectiveId: string; objectiveTitle: string; progress: number; lastCheckInAt: string | null }[];
  needCheckInCount: number;
}
