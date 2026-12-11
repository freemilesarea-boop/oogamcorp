'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Database, FileText, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MAX_DOCS, planImport, readEntries, runImport, type ImportPlan, type ImportProgress, type ImportResult } from './notion-import';

type Stage = { kind: 'pick' } | { kind: 'reading' } | { kind: 'ready'; plan: ImportPlan } | { kind: 'running'; progress: ImportProgress } | { kind: 'done'; result: ImportResult; plan: ImportPlan };

export function NotionImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [stage, setStage] = useState<Stage>({ kind: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const running = stage.kind === 'running' || stage.kind === 'reading';

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setStage({ kind: 'reading' });
    try {
      const plan = planImport(await readEntries([...files]));
      if (!plan.docs.length && !plan.databases.length) throw new Error('가져올 Markdown(.md)이나 CSV(.csv) 파일이 없습니다. 노션에서 "Markdown & CSV" 형식으로 내보냈는지 확인하세요.');
      setStage({ kind: 'ready', plan });
    } catch (e) {
      setError((e as Error).message);
      setStage({ kind: 'pick' });
    }
  };

  const start = async (plan: ImportPlan) => {
    setStage({ kind: 'running', progress: { done: 0, total: plan.docs.length + plan.databases.length, current: '' } });
    const result = await runImport(plan, {}, (progress) => setStage({ kind: 'running', progress }));
    await Promise.all([qc.invalidateQueries({ queryKey: ['documents'] }), qc.invalidateQueries({ queryKey: ['docs'] }), qc.invalidateQueries({ queryKey: ['databases'] })]);
    setStage({ kind: 'done', result, plan });
  };

  const close = (v: boolean) => {
    if (running) return;
    onOpenChange(v);
    if (!v) {
      setStage({ kind: 'pick' });
      setError(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>노션에서 가져오기</DialogTitle>
          <DialogDescription>노션 페이지는 문서로, 노션 데이터베이스(표)는 오감 데이터베이스로 만들어집니다.</DialogDescription>
        </DialogHeader>

        {stage.kind === 'pick' || stage.kind === 'reading' ? (
          <div className="space-y-4 text-sm">
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>노션에서 가져올 페이지를 열고 오른쪽 위 <b>···</b> → <b>내보내기</b>를 누릅니다.</li>
              <li>내보내기 형식 <b>Markdown &amp; CSV</b>, &lsquo;하위 페이지 포함&rsquo;을 켜고 내보냅니다.</li>
              <li>받은 <b>zip 파일</b>을 그대로 아래에 올립니다. (.md, .csv 파일을 직접 골라도 됩니다)</li>
            </ol>
            <input ref={input} type="file" accept=".zip,.md,.csv,application/zip,text/markdown,text/csv" multiple className="sr-only" onChange={(e) => pick(e.target.files)} aria-label="노션 내보내기 파일 선택" />
            <button
              type="button"
              disabled={running}
              onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pick(e.dataTransfer.files);
              }}
              className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border px-4 py-10 text-muted-foreground hover:bg-muted/40 disabled:opacity-60"
            >
              <Upload className="size-6" />
              {stage.kind === 'reading' ? '파일을 읽는 중…' : 'zip 파일을 끌어다 놓거나 눌러서 선택'}
            </button>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            <p className="text-xs text-muted-foreground">이미지·첨부 파일은 가져오지 않습니다(본문에 &lsquo;이미지&rsquo; 표시가 남습니다). 가져온 문서는 작업 공간 전체에 공개되니, 필요하면 문서마다 공개 범위를 바꾸세요.</p>
          </div>
        ) : stage.kind === 'ready' ? (
          <div className="space-y-3 text-sm">
            <ul className="space-y-1">
              <li className="flex items-center gap-2"><FileText className="size-4 text-muted-foreground" />문서 <b>{Math.min(stage.plan.docs.length, MAX_DOCS)}</b>개{stage.plan.docs.length > MAX_DOCS && ` (한 번에 ${MAX_DOCS}개까지, ${stage.plan.docs.length - MAX_DOCS}개 제외)`}</li>
              <li className="flex items-center gap-2"><Database className="size-4 text-muted-foreground" />데이터베이스 <b>{stage.plan.databases.length}</b>개</li>
            </ul>
            {(stage.plan.skipped.images > 0 || stage.plan.skipped.rowPages > 0) && (
              <p className="text-xs text-muted-foreground">
                건너뜀: {[stage.plan.skipped.images && `이미지 ${stage.plan.skipped.images}개`, stage.plan.skipped.rowPages && `데이터베이스 항목 본문 ${stage.plan.skipped.rowPages}개`].filter(Boolean).join(', ')}
              </p>
            )}
            <ul className="max-h-48 overflow-y-auto rounded-md border border-border p-2 text-xs text-muted-foreground">
              {stage.plan.docs.slice(0, 50).map((d) => <li key={d.key} style={{ paddingLeft: `${(d.key.split('/').length - 1) * 12}px` }}>📄 {d.title}</li>)}
              {stage.plan.databases.map((d) => <li key={d.title}>🗂 {d.title}</li>)}
              {stage.plan.docs.length > 50 && <li>… 외 {stage.plan.docs.length - 50}개</li>}
            </ul>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setStage({ kind: 'pick' })}>다시 고르기</Button>
              <Button onClick={() => start(stage.plan)}>가져오기 시작</Button>
            </DialogFooter>
          </div>
        ) : stage.kind === 'running' ? (
          <div className="space-y-3 text-sm" aria-live="polite">
            <p>가져오는 중… {stage.progress.done} / {stage.progress.total}</p>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-foreground transition-all" style={{ width: `${stage.progress.total ? (stage.progress.done / stage.progress.total) * 100 : 0}%` }} />
            </div>
            <p className="truncate text-xs text-muted-foreground">{stage.progress.current}</p>
            <p className="text-xs text-muted-foreground">창을 닫지 마세요.</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>
              완료: 문서 <b>{stage.result.docs.length}</b>개, 데이터베이스 <b>{stage.result.databases.length}</b>개
              {stage.result.databases.length > 0 && ` (항목 ${stage.result.databases.reduce((s, d) => s + d.imported, 0).toLocaleString()}개)`}
            </p>
            {stage.result.failures.length > 0 && (
              <div role="alert" className="rounded-md border border-red-300 p-2 text-xs text-red-800 dark:border-red-800 dark:text-red-200">
                <p className="font-medium">실패 {stage.result.failures.length}건</p>
                <ul className="mt-1 list-disc pl-4">{stage.result.failures.slice(0, 10).map((f, i) => <li key={i}>{f.title}: {f.message}</li>)}</ul>
              </div>
            )}
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
              {stage.result.docs.slice(0, 30).map((d) => <li key={d.id}><Link className="underline underline-offset-2" href={`/admin/docs/${d.id}`} onClick={() => onOpenChange(false)}>📄 {d.title}</Link></li>)}
              {stage.result.databases.map((d) => (
                <li key={d.id}><Link className="underline underline-offset-2" href={`/admin/databases/${d.id}`} onClick={() => onOpenChange(false)}>🗂 {d.title}</Link>{d.failedRows > 0 && <span className="text-muted-foreground"> · {d.failedRows}행 실패</span>}</li>
              ))}
            </ul>
            <DialogFooter><Button onClick={() => close(false)}>닫기</Button></DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
