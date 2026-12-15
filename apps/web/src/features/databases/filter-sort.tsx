'use client';
import * as Popover from '@radix-ui/react-popover';
import { ArrowUpDown, Eye, Filter as FilterIcon, Layers, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/misc';
import { useDirectory } from '@/lib/directory';
import { canAddGroup, countFilters, updateAt } from './filter-tree';
import {
  NO_VALUE_OPERATORS, OPERATORS, RELATIVE_DATE_LABELS, STATUS_GROUPS, STATUS_GROUP_LABELS, effType, isComputed, isFilterGroup,
  type DbProperty, type Filter, type FilterNode, type RelativeDate, type RelativeValue, type Sort, type ViewConfig,
} from './types';

function Panel({ label, icon, count, children, wide }: { label: string; icon: React.ReactNode; count?: number; children: React.ReactNode; wide?: boolean }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant={count ? 'secondary' : 'ghost'} size="sm">{icon}{label}{count ? <span className="tabular-nums">{count}</span> : null}</Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className={`z-50 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-background p-3 shadow-lg ${wide ? 'w-[34rem]' : 'w-72'}`}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function DateFilterValue({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const rel = value && typeof value === 'object' ? (value as RelativeValue) : null;
  const mode = rel ? rel.relative : 'exact';
  const needsDays = rel && (rel.relative === 'past_days' || rel.relative === 'next_days');
  return (
    <span className="flex min-w-0 flex-1 gap-1">
      <NativeSelect aria-label="날짜 기준" className="h-8 w-28 shrink-0" value={mode} onChange={(e) => {
        const m = e.target.value;
        if (m === 'exact') onChange(undefined);
        else onChange(m === 'past_days' || m === 'next_days' ? { relative: m, days: rel?.days ?? 7 } : { relative: m });
      }}>
        <option value="exact">특정 날짜</option>
        {(Object.keys(RELATIVE_DATE_LABELS) as RelativeDate[]).map((k) => <option key={k} value={k}>{RELATIVE_DATE_LABELS[k]}</option>)}
      </NativeSelect>
      {mode === 'exact' && (
        <input type="date" aria-label="값" className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} />
      )}
      {needsDays && (
        <input type="number" min={1} max={366} aria-label="일수" className="h-8 w-16 min-w-0 rounded-md border border-border bg-background px-2 text-sm" value={rel?.days ?? ''} onChange={(e) => onChange({ relative: rel!.relative, days: e.target.value === '' ? undefined : Number(e.target.value) })} />
      )}
    </span>
  );
}

function FilterValue({ prop, filter, onChange }: { prop: DbProperty; filter: Filter; onChange: (v: unknown) => void }) {
  const { data: users = [] } = useDirectory();
  if (NO_VALUE_OPERATORS.includes(filter.operator)) return <span className="flex-1" />;
  const cls = 'h-8 flex-1 min-w-0';
  switch (effType(prop)) {
    case 'NUMBER':
      return <input type="number" aria-label="값" className={`${cls} rounded-md border border-border bg-background px-2 text-sm`} value={typeof filter.value === 'number' ? filter.value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
    case 'DATE':
      return <DateFilterValue value={filter.value} onChange={onChange} />;
    case 'STATUS':
      if (filter.operator === 'in_group' || filter.operator === 'not_in_group') {
        return (
          <NativeSelect aria-label="값" className={cls} value={(filter.value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">그룹 선택</option>
            {STATUS_GROUPS.map((g) => <option key={g} value={g}>{STATUS_GROUP_LABELS[g]}</option>)}
          </NativeSelect>
        );
      }
      return (
        <NativeSelect aria-label="값" className={cls} value={(filter.value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">상태 선택</option>
          {(prop.config.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </NativeSelect>
      );
    case 'SELECT':
    case 'MULTI_SELECT':
      return (
        <NativeSelect aria-label="값" className={cls} value={(filter.value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">옵션 선택</option>
          {(prop.config.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </NativeSelect>
      );
    case 'PERSON':
      return (
        <NativeSelect aria-label="값" className={cls} value={(filter.value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">사람 선택</option>
          <option value="me">나 (보는 사람)</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </NativeSelect>
      );
    default:
      return <input aria-label="값" className={`${cls} rounded-md border border-border bg-background px-2 text-sm`} value={(filter.value as string) ?? ''} maxLength={500} onChange={(e) => onChange(e.target.value || undefined)} />;
  }
}

/** 조건 목록 (재귀: 그룹 안에 그룹은 최대 2단계) */
function FilterList({ nodes, mode, depth, properties, filterable, onChange, onModeChange }: {
  nodes: FilterNode[];
  mode: 'and' | 'or';
  depth: number;
  properties: DbProperty[];
  filterable: DbProperty[];
  onChange: (nodes: FilterNode[]) => void;
  onModeChange: (m: 'and' | 'or') => void;
}) {
  const newLeaf = (): Filter => ({ propertyId: filterable[0].id, operator: OPERATORS[effType(filterable[0])][0].value });
  const set = (i: number, n: FilterNode | null) => onChange(updateAt(nodes, [i], n));
  const joiner = (i: number) => (
    <span className="w-14 shrink-0 text-xs text-muted-foreground">
      {i === 0 ? '조건' : i === 1 ? (
        <NativeSelect aria-label={depth === 0 ? '조건 결합' : '그룹 조건 결합'} className="h-7 w-14 px-1 text-xs" value={mode} onChange={(e) => onModeChange(e.target.value as 'and' | 'or')}>
          <option value="and">AND</option>
          <option value="or">OR</option>
        </NativeSelect>
      ) : mode === 'and' ? 'AND' : 'OR'}
    </span>
  );
  return (
    <div className="space-y-1.5">
      {nodes.map((n, i) => {
        if (isFilterGroup(n)) {
          return (
            <div key={i} className="flex items-start gap-1.5">
              {joiner(i)}
              <div className="min-w-0 flex-1 rounded-md border border-border bg-muted/30 p-2" role="group" aria-label="필터 그룹">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">그룹</span>
                  <Button variant="ghost" size="icon-sm" aria-label="그룹 삭제" onClick={() => set(i, null)}><X /></Button>
                </div>
                <FilterList
                  nodes={n.filters}
                  mode={n.mode}
                  depth={depth + 1}
                  properties={properties}
                  filterable={filterable}
                  onChange={(filters) => set(i, filters.length ? { ...n, filters } : null)}
                  onModeChange={(m) => set(i, { ...n, mode: m })}
                />
              </div>
            </div>
          );
        }
        const prop = properties.find((p) => p.id === n.propertyId);
        if (!prop) return null;
        return (
          <div key={i} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
            {joiner(i)}
            <NativeSelect aria-label="속성" className="h-8 w-28 shrink-0" value={n.propertyId} onChange={(e) => {
              const np = properties.find((p) => p.id === e.target.value)!;
              set(i, { propertyId: np.id, operator: OPERATORS[effType(np)][0].value });
            }}>
              {filterable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="연산자" className="h-8 w-28 shrink-0" value={n.operator} onChange={(e) => {
              const op = e.target.value;
              const keep = !NO_VALUE_OPERATORS.includes(op) && (prop.type !== 'STATUS' || (op.includes('group') === n.operator.includes('group')));
              set(i, { propertyId: n.propertyId, operator: op, ...(keep ? { value: n.value } : {}) });
            }}>
              {OPERATORS[effType(prop)].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </NativeSelect>
            <FilterValue prop={prop} filter={n} onChange={(v) => set(i, { ...n, value: v })} />
            <Button variant="ghost" size="icon-sm" aria-label="필터 삭제" onClick={() => set(i, null)}><X /></Button>
          </div>
        );
      })}
      {nodes.length === 0 && depth === 0 && <p className="text-xs text-muted-foreground">필터가 없습니다.</p>}
      {filterable.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="sm" onClick={() => onChange([...nodes, newLeaf()])}><Plus />{depth === 0 ? '필터 추가' : '조건 추가'}</Button>
          {canAddGroup(depth) && (
            <Button variant="ghost" size="sm" onClick={() => onChange([...nodes, { mode: 'and', filters: [newLeaf()] }])}><Layers />필터 그룹 추가</Button>
          )}
        </div>
      )}
    </div>
  );
}

/** 필터·정렬·그룹·표시 속성 편집 (초안 설정을 수정하고, 저장은 상위에서) */
export function ViewControls({ properties, config, onChange, showGroup }: {
  properties: DbProperty[];
  config: ViewConfig;
  onChange: (c: ViewConfig) => void;
  showGroup?: boolean;
}) {
  const filters = config.filters ?? [];
  const sorts = config.sorts ?? [];
  const filterable = properties.filter((p) => OPERATORS[effType(p)] && !(isComputed(p) && p.config.error));
  const groupable = properties.filter((p) => ['SELECT', 'STATUS', 'PERSON', 'CHECKBOX', 'CREATED_BY', 'LAST_EDITED_BY'].includes(p.type));
  const visible = config.visibleProperties;
  const complete = countFilters(filters);

  return (
    <div className="flex flex-wrap items-center gap-1">
      <Panel label="필터" icon={<FilterIcon />} count={complete} wide>
        <FilterList
          nodes={filters}
          mode={config.filterMode ?? 'and'}
          depth={0}
          properties={properties}
          filterable={filterable}
          onChange={(nodes) => onChange({ ...config, filters: nodes })}
          onModeChange={(m) => onChange({ ...config, filterMode: m })}
        />
      </Panel>

      <Panel label="정렬" icon={<ArrowUpDown />} count={sorts.length}>
        <div className="space-y-2">
          {sorts.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <NativeSelect aria-label="정렬 속성" className="h-8 flex-1" value={s.propertyId} onChange={(e) => onChange({ ...config, sorts: sorts.map((x, j) => (j === i ? { ...x, propertyId: e.target.value } : x)) })}>
                {properties.filter((p) => effType(p) !== 'FILE').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="createdAt">생성일</option>
                <option value="updatedAt">수정일</option>
              </NativeSelect>
              <NativeSelect aria-label="방향" className="h-8 w-24" value={s.direction} onChange={(e) => onChange({ ...config, sorts: sorts.map((x, j) => (j === i ? { ...x, direction: e.target.value as Sort['direction'] } : x)) })}>
                <option value="asc">오름차순</option>
                <option value="desc">내림차순</option>
              </NativeSelect>
              <Button variant="ghost" size="icon-sm" aria-label="정렬 삭제" onClick={() => onChange({ ...config, sorts: sorts.filter((_, j) => j !== i) })}><X /></Button>
            </div>
          ))}
          {sorts.length === 0 && <p className="text-xs text-muted-foreground">기본 순서(수동 정렬)로 표시합니다.</p>}
          {sorts.length < 10 && (
            <Button variant="outline" size="sm" onClick={() => onChange({ ...config, sorts: [...sorts, { propertyId: properties[0]?.id ?? 'createdAt', direction: 'asc' }] })}><Plus />정렬 추가</Button>
          )}
        </div>
      </Panel>

      {showGroup && (
        <Panel label="그룹" icon={<Layers />} count={config.groupBy ? 1 : 0}>
          <NativeSelect aria-label="그룹 기준" value={config.groupBy ?? ''} onChange={(e) => onChange({ ...config, groupBy: e.target.value || null })}>
            <option value="">그룹 없음</option>
            {groupable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
          <p className="mt-2 text-xs text-muted-foreground">선택·상태·사람·체크박스 속성으로 그룹화할 수 있습니다.</p>
        </Panel>
      )}

      <Panel label="속성" icon={<Eye />}>
        <ul className="space-y-1.5">
          {properties.map((p) => {
            const on = !visible || visible.includes(p.id);
            return (
              <li key={p.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  id={`vis-${p.id}`}
                  checked={on}
                  disabled={p.type === 'TITLE'}
                  onCheckedChange={(c) => {
                    const base = visible ?? properties.map((x) => x.id);
                    onChange({ ...config, visibleProperties: c ? [...base, p.id] : base.filter((x) => x !== p.id) });
                  }}
                />
                <label htmlFor={`vis-${p.id}`} className="flex-1 truncate">{p.name}</label>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
