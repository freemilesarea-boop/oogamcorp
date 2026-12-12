/**
 * 전결 규정(전결권자 지정) 결재선 구성 — DB 없이 동작하는 순수 함수 (단위 테스트 대상).
 *
 * 결재선 = 기안자 부서장 계통(아래 → 위) 중 전결권자보다 직급(역할 순위)이 낮은 사람들 + 전결권자.
 *  - 전결권자가 '부서장'이면 계통의 첫 부서장 한 명 (팀장 전결)
 *  - 계통 중간에 전결권자 본인이 있으면 거기서 끊는다
 *  - 계통 중간에 전결권자와 같거나 높은 순위의 사람이 있으면 그 앞에서 끊고 전결권자를 붙인다
 *  - 기안자 본인은 결재선에 넣지 않는다 (기안자가 부서장이면 상위 부서장부터)
 *  - 전결권자를 찾지 못하면(부서장 없음·역할 담당자 없음) 대체 결재자(대표)로 올린다
 */

export type FinalKind = 'DEPT_HEAD' | 'ROLE' | 'USER';

export interface ChainMember {
  userId: string;
  /** 역할 순위 (roles.rank, 높을수록 상위) */
  rank: number;
}

export interface DelegationInput {
  requesterId: string;
  /** 기안자 부서부터 위로 올라간 부서장 목록 (활성 구성원만, 기안자가 들어 있어도 됨) */
  chain: ChainMember[];
  finalKind: FinalKind;
  /** ROLE/USER 전결권자 (해석 실패 시 null). DEPT_HEAD 는 chain 에서 정한다 */
  final: ChainMember | null;
  /** 전결권자를 찾지 못했을 때 올릴 결재자 (대표). 없으면 null */
  fallback: ChainMember | null;
}

export interface DelegationLine {
  approverIds: string[];
  /** 최종 결재자 (없으면 null — 결재선을 만들 수 없음) */
  finalApproverId: string | null;
  /** 전결권자를 찾지 못해 대체 결재자로 올렸는지 */
  escalated: boolean;
}

function upTo(chain: ChainMember[], final: ChainMember): string[] {
  const out: string[] = [];
  for (const m of chain) {
    if (m.userId === final.userId) break;
    if (m.rank >= final.rank) break;
    out.push(m.userId);
  }
  out.push(final.userId);
  return out;
}

export function buildDelegationLine(input: DelegationInput): DelegationLine {
  const seen = new Set<string>();
  const chain = input.chain.filter((m) => {
    if (m.userId === input.requesterId || seen.has(m.userId)) return false;
    seen.add(m.userId);
    return true;
  });
  let final: ChainMember | null = null;
  if (input.finalKind === 'DEPT_HEAD') final = chain[0] ?? null;
  else if (input.final && input.final.userId !== input.requesterId) final = input.final;

  if (final) {
    if (input.finalKind === 'DEPT_HEAD') return { approverIds: [final.userId], finalApproverId: final.userId, escalated: false };
    return { approverIds: upTo(chain, final), finalApproverId: final.userId, escalated: false };
  }
  const fb = input.fallback && input.fallback.userId !== input.requesterId ? input.fallback : null;
  if (!fb) return { approverIds: [], finalApproverId: null, escalated: true };
  return { approverIds: upTo(chain, fb), finalApproverId: fb.userId, escalated: true };
}

/**
 * 직접 지정한 결재선 다듬기: 전결권자가 들어 있으면 그 뒤를 잘라 낸다(전결권자가 최종 결재).
 * 전결권자가 없으면 규정 결재선으로 바꾼다. 결재선이 비어 있으면 규정 결재선.
 */
export function trimManualLine(manual: string[], built: DelegationLine): string[] {
  if (!built.finalApproverId) return manual;
  if (!manual.length) return built.approverIds;
  const idx = manual.indexOf(built.finalApproverId);
  if (idx < 0) return built.approverIds;
  return manual.slice(0, idx + 1);
}
