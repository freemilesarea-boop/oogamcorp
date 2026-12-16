/** 회의 시각 표시·입력 (한국 시간) */
const KST = 9 * 3_600_000;

/** ISO → datetime-local 값 (한국 시간) */
export function toKstInput(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(new Date(iso).getTime() + KST).toISOString().slice(0, 16);
}

/** datetime-local 값(한국 시간) → ISO, 비거나 잘못되면 null */
export function fromKstInput(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}:00.000Z`);
  return Number.isNaN(t) ? null : new Date(t - KST).toISOString();
}

/** "12월 16일 (수) 오후 2:00 ~ 3:00" */
export function meetingWhen(startIso: string, endIso?: string | null): string {
  const s = new Date(startIso);
  const date = s.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
  const time = (d: Date) => d.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });
  return endIso ? `${date} ${time(s)} ~ ${time(new Date(endIso))}` : `${date} ${time(s)}`;
}
