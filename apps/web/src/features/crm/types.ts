export type ClientKind = 'STORE' | 'FRANCHISE_HQ' | 'PARTNER' | 'VENDOR' | 'INDIVIDUAL' | 'OTHER';
export type ClientStatus = 'LEAD' | 'ACTIVE' | 'PAUSED' | 'ENDED';
export type ActivityKind = 'CALL' | 'MEETING' | 'EMAIL' | 'NOTE' | 'VISIT';
export type ContractStatus = 'DRAFT' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED';
export type BillingCycle = 'ONE_TIME' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export const CLIENT_KIND_LABELS: Record<ClientKind, string> = {
  STORE: '매장', FRANCHISE_HQ: '가맹본사', PARTNER: '파트너', VENDOR: '공급처', INDIVIDUAL: '개인', OTHER: '기타',
};
export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = { LEAD: '잠재', ACTIVE: '거래 중', PAUSED: '일시 중단', ENDED: '거래 종료' };
export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = { CALL: '통화', MEETING: '미팅', EMAIL: '메일', NOTE: '메모', VISIT: '방문' };
export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = { DRAFT: '작성 중', ACTIVE: '진행 중', EXPIRED: '만료', TERMINATED: '해지' };
export const BILLING_LABELS: Record<BillingCycle, string> = { ONE_TIME: '일시', MONTHLY: '월', QUARTERLY: '분기', YEARLY: '연' };

export interface Ref { id: string; name: string }
export interface UserRef { id: string; name: string; email: string; avatarUrl: string | null }

export interface ClientItem {
  id: string;
  name: string;
  kind: ClientKind;
  status: ClientStatus;
  businessNumber: string | null;
  businessNumberDisplay: string | null;
  representative: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  businessUnitId: string | null;
  businessUnit: (Ref & { code: string }) | null;
  ownerId: string | null;
  owner: UserRef | null;
  tags: string[];
  memo: string | null;
  parentId: string | null;
  parent: (Ref & { kind: ClientKind; deleted: boolean }) | null;
  contractsCount: number;
  childrenCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Contact {
  id: string;
  clientId: string;
  name: string;
  title: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
  memo: string | null;
}

export interface Activity {
  id: string;
  clientId: string;
  kind: ActivityKind;
  occurredAt: string;
  summary: string;
  authorId: string;
  author: UserRef | null;
  createdAt: string;
}

export interface Contract {
  id: string;
  clientId: string;
  client: Ref & { kind: ClientKind; deleted: boolean };
  title: string;
  number: string | null;
  status: ContractStatus;
  startDate: string;
  endDate: string | null;
  autoRenew: boolean;
  noticeDays: number;
  /** 금액 열람 권한이 없으면 응답에 없음 */
  amount?: string | null;
  currency: string;
  billingCycle: BillingCycle | null;
  businessUnitId: string | null;
  businessUnit: (Ref & { code: string }) | null;
  ownerId: string | null;
  owner: UserRef | null;
  memo: string | null;
  expiringSoon: boolean;
  daysLeft: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ContractFile { id: string; originalName: string; mimeType: string; size: number; scanStatus: string; url: string; downloadable: boolean; createdAt: string }

export interface ContractDetail extends Contract {
  createdBy: UserRef | null;
  files: ContractFile[];
}

export interface ClientDetail extends ClientItem {
  contacts: Contact[];
  activities: Activity[];
  activityTotal: number;
  contracts: Contract[];
  children: { id: string; name: string; kind: ClientKind; status: ClientStatus; phone: string | null; address: string | null }[];
  finance?: {
    count: number;
    revenue: string;
    expense: string;
    net: string;
    items: { id: string; txDate: string; type: 'REVENUE' | 'EXPENSE'; status: string; description: string; totalAmount: string; currency: string }[];
  };
}
