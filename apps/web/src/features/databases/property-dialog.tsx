'use client';
import { DB_PROPERTY_TYPES, DB_PROPERTY_TYPE_LABELS } from '@oogam/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { useDatabases, useDatabase, type DbMutations } from './api';
import {
  NUMBER_FORMAT_LABELS, OPTION_COLOR_LABELS, ROLLUP_AGGREGATE_LABELS, STATUS_GROUPS, STATUS_GROUP_LABELS,
  type DbProperty, type StatusGroup, type PropertyConfig, type PropType, type RollupAggregate, type SelectOption,
} from './types';

const FORMULA_EXAMPLES: { label: string; code: string }[] = [
  { label: '곱하기', code: 'prop("단가") * prop("수량")' },
  { label: '조건', code: 'if(prop("완료"), "✅ 완료", "진행 중")' },
  { label: '남은 일수', code: 'dateBetween(prop("마감일"), today(), "days")' },
  { label: '이어 붙이기', code: 'prop("이름") + " (" + prop("담당") + ")"' },
];
const FUNCTION_HELP = 'if, ifs, and, or, not, empty, concat, join, length, contains, replace, slice, upper, lower, trim, format, toNumber, round, floor, ceil, abs, sqrt, pow, min, max, sum, now, today, dateAdd, dateSubtract, dateBetween, formatDate, year, month, day, weekday';

const newOptionId = () => Math.random().toString(36).slice(2, 10);
/** 새 상태 속성의 기본 옵션 (서버 기본값과 동일) */
const DEFAULT_STATUS: SelectOption[] = [
  { id: 'not_started', name: '시작 전', color: 'gray', group: 'todo' },
  { id: 'in_progress', name: '진행 중', color: 'blue', group: 'in_progress' },
  { id: 'done', name: '완료', color: 'green', group: 'complete' },
];

