/* 拾光圣诞 · 界面与手势编排 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  // 与 CSS 手机断点保持一致：竖屏窄屏，或矮视口横屏手机（如 844×390）
  const isCompactViewport = () => window.innerWidth <= 820 || (window.innerHeight <= 500 && window.innerWidth <= 950);
  const isWeChat = () => /MicroMessenger/i.test(navigator.userAgent || '');

  const DEFAULT_PHOTOS = [
    'photos/opt/p01.webp', 'photos/opt/p02.webp', 'photos/opt/p03.webp', 'photos/opt/p04.webp', 'photos/opt/p05.webp', 'photos/opt/p06.webp',
    'photos/opt/p07.webp', 'photos/opt/p08.webp', 'photos/opt/p09.webp', 'photos/opt/p10.webp', 'photos/opt/p11.webp', 'photos/opt/p12.webp',
    'photos/opt/p13.webp', 'photos/opt/p14.webp', 'photos/opt/p15.webp', 'photos/opt/p16.webp', 'photos/opt/p17.webp', 'photos/opt/p18.webp'];

  // 相框样式（3 款节日主题）：松枝红果 / 红丝绒金铃 / 圣诞贺卡。
  // 内置 18 张每款各 6 张、相邻不重复；用户自己放入的照片按序号循环分配。
  const FRAME_STYLE_IDS = ['gold', 'aurora', 'polaroid'];
  const BUILTIN_FRAME_STYLES = [
    'gold', 'aurora', 'polaroid', 'gold', 'aurora', 'polaroid',
    'gold', 'aurora', 'polaroid', 'gold', 'aurora', 'polaroid',
    'gold', 'aurora', 'polaroid', 'gold', 'polaroid', 'aurora'
  ];
  const FRAME_CRESTS = { gold: 'assets/frame-pine-crest.svg', aurora: 'assets/frame-bell-crest.svg' };
  // 预加载相框冠饰与角饰：避免首次切到对应照片时装饰延迟出现，也确保 PWA 离线时四角与顶部装饰都完整
  [FRAME_CRESTS.gold, FRAME_CRESTS.aurora, 'assets/frame-pine-corner.svg', 'assets/frame-snowflake.svg'].forEach(src => {
    try { const im = new Image(); im.src = src; } catch (e) {}
  });
  function frameStyleFor(i, url) {
    const m = String(url || '').match(/(?:^|\/)p(\d{2})\.(?:webp|jpg)(?:[?#]|$)/i);
    const n = m ? parseInt(m[1], 10) : 0;
    if (n >= 1 && n <= BUILTIN_FRAME_STYLES.length) return BUILTIN_FRAME_STYLES[n - 1];
    const len = FRAME_STYLE_IDS.length;
    return FRAME_STYLE_IDS[(((i | 0) % len) + len) % len];
  }

  let photos = DEFAULT_PHOTOS.slice();
  function builtinPhotoId(url) {
    const m = String(url || '').match(/^photos\/opt\/([^/?#]+)\.webp(?:\?.*)?$/i);
    return m ? m[1] : '';
  }
  // 内置照片按用途取图：
  // - 列表缩略图 thumb：photos/thumb/pNN.webp（~8KB，秒开）
  // - 回忆相框 full：photos/opt/pNN.webp 原图比例高清；镜像不可用时回退 photos/pNN.jpg
  // GitHub Pages 走 testingcf / gcore 镜像（cdn.jsdelivr 对 webp 会 301 到国内常连不上的 raw.githubusercontent）
  function photoDisplayCandidates(url, variant) {
    if (!url || /^(blob:|data:)/i.test(url)) return [url];
    const id = builtinPhotoId(url);
    const paths = [];
    if (id) {
      if (variant === 'thumb') paths.push('photos/thumb/' + id + '.webp');
      paths.push('photos/opt/' + id + '.webp', 'photos/' + id + '.jpg');
    } else {
      paths.push(url);
    }
    const out = [];
    const add = u => { if (u && out.indexOf(u) < 0) out.push(u); };
    if (window.AssetNet && AssetNet.candidates) {
      paths.forEach(p => AssetNet.candidates('photos', p).forEach(add));
    } else {
      paths.forEach(p => {
        try { add(new URL(p, location.href).href); } catch (e) { add(p); }
      });
    }
    return out;
  }
  function setPhotoImg(img, url, variant) {
    const cands = photoDisplayCandidates(url, variant);
    if (window.AssetNet && AssetNet.loadImage) {
      AssetNet.loadImage(cands, {
        hedgeMs: variant === 'thumb' ? 700 : 1500,
        timeoutMs: variant === 'thumb' ? 8000 : 15000
      }).then(found => {
        if (found) img.src = found.src;
        else if (cands[0]) img.src = cands[0];
      });
      return;
    }
    let i = 0;
    const next = () => { if (i >= cands.length) return; img.src = cands[i++]; };
    img.onerror = () => { if (i < cands.length) next(); };
    next();
  }
  const MAX_ORBS = 40; // 与引擎 setPhotos 上限一致：最多 40 张照片挂上树
  let objectURLs = [];
  let settings = null;
  let settingsVisible = true;
  let handStarted = false;
  let handTip = '';
  let lastMoveHint = 0;
  let clearArmedAt = 0;

  const DEFAULTS = {
    camScale: 135, orbs: DEFAULT_PHOTOS.length, orn: 450, color: '随光',
    tree: 125, neb: 141, halo: 113, twinkle: 98,
    shadow: true, fire: true, ice: true, ornament: true, photoGlow: true, bells: true
  };

  /* ---------- 设置自动记忆（本机 localStorage） ---------- */
  const SETTINGS_KEY = 'xmas.settings.v1';
  const COLOR_OPTS = ['随光', '暗绿', '暖金', '冰蓝'];
  function loadSettings() {
    const out = Object.assign({}, DEFAULTS);
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return out;
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return out;
      const num = (k, lo, hi) => { const v = +o[k]; if (Number.isFinite(v)) out[k] = Math.max(lo, Math.min(hi, v)); };
      num('camScale', 90, 180); num('orbs', 0, MAX_ORBS); num('orn', 0, 1500);
      num('tree', 60, 180); num('neb', 0, 200); num('halo', 0, 200); num('twinkle', 0, 200);
      if (COLOR_OPTS.includes(o.color)) out.color = o.color;
      ['shadow', 'fire', 'ice', 'ornament', 'photoGlow', 'bells'].forEach(k => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
      // 内置照片从 15 张升级为 18 张：旧存档里没动过的默认挂载数 15 自动提升为 18（只迁移一次，之后仍尊重用户手动设置）
      if (out.orbs === 15 && DEFAULT_PHOTOS.length > 15) {
        try {
          if (!localStorage.getItem('xmas.orbs18.migrated')) {
            out.orbs = Math.min(DEFAULT_PHOTOS.length, MAX_ORBS);
            localStorage.setItem('xmas.orbs18.migrated', '1');
          }
        } catch (e) { out.orbs = Math.min(DEFAULT_PHOTOS.length, MAX_ORBS); }
      }
    } catch (e) {}
    return out;
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      localStorage.setItem('xmas.orbs18.migrated', '1');   // 用户主动保存过设置后，不再触发旧 15 张自动迁移
    } catch (e) {}
  }

  /* ---------- 本机回忆库：放入的照片存进浏览器 IndexedDB，刷新 / 重开不丢失 ---------- */
  const PHOTO_DB = 'xmas-memories', PHOTO_STORE = 'photos';
  let photoDBPromise = null, photoStoreReady = false;
  let customPhotoIdByUrl = new Map();
  function photoDB() {
    if (photoDBPromise) return photoDBPromise;
    photoDBPromise = new Promise(resolve => {
      let done = false, timer = 0;
      const fin = v => { if (!done) { done = true; if (timer) clearTimeout(timer); resolve(v); } };
      // 部分手机浏览器（无痕模式 / 内置 WebView）里 indexedDB.open 可能既不成功也不报错：超时按不可用继续启动；
      // 给正常设备留足 3.5s，避免低端机 / 首屏渲染繁忙时误判为不可用而读不到已保存照片
      timer = setTimeout(() => fin(null), 3500);
      try {
        if (!window.indexedDB) return fin(null);
        const req = indexedDB.open(PHOTO_DB, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(PHOTO_STORE)) db.createObjectStore(PHOTO_STORE, { keyPath: 'id', autoIncrement: true });
        };
        req.onsuccess = () => fin(req.result);
        req.onerror = () => fin(null);
        req.onblocked = () => fin(null);
      } catch (e) { fin(null); }
    });
    return photoDBPromise;
  }
  function loadStoredPhotos() {
    return photoDB().then(db => new Promise(resolve => {
      if (!db) return resolve([]);
      let done = false, timer = 0;
      const fin = list => { if (!done) { done = true; clearTimeout(timer); resolve(list); } };
      timer = setTimeout(() => fin([]), 8000);
      try {
        const req = db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).getAll();
        req.onsuccess = () => {
          // 8 秒超时已返回空列表时，晚到的结果不能再创建 objectURL（否则这些 blob URL 永远不会被释放）
          if (done) return;
          const rows = (req.result || []).filter(r => r && r.blob).sort((a, b) => b.id - a.id);
          fin(rows.map(r => ({ id: r.id, url: URL.createObjectURL(r.blob) })));
        };
        req.onerror = () => fin([]);
      } catch (e) { fin([]); }
    }));
  }
  function storePhotos(files) {
    return photoDB().then(db => new Promise(resolve => {
      if (!db) return resolve([]);
      try {
        const tx = db.transaction(PHOTO_STORE, 'readwrite');
        const st = tx.objectStore(PHOTO_STORE);
        const ids = new Array(files.length);
        // 倒序写入：自增 id 最大的就是本批第一张，重载按 id 倒序即保持原顺序；
        // 回调按各自 index 回填，保证 ids[k] 一定对应 urls[k]（不依赖请求回调顺序）
        for (let i = files.length - 1; i >= 0; i--) {
          const idx = i;
          const req = st.add({ blob: files[i], name: files[i].name || '', addedAt: Date.now() });
          req.onsuccess = () => { ids[idx] = req.result; };
        }
        tx.oncomplete = () => resolve(ids);
        tx.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch (e) { resolve([]); }
    }));
  }
  function clearStoredPhotos() {
    return photoDB().then(db => new Promise(resolve => {
      if (!db) return resolve(false);
      try {
        const tx = db.transaction(PHOTO_STORE, 'readwrite');
        tx.objectStore(PHOTO_STORE).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) { resolve(false); }
    }));
  }
  const isBlobUrl = u => typeof u === 'string' && u.startsWith('blob:');
  const customCount = () => photos.filter(isBlobUrl).length;
  // 照片还在写入本机存档时就被用户移除 / 清空：等写入完成拿到 id 后立刻补删，避免刷新后又“复活”
  const removedPhotoUrls = new Set();

  function toast(msg) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove('on'), 2200);
  }

  function fillRange(el) {
    const min = +el.min || 0, max = +el.max || 100, v = +el.value;
    el.style.setProperty('--p', ((v - min) / (max - min) * 100).toFixed(1) + '%');
  }

  function renderPhotoList() {
    const list = $('#photoList');
    if (list) {
      list.innerHTML = '<div class="plHead"><span>已导入照片列表</span><button type="button" class="plClear" id="btnClearCustom">清空我放入的</button></div>';
      const clr = list.querySelector('#btnClearCustom');
      clearArmedAt = 0;
      if (clr) {
        if (customCount()) {
          clr.addEventListener('click', e => {
            e.stopPropagation();
            const now = performance.now();
            if (now - clearArmedAt < 3500) { clearArmedAt = 0; clearTimeout(clr._t); clearCustomPhotos(); return; }
            clearArmedAt = now;
            clr.textContent = '再点一次确认清空';
            clr.classList.add('armed');
            clearTimeout(clr._t);
            clr._t = setTimeout(() => { if (clr.isConnected) { clr.textContent = '清空我放入的'; clr.classList.remove('armed'); clearArmedAt = 0; } }, 3500);
          });
        } else clr.style.display = 'none';
      }
      photos.forEach((url, i) => {
        const row = document.createElement('div'); row.className = 'plRow';
        row.innerHTML = '<img alt=""><span>第' + (i + 1) + '张</span><b>查看</b>';
        setPhotoImg(row.querySelector('img'), url, 'thumb');
        if (isBlobUrl(url)) {
          const cid = customPhotoIdByUrl.get(url);
          const del = document.createElement('button');
          del.type = 'button'; del.className = 'plDel'; del.textContent = '✕'; del.title = '移除这张照片'; del.setAttribute('aria-label', '移除这张照片');
          del.addEventListener('click', e => { e.stopPropagation(); del.disabled = true; removeCustomPhoto(url, cid); });
          row.appendChild(del);
        }
        row.addEventListener('click', () => openFrame(i));
        list.appendChild(row);
      });
    }
  }

  async function deleteStoredPhoto(id) {
    if (id == null) return true;
    const db = await photoDB(); if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(PHOTO_STORE, 'readwrite');
        tx.objectStore(PHOTO_STORE).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }

  async function removeCustomPhoto(url, id) {
    const i = photos.indexOf(url); if (i < 0) return;
    removedPhotoUrls.add(url);
    if (frameOpen()) closeFrame();
    photos.splice(i, 1);
    customPhotoIdByUrl.delete(url);
    objectURLs = objectURLs.filter(u => u !== url);
    try { URL.revokeObjectURL(url); } catch (e) {}
    const okDb = !photoStoreReady || id == null ? true : await deleteStoredPhoto(id);
    settings.orbs = Math.min(settings.orbs, photos.length, MAX_ORBS);
    renderPhotoList();
    await Engine.setPhotos(photos);
    Engine.applySettings(settings);
    syncControls(); saveSettings();
    toast(okDb ? '已移除这张照片' : '已从当前画面移除（本机存档未更新，刷新后可能恢复）');
  }

  async function clearCustomPhotos() {
    if (!customCount()) return;
    // 先快照要清理的这一批照片：等待清空存档期间用户可能又放进新照片，不能把新照片一起误删 / 误 revoke
    const targetUrls = photos.filter(isBlobUrl);
    const targetSet = new Set(targetUrls);
    if (!targetUrls.length) return;
    if (frameOpen()) closeFrame();
    const okDb = await clearStoredPhotos();
    targetUrls.forEach(u => {
      if (removedPhotoUrls.has(u)) return;
      removedPhotoUrls.add(u);
      customPhotoIdByUrl.delete(u);
      try { URL.revokeObjectURL(u); } catch (e) {}
    });
    objectURLs = objectURLs.filter(u => !targetSet.has(u));
    photos = photos.filter(u => !targetSet.has(u));
    settings.orbs = Math.min(settings.orbs, photos.length, MAX_ORBS);
    renderPhotoList();
    await Engine.setPhotos(photos);
    Engine.applySettings(settings);
    syncControls(); saveSettings();
    toast(okDb || !photoStoreReady ? '已清空我放入的照片' : '已从当前画面移除（本机存档未清掉，刷新后可能恢复）');
  }

  function scaleUI() {
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    // 下限放宽到 .30：窄屏/小窗不再把 16:9 UI 抬到 0.68 导致左右被裁切（≤820px 由 CSS 改为真实视口布局）
    document.documentElement.style.setProperty('--uiScale', Math.max(.30, Math.min(2.2, s)).toFixed(4));
  }
  scaleUI();
  window.addEventListener('resize', scaleUI);

  let frameIdx = -1, frameToken = 0, activeImg = null, activeUrl = '', frameOpenedAt = -1e9, frameClosedAt = -1e9;
  let frameCloseArmed = true, lastHandG = '', handLostAt = 0;
  // OK 开框的「松开即放下」状态：开框后必须等手离开 OK 姿态（带 160ms 防抖）才放下，避免开框瞬间就掉
  let frameOkAutoClose = false, okHeld = false, okReleaseTimer = 0, okReleaseDelay = 0, okReleaseGesture = '';
  function cancelOkRelease() { if (okReleaseTimer) { clearTimeout(okReleaseTimer); okReleaseTimer = 0; } okReleaseDelay = 0; okReleaseGesture = ''; }
  function scheduleOkRelease(delay, gesture) {
    if (!frameOkAutoClose || !okHeld) return;
    delay = delay == null ? 160 : delay;
    gesture = gesture || '';
    // 换了一个手势就重新计时（如 ✌️ 改成 🖐），同一手势持续保持期间不重复排定时器
    if (okReleaseTimer) {
      if (okReleaseDelay === delay && okReleaseGesture === gesture) return;
      clearTimeout(okReleaseTimer); okReleaseTimer = 0;
    }
    okReleaseDelay = delay; okReleaseGesture = gesture;
    okReleaseTimer = setTimeout(() => {
      okReleaseTimer = 0; okReleaseDelay = 0; okReleaseGesture = '';
      if (frameOpen() && frameOkAutoClose && okHeld && lastHandG !== 'ok' && lastHandG !== 'pinch') lowerFrame('👌 松开手 · 照片已放下');
    }, delay);
  }

  // 切换相框样式：只改 data-frame-style + 冠饰/铭牌内容，尺寸仍由 layoutFrame 按原图比例决定
  let currentFrameStyle = 'gold';
  function setFrameStyle(style) {
    if (!FRAME_STYLE_IDS.includes(style)) style = 'gold';
    const modal = $('#frameModal'), frame = $('#fmFrame');
    if (modal) modal.dataset.frameStyle = style;
    if (frame) frame.dataset.frameStyle = style;
    const crest = $('#fmCrest');
    if (crest) {
      const src = FRAME_CRESTS[style];
      if (src) {
        if (crest.getAttribute('src') !== src) crest.setAttribute('src', src);
        crest.style.display = '';
      } else {
        crest.style.display = 'none';
      }
    }
    const txt = $('#fmBannerTxt');
    if (txt) txt.textContent = style === 'polaroid' ? 'Merry Christmas' : 'MERRY CHRISTMAS';
    currentFrameStyle = style;
    return style;
  }

  function layoutFrame(img) {
    img = img || activeImg || $('#fmImg');
    const frame = $('#fmFrame');
    if (!img.naturalWidth) {
      // 图片加载失败 / 尚未解码时的保底尺寸，避免画框缩成一个小方块
      if (isCompactViewport()) {
        frame.style.width = '280px';
        frame.style.height = Math.max(140, Math.min(360, window.innerHeight * 0.52)) + 'px';
      }
      else { frame.style.width = '500px'; frame.style.height = '500px'; }
      return;
    }
    // 保持原图原始横竖比例：竖图、横图、超宽 / 超长图都完整显示，不再为了填满方框而裁掉边缘
    let ar = img.naturalWidth / img.naturalHeight;
    if (!isFinite(ar) || ar <= 0) ar = 1;
    let maxW = 720, maxH = 500;
    if (isCompactViewport()) {
      // 手机（含横屏手机）：相框不缩放，按真实像素留出边距与两侧按钮空间
      maxW = Math.max(180, Math.min(350, window.innerWidth - 64));
      maxH = Math.max(140, Math.min(430, window.innerHeight * 0.52));
    }
    let w = maxW, h = w / ar;
    if (h > maxH) { h = maxH; w = h * ar; }
    frame.style.width = w + 'px'; frame.style.height = h + 'px';
  }

  function updateFrameCount() {
    const el = $('#fmCount');
    if (el) el.textContent = (frameIdx + 1) + ' / ' + photos.length + ' · ';
  }

  // 回忆相框原图预热：取照片 / 打开相框时立即开始加载，命中后复用同一个 Promise
  const frameWarm = new Map();
  function warmFramePhoto(url) {
    if (!url) return Promise.resolve(null);
    if (frameWarm.has(url)) return frameWarm.get(url);
    const cands = photoDisplayCandidates(url, 'full');
    const loader = window.AssetNet && AssetNet.loadImage;
    const p = loader
      ? AssetNet.loadImage(cands, { hedgeMs: 1600, timeoutMs: 20000 })
      : Promise.resolve(null);
    frameWarm.set(url, p);
    p.then(img => { if (!img) frameWarm.delete(url); });
    return p;
  }

  // 首屏稳定后低优先级把 18 张高清原图逐张预热（不跟手势模型抢带宽；切到后台自动暂停；省流量模式跳过）
  let frameWarmBooted = false, frameWarmTimer = 0;
  function startFrameWarmQueue() {
    if (frameWarmBooted) return;
    frameWarmBooted = true;
    const conn = navigator.connection || {};
    if (conn.saveData) return;
    let qi = 0;
    const step = () => {
      if (document.hidden) { frameWarmTimer = setTimeout(step, 6000); return; }
      const hs = window.HandTracker && HandTracker.S;
      if (hs && hs.modelState === 'loading') { frameWarmTimer = setTimeout(step, 1600); return; }
      if (!photos.length) return;
      const u = photos[qi % photos.length];
      if (builtinPhotoId(u)) warmFramePhoto(u);
      qi++;
      if (qi < photos.length) frameWarmTimer = setTimeout(step, 850);
    };
    frameWarmTimer = setTimeout(step, 5000);
  }

  function openFrame(i, source) {
    const url = photos[i]; if (!url) return;
    const modal = $('#frameModal');
    const frame = $('#fmFrame');
    const style = frameStyleFor(i, url);
    const wasOpen = !modal.classList.contains('hidden');
    // 已经在看同一张：不重复触发一次淡入淡出
    if (wasOpen && i === frameIdx && activeUrl === url) return;
    const dir = frameIdx < 0 ? 0 : (i > frameIdx ? 1 : -1);
    frameIdx = i;
    activeUrl = url;
    updateFrameCount();
    if (!wasOpen) {
      frameOpenedAt = performance.now();
      // 用 OK / 捏合手势开框时，先"解除武装"：必须松开手（离开 OK/捏合 姿态）才允许其它放下手势
      frameCloseArmed = !(lastHandG === 'ok' || lastHandG === 'pinch');
      // 只有 OK 开框进入「松开即自动放下」；鼠标点击/键盘开框不走这个逻辑
      frameOkAutoClose = source === 'ok';
      okHeld = frameOkAutoClose;
      cancelOkRelease();
      // 流星飞行途中手就已经松开 OK（比较常见）：开框时不能永远停在待命状态。
      // 照片照常弹出并停留约 0.7 秒，再自动放下；期间重新比 OK / ✌️ / 🖐 都会接管，不会误收。
      if (frameOkAutoClose && lastHandG !== 'ok' && lastHandG !== 'pinch') scheduleOkRelease(700, 'opened-released');
      clearFmHot();
    }
    XmasAudio.chime(true);

    // 双图层交叉滑动：优先高清原图；若大图 240ms 内还没到（网络慢），先用已缓存的 320px 小图立即开框，
    // 高清图到达后原地无闪烁替换。既不会点完 OK 干等好几秒，也保证看到的是原图高清。
    const token = ++frameToken;
    const a = $('#fmImg'), b = $('#fmImg2');
    const cur = activeImg || a;
    const nxt = cur === a ? b : a;
    let applied = false, revealedAt = 0;
    const reveal = img => {
      if (applied || token !== frameToken) return;
      applied = true;
      revealedAt = performance.now();
      // 不同照片不同相框：在真正亮出这张照片时切换画框样式（切图时同步触发，颜色/留白平滑过渡）
      setFrameStyle(style);
      // 首次打开：等图片解码完成再显示相框并弹出，避免大图解码期间先闪出一个空的小画框
      if (!wasOpen) {
        modal.classList.remove('hidden');
        // 照片真正亮出来才开始算「刚打开」保护时间
        frameOpenedAt = performance.now();
        frameCloseArmed = !(lastHandG === 'ok' || lastHandG === 'pinch');
        // 预加载期间手才松开 OK 的情况：等照片真正亮出来后再给 0.7 秒停留，然后自动放下
        if (frameOkAutoClose && okHeld && lastHandG !== 'ok' && lastHandG !== 'pinch') {
          cancelOkRelease();
          scheduleOkRelease(700, 'shown-released');
        }
        frame.classList.remove('fmPop');
        void frame.offsetWidth;
        frame.classList.add('fmPop');
      }
      nxt.src = (img && img.src) ? img.src : url;
      layoutFrame(img && img.naturalWidth ? img : nxt);
      nxt.classList.remove('fmOutLeft', 'fmOutRight', 'fmInLeft', 'fmInRight');
      const slide = wasOpen && dir !== 0;
      if (slide) {
        // 切图时沿金属画框打一圈很轻的流光，给切换一个明确的视觉落点
        frame.classList.remove('fmSwitch');
        void frame.offsetWidth;
        frame.classList.add('fmSwitch');
        clearTimeout(frame._swTimer);
        frame._swTimer = setTimeout(() => frame.classList.remove('fmSwitch'), 680);
        cur.classList.add('show');
        cur.classList.remove('fmInLeft', 'fmInRight');
        cur.classList.add(dir < 0 ? 'fmOutRight' : 'fmOutLeft');
      } else {
        // 首次打开 / 关闭后再打开：旧图立即隐藏，避免相框弹开瞬间先闪出上一张照片
        cur.classList.remove('show', 'fmInLeft', 'fmInRight', 'fmOutLeft', 'fmOutRight');
      }
      nxt.classList.add(slide ? (dir > 0 ? 'fmInRight' : 'fmInLeft') : 'fmInRight');
      // 首次打开时同时挂上 show：淡入动画结束后不会在 320–330ms 之间出现一帧空黑
      if (!wasOpen) nxt.classList.add('show');
      activeImg = nxt;
      setTimeout(() => {
        if (token !== frameToken) return;
        nxt.classList.remove('fmInRight', 'fmInLeft');
        nxt.classList.add('show');
        cur.classList.remove('fmOutLeft', 'fmOutRight', 'show');
      }, 330);
    };
    const upgradeToFull = fullImg => {
      if (!fullImg || token !== frameToken || !applied) return;
      const target = activeImg;
      if (!target) return;
      // 已经显示同一张高清图就不动，避免重复解码闪烁
      if (target.src === fullImg.src && target.naturalWidth >= fullImg.naturalWidth) return;
      target.src = fullImg.src;
      target.classList.add('show');
      layoutFrame(fullImg);
    };

    const fullP = warmFramePhoto(url);
    const tinyCands = builtinPhotoId(url) ? photoDisplayCandidates(url, 'thumb') : null;
    const tinyP = (tinyCands && window.AssetNet && AssetNet.loadImage)
      ? AssetNet.loadImage(tinyCands, { hedgeMs: 800, timeoutMs: 5000 })
      : Promise.resolve(null);
    let firstTimer = 0, failSafe = 0;
    if (tinyCands) {
      // 给已经缓存的高清原图 240ms 优先窗口；否则立即亮出小图，高清随后无缝替换
      firstTimer = setTimeout(() => {
        if (applied || token !== frameToken) return;
        tinyP.then(t => { if (!applied && token === frameToken && t) reveal(t); });
      }, 240);
      failSafe = setTimeout(() => {
        if (applied || token !== frameToken) return;
        if (window.AssetNet && AssetNet.loadImage) AssetNet.loadImage(tinyCands, { hedgeMs: 500, timeoutMs: 4000 }).then(t => {
          if (!applied && token === frameToken) reveal(t || null);
        });
      }, 2600);
    } else {
      failSafe = setTimeout(() => { if (!applied && token === frameToken) reveal(null); }, 2600);
    }
    fullP.then(fullImg => {
      if (token !== frameToken) return;
      if (fullImg) {
        if (!applied) { clearTimeout(firstTimer); clearTimeout(failSafe); reveal(fullImg); }
        else upgradeToFull(fullImg);
      } else if (!applied) {
        tinyP.then(t => {
          if (!applied && token === frameToken) { clearTimeout(firstTimer); clearTimeout(failSafe); reveal(t || null); }
        });
      }
    });
  }
  function stepFrame(d) {
    if (!frameOpen() || !photos.length) return;
    if (photos.length <= 1) { toast('只有一张照片 · 点「+ 放入我的照片」添加更多'); return; }
    // 用按钮 / 键盘 / 滑动主动翻看照片：与手势换图一致，退出「OK 松开即自动放下」，避免翻到一半照片自己收起
    if (frameOkAutoClose || okHeld || okReleaseTimer) {
      frameOkAutoClose = false; okHeld = false; cancelOkRelease();
    }
    const n = photos.length;
    openFrame(((frameIdx + d) % n + n) % n);
  }
  function frameOpen() { return !$('#frameModal').classList.contains('hidden'); }
  // 刚打开照片的 1.2 秒内，OK / 捏合的「尾段」不算"再比一次放下"：
  // 比 OK 时总是先把拇指食指捏到一起，捏合瞬间开框后 320ms 的 OK 保持触发不能反过来把照片关掉
  function frameJustOpened() { return performance.now() - frameOpenedAt < 1200; }
  function clearFmHot() {
    $$('#fmGest span').forEach(s => { s.classList.remove('hot'); clearTimeout(s._tm); });
  }
  function pulseFm(name) {
    const el = document.querySelector('#fmGest [data-g="' + name + '"]');
    if (!el) return;
    el.classList.remove('hot'); void el.offsetWidth; el.classList.add('hot');
    clearTimeout(el._tm); el._tm = setTimeout(() => el.classList.remove('hot'), 760);
  }
  // 相框打开时的手势：换照片（±1） / 放下照片
  function switchFrameByHand(d) {
    if (!frameOpen()) return;
    if (photos.length <= 1) { toast('只有一张照片 · 点「+ 放入我的照片」添加更多'); return; }
    // 用户已经用换图手势主动浏览：退出「OK 松开即自动放下」，否则换完 0.7 秒照片又会被自动收起；
    // 之后仍可用 ✊ / 再比一次 OK 后松开 / 点空白处放下照片，也可继续用 🖐 换上一张或 ✌️ 换下一张
    if (frameOkAutoClose || okHeld || okReleaseTimer) {
      frameOkAutoClose = false; okHeld = false; cancelOkRelease();
    }
    stepFrame(d);
    pulseFm(d > 0 ? 'next' : 'prev');
  }
  function lowerFrame(msg) {
    if (!frameOpen()) return;
    closeFrame();
    if (window.XmasAudio) XmasAudio.chime(false);
    toast(msg);
  }
  function closeFrame() {
    const modal = $('#frameModal');
    if (!modal) return;
    const frame = $('#fmFrame');
    if (frame) { clearTimeout(frame._swTimer); frame.classList.remove('fmSwitch'); }
    frameToken++;   // 取消还在预加载中的切图 / 首次开框，避免关闭后又被延迟弹出
    cancelOkRelease();
    frameOkAutoClose = false; okHeld = false;
    frameClosedAt = performance.now();
    modal.classList.add('hidden');
    frameIdx = -1;
    activeUrl = '';
    clearFmHot();
  }
  const relayoutFrame = () => { if (frameOpen()) layoutFrame(); };
  window.addEventListener('resize', relayoutFrame);
  window.addEventListener('orientationchange', () => setTimeout(relayoutFrame, 250));
  // 根元素尺寸变化（横竖屏切换 / 响应式断点）时也重排相框，不依赖单一 resize 事件
  if (window.ResizeObserver) { try { new ResizeObserver(relayoutFrame).observe(document.documentElement); } catch (e) {} }

  /* ---------- 手势随机取照片：从被选中的照片星球飞出一道流星到画面中央 ---------- */
  let meteor = null, meteorRaf = 0, meteorTimer = 0, meteorSeq = 0;
  function meteorCanvas() { return $('#meteorLayer'); }
  function sizeMeteorCanvas() {
    const cv = meteorCanvas(); if (!cv) return null;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const c = cv.getContext('2d'); if (!c) return null;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return c;
  }
  function cancelMeteor() {
    meteorSeq++;
    if (meteorRaf) cancelAnimationFrame(meteorRaf);
    if (meteorTimer) clearTimeout(meteorTimer);
    meteorRaf = 0; meteorTimer = 0; meteor = null;
    const cv = meteorCanvas();
    if (cv) {
      cv.classList.remove('on');
      const c = cv.getContext('2d');
      if (c) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); }
    }
  }
  function playMeteorPick(i, src, onArrive) {
    if (meteor && meteor.phase === 'fly') return false;
    const cv = meteorCanvas();
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!cv || reduce || !src || !isFinite(src.x) || !isFinite(src.y)) {
      if (Engine.flareOrb) Engine.flareOrb(i);
      try { onArrive(); } catch (e) { console.warn(e); }
      return true;
    }
    cancelMeteor();
    const token = ++meteorSeq;
    const W = window.innerWidth, Hh = window.innerHeight;
    // 起点夹在视口边缘内：照片星球刚好在画面外也能看见流星从哪个方向飞来
    const sx = Math.min(W - 16, Math.max(16, src.x)), sy = Math.min(Hh - 16, Math.max(16, src.y));
    const ex = W * .5, ey = Hh * .5;
    const dx = ex - sx, dy = ey - sy;
    const len = Math.hypot(dx, dy) || 1;
    const bend = (Math.random() < .5 ? 1 : -1) * Math.min(120, Math.max(34, len * .15));
    const cx = (sx + ex) / 2 + (-dy / len) * bend;
    const cy = (sy + ey) / 2 + (dx / len) * bend;
    const bez = u => {
      const m = 1 - u;
      return { x: m * m * sx + 2 * m * u * cx + u * u * ex, y: m * m * sy + 2 * m * u * cy + u * u * ey };
    };
    const DUR = 470, ARRIVE = 420;
    const sparks = [];
    let arrived = false, arrivedAt = 0, lastPush = -100;
    const start = performance.now();
    sizeMeteorCanvas();
    cv.classList.add('on');
    meteor = { phase: 'fly', token, src: { x: sx, y: sy }, dst: { x: ex, y: ey } };
    const emit = (x, y, count, burst) => {
      const back = Math.atan2(-dy, -dx);
      for (let k = 0; k < count; k++) {
        const a = burst ? Math.random() * Math.PI * 2 : back + (Math.random() - .5) * 1.45;
        const sp = burst ? 55 + Math.random() * 250 : 16 + Math.random() * 78;
        sparks.push({
          x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          age: 0, life: burst ? .42 + Math.random() * .46 : .26 + Math.random() * .42,
          size: burst ? 1.1 + Math.random() * 2.4 : .8 + Math.random() * 1.7,
          warm: Math.random() < .72
        });
      }
    };
    const arrive = () => {
      if (arrived || token !== meteorSeq) return;
      arrived = true; arrivedAt = performance.now();
      if (meteor) meteor.phase = 'burst';
      if (meteorTimer) { clearTimeout(meteorTimer); meteorTimer = 0; }
      emit(ex, ey, 34, true);
      try { onArrive(); } catch (e) { console.warn(e); }
    };
    // 用独立定时器保证按时开框：低帧率 / 后台节流也不会让相框迟迟不弹
    meteorTimer = setTimeout(arrive, ARRIVE);
    let prevT = 0;
    const frame = now => {
      if (token !== meteorSeq) return;
      const c = sizeMeteorCanvas(); if (!c) return;
      if (!prevT) prevT = now;
      const dt = Math.min(.05, Math.max(.001, (now - prevT) / 1000)); prevT = now;
      const elapsed = now - start;
      c.clearRect(0, 0, W, Hh);
      c.save();
      c.globalCompositeOperation = 'lighter';
      const t = Math.min(1, elapsed / DUR);
      const eT = t * (2 - t);
      if (t < 1 && !arrived) {
        // 起点光环：明确标出这张回忆是从哪颗照片星球被取出的
        const sr = 10 + elapsed * .12;
        const sa = Math.max(0, .55 - elapsed / 520);
        if (sa > 0) {
          c.save();
          c.shadowColor = 'rgba(255,205,120,.95)'; c.shadowBlur = 14;
          c.strokeStyle = 'rgba(255,226,160,' + sa + ')';
          c.lineWidth = 2.2;
          c.beginPath(); c.arc(sx, sy, sr, 0, 7); c.stroke();
          c.strokeStyle = 'rgba(255,246,220,' + (sa * .72) + ')';
          c.beginPath(); c.arc(sx, sy, sr * .62, 0, 7); c.stroke();
          c.restore();
        }
        const head = bez(eT);
        // 拖尾点列（从流星头往回取一段贝塞尔曲线）：短路径拖尾几乎拉满整段，长路径保持约 280px 的修长尾迹
        const N = 24, pathLen = Math.max(1, len * 1.06);
        const span = Math.min(.84, Math.max(.34, 280 / pathLen));
        const pts = [];
        for (let k = 0; k <= N; k++) pts.push(bez(Math.max(0, eT - (k / N) * span)));
        // 外圈柔光
        c.save();
        c.strokeStyle = 'rgba(255,186,88,.17)';
        c.lineWidth = 13; c.lineCap = 'round'; c.lineJoin = 'round';
        c.shadowColor = 'rgba(255,196,104,.95)'; c.shadowBlur = 22;
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k <= N; k++) c.lineTo(pts[k].x, pts[k].y);
        c.stroke();
        c.restore();
        // 内芯：越靠近流星头越亮越粗
        for (let k = 0; k < N; k++) {
          const f = 1 - k / N;
          const p0 = pts[k], p1 = pts[k + 1];
          c.strokeStyle = 'rgba(255,' + Math.round(218 + 32 * f) + ',' + Math.round(142 + 96 * f) + ',' + (.1 + f * .72) + ')';
          c.lineWidth = .7 + f * 4.8; c.lineCap = 'round';
          c.beginPath(); c.moveTo(p0.x, p0.y); c.lineTo(p1.x, p1.y); c.stroke();
        }
        // 一道更白的细芯
        c.strokeStyle = 'rgba(255,252,238,.9)'; c.lineWidth = 1.3;
        c.beginPath(); c.moveTo(pts[0].x, pts[0].y); c.lineTo(pts[2].x, pts[2].y); c.stroke();
        // 流星头辉光
        const g = c.createRadialGradient(head.x, head.y, 0, head.x, head.y, 32);
        g.addColorStop(0, 'rgba(255,255,246,1)');
        g.addColorStop(.2, 'rgba(255,236,186,.92)');
        g.addColorStop(.52, 'rgba(255,190,92,.32)');
        g.addColorStop(1, 'rgba(255,172,62,0)');
        c.fillStyle = g; c.beginPath(); c.arc(head.x, head.y, 32, 0, 7); c.fill();
        // 星芒头（会轻轻旋转）
        c.save();
        c.translate(head.x, head.y); c.rotate(elapsed * .0022);
        c.fillStyle = 'rgba(255,253,242,.98)';
        c.beginPath();
        for (let k = 0; k < 8; k++) {
          const rr = k % 2 ? 2.1 : 7.8, a = k * Math.PI / 4;
          if (k === 0) c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          else c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        c.closePath(); c.fill();
        c.restore();
        if (elapsed - lastPush > 15) { lastPush = elapsed; emit(head.x, head.y, 3, false); }
      } else if (!arrived) {
        arrive();
      }
      // 火花
      for (let k = sparks.length - 1; k >= 0; k--) {
        const p = sparks[k]; p.age += dt;
        if (p.age >= p.life) { sparks.splice(k, 1); continue; }
        p.vx *= (1 - dt * 1.4); p.vy = p.vy * (1 - dt * 1.4) + 24 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const f = 1 - p.age / p.life;
        c.fillStyle = p.warm ? 'rgba(255,214,132,' + f + ')' : 'rgba(255,248,226,' + f + ')';
        c.beginPath(); c.arc(p.x, p.y, p.size * (.55 + .45 * f), 0, 7); c.fill();
      }
      // 到达画面中心的冲击光环 + 短暂残留的光尾（低帧率下也能一眼看清它从哪里飞来）
      if (arrived) {
        const bt = (now - arrivedAt) / 1000;
        const fa = Math.max(0, 1 - bt * 4.2);
        if (fa > 0) {
          const tail = [];
          for (let k = 0; k <= 12; k++) tail.push(bez(.5 + .5 * (k / 12)));
          c.save();
          c.strokeStyle = 'rgba(255,196,104,' + (fa * .16) + ')';
          c.lineWidth = 10; c.lineCap = 'round'; c.lineJoin = 'round';
          c.shadowColor = 'rgba(255,196,104,.9)'; c.shadowBlur = 18;
          c.beginPath(); c.moveTo(tail[0].x, tail[0].y);
          for (let k = 1; k < tail.length; k++) c.lineTo(tail[k].x, tail[k].y);
          c.stroke();
          c.restore();
          for (let k = 0; k < tail.length - 1; k++) {
            const f = (k + 1) / tail.length;
            c.strokeStyle = 'rgba(255,' + Math.round(214 + 32 * f) + ',' + Math.round(136 + 100 * f) + ',' + (fa * (.08 + f * .62)) + ')';
            c.lineWidth = .7 + f * 4.4; c.lineCap = 'round';
            c.beginPath(); c.moveTo(tail[k].x, tail[k].y); c.lineTo(tail[k + 1].x, tail[k + 1].y); c.stroke();
          }
        }
        const ra = Math.max(0, .72 - bt * 1.35);
        if (ra > 0) {
          const rr = 12 + bt * 125;
          c.strokeStyle = 'rgba(255,230,172,' + ra + ')'; c.lineWidth = 2.4 - bt * 1.8;
          c.beginPath(); c.arc(ex, ey, rr, 0, 7); c.stroke();
          c.strokeStyle = 'rgba(255,248,224,' + (ra * .55) + ')'; c.lineWidth = 1;
          c.beginPath(); c.arc(ex, ey, rr * .66, 0, 7); c.stroke();
        }
      }
      c.restore();
      if (arrived && now - arrivedAt > 1050) {
        // 收尾：清空并隐藏流星层（不影响已经打开的相框）
        if (token === meteorSeq) {
          meteorSeq++;
          if (meteorRaf) cancelAnimationFrame(meteorRaf);
          meteorRaf = 0; meteor = null;
          cv.classList.remove('on');
          c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
        }
        return;
      }
      meteorRaf = requestAnimationFrame(frame);
    };
    meteorRaf = requestAnimationFrame(frame);
    return true;
  }
  // 手势取照片统一入口：随机挑一张 + 流星轨迹，不再只取离指尖最近的那张
  function gesturePickPhoto(label, source) {
    if (frameOpen()) return false;
    if (meteor && meteor.phase === 'fly') return false;
    const i = Engine.randomOrb ? Engine.randomOrb() : Engine.nearestOrb(innerWidth / 2, innerHeight / 2);
    if (i < 0) {
      const md = Engine.mode;
      if ((md === 'wreath' || md === 'heart') && !Engine.exploded) toast('当前形态下照片星球已收起 · 用 1–4 换成圣诞树，或握拳散开后再比 OK');
      else if (photos.length && Math.min(settings.orbs, MAX_ORBS) > 0) toast('照片星球正在就位 · 稍等片刻再比 OK');
      else toast('照片都收起来了 · 先在右侧把「照片挂载数」调大');
      return false;
    }
    const url = photos[i];
    if (!url) return false;
    warmFramePhoto(url);   // 流星飞行的 420ms 里同时预热高清原图，开框更快、更清晰
    if (Engine.flareOrb) Engine.flareOrb(i);
    const src = Engine.getOrbScreen ? Engine.getOrbScreen(i) : null;
    toast(label + ' · 取出一颗回忆');
    playMeteorPick(i, src, () => {
      if (frameOpen()) return;
      let idx = photos[i] === url ? i : photos.indexOf(url);
      if (idx >= 0) openFrame(idx, source);
    });
    return true;
  }

  function syncControls() {
    const orbCap = Math.min(photos.length, MAX_ORBS);
    $('#sCam').value = settings.camScale; $('#vCam').textContent = settings.camScale + '%';
    $('#sOrbs').max = orbCap; $('#sOrbs').value = Math.min(settings.orbs, orbCap);
    $('#vOrbs').textContent = Math.min(settings.orbs, orbCap) + ' 张';
    $('#sOrn').value = settings.orn;
    { const so = $('#sOrn'); const mx = +so.max || 1500; if (settings.orn > mx) settings.orn = mx; so.value = settings.orn; $('#vOrn').textContent = settings.orn + ' 件'; }
    $('#selColor').value = settings.color;
    $('#sTree').value = settings.tree; $('#vTree').textContent = settings.tree + '%';
    $('#sNeb').value = settings.neb; $('#vNeb').textContent = settings.neb + '%';
    $('#sHalo').value = settings.halo; $('#vHalo').textContent = settings.halo + '%';
    $('#sTwk').value = settings.twinkle; $('#vTwk').textContent = settings.twinkle + '%';
    $('#cShadow').checked = settings.shadow; $('#cFire').checked = settings.fire;
    $('#cIce').checked = settings.ice; $('#cOrn').checked = settings.ornament;
    $('#cGlow').checked = settings.photoGlow; $('#cBell').checked = settings.bells;
    $$('#panel input[type=range]').forEach(fillRange);
    document.documentElement.style.setProperty('--camW', Math.round(settings.camScale * 2.22) + 'px');
    updateModeNav();
    XmasAudio.setEnabled(settings.bells);
    Engine.applySettings(settings);
  }

  function updateModeNav() {
    const m = Engine.mode;
    $$('#modeNav button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  }

  function setShapeByCount(n) {
    if (n < 1 || n > 4) return;
    if (frameOpen()) {
      // 相框打开时：保留「✌️ 下一张」的相框手势；其它数字留给主画面换形态
      if (n === 2) switchFrameByHand(1);
      return;
    }
    // 刚收下照片的瞬间不换形态：避免收照片和「1 指回圣诞树」被连在一起同时触发
    if (performance.now() - frameClosedAt < 550) return;
    const m = MODES[n - 1];
    const already = Engine.mode === m && !Engine.exploded;
    hint('count');
    setMode(m);
    XmasAudio.chime(true);
    const names = ['圣诞树', '星光云', '圣诞花环', '暖心'];
    const icons = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];
    toast(icons[n - 1] + ' ' + n + ' 指 · ' + names[n - 1] + (already ? ' · 已在该形态' : ''));
  }

  function setMode(m) {
    Engine.setMode(m);
    updateModeNav();
    document.body.dataset.mode = m;
    flash();
  }
  function flash() {
    const f = $('#flash'); if (!f) return;
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  }

  function bindPanel() {
    const apply = () => { Engine.applySettings(settings); saveSettings(); };
    const bindSlider = (id, key, label, fmt) => {
      const el = $(id);
      el.addEventListener('input', () => {
        const v = +el.value; settings[key] = v;
        if (label) $(label).textContent = fmt ? fmt(v) : v + '%';
        fillRange(el); apply();
      });
    };
    bindSlider('#sCam', 'camScale', '#vCam', v => v + '%');
    bindSlider('#sOrbs', 'orbs', '#vOrbs', v => v + ' 张');
    bindSlider('#sOrn', 'orn', '#vOrn', v => v + ' 件');
    bindSlider('#sTree', 'tree', '#vTree');
    bindSlider('#sNeb', 'neb', '#vNeb');
    bindSlider('#sHalo', 'halo', '#vHalo');
    bindSlider('#sTwk', 'twinkle', '#vTwk');

    $('#sCam').addEventListener('input', () => {
      document.documentElement.style.setProperty('--camW', Math.round(settings.camScale * 2.22) + 'px');
    });

    $('#selColor').addEventListener('change', e => { settings.color = e.target.value; apply(); });

    [['cShadow', 'shadow'], ['cFire', 'fire'], ['cIce', 'ice'], ['cOrn', 'ornament'], ['cGlow', 'photoGlow'], ['cBell', 'bells']]
      .forEach(([id, key]) => {
        $('#' + id).addEventListener('change', e => {
          settings[key] = e.target.checked;
          if (key === 'bells') XmasAudio.setEnabled(settings.bells);
          apply();
        });
      });

    $('#btnReset').addEventListener('click', () => {
      settings = Object.assign({}, DEFAULTS);
      try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
      syncControls();
      toast('已恢复默认光效');
    });
  }

  function bindUI() {
    $('#fileInput').addEventListener('change', async e => {
      const picked = Array.from(e.target.files || []);
      // 选完立刻清空 input：存档写入需要时间，期间再次选择同一张照片也能正常触发 change
      e.target.value = '';
      // 部分系统拖拽 / 非标准来源的文件 MIME 为空，与 photo-drop 一致按扩展名兜底，避免「拖进去了却没反应」
      const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
      const files = picked.filter(f => (f.type && f.type.startsWith('image/')) || IMG_EXT.test(f.name || ''));
      if (!files.length) {
        if (picked.length) toast('请放入 JPG / PNG / WebP 图片');
        return;
      }
      const openedUrl = frameIdx >= 0 ? activeUrl : '';
      const urls = files.map(f => URL.createObjectURL(f));
      objectURLs.push(...urls);
      photos = urls.concat(photos);
      // 相框开着（或正在预加载待弹出）时放入新照片（拖入 / Ctrl+V）：新照片排在最前，索引会整体后移，必须同步正在看的这张
      if (openedUrl) {
        const ni = photos.indexOf(openedUrl);
        if (ni >= 0) { frameIdx = ni; updateFrameCount(); }
        else if (frameOpen()) closeFrame();
      }
      settings.orbs = Math.min(photos.length, MAX_ORBS);
      renderPhotoList();
      await Engine.setPhotos(photos);
      Engine.applySettings(settings);
      syncControls(); saveSettings();
      const ids = await storePhotos(files);
      ids.forEach((id, k) => {
        const u = urls[k]; if (id == null || !u) return;
        if (removedPhotoUrls.has(u) || !photos.includes(u)) { deleteStoredPhoto(id); return; }
        customPhotoIdByUrl.set(u, id);
      });
      // 存档写入完成后重绘一次列表，让每行的 ✕ 移除按钮绑定到正确的存档 id
      if (ids.length) renderPhotoList();
      const kept = ids.length === files.length;
      // 写入存档期间用户把刚加入的某张照片又删掉了：删除提示优先，不要被“已放入 N 张”覆盖
      if (!urls.some(u => removedPhotoUrls.has(u))) {
        toast(kept
          ? `已放入 ${files.length} 张回忆 · 已保存在本机`
          : `已放入 ${files.length} 张回忆${photoStoreReady ? ' · 本地空间不足，刷新后不保留' : ' · 刷新后不保留'}`);
      }
    });

    $('#modeNav').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      setMode(b.dataset.mode);
      const names = { tree: '星河重新聚成圣诞树', cloud: '照片散作星光云', wreath: '照片编成圣诞花环', heart: '星光拼成一颗心' };
      toast(names[b.dataset.mode] || '');
    });

    const rootEl = document.documentElement;
    const btnFull = $('#btnFull');
    const canFullscreen = !!(rootEl.requestFullscreen || rootEl.webkitRequestFullscreen);
    if (!canFullscreen) {
      // iPhone Safari 等不支持网页全屏的环境：只隐藏无效的「全屏体验」按钮；
      // 不能整块隐藏 #topTools，否则会把「安装到桌面」按钮一起藏掉（iOS 恰恰最需要安装引导）
      btnFull.style.display = 'none';
    }
    btnFull.addEventListener('click', () => {
      try {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (!fsEl) {
          const req = rootEl.requestFullscreen || rootEl.webkitRequestFullscreen;
          const p = req && req.call(rootEl);
          if (p && p.catch) p.catch(() => {});
        } else {
          const ex = document.exitFullscreen || document.webkitExitFullscreen;
          if (ex) ex.call(document);
        }
      } catch (e) {}
    });
    const syncFullBtn = () => { btnFull.textContent = (document.fullscreenElement || document.webkitFullscreenElement) ? '退出全屏' : '全屏体验'; };
    document.addEventListener('fullscreenchange', syncFullBtn);
    document.addEventListener('webkitfullscreenchange', syncFullBtn);
    syncFullBtn();

    $('#btnSettings').addEventListener('click', () => {
      if (isCompactViewport()) {
        // 手机（含横屏）：设置面板以底部抽屉展开 / 收起
        const open = document.body.classList.toggle('panelOpen');
        if (open) $('#panel').classList.remove('collapsed');
        $('#btnSettings').style.borderColor = open ? 'rgba(233,200,132,.55)' : '';
        return;
      }
      settingsVisible = !settingsVisible;
      $('#panel').classList.toggle('collapsed', !settingsVisible);
      $('#btnSettings').style.borderColor = settingsVisible ? 'rgba(233,200,132,.55)' : '';
    });

    $('#btnGuide').addEventListener('click', () => $('#guideModal').classList.remove('hidden'));
    $('#gestureHints').addEventListener('click', () => $('#guideModal').classList.remove('hidden'));
    $('#btnGuideClose').addEventListener('click', () => $('#guideModal').classList.add('hidden'));
    $('#guideModal').addEventListener('click', e => { if (e.target.id === 'guideModal') e.currentTarget.classList.add('hidden'); });

    $('#btnHand').addEventListener('click', () => toggleHands());
    $('#camCard').addEventListener('click', () => { if (!handStarted) toggleHands(); });

    $('#btnShot').addEventListener('click', async () => {
      const btn = $('#btnShot');
      const old = btn.textContent; btn.textContent = '正在保存…';
      const blob = await Engine.capture();
      btn.textContent = old;
      if (!blob) { toast('保存失败：当前浏览器不支持导出图片'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = url; a.download = '拾光圣诞_' + ts + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('已保存当前画面');
    });

    // 只有点到遮罩空白处才收起相框；点相框四周的提示文字 / 手势芯片不误关
    $('#frameModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeFrame(); });
  $('#fmClose').addEventListener('click', e => { e.stopPropagation(); closeFrame(); });
  $('#fmPrev').addEventListener('click', e => { e.stopPropagation(); stepFrame(-1); });
  $('#fmNext').addEventListener('click', e => { e.stopPropagation(); stepFrame(1); });
  $('#fmFrame').addEventListener('click', e => e.stopPropagation());
  // 手机 / 平板：在照片上左右滑动切换（鼠标点击不受影响）
  let fSwX = 0, fSwY = 0, fSwT = 0;
  $('#fmFrame').addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') return; fSwX = e.clientX; fSwY = e.clientY; fSwT = performance.now(); });
  $('#fmFrame').addEventListener('pointerup', e => {
    if (e.pointerType !== 'touch') return;
    const dx = e.clientX - fSwX, dy = e.clientY - fSwY;
    if (performance.now() - fSwT < 750 && Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.25) stepFrame(dx < 0 ? 1 : -1);
  });
  $('#photoListToggle').addEventListener('click', e => {
    e.stopPropagation();
    const l = $('#photoList');
    l.classList.toggle('hidden');
    $('#photoListToggle').classList.toggle('open');
  });
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (document.body.classList.contains('intro-pending')) return;
      if (e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) return;
      // 手势指南打开时只响应 Esc，避免在弹窗里按键误改后面的场景
      const guide = $('#guideModal');
      if (guide && !guide.classList.contains('hidden')) {
        if (e.key === 'Escape') guide.classList.add('hidden');
        return;
      }
      const instModal = $('#installModal');
      if (instModal && !instModal.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        if (!document.getElementById('frameModal').classList.contains('hidden')) { closeFrame(); return; }
        if (document.body.classList.contains('panelOpen')) {
          document.body.classList.remove('panelOpen');
          document.getElementById('btnSettings').style.borderColor = '';
        }
        return;
      }
      // 相框打开时只响应左右切图 / Esc / 点击，避免按键把相框背后的形态、散开状态也改了
      if (!$('#frameModal').classList.contains('hidden')) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); stepFrame(-1); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); stepFrame(1); return; }
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'h') { document.body.classList.toggle('uiHidden'); return; }
      if (e.key === '1' || k === 't') setMode('tree');
      if (e.key === '2') setMode('cloud');
      if (e.key === '3') setMode('wreath');
      if (e.key === '4') setMode('heart');
      if (k === 'e' || k === 's') { if (!Engine.exploded) { Engine.explode(); flash(); } }
      if (k === 'q') Engine.gather();
    });

    document.addEventListener('pointerdown', () => XmasAudio.start(), { once: true });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 820) {
        document.body.classList.remove('panelOpen');
        $('#panel').classList.toggle('collapsed', !settingsVisible);
        $('#btnSettings').style.borderColor = settingsVisible ? 'rgba(233,200,132,.55)' : '';
      }
      if (window.HandTracker) HandTracker.init($('#cam'), $('#camOverlay'), handCallbacks());
    });
  }

  const MODES = ['tree', 'cloud', 'wreath', 'heart'];

  function hint(g) {
    const el = document.querySelector('#gestureHints [data-g="' + g + '"]');
    if (!el) return;
    el.classList.add('hot');
    setTimeout(() => el.classList.remove('hot'), 900);
  }

  function camBarHTML(p) {
    p = Math.max(0, Math.min(100, Math.round(p || 0)));
    return '<i class="camBar"><b style="width:' + p + '%"></b></i>';
  }
  const CAM_SUB = 'font-size:8.5px;opacity:.62;letter-spacing:.6px;line-height:1.7';
  function camIdleHTML() {
    if (isWeChat()) {
      return '点击开启摄像头<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.4px;line-height:1.5">微信内可能无法调用摄像头<br>建议点右上角 ··· 在浏览器打开</span>';
    }
    const hs = window.HandTracker && HandTracker.S;
    const ms = hs && hs.modelState;
    const p = hs ? Math.max(0, Math.min(100, Math.round(hs.modelProgress || 0))) : 0;
    if (ms === 'loading') {
      const initing = p >= 88;
      const label = initing ? '手势引擎初始化中…' : (p > 1 ? '手势模型预热中 ' + p + '%…' : '手势模型预热中…');
      return label +
        '<br><span style="' + CAM_SUB + '">' + (initing ? '下载完成 · 马上就好 · 点击也能开启' : '后台加载 · 自动缓存 · 首次约 8 MB') + '</span>' + camBarHTML(initing ? 96 : p);
    }
    if (ms === 'ready') {
      return '手势模型已就绪 · 点击开启<br><span style="font-size:8.5px;opacity:.55;letter-spacing:.8px">点击即用 · 无需等待模型加载</span>';
    }
    if (ms === 'error') {
      return '点击开启摄像头<br><span style="' + CAM_SUB + '">后台预热未完成 · 正在自动重试，也可直接点击开启</span>';
    }
    return '点击开启摄像头<br><span style="font-size:8.5px;opacity:.55;letter-spacing:.8px">手势操控 · 仅本机处理</span>';
  }
  function camLoadingHTML() {
    const hs = window.HandTracker && HandTracker.S;
    const ms = hs && hs.modelState;
    const p = hs ? Math.max(0, Math.min(100, Math.round(hs.modelProgress || 0))) : 0;
    if (ms === 'ready') return '正在启动手势…<br><span style="' + CAM_SUB + '">手势模型已就绪，正在准备识别</span>' + camBarHTML(100);
    const initing = p >= 88;
    return '正在加载手势模型…<br><span style="' + CAM_SUB + '">' + (initing ? '正在初始化手势引擎 · 马上就好' : (p > 1 ? '已完成 ' + p + '% · ' : '') + '首次约 8 MB · 多线路加载 · 自动缓存') + '</span>' + camBarHTML(initing ? 96 : p);
  }

  function handCallbacks() {
    return {
      onStatus(st) {
        const off = $('#camOff');
        // 摄像头停止 / 出错时检测循环也停了：重置手势记忆；如果照片是靠 OK 自动放下的状态，也要按时轻轻放下
        if (st === 'idle' || st === 'error') {
          lastHandG = ''; frameCloseArmed = true;
          if (frameOpen() && frameOkAutoClose && okHeld) scheduleOkRelease(110, '');
        }
        if (st === 'camera') {
          off.style.display = 'flex';
          off.innerHTML = '正在唤醒摄像头…<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.6px">请在弹窗中允许使用摄像头</span>';
        }
        if (st === 'loading') {
          off.style.display = 'flex';
          off.innerHTML = camLoadingHTML();
          $('#btnHand').textContent = '加载中…';
        }
        if (st !== 'running') {
          const tip = $('#camTip');
          if (tip) { tip.classList.remove('on'); tip.textContent = ''; }
          handTip = '';
        }
        if (st === 'running') { off.style.display = 'none'; handStarted = true; $('#btnHand').textContent = '停止手势'; }
        if (st === 'idle') {
          off.style.display = 'flex';
          off.innerHTML = camIdleHTML();
          handStarted = false; $('#btnHand').textContent = isWeChat() ? '浏览器打开' : '开启手势';
        }
        if (st === 'error') {
          const code = (window.HandTracker && HandTracker.S && HandTracker.S.errCode) || 'unknown';
          const msg = {
            insecure: '当前浏览器无法使用摄像头<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.6px;line-height:1.7">请用 Safari / Chrome / Edge 通过 https 链接打开<br>不要在微信内置浏览器里使用</span>',
            denied: '摄像头权限被浏览器拒绝<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.6px;line-height:1.7">点地址栏左侧的图标 → 摄像头 → 设为「允许」<br>然后点这里重试（或在设置里重置权限）</span>',
            notfound: '没有检测到摄像头<br><span style="font-size:8.5px;opacity:.55;letter-spacing:1px">连接摄像头后点击这里重试<br>没有摄像头也可以用鼠标拖拽 / 点击画面</span>',
            busy: '摄像头被其他程序占用了<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.6px;line-height:1.7">关闭微信视频 / 会议 / 相机等程序<br>再点这里重试</span>',
            constraint: '摄像头不支持的参数<br><span style="font-size:8.5px;opacity:.55;letter-spacing:.6px">点右上角「设置」→ 设备与性能<br>换一个摄像头再试</span>',
            model: '手势模型加载失败<br><span style="font-size:8.5px;opacity:.62;letter-spacing:.6px;line-height:1.7">已自动尝试多条线路 · 请检查网络后点击这里重试<br>首次下载约 8 MB，成功后自动缓存、下次秒开</span>',
            unknown: '摄像头未开启 · 点击重试<br><span style="font-size:8.5px;opacity:.55;letter-spacing:1px">也可用鼠标拖拽 / 点击画面</span>'
          }[code] || '摄像头未开启 · 点击重试<br><span style="font-size:8.5px;opacity:.55;letter-spacing:1px">也可用鼠标拖拽 / 点击画面</span>';
          off.style.display = 'flex';
          off.innerHTML = msg;
          handStarted = false; $('#btnHand').textContent = isWeChat() ? '浏览器打开' : '开启手势';
        }
      },
      onModelState() {
        const hs = window.HandTracker && HandTracker.S;
        if (!hs) return;
        const off = $('#camOff');
        if (!off) return;
        if (hs.status === 'idle') { off.style.display = 'flex'; off.innerHTML = camIdleHTML(); }
        else if (hs.status === 'loading') { off.style.display = 'flex'; off.innerHTML = camLoadingHTML(); }
      },
      onError() {},
      onCursor(nx, ny, active) {
        if (active) handLostAt = 0;
        else {
          // hand tracker 已经先等 320ms 才判定丢手；这里再等 240ms（合计约 0.56s）就算「松开手」：短暂追踪抖动不会把还没松手的 OK 变成"再比一次"，手放下后又能较快收起照片
          if (!handLostAt) handLostAt = performance.now();
          if (performance.now() - handLostAt > 240) {
            lastHandG = ''; frameCloseArmed = true;
            // 手完全离开画面也算「松开 OK」：稍等片刻把照片轻轻放下（若手马上回来并仍是 OK 则取消）
            if (frameOpen() && frameOkAutoClose && okHeld) scheduleOkRelease(110, '');
          }
        }
        Engine.setHand(nx, ny, active && !frameOpen());
      },
      onPose(nx, ny, palm, moving) {
        // 张开手掌时允许引擎进入「手掌旋转」；树 / 花环 / 暖心只认张开手掌，散开 / 星光云任意手型都能转
        Engine.setHandPalm(!!palm && !frameOpen());
        if (palm && moving && performance.now() - lastMoveHint > 1500) { lastMoveHint = performance.now(); hint('move'); }
      },
      onGestureName(g) {
        lastHandG = g || '';
        // 手离开 OK / 捏合 姿态（放下手、换成别的动作）后才重新允许用 OK/捏合 放下照片
        if (g !== 'ok' && g !== 'pinch') frameCloseArmed = true;
        // OK 开框后：离开 OK / 捏合 姿态自动把照片放下。
        // 普通松手 160ms 即放下；✌️ 下一张 / 🖐 上一张要先等各自手势稳定触发（约 0.5–0.6s），给 0.7s 宽限
        if (frameOpen() && frameOkAutoClose && okHeld) {
          if (g === 'ok' || g === 'pinch') cancelOkRelease();
          else scheduleOkRelease((g === 'two' || g === 'palm') ? 700 : 160, g);
        }
      },
      onDiag(d) {
        const el = $('#camTip'); if (!el) return;
        let tip = '';
        if (d.noVideo) {
          tip = '摄像头暂未出画面 · 点摄像头卡片重试';
        } else if (d.detectError) {
          tip = '手势识别异常 · 请关闭省电模式后重试';
        } else if (!d.hand) {
          if (d.luma != null && d.luma < 34) tip = '画面偏暗 · 请面向光源或开灯';
          else tip = '未检测到手 · 把手放进画面中央，约一臂距离';
        } else if (d.size < .095) tip = '手离镜头有点远 · 再靠近一点';
        else if (d.size > .46) tip = '太近了 · 手稍微移远一点';
        else if (d.edge) tip = '把手移到画面中央更容易识别';
        if (tip === handTip) return;
        handTip = tip;
        el.textContent = tip;
        el.classList.toggle('on', !!tip);
      },
      onLatency(ms) { $('#stLat').textContent = Math.round(ms) + 'ms'; },
      onPalm() {
        if (frameOpen()) {
          // OK 取图后松开手，手自然张开就是「放下照片」；不能把这一下当成「🖐 换上一张」，
          // 否则会取消自动放下并跳到上一张，用户看到的就是“松开 OK 后照片不收起”
          if (frameOkAutoClose) { lowerFrame('👌 松开手 · 照片已放下'); return; }
          switchFrameByHand(-1); return;
        }
        // 刚放下照片（尤其是 OK 松开手自然张开手掌）后的 0.9 秒内不立刻把树炸开，避免"一松手照片掉了、树也跟着散了"
        if (performance.now() - frameClosedAt < 900) return;
        // 星光云形态下张开手掌不再"散开"：此时手掌用于旋转星云，避免和旋转操作打架
        if (Engine.mode === 'cloud' && !Engine.exploded) return;
        hint('palm');
        if (!Engine.exploded) { Engine.explode(); XmasAudio.bells(); toast('🖐 张开手掌 · 星光散落'); }
      },
      onFist() {
        if (frameOpen()) { lowerFrame('✊ 握拳 · 照片已放下'); return; }
        // 刚放下照片时，这一拳只负责收照片：手还保持握拳时绝不再同时触发聚拢 / 回树
        if (performance.now() - frameClosedAt < 1100) return;
        hint('fist'); Engine.gather(); XmasAudio.chime(false); toast('✊ 握拳 · 星光归来');
      },
      onPeace() { setShapeByCount(2); },
      onShape(n) { setShapeByCount(n); },
      onOk(x, y) {
        if (frameOpen()) {
          // 相框已打开时比 OK：进入「松开即放下」待命；OK 保持期间不会立刻关闭
          if (!frameOkAutoClose) {
            frameOkAutoClose = true; okHeld = true; cancelOkRelease();
            toast('👌 松开手 · 照片放下');
          }
          return;
        }
        hint('ok');
        gesturePickPhoto('👌 OK手势', 'ok');
      },
      onPinch(x, y) {
        if (frameOpen()) {
          if (frameOkAutoClose) return;   // OK 开框后统一等松手自动放下，避免捏合尾段抢先关闭
          if (frameCloseArmed && !frameJustOpened()) lowerFrame('🤏 捏合 · 照片已放下');
          return;
        }
        hint('ok');
        // 手机端 OK 与捏合统一走「开框后松开手自动放下」，不再区分标准 OK / 捏合
        gesturePickPhoto('👌 随机取图', 'ok');
      }
    };
  }

  async function toggleHands() {
    if (HandTracker.active) {
      HandTracker.stop();
      toast('已停止手势 · 可用鼠标拖拽体验');
      return;
    }
    if (HandTracker.starting) { toast('正在开启摄像头…'); return; }
    if (isWeChat()) {
      toast('微信内无法调用摄像头 · 请点右上角 ··· 选择「在浏览器中打开」');
      return;
    }
    if (location.protocol === 'file:') {
      toast('请通过 https 链接或本地服务器打开，不能直接双击 index.html');
      return;
    }
    $('#camOff').style.display = 'flex';
    $('#camOff').textContent = '正在唤醒摄像头…';
    const sel = $('#selCam');
    const deviceId = sel.value && sel.value !== 'default' ? sel.value : null;
    const ok = await HandTracker.start(deviceId);
    if (ok) {
      toast('手势已开启 · 把手放进画面中央试试');
      const devs = await HandTracker.devices();
      fillDevices(devs);
    } else if (HandTracker.S && HandTracker.S.status === 'error') {
      const code = HandTracker.S.errCode || 'unknown';
      const tips = {
        insecure: '当前环境无法调用摄像头 · 请用 Safari / Chrome / Edge 打开 https 链接',
        denied: '摄像头权限被拒绝 · 请点地址栏左侧的锁图标允许摄像头后重试',
        notfound: '未检测到摄像头 · 可继续用触控或鼠标拖拽画面',
        busy: '摄像头被其他应用占用 · 关闭相机 / 视频应用后重试',
        constraint: '摄像头参数不兼容 · 点右上角「设置」换一个摄像头试试',
        model: '手势模型加载失败 · 请检查网络后重试',
        unknown: '未能开启摄像头 · 点摄像头卡片重试'
      };
      toast(tips[code] || tips.unknown);
    }
  }

  function fillDevices(devs) {
    const sel = $('#selCam');
    const raw = sel.value;
    // 兼容旧版 HTML 里没有 value 的「默认摄像头」选项（其 value 会等于中文文案），避免重建列表后选中项变空
    const cur = raw && raw !== '默认摄像头' ? raw : 'default';
    sel.innerHTML = '<option value="default">默认摄像头</option>';
    devs.forEach(d => {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label || ('摄像头 ' + (sel.length));
      sel.appendChild(o);
    });
    sel.value = Array.from(sel.options).some(o => o.value === cur) ? cur : 'default';
  }

  async function boot() {
    const ld = $('#loader');
    const showLoaderError = (title, sub) => {
      if (!ld) return;
      ld.classList.remove('out');
      ld.style.display = 'flex';
      ld.innerHTML = '<div class="ldStar">✦</div><p style="line-height:2;letter-spacing:2px;max-width:84vw;text-align:center;color:rgba(233,200,132,.82)">' + title +
        '<br><span style="font-size:9px;letter-spacing:.6px;opacity:.7">' + (sub || '') + '</span></p>' +
        '<button type="button" style="margin-top:16px;padding:9px 22px;border-radius:99px;border:1px solid rgba(233,200,132,.5);background:rgba(233,200,132,.12);color:#f2d99b;font:inherit;font-size:12px;letter-spacing:2px">重新加载</button>';
      const b = ld.querySelector('button');
      if (b) b.addEventListener('click', () => location.reload());
    };
    Engine.onStats = s => {
      $('#stFps').textContent = s.fps;
      $('#stCpu').textContent = s.cpu + '%';
      $('#stGpu').textContent = s.gpu + '%';
    };
    try {
      Engine.init({ canvas: $('#scene') });
    } catch (err) {
      console.error(err);
      showLoaderError('当前浏览器无法启用 WebGL 渲染', '请用最新版 Safari / Chrome / Edge 打开，并关闭省电模式后刷新');
      return;
    }
    $('#scene').addEventListener('webglcontextlost', e => { e.preventDefault(); toast('图形上下文暂时丢失，正在恢复…'); });

    // 电脑端自动开启手势；移动端必须由用户点击触发摄像头
    const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const maybeAutoStartHands = () => {
      if (coarse || mobileUA) return;
      setTimeout(() => {
        if (document.body.classList.contains('intro-pending')) return;
        if (!HandTracker.active && !HandTracker.starting) toggleHands();
      }, 1450);
    };
    // 手势模型后台预热拆成两步，既抢时间又不卡开场：
    // 1) 刚进入开场（载入层开始淡出）就 prefetch 模型 / wasm / 模块脚本（纯下载，几乎不占主线程，不会延迟开场文字）；
    // 2) 三行祝福全部落定 + 0.36s 后再 preload 初始化 wasm 引擎（复用已下载的字节，不再走网络）。
    // 预热只更新隐藏的摄像头卡片进度，不会申请摄像头权限（手机端仍由用户点击触发摄像头）。
    // afterIntroOpening 仍保留幂等兜底（跳过开场 / 开场异常 / 旧缓存没有 prefetch 时立即预热）。
    const preloadDebugSkip = () => /[?&](fast|skipintro|nopreload)=1/.test(location.search) ||
      isWeChat() || location.protocol === 'file:' ||
      !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia;
    let prefetchStarted = false;
    const prefetchHandModel = () => {
      if (prefetchStarted) return;
      prefetchStarted = true;
      if (preloadDebugSkip() || !window.HandTracker) return;
      try {
        if (HandTracker.prefetch) HandTracker.prefetch();
        else if (HandTracker.preload) HandTracker.preload();   // 兼容可能短暂混用的旧缓存脚本
      } catch (e) {}
    };
    let preloadStarted = false, preloadRetryTimer = 0, preloadRetryCount = 0;
    const scheduleModelRetry = () => {
      if (preloadDebugSkip() || preloadRetryTimer) return;
      const delays = [1500, 4000, 8000, 14000];
      if (preloadRetryCount >= delays.length) return;
      const wait = delays[preloadRetryCount++];
      preloadRetryTimer = setTimeout(() => {
        preloadRetryTimer = 0;
        if (!window.HandTracker || HandTracker.modelReady) return;
        if (HandTracker.active || HandTracker.starting) return;
        if (document.hidden) { preloadRetryCount = Math.max(0, preloadRetryCount - 1); scheduleModelRetry(); return; }
        preloadHandModel(true);
      }, wait);
    };
    const preloadHandModel = (force) => {
      if (preloadStarted && !force) return;
      preloadStarted = true;
      if (preloadDebugSkip() || !window.HandTracker || !HandTracker.preload) return;
      try {
        const p = HandTracker.preload();
        // 后台预热失败不静默放弃：自动换线路重试几次（切换网络 / 刚上线也会触发），用户点摄像头时同样会用新的 ?retry 再试
        if (p && p.then) p.then(ok => {
          if (!ok && !(HandTracker.active || HandTracker.starting)) scheduleModelRetry();
        }, () => { scheduleModelRetry(); });
      } catch (e) { scheduleModelRetry(); }
    };
    window.addEventListener('online', () => {
      if (!preloadStarted) return;
      preloadRetryCount = 0;
      if (preloadRetryTimer) { clearTimeout(preloadRetryTimer); preloadRetryTimer = 0; }
      if (window.HandTracker && !HandTracker.modelReady && !HandTracker.active && !HandTracker.starting) preloadHandModel(true);
    });
    const afterIntroOpening = () => {
      prefetchHandModel();
      preloadHandModel();
      startFrameWarmQueue();
      maybeAutoStartHands();
    };
    const revealFallback = () => {
      document.body.classList.remove('intro-pending');
      document.body.classList.add('ui-reveal', 'intro-done');
    };

    // 载入层兜底：无论网络慢、照片挂起还是某个模块异常，都不能让开场层永远挡住页面点击
    let loaderDone = false, loaderFallback = 0;
    const finishLoader = () => {
      if (loaderDone || !ld) return;
      loaderDone = true;
      clearTimeout(loaderFallback);
      // 载入层即将淡出这一刻才启动开场生长动画（此前在 init 里启动会被载入层挡住大半甚至整段播完）
      try { if (Engine.playIntro) Engine.playIntro(); } catch (e) {}
      // 刚进入开场就立即后台预下载手势模型资源：纯下载不初始化引擎，不卡开场文字、不申请摄像头、不改界面
      prefetchHandModel();
      ld.classList.add('out');
      setTimeout(() => { try { ld.style.visibility = 'hidden'; } catch (e) {} }, 650);

      // 开场仪式：树体生长 + 逐行浮现的手写祝福（金光扫过）→ 停留 → 淡出 → 星光揭幕 + 按键错峰出场
      setTimeout(() => {
        try {
          if (window.IntroOpening && window.IntroOpening.start) {
            window.IntroOpening.start({
              // 三行祝福全部落定 → 稍等 0.36 秒（最后一道金光扫过高潮中后段）→ 复用已下载的模型初始化引擎；
              // 不申请摄像头、不改变界面，停留 / 淡出 / 揭幕全部照常进行
              onSettled: () => { setTimeout(preloadHandModel, 360); },
              onDone: afterIntroOpening
            });
          } else {
            revealFallback();
            afterIntroOpening();
          }
        } catch (err) {
          console.error(err);
          revealFallback();
          afterIntroOpening();
        }
      }, 220);
    };
    loaderFallback = setTimeout(finishLoader, 9000);

    try {
      if (Engine.ornTotal) { const so = $('#sOrn'); so.max = Math.min(1500, Engine.ornTotal); }
      Engine.onOrbClick = i => openFrame(i);

      // 本机回忆库：把之前放入的照片恢复回来（排在示例照片之前，保持最新放入的在最前）；读写都有超时，不阻塞启动
      try {
        const stored = await loadStoredPhotos();
        photoStoreReady = !!(await photoDB());
        if (stored.length) {
          stored.forEach(s => { customPhotoIdByUrl.set(s.url, s.id); objectURLs.push(s.url); });
          photos = stored.map(s => s.url).concat(photos);
        }
      } catch (e) { photoStoreReady = false; }

      settings = loadSettings();
      // 存档里的挂载数可能来自「之前放过更多照片」的会话：按当前照片数先收回到滑块上限
      settings.orbs = Math.min(settings.orbs, Math.max(1, photos.length), MAX_ORBS);
      document.body.dataset.mode = Engine.mode;
      syncControls();
      bindPanel();
      bindUI();

      await Engine.setPhotos(photos);
      renderPhotoList();

      HandTracker.init($('#cam'), $('#camOverlay'), handCallbacks());

      // 等画布至少绘出几帧后再淡出载入层；rAF 在省电/后台标签页可能很慢，同时加定时兜底
      let painted = 0, hideScheduled = false;
      const scheduleHide = () => {
        if (hideScheduled) return; hideScheduled = true;
        setTimeout(finishLoader, 420);
      };
      (function waitPainted() {
        if (!ld) return;
        if (++painted < 3) { requestAnimationFrame(waitPainted); return; }
        scheduleHide();
      })();
      setTimeout(scheduleHide, 1800);

      // 移动端不自动申请摄像头：iOS Safari / 微信要求摄像头必须由用户点击触发，否则会静默失败或检测不到画面
      // 电脑端自动开启由 finishLoader 里的开场仪式结束回调（maybeAutoStartHands）触发

      $('#selCam').addEventListener('change', async e => {
        const want = e.target.value === 'default' ? null : e.target.value;
        if (!HandTracker.active && !HandTracker.starting) return;
        HandTracker.stop();
        const ok = await HandTracker.start(want);
        if (ok) {
          toast('已切换摄像头');
          const devs = await HandTracker.devices();
          fillDevices(devs);
        }
      });
    } catch (err) {
      console.error(err);
      clearTimeout(loaderFallback);
      showLoaderError('页面加载遇到问题', '请刷新重试；如果仍失败，请换用 Safari / Chrome / Edge 打开');
    }
  }

  // 调试/自动化测试入口（不影响正常使用）
  window.__xmas = {
    handCallbacks, openFrame, stepFrame, closeFrame, frameOpen,
    getFrameIdx: () => frameIdx, getPhotos: () => photos,
    getCloseArmed: () => frameCloseArmed,
    getOkAutoClose: () => frameOkAutoClose,
    getHandModel: () => {
      const hs = window.HandTracker && HandTracker.S;
      return hs ? { state: hs.modelState, progress: hs.modelProgress, error: hs.modelError, ready: !!(window.HandTracker.modelReady) } : null;
    },
    getMeteor: () => (meteor ? { phase: meteor.phase, src: meteor.src, dst: meteor.dst } : null),
    cancelMeteor,
    setShapeByCount,
    isIntroPending: () => document.body.classList.contains('intro-pending'),
    introOpening: window.IntroOpening || null
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

