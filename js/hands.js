/* 拾光圣诞 · MediaPipe 手势识别（本地模型） */
(function () {
  'use strict';

  const HandTracker = (function () {
    const S = {
      active: false, status: 'idle', gesture: '', latency: 0, err: '', errCode: '', delegate: '',
      modelState: 'idle', modelProgress: 0, modelError: '',
      cursor: { x: 0, y: 0, v: false }
    };

    function classifyError(e) {
      const name = e && e.name ? e.name : '';
      const msg = e && e.message ? String(e.message) : '';
      if (location.protocol === 'file:') return 'insecure';
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'insecure';
      // 先按 DOMException 名称判定摄像头错误：部分浏览器摄像头超时错误的 message 里也带 timeout，
      // 不能被后面的 model 关键字误判成「手势模型加载失败」
      if (name === 'ModelTimeoutError') return 'model';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'notfound';
      if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') return 'constraint';
      if (S.status === 'loading' || /model|wasm|import|network|dynamically imported/i.test(msg)) return 'model';
      return 'unknown';
    }
    let video = null, overlay = null, octx = null, landmarker = null, stream = null;
    let raf = 0, lastVideoTime = -1, lastHandAt = 0, cbs = {};
    let lastPlayTry = 0, visBound = false;
    let lastDetectAt = 0, noFrameSince = 0, detectFail = 0, modelAttempts = 0, minDetectInterval = 0;
    const ASSET_CACHE = 'shiguang-gesture-v1';
    const ASSET_CACHE_ORIGIN = 'https://shiguang-cache.local/';
    let smooth = null, hold = { name: '', since: 0, fired: false }, cooldown = {};
    let handPts = null;
    let palmHist = [];
    // 取照片（OK / 捏合）与 1–4 指形态手势的容错状态：低帧率、识别抖动时不会因为单帧切换而清零重来
    let pickCand = { active: false, since: 0, lastSeen: 0, fired: false, isOk: false };
    let shapeCand = { active: false, n: 0, since: 0, lastSeen: 0, fired: false };
    let lastPickAt = -1e9;

    const LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    let resizeBound = false;
    function init(videoEl, overlayEl, callbacks) {
      video = videoEl; overlay = overlayEl; octx = overlay.getContext('2d'); cbs = callbacks || {};
      resizeOverlay();
      if (!resizeBound) { resizeBound = true; window.addEventListener('resize', resizeOverlay); }
      if (cbs.onStatus) cbs.onStatus(S.status, S);   // 同步「开启手势 / 点击开启摄像头」初始界面状态
      if (cbs.onModelState) cbs.onModelState(S.modelState, S);
    }

    function resizeOverlay() {
      if (!overlay) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      overlay.width = Math.max(2, Math.round(overlay.clientWidth * dpr));
      overlay.height = Math.max(2, Math.round(overlay.clientHeight * dpr));
    }

    function stage(msg) {
      S.status = msg;
      if (cbs.onStatus) cbs.onStatus(msg, S);
    }

    // 用文档基准 URL 解析 libs 路径：根路径（127.0.0.1:8777）与子路径静态托管（如 /app/xxx/）都能正确加载
    function libBases() {
      try {
        if (window.AssetNet && AssetNet.bases && AssetNet.bases.libs && AssetNet.bases.libs.length) return AssetNet.bases.libs.slice();
      } catch (e) {}
      try { return [new URL('./', document.baseURI).href]; } catch (e) { return [document.baseURI]; }
    }
    function libUrl(rel) { return new URL(rel, libBases()[0]).href; }

    let lastModelPercentSent = -1;
    function emitModelState() {
      if (!cbs.onModelState) return;
      try { cbs.onModelState(S.modelState, S); } catch (e) {}
    }
    function setModelState(state, progress) {
      S.modelState = state;
      if (progress != null) S.modelProgress = Math.max(0, Math.min(100, Math.round(progress)));
      if (state === 'ready') S.modelProgress = 100;
      if (state === 'idle') S.modelProgress = 0;
      lastModelPercentSent = S.modelProgress;
      emitModelState();
    }
    function reportModelProgress(p) {
      p = Math.max(0, Math.min(88, Math.round(p)));
      if (p <= S.modelProgress || p === lastModelPercentSent) return;
      S.modelProgress = p; lastModelPercentSent = p;
      emitModelState();
    }

    // 与 vision_bundle 内部 isSimdSupported 使用同一段探针字节，提前判断该下载哪一份 wasm，才能和模型并行下载
    function simdSupported() {
      try {
        return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
      } catch (e) { return false; }
    }

    // ---- 手势模型字节的本机持久缓存（CacheStorage，独立于 Service Worker 的版本化缓存）----
    // 首次下载成功后写入，之后每次打开直接从本机读取，不再受 CDN 速度 / 波动影响；升级页面也不会被清掉。
    function cacheKey(rel) { return ASSET_CACHE_ORIGIN + rel; }
    function cacheRead(rel, minBytes) {
      return (async () => {
        try {
          if (!window.caches) return null;
          const cache = await caches.open(ASSET_CACHE);
          const res = await cache.match(cacheKey(rel));
          if (!res) return null;
          const buf = await res.arrayBuffer();
          if (!buf || buf.byteLength < (minBytes || 1000)) return null;
          return buf;
        } catch (e) { return null; }
      })();
    }
    function cacheWrite(rel, buf) {
      try {
        if (!window.caches || !buf || buf.byteLength < 1000) return;
        caches.open(ASSET_CACHE).then(cache => cache.put(cacheKey(rel), new Response(buf, {
          headers: { 'Content-Type': 'application/octet-stream', 'X-Shiguang-Asset': rel }
        }))).catch(() => {});
      } catch (e) {}
    }
    function cacheDrop(rel) {
      try {
        if (!window.caches) return Promise.resolve();
        return caches.open(ASSET_CACHE).then(cache => cache.delete(cacheKey(rel))).catch(() => {});
      } catch (e) { return Promise.resolve(); }
    }

    // 对冲下载：同一资源从多个镜像按间隔并发拉取，谁先下完用谁并中止其余，慢线路不会拖死整个加载
    function fetchBinaryMulti(rel, onProgress, timeoutMs, fallbackTotal, mirrorShift, bust) {
      const bases = libBases();
      if (mirrorShift && bases.length > 1) {
        const s = mirrorShift % bases.length;
        bases.push.apply(bases, bases.splice(0, s));
      }
      const urls = bases.map(b => {
        try { return new URL(rel + (bust || ''), b).href; } catch (e) { return rel + (bust || ''); }
      });
      return new Promise((resolve, reject) => {
        let settled = false, active = 0, idx = 0, maxPct = 0, lastErr = null, timer = 0;
        const hedgeTimers = [], ctrls = [];
        const finish = (ok, val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          hedgeTimers.forEach(t => clearTimeout(t));
          ctrls.forEach(c => { if (!c.done) { c.done = true; try { if (c.abort) c.abort(); } catch (e) {} } });
          if (ok) resolve(val); else reject(val);
        };
        const launch = () => {
          if (settled || idx >= urls.length) return;
          const url = urls[idx++];
          const ctrl = { ctrl: null, abort: null, done: false };
          try { ctrl.ctrl = new AbortController(); ctrl.abort = () => ctrl.ctrl.abort(); } catch (e) {}
          ctrls.push(ctrl);
          active++;
          let doneAttempt = false;
          const end = (ok, val) => {
            if (doneAttempt) return;
            doneAttempt = true; ctrl.done = true;
            if (settled) return;
            active--;
            if (ok) { finish(true, val); return; }
            lastErr = val;
            if (active === 0) {
              if (idx < urls.length) launch();
              else finish(false, lastErr || new Error('手势模型下载失败'));
            }
          };
          try {
            fetch(url, ctrl.ctrl ? { signal: ctrl.ctrl.signal } : undefined).then(res => {
              if (!res.ok) throw new Error('手势模型下载失败（HTTP ' + res.status + '）');
              const hdr = +(res.headers.get('content-length') || 0);
              // fetch 会透明解压，流里读到的是原始字节数；优先用已知原始大小，进度不会提前到 100%
              const total = fallbackTotal || hdr || 0;
              if (!res.body || !res.body.getReader) {
                return res.arrayBuffer().then(buf => { if (onProgress) onProgress(1); return buf; });
              }
              const reader = res.body.getReader();
              const chunks = []; let got = 0;
              const pump = () => reader.read().then(({ done: d, value }) => {
                if (d) {
                  const out = new Uint8Array(got); let off = 0;
                  for (let i = 0; i < chunks.length; i++) { out.set(chunks[i], off); off += chunks[i].length; }
                  return out.buffer;
                }
                chunks.push(value); got += value.length;
                if (onProgress) {
                  const pct = total > 0 ? Math.min(1, got / total) : 0;
                  if (pct > maxPct) { maxPct = pct; onProgress(pct); }
                }
                return pump();
              });
              return pump();
            }).then(buf => end(true, buf), err => {
              if (settled || doneAttempt) return;
              if (err && err.name === 'AbortError') {
                const e = new Error('手势模型加载超时，请检查网络后重试'); e.name = 'ModelTimeoutError';
                return end(false, e);
              }
              end(false, err);
            });
          } catch (e) { end(false, e); }
        };
        timer = setTimeout(() => {
          const e = new Error('手势模型加载超时，请检查网络后重试'); e.name = 'ModelTimeoutError';
          finish(false, e);
        }, timeoutMs || 55000);
        launch();
        // 1.8s 首条线路还没完成 → 第二个镜像同时开跑；5.2s 仍没有结果且只有一条在跑 → 再补一条
        hedgeTimers.push(setTimeout(() => { if (!settled && active < 2 && idx < urls.length) launch(); }, 1800));
        hedgeTimers.push(setTimeout(() => { if (!settled && active < 2 && idx < urls.length) launch(); }, 5200));
      });
    }

    // 136KB 的模块脚本很小：按镜像顺序尝试，900ms 没动静再并行起下一条；谁先 import 成功用谁
    function importVision(bust) {
      const bases = libBases().slice(0, 3);
      const urls = [];
      bases.forEach(b => {
        try {
          const u = new URL('libs/vision_bundle.mjs' + (bust || ''), b).href;
          if (urls.indexOf(u) < 0) urls.push(u);
        } catch (e) {}
      });
      if (!urls.length) urls.push(libUrl('libs/vision_bundle.mjs') + (bust || ''));
      return new Promise((resolve, reject) => {
        let idx = 0, pending = 0, done = false, timer = 0, lastErr = null;
        const launch = () => {
          if (done || idx >= urls.length) return;
          const u = urls[idx++];
          pending++;
          if (!timer && idx < urls.length) {
            timer = setTimeout(() => { timer = 0; if (!done && pending < 2 && idx < urls.length) launch(); }, 900);
          }
          import(u).then(mod => {
            pending--;
            if (done) return;
            done = true; clearTimeout(timer); resolve(mod);
          }, err => {
            pending--; lastErr = err;
            if (done) return;
            if (idx < urls.length) launch();
            else if (pending === 0) { done = true; clearTimeout(timer); reject(lastErr || new Error('手势模块加载失败')); }
          });
        };
        launch();
      });
    }

    function withTimeout(promise, ms, msg) {
      let timer = 0;
      return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const e = new Error(msg); e.name = 'ModelTimeoutError'; reject(e);
          }, ms);
        })
      ]);
    }

    let assetPrefetch = null;   // 仅预下载资源（模块脚本 / 模型 / wasm），不初始化 wasm 引擎

    // 三路并行：模块脚本、7.8MB 模型、约 9.4MB wasm 二进制同时获取（本机缓存命中时 0 网络；未命中走多镜像对冲）
    function getAssets() {
      if (assetPrefetch) return assetPrefetch.promise;
      // 首次加载失败后重试时给所有 URL 加时间戳，绕过浏览器对失败请求 / 动态 import 的缓存
      const attempt = modelAttempts++;
      const bust = attempt > 0 ? ('?retry=' + Date.now() + '-' + attempt) : '';
      const simd = simdSupported();
      const modelRel = 'libs/hand_landmarker.task';
      const wasmRel = 'libs/wasm/vision_wasm_' + (simd ? 'internal' : 'nosimd_internal') + '.wasm';
      const MODEL_BYTES = 7819105, WASM_BYTES = simd ? 9423986 : 9294247;
      let modelFrac = 0, wasmFrac = 0, reported = 0;
      const tick = () => {
        const p = Math.round(modelFrac * 44 + wasmFrac * 44);
        if (p > reported) { reported = p; reportModelProgress(p); }
      };

      // 先读 CacheStorage：之前下载过就直接用本机字节，不再重复下载（升级代码也保留）
      const modelHit = cacheRead(modelRel, 7000000).then(buf => {
        if (buf && buf.byteLength >= 7000000) { modelFrac = 1; tick(); return buf; }
        return null;
      });
      const wasmHit = cacheRead(wasmRel, 8000000).then(buf => {
        if (buf && buf.byteLength >= 8000000) { wasmFrac = 1; tick(); return buf; }
        return null;
      });

      const visionPromise = importVision(bust);
      const modelPromise = modelHit.then(hit => hit || fetchBinaryMulti(
        modelRel, f => { modelFrac = Math.max(modelFrac, f); tick(); }, 55000, MODEL_BYTES, 0, bust
      ).then(buf => { cacheWrite(modelRel, buf); return buf; }));
      const wasmPromise = wasmHit.then(hit => hit || fetchBinaryMulti(
        wasmRel, f => { wasmFrac = Math.max(wasmFrac, f); tick(); }, 35000, WASM_BYTES, 1, bust
      ).then(buf => { cacheWrite(wasmRel, buf); return buf; })
        // wasm 预取失败（如老浏览器 / 代理拦截）不致命：退回让 MediaPipe 自己加载
        .catch(() => null));

      const promise = Promise.all([visionPromise, modelPromise, wasmPromise])
        .then(([vision, modelBuf, wasmBuf]) => ({ vision, modelBuf, wasmBuf }));
      const rec = { promise };
      assetPrefetch = rec;
      // 预取失败清掉缓存，下一次点击开启 / 预热会用新的 ?retry= 时间戳重新发起下载
      promise.catch(() => { if (assetPrefetch === rec) assetPrefetch = null; });
      return promise;
    }

    async function loadModel() {
      if (landmarker) {
        if (S.modelState !== 'ready') setModelState('ready', 100);
        return;
      }
      // 摄像头加载途中切换设备 / 预热与点击开启并发：共用同一个加载过程，避免重复下载和创建 MediaPipe 实例
      if (loadModel._p) return loadModel._p;
      const p = (async () => {
        S.modelError = '';
        // 预取阶段可能已经把进度推到 88%：不要重置回 0，避免进度条倒退
        if (S.modelState !== 'loading') setModelState('loading', 0);

        let modelBuf = null, wasmBuf = null;
        try {
          const assets = await getAssets();
          modelBuf = assets.modelBuf; wasmBuf = assets.wasmBuf;
          const vision = assets.vision;
          const fileset = await vision.FilesetResolver.forVisionTasks(libUrl('libs/wasm'));
          reportModelProgress(88);

          const modelBytes = new Uint8Array(modelBuf);
          // 统一优先 CPU 推理：不跟 Three.js 抢 WebGL / GPU，也避免部分手机浏览器 GPU delegate 初始化成功却不出检测结果；失败再自动回退 GPU
          const order = ['CPU', 'GPU'];
          let lastErr = null, wasmForCreate = wasmBuf;
          for (const delegate of order) {
            try {
              // MediaPipe 的 wasm loader 支持 Module.wasmBinary：把已经并行下载好的 wasm 直接交给它，省掉二次网络请求
              if (wasmForCreate) {
                try { window.Module = { wasmBinary: wasmForCreate }; } catch (e) {}
              }
              const inst = await withTimeout(vision.HandLandmarker.createFromOptions(fileset, {
                baseOptions: { modelAssetBuffer: modelBytes, delegate },
                runningMode: 'VIDEO', numHands: 1,
                // 阈值放低：暗光 / 手离得稍远时更不容易丢帧
                minHandDetectionConfidence: .30,
                minHandPresenceConfidence: .30,
                minTrackingConfidence: .35
              }), 22000, '手势引擎初始化超时，请检查网络后重试');
              if (landmarker) { try { if (inst.close) inst.close(); } catch (e) {} break; }
              landmarker = inst;
              S.delegate = delegate; lastErr = null; wasmForCreate = null;
              break;
            } catch (e) {
              lastErr = e; wasmForCreate = null;
              try { if (window.Module && window.Module.wasmBinary) window.Module = undefined; } catch (e2) {}
            }
          }
          try { if (window.Module) window.Module = undefined; } catch (e) {}
          if (!landmarker) throw lastErr || new Error('手势模型初始化失败');
        } catch (e) {
          // 资产已经到手却初始化失败：可能是本机缓存损坏 / 浏览器不支持，清理缓存并丢弃已下载引用，
          // 这样下一次点击重试会重新拉一份干净的字节，而不是反复复用坏缓存
          if (modelBuf || wasmBuf) {
            await Promise.all([
              cacheDrop('libs/hand_landmarker.task'),
              cacheDrop('libs/wasm/vision_wasm_internal.wasm'),
              cacheDrop('libs/wasm/vision_wasm_nosimd_internal.wasm')
            ]);
            assetPrefetch = null;
          }
          throw e;
        }
        S.modelError = '';
        setModelState('ready', 100);
      })();
      loadModel._p = p;
      // 只清理「自己」这份缓存：超时后重试已换上新加载过程时，旧加载失败不能把新的缓存清掉
      p.catch(e => {
        if (loadModel._p === p) loadModel._p = null;
        if (!landmarker) {
          S.modelError = e && e.message ? e.message : String(e);
          setModelState('error');
        }
      });
      return p;
    }

    // 开场一开始只预下载资源：不初始化 wasm 引擎，几乎不占主线程，不会让开场文字 / 树体卡顿
    function prefetch() {
      if (landmarker) {
        if (S.modelState !== 'ready') setModelState('ready', 100);
        return Promise.resolve(true);
      }
      if (loadModel._p) return loadModel._p.then(() => true, () => false);
      S.modelError = '';
      if (S.modelState !== 'loading') setModelState('loading', 0);
      return getAssets().then(() => true, e => {
        if (!landmarker && !loadModel._p) {
          S.modelError = e && e.message ? e.message : String(e);
          setModelState('error');
        }
        return false;
      });
    }

    // 后台静默预热（下载 + 初始化引擎）：不改变摄像头状态 S.status，只更新模型状态；失败也不抛到控制台
    function preload() {
      if (landmarker) {
        if (S.modelState !== 'ready') setModelState('ready', 100);
        return Promise.resolve(true);
      }
      return loadModel().then(() => true, () => false);
    }

    let starting = false, startGen = 0;

    async function start(deviceId) {
      if (S.active) return true;
      if (starting) return false;
      starting = true;
      const gen = ++startGen;
      let myStream = null;
      // 只清理「本次启动」创建的流：并发启动（如模型还在加载时切换摄像头）时不能误杀后一次启动刚打开的摄像头
      const dropMine = () => {
        try { if (myStream) myStream.getTracks().forEach(t => t.stop()); } catch (err) {}
        try { if (video && myStream && video.srcObject === myStream) video.srcObject = null; } catch (err) {}
        if (stream === myStream) stream = null;
      };
      try {
        stage('camera');
        S.errCode = ''; S.err = '';
        if (location.protocol === 'file:') {
          const e = new Error('file protocol'); e.name = 'SecurityError'; throw e;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          const e = new Error('mediaDevices unavailable'); e.name = 'SecurityError'; throw e;
        }
        // 逐级放宽约束：触屏设备用 640×480（识别帧率更高、发热更少），桌面用 720p 高清
        const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        const hd = coarse
          ? { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
        // 手机端手势推理节流到约 18fps：CPU 推理单帧耗时较长，留出时间给 3D 渲染，画面更顺、发热更低；桌面保持逐帧
        minDetectInterval = coarse ? 55 : 0;
        const tries = [];
        if (deviceId) {
          tries.push({ deviceId: { exact: deviceId }, ...hd });
          tries.push({ deviceId: { ideal: deviceId }, ...hd });
        }
        tries.push({ ...hd, facingMode: { ideal: 'user' } });
        tries.push({ ...hd });
        tries.push(true);
        let lastErr = null;
        for (const vc of tries) {
          try {
            myStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: vc });
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            const code = classifyError(err);
            // 权限被拒 / 无设备 / 被占用：不必再试更宽松的约束
            if (code === 'denied' || code === 'notfound' || code === 'busy' || code === 'insecure') throw err;
          }
        }
        if (lastErr) throw lastErr;
        // 等待授权期间若被取消（停止 / 切设备 / 卸载），立即释放这条流，避免摄像头指示灯一直亮
        if (gen !== startGen) { dropMine(); return false; }
        stream = myStream;
        video.muted = true;
        try { video.playsInline = true; video.setAttribute('playsinline', ''); } catch (e) {}
        video.srcObject = stream;
        try { await video.play(); } catch (e) {
          // iOS / 微信偶发拦截自动播放：下一次触摸页面时恢复播放，保证后续检测循环能拿到帧
          const resume = () => { if (video && video.srcObject) video.play().catch(() => {}); };
          document.addEventListener('pointerdown', resume, { once: true });
        }
        if (!visBound) {
          visBound = true;
          document.addEventListener('visibilitychange', () => {
            if (S.active && !document.hidden && video && video.paused) video.play().catch(() => {});
          });
        }
        if (gen !== startGen) { dropMine(); return false; }
        // 摄像头被拔掉 / 休眠 / 被系统收回时，自动回到未开启状态，避免一直显示「已开启」却识别不到
        const vt = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
        if (vt) vt.addEventListener('ended', () => { if (S.active) stop(); });
        // 状态从「开启摄像头」切到「加载模型」放在真正要等模型的这一刻：后台预热时不会污染摄像头状态
        stage('loading');
        let modelTimer = 0;
        const modelPromise = loadModel();
        try {
          await Promise.race([
            modelPromise,
            new Promise((_, reject) => {
              modelTimer = setTimeout(() => {
                // 加载超时（常见于网络卡死导致动态 import 一直挂起）：丢掉这份缓存，
                // 让用户点重试时能带着新的 ?retry= 时间戳重新发起加载，而不是永远复用同一个挂起的 Promise
                if (loadModel._p === modelPromise) loadModel._p = null;
                const e = new Error('手势模型加载超时，请检查网络后重试');
                e.name = 'ModelTimeoutError'; reject(e);
              }, 90000);
            })
          ]);
        } finally { clearTimeout(modelTimer); }
        if (gen !== startGen) { dropMine(); return false; }
        // 等模型的这段时间里摄像头可能被拔掉 / 被系统回收：轨道已结束时不能把状态挂成「运行中」却永远没有画面
        const vtAfter = myStream && myStream.getVideoTracks && myStream.getVideoTracks()[0];
        if (!vtAfter || vtAfter.readyState === 'ended') {
          const e = new Error('camera track ended during model load');
          e.name = 'NotReadableError'; throw e;
        }
        S.active = true; S.err = ''; S.errCode = '';
        lastVideoTime = -1; lastHandAt = 0; lastDetectAt = 0; noFrameSince = 0; detectFail = 0; smooth = null;
        stage('running');
        if (cbs.onStart) cbs.onStart();
        loop();
        return true;
      } catch (e) {
        if (gen !== startGen) {
          // 过期启动（已被停止 / 被新一次启动取代）：只回收自己的流，不改全局状态
          dropMine();
          return false;
        }
        S.err = e && e.message ? e.message : String(e);
        S.errCode = classifyError(e);
        stage('error');
        if (cbs.onError) cbs.onError(S.errCode);
        stop(true);
        return false;
      } finally {
        if (gen === startGen) starting = false;
      }
    }

    function stop(keepStatus) {
      startGen++;
      starting = false;
      S.active = false;
      cancelAnimationFrame(raf);
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      try { video.srcObject = null; } catch (e) {}
      clear();
      S.gesture = '';
      if (!keepStatus) stage('idle');
    }

    function clear() {
      palmHist.length = 0;
      resetHold();
      pickCand.active = false; pickCand.fired = false;
      shapeCand.active = false; shapeCand.fired = false;
      if (cbs && cbs.onCursor) { try { cbs.onCursor(0, 0, false); } catch (e) {} }
      if (!octx || !overlay) return;
      octx.clearRect(0, 0, overlay.width, overlay.height);
      S.cursor.v = false;
    }

    function resetHold() { hold = { name: '', since: 0, fired: false }; }

    function fire(name, need, now, fn, cool) {
      if ((cooldown[name] || 0) > now) return false;
      if (hold.name !== name) { hold = { name, since: now, fired: false }; return false; }
      if (!hold.fired && now - hold.since >= need) {
        hold.fired = true; cooldown[name] = now + (cool || 1500);
        try { fn(); } catch (e) { console.warn(e); }
        return true;
      }
      return false;
    }

    function loop() {
      if (!S.active) return;
      raf = requestAnimationFrame(loop);
      if (!video) return;
      const now = performance.now();
      if (video.paused && now - lastPlayTry > 1200) { lastPlayTry = now; video.play().catch(() => {}); }
      if (video.readyState < 2) {
        // 摄像头轨道已建立但迟迟不出帧（部分手机省电模式 / 系统相机占用）：给出可见提示而不是静默黑窗口
        if (!noFrameSince) noFrameSince = now;
        if (cbs.onDiag && now - noFrameSince > 4500 && now - lastDiagAt > 1500) {
          lastDiagAt = now;
          cbs.onDiag({ hand: false, luma: null, noVideo: true });
        }
        return;
      }
      noFrameSince = 0;
      const changed = video.currentTime !== lastVideoTime;
      // 正常按新帧检测；若某些浏览器在 MediaStream 下 currentTime 不更新，则退化为 ~12fps 定时检测，避免永远识别不到手
      if (!changed) {
        if (now - lastDetectAt < 80) return;
      } else {
        lastVideoTime = video.currentTime;
        if (minDetectInterval && lastDetectAt && now - lastDetectAt < minDetectInterval) return;
      }
      lastDetectAt = now;
      let res;
      const t0 = performance.now();
      try {
        res = landmarker.detectForVideo(video, now);
        detectFail = 0;
      } catch (e) {
        if (++detectFail === 8 && cbs.onDiag) cbs.onDiag({ hand: false, luma: sampleLuma(), detectError: true });
        return;
      }
      S.latency = performance.now() - t0;
      if (cbs.onLatency) cbs.onLatency(S.latency);
      const hand = res && res.landmarks && res.landmarks[0];
      if (!hand) {
        if (now - lastHandAt > 320) { clear(); S.gesture = ''; resetHold(); }
        if (cbs.onDiag && now - lastDiagAt > 500) {
          lastDiagAt = now;
          cbs.onDiag({ hand: false, luma: sampleLuma() });
        }
        return;
      }
      const gap = now - lastHandAt;
      lastHandAt = now;
      if (gap > 400) smooth = null;   // 丢手一段时间后重新检测到：直接贴新手位，不从旧位置慢慢追
      const pts = smoothPoints(hand);
      handPts = pts;
      recognise(pts, now);
      draw(pts, res);
    }

    function smoothPoints(hand) {
      if (!smooth) smooth = hand.map(p => ({ x: p.x, y: p.y, z: p.z || 0 }));
      else {
        for (let i = 0; i < hand.length; i++) {
          const p = hand[i], s = smooth[i];
          const d = Math.hypot(p.x - s.x, p.y - s.y);
          const a = Math.min(.92, .52 + d * 9);
          s.x += (p.x - s.x) * a; s.y += (p.y - s.y) * a; s.z += ((p.z || 0) - s.z) * a;
        }
      }
      return smooth;
    }

    function angleDeg(a, b, c) {
      const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
      const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1e-6;
      return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / len))) * 180 / Math.PI;
    }
    function isExtended(l, mcp, pip, tip) {
      if (dist(l[0], l[tip]) > dist(l[0], l[pip]) * 1.07) return true;
      // 低分辨率 / 手指略朝镜头时距离比例会变小，补一个「指节伸直」判定
      return angleDeg(l[mcp], l[pip], l[tip]) > 148 && dist(l[0], l[tip]) > dist(l[0], l[mcp]) * 1.12;
    }
    // 与 CSS 的 #cam { width:100%; height:100%; object-fit:cover } 保持一致：
    // 把视频归一化坐标映射到摄像头窗口内（扣除 cover 裁切），避免骨架/光标和手错位
    function viewMap() {
      const ew = (overlay && overlay.clientWidth) || 640;
      const eh = (overlay && overlay.clientHeight) || 480;
      const vw = (video && video.videoWidth) || 640;
      const vh = (video && video.videoHeight) || 480;
      const scale = Math.max(ew / vw, eh / vh);
      const dw = vw * scale, dh = vh * scale;
      return { ew, eh, dw, dh, ox: (dw - ew) / 2, oy: (dh - eh) / 2 };
    }

    function recognise(l, now) {
      const scale = dist(l[0], l[9]) || .16;
      const ext = {
        index: isExtended(l, 5, 6, 8),
        middle: isExtended(l, 9, 10, 12),
        ring: isExtended(l, 13, 14, 16),
        pinky: isExtended(l, 17, 18, 20)
      };
      const thumbP = dist(l[4], l[17]) / scale;
      const thumbC = dist(l[4], l[9]) / scale;   // 拇指尖到中指根（掌心）：内扣时贴近掌心，张开时远离
      // 拇指外展度：沿掌心法线方向（朝拇指一侧为正）。张开手掌时拇指伸到掌心外侧，
      // 投射值为明显正数；4 指内扣时拇指横贴掌心，投射值接近 0 甚至为负
      const ux = (l[9].x - l[0].x) / scale, uy = (l[9].y - l[0].y) / scale;
      const ix = (l[5].x - l[0].x) / scale, iy = (l[5].y - l[0].y) / scale;
      const tx = (l[4].x - l[0].x) / scale, ty = (l[4].y - l[0].y) / scale;
      const thSide = (ux * iy - uy * ix) >= 0 ? 1 : -1;
      const thumbLateral = (ux * ty - uy * tx) * thSide;
      // 拇指尖是否落在掌心多边形（腕点 + 四指根）内：内扣横贴掌心时最直接的几何特征
      const palmPoly = [l[0], l[5], l[9], l[13], l[17]];
      let tipInPalm = false;
      for (let i = 0, j = palmPoly.length - 1; i < palmPoly.length; j = i++) {
        const a = palmPoly[i], b = palmPoly[j];
        if (((a.y > l[4].y) !== (b.y > l[4].y)) &&
            (l[4].x < (b.x - a.x) * (l[4].y - a.y) / (b.y - a.y) + a.x)) tipInPalm = !tipInPalm;
      }
      // 只有「拇指尖贴近掌心 + 横向外展很小」同时成立才算内扣（4 指）；
      // 不再用单一食指间距阈值一刀切，五指张开时手略斜 / 离镜头近也不会被误认成 4 指
      const thumbFolded =
        (thumbC < .62 && thumbLateral < .24) ||
        (thumbC < .54 && thumbP < .90) ||
        (thumbLateral < .08 && thumbC < .72) ||
        (tipInPalm && thumbC < .72);
      const n = (ext.index ? 1 : 0) + (ext.middle ? 1 : 0) + (ext.ring ? 1 : 0) + (ext.pinky ? 1 : 0);
      const pinchD = dist(l[4], l[8]) / scale;
      const peace = ext.index && ext.middle && !ext.ring && !ext.pinky;
      // 1 / 2 / 3 / 4 指分别对应 圣诞树 / 星光云 / 圣诞花环 / 暖心（拇指内扣）
      const one = ext.index && !ext.middle && !ext.ring && !ext.pinky;
      const three = ext.index && ext.middle && ext.ring && !ext.pinky;
      const four = n === 4 && thumbFolded;
      const palm = n >= 4 && !four;
      const fist = n === 0;
      // OK / 捏合：拇指食指贴近即可取照片；其余三指伸直算标准 OK，姿势不标准判成捏合也照样能取
      const pinched = pinchD < .44;
      const ok = pinched && ext.middle && ext.ring && ext.pinky;
      const pinch = pinched && !ok && n >= 1 && !palm && !four;

      // 指尖光标（按 cover 裁切比例换算，再镜像到屏幕）
      const vm = viewMap();
      const dx = (l[8].x * vm.dw - vm.ox) / vm.ew;
      const dy = (l[8].y * vm.dh - vm.oy) / vm.eh;
      const cx = 1 - dx, cy = dy;
      S.cursor.x = innerWidth * (.5 + (cx - .5) * 1.1);
      S.cursor.y = innerHeight * (.5 + (cy - .5) * 1.1);
      S.cursor.v = true;
      if (cbs.onCursor) cbs.onCursor((S.cursor.x / innerWidth) * 2 - 1, (S.cursor.y / innerHeight) * 2 - 1, true);

      // 手势名
      let g = '';
      if (ok) g = 'ok'; else if (pinch) g = 'pinch';
      else if (palm) g = 'palm'; else if (fist) g = 'fist';
      else if (four) g = 'four'; else if (peace) g = 'two';
      else if (three) g = 'three'; else if (one) g = 'one';
      S.gesture = g;
      if (cbs.onGestureName) cbs.onGestureName(g);
      if (cbs.onDiag) cbs.onDiag({ hand: true, gesture: g, size: scale, edge: Math.min(l[8].x, 1 - l[8].x, l[8].y, 1 - l[8].y) < .055 });

      // 取照片：OK 与捏合共用同一套「稳定保持」判定；在 ok / pinch 之间抖动也不会清零重来
      const pickNow = ok || pinch;
      if (pickNow) {
        if (!pickCand.active || now - pickCand.lastSeen > 180) {
          pickCand = { active: true, since: now, lastSeen: now, fired: false, isOk: ok };
        } else {
          pickCand.lastSeen = now;
          if (ok) pickCand.isOk = true;
        }
        if (!pickCand.fired && now - pickCand.since >= 240 && now - lastPickAt > 1100) {
          pickCand.fired = true; lastPickAt = now;
          if (pickCand.isOk) { if (cbs.onOk) cbs.onOk(S.cursor.x, S.cursor.y); }
          else if (cbs.onPinch) cbs.onPinch(S.cursor.x, S.cursor.y);
        }
      } else if (pickCand.active && now - pickCand.lastSeen > 180) {
        pickCand.active = false; pickCand.fired = false;
      }

      // 张开手掌的「静止 / 移动」判定（全形态手掌旋转用）：
      // 近 460ms 内掌心横/纵向跨度超过 4% 画面宽度算「在移动」→ 旋转，不累计散开计时；
      // 停稳约 0.45 秒才触发「张开手掌 · 星光散落」（圣诞云 / 散开语境下由页面忽略散开）
      const palmX = 1 - (l[0].x + l[5].x + l[9].x + l[13].x + l[17].x) / 5;
      const palmY = (l[0].y + l[5].y + l[9].y + l[13].y + l[17].y) / 5;
      let palmMoving = false;
      if (palm) {
        palmHist.push({ t: now, x: palmX, y: palmY });
        while (palmHist.length && now - palmHist[0].t > 460) palmHist.shift();
        let minX = 9, maxX = -9, minY = 9, maxY = -9;
        for (let i = 0; i < palmHist.length; i++) {
          const p = palmHist[i];
          if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
        palmMoving = (maxX - minX) > .04 || (maxY - minY) > .04;
      } else palmHist.length = 0;
      if (cbs.onPose) {
        try { cbs.onPose((S.cursor.x / innerWidth) * 2 - 1, (S.cursor.y / innerHeight) * 2 - 1, !!palm, palmMoving); } catch (e) {}
      }

      if (hold.name && hold.name !== g) resetHold();
      if (pickCand.active) {
        resetHold();
      } else {
        if (palm) {
          if (palmMoving) resetHold();   // 手掌在移动 = 旋转，不累计「散开」的保持计时
          else fire('palm', 420, now, () => { if (cbs.onPalm) cbs.onPalm(); });
        }
        if (fist) fire('fist', 500, now, () => { if (cbs.onFist) cbs.onFist(); });
      }

      // 1 / 2 / 3 / 4 指：停稳约 0.34 秒切换到对应形态；
      // 带 170ms 容错，低帧率下识别在相邻帧抖一下不会清零重来
      const shapeN = pickCand.active ? 0 : (one ? 1 : peace ? 2 : three ? 3 : four ? 4 : 0);
      if (shapeN) {
        if (!shapeCand.active || shapeCand.n !== shapeN || now - shapeCand.lastSeen > 170) {
          shapeCand = { active: true, n: shapeN, since: now, lastSeen: now, fired: false };
        } else shapeCand.lastSeen = now;
        if (!shapeCand.fired && now - shapeCand.since >= 340) {
          shapeCand.fired = true;
          if (cbs.onShape) cbs.onShape(shapeN);
        }
      } else if (shapeCand.active && now - shapeCand.lastSeen > 170) {
        shapeCand.active = false; shapeCand.fired = false;
      }
    }
    let lastDiagAt = 0, diagCanvas = null, diagCtx = null;

    // 无手时采样画面平均亮度，用来提示「光线偏暗」
    function sampleLuma() {
      try {
        if (!diagCanvas) {
          diagCanvas = document.createElement('canvas');
          diagCanvas.width = 16; diagCanvas.height = 9;
          diagCtx = diagCanvas.getContext('2d', { willReadFrequently: true });
        }
        if (!video || video.readyState < 2) return 255;
        diagCtx.drawImage(video, 0, 0, 16, 9);
        const d = diagCtx.getImageData(0, 0, 16, 9).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114;
        return s / (d.length / 4);
      } catch (e) { return 255; }
    }

    function draw(l, res) {
      if (!octx) return;
      // 摄像头窗口尺寸会随响应式断点 / 实时镜头大小滑杆变化，每帧校准画布内部分辨率，避免拉伸错位
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const wantW = Math.max(2, Math.round(overlay.clientWidth * dpr));
      const wantH = Math.max(2, Math.round(overlay.clientHeight * dpr));
      if (overlay.width !== wantW || overlay.height !== wantH) { overlay.width = wantW; overlay.height = wantH; }
      const w = overlay.width, h = overlay.height;
      octx.clearRect(0, 0, w, h);
      // 按 object-fit:cover 的裁切比例映射，再与视频的 scaleX(-1) 一起镜像，骨架才能严丝合缝贴在手部
      const vm = viewMap();
      const X = p => (1 - ((p.x * vm.dw - vm.ox) / vm.ew)) * w;
      const Y = p => ((p.y * vm.dh - vm.oy) / vm.eh) * h;

      octx.lineCap = 'round'; octx.lineJoin = 'round';
      octx.shadowColor = 'rgba(86,255,142,.85)'; octx.shadowBlur = 7;
      octx.strokeStyle = 'rgba(122,255,166,.92)'; octx.lineWidth = Math.max(1.5, w / 260);
      octx.beginPath();
      LINKS.forEach(([a, b]) => { octx.moveTo(X(l[a]), Y(l[a])); octx.lineTo(X(l[b]), Y(l[b])); });
      octx.stroke();

      octx.shadowBlur = 4;
      for (let i = 0; i < l.length; i++) {
        octx.beginPath(); octx.arc(X(l[i]), Y(l[i]), Math.max(1.6, w / 300), 0, 7);
        octx.fillStyle = i === 8 ? '#eafff1' : 'rgba(170,255,200,.9)'; octx.fill();
      }
      // 指尖光圈
      const tx = X(l[8]), ty = Y(l[8]);
      octx.shadowBlur = 10; octx.strokeStyle = 'rgba(140,255,180,.55)'; octx.lineWidth = 1.2;
      octx.beginPath(); octx.arc(tx, ty, Math.max(7, w / 42), 0, 7); octx.stroke();
      octx.shadowBlur = 0;
      // 摄像头卡片左上角显示当前识别到的手势，方便确认手有没有被正确识别
      const label = { ok: 'OK 取照片', pinch: '捏合取照片', palm: '张开手掌', fist: '握拳', one: '1 指', two: '2 指', three: '3 指', four: '4 指' }[S.gesture];
      if (label) {
        const cssW = overlay.clientWidth || w;
        const k = w / cssW;
        const fs = Math.round((cssW < 190 ? 9 : 11) * k);
        octx.font = '600 ' + fs + 'px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
        octx.textBaseline = 'middle';
        const tw = octx.measureText(label).width;
        const bx = 6 * k, by = 6 * k, bh = fs + 7 * k;
        octx.fillStyle = 'rgba(6,14,10,.68)';
        octx.beginPath();
        if (octx.roundRect) octx.roundRect(bx, by, tw + 12 * k, bh, 5 * k);
        else octx.rect(bx, by, tw + 12 * k, bh);
        octx.fill();
        octx.fillStyle = 'rgba(214,255,228,.96)';
        octx.fillText(label, bx + 6 * k, by + bh / 2 + .5 * k);
      }
    }

    return {
      init, start, stop, preload, prefetch, loadModel, S, _recognise: recognise,
      get active() { return S.active; },
      get starting() { return starting; },
      get latency() { return S.latency; },
      get gesture() { return S.gesture; },
      get modelReady() { return !!landmarker; },
      async devices() {
        try {
          const list = await navigator.mediaDevices.enumerateDevices();
          return list.filter(d => d.kind === 'videoinput');
        } catch (e) { return []; }
      }
    };
  })();

  window.HandTracker = HandTracker;
})();
