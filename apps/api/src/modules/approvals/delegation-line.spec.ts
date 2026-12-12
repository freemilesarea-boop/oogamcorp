import { buildDelegationLine, trimManualLine, type ChainMember } from './delegation-line';

const R = 'requester';
const lead: ChainMember = { userId: 'lead', rank: 60 };
const div: ChainMember = { userId: 'division', rank: 60 };
const execHead: ChainMember = { userId: 'exec-head', rank: 80 };
const exec: ChainMember = { userId: 'exec', rank: 80 };
const owner: ChainMember = { userId: 'owner', rank: 100 };

describe('buildDelegationLine (전결 결재선)', () => {
  it('팀장 전결: 부서장 한 명만', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [lead, div], finalKind: 'DEPT_HEAD', final: null, fallback: owner });
    expect(l).toEqual({ approverIds: ['lead'], finalApproverId: 'lead', escalated: false });
  });

  it('기안자가 부서장이면 상위 부서장이 전결', () => {
    const l = buildDelegationLine({ requesterId: 'lead', chain: [lead, div], finalKind: 'DEPT_HEAD', final: null, fallback: owner });
    expect(l.approverIds).toEqual(['division']);
  });

  it('부서장이 없으면 대표로 올린다', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [], finalKind: 'DEPT_HEAD', final: null, fallback: owner });
    expect(l).toEqual({ approverIds: ['owner'], finalApproverId: 'owner', escalated: true });
  });

  it('기안자가 최상위 부서장이고 대표가 기안자면 결재선 없음', () => {
    const l = buildDelegationLine({ requesterId: 'owner', chain: [owner], finalKind: 'DEPT_HEAD', final: null, fallback: owner });
    expect(l).toEqual({ approverIds: [], finalApproverId: null, escalated: true });
  });

  it('임원 전결: 부서장 계통 + 임원', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [lead, div], finalKind: 'ROLE', final: exec, fallback: owner });
    expect(l.approverIds).toEqual(['lead', 'division', 'exec']);
    expect(l.finalApproverId).toBe('exec');
  });

  it('계통 안에 전결권자가 있으면 거기서 끊는다', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [lead, execHead, owner], finalKind: 'ROLE', final: execHead, fallback: owner });
    expect(l.approverIds).toEqual(['lead', 'exec-head']);
  });

  it('계통에 전결권자와 같거나 높은 순위가 있으면 그 앞에서 끊고 전결권자를 붙인다', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [lead, execHead, owner], finalKind: 'ROLE', final: exec, fallback: owner });
    expect(l.approverIds).toEqual(['lead', 'exec']);
  });

  it('대표 결재: 계통 전체 + 대표 (대표가 계통에 있으면 한 번만)', () => {
    expect(buildDelegationLine({ requesterId: R, chain: [lead, execHead], finalKind: 'ROLE', final: owner, fallback: owner }).approverIds)
      .toEqual(['lead', 'exec-head', 'owner']);
    expect(buildDelegationLine({ requesterId: R, chain: [lead, owner], finalKind: 'ROLE', final: owner, fallback: owner }).approverIds)
      .toEqual(['lead', 'owner']);
  });

  it('역할 담당자를 찾지 못하면 대표로 올린다', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [lead], finalKind: 'ROLE', final: null, fallback: owner });
    expect(l).toEqual({ approverIds: ['lead', 'owner'], finalApproverId: 'owner', escalated: true });
  });

  it('지정 결재자가 기안자 본인이면 대표로 올린다', () => {
    const l = buildDelegationLine({ requesterId: 'exec', chain: [], finalKind: 'USER', final: exec, fallback: owner });
    expect(l.approverIds).toEqual(['owner']);
    expect(l.escalated).toBe(true);
  });

  it('계통의 중복·기안자 제거', () => {
    const l = buildDelegationLine({ requesterId: R, chain: [{ userId: R, rank: 40 }, lead, lead, div], finalKind: 'ROLE', final: exec, fallback: owner });
    expect(l.approverIds).toEqual(['lead', 'division', 'exec']);
  });
});

describe('trimManualLine', () => {
  const built = { approverIds: ['lead', 'exec'], finalApproverId: 'exec', escalated: false };
  it('전결권자 뒤를 잘라 낸다', () => {
    expect(trimManualLine(['lead', 'exec', 'owner'], built)).toEqual(['lead', 'exec']);
  });
  it('직접 넣은 검토자는 전결권자 앞이면 유지', () => {
    expect(trimManualLine(['reviewer', 'exec', 'owner'], built)).toEqual(['reviewer', 'exec']);
  });
  it('전결권자가 없거나 비어 있으면 규정 결재선', () => {
    expect(trimManualLine(['someone'], built)).toEqual(['lead', 'exec']);
    expect(trimManualLine([], built)).toEqual(['lead', 'exec']);
  });
  it('규정 결재선이 없으면 직접 지정한 결재선 유지', () => {
    expect(trimManualLine(['a'], { approverIds: [], finalApproverId: null, escalated: true })).toEqual(['a']);
  });
});
