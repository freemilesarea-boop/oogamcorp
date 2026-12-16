/*
 * OOGAM Workspace 서비스 워커 — 웹 푸시 알림 + 오프라인 안내
 *
 * 캐시 정책 (로그인한 사람의 화면·데이터는 절대 저장하지 않는다)
 * - 설치 시: 오프라인 안내 페이지(/offline.html)와 앱 아이콘만 미리 저장
 * - /admin 화면 이동(navigation): 항상 네트워크 우선, 실패하면 /offline.html 로 응답 (HTML 자체는 캐시하지 않음)
 * - /_next/static/* GET: 파일명에 해시가 붙은 불변 자산만 캐시 우선 (서버가 immutable 로 보낸 응답만 저장, 개수 제한)
 * - /api/*, GET 이 아닌 요청, Authorization 헤더가 있는 요청, 다른 출처 요청은 가로채지 않는다
 * - CACHE_VERSION 을 올리면 활성화 시 이전 캐시를 모두 지운다
 */
const CACHE_VERSION = 'v2';
const CACHE_PREFIX = 'oogam-';
const PRECACHE = `${CACHE_PREFIX}precache-${CACHE_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}static-${CACHE_VERSION}`;
const STATIC_MAX_ENTRIES = 300;
const OFFLINE_URL = '/offline.html';
const PRECACHE_ICONS = ['/pwa/icon-192.png', '/pwa/icon-512.png', '/pwa/maskable-512.png', '/pwa/badge-96.png', '/pwa/apple-touch-icon.png'];

/**
 * 요청 분류: 'navigation'(/admin 화면 이동) | 'static'(/_next/static 불변 자산) | null(가로채지 않음)
 * req 는 Request 또는 { method, url, mode, headers } 형태 (단위 테스트에서 직접 호출)
 */
function classifyRequest(req, origin) {
  if (!req || req.method !== 'GET') return null;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const auth = req.headers && typeof req.headers.get === 'function' ? req.headers.get('authorization') : null;
  if (auth) return null;
  const path = url.pathname;
  if (path === '/api' || path.startsWith('/api/')) return null;
  if (req.mode === 'navigate') return path === '/admin' || path.startsWith('/admin/') ? 'navigation' : null;
  if (path.startsWith('/_next/static/')) return 'static';
  return null;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE);
      // 오프라인 페이지는 반드시 저장 (실패하면 설치 실패 → 다음 방문 때 재시도)
      await cache.add(new Request(OFFLINE_URL, { cache: 'reload' }));
      // 아이콘은 하나가 실패해도 설치를 막지 않는다
      await Promise.all(PRECACHE_ICONS.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([PRECACHE, STATIC_CACHE]);
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && !keep.has(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

async function trimCache(cache, max) {
  const keys = await cache.keys();
  // keys() 는 저장된 순서 — 오래된 것부터 지운다
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}

async function handleNavigation(request) {
  try {
    return await fetch(request);
  } catch {
    const offline = await caches.match(OFFLINE_URL, { cacheName: PRECACHE });
    return offline || Response.error();
  }
}

async function handleStatic(event) {
  const request = event.request;
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  const cc = res.headers.get('cache-control') || '';
  if (res.ok && res.type === 'basic' && cc.includes('immutable')) {
    const copy = res.clone();
    event.waitUntil(cache.put(request, copy).then(() => trimCache(cache, STATIC_MAX_ENTRIES)).catch(() => undefined));
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const kind = classifyRequest(event.request, self.location.origin);
  if (kind === 'navigation') event.respondWith(handleNavigation(event.request));
  else if (kind === 'static') event.respondWith(handleStatic(event));
  // 그 외 요청은 브라우저 기본 동작 (서비스 워커를 거치지 않음)
});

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
      // 앱 아이콘 숫자: 서버가 안 읽은 메시지 수를 보내면 그 숫자, 아니면 점
      if ('setAppBadge' in self.navigator) {
        const n = typeof data.badge === 'number' ? data.badge : null;
        if (n === 0) self.navigator.clearAppBadge().catch(() => {});
        else self.navigator.setAppBadge(n === null ? undefined : n).catch(() => {});
      }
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
