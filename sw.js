/* Scope-relative URLs allow the same files at / or /cosmic-hotline/. */
const PREFIX = 'cosmic-hotline-pwa:' + self.registration.scope + ':';
const CACHE = PREFIX + 'v003-pwa-2';
const url = relative => new URL(relative, self.registration.scope).href;
const HOME = url('./');
const INDEX = url('./index.html');
const ASSETS = [
  './index.html',
  './messages.json',
  './manifest.webmanifest',
  './xiaoyuanbao-qr.webp',
  './icons/cosmic-hotline-icon-192.png',
  './icons/cosmic-hotline-icon-512.png',
  './icons/cosmic-hotline-apple-180.png',
  './icons/cosmic-hotline-maskable-512.png'
].map(url);
const KNOWN = new Set(ASSETS);

// Never cache private-host sign-in pages, redirects, errors or unrelated responses.
async function valid(response, expected) {
  if (!response || !response.ok || response.redirected || response.type === 'opaque') return false;
  if (response.url && new URL(response.url).origin + new URL(response.url).pathname !== expected) return false;
  const type = (response.headers.get('Content-Type') || '').toLowerCase();
  if (expected === INDEX || expected === HOME) {
    if (!type.includes('text/html')) return false;
    const html = await response.clone().text();
    return html.includes('messages.json') && html.includes('cosmicSaved') && html.includes('manifest.webmanifest');
  }
  if (expected === url('./messages.json')) {
    try {
      const data = await response.clone().json();
      return typeof data.version === 'string' && Array.isArray(data.messages) &&
        data.messages.length > 0 && data.messages.every(m => typeof m === 'string' && m.trim());
    } catch { return false; }
  }
  if (expected.endsWith('.webmanifest')) {
    try {
      const manifest = await response.clone().json();
      return manifest.short_name === '宇宙来电' && manifest.display === 'standalone';
    } catch { return false; }
  }
  if (expected.endsWith('.png')) return type.includes('image/png');
  if (expected.endsWith('.webp')) return type.includes('image/webp');
  return false;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Validate all files first so incomplete installation cannot replace a working version.
    const replies = await Promise.all(ASSETS.map(async key => {
      const response = await fetch(new Request(key, {cache: 'reload', credentials: 'same-origin'}));
      if (!(await valid(response, key))) throw new Error('Cannot cache ' + key);
      return [key, response];
    }));
    await Promise.all(replies.map(([key, response]) => cache.put(key, response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys())
      .filter(key => key.startsWith(PREFIX) && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, key, isPage) {
  const cache = await caches.open(CACHE);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(request, {cache: 'no-cache', signal: controller.signal});
    if (await valid(response, isPage ? new URL(request.url).origin + new URL(request.url).pathname : key)) {
      try { await cache.put(key, response.clone()); } catch { /* Storage may be full. Online use still works. */ }
    } else if (key === url('./messages.json') && !response.redirected && response.status !== 401 && response.status !== 403) {
      // A broken or temporarily unavailable data release must not erase the last valid library.
      const previous = await cache.match(key);
      if (previous) return previous;
    }
    // A live sign-in or permission error must remain visible, not be masked by an old cache.
    return response;
  } catch {
    const cached = await cache.match(key);
    return cached || new Response('暂时无法连接，请联网后重新打开宇宙来电。', {
      status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}
    });
  } finally {
    clearTimeout(timer);
  }
}
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const target = new URL(request.url);
  if (target.origin !== self.location.origin) return;
  const key = target.origin + target.pathname;
  if (request.mode === 'navigate' && (key === HOME || key === INDEX)) {
    event.respondWith(networkFirst(request, INDEX, true));
  } else if (KNOWN.has(key)) {
    event.respondWith(networkFirst(request, key, false));
  }
});
