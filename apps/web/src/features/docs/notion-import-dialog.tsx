'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Database, FileText, FolderOpen, Paperclip, Rows3, Upload } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { atLeast, useDocTree, type TreeNode } from './api';
import { formatBytes } from './media/file-types';
import { buildPlan, MAX_PAGES, PHASE_LABEL, readSource, runImport, type ImportPlan, type ImportProgress, type ImportResult } from './notion-import';

type Stage =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'ready'; plan: ImportPlan }
  | { kind: 'running'; plan: ImportPlan; progress: ImportProgress }
  | { kind: 'done'; result: ImportResult };

/** 문서 트리 → 고를 수 있는 상위 문서 (편집 권한) */
function flattenTree(nodes: TreeNode[], depth = 0, out: { id: string; label: string }[] = []) {
  for (const n of nodes) {
    if (n.kind === 'database') continue;
    if (atLeast(n.access, 'EDIT')) out.push({ id: n.id, label: `${'  '.repeat(depth)}${n.icon ? `${n.icon} ` : ''}${n.title || '제목 없음'}` });
    flattenTree(n.children ?? [], depth + 1, out);
  }
  return out;
}

const FORMAT_LABEL = { md: 'Markdown & CSV', html: 'HTML', mixed: 'Markdown + HTML' } as const;

