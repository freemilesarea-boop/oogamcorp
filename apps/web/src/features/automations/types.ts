import type { AutomationAction, AutomationActionResult, AutomationCondition, AutomationRunStatus } from '@oogam/shared';

export interface AutomationRule {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  pausedReason: string | null;
  pausedAt: string | null;
  owner: { id: string; name: string };
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  hasWebhookSecret: boolean;
  available: boolean;
  nextScheduledAt: string | null;
  lastRunAt: string | null;
  runCount: number;
  lastRunStatus: AutomationRunStatus | null;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
  ownerIssue?: string | null;
  /** 만들 때·서명 웹훅을 처음 추가할 때 한 번만 */
  webhookSecret?: string;
}

export interface AutomationRunRow {
  id: string;
  status: AutomationRunStatus;
  eventType: string;
  depth: number;
  attempts: number;
  nextAttemptAt: string | null;
  actor: { id: string; name: string } | null;
  viaAutomation: boolean;
  inputSummary: string;
  input: Record<string, unknown> | null;
  actionResults: AutomationActionResult[];
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface AutomationMeta {
  availableTriggers: string[];
  allowedActions: string[];
  allowedTriggers: string[];
  hourlyLimit: number;
}

export interface DryRunResult {
  valid: boolean;
  errors: string[];
  matched: boolean;
  conditionResults: boolean[];
  actions: { index: number; type: string; summary: string; rendered: Record<string, unknown>; warnings: string[] }[];
  payload: Record<string, unknown> | null;
  missingPermissions: string[];
}
