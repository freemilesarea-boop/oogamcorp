import {
  DEFAULT_POLICY, accrualsFor, addMonths, dayMetrics, isOfficeIp, kstAt, kstDate, leaveDays, normalizePolicy, weekStart,
} from './attendance-rules';

const P = normalizePolicy({ ...DEFAULT_POLICY, holidays: ['2027-03-01'] });

describe('attendance rules', () => {
  it('KST date boundaries', () => {
    expect(kstDate(new Date('2027-03-02T14:59:00Z'))).toBe('2027-03-02');
    expect(kstDate(new Date('2027-03-02T15:00:00Z'))).toBe('2027-03-03');
    expect(weekStart('2027-03-07')).toBe('2027-03-01'); // 일요일 → 그 주 월요일
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
  });

  it('leave days skip weekends and holidays; half day is 0.5', () => {
    expect(leaveDays('ANNUAL', '2027-02-26', '2027-03-02', P.holidays)).toBe(2); // 금, (토,일), 월=공휴일, 화
    expect(leaveDays('HALF_AM', '2027-03-02', '2027-03-02', P.holidays)).toBe(0.5);
    expect(leaveDays('HALF_PM', '2027-03-02', '2027-03-03', P.holidays)).toBe(0);
    expect(leaveDays('ANNUAL', '2027-03-06', '2027-03-07', P.holidays)).toBe(0);
  });

  it('day metrics: core time 08–11, 8h net with 1h break', () => {
    const d = '2027-03-02';
    const ok = dayMetrics({ date: d, clockInAt: kstAt(d, '10:30'), clockOutAt: kstAt(d, '19:30'), leave: null }, P, '2027-03-10');
    expect(ok).toMatchObject({ workMinutes: 480, late: false, short: false, overtimeMinutes: 0 });
    const early = dayMetrics({ date: d, clockInAt: kstAt(d, '07:00'), clockOutAt: kstAt(d, '17:00'), leave: null }, P, '2027-03-10');
    expect(early.workMinutes).toBe(480); // 08:00 부터 계산
    const late = dayMetrics({ date: d, clockInAt: kstAt(d, '11:05'), clockOutAt: kstAt(d, '21:00'), leave: null }, P, '2027-03-10');
    expect(late).toMatchObject({ late: true, short: false, overtimeMinutes: breakAdjusted(11 * 60 + 5, 21 * 60) - 480 });
    const short = dayMetrics({ date: d, clockInAt: kstAt(d, '09:00'), clockOutAt: kstAt(d, '17:00'), leave: null }, P, '2027-03-10');
    expect(short).toMatchObject({ workMinutes: 420, short: true });
    const halfAm = dayMetrics({ date: d, clockInAt: kstAt(d, '14:00'), clockOutAt: kstAt(d, '18:00'), leave: 'HALF_AM' }, P, '2027-03-10');
    expect(halfAm).toMatchObject({ late: false, requiredMinutes: 240, workMinutes: 240, short: false });
    const missing = dayMetrics({ date: d, clockInAt: kstAt(d, '09:00'), clockOutAt: null, leave: null }, P, '2027-03-10');
    expect(missing.missingOut).toBe(true);
    const absent = dayMetrics({ date: d, clockInAt: null, clockOutAt: null, leave: null }, P, '2027-03-10');
    expect(absent.absent).toBe(true);
    const onLeave = dayMetrics({ date: d, clockInAt: null, clockOutAt: null, leave: 'ANNUAL' }, P, '2027-03-10');
    expect(onLeave).toMatchObject({ absent: false, requiredMinutes: 0 });
    const holiday = dayMetrics({ date: '2027-03-01', clockInAt: null, clockOutAt: null, leave: null }, P, '2027-03-10');
    expect(holiday).toMatchObject({ absent: false, workday: false });
  });

  it('fiscal-year accruals: monthly in first year, prorated first Jan 1, seniority bonus', () => {
    const a = accrualsFor('2027-03-15', '2029-01-01', '2027-01-01');
    expect(a.filter((x) => x.sourceKey.startsWith('monthly:'))).toHaveLength(11);
    const first = a.find((x) => x.sourceKey === 'annual:2028')!;
    expect(first.days).toBe(12); // 15 × 292/365 = 12.0
    expect(a.find((x) => x.sourceKey === 'annual:2029')!.days).toBe(15);
    const senior = accrualsFor('2027-01-01', '2033-01-01', '2027-01-01');
    expect(senior.find((x) => x.sourceKey === 'annual:2030')!.days).toBe(16); // 회계연도 3년 근속
    expect(senior.find((x) => x.sourceKey === 'annual:2032')!.days).toBe(17);
    // 소급 없음
    expect(accrualsFor('2026-12-11', '2027-02-01', '2027-01-01').map((x) => x.sourceKey)).toEqual(['monthly:1', 'annual:2027']);
  });

  it('policy normalization and office IP', () => {
    const p = normalizePolicy({ latestStart: '25:00', officeIps: ['1.2.3.', 'bad', '10.0.0.5'], dailyMinutes: 5 });
    expect(p.latestStart).toBe('11:00');
    expect(p.officeIps).toEqual(['1.2.3.', '10.0.0.5']);
    expect(p.dailyMinutes).toBe(480);
    expect(isOfficeIp('1.2.3.44', p.officeIps)).toBe(true);
    expect(isOfficeIp('::ffff:10.0.0.5', p.officeIps)).toBe(true);
    expect(isOfficeIp('1.2.30.4', p.officeIps)).toBe(false);
  });
});

function breakAdjusted(fromMin: number, toMin: number) {
  const span = toMin - fromMin;
  return span - (span >= 360 ? 60 : 0);
}