export function NotionImportDialog({ open, onOpenChange, defaultParentId }: { open: boolean; onOpenChange: (v: boolean) => void; defaultParentId?: string }) {
  const [stage, setStage] = useState<Stage>({ kind: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [parentId, setParentId] = useState(defaultParentId ?? '');
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const qc = useQueryClient();
  const tree = useDocTree();
  const parents = useMemo(() => flattenTree(tree.data?.items ?? []), [tree.data]);
  const busy = stage.kind === 'running' || stage.kind === 'reading';

  const pick = async (files: FileList | File[] | null) => {
    const list = files ? [...files] : [];
    if (!list.length) return;
    setError(null);
    setStage({ kind: 'reading' });
    try {
      const plan = await buildPlan(await readSource(list));
      if (!plan.pages.length && !plan.databases.length) throw new Error('가져올 페이지(.md/.html)나 데이터베이스(.csv)가 없습니다. 노션에서 "Markdown & CSV" 또는 "HTML" 형식으로 내보냈는지 확인하세요.');
      setStage({ kind: 'ready', plan });
    } catch (e) {
      setError((e as Error).message);
      setStage({ kind: 'pick' });
    }
  };

  const start = async (plan: ImportPlan) => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStage({ kind: 'running', plan, progress: { phase: 'pages', done: 0, total: 1, current: '', files: { done: 0, total: plan.files.length, bytes: 0, totalBytes: plan.totals.bytes } } });
    let last = 0;
    const result = await runImport(plan, { parentId: parentId || undefined, signal: ctrl.signal }, (progress) => {
      // 진행 표시는 초당 10번까지만 다시 그린다
      const now = Date.now();
      if (now - last < 100 && progress.phase !== 'done') return;
      last = now;
      setStage({ kind: 'running', plan, progress });
    });
    abort.current = null;
    await Promise.all([qc.invalidateQueries({ queryKey: ['docs'] }), qc.invalidateQueries({ queryKey: ['documents'] }), qc.invalidateQueries({ queryKey: ['databases'] })]);
    setStage({ kind: 'done', result });
  };

  const close = (v: boolean) => {
    if (busy) return;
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
          <DialogDescription>노션 페이지는 문서로, 노션 데이터베이스는 오감 데이터베이스로 옮깁니다. 이미지·첨부 파일과 항목 본문, 페이지 사이 링크도 함께 옮겨집니다.</DialogDescription>
        </DialogHeader>

        {stage.kind === 'pick' || stage.kind === 'reading' ? (
          <div className="space-y-4 text-sm">
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>노션 왼쪽 위 작업 공간 이름 → <b>설정</b> → <b>작업 공간 모두 내보내기</b>, 또는 페이지 오른쪽 위 <b>···</b> → <b>내보내기</b>를 누릅니다.</li>
              <li>내보내기 형식은 <b>Markdown &amp; CSV</b>(권장) 또는 <b>HTML</b>, <b>파일 및 이미지 포함</b>과 <b>하위 페이지 포함</b>을 켭니다.</li>
              <li>받은 <b>zip 파일</b>을 그대로 아래에 올립니다. 압축을 푼 폴더를 골라도 됩니다.</li>
            </ol>
            <input ref={zipInput} type="file" accept=".zip,.md,.csv,.html,application/zip,text/markdown,text/csv,text/html" multiple className="sr-only" onChange={(e) => pick(e.target.files)} aria-label="노션 내보내기 파일 선택" data-testid="notion-import-input" />
            <input ref={folderInput} type="file" multiple className="sr-only" onChange={(e) => pick(e.target.files)} aria-label="노션 내보내기 폴더 선택" {...({ webkitdirectory: '' } as Record<string, string>)} />
            <button
              type="button"
              disabled={busy}
              onClick={() => zipInput.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pick(e.dataTransfer.files);
              }}
              className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border px-4 py-10 text-muted-foreground hover:bg-muted/40 disabled:opacity-60"
            >
              <Upload className="size-6" />
              {stage.kind === 'reading' ? '파일 목록을 읽는 중…' : 'zip 파일을 끌어다 놓거나 눌러서 선택'}
            </button>
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => folderInput.current?.click()}><FolderOpen /> 압축 푼 폴더 선택</Button>
            </div>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            <p className="text-xs text-muted-foreground">가져온 문서는 고른 위치의 공개 범위를 따릅니다(최상위는 작업 공간 전체 공개). 필요하면 가져온 뒤 문서마다 공개 범위를 바꾸세요.</p>
          </div>
        ) : stage.kind === 'ready' ? (
          <ReadyView plan={stage.plan} parents={parents} parentId={parentId} setParentId={setParentId} onBack={() => setStage({ kind: 'pick' })} onStart={() => start(stage.plan)} />
        ) : stage.kind === 'running' ? (
          <RunningView progress={stage.progress} onCancel={() => abort.current?.abort()} cancelling={!!abort.current?.signal.aborted} />
        ) : (
          <DoneView result={stage.result} onNavigate={() => onOpenChange(false)} onClose={() => close(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReadyView({ plan, parents, parentId, setParentId, onBack, onStart }: {
  plan: ImportPlan; parents: { id: string; label: string }[]; parentId: string; setParentId: (v: string) => void; onBack: () => void; onStart: () => void;
}) {
  const t = plan.totals;
  const depth = (key: string) => {
    let d = 0;
    for (let k = plan.pages.find((p) => p.key === key)?.parentKey; k; k = plan.pages.find((p) => p.key === k)?.parentKey) d++;
    return d;
  };
  return (
    <div className="space-y-4 text-sm" data-testid="notion-import-summary">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat icon={FileText} label="문서" value={t.pages} />
        <Stat icon={Database} label="데이터베이스" value={t.databases} />
        <Stat icon={Rows3} label="항목(행)" value={t.rows} sub={t.rowPages ? `본문 ${t.rowPages.toLocaleString()}개` : undefined} />
        <Stat icon={Paperclip} label="첨부 파일" value={t.files} sub={t.bytes ? formatBytes(t.bytes) : undefined} />
      </ul>
      <p className="text-xs text-muted-foreground">형식: {FORMAT_LABEL[plan.format]}{plan.format === 'html' && ' — HTML 은 Markdown 보다 일부 서식(색·단 너비)이 단순해질 수 있습니다.'}</p>
      {plan.skipped.length > 0 && (
        <details className="rounded-md border border-border p-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">건너뛸 항목 {plan.skipped.length}개</summary>
          <ul className="mt-1 max-h-32 overflow-y-auto">{plan.skipped.slice(0, 200).map((s, i) => <li key={i} className="truncate">{s.path} — {s.reason}</li>)}</ul>
        </details>
      )}
      <ul className="max-h-48 overflow-y-auto rounded-md border border-border p-2 text-xs text-muted-foreground" aria-label="가져올 항목 미리 보기">
        {plan.pages.slice(0, 80).map((d) => <li key={d.key} className="truncate" style={{ paddingLeft: `${depth(d.key) * 12}px` }}>{d.icon ?? '📄'} {d.title}</li>)}
        {plan.pages.length > 80 && <li>… 외 문서 {plan.pages.length - 80}개</li>}
        {plan.databases.slice(0, 40).map((d) => <li key={d.key} className="truncate">🗂 {d.title} <span className="opacity-70">· {Math.max(0, d.records.length - 1)}행{d.parentKey ? ' · 문서 안' : ''}</span></li>)}
      </ul>
      {plan.pages.length >= MAX_PAGES && <p className="text-xs text-amber-700 dark:text-amber-300">한 번에 문서 {MAX_PAGES.toLocaleString()}개까지 가져옵니다. 나머지는 노션에서 나누어 내보내세요.</p>}
      <div className="space-y-1">
        <Label htmlFor="notion-import-parent">가져올 위치</Label>
        <NativeSelect id="notion-import-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">문서 최상위</option>
          {parents.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </NativeSelect>
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onBack}>다시 고르기</Button>
        <Button onClick={onStart}>가져오기 시작</Button>
      </DialogFooter>
    </div>
  );
}

function Stat({ icon: Icon, label, value, sub }: { icon: typeof FileText; label: string; value: number; sub?: string }) {
  return (
    <li className="rounded-md border border-border p-2">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="size-3.5" />{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value.toLocaleString()}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </li>
  );
}

function RunningView({ progress, onCancel, cancelling }: { progress: ImportProgress; onCancel: () => void; cancelling: boolean }) {
  const pct = progress.total ? Math.min(100, (progress.done / progress.total) * 100) : 0;
  const f = progress.files;
  return (
    <div className="space-y-3 text-sm" aria-live="polite" data-testid="notion-import-progress">
      <p className="font-medium">{PHASE_LABEL[progress.phase]}… <span className="tabular-nums text-muted-foreground">{progress.done.toLocaleString()} / {progress.total.toLocaleString()}</span></p>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className="h-full bg-foreground transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="truncate text-xs text-muted-foreground">{progress.current || ' '}</p>
      {f.total > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">첨부 파일 {f.done.toLocaleString()} / {f.total.toLocaleString()} · {formatBytes(f.bytes) || '0 B'} / {formatBytes(f.totalBytes)}</p>
      )}
      <p className="text-xs text-muted-foreground">창을 닫거나 다른 페이지로 이동하지 마세요. 취소해도 이미 만든 문서는 남습니다.</p>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={cancelling}>{cancelling ? '취소하는 중…' : '취소'}</Button>
      </DialogFooter>
    </div>
  );
}

function DoneView({ result, onNavigate, onClose }: { result: ImportResult; onNavigate: () => void; onClose: () => void }) {
  const rows = result.databases.reduce((s, d) => s + d.imported, 0);
  const rowPages = result.databases.reduce((s, d) => s + d.rowPages, 0);
  return (
    <div className="space-y-3 text-sm" data-testid="notion-import-report">
      <p>
        {result.cancelled ? '취소됨 — 여기까지 가져왔습니다: ' : '완료: '}
        문서 <b>{result.pages.length.toLocaleString()}</b>개, 데이터베이스 <b>{result.databases.length.toLocaleString()}</b>개
        {result.databases.length > 0 && ` (항목 ${rows.toLocaleString()}개, 항목 본문 ${rowPages.toLocaleString()}개)`}, 첨부 파일 <b>{result.files.uploaded.toLocaleString()}</b>개
      </p>
      {result.failures.length > 0 && (
        <div role="alert" className="rounded-md border border-red-300 p-2 text-xs text-red-800 dark:border-red-800 dark:text-red-200">
          <p className="font-medium">실패 {result.failures.length.toLocaleString()}건</p>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4">{result.failures.slice(0, 300).map((f, i) => <li key={i} className="break-all">{f.item}: {f.reason}</li>)}</ul>
        </div>
      )}
      {result.warnings.length > 0 && (
        <details className="rounded-md border border-border p-2 text-xs text-muted-foreground">
          <summary className="flex cursor-pointer items-center gap-1"><AlertTriangle className="size-3.5" />참고 {result.warnings.length.toLocaleString()}건 (값을 바꾸거나 건너뛴 부분)</summary>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4">{result.warnings.slice(0, 300).map((w, i) => <li key={i} className="break-all">{w.item}: {w.reason}</li>)}</ul>
        </details>
      )}
      <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
        {result.pages.slice(0, 50).map((d) => <li key={d.id}><Link className="underline underline-offset-2" href={`/admin/docs/${d.id}`} onClick={onNavigate}>📄 {d.title}</Link></li>)}
        {result.pages.length > 50 && <li className="text-muted-foreground">… 외 {result.pages.length - 50}개</li>}
        {result.databases.map((d) => (
          <li key={d.id}><Link className="underline underline-offset-2" href={`/admin/docs/db/${d.id}`} onClick={onNavigate}>🗂 {d.title}</Link>{d.failedRows > 0 && <span className="text-muted-foreground"> · {d.failedRows}행 실패</span>}</li>
        ))}
      </ul>
      <DialogFooter><Button onClick={onClose}>닫기</Button></DialogFooter>
    </div>
  );
}
