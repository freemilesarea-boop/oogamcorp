'use client';
import { useCallback, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SCOPE_LABELS, type SeriesScope } from './api';

type Ask = { action: 'edit' | 'delete'; allowAll: boolean };

/**
 * 반복 일정을 바꾸거나 지울 때 범위를 묻는다.
 * const [scopeDialog, askScope] = useScopePrompt(); const scope = await askScope('edit');
 */
export function useScopePrompt() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [choice, setChoice] = useState<SeriesScope>('this');
  const resolver = useRef<((s: SeriesScope | null) => void) | null>(null);

  const askScope = useCallback((action: 'edit' | 'delete', opts: { allowAll?: boolean } = {}) => {
    resolver.current?.(null);
    setChoice('this');
    setAsk({ action, allowAll: opts.allowAll ?? true });
    return new Promise<SeriesScope | null>((resolve) => (resolver.current = resolve));
  }, []);

  const finish = (s: SeriesScope | null) => {
    resolver.current?.(s);
    resolver.current = null;
    setAsk(null);
  };

  const options = (['this', 'following', 'all'] as const).filter((s) => s !== 'all' || ask?.allowAll);
  const element = (
    <Dialog open={!!ask} onOpenChange={(o) => !o && finish(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{ask?.action === 'delete' ? '반복 일정 삭제' : '반복 일정 변경'}</DialogTitle>
          <DialogDescription>어디까지 {ask?.action === 'delete' ? '삭제' : '적용'}할까요?</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2" aria-label="적용 범위">
          {options.map((s) => (
            <label key={s} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-foreground">
              <input type="radio" name="series-scope" value={s} checked={choice === s} onChange={() => setChoice(s)} className="accent-foreground" />
              {SCOPE_LABELS[s]}
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => finish(null)}>취소</Button>
          <Button variant={ask?.action === 'delete' ? 'danger' : 'default'} onClick={() => finish(choice)}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return [element, askScope] as const;
}
