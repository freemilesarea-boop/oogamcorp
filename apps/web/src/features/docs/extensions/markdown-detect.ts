/** 마크다운 판별 (가벼운 모듈 — 붙여넣기 때 marked 를 불러올지 결정) */
/**
 * 붙여넣은 평문이 마크다운처럼 보이는지 (오탐을 줄이려고 블록 문법 또는 강한 인라인 문법만 본다)
 */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || text.length > 500_000) return false;
  const lines = text.split(/\r?\n/);
  let score = 0;
  for (const line of lines.slice(0, 400)) {
    if (/^#{1,6}\s+\S/.test(line)) score += 2;
    else if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) score += 2;
    else if (/^\s*([-*+]|\d+[.)])\s+\S/.test(line)) score += 1;
    else if (/^>\s?/.test(line)) score += 1;
    else if (/^(```|~~~)/.test(line)) score += 2;
    else if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[lines.indexOf(line) + 1] ?? '')) score += 3;
    else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) score += 1;
    if (/\*\*[^*\s][^*]*\*\*|\[[^\]]+\]\((https?:|\/)[^)]+\)|`[^`\s][^`]*`|~~[^~]+~~/.test(line)) score += 1;
    if (score >= 2) return true;
  }
  return false;
}
