/* ==========================================================================
   开场仪式：
   1) 载入层淡出后，只有一棵正在生长的圣诞树（全部 UI 隐藏）
   2) 右侧（手机端顶部居中）以手写体 Long Cang 逐行浮现：
        小栗子，
        圣诞快乐，
        我要每一年都陪着你。
        我们还有一辈子呢！
      每行间隔约 0.8 秒；每个字 3D 翻转上浮 + 由模糊变清晰，整行落定后金光扫过
   3) 全部文字完全落定后停留 2 秒，再上浮模糊淡出
   4) 正式开场：星尘光环从树心扩散，按键 / 面板 / 导航按节奏错峰登场
   ========================================================================== */
(function () {
  'use strict';

  var PHRASE = {
    to: '小栗子，',
    lines: ['圣诞快乐，', '我要每一年都陪着你。', '我们还有一辈子呢！']
  };

  var FAST = /[?&](fast|skipintro)=1/.test(location.search);
  var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var START_DELAY = 560;     // 第一行开始出现（相对开场文字层启动，让树冠先长出一小截）
  var LINE_GAP = 800;        // 相邻两行开始出现的间隔（约 0.8 秒）
  var CHAR_STAGGER = 42;     // 同一行内逐字错峰间隔 ms
  var CHAR_MS = 880;         // 单字浮现动画时长（与 intro.css poetryCharIn 一致）
  var HOLD_MS = 2080;        // 最后一行完全落定后完整停留 2 秒（预留 1 帧动画落定余量）
  var FADE_LEAD = 520;       // 文字开始淡出后多久拉开 UI 大幕
  var FADE_MS = 940;         // 文字淡出时长
  var FX_DURATION = 1900;    // 星尘揭幕时长

  var started = false;
  var done = false;
  var runId = 0;
  var timers = [];
  var fxRaf = 0;
  var onDoneCb = null;
  var onSettledCb = null;   // 三行祝福全部落定（进入 2 秒停留）时回调：用于启动已预取模型的引擎初始化

  function $(sel) { return document.querySelector(sel); }

  function schedule(fn, ms, run) {
    var id = setTimeout(function () {
      timers = timers.filter(function (t) { return t !== id; });
      if (run !== undefined && run !== runId) return;
      try { fn(); } catch (err) { console.error('[intro]', err); fallbackReveal(); }
    }, ms);
    timers.push(id);
    return id;
  }

  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
    if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = 0; }
  }

  function waitFonts(ms) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve(false);
    var sample = PHRASE.to + PHRASE.lines.join('');
    try {
      var load = document.fonts.load('400 30px "Long Cang"', sample).then(function () {
        return document.fonts.check('400 30px "Long Cang"', sample);
      }).catch(function () { return false; });
      var timeout = new Promise(function (resolve) { setTimeout(function () { resolve(false); }, ms); });
      return Promise.race([load, timeout]);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function setOpeningFocus(on) {
    try { if (window.Engine && window.Engine.setOpeningFocus) window.Engine.setOpeningFocus(on); } catch (e) {}
  }

  function fallbackReveal() {
    try {
      setOpeningFocus(false);
      document.body.classList.remove('intro-pending');
      document.body.classList.add('ui-reveal', 'intro-done');
      var ov = $('#introPoetry');
      if (ov) ov.classList.add('hidden');
      done = true;
      onSettledCb = null;
      if (onDoneCb) { var cb = onDoneCb; onDoneCb = null; cb(); }
    } catch (e) {}
  }

  /* ---------- 逐行浮现：每字 3D 上浮 + 模糊渐清，整行落定后金光扫过 ---------- */
  function fillLine(el, text, lineIdx) {
    el.textContent = '';
    el.dataset.text = text;
    el.classList.remove('is-in');
    el.classList.add('poetry-line');
    el.style.setProperty('--line-i', String(lineIdx));
    var chars = Array.from(text);
    chars.forEach(function (ch, i) {
      var s = document.createElement('span');
      s.className = 'poetry-ch';
      s.textContent = ch;
      s.style.setProperty('--ci', String(i));
      el.appendChild(s);
    });
    // 最后一个字完全显形后再扫一道金光，避免流光提前带出还没出现的字
    el.style.setProperty('--sheen-delay', ((chars.length - 1) * CHAR_STAGGER + CHAR_MS - 180) + 'ms');
    return chars.length;
  }

  function playPoetry(run) {
    var overlay = $('#introPoetry');
    var toEl = $('#poetryTo');
    var linesEl = $('#poetryLines');
    if (!overlay || !toEl || !linesEl) { fallbackReveal(); return; }

    overlay.classList.remove('hidden', 'is-fading', 'is-visible');
    linesEl.innerHTML = '';

    var lineEls = [toEl];
    var lineCounts = [fillLine(toEl, PHRASE.to, 0)];
    PHRASE.lines.forEach(function (lineText, i) {
      var lineDiv = document.createElement('div');
      linesEl.appendChild(lineDiv);
      lineEls.push(lineDiv);
      lineCounts.push(fillLine(lineDiv, lineText, i + 1));
    });

    // 触发重排，保证 opacity 0 → 1 的淡入过渡生效
    void overlay.offsetWidth;
    overlay.classList.add('is-visible');

    var lastEnd = START_DELAY;
    lineEls.forEach(function (el, i) {
      var count = lineCounts[i] || 1;
      var at = START_DELAY + i * LINE_GAP;
      schedule(function () { el.classList.add('is-in'); }, at, run);
      var end = at + (count - 1) * CHAR_STAGGER + CHAR_MS;
      if (end > lastEnd) lastEnd = end;
    });

    // 三行祝福全部落定、整行金光扫过开始的同时：通知外部可以初始化已预取的手势模型了
    // （模型字节已在开场 0 秒起后台下载；此时只做引擎初始化，不申请摄像头）
    schedule(function () {
      if (onSettledCb) { var settled = onSettledCb; onSettledCb = null; try { settled(); } catch (e) {} }
    }, lastEnd, run);

    // 最后一行完全落定 → 完整停留 2 秒 → 文字上浮模糊淡出
    schedule(function () {
      setOpeningFocus(false);
      overlay.classList.add('is-fading');
      overlay.classList.remove('is-visible');

      // 文字淡出一半时拉开界面大幕，同时星尘从树心扩散
      schedule(function () {
        document.body.classList.remove('intro-pending');
        document.body.classList.add('ui-reveal');
        runRevealFx();
      }, FADE_LEAD, run);

      // 文字完全消失
      schedule(function () {
        overlay.classList.add('hidden');
        overlay.classList.remove('is-fading');
        toEl.textContent = '';
        toEl.removeAttribute('data-text');
        toEl.classList.remove('poetry-line', 'is-in');
        linesEl.innerHTML = '';
        document.body.classList.add('intro-done');
        done = true;
        if (onDoneCb) { var cb = onDoneCb; onDoneCb = null; cb(); }
      }, FADE_MS + 40, run);
    }, lastEnd + HOLD_MS, run);
  }

  /* ---------- 星尘揭幕：树心冲击光环 + 放射星屑 + 全屏飘落金尘 ---------- */
  function runRevealFx() {
    if (REDUCED) return;
    var cv = $('#revealFx');
    if (!cv) return;
    var ctx = cv.getContext && cv.getContext('2d');
    if (!ctx) return;

    if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = 0; }

    var w = window.innerWidth || 1280;
    var h = window.innerHeight || 720;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cv.classList.add('on');

    var mobile = w < 700;
    var cx = w * 0.5;
    var cy = h * 0.5;
    var maxR = Math.min(w, h) * (mobile ? 0.68 : 0.6);
    var burstN = mobile ? 58 : 108;
    var dustN = mobile ? 24 : 52;

    function rnd(a, b) { return a + Math.random() * (b - a); }

    var burst = [];
    for (var i = 0; i < burstN; i++) {
      var ang = rnd(0, Math.PI * 2);
      var sp = rnd(0.42, 1.18) * maxR;
      burst.push({
        ang: ang, speed: sp,
        size: rnd(0.9, 2.7),
        delay: rnd(0, 0.16),
        life: rnd(0.7, 1.32),
        warm: Math.random(),
        curl: rnd(-0.26, 0.26)
      });
    }

    var dust = [];
    for (var j = 0; j < dustN; j++) {
      dust.push({
        x: rnd(-0.04, 1.04) * w,
        y: rnd(0.26, 0.74) * h,
        r: rnd(0.6, 1.8),
        delay: rnd(0.06, 0.55),
        life: rnd(0.62, 1.02),
        tw: rnd(0, 6.28),
        drift: rnd(14, 46)
      });
    }

    var t0 = performance.now();

    function frame(now) {
      var ms = now - t0;
      var T = ms / 1000;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      // 两圈星尘光环
      for (var k = 0; k < 2; k++) {
        var p = Math.max(0, Math.min(1, (T - k * 0.14) / 1.06));
        if (p > 0 && p < 1) {
          var r = maxR * (1 - Math.pow(1 - p, 3)) * (k ? 0.82 : 1);
          var a = Math.pow(1 - p, 1.65) * (k ? 0.28 : 0.52);
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.lineWidth = (k ? 1 : 2.4) * (1 - p * 0.62);
          ctx.strokeStyle = 'rgba(248,212,123,' + a.toFixed(3) + ')';
          ctx.shadowColor = 'rgba(248,212,123,.85)';
          ctx.shadowBlur = 16;
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;

      // 放射星屑（带拖尾）
      for (var b = 0; b < burst.length; b++) {
        var s = burst[b];
        var age = T - s.delay;
        if (age <= 0 || age >= s.life) continue;
        var bp = age / s.life;
        var ease = 1 - Math.pow(1 - bp, 2.2);
        var dist = s.speed * ease;
        var ba = s.ang + s.curl * bp;
        var x = cx + Math.cos(ba) * dist;
        var y = cy + Math.sin(ba) * dist * 0.86 - Math.sin(bp * Math.PI) * 18;
        var tail = Math.min(dist, 22 + s.speed * 0.045 * (1 - bp));
        var ba2 = ba - s.curl * 0.12;
        var px = cx + Math.cos(ba2) * Math.max(0, dist - tail);
        var py = cy + Math.sin(ba2) * Math.max(0, dist - tail) * 0.86;
        var alpha = Math.sin(Math.min(1, bp) * Math.PI) * (0.55 + s.warm * 0.4);
        var col = s.warm > 0.62
          ? 'rgba(255,248,226,' + alpha.toFixed(3) + ')'
          : (s.warm > 0.25
            ? 'rgba(248,212,123,' + alpha.toFixed(3) + ')'
            : 'rgba(233,200,132,' + alpha.toFixed(3) + ')');
        ctx.strokeStyle = col;
        ctx.lineWidth = s.size * (1 - bp * 0.55);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(x, y, s.size * 0.62 * (1 - bp * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }

      // 全屏飘落的细小金尘 / 十字星芒
      for (var d = 0; d < dust.length; d++) {
        var m = dust[d];
        var dage = T - m.delay;
        if (dage <= 0 || dage >= m.life) continue;
        var dp = dage / m.life;
        var dx = m.x + Math.sin(m.tw + dp * 3.2) * 14;
        var dy = m.y - dp * m.drift;
        var da = Math.sin(dp * Math.PI) * (0.28 + 0.55 * Math.pow(Math.abs(Math.sin(m.tw + dp * 9)), 2));
        var rad = m.r * (0.55 + 0.65 * Math.abs(Math.sin(m.tw + dp * 7)));
        ctx.fillStyle = 'rgba(255,236,188,' + da.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(dx, dy, rad, 0, Math.PI * 2);
        ctx.fill();
        if (m.r > 1.3) {
          ctx.strokeStyle = 'rgba(255,244,214,' + (da * 0.65).toFixed(3) + ')';
          ctx.lineWidth = 0.7;
          var l = rad * 3.4;
          ctx.beginPath();
          ctx.moveTo(dx - l, dy); ctx.lineTo(dx + l, dy);
          ctx.moveTo(dx, dy - l); ctx.lineTo(dx, dy + l);
          ctx.stroke();
        }
      }

      if (ms < FX_DURATION) {
        fxRaf = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, w, h);
        cv.classList.remove('on');
        fxRaf = 0;
      }
    }
    fxRaf = requestAnimationFrame(frame);
  }

  /* ---------- 对外入口 ---------- */
  function start(opts) {
    if (started) return;
    started = true;
    onDoneCb = opts && typeof opts.onDone === 'function' ? opts.onDone : null;
    onSettledCb = opts && typeof opts.onSettled === 'function' ? opts.onSettled : null;

    if (FAST) {
      skip();
      return;
    }

    // 竖屏手机：开场时让树暂时下移一点，给顶部手写祝福留出干净的天空区域
    setOpeningFocus(true);

    var run = ++runId;
    waitFonts(700).then(function (ready) {
      if (run !== runId) return;
      var overlay = $('#introPoetry');
      if (ready && overlay) overlay.classList.add('font-ready');
      if (!ready && document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () {
          if (run !== runId || !overlay) return;
          if (!overlay.classList.contains('is-fading')) overlay.classList.add('font-ready');
        }).catch(function () {});
      }
      try {
        playPoetry(run);
      } catch (e) {
        console.error('[intro]', e);
        fallbackReveal();
      }
    });
  }

  function skip() {
    clearTimers();
    runId += 1;
    onSettledCb = null;
    setOpeningFocus(false);
    var overlay = $('#introPoetry');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.classList.remove('is-visible', 'is-fading', 'font-ready');
      var toEl = $('#poetryTo'), linesEl = $('#poetryLines');
      if (toEl) {
        toEl.textContent = '';
        toEl.removeAttribute('data-text');
        toEl.classList.remove('poetry-line', 'is-in');
      }
      if (linesEl) linesEl.innerHTML = '';
    }
    var cv = $('#revealFx');
    if (cv) cv.classList.remove('on');
    document.body.classList.remove('intro-pending');
    document.body.classList.add('intro-done', 'ui-fast');
    done = true;
    if (onDoneCb) { var cb = onDoneCb; onDoneCb = null; cb(); }
  }

  window.IntroOpening = {
    start: start,
    skip: skip,
    playFx: runRevealFx,
    phrase: PHRASE,
    get busy() { return started && !done; },
    get done() { return done; }
  };
})();