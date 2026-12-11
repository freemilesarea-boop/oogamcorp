/* OOGAM Workspace 서비스 워커 — 웹 푸시 알림 전용 (페이지·API 응답은 캐시하지 않는다) */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function safeLink(link) {
  // 같은 출처의 /admin 경로만 연다
  return typeof link === 'string' && link.startsWith('/admin') && !link.startsWith('//') ? link : '/admin/notifications';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data ? event.data.text() : '' };
  }
  const title = (data.title || '오감 알림').slice(0, 120);
  const options = {
    body: data.body || '',
    icon: '/pwa/icon-192.png',
    badge: '/pwa/badge-96.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    data: { link: safeLink(data.link) },
    lang: 'ko',
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // 열려 있는 화면에 알림 목록 새로고침 신호
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) c.postMessage({ kind: 'notification' });
      if ('setAppBadge' in self.navigator) self.navigator.setAppBadge().catch(() => {});
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(safeLink(event.notification.data && event.notification.data.link), self.location.origin).href;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) {
        if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
          await c.focus();
          try {
            if ('navigate' in c) return await c.navigate(target);
          } catch {
            /* 서비스 워커가 제어하지 않는 창은 새 창으로 연다 */
          }
          return self.clients.openWindow(target);
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});

// 브라우저가 구독을 갱신한 경우 새 구독을 서버에 다시 등록하도록 화면에 알린다
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) c.postMessage({ kind: 'push-resubscribe' });
    }),
  );
});
