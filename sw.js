/* ==========================================================================
   拾光圣诞 · Service Worker
   - 让站点可“安装到桌面 / 主屏幕”，并在首次在线打开后离线可用
   - HTML 走网络优先（保证拿到最新版本），静态资源走 stale-while-revalidate
   - 同时兼容本地相对路径与 GitHub Pages 的 jsDelivr CDN 资源
   ========================================================================== */
'use strict';

var CACHE_NAME = 'shiguang-christmas-pwa-v1';
var SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-32.png'
];

function abs(p) {
  try { return new URL(p, self.location.href).href; } catch (e) { return p; }
}

function isCacheable(url) {
  return /^https?:/i.test(url);
}

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL.map(async function (p) {
      var url = abs(p);
      try {
        var res = await fetch(url, { cache: 'reload' });
        if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
      } catch (e) { /* 单个资源失败不影响安装 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      if (k.indexOf('shiguang-christmas-') === 0 && k !== CACHE_NAME) return caches.delete(k);
    }));
    if (self.registration && self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable(); } catch (e) {}
    }
    await self.clients.claim();
  })());
});

/* ---------- 网络优先的页面导航：离线时回退缓存的 index.html ---------- */
async function handleNavigate(request) {
  var cache = await caches.open(CACHE_NAME);
  try {
    var fresh = await fetch(request);
    if (fresh && fresh.ok) {
      try { await cache.put(abs('./index.html'), fresh.clone()); } catch (e) {}
      try { await cache.put(abs('./'), fresh.clone()); } catch (e) {}
    }
    return fresh;
  } catch (e) {
    var cached = await cache.match(abs('./index.html')) || await cache.match(abs('./'));
    if (cached) return cached;
    throw e;
  }
}

/* ---------- 静态资源：缓存优先 + 后台更新（stale-while-revalidate） ---------- */
async function staleWhileRevalidate(request) {
  var cache = await caches.open(CACHE_NAME);
  var cached = null;
  try { cached = await cache.match(request); } catch (e) {}
  var network = fetch(request).then(function (res) {
    if (res && (res.ok || res.type === 'opaque')) {
      cache.put(request, res.clone()).catch(function () {});
    }
    return res;
  }).catch(function () { return null; });
  if (cached) return cached;
  var res = await network;
  if (res) return res;
  throw new Error('offline and not cached');
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;
  var url = req.url || '';
  if (!isCacheable(url)) return;
  if (req.headers && req.headers.get('range')) return;

  // 页面导航
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigate(req));
    return;
  }

  var u;
  try { u = new URL(url); } catch (e) { return; }
  var sameOrigin = u.origin === self.location.origin;
  var isJsDelivr = /(^|\.)jsdelivr\.net$/i.test(u.hostname);
  if (!sameOrigin && !isJsDelivr) return;

  event.respondWith(staleWhileRevalidate(req));
});

/* ---------- 页面加载完成后把它实际用到的资源（含 jsDelivr 资源）写入缓存 ---------- */
self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'CACHE_URLS' && Array.isArray(data.urls)) {
    event.waitUntil((async function () {
      var cache = await caches.open(CACHE_NAME);
      var urls = data.urls.filter(function (u) { return typeof u === 'string' && isCacheable(u); });
      var uniq = Array.from(new Set(urls)).slice(0, 120);
      for (var i = 0; i < uniq.length; i++) {
        var url = uniq[i];
        try {
          if (await cache.match(url)) continue;
          var res = null;
          try {
            res = await fetch(url, { mode: 'cors', credentials: 'omit' });
          } catch (e1) {
            try { res = await fetch(url, { mode: 'no-cors', credentials: 'omit' }); } catch (e2) { res = null; }
          }
          if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
        } catch (e) { /* 忽略单个失败 */ }
      }
    })());
  }
});