'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/misc';
import { apiGet, apiPut } from '@/lib/api';
import { cn } from '@/lib/utils';
import { CATEGORY_LABELS, PUSH_CATEGORY_TYPES } from './categories';

export interface NotificationPreferences {
  digestEnabled: boolean;
  digestHour: number;
  pushMutedTypes: string[];
  emailEnabled: boolean;
  emailAvailable: boolean;
}

const PREFS_KEY = ['notifications', 'preferences'] as const;
const PUSH_CATEGORIES = ['work', 'approval', 'announcement', 'system'] as const;

function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start justify-between gap-4 py-2.5', disabled && 'cursor-not-allowed opacity-60')}>
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>}
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-muted transition-colors peer-checked:bg-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring/30" aria-hidden />
        <span className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-background shadow-sm transition-transform peer-checked:translate-x-4" aria-hidden />
      </span>
    </label>
  );
}

/** 알림 화면의 '알림 설정': 아침 업무 요약, 분류별 휴대폰·PC 푸시 끄기, 이메일 */
export function NotificationPreferencesCard({ pushEnabled }: { pushEnabled: boolean }) {
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: PREFS_KEY, queryFn: () => apiGet<NotificationPreferences>('/notifications/preferences') });
  const save = useMutation({
    mutationFn: (patch: Partial<Pick<NotificationPreferences, 'digestEnabled' | 'pushMutedTypes' | 'emailEnabled'>>) => apiPut<NotificationPreferences>('/notifications/preferences', patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: PREFS_KEY });
      const prev = qc.getQueryData<NotificationPreferences>(PREFS_KEY);
      if (prev) qc.setQueryData(PREFS_KEY, { ...prev, ...patch });
      return { prev };
    },
    onError: (e, _p, ctx) => {
      if (ctx?.prev) qc.setQueryData(PREFS_KEY, ctx.prev);
      toast.error((e as Error).message || '설정을 저장하지 못했습니다.');
    },
    onSuccess: (data) => {
      qc.setQueryData(PREFS_KEY, data);
      toast.success('알림 설정을 저장했습니다.');
    },
  });

  if (prefs.isLoading) return <Skeleton className="mb-4 h-40" />;
  if (!prefs.data) return null;
  const p = prefs.data;
  const muted = new Set(p.pushMutedTypes);
  const setPush = (cat: (typeof PUSH_CATEGORIES)[number], on: boolean) => {
    const next = new Set(muted);
    for (const t of PUSH_CATEGORY_TYPES[cat]) {
      if (on) next.delete(t);
      else next.add(t);
    }
    save.mutate({ pushMutedTypes: [...next] });
  };

  return (
    <section className="mb-4 rounded-lg border border-border p-4" aria-labelledby="notif-prefs-title">
      <div className="flex items-center gap-2">
        <Settings2 className="size-5 text-muted-foreground" aria-hidden />
        <h2 id="notif-prefs-title" className="font-medium">알림 설정</h2>
      </div>
      <div className="mt-2 grid gap-x-8 md:grid-cols-2">
        <div className="divide-y divide-border">
          <Toggle
            label="아침 업무 요약"
            description="매일 오전 8시 40분쯤, 마감 지난 업무·오늘 마감·결재 대기·오늘 일정 건수를 한 번에 알려 드립니다. 할 일이 없으면 보내지 않습니다."
            checked={p.digestEnabled}
            onChange={(v) => save.mutate({ digestEnabled: v })}
          />
          {p.emailAvailable && (
            <Toggle label="이메일로도 받기" description="알림을 회사 이메일로도 보냅니다." checked={p.emailEnabled} onChange={(v) => save.mutate({ emailEnabled: v })} />
          )}
        </div>
        <div>
          <p className="pt-2.5 text-xs font-medium text-muted-foreground">휴대폰·PC 푸시 받기</p>
          {!pushEnabled && <p className="mt-1 text-xs text-muted-foreground">이 서버는 푸시 알림을 사용하지 않습니다. 설정은 저장되며 알림함에는 그대로 쌓입니다.</p>}
          <div className="divide-y divide-border">
            {PUSH_CATEGORIES.map((c) => (
              <Toggle
                key={c}
                label={CATEGORY_LABELS[c]}
                checked={PUSH_CATEGORY_TYPES[c].every((t) => !muted.has(t))}
                onChange={(v) => setPush(c, v)}
              />
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">꺼도 알림함에는 그대로 표시됩니다.</p>
        </div>
      </div>
    </section>
  );
}
