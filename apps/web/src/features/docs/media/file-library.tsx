'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, Eye, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows, Pagination } from '@/components/admin/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/misc';
import { apiDelete, apiGet, type Paginated } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { cn, formatDateTime } from '@/lib/utils';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { iconForMime } from './file-card-view';
import { invalidateFileStatus } from './file-status';
import { CATEGORY_LABEL, fileCategory, fileUrl, formatBytes, mediaKind, type FileCategory } from './file-types';
import { MediaLightbox } from './media-ui';
import { uniqueNames, zipParts, ZIP_MAX_BYTES, type ZipEntry } from './zip';

export interface LibraryFile {
  id: string;
  originalName: string;
  mimeType: string;
  detectedMime: string | null;
  size: number;
  createdAt: string;
  downloadable: boolean;
  downloadCount: number;
  category: FileCategory;
  uploadedBy: { id: string; name: string } | null;
  page: { id: string; title: string; icon: string | null } | null;
  canDelete: boolean;
}

const TYPES: (FileCategory | null)[] = [null, 'image', 'video', 'audio', 'pdf', 'document', 'archive', 'other'];

/** 선택한 파일을 브라우저에서 ZIP 으로 묶어 내려받기 (서명 URL 로 하나씩 받아 무압축 ZIP 작성) */
export async function downloadZip(files: Pick<LibraryFile, 'id' | 'originalName' | 'size' | 'createdAt'>[], onProgress?: (done: number, total: number) => void): Promise<void> {
  const total = files.reduce((s, f) => s + f.size, 0);
  if (total > ZIP_MAX_BYTES) throw new Error(`한 번에 묶을 수 있는 크기는 ${formatBytes(ZIP_MAX_BYTES)} 입니다. 나눠서 내려받아 주세요.`);
  const names = uniqueNames(files.map((f) => f.originalName));
  const entries: ZipEntry[] = [];
  for (const [i, f] of files.entries()) {
    const { url } = await apiGet<{ url: string }>(`/files/${f.id}/url`, { disposition: 'attachment' });
    const res = await fetch(url, { credentials: url.startsWith('/') ? 'same-origin' : 'omit' });
    if (!res.ok) throw new Error(`${f.originalName} 을(를) 받지 못했습니다 (${res.status}).`);
    entries.push({ name: names[i], data: new Uint8Array(await res.arrayBuffer()), date: new Date(f.createdAt) });
    onProgress?.(i + 1, files.length);
  }
  const blob = new Blob(zipParts(entries) as BlobPart[], { type: 'application/zip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const d = new Date();
  a.download = `파일-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

/** 파일 모아보기: 문서 트리(pageId) 또는 워크스페이스 전체의 파일 — 형식 필터·검색·미리보기·선택 ZIP 내려받기·삭제 */
export function FileLibrary({ pageId, pageTitle }: { pageId?: string | null; pageTitle?: string | null }) {
  const can = useCan();
  const qc = useQueryClient();
  const [type, setType] = useState<FileCategory | null>(null);
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<'createdAt' | 'originalName' | 'size' | 'downloadCount'>('createdAt');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<LibraryFile | null>(null);
  const [toDelete, setToDelete] = useState<LibraryFile[] | null>(null);
  const [zipping, setZipping] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [dq, type, pageId, sort]);

  const query = useQuery({
    queryKey: ['files', 'library', pageId ?? null, type, dq, page, sort],
    queryFn: () => apiGet<Paginated<LibraryFile> & { totalSize: number }>('/files/library', { pageId: pageId ?? undefined, type: type ?? undefined, q: dq || undefined, page, pageSize: 30, sort, order: sort === 'originalName' ? 'asc' : 'desc' }),
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const chosen = items.filter((f) => selected.has(f.id));
  const del = useMutation({
    mutationFn: async (files: LibraryFile[]) => {
      for (const f of files) await apiDelete(`/files/${f.id}`);
      return files;
    },
    onSuccess: (files) => {
      toast.success(`${files.length}개 파일을 삭제했습니다. 문서의 블록은 "삭제된 파일"로 표시됩니다.`);
      files.forEach((f) => invalidateFileStatus(f.id));
      setSelected(new Set());
      void qc.invalidateQueries({ queryKey: ['files'] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const zip = async (files: LibraryFile[]) => {
    const ok = files.filter((f) => f.downloadable);
    if (!ok.length) return;
    setZipping(`0/${ok.length}`);
    try {
      await downloadZip(ok, (d, t) => setZipping(`${d}/${t}`));
      void qc.invalidateQueries({ queryKey: ['files', 'library'] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setZipping(null);
    }
  };

  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const allChecked = items.length > 0 && items.every((f) => selected.has(f.id));

  return (
    <section aria-label="파일 모아보기" className="space-y-3">
      {pageId && (
        <p className="text-sm text-muted-foreground">
          <Link href={`/admin/docs/${pageId}`} className="font-medium text-foreground hover:underline">{pageTitle || '문서'}</Link> 와(과) 하위 문서에 올린 파일
          {' · '}<Link href="/admin/docs?view=files" className="hover:underline">워크스페이스 전체 보기</Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="파일 이름 검색" aria-label="파일 이름 검색" className="pl-8" />
        </div>
        <div role="tablist" aria-label="파일 형식" className="flex flex-wrap gap-1">
          {TYPES.map((t) => (
            <button key={t ?? 'all'} type="button" role="tab" aria-selected={type === t} onClick={() => setType(t)} className={cn('rounded-full border px-2.5 py-1 text-xs', type === t ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground')}>
              {t ? CATEGORY_LABEL[t] : '전체'}
            </button>
          ))}
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="정렬" className="ml-auto h-8 rounded-md border border-border bg-background px-2 text-xs">
          <option value="createdAt">최근 올린 순</option>
          <option value="originalName">이름순</option>
          <option value="size">큰 파일 순</option>
          <option value="downloadCount">많이 받은 순</option>
        </select>
      </div>
      {query.data && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="tabular-nums">총 {query.data.total}개 · {formatBytes(query.data.totalSize) || '0 B'}</span>
          {chosen.length > 0 && (
            <>
              <span className="tabular-nums">· {chosen.length}개 선택 ({formatBytes(chosen.reduce((s, f) => s + f.size, 0))})</span>
              <Button size="sm" variant="outline" onClick={() => void zip(chosen)} loading={!!zipping} data-testid="zip-download">
                <Archive /> {zipping ? `묶는 중 ${zipping}` : 'ZIP 으로 내려받기'}
              </Button>
              {can('files.write') && chosen.every((f) => f.canDelete) && (
                <Button size="sm" variant="outline" onClick={() => setToDelete(chosen)}><Trash2 /> 삭제</Button>
              )}
            </>
          )}
        </div>
      )}
      {query.isLoading ? <LoadingRows /> : query.error ? <ErrorState error={query.error} /> : !items.length ? (
        <EmptyState title={dq || type ? '조건에 맞는 파일이 없습니다' : '아직 올린 파일이 없습니다'} description="문서에 사진·동영상·PDF·파일을 끌어다 놓으면 여기에 모입니다." icon={Archive} />
      ) : (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border" aria-label="파일 목록">
            <li className="flex items-center gap-3 bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <Checkbox checked={allChecked} onCheckedChange={(v) => setSelected(v ? new Set(items.map((f) => f.id)) : new Set())} aria-label="모두 선택" />
              <span className="flex-1">이름</span>
              <span className="hidden w-40 md:block">문서</span>
              <span className="hidden w-24 sm:block">올린 사람</span>
              <span className="w-20 text-right">크기</span>
              <span className="w-[5.5rem]" />
            </li>
            {items.map((f) => {
              const mime = f.detectedMime ?? f.mimeType;
              const Icon = iconForMime(mime);
              const previewable = f.downloadable && mediaKind(mime) !== 'file';
              return (
                <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-sm" data-testid="library-file">
                  <Checkbox checked={selected.has(f.id)} onCheckedChange={() => toggle(f.id)} aria-label={`${f.originalName} 선택`} />
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{f.originalName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {CATEGORY_LABEL[f.category ?? fileCategory(mime)]} · {formatDateTime(f.createdAt)}{f.downloadCount ? ` · 다운로드 ${f.downloadCount}회` : ''}
                        {!f.downloadable && ' · 보안 검사 대기'}
                      </span>
                    </span>
                  </span>
                  <span className="hidden w-40 truncate text-muted-foreground md:block">
                    {f.page ? <Link href={`/admin/docs/${f.page.id}`} className="hover:underline">{f.page.icon ? `${f.page.icon} ` : ''}{f.page.title || '제목 없음'}</Link> : '-'}
                  </span>
                  <span className="hidden w-24 truncate text-muted-foreground sm:block">{f.uploadedBy?.name ?? '-'}</span>
                  <span className="w-20 text-right tabular-nums text-muted-foreground">{formatBytes(f.size)}</span>
                  <span className="flex w-[5.5rem] justify-end gap-0.5">
                    {previewable && (
                      <Button variant="ghost" size="icon-sm" aria-label={`${f.originalName} 미리보기`} onClick={() => setPreview(f)}><Eye /></Button>
                    )}
                    {f.downloadable && (
                      <Button asChild variant="ghost" size="icon-sm" aria-label={`${f.originalName} 다운로드`}>
                        <a href={fileUrl(f.id, 'attachment')}><Download /></a>
                      </Button>
                    )}
                    {f.canDelete && can('files.write') && (
                      <Button variant="ghost" size="icon-sm" aria-label={`${f.originalName} 삭제`} onClick={() => setToDelete([f])}><Trash2 /></Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <Pagination page={page} totalPages={query.data!.totalPages} onChange={setPage} />
          <p className="text-xs text-muted-foreground">ZIP 내려받기는 브라우저에서 파일을 묶습니다 (한 번에 최대 {formatBytes(ZIP_MAX_BYTES)}).</p>
        </>
      )}
      {preview && (
        <MediaLightbox items={[{ fileId: preview.id, name: preview.originalName, mime: preview.detectedMime ?? preview.mimeType }]} index={0} onClose={() => setPreview(null)} />
      )}
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={toDelete && toDelete.length > 1 ? `파일 ${toDelete.length}개를 삭제할까요?` : '파일을 삭제할까요?'}
        description="스토리지에서 삭제되며, 문서에 넣은 블록은 “삭제된 파일”로 표시됩니다. 되돌릴 수 없습니다."
        confirmLabel="삭제"
        onConfirm={async () => { if (toDelete) await del.mutateAsync(toDelete); }}
      />
    </section>
  );
}
