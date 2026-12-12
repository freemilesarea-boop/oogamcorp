'use client';
import { AlertTriangle, Copy, KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingRows } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ConfirmDialog } from '@/features/employees/confirm-dialog';
import { formatDateTime, timeAgo } from '@/lib/utils';
import { useCreateToken, useIntegrationTokens, useRevokeToken, type IntegrationToken } from './api';

export const REPORT_ENDPOINT = 'https://oogam.co.kr/api/v1/integrations/reports';

export function usageExample(token = '<토큰>'): string {
  return [
    `curl -X POST ${REPORT_ENDPOINT} \\`,
    `  -H "X-Oogam-Token: ${token}" \\`,
    '  -H "Content-Type: application/json" \\',
    `  -d '{"source":"듣다","severity":"warning","title":"...","body":"..."}'`,
  ].join('\n');
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label}을(를) 복사했습니다.`);
  } catch {
    toast.error('복사하지 못했습니다. 직접 선택해 복사하세요.');
  }
}

/** 설정 › 외부 연동: 리포트 수신용 토큰 발급·폐기 */
export function IntegrationsSettings() {
  const tokens = useIntegrationTokens();
  const revoke = useRevokeToken();
  const [createOpen, setCreateOpen] = useState(false);
  const [revoking, setRevoking] = useState<IntegrationToken | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight">연동 토큰</h2>
          <Button size="sm" onClick={() => setCreateOpen(true)}><Plus />토큰 만들기</Button>
        </div>
        {tokens.isLoading ? <LoadingRows rows={3} /> : tokens.isError ? <ErrorState error={tokens.error} /> : !tokens.data?.length ? (
          <EmptyState icon={KeyRound} title="아직 만든 토큰이 없습니다" description="Claude 루틴이 받은 리포트로 결과를 보내려면 토큰을 하나 만드세요." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>이름</TH>
                <TH>토큰</TH>
                <TH>기본 출처</TH>
                <TH>마지막 사용</TH>
                <TH>만든 날</TH>
                <TH>상태</TH>
                <TH><span className="sr-only">작업</span></TH>
              </TR>
            </THead>
            <TBody>
              {tokens.data.map((t) => (
                <TR key={t.id}>
                  <TD className="font-medium">{t.name}<div className="text-xs font-normal text-muted-foreground">리포트 {t.reportCount}건</div></TD>
                  <TD><code className="font-mono text-xs">{t.prefix}…</code></TD>
                  <TD>{t.defaultSource ?? <span className="text-muted-foreground">—</span>}</TD>
                  <TD className="whitespace-nowrap text-xs">{t.lastUsedAt ? <span title={formatDateTime(t.lastUsedAt)}>{timeAgo(t.lastUsedAt)}</span> : <span className="text-muted-foreground">사용 전</span>}</TD>
                  <TD className="whitespace-nowrap text-xs">{formatDateTime(t.createdAt)}{t.createdByName ? <div className="text-muted-foreground">{t.createdByName}</div> : null}</TD>
                  <TD>{t.revokedAt ? <Badge variant="muted">폐기됨</Badge> : <Badge variant="success">사용 중</Badge>}</TD>
                  <TD className="text-right">
                    {!t.revokedAt && <Button variant="ghost" size="sm" className="text-danger" onClick={() => setRevoking(t)}>폐기</Button>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
        <h2 className="text-base font-semibold tracking-tight">사용 방법</h2>
        <p className="text-sm text-muted-foreground">
          아래처럼 <code className="font-mono text-xs">X-Oogam-Token</code> 헤더에 토큰을 넣어 보내면 받은 리포트에 쌓이고, 열람 권한이 있는 사람에게 알림이 갑니다.
          Claude 루틴에서는 토큰을 프롬프트에 적지 말고 환경의 네트워크 비밀값(호스트 oogam.co.kr, 헤더 X-Oogam-Token)으로 저장하세요.
        </p>
        <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-5">{usageExample()}</pre>
        <p className="text-xs text-muted-foreground">
          필드: title(필수), body(마크다운), source, kind, severity(info·success·warning·error), link(https), dedupeKey(24시간 중복 방지), occurredAt(ISO 시각), notify(알림 여부, 기본 true)
        </p>
      </section>

      <CreateTokenDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`‘${revoking?.name ?? ''}’ 토큰을 폐기할까요?`}
        description="폐기하면 이 토큰으로 보내는 리포트는 즉시 거부됩니다. 되돌릴 수 없습니다."
        confirmLabel="폐기"
        onConfirm={() =>
          revoking ? revoke.mutateAsync(revoking.id).then(
            () => { toast.success('토큰을 폐기했습니다.'); setRevoking(null); },
            (e: unknown) => { toast.error((e as Error).message); throw e; },
          ) : undefined
        }
      />
    </div>
  );
}

function CreateTokenDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateToken();
  const [name, setName] = useState('');
  const [defaultSource, setDefaultSource] = useState('');
  const [issued, setIssued] = useState<string | null>(null);

  const close = (o: boolean) => {
    if (o) return onOpenChange(true);
    onOpenChange(false);
    setName('');
    setDefaultSource('');
    setIssued(null);
    create.reset();
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle>토큰을 만들었습니다</DialogTitle>
              <DialogDescription>지금 복사해 안전한 곳(예: Claude 루틴 환경의 네트워크 비밀값)에 저장하세요.</DialogDescription>
            </DialogHeader>
            <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              이 창을 닫으면 다시 볼 수 없습니다.
            </div>
            <div className="flex gap-2">
              <Input readOnly value={issued} aria-label="발급된 토큰" className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={() => void copy(issued, '토큰')}><Copy />복사</Button>
            </div>
            <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-5">{usageExample()}</pre>
            <DialogFooter>
              <Button onClick={() => close(false)}>닫기</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(
                { name: name.trim(), defaultSource: defaultSource.trim() || undefined },
                { onSuccess: (r) => setIssued(r.token), onError: (err) => toast.error((err as Error).message) },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>연동 토큰 만들기</DialogTitle>
              <DialogDescription>Claude 루틴 같은 외부 도구가 받은 리포트로 결과를 보낼 때 쓰는 토큰입니다.</DialogDescription>
            </DialogHeader>
            <Field label="이름" htmlFor="token-name" hint="어디에 쓰는 토큰인지 알아볼 수 있게 적으세요. 예: Claude 듣다 점검 루틴">
              <Input id="token-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
            </Field>
            <Field label="기본 출처" htmlFor="token-source" hint="리포트에 출처(source)가 없을 때 이 값으로 표시합니다. 예: 듣다">
              <Input id="token-source" value={defaultSource} onChange={(e) => setDefaultSource(e.target.value)} maxLength={60} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>취소</Button>
              <Button type="submit" loading={create.isPending} disabled={!name.trim()}>만들기</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
