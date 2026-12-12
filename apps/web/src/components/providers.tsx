'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { useState } from 'react';
import { Toaster } from 'sonner';
import { ApiError } from '@/lib/api';
import { TooltipProvider } from '@/components/ui/misc';

export function AdminProviders({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiError && [401, 403, 404].includes(err.status)) && count < 2,
          },
        },
      }),
  );
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="oogam-admin-theme" nonce={nonce}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          {children}
          {/* 모바일에서는 하단 탭 바 위로 띄운다 */}
          <Toaster position="bottom-right" richColors closeButton mobileOffset={{ bottom: 'calc(var(--tabbar-h) + 16px)' }} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