/** 속성 추가/수정 (이름·타입·타입별 설정). 타입 변경 시 서버에서 셀을 변환하거나 비운다 */
export function PropertyDialog({ open, onOpenChange, databaseId, property, properties, mutations }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  databaseId: string;
  property: DbProperty | null;
  properties: DbProperty[];
  mutations: DbMutations;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<PropType>('TEXT');
  const [options, setOptions] = useState<SelectOption[]>([]);
  const [format, setFormat] = useState<NonNullable<PropertyConfig['format']>>('number');
  const [target, setTarget] = useState('');
  const [expression, setExpression] = useState('');
  const [relationPid, setRelationPid] = useState('');
  const [targetPid, setTargetPid] = useState('');
  const [aggregate, setAggregate] = useState<RollupAggregate>('count');
  const [prefix, setPrefix] = useState('');
  const dbs = useDatabases({ pageSize: 100 });
  const relations = properties.filter((p) => p.type === 'RELATION' && p.id !== property?.id);
  const relationProp = relations.find((p) => p.id === relationPid);
  const targetDb = useDatabase(relationProp?.config.targetDatabaseId ?? '');
  const targetProps = (relationProp ? targetDb.data?.properties ?? [] : []).filter((p) => p.type !== 'ROLLUP');

  useEffect(() => {
    if (!open) return;
    setName(property?.name ?? '');
    setType(property?.type ?? 'TEXT');
    setOptions(property?.config.options ?? []);
    setFormat(property?.config.format ?? 'number');
    setTarget(property?.config.targetDatabaseId ?? '');
    setExpression(property?.config.expression ?? '');
    setRelationPid(property?.config.relationPropertyId ?? '');
    setTargetPid(property?.config.targetPropertyId ?? '');
    setAggregate(property?.config.aggregate ?? 'count');
    setPrefix(property?.config.prefix ?? '');
  }, [open, property]);
  // 상태 타입으로 바꾸면 기본 그룹 옵션, 선택형으로 바꾸면 그룹 제거
  const changeType = (t: PropType) => {
    setType(t);
    if (t === 'STATUS') setOptions((cur) => (cur.length ? cur.map((o) => ({ ...o, group: o.group ?? 'todo' })) : DEFAULT_STATUS));
    else if (t === 'SELECT' || t === 'MULTI_SELECT') setOptions((cur) => cur.map(({ group: _g, ...o }) => o));
  };

  const isTitle = property?.type === 'TITLE';
  const typeChanged = !!property && property.type !== type;
  const buildConfig = (): PropertyConfig | undefined => {
    if (type === 'SELECT' || type === 'MULTI_SELECT') return { options: options.filter((o) => o.name.trim()).map(({ group: _g, ...o }) => ({ ...o, name: o.name.trim() })) };
    if (type === 'STATUS') return { options: options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim(), group: o.group ?? 'todo' })) };
    if (type === 'UNIQUE_ID') return prefix.trim() ? { prefix: prefix.trim() } : {};
    if (type === 'NUMBER') return { format };
    if (type === 'RELATION') return { targetDatabaseId: target };
    if (type === 'DATE') return {};
    if (type === 'FORMULA') return { expression, ...(format !== 'number' ? { format } : {}) };
    if (type === 'ROLLUP') return { relationPropertyId: relationPid, targetPropertyId: targetPid, aggregate, ...(format !== 'number' ? { format } : {}) };
    return property && !typeChanged ? undefined : {};
  };

  const pending = mutations.createProperty.isPending || mutations.updateProperty.isPending || mutations.deleteProperty.isPending;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const config = isTitle ? undefined : buildConfig();
    if (property) {
      if (typeChanged && !window.confirm('타입을 바꾸면 변환할 수 없는 값은 지워집니다. 계속할까요?')) return;
      await mutations.updateProperty.mutateAsync({ pid: property.id, name: name.trim(), ...(typeChanged ? { type } : {}), ...(config ? { config } : {}) });
    } else {
      await mutations.createProperty.mutateAsync({ name: name.trim(), type, ...(config ? { config } : {}) });
    }
    onOpenChange(false);
  };

  const remove = async () => {
    if (!property || !window.confirm(`"${property.name}" 속성과 모든 값을 삭제할까요?`)) return;
    await mutations.deleteProperty.mutateAsync(property.id);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{property ? '속성 편집' : '속성 추가'}</DialogTitle>
            <DialogDescription>값은 서버에서 속성 타입에 맞게 검증됩니다.</DialogDescription>
          </DialogHeader>
          <Field label="이름" htmlFor="prop-name">
            <Input id="prop-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
          </Field>
          <Field label="타입" htmlFor="prop-type" hint={isTitle ? '제목 속성의 타입은 변경할 수 없습니다.' : typeChanged ? '타입 변경 시 기존 값은 변환되며, 변환할 수 없는 값은 지워집니다.' : undefined}>
            <NativeSelect id="prop-type" value={type} disabled={isTitle} onChange={(e) => changeType(e.target.value as PropType)}>
              {isTitle && <option value="TITLE">제목</option>}
              {DB_PROPERTY_TYPES.filter((t) => t !== 'TITLE').map((t) => <option key={t} value={t}>{DB_PROPERTY_TYPE_LABELS[t]}</option>)}
              <option value="FORMULA">수식</option>
              <option value="ROLLUP">롤업</option>
            </NativeSelect>
          </Field>

          {(type === 'SELECT' || type === 'MULTI_SELECT') && (
            <div className="space-y-2">
              <p className="text-[13px] font-medium">옵션</p>
              <ul className="space-y-1.5">
                {options.map((o, i) => (
                  <li key={o.id} className="flex items-center gap-2">
                    <Input aria-label={`옵션 ${i + 1} 이름`} value={o.name} maxLength={100} onChange={(e) => setOptions(options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))} className="h-8" />
                    <NativeSelect aria-label={`옵션 ${i + 1} 색상`} value={o.color} onChange={(e) => setOptions(options.map((x) => (x.id === o.id ? { ...x, color: e.target.value } : x)))} className="h-8 w-24">
                      {Object.entries(OPTION_COLOR_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </NativeSelect>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="옵션 삭제" onClick={() => setOptions(options.filter((x) => x.id !== o.id))}><Trash2 /></Button>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="outline" size="sm" onClick={() => setOptions([...options, { id: newOptionId(), name: '', color: 'gray' }])}><Plus />옵션 추가</Button>
              {property && <p className="text-xs text-muted-foreground">삭제한 옵션을 사용하던 값은 비워집니다.</p>}
            </div>
          )}
          {type === 'STATUS' && (
            <div className="space-y-3">
              <p className="text-[13px] font-medium">상태 옵션</p>
              {STATUS_GROUPS.map((g) => (
                <div key={g} className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">{STATUS_GROUP_LABELS[g]}</p>
                  <ul className="space-y-1.5">
                    {options.filter((o) => (o.group ?? 'todo') === g).map((o) => (
                      <li key={o.id} className="flex items-center gap-2">
                        <Input aria-label={`${STATUS_GROUP_LABELS[g]} 옵션 이름`} value={o.name} maxLength={100} onChange={(e) => setOptions(options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))} className="h-8" />
                        <NativeSelect aria-label="그룹" value={o.group ?? 'todo'} onChange={(e) => setOptions(options.map((x) => (x.id === o.id ? { ...x, group: e.target.value as StatusGroup } : x)))} className="h-8 w-24">
                          {STATUS_GROUPS.map((x) => <option key={x} value={x}>{STATUS_GROUP_LABELS[x]}</option>)}
                        </NativeSelect>
                        <NativeSelect aria-label="색상" value={o.color} onChange={(e) => setOptions(options.map((x) => (x.id === o.id ? { ...x, color: e.target.value } : x)))} className="h-8 w-20">
                          {Object.entries(OPTION_COLOR_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </NativeSelect>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="옵션 삭제" onClick={() => setOptions(options.filter((x) => x.id !== o.id))}><Trash2 /></Button>
                      </li>
                    ))}
                  </ul>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOptions([...options, { id: newOptionId(), name: '', color: g === 'complete' ? 'green' : g === 'in_progress' ? 'blue' : 'gray', group: g }])}><Plus />{STATUS_GROUP_LABELS[g]}에 추가</Button>
                </div>
              ))}
            </div>
          )}
          {type === 'UNIQUE_ID' && (
            <Field label="접두어 (선택)" htmlFor="prop-prefix" hint="예: TASK → TASK-1, TASK-2 … 영문·숫자·한글 10자 이내. 번호는 자동으로 붙습니다.">
              <Input id="prop-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={10} pattern="[A-Za-z0-9가-힣_\-]{0,10}" />
            </Field>
          )}
          {['CREATED_TIME', 'LAST_EDITED_TIME', 'CREATED_BY', 'LAST_EDITED_BY'].includes(type) && (
            <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">값은 자동으로 채워지며 직접 입력할 수 없습니다.</p>
          )}
          {type === 'FORMULA' && (
            <div className="space-y-2">
              <Field label="수식" htmlFor="prop-expr" hint={'속성은 prop("이름") 으로 씁니다. 값은 자동으로 계산되며 직접 입력할 수 없습니다.'} error={property?.type === 'FORMULA' ? property.config.error : undefined}>
                <Textarea id="prop-expr" value={expression} onChange={(e) => setExpression(e.target.value)} rows={3} maxLength={2000} className="font-mono text-[13px]" placeholder='prop("단가") * prop("수량")' spellCheck={false} />
              </Field>
              <div className="flex flex-wrap gap-1">
                {properties.filter((p) => p.id !== property?.id).map((p) => (
                  <button key={p.id} type="button" onClick={() => setExpression((x) => `${x}${x && !x.endsWith(' ') ? ' ' : ''}prop("${p.name}")`)} className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted">+ {p.name}</button>
                ))}
              </div>
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">예시와 함수</summary>
                <ul className="mt-1 space-y-1">
                  {FORMULA_EXAMPLES.map((ex) => (
                    <li key={ex.label}><button type="button" className="font-mono underline-offset-2 hover:underline" onClick={() => setExpression(ex.code)}>{ex.code}</button> — {ex.label}</li>
                  ))}
                </ul>
                <p className="mt-1">함수: {FUNCTION_HELP}</p>
                <p>{'연산자: + - * / %, ==, !=, >, >=, <, <=. 날짜 단위: "days", "weeks", "months", "years" (또는 "일", "주", "개월", "년")'}</p>
              </details>
            </div>
          )}
          {type === 'ROLLUP' && (
            relations.length === 0 ? (
              <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">롤업은 관계 속성을 통해 연결된 행의 값을 모읍니다. 먼저 &lsquo;관계&rsquo; 속성을 추가하세요.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="관계" htmlFor="ru-rel">
                  <NativeSelect id="ru-rel" value={relationPid} onChange={(e) => { setRelationPid(e.target.value); setTargetPid(''); }} required>
                    <option value="">선택…</option>
                    {relations.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="속성" htmlFor="ru-target">
                  <NativeSelect id="ru-target" value={targetPid} onChange={(e) => setTargetPid(e.target.value)} required disabled={!relationProp}>
                    <option value="">{relationProp && targetDb.isError ? '접근할 수 없음' : '선택…'}</option>
                    {targetProps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="계산" htmlFor="ru-agg">
                  <NativeSelect id="ru-agg" value={aggregate} onChange={(e) => setAggregate(e.target.value as RollupAggregate)}>
                    {Object.entries(ROLLUP_AGGREGATE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </NativeSelect>
                </Field>
              </div>
            )
          )}
          {(type === 'FORMULA' || type === 'ROLLUP') && (
            <Field label="숫자 표시 형식" htmlFor="prop-cformat" hint="결과가 숫자일 때만 적용됩니다.">
              <NativeSelect id="prop-cformat" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                {Object.entries(NUMBER_FORMAT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </NativeSelect>
            </Field>
          )}
          {type === 'NUMBER' && (
            <Field label="숫자 형식" htmlFor="prop-format">
              <NativeSelect id="prop-format" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                {Object.entries(NUMBER_FORMAT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </NativeSelect>
            </Field>
          )}
          {type === 'RELATION' && (
            <Field label="연결할 데이터베이스" htmlFor="prop-target" hint="같은 조직의 접근 가능한 데이터베이스만 연결할 수 있습니다. 대상을 바꾸면 기존 값은 지워집니다.">
              <NativeSelect id="prop-target" value={target} onChange={(e) => setTarget(e.target.value)} required>
                <option value="">선택…</option>
                {(dbs.data?.items ?? []).map((d) => <option key={d.id} value={d.id}>{d.icon ? `${d.icon} ` : ''}{d.name}{d.id === databaseId ? ' (현재)' : ''}</option>)}
              </NativeSelect>
            </Field>
          )}

          <DialogFooter className="sm:justify-between">
            {property && !isTitle ? (
              <Button type="button" variant="ghost" className="text-danger" onClick={remove} disabled={pending}><Trash2 />속성 삭제</Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
              <Button type="submit" loading={pending}>{property ? '저장' : '추가'}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
