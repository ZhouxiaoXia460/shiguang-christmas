/* ==========================================================================
   拾光圣诞 · PWA（安装到桌面 / 主屏幕 + 离线缓存 + 独立应用体验）
   - 生产环境（https 非本机）自动注册 Service Worker；本地调试加 ?sw=1 可测试
   - 捕获 beforeinstallprompt：一键弹出原生安装确认
   - iOS / 微信 / 桌面非 Chromium 浏览器：给出对应平台的“添加到桌面/主屏幕”步骤
   ========================================================================== */
(function () {
  'use strict';

  function $(sel) { return document.querySelector(sel); }
  function sameOriginUrl(p) { return new URL(p, location.href).href; }

  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isWeChat = /MicroMessenger/i.test(ua);
  var isAndroid = /Android/i.test(ua);
  var isTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || isIOS || isAndroid;

  function detectStandalone() {
    try {
      return (window.matchMedia && (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches
      )) || navigator.standalone === true || document.referrer.indexOf('android-app://') === 0;
    } catch (e) { return false; }
  }

  var standalone = detectStandalone();
  document.documentElement.classList.toggle('standalone', standalone);

  /* ---------- toast（复用页面现有 #toast，不依赖 app.js 闭包） ---------- */
  function toast(msg, ms) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._pwaTm);
    t._pwaTm = setTimeout(function () { t.classList.remove('on'); }, ms || 2600);
  }

  /* ---------- 安装按钮 ---------- */
  var btnInstall = $('#btnInstall');
  var deferredPrompt = null;

  function syncInstallButton() {
    standalone = detectStandalone();
    document.documentElement.classList.toggle('standalone', standalone);
    if (!btnInstall) return;
    btnInstall.hidden = standalone;
    btnInstall.classList.toggle('can-install', !!deferredPrompt && !standalone);
    btnInstall.setAttribute('aria-label', deferredPrompt ? '安装到桌面' : '安装到桌面（查看安装方法）');
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    syncInstallButton();
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    syncInstallButton();
    toast('已安装到桌面，可直接全屏打开 ✦', 3200);
  });

  if (window.matchMedia) {
    try {
      var mq = window.matchMedia('(display-mode: standalone)');
      if (mq.addEventListener) mq.addEventListener('change', syncInstallButton);
      else if (mq.addListener) mq.addListener(syncInstallButton);
    } catch (e) {}
  }

  /* ---------- 安装步骤指引（按平台给出准确说法） ---------- */
  function guideContent() {
    if (isWeChat) {
      if (isIOS) {
        return {
          sub: '微信内置浏览器需要先切到 Safari，再添加到主屏幕',
          steps: [
            ['点右上角「···」', '打开微信内置浏览器的菜单'],
            ['选择「在 Safari 中打开」', '切到系统自带的 Safari 浏览器'],
            ['在 Safari 点底部「分享」按钮', '方框向上箭头图标，然后选「添加到主屏幕」'],
            ['点右上角「添加」', '桌面会出现金色星标图标，之后从桌面打开即全屏运行']
          ],
          note: 'iOS 上所有浏览器都使用同一内核，但只有 Safari 提供「添加到主屏幕」；安装后独立全屏运行，摄像头与手势识别也更稳定。'
        };
      }
      return {
        sub: '微信内置浏览器需要先切到系统浏览器，再安装到桌面',
        steps: [
          ['点右上角「···」', '打开页面右上角的菜单'],
          ['选择「在浏览器中打开」', '安卓选「在浏览器打开」，再选择手机自带浏览器或 Chrome'],
          ['在浏览器里点「安装」', '再点页面上的「安装」按钮，按提示添加到主屏幕 / 桌面']
        ],
        note: '安装后独立全屏运行，不再受微信内置浏览器限制，摄像头与手势识别也更稳定。'
      };
    }
    if (isIOS) {
      return {
        sub: '把拾光圣诞添加到主屏幕，像原生 App 一样全屏打开',
        steps: [
          ['点击底部「分享」按钮', 'Safari 地址栏下方（或工具栏）的方框向上箭头图标'],
          ['向下找到「添加到主屏幕」', '在分享菜单的选项列表里向下滑动，点击「添加到主屏幕」'],
          ['点右上角「添加」', '桌面会出现金色星标图标，之后从桌面打开即全屏运行']
        ],
        note: '首次在线打开后，圣诞树、祝福文字与照片会保存在本机；之后断网也能全屏打开。'
      };
    }
    if (isAndroid) {
      return {
        sub: '安装为独立应用，桌面图标一键全屏启动',
        steps: [
          ['打开浏览器菜单', 'Chrome / Edge 点右上角「⋮」或「≡」，华为 / 小米等浏览器在底部菜单'],
          ['选择「安装应用」或「添加到主屏幕」', '不同浏览器文案略有差异，也可能显示「添加至桌面」'],
          ['确认安装', '桌面出现拾光圣诞图标；已支持时直接点页面上的「安装」会弹出系统确认框']
        ],
        note: '首次在线打开后自动缓存核心资源，之后断网也能打开圣诞树与回忆相框。照片仍只保存在本机。'
      };
    }
    return {
      sub: '安装成桌面 / 开始菜单里的独立应用，双击即可全屏打开',
      steps: [
        ['看地址栏右侧的安装图标', 'Chrome / Edge 地址栏右侧会出现「安装」图标（显示器或向下箭头样式），点击即可'],
        ['或打开浏览器菜单安装', 'Chrome：菜单「投放、保存和分享」或「更多工具」→「安装拾光圣诞」；Edge：菜单「应用」→「安装此站点为应用」'],
        ['Safari / Firefox 桌面版', 'Safari（macOS）：菜单栏「文件」→「添加到程序坞」；Firefox 桌面版暂不支持安装，可按提示用 Chrome / Edge 安装']
      ],
      note: '安装后从桌面 / 程序坞独立启动，无地址栏干扰；首次在线加载后，核心资源会缓存到本机，断网也能打开。照片只保存在本机浏览器，不会上传。'
    };
  }

  function buildGuide() {
    var modal = $('#installModal');
    if (!modal) return;
    var data = guideContent();
    var sub = $('#instSub'), steps = $('#instSteps'), note = $('#instNote');
    if (sub) sub.textContent = data.sub;
    if (steps) {
      steps.innerHTML = '';
      data.steps.forEach(function (item, i) {
        var row = document.createElement('div');
        row.className = 'instStep';
        var num = document.createElement('i');
        num.textContent = String(i + 1);
        var box = document.createElement('div');
        var b = document.createElement('b');
        b.textContent = item[0];
        var sp = document.createElement('span');
        sp.textContent = item[1];
        box.appendChild(b); box.appendChild(sp);
        row.appendChild(num); row.appendChild(box);
        steps.appendChild(row);
      });
    }
    if (note) note.textContent = data.note;
  }

  function openGuide() {
    var modal = $('#installModal');
    if (!modal) return;
    buildGuide();
    modal.classList.remove('hidden');
  }

  function closeGuide() {
    var modal = $('#installModal');
    if (modal) modal.classList.add('hidden');
  }

  if (btnInstall) {
    btnInstall.addEventListener('click', async function () {
      if (standalone) return;
      if (deferredPrompt) {
        var promptEvent = deferredPrompt;
        deferredPrompt = null;
        try {
          promptEvent.prompt();
          var choice = await promptEvent.userChoice;
          if (choice && choice.outcome === 'accepted') toast('正在安装到桌面…', 2600);
          else toast('已取消安装，可随时再点「安装」', 2400);
        } catch (e) {
          openGuide();
        }
        syncInstallButton();
      } else {
        // 浏览器没有提供原生安装事件（iOS / 微信 / 部分桌面浏览器）时给出对应平台步骤
        openGuide();
      }
    });
  }

  var installModal = $('#installModal');
  if (installModal) {
    installModal.addEventListener('click', function (e) {
      if (e.target === installModal) closeGuide();
    });
  }
  var btnInstallClose = $('#btnInstallClose');
  if (btnInstallClose) btnInstallClose.addEventListener('click', closeGuide);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && installModal && !installModal.classList.contains('hidden')) closeGuide();
  });

  syncInstallButton();

  /* ---------- Service Worker 注册 + 首次访问后缓存实际用到的资源 ---------- */
  var isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var forceSW = /[?&]sw=1/.test(location.search);
  var swAllowed = ('serviceWorker' in navigator) && (location.protocol === 'https:' || forceSW) && (!isLocalHost || forceSW);

  function cacheLoadedResources(reg) {
    try {
      var urls = [];
      if (window.performance && performance.getEntriesByType) {
        performance.getEntriesByType('resource').forEach(function (r) {
          if (r && r.name) urls.push(r.name);
        });
      }
      // 手势模型 / wasm 体积大（约 17MB），由 hands.js 下载完成后写入独立的 CacheStorage，
      // 这里不再让 SW 重复抓一遍抢带宽；其余 CSS / JS / 字体 / 缩略图 / 原图正常缓存
      var clean = urls.filter(function (u) {
        return /^https?:/i.test(u) && !/\/libs\/(?:hand_landmarker\.task|wasm\/[^/]+\.wasm)(?:\?|$)/i.test(u);
      });
      var worker = reg && (reg.active || navigator.serviceWorker.controller);
      if (worker) worker.postMessage({ type: 'CACHE_URLS', urls: clean });
    } catch (e) {}
  }

  if (swAllowed) {
    // pwa.js 是 defer 脚本：DOM 已解析完即可注册，不必等 load（图片 / 字体加载慢时 load 可能延迟很久）
    (function registerSW() {
      var swUrl = new URL('sw.js', location.href).href;
      // 已经装过旧版 PWA 的手机：新版 Service Worker 接管后自动刷新一次，立刻切到新代码，
      // 避免旧缓存（旧相框裁剪样式 / 旧手势逻辑）继续显示；首次安装（此前没有 controller）不刷新。
      var hadController = !!navigator.serviceWorker.controller;
      var reloading = false;
      try {
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (!hadController) { hadController = true; return; }
          if (reloading) return;
          reloading = true;
          try { location.reload(); } catch (e) {}
        });
      } catch (e) {}
      navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' }).then(function (reg) {
        function checkUpdate() {
          if (document.visibilityState === 'hidden') return;
          try { var up = reg.update(); if (up && up.catch) up.catch(function () {}); } catch (e) {}
        }
        // 手机 PWA 常驻后台很久：每次回到前台 / 从 bfcache 恢复都主动检查一次更新；页面长时间打开也定期检查
        document.addEventListener('visibilitychange', checkUpdate);
        window.addEventListener('pageshow', function (e) { if (e.persisted) checkUpdate(); });
        setInterval(checkUpdate, 10 * 60 * 1000);
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        // SW 激活后错峰上报页面实际加载到的资源：先让首屏照片 / 手势模型完成，再慢慢把其余静态资源写入缓存
        navigator.serviceWorker.ready.then(function (readyReg) {
          [8000, 15000, 24000, 38000].forEach(function (ms) {
            setTimeout(function () { cacheLoadedResources(readyReg); }, ms);
          });
        }).catch(function () {});
      }).catch(function (err) {
        console.warn('[pwa] Service Worker 注册失败（不影响页面功能）', err && err.message);
      });
    })();
  }

  window.__pwa = {
    isStandalone: detectStandalone,
    canInstall: function () { return !!deferredPrompt; },
    platform: isWeChat ? 'wechat' : (isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop')),
    openGuide: openGuide,
    closeGuide: closeGuide,
    swEnv: swAllowed
  };
})();