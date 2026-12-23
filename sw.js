/* ==========================================================================
   拾光圣诞 · Service Worker
   - 让站点可“安装到桌面 / 主屏幕”，并在首次在线打开后离线可用
   - HTML 走网络优先（保证拿到最新版本），静态资源走 stale-while-revalidate
   - 同时兼容本地相对路径与 GitHub Pages 的 jsDelivr CDN 资源
   ========================================================================== */
'use strict';

var CACHE_NAME = 'shiguang-christmas-pwa-v8';
// 只预缓存最小同源壳（体积都很小）；图标、CDN 脚本、照片、字体等由页面加载后的 CACHE_URLS 批量缓存
var SHELL = [
  './',
  './index.html',
  './manifest.webmanifest'
];

function abs(p) {
  try { return new URL(p, self.location.href).href; } catch (e) { return p; }
}

function isCacheable(url) {
  return /^https?:/i.test(url);
}

async function fetchWithTimeout(url, opts, ms) {
  var ctrl = null, timer = 0;
  var options = Object.assign({}, opts || {});
  try {
    if (typeof AbortController === 'function') {
      ctrl = new AbortController();
      options.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 12000);
    }
  } catch (e) {}
  try {
    return await fetch(url, options);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL.map(async function (p) {
      var url = abs(p);
      try {
        var res = await fetchWithTimeout(url, { cache: 'reload' }, 12000);
        if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
      } catch (e) { /* 单个资源失败 / 超时不影响安装 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    // 是否是从旧版本升级（而不是首次安装）：升级时旧页面可能还停留在旧缓存版本
    var hadOld = keys.some(function (k) { return k.indexOf('shiguang-christmas-') === 0 && k !== CACHE_NAME; });
    await Promise.all(keys.map(function (k) {
      if (k.indexOf('shiguang-christmas-') === 0 && k !== CACHE_NAME) return caches.delete(k);
    }));
    if (self.registration && self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable(); } catch (e) {}
    }
    await self.clients.claim();
    // 旧版升级后：主动让还开着的旧页面重新导航一次，立刻加载新 index.html 与新资源，
    // 避免手机 PWA 一直停留在旧缓存（旧相框裁剪 / 旧手势逻辑）。首次安装没有旧缓存，不会额外刷新。
    if (hadOld) {
      try {
        var wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var i = 0; i < wins.length; i++) {
          try {
            var nav = wins[i].navigate(wins[i].url);
            if (nav && nav.catch) nav.catch(function () {});
          } catch (e) {}
        }
      } catch (e) {}
    }
  })());
});

/* ---------- 网络优先的页面导航：离线时回退缓存的 index.html ---------- */
async function handleNavigate(request) {
  var cache = await caches.open(CACHE_NAME);
  try {
    // 页面导航绕过浏览器 HTTP 缓存：部署新版本后，手机 PWA 一联网就能拿到新的 index.html，而不是旧缓存里的旧版页面
    var fresh = await fetch(request, { cache: 'no-store' });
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

function isImmutable(url) {
  // 固定提交的 jsDelivr 资源（CSS/JS/字体/缩略图）内容永不变，命中缓存后不必每次后台重下
  return /jsdelivr\.net\/gh\/[^/]+\/[^/@]+@[0-9a-f]{7,40}\//i.test(url);
}

/* ---------- 静态资源：缓存优先 + 后台更新（stale-while-revalidate） ---------- */
async function staleWhileRevalidate(request) {
  var cache = await caches.open(CACHE_NAME);
  var cached = null;
  try { cached = await cache.match(request); } catch (e) {}
  if (cached && isImmutable(request.url)) return cached;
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
var inflightCaching = {};

async function cacheOne(cache, url) {
  try {
    if (await cache.match(url)) return;
    if (inflightCaching[url]) return;
    inflightCaching[url] = true;
    try {
      var res = null;
      try {
        res = await fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, 20000);
      } catch (e1) {
        try {
          res = await fetchWithTimeout(url, { mode: 'no-cors', credentials: 'omit' }, 20000);
        } catch (e2) { res = null; }
      }
      if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
    } finally {
      delete inflightCaching[url];
    }
  } catch (e) { /* 忽略单个失败 */ }
}

async function cacheUrlsParallel(urls) {
  var cache = await caches.open(CACHE_NAME);
  var queue = urls.slice();
  var workers = [];
  // 并发 6 路（jsDelivr 支持 HTTP/2，几十个脚本 / 照片 / 字体通常几秒内缓存完）
  for (var i = 0; i < 6; i++) {
    workers.push((async function () {
      while (queue.length) {
        var next = queue.shift();
        if (next) await cacheOne(cache, next);
      }
    })());
  }
  await Promise.all(workers);
}

self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'CACHE_URLS' && Array.isArray(data.urls)) {
    event.waitUntil((async function () {
      var urls = data.urls.filter(function (u) { return typeof u === 'string' && isCacheable(u); });
      var uniq = Array.from(new Set(urls)).slice(0, 120);
      await cacheUrlsParallel(uniq);
    })());
  }
});