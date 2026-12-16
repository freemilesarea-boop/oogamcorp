import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_KEYS } from './permissions';

describe('default role permissions', () => {
  it('OWNER and EXECUTIVE are not identical', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.OWNER.length).toBe(PERMISSION_KEYS.length);
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).not.toContain('permissions.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).not.toContain('hr.sensitive.read');
  });
  it('employees and managers cannot read finance by default', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE).not.toContain('finance.read');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('finance.read');
  });
  it('reports are readable by executives; integration tokens are owner-only', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toContain('reports.read');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).not.toContain('integrations.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('reports.read');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toContain('reports.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('reports.manage');
  });
  it('crm: managers can read/write clients but not see contract amounts', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).toEqual(expect.arrayContaining(['crm.read', 'crm.write']));
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('crm.contracts.amount');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toContain('crm.contracts.amount');
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE).not.toContain('crm.read');
  });
  it('payroll is owner-only by default', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.OWNER).toContain('payroll.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).not.toContain('payroll.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('payroll.manage');
  });
  it('goals: everyone reads; only OWNER/EXECUTIVE manage cycles and company objectives', () => {
    for (const role of ['OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'] as const) expect(DEFAULT_ROLE_PERMISSIONS[role]).toContain('goals.read');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toContain('goals.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('goals.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE).not.toContain('goals.manage');
  });
  it('work reports: staff write their own; managers and up read everyone', () => {
    for (const role of ['OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE'] as const) expect(DEFAULT_ROLE_PERMISSIONS[role]).toContain('workreports.write');
    expect(DEFAULT_ROLE_PERMISSIONS.GUEST).not.toContain('workreports.write');
    for (const role of ['OWNER', 'EXECUTIVE', 'MANAGER'] as const) expect(DEFAULT_ROLE_PERMISSIONS[role]).toContain('workreports.read_all');
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE).not.toContain('workreports.read_all');
  });
  it('meetings: staff write; only OWNER reads attendee-only minutes of others', () => {
    for (const role of ['OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE'] as const) expect(DEFAULT_ROLE_PERMISSIONS[role]).toContain('meetings.write');
    expect(DEFAULT_ROLE_PERMISSIONS.GUEST).not.toContain('meetings.write');
    expect(DEFAULT_ROLE_PERMISSIONS.OWNER).toContain('meetings.read_all');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).not.toContain('meetings.read_all');
  });
  it('only references defined permission keys', () => {
    for (const perms of Object.values(DEFAULT_ROLE_PERMISSIONS)) {
      for (const p of perms) expect(PERMISSION_KEYS).toContain(p);
    }
  });
  it('assets: managers read; executives manage and see cost; employees have none', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).toContain('assets.read');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('assets.manage');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('assets.cost');
    expect(DEFAULT_ROLE_PERMISSIONS.EXECUTIVE).toEqual(expect.arrayContaining(['assets.read', 'assets.manage', 'assets.cost']));
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE.filter((p) => p.startsWith('assets.'))).toEqual([]);
  });
});
