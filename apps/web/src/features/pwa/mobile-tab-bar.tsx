'use client';
import { useQuery } from '@tanstack/react-query';
import { Bell, CheckSquare, Ellipsis, House, MessagesSquare, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { visibleNav } from '@/components/admin/nav';
import { useUnread } from '@/features/messenger/api';
import { apiGet } from '@/lib/api';
import type { Me } from '@/lib/auth';
import { isBackoffice, isCmsSite, isWorkspace } from '@/lib/site-mode';
import { cn } from '@/lib/utils';

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

/** 알림 종 아이콘과 같은 쿼리(키·주소)를 써서 요청을 공유한다 */
function useNotificationCount() {
  return useQuery({ queryKey: ['notifications', 'count'], queryFn: () => apiGet<{ count: number }>('/notifications/unread-count'), refetchInterval: 60_000 });
}

function Badge({ n, label }: { n?: number; label: string }) {
  if (!n) return null;
  return (
    <span className="absolute -right-3 -top-1.5 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-4 text-white" aria-label={`${label} ${n}건`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/**
 * 모바일(< md) 하단 탭 바: 홈·내 업무·메신저·알림·더보기(드로어 메뉴).
 * 사이드바와 같은 메뉴·권한 규칙으로 탭을 고른다. 높이는 셸의 --tabbar-h 변수와 맞춘다.
 */
export function MobileTabBar({ me, pathname, onMore }: { me: Me; pathname: string; onMore: () => void }) {
  const perms = new Set(me.permissions);
  const nav = visibleNav(isCmsSite, isWorkspace, isBackoffice).filter((n) => !n.perm || perms.has(n.perm));
  const has = (href: string) => nav.some((n) => n.href === href);
  const messengerOn = has('/admin/messenger');
  const unread = useUnread(messengerOn);
  const notifications = useNotificationCount();

  const tabs: Tab[] = [];
  if (has('/admin')) tabs.push({ href: '/admin', label: '홈', icon: House });
  if (has('/admin/my-tasks')) tabs.push({ href: '/admin/my-tasks', label: '내 업무', icon: CheckSquare });
  if (messengerOn) tabs.push({ href: '/admin/messenger', label: '메신저', icon: MessagesSquare, badge: unread.data?.total });
  tabs.push({ href: '/admin/notifications', label: '알림', icon: Bell, badge: notifications.data?.count });

  const item = 'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors';
  return (
    <nav
      aria-label="하단 탭"
      data-testid="mobile-tab-bar"
      data-mobile-tabbar=""
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <ul className="flex h-14 items-stretch">
        {tabs.map((t) => {
          const active = t.href === '/admin' ? pathname === '/admin' : pathname.startsWith(t.href);
          const Icon = t.icon;
          return (
            <li key={t.href} className="flex flex-1">
              <Link href={t.href} className={cn(item, active ? 'text-foreground' : 'text-muted-foreground')} aria-current={active ? 'page' : undefined}>
                <span className="relative">
                  <Icon className="size-[22px]" strokeWidth={active ? 2.25 : 1.75} aria-hidden />
                  <Badge n={t.badge} label={t.href === '/admin/messenger' ? '안 읽은 메시지' : '안 읽은 알림'} />
                </span>
                <span className="truncate">{t.label}</span>
              </Link>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button type="button" onClick={onMore} className={cn(item, 'text-muted-foreground')} aria-label="더보기 메뉴 열기">
            <Ellipsis className="size-[22px]" strokeWidth={1.75} aria-hidden />
            <span>더보기</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
