export type AssetStatus = 'IN_STOCK' | 'ASSIGNED' | 'IN_REPAIR' | 'LOST' | 'DISPOSED';
export type MaintenanceType = 'INSPECTION' | 'REPAIR' | 'UPGRADE';
export type ReturnCondition = 'GOOD' | 'FAIR' | 'DAMAGED' | 'MISSING_PARTS';

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = { IN_STOCK: '재고', ASSIGNED: '지급 중', IN_REPAIR: '수리 중', LOST: '분실', DISPOSED: '폐기' };
export const MAINTENANCE_LABELS: Record<MaintenanceType, string> = { INSPECTION: '점검', REPAIR: '수리', UPGRADE: '업그레이드' };
export const CONDITION_LABELS: Record<ReturnCondition, string> = { GOOD: '양호', FAIR: '사용감 있음', DAMAGED: '파손', MISSING_PARTS: '구성품 누락' };

export interface UserRef { id: string; name: string; email: string; avatarUrl: string | null }
export interface CategoryField { key: string; label: string; type: 'text' | 'number' | 'date' }

export interface AssetCategory {
  id: string;
  name: string;
  code: string;
  usefulLifeMonths: number;
  isSoftware: boolean;
  fields: CategoryField[];
  lastSeq: number;
  assetCount: number;
}

export interface Asset {
  id: string;
  tag: string;
  name: string;
  categoryId: string;
  category: { id: string; name: string; code: string; isSoftware: boolean; fields: CategoryField[] };
  serialNumber: string | null;
  manufacturer: string | null;
  model: string | null;
  status: AssetStatus;
  location: string | null;
  clientId: string | null;
  client: { id: string; name: string; deleted: boolean } | null;
  assigneeId: string | null;
  assignee: UserRef | null;
  purchaseDate: string | null;
  vendor: string | null;
  /** assets.cost 권한자에게만 있음 */
  purchaseCost?: string | null;
  bookValue?: string | null;
  usefulLifeMonths: number | null;
  effectiveUsefulLifeMonths: number;
  warrantyEndDate: string | null;
  licenseExpiryDate: string | null;
  licenseSeats: number | null;
  nextInspectionDate: string | null;
  notes: string | null;
  customFields: Record<string, unknown>;
  statusReason: string | null;
  disposedAt: string | null;
  warrantyDaysLeft: number | null;
  licenseDaysLeft: number | null;
  inspectionDaysLeft: number | null;
  expiringSoon: boolean;
  expiring: { warranty: boolean; license: boolean; inspection: boolean };
  createdAt: string;
  updatedAt: string;
}

export interface AssetDetail extends Asset {
  createdBy: UserRef | null;
  assignments: {
    id: string; user: UserRef; assignedAt: string; returnedAt: string | null; returnCondition: ReturnCondition | null; note: string | null; returnNote: string | null;
    assignedBy: UserRef | null; returnedBy: UserRef | null;
  }[];
  maintenances: { id: string; date: string; type: MaintenanceType; cost?: string | null; vendor: string | null; note: string | null; nextDueDate: string | null; createdBy: UserRef | null; createdAt: string }[];
  files: { id: string; originalName: string; mimeType: string; size: number; isImage: boolean; url: string; downloadable: boolean; createdAt: string }[];
}

export interface AssetStats { total: number; byStatus: Record<AssetStatus, number>; expiring: number }
export interface Depreciation {
  asOf: string; count: number; totalCost: string; bookValue: string;
  byCategory: { categoryId: string; categoryName: string; count: number; totalCost: string; bookValue: string }[];
}

export interface OpenAssignment {
  assignmentId: string;
  assignedAt: string;
  note: string | null;
  asset: { id: string; tag: string; name: string; serialNumber: string | null; status: AssetStatus; category: string };
}

export interface MyAssetItem {
  assignmentId: string;
  assignedAt: string;
  returnedAt: string | null;
  returnCondition: ReturnCondition | null;
  note: string | null;
  asset: {
    id: string; tag: string; name: string; serialNumber: string | null; manufacturer: string | null; model: string | null; location: string | null;
    category: string; isSoftware: boolean; warrantyEndDate: string | null; licenseExpiryDate: string | null;
  };
}

export interface ImportPreview {
  headerErrors: string[];
  total: number;
  valid: number;
  invalid: number;
  rows: { line: number; values: Record<string, string>; errors: string[]; category: string | null; status: AssetStatus | null }[];
}

export interface AssetLabel { id: string; tag: string; name: string; serialNumber: string | null; category: string; url: string; svg: string }
