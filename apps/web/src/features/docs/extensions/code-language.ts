/** 코드 블록 언어 목록·별칭 (highlight.js 없이 쓰는 부분 — 마크다운 변환·테스트 공용) */
export const CODE_LANGUAGES: { value: string; label: string }[] = [
  { value: 'plaintext', label: '일반 텍스트' },
  { value: 'bash', label: 'Bash / Shell' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'css', label: 'CSS' },
  { value: 'diff', label: 'Diff' },
  { value: 'dockerfile', label: 'Dockerfile' },
  { value: 'go', label: 'Go' },
  { value: 'xml', label: 'HTML / XML' },
  { value: 'java', label: 'Java' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'json', label: 'JSON' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'php', label: 'PHP' },
  { value: 'python', label: 'Python' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'rust', label: 'Rust' },
  { value: 'sql', label: 'SQL' },
  { value: 'swift', label: 'Swift' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'yaml', label: 'YAML' },
];

/** 언어 이름 정규화 (별칭 → 대표 이름, 모르는 언어는 그대로 두되 하이라이트는 안 함) */
export function normalizeLanguage(lang: string | null | undefined): string | null {
  if (!lang) return null;
  const l = lang.trim().toLowerCase();
  if (!l) return null;
  if (CODE_LANGUAGES.some((x) => x.value === l)) return l;
  const aliases: Record<string, string> = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', sh: 'bash', shell: 'bash', zsh: 'bash', html: 'xml', py: 'python', yml: 'yaml', md: 'markdown', text: 'plaintext', txt: 'plaintext' };
  return aliases[l] ?? l;
}

