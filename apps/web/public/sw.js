/* AirBridge service worker: cache app shell để "Thêm vào MH chính" mở nhanh.
   Không bao giờ cache /api hay /ws — dữ liệu LAN luôn lấy trực tiếp từ server. */
const CACHE = 'airbridge-shell-v4';
const SHELL = ['/', '/desktop', '/manifest.json', '/icons/icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  // Không bao giờ cache URL chứa PIN ghép đôi/token hoặc trang khách.
  if (url.pathname.startsWith('/guest') || url.searchParams.has('pair') || url.searchParams.has('token')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((hit) => {
          if (hit) return hit;
          if (e.request.mode === 'navigate') return caches.match('/');
          return new Response('Ngoại tuyến — không tải được tài nguyên', { status: 503 });
        }),
      ),
  );
});
