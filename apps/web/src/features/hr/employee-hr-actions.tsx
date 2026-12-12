'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { isBackoffice, isCmsSite } from '@/lib/site-mode';
import { CareerCertificateDialog } from './certificates';
import { StartChecklistDialog } from './checklists';
import type { ChecklistKind } from './api';

/** 직원 상세의 인사 작업 버튼 (employees.manage) — 체크리스트 시작, 퇴사자 경력증명서 */
export function EmployeeHrActions({ userId, name, resigned }: { userId: string; name: string; resigned: boolean }) {
  const [kind, setKind] = useState<ChecklistKind | null>(null);
  const [career, setCareer] = useState(false);
  if (isCmsSite && !isBackoffice) return null;
  return (
    <section className="space-y-2 border-t border-border pt-5">
      <h3 className="text-sm font-semibold">인사 작업</h3>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setKind('ONBOARDING')}>입사 체크리스트 시작</Button>
        <Button variant="outline" size="sm" onClick={() => setKind('OFFBOARDING')}>퇴사 체크리스트 시작</Button>
        {resigned && <Button variant="outline" size="sm" onClick={() => setCareer(true)}>경력증명서 발급</Button>}
      </div>
      <StartChecklistDialog open={!!kind} onOpenChange={(o) => !o && setKind(null)} userId={userId} userName={name} kind={kind ?? undefined} />
      <CareerCertificateDialog open={career} onOpenChange={setCareer} userId={userId} name={name} />
    </section>
  );
}
