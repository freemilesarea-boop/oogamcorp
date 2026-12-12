'use client';
import { Package } from 'lucide-react';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/admin/states';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDate } from '@/lib/utils';
import { useMyAssets } from './api';
import { CONDITION_LABELS } from './types';

/** 내 자산: 지금 지급받은 자산과 반납 이력 (구입가 등 관리 정보는 보이지 않는다) */
export function MyAssetsView() {
  const { data, isLoading, error } = useMyAssets();
  return (
    <>
      <PageHeader title="내 자산" description="회사에서 지급받은 노트북·모니터·휴대폰·소프트웨어 등입니다. 분실·고장 시 경영지원 담당자에게 알려 주세요." />
      {error ? <ErrorState error={error} /> : isLoading || !data ? <LoadingRows /> : (
        <div className="space-y-6">
          {data.current.length === 0 ? (
            <EmptyState icon={Package} title="지급받은 자산이 없습니다" />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="지급받은 자산">
              {data.current.map((x) => (
                <Card key={x.assignmentId} className="p-4" data-testid="my-asset">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">{x.asset.name}</p>
                    <Badge variant="info">{x.asset.category}</Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">{x.asset.tag}</p>
                  <dl className="mt-3 space-y-1 text-xs">
                    {x.asset.serialNumber && <div className="flex gap-2"><dt className="w-20 text-muted-foreground">시리얼</dt><dd>{x.asset.serialNumber}</dd></div>}
                    {(x.asset.manufacturer || x.asset.model) && <div className="flex gap-2"><dt className="w-20 text-muted-foreground">모델</dt><dd>{[x.asset.manufacturer, x.asset.model].filter(Boolean).join(' ')}</dd></div>}
                    <div className="flex gap-2"><dt className="w-20 text-muted-foreground">지급일</dt><dd>{formatDate(x.assignedAt)}</dd></div>
                    {x.asset.warrantyEndDate && <div className="flex gap-2"><dt className="w-20 text-muted-foreground">보증 만료</dt><dd>{x.asset.warrantyEndDate}</dd></div>}
                    {x.asset.licenseExpiryDate && <div className="flex gap-2"><dt className="w-20 text-muted-foreground">라이선스</dt><dd>{x.asset.licenseExpiryDate}까지</dd></div>}
                    {x.note && <div className="flex gap-2"><dt className="w-20 text-muted-foreground">메모</dt><dd>{x.note}</dd></div>}
                  </dl>
                </Card>
              ))}
            </div>
          )}
          {data.history.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold">반납한 자산</h2>
              <Table>
                <THead><TR><TH>자산</TH><TH>분류</TH><TH>지급일</TH><TH>반납일</TH><TH>반납 상태</TH></TR></THead>
                <TBody>
                  {data.history.map((x) => (
                    <TR key={x.assignmentId}>
                      <TD className="text-sm">{x.asset.name} <span className="font-mono text-xs text-muted-foreground">{x.asset.tag}</span></TD>
                      <TD className="text-sm">{x.asset.category}</TD>
                      <TD className="text-xs">{formatDate(x.assignedAt)}</TD>
                      <TD className="text-xs">{formatDate(x.returnedAt)}</TD>
                      <TD className="text-xs">{x.returnCondition ? CONDITION_LABELS[x.returnCondition] : '-'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </section>
          )}
        </div>
      )}
    </>
  );
}
