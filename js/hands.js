/* 拾光圣诞 · MediaPipe 手势识别（本地模型） */
(function () {
  'use strict';

  const HandTracker = (function () {
    const S = {
      active: false, status: 'idle', gesture: '', latency: 0, err: '', errCode: '', delegate: '',
      cursor: { x: 0, y: 0, v: false }
    };

    function classifyError(e) {
      const name = e && e.name ? e.name : '';
      const msg = e && e.message ? String(e.message) : '';
      if (location.protocol === 'file:') return 'insecure';
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'insecure';
      if (S.status === 'loading' || /model|wasm|import|fetch|network|timeout/i.test(msg)) return 'model';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'notfound';
      if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') return 'constraint';
      return 'unknown';
    }
    let video = null, overlay = null, octx = null, landmarker = null, stream = null;
    let raf = 0, lastVideoTime = -1, lastHandAt = 0, cbs = {};
    let lastPlayTry = 0, visBound = false;
    let lastDetectAt = 0, noFrameSince = 0, detectFail = 0, modelAttempts = 0, minDetectInterval = 0;
    let smooth = null, hold = { name: '', since: 0, fired: false }, cooldown = {};
    let lastPinch = 9;
    let handPts = null;
    let waveLock = false, lastPalmT = 0, palmHist = [];
    // 挥手闸门：由页面按当前场景决定「挥手是否应该换形态」（例如星光散开 / 星光云旋转时不换）
    let waveGate = null, lastGated = false;
    function setWaveGate(fn) { waveGate = typeof fn === 'function' ? fn : null; lastGated = false; }

    // 挥手检测 v3：任意手型都可以挥手（不再要求张开手掌 / ≥3 指，快挥糊成拳头也能挥），
    // 用掌心（0/5/9/13/17 平均）的时间窗速度 + 单程摆幅判定：
    //  · 速度取约 100ms 窗口差分，抗单帧抖动和掉帧（10fps / 掉帧 300ms 也能算准）；
    //  · 一段摆动"快速掉头"或在端点"减速停住"都算完成：一次完整左右往返（甚至居中→右→左停住）就触发；
    //  · 两段方向相反、每段 ≥6% 画面宽、合计 ≥13% 画面宽、整轮 ≤1.5s → 换形态。
    function createWaveDetector(fire) {
      const FAST = .42, SLOW = .17, MIN_AMP = .06, MIN_SUM = .13, WIN = 1500, COOL = 1200;
      let hist = [], dir = 0, segStartX = 0, segStartT = 0, extX = 0, swings = [], firedT = -1e9, lastT = 0;
      function reset() { hist.length = 0; dir = 0; segStartX = 0; extX = 0; swings.length = 0; lastT = 0; }
      function windowVel(px, now) {
        let ref = null;
        for (let i = hist.length - 1; i >= 0; i--) {
          if (now - hist[i].t >= 90) { ref = hist[i]; break; }
        }
        if (!ref) return null;
        const dt = (now - ref.t) / 1000;
        if (dt > .55) return null;
        return { v: (px - ref.x) / dt, refX: ref.x };
      }
      function checkFire(now) {
        while (swings.length && now - swings[0].t1 > WIN) swings.shift();
        if (swings.length < 2) return false;
        const a = swings[swings.length - 2], b = swings[swings.length - 1];
        return a.dir !== b.dir && a.amp >= MIN_AMP && b.amp >= MIN_AMP &&
          a.amp + b.amp >= MIN_SUM && now - a.t0 <= WIN && now - firedT > COOL;
      }
      function feed(px, now) {
        if (lastT && now - lastT > 420) reset();   // 丢手/长时间掉帧：清空轨迹重新累计
        lastT = now;
        const m = hist.length ? windowVel(px, now) : null;
        hist.push({ t: now, x: px });
        while (hist.length > 18 || (hist.length && now - hist[0].t > 320)) hist.shift();
        if (!m) {
          if (dir === 0) segStartX = px;
          return { fire: false, speed: 0 };
        }
        const speed = Math.abs(m.v), d = m.v > 0 ? 1 : -1;
        if (dir === 0) {
          if (speed > FAST) { dir = d; segStartX = m.refX; segStartT = now; extX = px; }
          else segStartX = px;
          return { fire: false, speed };
        }
        if (dir > 0) { if (px > extX) extX = px; } else if (px < extX) extX = px;
        let fired = false;
        if (speed > FAST && d !== dir) {
          // 快速掉头：封存上一段摆动，从极值点开始反向新一段
          const turnX = extX, t0 = segStartT;
          const amp = Math.abs(turnX - segStartX);
          if (amp >= MIN_AMP) swings.push({ t0, t1: now, amp, dir });
          if (checkFire(now)) { fired = true; firedT = now; swings.length = 0; }
          dir = d; segStartX = turnX; segStartT = now; extX = px;
        } else if (speed < SLOW) {
          // 在端点减速/停住：这一段也算完成（不需要用户再反向挥一下才被计入）
          const amp = Math.abs(extX - segStartX);
          if (amp >= MIN_AMP) swings.push({ t0: segStartT, t1: now, amp, dir });
          if (checkFire(now)) { fired = true; firedT = now; swings.length = 0; }
          dir = 0; segStartX = px; segStartT = now; extX = px;
        }
        if (fired && fire) fire();
        return { fire: fired, speed };
      }
      return { feed, reset };
    }
    const waveDet = createWaveDetector(() => { if (cbs && cbs.onWave) cbs.onWave(); });

    const LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    let resizeBound = false;
    function init(videoEl, overlayEl, callbacks) {
      video = videoEl; overlay = overlayEl; octx = overlay.getContext('2d'); cbs = callbacks || {};
      resizeOverlay();
      if (!resizeBound) { resizeBound = true; window.addEventListener('resize', resizeOverlay); }
      if (cbs.onStatus) cbs.onStatus(S.status, S);   // 同步「开启手势 / 点击开启摄像头」初始界面状态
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
    function libUrl(rel) { return new URL(rel, document.baseURI).href; }

    async function loadModel() {
      if (landmarker) return;
      stage('loading');
      // 首次加载失败后重试时给模块 URL 加时间戳，绕过浏览器对失败动态 import 的缓存
      const bust = modelAttempts++ > 0 ? ('?retry=' + Date.now()) : '';
      const vision = await import(libUrl('libs/vision_bundle.mjs') + bust);
      const fileset = await vision.FilesetResolver.forVisionTasks(libUrl('libs/wasm'));
      const base = { modelAssetPath: libUrl('libs/hand_landmarker.task') };
      // 统一优先 CPU 推理：不跟 Three.js 抢 WebGL / GPU，也避免部分手机浏览器 GPU delegate 初始化成功却不出检测结果；失败再自动回退 GPU
      const order = ['CPU', 'GPU'];
      let lastErr = null;
      for (const delegate of order) {
        try {
          landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
            baseOptions: { ...base, delegate },
            runningMode: 'VIDEO', numHands: 1,
            // 阈值放低：暗光 / 手离得稍远时更不容易丢帧
            minHandDetectionConfidence: .30,
            minHandPresenceConfidence: .30,
            minTrackingConfidence: .35
          });
          S.delegate = delegate; lastErr = null; break;
        } catch (e) { lastErr = e; }
      }
      if (lastErr) throw lastErr;
    }

    let starting = false, startGen = 0;

    async function start(deviceId) {
      if (S.active) return true;
      if (starting) return false;
      starting = true;
      const gen = ++startGen;
      let myStream = null;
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
        if (gen !== startGen) { myStream.getTracks().forEach(t => t.stop()); return false; }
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
        if (gen !== startGen) {
          stream.getTracks().forEach(t => t.stop());
          if (video.srcObject === stream) video.srcObject = null;
          stream = null;
          return false;
        }
        // 摄像头被拔掉 / 休眠 / 被系统收回时，自动回到未开启状态，避免一直显示「已开启」却识别不到
        const vt = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
        if (vt) vt.addEventListener('ended', () => { if (S.active) stop(); });
        let modelTimer = 0;
        try {
          await Promise.race([
            loadModel(),
            new Promise((_, reject) => {
              modelTimer = setTimeout(() => {
                const e = new Error('手势模型加载超时，请检查网络后重试');
                e.name = 'ModelTimeoutError'; reject(e);
              }, 60000);
            })
          ]);
        } finally { clearTimeout(modelTimer); }
        if (gen !== startGen) {
          if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
          try { video.srcObject = null; } catch (e) {}
          return false;
        }
        S.active = true; S.err = ''; S.errCode = '';
        lastVideoTime = -1; lastHandAt = 0; lastDetectAt = 0; noFrameSince = 0; detectFail = 0; smooth = null;
        stage('running');
        if (cbs.onStart) cbs.onStart();
        loop();
        return true;
      } catch (e) {
        if (myStream && stream !== myStream) { try { myStream.getTracks().forEach(t => t.stop()); } catch (err) {} }
        if (gen === startGen) {
          S.err = e && e.message ? e.message : String(e);
          S.errCode = classifyError(e);
          stage('error');
          if (cbs.onError) cbs.onError(S.errCode);
          stop(true);
        }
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
      if (!keepStatus) stage('idle');
    }

    function clear() {
      waveDet.reset(); waveLock = false; palmHist.length = 0;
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

    function recognise(l, now) {
      const scale = dist(l[0], l[9]) || .16;
      const ext = {
        index: dist(l[0], l[8]) > dist(l[0], l[6]) * 1.12,
        middle: dist(l[0], l[12]) > dist(l[0], l[10]) * 1.12,
        ring: dist(l[0], l[16]) > dist(l[0], l[14]) * 1.12,
        pinky: dist(l[0], l[20]) > dist(l[0], l[18]) * 1.12
      };
      const thumbI = dist(l[4], l[5]) / scale;
      const thumbP = dist(l[4], l[17]) / scale;
      const thumbC = dist(l[4], l[9]) / scale;   // 拇指尖到中指根（掌心）：内扣时贴近掌心，张开时远离
      const thumbExt = thumbI > .58;
      // 「拇指内扣」：拇指尖贴近掌心，且离小指根部不远；用来把 4 指（暖心）和 5 指张开手掌（散开）分开
      const thumbFolded = thumbC < .50 && thumbP < 1.07;
      const n = (ext.index ? 1 : 0) + (ext.middle ? 1 : 0) + (ext.ring ? 1 : 0) + (ext.pinky ? 1 : 0);
      const pinchD = dist(l[4], l[8]) / scale;
      const peace = ext.index && ext.middle && !ext.ring && !ext.pinky;
      const ok = pinchD < .38 && ext.middle && ext.ring && ext.pinky;
      // 1 / 2 / 3 / 4 指分别对应 圣诞树 / 星光云 / 圣诞花环 / 暖心（拇指内扣）
      const one = ext.index && !ext.middle && !ext.ring && !ext.pinky;
      const three = ext.index && ext.middle && ext.ring && !ext.pinky;
      const four = n === 4 && thumbFolded;
      const palm = n >= 4 && !four;
      const fist = n === 0;

      // 指尖光标（镜像到屏幕）
      const cx = 1 - l[8].x, cy = l[8].y;
      S.cursor.x = innerWidth * (.5 + (cx - .5) * 1.1);
      S.cursor.y = innerHeight * (.5 + (cy - .5) * 1.1);
      S.cursor.v = true;
      if (cbs.onCursor) cbs.onCursor((S.cursor.x / innerWidth) * 2 - 1, (S.cursor.y / innerHeight) * 2 - 1, true);

      // 手势名
      let g = '';
      if (palm) g = 'palm'; else if (fist) g = 'fist';
      else if (ok) g = 'ok'; else if (pinchD < .38) g = 'pinch';
      else if (four) g = 'four'; else if (peace) g = 'two';
      else if (three) g = 'three'; else if (one) g = 'one';
      S.gesture = g;
      if (cbs.onGestureName) cbs.onGestureName(g);
      if (cbs.onDiag) cbs.onDiag({ hand: true, gesture: g, size: scale, edge: Math.min(l[8].x, 1 - l[8].x, l[8].y, 1 - l[8].y) < .055 });

      // 捏合：瞬间触发。标准 OK 手势（其余三指伸直）已经由 onOk 负责，这里不再重复触发，
      // 否则"捏合开框 → 320ms 后 OK 保持再触发"会把刚打开的照片当成"再比一次"立刻放下
      if (n >= 2 && !ok && pinchD < .36 && lastPinch >= .36 && now - (cooldown.pinch || 0) > 0) {
        cooldown.pinch = now + 1100;
        if (cbs.onPinch) cbs.onPinch(S.cursor.x, S.cursor.y);
        if (window.XmasAudio) XmasAudio.chime(true);
      }
      lastPinch = pinchD;

      // 挥手检测 v3：任意手型都可以挥（不再要求张开手掌 / ≥3 指）；掌心水平速度 + 单程摆幅
      const palmX = 1 - (l[0].x + l[5].x + l[9].x + l[13].x + l[17].x) / 5;
      const palmY = (l[0].y + l[5].y + l[9].y + l[13].y + l[17].y) / 5;
      const gated = !!(waveGate && !waveGate());
      // 进入 / 离开「旋转语境」时清空挥手轨迹，避免切换瞬间把残留摆动拼成一次假挥手
      if (gated !== lastGated) { waveDet.reset(); lastGated = gated; }
      const waveRes = waveDet.feed(palmX, now);
      if (palm) lastPalmT = now;
      else if (waveLock && now - lastPalmT > 320) waveLock = false;
      if (waveRes.fire) {
        if (gated) {
          // 正在旋转星海 / 星光云：这次挥动只用于旋转，不换形态（通知页面可给一次轻提示）
          if (cbs.onWaveBlocked) { try { cbs.onWaveBlocked(); } catch (e) {} }
        } else if (cbs.onWave) {
          cbs.onWave();
        }
        // 刚挥完手：在手离开当前姿态前锁住保持类手势，避免挥完立刻误触 散开 / 比数字 / OK / 握拳
        waveLock = palm;
        hold = { name: g || 'waveLock', since: now, fired: true };
      } else if (waveRes.speed > .36 && !hold.fired) {
        // 手在快速横向移动时不累计"保持"计时，避免挥手途中误触其它手势
        resetHold();
      }
      // 松手/换成别的手势即重置保持状态：再比一次同一个手势才能再次触发
      if (hold.name && hold.name !== 'waveLock' && hold.name !== g) resetHold();

      // 张开手掌的「静止 / 移动」判定（全形态手掌旋转用）：
      // 近 460ms 内掌心横/纵向跨度超过 4% 画面宽度算「在移动」→ 旋转，不累计散开计时；
      // 停稳约 0.45 秒才触发「张开手掌 · 星光散落」（圣诞云 / 散开语境下由页面忽略散开）
      let palmMoving = false;
      if (palm && !waveLock) {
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
        try { cbs.onPose((S.cursor.x / innerWidth) * 2 - 1, (S.cursor.y / innerHeight) * 2 - 1, !!(palm && !waveLock), palmMoving); } catch (e) {}
      }

      if (palm) {
        if (waveLock) hold = { name: 'palm', since: now, fired: true };
        else if (palmMoving) resetHold();   // 手掌在移动 = 旋转，不累计"散开"的保持计时
        else fire('palm', 420, now, () => { if (cbs.onPalm) cbs.onPalm(); });
      }
      if (fist) fire('fist', 500, now, () => { if (cbs.onFist) cbs.onFist(); });
      if (ok) fire('ok', 320, now, () => { if (cbs.onOk) cbs.onOk(S.cursor.x, S.cursor.y); });
      // 1 / 2 / 3 / 4 指：停稳约 0.34 秒切换到对应形态（冷却 0.8 秒，方便连续切形态）
      const shapeHold = n => fire(['', 'one', 'two', 'three', 'four'][n], 340, now, () => { if (cbs.onShape) cbs.onShape(n); }, 800);
      if (one) shapeHold(1);
      else if (peace || n === 2 && g === 'two') shapeHold(2);
      else if (three) shapeHold(3);
      else if (four) shapeHold(4);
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
      const w = overlay.width, h = overlay.height;
      octx.clearRect(0, 0, w, h);
      const X = p => (1 - p.x) * w, Y = p => p.y * h;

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
    }

    return {
      init, start, stop, S, setWaveGate,
      _makeWaveDetector: createWaveDetector, _recognise: recognise,
      get active() { return S.active; },
      get starting() { return starting; },
      get latency() { return S.latency; },
      get gesture() { return S.gesture; },
      get waveGate() { return waveGate; },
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
