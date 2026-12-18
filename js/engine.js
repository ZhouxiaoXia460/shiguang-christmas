/* 拾光圣诞 · 3D 星光引擎（Three.js）— 电影级渲染升级版 */
(function () {
  'use strict';

  const H = 8.7, R = 2.62, BASE_Y = -2.0;
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerpN = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const easeInOut = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const FAST = /[?&](fast|skipintro)=1/.test(location.search);

  // ===== 画质分档（参照 526★ config.js applyQuality：按设备能力自动选档，?quality=high|medium|low 可强制） =====
  const QUALITY = (function () {
    const tiers = {
      high:   { tier: 'high',   pixelRatio: 2,   samples: 4, particles: 1,    ornaments: 1,    snow: 1 },
      // 手机 / 平板默认档：保持 2x 像素比与接近满配的粒子 / 挂饰，不因竖屏就降成“糊树”
      medium: { tier: 'medium', pixelRatio: 2,   samples: 0, particles: .78,  ornaments: .82,  snow: .75 },
      low:    { tier: 'low',    pixelRatio: 1.5, samples: 0, particles: .52,  ornaments: .6,   snow: .5 }
    };
    const forced = new URLSearchParams(location.search).get('quality');
    let key;
    if (forced && Object.prototype.hasOwnProperty.call(tiers, forced)) key = forced;
    else {
      const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      const cores = navigator.hardwareConcurrency || 4;
      const dpr = window.devicePixelRatio || 1;
      if (coarse) {
        // 触屏设备：只有明确低配（少核且低分屏）才用低档；现代手机默认 2x 清晰档
        key = (cores <= 4 && dpr < 2) ? 'low' : 'medium';
      } else if (cores <= 4) key = 'medium';
      else key = 'high';
    }
    return Object.assign({ software: false }, tiers[key]);
  })();

  const defaults = {
    camScale: 135, orbs: 21, orn: 450, color: '随光',
    tree: 125, neb: 141, halo: 113, twinkle: 98,
    shadow: true, fire: true, ice: true, ornament: true, photoGlow: true, bells: true,
    autoRotate: true, speed: 1
  };

  const Engine = (function () {
    let renderer, scene, camera, world;
    let W = innerWidth, H2 = innerHeight, DPR = Math.min(devicePixelRatio || 1, QUALITY.pixelRatio);
    let renderScale = 1, lowFpsStreak = 0, highFpsStreak = 0, canvasEl = null;
    let inited = false;

    const settings = Object.assign({}, defaults);
    const state = { mode: 'tree', exploded: false, time: 0, hand: { nx: 0, ny: 0, active: false, palm: false, rotOn: false, baseNX: 0, baseNY: 0, baseY: 0, baseX: 0 } };

    let systems = [];                       // 粒子系统
    let orbs = [];                          // 照片星球
    let orbGroup, ornamentGroup, icePoints, fireGroup, snowList = [], nebulaGroup, ringGroup, wreathGroup;
    let starGroup, starMesh, shadowMesh, skyMesh, backGlow, shoots = [];
    let ornMeshes = [], ornTotal = 0, ornKindSeq = [];   // PBR 实例化挂饰
    let ornStates = [], ornIntroT = 9;      // 挂饰动态状态（飞散 / 归位 / 自转）与开场汇聚计时
    let treeLights = null;
    let photoURLs = [];
    let orbTextures = [];
    let spinner = { vx: 0, vy: 0, rotX: 0, manualT: -1e9 };
    let mouse = { x: -999, y: -999, nx: 0, ny: 0 };
    let cam = { zDist: 21, px: 0, py: 0, intro: 0, introDur: 3.6 };
    let hoverIdx = -1, orbHoverK = 0, modeDimCur = 1;
    let introPlayed = false;
    let skyTintCur = new THREE.Color(1.0, .94, .86);
    const SKY_TINTS = {
      tree: new THREE.Color(1.0, .94, .86),
      cloud: new THREE.Color(.60, .82, 1.0),
      wreath: new THREE.Color(.62, 1.0, .76),
      heart: new THREE.Color(1.0, .66, .76)
    };
    let stats = { fps: 60, cpu: 0, gpu: 0, lat: 0 };
    let onStats = null, onOrbClick = null;

    /* ---------- 纹理 ---------- */
    function glowTexture(soft) {
      const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      if (soft) {
        gr.addColorStop(0, 'rgba(255,255,255,.75)');
        gr.addColorStop(.4, 'rgba(255,255,255,.28)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
      } else {
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(.18, 'rgba(255,255,255,.95)');
        gr.addColorStop(.45, 'rgba(255,255,255,.32)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
      }
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }
    let TEX_GLOW, TEX_SOFT, TEX_DOT, TEX_FLARE;

    // 锐利颗粒纹理：大实心核心 + 极窄光晕（没有 mipmap，线性采样，颗粒边缘干净利落）
    function dotTexture() {
      const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(.50, 'rgba(255,255,255,1)');
      gr.addColorStop(.62, 'rgba(255,255,255,.84)');
      gr.addColorStop(.74, 'rgba(255,255,255,.14)');
      gr.addColorStop(.86, 'rgba(255,255,255,.015)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      return t;
    }

    // 四芒星闪光纹理（粒子闪光与星芒用）
    function flareTexture() {
      const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d'); g.translate(s / 2, s / 2);
      const core = g.createRadialGradient(0, 0, 0, 0, 0, 26);
      core.addColorStop(0, 'rgba(255,255,255,1)');
      core.addColorStop(.35, 'rgba(255,246,220,.65)');
      core.addColorStop(1, 'rgba(255,238,190,0)');
      g.fillStyle = core; g.beginPath(); g.arc(0, 0, 26, 0, 7); g.fill();
      function ray(ang, len, wid, al) {
        g.save(); g.rotate(ang);
        const lg = g.createLinearGradient(-len, 0, len, 0);
        lg.addColorStop(0, 'rgba(255,240,206,0)');
        lg.addColorStop(.42, 'rgba(255,242,212,' + (al * .5) + ')');
        lg.addColorStop(.5, 'rgba(255,255,255,' + al + ')');
        lg.addColorStop(.58, 'rgba(255,242,212,' + (al * .5) + ')');
        lg.addColorStop(1, 'rgba(255,240,206,0)');
        g.fillStyle = lg; g.fillRect(-len, -wid / 2, len * 2, wid); g.restore();
      }
      ray(0, 62, 3.2, .95); ray(Math.PI / 2, 62, 3.2, .95);
      ray(Math.PI / 4, 34, 2.0, .65); ray(-Math.PI / 4, 34, 2.0, .65);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    function starTexture() {
      const s = 512, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d'); g.translate(s / 2, s / 2);
      // 大光晕
      let gr = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
      gr.addColorStop(0, 'rgba(255,248,220,.95)');
      gr.addColorStop(.10, 'rgba(255,232,172,.42)');
      gr.addColorStop(.28, 'rgba(255,212,130,.11)');
      gr.addColorStop(.55, 'rgba(255,196,100,.03)');
      gr.addColorStop(1, 'rgba(255,190,90,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, s / 2, 0, 7); g.fill();
      // 星芒射线（十字长 + 斜向短）
      function ray(ang, len, wid, alpha) {
        g.save(); g.rotate(ang);
        const lg = g.createLinearGradient(-len, 0, len, 0);
        lg.addColorStop(0, 'rgba(255,240,200,0)');
        lg.addColorStop(.36, 'rgba(255,238,196,' + (alpha * .22) + ')');
        lg.addColorStop(.5, 'rgba(255,255,255,' + alpha + ')');
        lg.addColorStop(.64, 'rgba(255,238,196,' + (alpha * .22) + ')');
        lg.addColorStop(1, 'rgba(255,240,200,0)');
        g.fillStyle = lg; g.fillRect(-len, -wid / 2, len * 2, wid);
        g.restore();
      }
      ray(0, 244, 7, .95); ray(Math.PI / 2, 244, 7, .95);
      ray(Math.PI / 4, 128, 4, .55); ray(-Math.PI / 4, 128, 4, .55);
      // 五角星
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const rad = i % 2 === 0 ? 74 : 29;
        const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.closePath();
      const sg = g.createRadialGradient(0, -12, 2, 0, 0, 78);
      sg.addColorStop(0, '#fffef8'); sg.addColorStop(.45, '#ffeec2'); sg.addColorStop(1, '#efb95c');
      g.fillStyle = sg; g.fill();
      // 高光核心
      const cg = g.createRadialGradient(0, 0, 0, 0, 0, 34);
      cg.addColorStop(0, 'rgba(255,255,255,1)');
      cg.addColorStop(.4, 'rgba(255,248,224,.8)');
      cg.addColorStop(1, 'rgba(255,236,190,0)');
      g.fillStyle = cg; g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fill();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    // 照片星球：512px 高清 + 精工金环 + 玻璃高光
    function orbTexture(img) {
      const s = 512, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d'); const cx = s / 2, cy = s / 2;
      // 外发光
      let gr = g.createRadialGradient(cx, cy, s * .32, cx, cy, s * .5);
      gr.addColorStop(0, 'rgba(255,214,148,.10)');
      gr.addColorStop(.68, 'rgba(255,206,130,.16)');
      gr.addColorStop(.88, 'rgba(255,226,170,.07)');
      gr.addColorStop(1, 'rgba(255,226,170,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      // 照片
      const r = 184;
      g.save(); g.beginPath(); g.arc(cx, cy, r, 0, 7); g.clip();
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const sc = Math.max((r * 2) / iw, (r * 2) / ih);
      g.drawImage(img, cx - iw * sc / 2, cy - ih * sc / 2, iw * sc, ih * sc);
      // 暖色氛围 + 玻璃高光（克制，保持照片本色）
      let ov = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      ov.addColorStop(0, 'rgba(255,206,130,.06)');
      ov.addColorStop(.45, 'rgba(255,255,255,0)');
      ov.addColorStop(1, 'rgba(16,10,2,.24)');
      g.fillStyle = ov; g.fillRect(cx - r, cy - r, r * 2, r * 2);
      let hl = g.createRadialGradient(cx - r * .38, cy - r * .42, 2, cx - r * .38, cy - r * .42, r * .62);
      hl.addColorStop(0, 'rgba(255,255,255,.17)');
      hl.addColorStop(.35, 'rgba(255,255,255,.05)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = hl; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
      g.restore();
      // 内圈细线
      g.lineWidth = 2; g.strokeStyle = 'rgba(255,248,226,.55)';
      g.beginPath(); g.arc(cx, cy, r - 1.5, 0, 7); g.stroke();
      // 金色主环
      g.lineWidth = 7;
      const rg = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      rg.addColorStop(0, '#8a6428'); rg.addColorStop(.3, '#f9e6b6');
      rg.addColorStop(.52, '#e9c884'); rg.addColorStop(.78, '#b98d43'); rg.addColorStop(1, '#f7e3b0');
      g.strokeStyle = rg; g.beginPath(); g.arc(cx, cy, r + 9, 0, 7); g.stroke();
      // 外圈细金线
      g.lineWidth = 2; g.strokeStyle = 'rgba(255,244,210,.38)';
      g.beginPath(); g.arc(cx, cy, r + 22, 0, 7); g.stroke();
      // 高光弧
      g.strokeStyle = 'rgba(255,255,255,.62)'; g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy, r + 9, -2.42, -1.38); g.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    }

    // 玻璃球挂饰纹理（配合 SpriteMaterial.color 着色）
    function ballTexture() {
      const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d'); const cx = 64, cy = 64;
      g.save(); g.beginPath(); g.arc(cx, cy, 60, 0, 7); g.clip();
      // 主体明暗
      let b = g.createRadialGradient(cx - 14, cy - 18, 4, cx, cy, 70);
      b.addColorStop(0, '#ffffff');
      b.addColorStop(.28, '#ececec');
      b.addColorStop(.58, '#9a9a9a');
      b.addColorStop(.85, '#4e4e4e');
      b.addColorStop(1, '#333333');
      g.fillStyle = b; g.fillRect(0, 0, s, s);
      // 底部反光
      let rim = g.createRadialGradient(cx + 16, cy + 26, 2, cx + 10, cy + 18, 44);
      rim.addColorStop(0, 'rgba(255,255,255,.30)');
      rim.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rim; g.fillRect(0, 0, s, s);
      g.restore();
      // 高光点
      let sp = g.createRadialGradient(cx - 18, cy - 24, 0, cx - 18, cy - 24, 15);
      sp.addColorStop(0, 'rgba(255,255,255,.98)');
      sp.addColorStop(.5, 'rgba(255,255,255,.55)');
      sp.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = sp; g.beginPath(); g.arc(cx - 18, cy - 24, 15, 0, 7); g.fill();
      // 边缘描边
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(cx, cy, 59, 0, 7); g.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    function caneTexture() {
      // 拐杖糖：红白斜条纹（u 沿管道、v 绕圈）
      const w = 128, h = 64, c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#fbf3e4'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#cf1d2a'; g.lineWidth = 13; g.lineCap = 'butt';
      for (let x = -h; x < w + h; x += 30) {
        g.beginPath(); g.moveTo(x, -2); g.lineTo(x + h + 4, h + 2); g.stroke();
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    }

    function groundTexture() {
      const s = 512, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(256, 256, 8, 256, 256, 252);
      gr.addColorStop(0, 'rgba(255,216,152,.30)');
      gr.addColorStop(.22, 'rgba(255,196,124,.13)');
      gr.addColorStop(.48, 'rgba(255,172,100,.045)');
      gr.addColorStop(.78, 'rgba(255,160,90,.012)');
      gr.addColorStop(1, 'rgba(255,160,90,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    function shootTexture() {
      const c = document.createElement('canvas'); c.width = 256; c.height = 24;
      const g = c.getContext('2d');
      const lg = g.createLinearGradient(0, 0, 256, 0);
      lg.addColorStop(0, 'rgba(255,244,220,0)');
      lg.addColorStop(.55, 'rgba(255,244,220,.28)');
      lg.addColorStop(.9, 'rgba(255,250,236,.9)');
      lg.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = lg;
      g.beginPath();
      g.moveTo(0, 12);
      g.quadraticCurveTo(180, 9, 256, 11);
      g.lineTo(256, 13);
      g.quadraticCurveTo(180, 15, 0, 12);
      g.closePath(); g.fill();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    /* ---------- 粒子系统 ---------- */
    function makeSystem(count, gen, opt) {
      opt = opt || {};
      count = Math.max(1, Math.round(count * QUALITY.particles));   // 低配档按比例减粒子
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(count * 3);
      const col = new Float32Array(count * 3);
      const size = new Float32Array(count);
      const seed = new Float32Array(count);
      const alpha = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const p = gen(i);
        pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
        const cc = p[3];
        col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
        size[i] = p[4];
        seed[i] = p[6] != null ? p[6] : Math.random() * 100;
        alpha[i] = p[5];
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: opt.tex || TEX_DOT },
          uUseMap: { value: opt.tex ? 1 : 0 },
          uTime: { value: 0 },
          uDpr: { value: DPR },
          uTwinkle: { value: .9 },
          uBright: { value: 1 },
          uChase: { value: opt.chase || 0 },
          uPulse: { value: opt.pulse || 0 },
          uSize: { value: 1 }, uFade: { value: 1 },
          uColor: { value: new THREE.Color(1, 1, 1) }
        },
        vertexShader: `
          attribute vec3 aColor; attribute float aSize; attribute float aSeed; attribute float aAlpha;
          uniform float uTime,uDpr,uTwinkle,uSize,uBright,uFade,uChase,uPulse;
          uniform vec3 uColor;
          varying vec3 vColor; varying float vA; varying float vPx;
          void main(){
            vec3 p = position;
            p.x += sin(uTime*.24 + aSeed*7.1)*.032;
            p.z += cos(uTime*.21 + aSeed*9.3)*.032;
            vec4 mv = modelViewMatrix * vec4(p,1.0);
            float d = max(1.0, -mv.z);
            float tw = 1.0 + uTwinkle*(.26*sin(uTime*1.6+aSeed*13.0)+.14*sin(uTime*4.7+aSeed*5.0));
            // 金灯爆闪：安静时低于泛光阈值，偶尔干脆地亮一下（底部用 smoothstep 截掉，不在阈值附近拖泥带水）
            float s1 = fract(aSeed*.137), s2 = fract(aSeed*.731);
            float pulse = pow(0.5 + 0.5*sin(uTime*(0.7 + s1*1.6) + s2*43.0), 9.0);
            float spark = smoothstep(.5, 1.0, pulse);
            float glow = 1.0 + uPulse*(0.40 + 2.95*spark - 1.0)*(0.35 + 0.65*uTwinkle);
            tw *= 1.0 + uPulse*spark*.55;
            // 沿螺旋光带流动的追光彗星
            float chase = uChase*pow(0.5 + 0.5*sin(uTime*1.35 - aSeed), 6.0);
            tw += chase*.95;
            glow += chase*1.55;
            float sz = aSize*uSize*uDpr*(52.0/d)*tw;
            gl_PointSize = max(sz, 1.0);
            gl_Position = projectionMatrix*mv;
            vColor = aColor*uBright*glow*uColor;
            float depthFade = mix(1.0, 0.80, clamp((d - 20.0)/7.0, 0.0, 1.0));
            vA = clamp(aAlpha*(.86+.14*tw)*uFade*depthFade, 0., 1.);
            vPx = sz;
          }`,
        fragmentShader: `
          uniform sampler2D uMap; uniform float uUseMap;
          varying vec3 vColor; varying float vA; varying float vPx;
          void main(){
            vec3 col = vColor; float a;
            if (uUseMap > .5) {
              vec4 t = texture2D(uMap, gl_PointCoord);
              if (t.a < .01) discard;
              col *= t.rgb; a = t.a*vA;
            } else {
              vec2 q = gl_PointCoord*2.0 - 1.0;
              float d = length(q);
              if (d > 1.0) discard;
              // 实心小圆盘，边缘利落；极淡的光晕交给泛光去画
              float disc = 1.0 - smoothstep(.62, 1.0, d);
              float halo = exp(-d*3.4)*.05;
              a = (disc + halo*(1.0 - disc))*vA;
              // 个头大且真正在闪的点：白热核心 + 彩色边缘
              if (vPx > 3.2) {
                float peak = max(max(col.r, col.g), col.b);
                float hot = smoothstep(1.1, 2.3, peak);
                float core = 1.0 - smoothstep(0.0, .62, d + max(0.0, 6.0 - vPx)*.10);
                col = mix(col, vec3(dot(col, vec3(.2126,.7152,.0722))), hot*core);
              }
            }
            gl_FragColor = vec4(col, a);
          }`,
        transparent: true,
        depthWrite: false,
        blending: opt.blending
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      world.add(pts);

      const sys = {
        pts, mat, count, pos, geo,
        base: new Float32Array(pos),
        targets: { tree: new Float32Array(pos) },
        morph: null, exploded: false, vel: new Float32Array(count * 3), fade: 1,
        kind: opt.kind || 'light', speed: opt.speed || 1
      };
      systems.push(sys);
      return sys;
    }

    /* ---------- 分层枝干树形（9 层下垂枝层 + 主枝 / 侧枝针叶簇） ---------- */
    const TIERS = 9;
    const treeHeightAt = h => BASE_Y + clamp(h, 0, 1) * H;
    const envRadius = h => R * Math.pow(1 - clamp(h, 0, 1), .92) + .05;
    const tierR = t => envRadius(t / TIERS);
    const tierCDF = (() => {
      const a = []; let s = 0;
      for (let t = 0; t < TIERS; t++) { s += Math.pow(tierR(t), 2.2); a.push(s); }
      return a.map(v => v / s);
    })();
    function sampleTier() { const r = Math.random(); for (let t = 0; t < TIERS; t++) if (r < tierCDF[t]) return t; return TIERS - 1; }
    const hash01 = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;
    function branchPoint(tier, angle, s, out) {
      const hB = tier / TIERS, hT = (tier + 1) / TIERS;
      s = clamp(s, 0, 1);
      const r = envRadius(hB) * s;
      const y = treeHeightAt(hT) + (treeHeightAt(hB) - treeHeightAt(hT)) * Math.pow(s, 2.1);
      out[0] = Math.cos(angle) * r; out[1] = y; out[2] = Math.sin(angle) * r; return out;
    }
    /**
     * 抽取一个针叶簇中心：50% 落在主枝上、24% 落在分叉的侧枝上、26% 随机散簇；
     * 沿枝位置偏向枝梢（外缘密、内缘留暗带 → 层与层之间出现清晰的台阶），枝层表面带低频起伏。
     * 返回的 径向/切向/法向 用来把粒子压扁贴在枝层上，形成一层层的枝条轮廓。
     */
    function sampleCluster() {
      const tier = sampleTier();
      const rMax = tierR(tier), drop = H / TIERS;
      const branches = Math.max(4, Math.round(rMax * 10));
      const flyaway = Math.random() < .10;
      const s = flyaway ? 1 + Math.random() * .09 : .52 + .56 * Math.pow(Math.random(), .62);
      const sEff = Math.min(s, 1);
      let branchAngle, angle, rho;
      const pl = Math.random();
      if (pl < .50) {
        const b = Math.floor(Math.random() * branches);
        branchAngle = ((b + .2 + .6 * hash01(b, tier)) / branches) * Math.PI * 2;
        angle = branchAngle + gauss() * ((.1 * Math.PI * 2) / branches);
        rho = rMax * sEff;
      } else if (pl < .74) {
        const b = Math.floor(Math.random() * branches);
        const mainAngle = ((b + .2 + .6 * hash01(b, tier)) / branches) * Math.PI * 2;
        const fork = .45 + Math.random() * .35;
        const beta = (.35 + Math.random() * .35) * (Math.random() < .5 ? 1 : -1);
        branchAngle = mainAngle + beta;
        const reach = rMax * (1.05 - fork) * .75 * (.2 + .8 * sEff);
        const fx = Math.cos(mainAngle) * rMax * fork + Math.cos(branchAngle) * reach;
        const fz = Math.sin(mainAngle) * rMax * fork + Math.sin(branchAngle) * reach;
        rho = Math.hypot(fx, fz);
        angle = Math.atan2(fz, fx);
      } else {
        angle = Math.random() * Math.PI * 2;
        branchAngle = angle;
        rho = rMax * sEff;
      }
      const sRho = rho / rMax;
      const c = [0, 0, 0];
      branchPoint(tier, angle, Math.min(sRho, 1), c);
      if (rho > rMax) {
        const extra = rho - rMax;
        c[0] += Math.cos(branchAngle) * extra;
        c[2] += Math.sin(branchAngle) * extra;
        c[1] -= (extra * drop * 2.1) / Math.max(rMax, .2);
      }
      const ripple = .14 * Math.sin(angle * 3 + tier * 1.9) + .09 * Math.sin(angle * 7 - tier * 2.6 + 1.3);
      c[1] += ripple * (.4 + .6 * Math.min(sRho, 1));
      // 局部标架：沿枝向外（带下垂坡度）、横过枝条、法向朝上
      const slope = (-drop * 2.1 * Math.pow(sEff, 1.1)) / Math.max(rMax, .2);
      const cb = Math.cos(branchAngle), sb = Math.sin(branchAngle);
      const rl = Math.hypot(cb, slope, sb);
      const Rr = [cb / rl, slope / rl, sb / rl];
      const Tt = [-sb, 0, cb];
      const Nn = [Tt[1] * Rr[2] - Tt[2] * Rr[1], Tt[2] * Rr[0] - Tt[0] * Rr[2], Tt[0] * Rr[1] - Tt[1] * Rr[0]];
      const h = clamp((c[1] - BASE_Y) / H, 0, 1);
      const shade = (.84 + .22 * h) * (.90 + .10 * Math.cos(angle * 2 + .7)) * rand(.82, 1.15);
      return { c, R: Rr, T: Tt, N: Nn, sEff, shade, tier, rMax, drop, flyaway };
    }
    /** 在簇心附近取一点：切向散布 > 法向散布（压扁贴在枝层上），约 22% 甩出长尾形成针尖飞絮 */
    function sampleOnBranch(cl, longTailChance) {
      const fluff = .6 + .8 * cl.sEff;
      const tail = (Math.random() < (longTailChance == null ? .22 : longTailChance)) ? 2.4 : 1;
      const oa = gauss() * .15 * fluff * tail, ot = gauss() * .075 * fluff * tail, on = gauss() * .036 * fluff * tail;
      const c = cl.c, Rr = cl.R, Tt = cl.T, Nn = cl.N;
      return [
        c[0] + Rr[0] * oa + Tt[0] * ot + Nn[0] * on,
        c[1] + Rr[1] * oa + Tt[1] * ot + Nn[1] * on,
        c[2] + Rr[2] * oa + Tt[2] * ot + Nn[2] * on
      ];
    }

    function buildTreeSystems() {
      // ===== 树体：44k 细尘。70% 枝层针叶簇 + 18% 内部体积 + 6% 树干 + 6% 枝梢高光 =====
      const leafCount = 44000;
      const nSurface = Math.round(leafCount * .70), nVolume = Math.round(leafCount * .18), nTrunk = Math.round(leafCount * .06);
      let li = 0, cluster = null, leftInCluster = 0;
      const col = new THREE.Color();
      makeSystem(leafCount, () => {
        // 1) 枝层表面（70%）
        if (li < nSurface) {
          if (leftInCluster <= 0) { cluster = sampleCluster(); leftInCluster = 6 + Math.floor(Math.random() * 9); }
          leftInCluster--; li++;
          const p = sampleOnBranch(cluster);
          const roll = Math.random();
          let br = cluster.shade * rand(.58, 1.28);
          if (roll < .60) col.setHSL(rand(.30, .42), rand(.42, .78), rand(.13, .30), THREE.SRGBColorSpace);      // 松针绿
          else if (roll < .82) { col.setHSL(rand(.38, .47), rand(.26, .52), rand(.28, .46), THREE.SRGBColorSpace); } // 薄荷 / 冰绿
          else { col.setHSL(rand(.095, .14), rand(.60, .88), rand(.30, .48), THREE.SRGBColorSpace); }   // 暖金松针
          col.multiplyScalar(br);
          return [p[0], p[1], p[2], col.clone(), lerpN(.42, 1.08, Math.pow(Math.random(), 1.6)), 1];
        }
        // 2) 树冠内部体积填充（18%）：更暗更小，填出厚度而不抢表面
        if (li < nSurface + nVolume) {
          li++;
          const hv = 1 - Math.pow(1 - Math.random(), .35);
          const rho = envRadius(hv) * .90 * Math.sqrt(Math.random());
          const ang = Math.random() * Math.PI * 2;
          const y = treeHeightAt(hv) + gauss() * .06;
          col.setHSL(rand(.40, .50), rand(.34, .56), rand(.12, .22), THREE.SRGBColorSpace);
          col.multiplyScalar(rand(.42, .85) * (.85 + .30 * hv));
          return [Math.cos(ang) * rho, y, Math.sin(ang) * rho, col.clone(), lerpN(.34, .80, Math.pow(Math.random(), 1.7)), 1];
        }
        // 3) 树干（6%）：深金棕暗柱，自地面伸入树冠
        if (li < nSurface + nVolume + nTrunk) {
          li++;
          const inside = Math.random() >= .82;
          const y = inside ? BASE_Y + 1.15 + Math.random() * .8 : BASE_Y + Math.random() * 1.15;
          const taper = 1 - .28 * clamp((y - BASE_Y) / 1.15, 0, 1);
          const ang = Math.random() * Math.PI * 2;
          const isEmber = Math.random() < .10;
          const rad = (.145 * taper) * (isEmber ? 1.3 + Math.random() * .9 : .86 + .14 * Math.random());
          if (isEmber) { col.setHSL(rand(.10, .13), rand(.75, .9), rand(.46, .62), THREE.SRGBColorSpace); col.multiplyScalar(rand(.50, .88)); }
          else { col.set('#8a5a2c'); col.multiplyScalar(rand(.42, .9) * (.8 + .2 * Math.sin(ang * 9 + y * 3))); }
          return [Math.cos(ang) * rad, y, Math.sin(ang) * rad, col.clone(), lerpN(.40, .92, Math.pow(Math.random(), 1.5)), 1];
        }
        // 4) 枝梢高光（6%）：勾出每层枝层的外缘轮廓，少量向下垂挂
        li++;
        const tier = sampleTier();
        const ang = Math.random() * Math.PI * 2;
        const s = .90 + Math.random() * .12;
        const rMax = tierR(tier);
        const c = [0, 0, 0];
        branchPoint(tier, ang, Math.min(s, 1), c);
        if (s > 1) { c[0] += Math.cos(ang) * (s - 1) * rMax * .9; c[2] += Math.sin(ang) * (s - 1) * rMax * .9; }
        const hang = Math.random() < .14 ? Math.random() * .26 : 0;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const ot = gauss() * .055, orr = gauss() * .036;
        const px = c[0] - sa * ot + ca * orr, pz = c[2] + ca * ot + sa * orr, py = c[1] + gauss() * .035 - hang;
        const shade = (.86 + .22 * clamp((py - BASE_Y) / H, 0, 1)) * rand(.78, 1.28);
        const roll = Math.random();
        if (roll < .56) col.setHSL(rand(.37, .46), rand(.34, .56), rand(.30, .46), THREE.SRGBColorSpace);
        else if (roll < .80) col.setHSL(rand(.40, .48), rand(.20, .40), rand(.42, .56), THREE.SRGBColorSpace);
        else col.setHSL(rand(.10, .14), rand(.66, .9), rand(.42, .56), THREE.SRGBColorSpace);
        col.multiplyScalar(shade);
        return [px, py, pz, col.clone(), lerpN(.44, 1.10, Math.pow(Math.random(), 1.5)), 1];
      }, { blending: THREE.NormalBlending, kind: 'leaf' });

      // ===== 金灯（加法）：落在枝层表面。平时安静（低于泛光阈值），偶尔猛地一闪 =====
      const lPal = ['#ffbe55', '#ffa53a', '#ffd685', '#e8922c', '#ffc76b'].map(x => new THREE.Color(x));
      const cWhite = new THREE.Color('#fff0cf'), cIce = new THREE.Color('#bfe4ff'), cBerry = new THREE.Color('#ff6a55');
      makeSystem(1700, () => {
        const p = sampleOnBranch(sampleCluster(), .18);
        const roll = Math.random();
        let c;
        if (roll < .70) c = lPal[Math.floor(Math.random() * lPal.length)].clone();
        else if (roll < .78) c = cWhite.clone();
        else if (roll < .92) c = cIce.clone();
        else c = cBerry.clone();
        c.multiplyScalar(rand(.38, .72));
        const big = Math.random() < .05;
        return [p[0], p[1], p[2], c, big ? rand(1.2, 1.7) : lerpN(.42, .92, Math.pow(Math.random(), 1.4)), .86];
      }, { blending: THREE.AdditiveBlending, kind: 'light', pulse: 1 });

      // ===== 三条螺旋金线（带追光彗星）：贴着外包络盘旋 5.5 圈 =====
      const GS = 3, GP = 620;
      makeSystem(GS * GP, (i) => {
        const strand = i % GS, k = Math.floor(i / GS) / (GP - 1);
        const phi = strand * Math.PI * 2 / 3 + Math.PI * 2 * 5.5 * k;
        const rr = envRadius(k) * .97 + .13 + rand(-.025, .025);
        const c = new THREE.Color().setHSL(rand(.10, .13), Math.random() < .82 ? .82 : .30, rand(.48, .62), THREE.SRGBColorSpace);
        c.multiplyScalar(rand(.52, .88));
        return [Math.cos(phi) * rr, treeHeightAt(k) + rand(-.03, .03), Math.sin(phi) * rr, c, lerpN(.40, .82, Math.pow(Math.random(), 1.4)), .86, k * Math.PI * 2 * 5.5 + strand * Math.PI * 2 / 3];
      }, { blending: THREE.AdditiveBlending, kind: 'garland', chase: 1 });

      // ===== 星芒闪光（四芒星，稀疏、小而利落） =====
      const fGold = new THREE.Color('#ffe2a8'), fWhite = new THREE.Color('#fff4dc');
      makeSystem(44, () => {
        const p = sampleOnBranch(sampleCluster(), .35);
        const c = fWhite.clone().lerp(fGold, Math.random()).multiplyScalar(rand(.75, 1.1));
        return [p[0], p[1], p[2], c, rand(2.0, 3.3), .78];
      }, { blending: THREE.AdditiveBlending, kind: 'flare', tex: TEX_FLARE, pulse: .85 });
    }

    function buildTargets() {
      systems.forEach(sys => {
        const n = sys.count;
        const cloud = new Float32Array(n * 3);
        const wreath = new Float32Array(n * 3);
        const heart = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          // 星光云
          let r = 8.5 + Math.pow(Math.random(), .7) * 9.0;
          let th = rand(0, Math.PI * 2), ph = Math.acos(rand(-1, 1));
          cloud[i * 3] = Math.sin(ph) * Math.cos(th) * r;
          cloud[i * 3 + 1] = 2.2 + Math.cos(ph) * r * .72;
          cloud[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r * .8;

          // 花环（面向镜头）
          const u = rand(0, Math.PI * 2), v = rand(0, Math.PI * 2);
          const RR = 3.58, rr = .92 * Math.sqrt(Math.random());
          wreath[i * 3] = Math.cos(u) * (RR + rr * Math.cos(v));
          wreath[i * 3 + 1] = 1.9 + Math.sin(u) * (RR + rr * Math.cos(v));
          wreath[i * 3 + 2] = rr * Math.sin(v);

          // 暖心
          const t = rand(0, Math.PI * 2);
          const hx = 16 * Math.pow(Math.sin(t), 3);
          const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
          const s = .86 + .14 * Math.sqrt(Math.random());
          heart[i * 3] = hx * .222 * s;
          heart[i * 3 + 1] = 2.3 + hy * .222 * s;
          heart[i * 3 + 2] = rand(-.85, .85);
        }
        sys.targets.cloud = cloud;
        sys.targets.wreath = wreath;
        sys.targets.heart = heart;
      });
    }

    function startMorph(key, dur) {
      state.exploded = false;
      // 形态切换时退出上一段手掌旋转：云模式或仍张开手掌时下一帧以当前朝向重新取基准；否则俯仰角平滑回正
      state.hand.rotOn = false;
      spinner.rotX = 0;   // 回到聚拢形态时，俯仰角平滑回正
      spinner.vx = 0; spinner.vy = 0; spinner.manualT = -1e9;  // 形态切换时清掉旧惯性；平面形态（花环 / 暖心）会自动回到面向镜头
      setDecorVisibility(key);
      systems.forEach(sys => {
        sys.morph = {
          from: new Float32Array(sys.pos),
          to: sys.targets[key] || sys.targets.tree,
          t: 0, dur: dur || 2.1
        };
        sys.exploded = false;
      });
      orbs.forEach(o => {
        o.morph = { from: o.group.position.clone(), t: 0, dur: (dur || 2.1) * .9 };
      });
      state.exploded = false;
    }

    /* ---------- 夜空穹顶 + 极光 ---------- */
    function buildSky() {
      const geo = new THREE.SphereGeometry(110, 48, 32);
      const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, depthTest: false,
        uniforms: {
          uTime: { value: 0 }, uNeb: { value: 1 }, uTint: { value: new THREE.Color(1, .95, .88) }
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          uniform float uTime, uNeb; uniform vec3 uTint; varying vec3 vDir;
          float hash(float n){ return fract(sin(n)*43758.5453); }
          void main(){
            vec3 d = normalize(vDir);
            float h = clamp(d.y * 1.15 + 0.18, 0.0, 1.0);
            vec3 top = vec3(0.0008, 0.0022, 0.0078);
            vec3 mid = vec3(0.0024, 0.0070, 0.0190);
            vec3 hor = vec3(0.0110, 0.0120, 0.0160);
            vec3 col = mix(hor, mid, smoothstep(0.0, 0.32, h));
            col = mix(col, top, smoothstep(0.28, 0.95, h));
            // 两道极光帘幕
            float ang = atan(d.x, -d.z);
            float au = 0.0;
            for (int k = 0; k < 2; k++) {
              float fk = float(k);
              float baseY = 0.30 + fk*0.13 + 0.055*sin(ang*2.3 + uTime*0.035 + fk*2.1) + 0.022*sin(ang*5.1 - uTime*0.05 + fk);
              float band = smoothstep(baseY, baseY + 0.02, d.y) * (1.0 - smoothstep(baseY + 0.09, baseY + 0.30, d.y));
              float rays = 0.40 + 0.60*sin(ang*22.0 + sin(ang*6.0 + uTime*0.06)*2.2 + fk*1.7);
              rays = 0.30 + 0.70 * smoothstep(-0.5, 0.9, rays);
              au += band * rays * (k == 0 ? 1.0 : 0.55);
            }
            vec3 auroraCol = mix(vec3(0.08, 0.60, 0.46), vec3(0.30, 0.32, 0.74), 0.35 + 0.25*sin(ang*1.3 + uTime*0.04));
            col += auroraCol * au * 0.030 * uNeb * (0.55 + 0.45*uTint);
            // 树后暖色地平光
            float back = pow(max(0.0, dot(d, normalize(vec3(0.0, -0.03, -1.0)))), 5.0);
            col += vec3(0.26, 0.17, 0.085) * back * 0.072 * uNeb * uTint;
            float back2 = pow(max(0.0, dot(d, normalize(vec3(0.0, 0.0, -1.0)))), 26.0);
            col += vec3(0.50, 0.33, 0.15) * back2 * 0.050 * uNeb * uTint;
            col += (hash(d.x*91.7 + d.y*37.3 + d.z*53.1) - 0.5) * 0.0008;
            gl_FragColor = vec4(max(col, 0.0), 1.0);
          }`
      });
      skyMesh = new THREE.Mesh(geo, mat);
      skyMesh.renderOrder = -1000; skyMesh.frustumCulled = false;
      scene.add(skyMesh);
    }

    /* ---------- 场景元素 ---------- */
    function buildBackground() {
      buildSky();

      // 星空
      const N = 1700;
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), seed = new Float32Array(N), alpha = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const r = rand(32, 78), th = rand(0, 6.283), ph = Math.acos(rand(-1, 1));
        pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
        pos[i * 3 + 1] = Math.abs(Math.cos(ph)) * r * .9 - 8;
        pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
        const c = new THREE.Color().setHSL(rand(.09, .15), rand(.1, .5), rand(.72, 1));
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        size[i] = rand(.8, 2.4); seed[i] = Math.random() * 100; alpha[i] = rand(.18, .6);
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: TEX_DOT }, uTime: { value: 0 }, uDpr: { value: DPR }, uTwinkle: { value: .7 }, uBright: { value: 1 }, uSize: { value: 1 }, uColor: { value: new THREE.Color(1, 1, 1) } },
        vertexShader: `attribute vec3 aColor;attribute float aSize;attribute float aSeed;attribute float aAlpha;uniform float uTime,uDpr,uTwinkle,uBright,uSize;varying vec3 vColor;varying float vA;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);float tw=1.0+uTwinkle*(.4*sin(uTime*1.1+aSeed*11.0)+.2*sin(uTime*3.7+aSeed*3.0));gl_PointSize=aSize*uSize*uDpr*(120.0/max(1.0,-mv.z))*tw;gl_Position=projectionMatrix*mv;vColor=aColor*uBright;vA=aAlpha*(.6+.4*tw);}`,
        fragmentShader: `uniform sampler2D uMap;varying vec3 vColor;varying float vA;void main(){vec4 t=texture2D(uMap,gl_PointCoord);if(t.a<.01)discard;gl_FragColor=vec4(vColor*t.rgb,t.a*vA);}`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
      });
      const stars = new THREE.Points(geo, mat);
      stars.frustumCulled = false;
      scene.add(stars);
      stars.userData.twinkle = mat;
      scene.userData.starMat = mat;

      // 背景光斑
      nebulaGroup = new THREE.Group(); scene.add(nebulaGroup);
      const bokehCols = ['#ffd9a0', '#ffe9c8', '#cfe3d8', '#f6c98a', '#a9c8c0'];
      for (let i = 0; i < 16; i++) {
        const m = new THREE.SpriteMaterial({
          map: TEX_SOFT, color: new THREE.Color(bokehCols[i % bokehCols.length]),
          transparent: true, opacity: rand(.004, .013), blending: THREE.AdditiveBlending, depthWrite: false
        });
        const s = new THREE.Sprite(m);
        s.scale.setScalar(rand(.14, .5));
        s.position.set(rand(-16, 16), rand(-3, 11), rand(-19, -9));
        s.userData.base = s.position.clone(); s.userData.ph = rand(0, 6.28); s.userData.speed = rand(.05, .18);
        s.userData.baseOpacity = s.material.opacity;
        nebulaGroup.add(s);
      }
      // 远景暖雾
      const fog = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX_SOFT, color: new THREE.Color('#7f97c8'), transparent: true, opacity: .10, blending: THREE.AdditiveBlending, depthWrite: false }));
      fog.scale.set(46, 30, 1); fog.position.set(0, 2, -20);
      fog.userData.baseOpacity = .008;
      nebulaGroup.add(fog);

      // 树后大光晕
      backGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX_SOFT, color: new THREE.Color('#ffcf8a'), transparent: true, opacity: .022, blending: THREE.AdditiveBlending, depthWrite: false }));
      backGlow.scale.set(8, 10.5, 1); backGlow.position.set(0, 2.4, -7);
      scene.add(backGlow);

      // 流星
      const sTex = shootTexture();
      for (let i = 0; i < 3; i++) {
        const m = new THREE.SpriteMaterial({ map: sTex, color: 0xfff3d8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
        const sp = new THREE.Sprite(m); sp.visible = false; scene.add(sp);
        shoots.push({ sp, active: false, t: 0, dur: 1, from: new THREE.Vector3(), vel: new THREE.Vector3(), wait: rand(3, 9) + i * 4 });
      }

      // 雪：细雪 + 大颗虚化雪
      makeSnow(240, { tex: TEX_DOT, size: [0.7, 1.5], alpha: [.10, .32], speed: [.25, .65] });
      makeSnow(18, { tex: TEX_SOFT, size: [5.0, 9.0], alpha: [.018, .045], speed: [.10, .24] });
    }

    function makeSnow(count, opt) {
      count = Math.max(1, Math.round(count * QUALITY.snow));
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(count * 3), size = new Float32Array(count), seed = new Float32Array(count), alpha = new Float32Array(count), vel = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = rand(-16, 16); pos[i * 3 + 1] = rand(-3, 14); pos[i * 3 + 2] = rand(-12, 8);
        size[i] = rand(opt.size[0], opt.size[1]);
        seed[i] = Math.random() * 100;
        alpha[i] = rand(opt.alpha[0], opt.alpha[1]);
        vel[i] = rand(opt.speed[0], opt.speed[1]);
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: opt.tex }, uTime: { value: 0 }, uDpr: { value: DPR } },
        vertexShader: `attribute float aSize; attribute float aSeed; attribute float aAlpha;
          uniform float uTime,uDpr; varying float vA;
          void main(){
            vec3 p = position;
            p.x += sin(uTime*.42 + aSeed*7.0)*.38;
            p.y += cos(uTime*.33 + aSeed*3.1)*.12;
            vec4 mv = modelViewMatrix * vec4(p,1.0);
            gl_PointSize = aSize*uDpr*(52.0/max(1.0,-mv.z));
            gl_Position = projectionMatrix*mv;
            vA = aAlpha*(.72+.28*sin(uTime*1.2 + aSeed*5.0));
          }`,
        fragmentShader: `uniform sampler2D uMap; varying float vA;
          void main(){ vec4 t = texture2D(uMap, gl_PointCoord); if(t.a<.008) discard; gl_FragColor = vec4(vec3(1.0,.95,.86)*t.rgb, t.a*vA); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
      });
      const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
      scene.add(pts);
      snowList.push({ pts, geo, mat, pos, vel, count, span: 17 });
    }

    function buildTreeExtras() {
      // 顶星
      starGroup = new THREE.Group();
      starGroup.position.set(0, BASE_Y + H + .62, 0);
      // 立体金星（ExtrudeGeometry 五角星 + 金属材质，参考 526★ 项目）
      (function () {
        const shape = new THREE.Shape();
        const n = 5, ro = 1.5, ri = .68;
        for (let i = 0; i < n * 2; i++) {
          const a = i * Math.PI / n + Math.PI / 2;
          const rr = i % 2 === 0 ? ro : ri;
          const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
          if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
        }
        shape.closePath();
        const g = new THREE.ExtrudeGeometry(shape, { depth: .36, bevelEnabled: true, bevelThickness: .09, bevelSize: .09, bevelSegments: 2, curveSegments: 2 });
        g.center();
        const m = new THREE.MeshStandardMaterial({ color: 0xffcf5c, metalness: 1, roughness: .20, envMapIntensity: 2.1, emissive: 0x9a5a00, emissiveIntensity: .42 });
        starMesh = new THREE.Mesh(g, m);
        starMesh.scale.setScalar(.28);
        starGroup.add(starMesh);
      })();
      const sm = new THREE.SpriteMaterial({ map: starTexture(), color: 0xffffff, transparent: true, opacity: .72, blending: THREE.AdditiveBlending, depthWrite: false });
      const star = new THREE.Sprite(sm); star.scale.set(1.16, 1.16, 1); starGroup.add(star);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX_SOFT, color: new THREE.Color('#ffdf9e'), transparent: true, opacity: .5, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.set(1.45, 1.45, 1); halo.material.opacity = .10; starGroup.add(halo);
      const halo2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX_SOFT, color: new THREE.Color('#fff2cf'), transparent: true, opacity: .2, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo2.scale.set(.62, .62, 1); starGroup.add(halo2);
      starGroup.userData.halo = halo;
      starGroup.userData.halo2 = halo2;
      world.add(starGroup);

      // 金色光环
      ringGroup = new THREE.Group(); world.add(ringGroup);
      function ring(radius, y, tilt, op) {
        const pts = [];
        for (let i = 0; i <= 240; i++) {
          const a = i / 240 * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        const ringMat = new THREE.LineBasicMaterial({ color: 0xe9c884, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false });
        const l = new THREE.Line(g, ringMat);
        l.position.y = y; l.rotation.z = tilt;
        ringGroup.add(l); return l;
      }
      ring(2.98, BASE_Y + .05, .03, .13);
      ring(2.72, BASE_Y + 3.35, -.10, .11);
      ring(1.82, BASE_Y + 6.05, .16, .12);

      // ---- 圣诞花环：蝴蝶结与红果 ----
      wreathGroup = new THREE.Group(); world.add(wreathGroup);
      (function () {
        const c = document.createElement('canvas'); c.width = 256; c.height = 160;
        const g = c.getContext('2d');
        g.translate(128, 84);
        function loop(sign) {
          g.save(); g.scale(sign, 1);
          const gr = g.createLinearGradient(10, -50, 110, 40);
          gr.addColorStop(0, '#e8424c'); gr.addColorStop(.5, '#b3121f'); gr.addColorStop(1, '#7d0a12');
          g.fillStyle = gr;
          g.beginPath();
          g.moveTo(6, 0); g.bezierCurveTo(30, -62, 118, -66, 112, -18);
          g.bezierCurveTo(108, 16, 50, 26, 6, 10);
          g.closePath(); g.fill();
          g.strokeStyle = 'rgba(255,150,140,.35)'; g.lineWidth = 2; g.stroke();
          g.restore();
        }
        loop(1); loop(-1);
        g.fillStyle = '#9d0f1a';
        g.beginPath(); g.moveTo(-18, 18); g.bezierCurveTo(-34, 58, -18, 66, -6, 30); g.closePath(); g.fill();
        g.beginPath(); g.moveTo(18, 18); g.bezierCurveTo(34, 58, 18, 66, 6, 30); g.closePath(); g.fill();
        const kg = g.createRadialGradient(0, 6, 2, 0, 6, 26);
        kg.addColorStop(0, '#ff7b72'); kg.addColorStop(.6, '#c31a26'); kg.addColorStop(1, '#7d0a12');
        g.fillStyle = kg; g.beginPath(); g.arc(0, 6, 24, 0, 7); g.fill();
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
        sp.scale.set(2.7, 1.7, 1);
        sp.position.set(0, 1.9 + 3.62, .8);
        wreathGroup.add(sp);
        // 红果与金铃
        for (let i = 0; i < 110; i++) {
          const a = i / 110 * Math.PI * 2 + rand(-.05, .05);
          const rr = 3.58 + rand(-.35, .35);
          const m = new THREE.SpriteMaterial({
            map: TEX_GLOW, color: new THREE.Color(i % 5 === 0 ? '#ffd98a' : (i % 2 ? '#ff5a4e' : '#d92b36')),
            transparent: true, opacity: rand(.5, .9), blending: THREE.AdditiveBlending, depthWrite: false
          });
          const b = new THREE.Sprite(m);
          b.scale.setScalar(rand(.12, .28));
          b.position.set(Math.cos(a) * rr, 1.9 + Math.sin(a) * rr, .78 + rand(-.1, .1));
          wreathGroup.add(b);
        }
        wreathGroup.visible = false;
      })();

      // 树下光池
      const gtex = groundTexture();
      shadowMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(16, 16),
        new THREE.MeshBasicMaterial({ map: gtex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: .55 })
      );
      shadowMesh.rotation.x = -Math.PI / 2; shadowMesh.position.y = BASE_Y - .02;
      scene.add(shadowMesh);

      // 节日挂饰（PBR 实例化 + 环境反射）：深绿方块 / 金方块 / 金球 / 红球 / 拐杖糖
      // —— 质感方案参考 GitHub 最高星同类项目 Timo8848/gesture-Christmas_tree-3d_with_photo（526★）
      ornamentGroup = new THREE.Group(); world.add(ornamentGroup);
      ornMeshes = []; ornTotal = 0; ornKindSeq = [];
      (function buildOrnaments() {
        const ORN_TOTAL = Math.max(120, Math.round(1500 * QUALITY.ornaments));
        // 几何体
        const geoS = new THREE.SphereGeometry(.5, 24, 18);
        const geoB = new THREE.BoxGeometry(.56, .56, .56);
        const caneCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, -.55, 0), new THREE.Vector3(0, -.1, 0), new THREE.Vector3(0, .3, 0),
          new THREE.Vector3(.02, .48, 0), new THREE.Vector3(.16, .6, 0), new THREE.Vector3(.32, .56, 0),
          new THREE.Vector3(.4, .42, 0), new THREE.Vector3(.36, .3, 0)
        ]);
        const geoC = new THREE.TubeGeometry(caneCurve, 20, .085, 7, false);
        // PBR 材质
        const matGold = new THREE.MeshStandardMaterial({ color: 0xf5b23a, metalness: 1, roughness: .17, envMapIntensity: 1.7, emissive: 0x2c1900, emissiveIntensity: .35 });
        const matGoldBox = new THREE.MeshStandardMaterial({ color: 0xe8a52e, metalness: 1, roughness: .27, envMapIntensity: 1.45, emissive: 0x281700, emissiveIntensity: .32 });
        const matGreen = new THREE.MeshStandardMaterial({ color: 0x0b3417, metalness: .25, roughness: .62, envMapIntensity: .75, emissive: 0x00160a, emissiveIntensity: .5 });
        const matRed = new THREE.MeshPhysicalMaterial({ color: 0xa3101a, metalness: .35, roughness: .18, clearcoat: 1, clearcoatRoughness: .12, envMapIntensity: 1.5, emissive: 0x3a0308, emissiveIntensity: .55 });
        const matCane = new THREE.MeshStandardMaterial({ map: caneTexture(), metalness: .1, roughness: .38, envMapIntensity: .9 });

        const kinds = [
          { geo: geoB, mat: matGreen, weight: .30, sMin: .42, sMax: .85 },
          { geo: geoB, mat: matGoldBox, weight: .28, sMin: .40, sMax: .82 },
          { geo: geoS, mat: matGold, weight: .26, sMin: .46, sMax: .95 },
          { geo: geoS, mat: matRed, weight: .10, sMin: .46, sMax: .92 },
          { geo: geoC, mat: matCane, weight: .06, sMin: .78, sMax: 1.28 }
        ];
        // 先按权重生成全局种类序列（交错排列，保证数量滑块任意值都保持各类比例）
        const counts = kinds.map(() => 0);
        for (let i = 0; i < ORN_TOTAL; i++) {
          const r = Math.random(); let acc = 0, pick = kinds.length - 1;
          for (let k = 0; k < kinds.length; k++) { acc += kinds[k].weight; if (r <= acc) { pick = k; break; } }
          ornKindSeq.push(pick); counts[pick]++;
        }
        const dummy = new THREE.Object3D();
        const envR = t => R * Math.pow(1 - t, .92);
        const perKindIdx = kinds.map(() => 0);
        const kindMesh = new Array(kinds.length).fill(null);
        let offset = 0;
        kinds.forEach((kd, ki) => {
          const cnt = counts[ki];
          if (!cnt) return;
          const mesh = new THREE.InstancedMesh(kd.geo, kd.mat, cnt);
          mesh.frustumCulled = false;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          kindMesh[ki] = mesh;
          ornMeshes.push({ mesh, offset, cnt, ki });
          offset += cnt;
          ornamentGroup.add(mesh);
        });
        // 参照 526★ particle.js：每个挂饰记录树形原位 / 散开目标 / 自旋速度，散开时飞入球壳并翻滚，聚拢时阻尼归位
        ornStates = [];
        for (let gi = 0; gi < ORN_TOTAL; gi++) {
          const ki = ornKindSeq[gi], kd = kinds[ki];
          const i = perKindIdx[ki]++;
          // 螺旋垂落分布：底部更密（t = rand^.8），沿树体 50π 盘旋成金色流线
          const t = Math.pow(Math.random(), .80);
          const y = BASE_Y + .06 + t * (H - .14);
          const rM = Math.max(envR(t), .035);
          const a = t * 50 * Math.PI + rand(0, Math.PI * 1.35);
          const rad = rM * rand(.80, 1.10);
          const home = new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
          // 散开目标：均匀球壳内的随机一点
          const sr = rand(8.5, 19), sth = rand(0, Math.PI * 2), sph = Math.acos(rand(-1, 1));
          const scatter = new THREE.Vector3(
            sr * Math.sin(sph) * Math.cos(sth),
            1.4 + sr * Math.sin(sph) * Math.sin(sth) * .72,
            sr * Math.cos(sph) * .8
          );
          // 尺寸随高度略微收敛（底部大、顶部小）
          const hK = lerpN(1.06, .72, t);
          const scale = lerpN(kd.sMin, kd.sMax, Math.pow(Math.random(), 1.15)) * .33 * hK;
          ornStates.push({
            ki, i, mesh: kindMesh[ki],
            home, scatter, cur: home.clone(), scale,
            rx: rand(0, 6.28), ry: rand(0, 6.28), rz: rand(0, 6.28),
            spinX: rand(-1.0, 1.0), spinY: rand(-.7, .7), spinZ: rand(-1.0, 1.0),
            delay: t * .8 + rand(0, .2), curScale: scale
          });
        }
        const d0 = new THREE.Object3D();
        ornStates.forEach(os => {
          d0.position.copy(os.cur); d0.rotation.set(os.rx, os.ry, os.rz); d0.scale.setScalar(os.curScale);
          d0.updateMatrix(); os.mesh.setMatrixAt(os.i, d0.matrix);
        });
        ornMeshes.forEach(om => { om.mesh.instanceMatrix.needsUpdate = true; });
        ornTotal = ORN_TOTAL;
      })();

      // 冰晶
      const iceGeo = new THREE.BufferGeometry();
      const NI = Math.round(1700 * QUALITY.particles), ip = new Float32Array(NI * 3), ic = new Float32Array(NI * 3), is = new Float32Array(NI), isd = new Float32Array(NI), ia = new Float32Array(NI);
      for (let i = 0; i < NI; i++) {
        const u = Math.pow(Math.random(), .8), y = BASE_Y + u * H;
        const cone = R * Math.pow(1 - u, .92) * rand(.95, 1.06);
        const a = rand(0, 6.283);
        ip[i * 3] = Math.cos(a) * cone; ip[i * 3 + 1] = y; ip[i * 3 + 2] = Math.sin(a) * cone;
        ic[i * 3] = .82; ic[i * 3 + 1] = .94; ic[i * 3 + 2] = 1;
        is[i] = rand(.55, 1.18); isd[i] = Math.random() * 100; ia[i] = rand(.34, .74);
      }
      iceGeo.setAttribute('position', new THREE.BufferAttribute(ip, 3));
      iceGeo.setAttribute('aColor', new THREE.BufferAttribute(ic, 3));
      iceGeo.setAttribute('aSize', new THREE.BufferAttribute(is, 1));
      iceGeo.setAttribute('aSeed', new THREE.BufferAttribute(isd, 1));
      iceGeo.setAttribute('aAlpha', new THREE.BufferAttribute(ia, 1));
      const iceMat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: TEX_DOT }, uTime: { value: 0 }, uDpr: { value: DPR }, uTwinkle: { value: 1.2 }, uBright: { value: 1 }, uSize: { value: 1 }, uColor: { value: new THREE.Color(1, 1, 1) } },
        vertexShader: `attribute vec3 aColor;attribute float aSize;attribute float aSeed;attribute float aAlpha;uniform float uTime,uDpr,uTwinkle,uBright,uSize;varying vec3 vColor;varying float vA;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);float tw=1.0+uTwinkle*.5*sin(uTime*2.2+aSeed*17.0);gl_PointSize=aSize*uSize*uDpr*(52.0/max(1.0,-mv.z))*tw;gl_Position=projectionMatrix*mv;vColor=aColor*uBright;vA=aAlpha*(.5+.5*tw);}`,
        fragmentShader: `uniform sampler2D uMap;varying vec3 vColor;varying float vA;void main(){vec4 t=texture2D(uMap,gl_PointCoord);if(t.a<.01)discard;gl_FragColor=vec4(vColor*t.rgb,t.a*vA);}`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
      });
      icePoints = new THREE.Points(iceGeo, iceMat); icePoints.frustumCulled = false; world.add(icePoints);

      // 萤火星尘
      fireGroup = new THREE.Group(); world.add(fireGroup);
      for (let i = 0; i < 60; i++) {
        const m = new THREE.SpriteMaterial({ map: TEX_GLOW, color: new THREE.Color(i % 4 ? '#ffd98a' : '#ffeecb'), transparent: true, opacity: rand(.22, .5), blending: THREE.AdditiveBlending, depthWrite: false });
        const s = new THREE.Sprite(m);
        s.scale.setScalar(rand(.11, .34));
        s.position.set(rand(-8, 8), rand(-1.8, 8), rand(-4, 5));
        s.userData.base = s.position.clone();
        s.userData.ph = rand(0, 6.28); s.userData.sp = rand(.2, .7);
        fireGroup.add(s);
      }
    }

    /* ---------- 照片星球 ---------- */
    function makeOrbGroup() {
      if (orbGroup) { world.remove(orbGroup); orbGroup.traverse(o => { if (o.material) o.material.dispose(); }); }
      orbGroup = new THREE.Group(); world.add(orbGroup);
      orbs = [];
      const n = photoURLs.length;
      for (let i = 0; i < n; i++) {
        const holder = new THREE.Group();
        const tex = orbTextures[i];
        const mat = new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false, depthTest: true,
          blending: THREE.NormalBlending, opacity: 1
        });
        const sp = new THREE.Sprite(mat);
        const baseScale = rand(.9, 1.15);
        sp.scale.set(.64 * baseScale, .64 * baseScale, 1);
        holder.add(sp);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({
          map: TEX_SOFT, color: new THREE.Color('#ffdc9c'), transparent: true, opacity: .06,
          blending: THREE.AdditiveBlending, depthWrite: false
        }));
        glow.scale.set(1.1 * baseScale, 1.1 * baseScale, 1);
        holder.add(glow);
        holder.userData.glow = glow;
        holder.userData.url = photoURLs[i];
        holder.userData.index = i;
        holder.position.set(0, 0, 0);
        orbGroup.add(holder);

        const a0 = i * 2.399963;
        const u = (i + .5) / n;
        orbs.push({
          group: holder, sprite: sp, glow, url: photoURLs[i],
          a0, r: rand(2.84, 4.02), y: BASE_Y + .9 + u * (H - 2.9), phase: rand(0, 6.28),
          wangle: (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2,
          hp: (i / Math.max(1, n)) * Math.PI * 2, hseed: rand(0, 6.28),
          vel: new THREE.Vector3(), spin: rand(.2, .6), morph: null, scale: baseScale, hoverK: 0, popped: false, scK: 1, flare: 0
        });
      }
      // 开场：照片从星尘中汇聚
      if (!introPlayed && !FAST) {
        orbs.forEach(o => {
          o.morph = { from: new THREE.Vector3(rand(-11, 11), rand(-1, 9), rand(-5, 5)), t: 0, dur: 2.7 };
        });
      }
      applyOrbCount(true);
    }

    function orbTarget(o, time) {
      const m = state.mode;
      if (m === 'cloud') {
        // 照片聚成居中的一团星云：范围收在中间空场（不压左侧标题与右侧设置面板），缓慢环绕
        const cr = 3.4 + (o.a0 % 1) * 2.2;
        const ang = o.a0 * 1.7 + time * .05;
        return new THREE.Vector3(
          Math.cos(ang) * cr * 1.05,
          1.4 + (Math.sin(o.phase) * .5 + .5) * 4.8 + Math.sin(time * .35 + o.phase) * .28,
          Math.sin(ang) * cr * .62 - 1.2
        );
      }
      if (m === 'wreath') {
        const a = o.wangle;
        return new THREE.Vector3(
          Math.cos(a) * 3.58 + Math.sin(time * .8 + o.phase) * .02,
          1.9 + Math.sin(a) * 3.58,
          .72 + Math.sin(time * 1.2 + o.phase) * .05
        );
      }
      if (m === 'heart') {
        const a = o.hp;
        const hx = 16 * Math.pow(Math.sin(a), 3);
        const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
        return new THREE.Vector3(hx * .215 * .92, 2.3 + hy * .215 * .92, .5 + Math.sin(time + o.hseed) * .05);
      }
      const a = o.a0 + time * .055;
      return new THREE.Vector3(Math.cos(a) * o.r, o.y + Math.sin(time * .7 + o.phase) * .09, Math.sin(a) * o.r);
    }

    /* ---------- 挂饰动画（参照 526★ particle.js）：散开翻滚飞入球壳 / 聚拢阻尼归位 / 树形态缓慢自转 ---------- */
    const _ornDummy = new THREE.Object3D();
    function updateOrnaments(dt, time) {
      if (!ornStates.length) return;
      const exp = state.exploded;
      if (ornIntroT < 2) ornIntroT = Math.min(2, ornIntroT + dt);
      const settling = ornIntroT < 1.5;
      const rate = exp ? 1.8 : settling ? 1.5 : 2.4;
      const k = 1 - Math.exp(-rate * dt);
      const kd = Math.min(1, dt * 2.0);
      const ku = Math.min(1, dt * 1.8);
      for (let n = 0; n < ornStates.length; n++) {
        const os = ornStates[n];
        const tg = exp ? os.scatter : os.home;
        os.cur.x += (tg.x - os.cur.x) * k;
        os.cur.y += (tg.y - os.cur.y) * k;
        os.cur.z += (tg.z - os.cur.z) * k;
        if (exp) {
          os.rx += os.spinX * dt; os.ry += os.spinY * dt; os.rz += os.spinZ * dt;
        } else {
          os.rx += (0 - os.rx) * kd; os.rz += (0 - os.rz) * kd;
          os.ry += .5 * dt;
        }
        let scT;
        if (settling) {
          const e = clamp((ornIntroT - os.delay) / .85, 0, 1);
          scT = os.scale * e * e * (3 - 2 * e);
        } else {
          scT = exp ? os.scale * 1.12 : os.scale;
        }
        os.curScale += (scT - os.curScale) * ku;
        _ornDummy.position.copy(os.cur);
        _ornDummy.rotation.set(os.rx, os.ry, os.rz);
        _ornDummy.scale.setScalar(Math.max(.0001, os.curScale));
        _ornDummy.updateMatrix();
        os.mesh.setMatrixAt(os.i, _ornDummy.matrix);
      }
      for (let m = 0; m < ornMeshes.length; m++) ornMeshes[m].mesh.instanceMatrix.needsUpdate = true;
    }

    function explode() {
      state.exploded = true;
      // 手势接管旋转时，从当前朝向开始计算，避免跳变
      if (state.hand.active) {
        const h = state.hand;
        h.baseNX = h.nx; h.baseNY = h.ny; h.baseY = world.rotation.y; h.baseX = world.rotation.x;
      }
      setDecorVisibility(state.mode);
      systems.forEach(sys => {
        sys.morph = null;
        for (let i = 0; i < sys.count; i++) {
          const x = sys.pos[i * 3], y = sys.pos[i * 3 + 1], z = sys.pos[i * 3 + 2];
          const d = Math.sqrt(x * x + (y - 1) * (y - 1) + z * z) + .001;
          const sp = rand(3.5, 11);
          sys.vel[i * 3] = x / d * sp + rand(-1.5, 1.5);
          sys.vel[i * 3 + 1] = y / d * sp + rand(0, 3.5);
          sys.vel[i * 3 + 2] = z / d * sp + rand(-1.5, 1.5);
        }
      });
      orbs.forEach(o => {
        o.morph = null;
        const p = o.group.position;
        const d = p.length() + .001;
        o.vel.set(p.x / d, p.y / d + .4, p.z / d).multiplyScalar(rand(2.5, 5));
      });
    }

    function gather() {
      startMorph(state.mode, 2.5);
      state.exploded = false;
    }

    function setMode(mode) {
      if (state.mode === mode && !state.exploded) return;
      state.mode = mode;
      startMorph(mode, 1.9);
    }

    /* ---------- 设置 ---------- */
    function setDecorVisibility(mode) {
      const tree = mode === 'tree' && !state.exploded;
      if (shadowMesh) shadowMesh.visible = settings.shadow && tree;
      if (starGroup) starGroup.visible = tree;
      if (ringGroup) ringGroup.visible = tree;
      if (icePoints) icePoints.visible = settings.ice && tree;
      if (ornamentGroup) ornamentGroup.visible = settings.ornament && mode === 'tree';
      if (wreathGroup) wreathGroup.visible = mode === 'wreath';
    }

    function applyCounts() {
      let shown = 0;
      orbs.forEach((o, i) => {
        const vis = i < settings.orbs;
        o.group.visible = vis;
        if (vis) shown++;
      });
      document.documentElement.style.setProperty('--orbCount', shown);
      if (ornamentGroup && ornTotal) {
        const n = clamp(Math.round(settings.orn), 0, ornTotal);
        const vis = {};
        for (let g = 0; g < n; g++) { const k = ornKindSeq[g]; vis[k] = (vis[k] || 0) + 1; }
        ornMeshes.forEach(om => { om.mesh.count = vis[om.ki] || 0; });
      }
    }

    function applyOrbCount() { applyCounts(); }

    function applySettings(s) {
      Object.assign(settings, s);
      const leaf = systems.find(x => x.kind === 'leaf');
      if (leaf) {
        const map = { '随光': 0xffffff, '暗绿': 0xa9c9b2, '暖金': 0xf0c98c, '冰蓝': 0xb3d6e2 };
        leaf.mat.uniforms.uColor.value.setHex(map[settings.color] || 0xffffff);
        leaf.mat.uniforms.uTwinkle.value = settings.twinkle / 100 * 0.5;
        leaf.baseBright = settings.tree / 100;
        leaf.mat.uniforms.uBright.value = leaf.baseBright * modeDimCur;
      }
      systems.forEach(sys => {
        if (sys.kind === 'light' || sys.kind === 'garland' || sys.kind === 'flare') {
          sys.baseBright = settings.tree / 100 * 1.0;
          sys.mat.uniforms.uBright.value = sys.baseBright * modeDimCur;
          sys.mat.uniforms.uTwinkle.value = settings.twinkle / 100 * (sys.kind === 'flare' ? .8 : 1);
        }
      });
      if (icePoints) icePoints.material.uniforms.uTwinkle.value = settings.twinkle / 100 * 1.3;
      setDecorVisibility(state.mode);
      if (fireGroup) fireGroup.visible = settings.fire;
      if (nebulaGroup) nebulaGroup.children.forEach(c => {
        if (c.material) {
          const base = c.userData.baseOpacity != null ? c.userData.baseOpacity : c.material.opacity;
          c.material.opacity = base * (settings.neb / 141);
        }
      });
      if (skyMesh) skyMesh.material.uniforms.uNeb.value = clamp(settings.neb / 141, 0, 2);
      if (backGlow) backGlow.material.opacity = .016 * (settings.neb / 141);
      if (ringGroup) ringGroup.children.forEach(l => { l.material.opacity = Math.min(.6, .12 * (settings.halo / 113)); });
      bloom.strength = .026 * (settings.halo / 113);
      applyCounts();
    }

    /* ---------- 后期：HDR + 双层泛光 + ACES + 锐化 / 颗粒 / 暗角 ---------- */
    const bloom = { strength: .026, rtScene: null, rtBright: null, rtA: null, rtB: null, rtWA: null, rtWB: null, w: 1, h: 1, ww: 1, wh: 1 };
    let fsScene, fsCam, fsMesh, matBright, matBlur, matComp;

    function initBloom() {
      bloom.rtScene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, samples: QUALITY.samples });
      const hf = { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false };
      bloom.rtBright = new THREE.WebGLRenderTarget(1, 1, hf);
      bloom.rtA = new THREE.WebGLRenderTarget(1, 1, hf);
      bloom.rtB = new THREE.WebGLRenderTarget(1, 1, hf);
      bloom.rtWA = new THREE.WebGLRenderTarget(1, 1, hf);
      bloom.rtWB = new THREE.WebGLRenderTarget(1, 1, hf);
      fsScene = new THREE.Scene();
      fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      fsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
      fsScene.add(fsMesh);

      matBright = new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, threshold: { value: .98 }, knee: { value: .26 } },
        vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `uniform sampler2D tDiffuse;uniform float threshold,knee;varying vec2 vUv;
        void main(){vec3 c=min(texture2D(tDiffuse,vUv).rgb,vec3(6.0));float l=max(c.r,max(c.g,c.b));float k=smoothstep(threshold,threshold+knee,l);gl_FragColor=vec4(c*k,1.);}`
      });
      matBlur = new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2() }, texel: { value: new THREE.Vector2() }, spread: { value: 1 } },
        vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 dir;uniform vec2 texel;uniform float spread;varying vec2 vUv;
        void main(){vec3 sum=vec3(0.);float wsum=0.;
          for(int i=-5;i<=5;i++){float w=exp(-float(i*i)/12.0);sum+=texture2D(tDiffuse,vUv+dir*texel*float(i)*spread).rgb*w;wsum+=w;}
          gl_FragColor=vec4(sum/wsum,1.);}`
      });
      matComp = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null }, tBloom: { value: null }, tBloomWide: { value: null },
          uStrength: { value: .026 }, uTime: { value: 0 }, uExposure: { value: 1.08 },
          uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) }
        },
        vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `
          uniform sampler2D tScene;uniform sampler2D tBloom;uniform sampler2D tBloomWide;
          uniform float uStrength,uTime,uExposure;uniform vec2 uTexel;varying vec2 vUv;
          vec3 aces(vec3 x){const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);}
          vec3 lin2srgb(vec3 c){return mix(1.055*pow(max(c,0.),vec3(.41666))-.055,c*12.92,step(c,vec3(.0031308)));}
          float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
          void main(){
            vec2 uv=vUv; vec2 cc=uv-0.5; float r2=dot(cc,cc);
            // 轻微色散（只影响画面边缘）
            vec2 ca=cc*r2*0.0030;
            vec3 s;
            s.r=texture2D(tScene,uv+ca).r;
            s.g=texture2D(tScene,uv).g;
            s.b=texture2D(tScene,uv-ca).b;
            // 反锐化掩模：让每一颗星都利落
            vec3 nb=texture2D(tScene,uv+vec2(uTexel.x,0.)).rgb+texture2D(tScene,uv-vec2(uTexel.x,0.)).rgb
                   +texture2D(tScene,uv+vec2(0.,uTexel.y)).rgb+texture2D(tScene,uv-vec2(0.,uTexel.y)).rgb;
            s+=(s-nb*0.25)*0.62;
            // 泛光以紧致光晕为主，大范围柔光只留一点点
            vec3 b=texture2D(tBloom,uv).rgb*0.46+texture2D(tBloomWide,uv).rgb*0.11;
            vec3 col=s+b*uStrength;
            col*=uExposure;
            col=aces(col);
            float lum=dot(col,vec3(0.2989,0.5870,0.1140));
            col=mix(vec3(lum),col,1.07);
            col*=mix(vec3(1.0),vec3(1.03,1.0,0.955),smoothstep(0.45,0.95,lum));
            float vig=1.0-smoothstep(0.30,0.88,length(cc*vec2(1.0,0.94)));
            col*=mix(0.76,1.0,vig);
            float g=hash(uv*vec2(1733.0,977.0)+fract(uTime)*17.13)-0.5;
            col+=g*0.012*(1.0-lum*0.6);
            col=lin2srgb(clamp(col,0.0,1.0));
            gl_FragColor=vec4(col,1.0);
          }`
      });
    }

    function pass(mat, target) {
      fsMesh.material = mat;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(fsScene, fsCam);
    }

    function resize() {
      W = innerWidth; H2 = innerHeight;
      let pr = Math.min(devicePixelRatio || 1, QUALITY.pixelRatio) * renderScale;
      // 高 DPR / 4K 屏保护：限制绘图缓冲总像素，避免全屏时显存与填充率暴涨
      const MAX_PIXELS = 4.6e6;
      if (W * H2 * pr * pr > MAX_PIXELS) pr = Math.sqrt(MAX_PIXELS / (W * H2));
      DPR = pr;
      renderer.setPixelRatio(DPR);
      renderer.setSize(W, H2);
      camera.aspect = W / H2; camera.updateProjectionMatrix();
      const v = new THREE.Vector2(); renderer.getDrawingBufferSize(v);
      bloom.rtScene.setSize(v.x, v.y);
      bloom.w = Math.max(1, Math.floor(v.x / 2)); bloom.h = Math.max(1, Math.floor(v.y / 2));
      bloom.rtBright.setSize(bloom.w, bloom.h);
      bloom.rtA.setSize(bloom.w, bloom.h);
      bloom.rtB.setSize(bloom.w, bloom.h);
      bloom.ww = Math.max(1, Math.floor(v.x / 4)); bloom.wh = Math.max(1, Math.floor(v.y / 4));
      bloom.rtWA.setSize(bloom.ww, bloom.wh);
      bloom.rtWB.setSize(bloom.ww, bloom.wh);
      matComp.uniforms.uTexel.value.set(1 / v.x, 1 / v.y);
      systems.forEach(s => s.mat.uniforms.uDpr.value = DPR);
      if (icePoints) icePoints.material.uniforms.uDpr.value = DPR;
      snowList.forEach(sn => sn.mat.uniforms.uDpr.value = DPR);
    }

    /* ---------- 更新 ---------- */
    let lastReal = performance.now(), fpsAcc = 0, fpsN = 0, statAcc = 0;
    function tick(now) {
      requestAnimationFrame(tick);
      if (!inited) return;
      const realDt = Math.max(.001, (now - lastReal) / 1000); lastReal = now;
      const dt = Math.min(.05, realDt);
      const t0 = performance.now();
      state.time += dt;
      const time = state.time;

      // 旋转（参照 526★ main.js：星光散开 / 星光云时手掌位置驱动旋转；圣诞树 / 花环 / 暖心时张开手掌并移动同样可旋转；
      // 其余时间缓慢自转，鼠标拖动可叠加惯性）
      spinner.vx *= .94; spinner.vy *= .94;
      const hand = state.hand;
      const handRot = hand.active && (state.exploded || state.mode === 'cloud' || hand.palm);
      if (handRot) {
        // 进入手掌旋转时以当前手位 / 当前朝向为基准，不跳变
        if (!hand.rotOn) {
          hand.rotOn = true;
          hand.baseNX = hand.nx; hand.baseNY = hand.ny;
          hand.baseY = world.rotation.y; hand.baseX = world.rotation.x;
        }
        const tgtY = hand.baseY + (hand.nx - hand.baseNX) * Math.PI * .9;
        const tgtX = clamp(hand.baseX + (hand.ny - hand.baseNY) * Math.PI * .32, -.28, .36);
        world.rotation.y += (tgtY - world.rotation.y) * Math.min(1, dt * 3.0);
        world.rotation.x += (tgtX - world.rotation.x) * Math.min(1, dt * 3.0);
        spinner.rotX = world.rotation.x;
        spinner.manualT = time;   // 记下最后一次手动旋转：松开 2.2s 后平面形态自动回到正面
      } else {
        // 从手掌旋转切回惯性 / 自转：承接当前俯仰角，避免回弹
        if (hand.rotOn) { hand.rotOn = false; spinner.rotX = world.rotation.x; }
        const planar = state.mode === 'wreath' || state.mode === 'heart';
        if (planar) {
          // 花环 / 暖心是面向镜头的平面造型：不 360° 自转（会转到侧面变扁、甚至看不见），
          // 改为左右轻摆（±17°）；拖动或手掌旋转松手 2.2s 后缓缓回正
          world.rotation.y += spinner.vx;
          spinner.rotX = clamp(spinner.rotX + spinner.vy, -.22, .30);
          if (time - spinner.manualT > 2.2) {
            const swayY = Math.sin(time * .34) * .30;
            const k = Math.min(1, dt * .9);
            world.rotation.y += (swayY - world.rotation.y) * k;
            spinner.rotX += (0 - spinner.rotX) * k;
          }
          world.rotation.x += (spinner.rotX - world.rotation.x) * Math.min(1, dt * 4.5);
        } else {
          world.rotation.y += spinner.vx + (settings.autoRotate ? dt * .14 * settings.speed : 0);
          spinner.rotX = clamp(spinner.rotX + spinner.vy, -.25, .35);
          world.rotation.x += (spinner.rotX - world.rotation.x) * .08;
        }
      }

      // 镜头：开场推进 + 指针视差 + 呼吸
      if (cam.intro < 1) cam.intro = Math.min(1, cam.intro + dt / cam.introDur);
      const ie = 1 - Math.pow(1 - cam.intro, 3);
      cam.px += (mouse.nx - cam.px) * Math.min(1, dt * 2.0);
      cam.py += (mouse.ny - cam.py) * Math.min(1, dt * 2.0);
      camera.position.set(
        cam.px * .95 * ie,
        1.9 + (1 - ie) * 2.6 - cam.py * .55 * ie,
        cam.zDist + (1 - ie) * 13 + Math.sin(time * .22) * .22 * ie
      );
      camera.lookAt(0, 1.35 + (1 - ie) * .2, 0);

      // 粒子
      const dimT = (state.mode === 'wreath' || state.mode === 'heart') ? 0.55 : 1;
      modeDimCur += (dimT - modeDimCur) * Math.min(1, dt * 2);
      systems.forEach(sys => {
        sys.mat.uniforms.uTime.value = time;
        if (sys.baseBright != null) sys.mat.uniforms.uBright.value = sys.baseBright * modeDimCur;
        const tfTarget = state.mode === 'cloud'
          ? (sys.kind === 'leaf' ? .05 : sys.kind === 'garland' ? .10 : .45)
          : 1;
        sys.fade += (tfTarget - sys.fade) * Math.min(1, dt * 3);
        sys.mat.uniforms.uFade.value = sys.fade;
        let dirty = false;
        if (sys.exploded || state.exploded) {
          sys.exploded = true;
          const p = sys.pos, v = sys.vel;
          for (let i = 0; i < sys.count; i++) {
            const i3 = i * 3;
            p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
            v[i3] *= .992; v[i3 + 1] = v[i3 + 1] * .992 - .35 * dt; v[i3 + 2] *= .992;
          }
          dirty = true;
        } else if (sys.morph) {
          const m = sys.morph; m.t += dt;
          let k = Math.min(1, m.t / m.dur);
          const e = easeInOut(k);
          const p = sys.pos, f = m.from, to = m.to;
          for (let i = 0; i < sys.count; i++) {
            const i3 = i * 3;
            p[i3] = f[i3] + (to[i3] - f[i3]) * e;
            p[i3 + 1] = f[i3 + 1] + (to[i3 + 1] - f[i3 + 1]) * e;
            p[i3 + 2] = f[i3 + 2] + (to[i3 + 2] - f[i3 + 2]) * e;
          }
          if (k >= 1) sys.morph = null;
          dirty = true;
        }
        if (dirty) sys.geo.attributes.position.needsUpdate = true;
      });

      // 悬停检测（未炸开时）
      hoverIdx = state.exploded ? -1 : pickOrb(mouse.x, mouse.y);
      orbHoverK += ((hoverIdx >= 0 ? 1 : 0) - orbHoverK) * Math.min(1, dt * 10);
      if (canvasEl) {
        const want = canvasEl._dragDown ? 'grabbing' : (hoverIdx >= 0 ? 'pointer' : 'grab');
        if (canvasEl.style.cursor !== want) canvasEl.style.cursor = want;
      }

      // 照片星球
      orbs.forEach((o, i) => {
        const vis = i < settings.orbs;
        o.group.visible = vis;
        if (!vis) return;
        if (state.exploded && !o.morph) {
          o.group.position.addScaledVector(o.vel, dt);
          o.vel.multiplyScalar(.985);
        } else if (o.morph) {
          o.morph.t += dt;
          const k = Math.min(1, o.morph.t / o.morph.dur);
          const e = easeInOut(k);
          const tg = orbTarget(o, time);
          o.group.position.lerpVectors(o.morph.from, tg, e);
          if (k >= 1) o.morph = null;
        } else {
          const tg = orbTarget(o, time);
          o.group.position.lerp(tg, Math.min(1, dt * 6));
        }
        const hovT = (i === hoverIdx) ? 1 : 0;
        o.hoverK += (hovT - o.hoverK) * Math.min(1, dt * 12);
        if (o.flare > 0) o.flare = Math.max(0, o.flare - dt * 1.45);
        // 参照 526★ particle.js：散开时照片放大（×1.75）并轻微浮动
        const scT = state.exploded ? 1.75 : 1;
        o.scK += (scT - o.scK) * Math.min(1, dt * 3.2);
        const shake = state.exploded ? 1 + .05 * Math.sin(time * 2.2 + o.phase) : 1;
        // 被 OK 手势取走作流星时，原地亮一下并放大，清楚标出这颗回忆是从哪里飞出的
        const fl = o.flare;
        const hs = (1 + .26 * o.hoverK + .72 * Math.sin(Math.min(1, fl) * Math.PI * .5)) * o.scK * shake;
        o.sprite.scale.set(.64 * o.scale * hs, .64 * o.scale * hs, 1);
        if (o.glow) {
          o.glow.scale.set(1.1 * o.scale * hs, 1.1 * o.scale * hs, 1);
          const tw = .22 + .1 * Math.sin(time * 2 + o.phase) + .3 * o.hoverK + .48 * Math.sin(Math.min(1, fl) * Math.PI * .5);
          o.glow.material.opacity = settings.photoGlow ? tw : 0;
        }
      });

      // 星、光环、光晕呼吸
      if (starGroup) {
        const pulse = 1 + .055 * Math.sin(time * 1.6);
        starGroup.scale.setScalar(pulse);
        starGroup.quaternion.copy(camera.quaternion);
        starGroup.rotateZ(Math.sin(time * .35) * .12);
        // 金星明暗呼吸（参照 526★ updateStar：emissiveIntensity 1 + 0.35 sin）
        if (starMesh) starMesh.material.emissiveIntensity = .40 + .26 * Math.sin(time * 1.6);
        const hk = settings.halo / 113;
        starGroup.userData.halo.material.opacity = (.10 + .028 * Math.sin(time * 1.3)) * hk;
        starGroup.userData.halo2.material.opacity = (.12 + .032 * Math.sin(time * 1.9 + 1)) * hk;
      }
      if (ringGroup) ringGroup.rotation.y = time * .06;
      if (ornamentGroup && ornamentGroup.visible) updateOrnaments(dt, time);

      // 冰晶闪烁
      if (icePoints) { icePoints.material.uniforms.uTime.value = time; }

      // 萤火
      if (fireGroup && settings.fire) {
        fireGroup.children.forEach(o => {
          const b = o.userData.base;
          o.position.x = b.x + Math.sin(time * o.userData.sp + o.userData.ph) * .8;
          o.position.y = b.y + Math.cos(time * o.userData.sp * .8 + o.userData.ph) * .5;
          o.material.opacity = .25 + .3 * (0.5 + 0.5 * Math.sin(time * 1.7 + o.userData.ph));
        });
      }
      // 背景光斑
      if (nebulaGroup) nebulaGroup.children.forEach((o) => { if (o.userData.base) o.position.y = o.userData.base.y + Math.sin(time * o.userData.speed * .4 + o.userData.ph) * .4; });

      // 雪
      snowList.forEach(sn => {
        sn.mat.uniforms.uTime.value = time;
        const p = sn.pos, v = sn.vel;
        for (let i = 0; i < sn.count; i++) {
          const i3 = i * 3;
          p[i3 + 1] -= v[i] * dt * 2.0;
          // 轻微左右摆动，雪落得更自然
          p[i3] += Math.sin(time * .6 + i * 1.7) * .16 * dt;
          if (p[i3 + 1] < -3) { p[i3 + 1] = 14; p[i3] = rand(-16, 16); p[i3 + 2] = rand(-12, 8); }
        }
        sn.geo.attributes.position.needsUpdate = true;
      });

      // 极光夜空色温随形态渐变
      if (skyMesh) {
        skyMesh.material.uniforms.uTime.value = time;
        const tgt = SKY_TINTS[state.mode] || SKY_TINTS.tree;
        skyTintCur.lerp(tgt, Math.min(1, dt * 1.4));
        skyMesh.material.uniforms.uTint.value.copy(skyTintCur);
      }

      // 流星
      shoots.forEach(s => {
        if (!s.active) {
          s.wait -= dt;
          if (s.wait <= 0) {
            s.active = true; s.t = 0; s.dur = rand(.8, 1.35);
            s.from.set(rand(-24, 24), rand(9, 19), rand(-42, -28));
            const dir = Math.random() < .5 ? -1 : 1;
            s.vel.set(dir * rand(5.5, 10), -rand(2.6, 4.6), 0);
            s.len = rand(5.5, 9);
            s.sp.material.rotation = Math.atan2(s.vel.y, s.vel.x);
            s.sp.scale.set(s.len, s.len * .16, 1);
            s.sp.visible = true;
          }
        } else {
          s.t += dt;
          const k = s.t / s.dur;
          if (k >= 1) { s.active = false; s.sp.visible = false; s.wait = rand(6, 15); return; }
          s.sp.position.set(s.from.x + s.vel.x * s.t, s.from.y + s.vel.y * s.t, s.from.z);
          s.sp.material.opacity = Math.sin(Math.PI * k) * .85;
        }
      });

      // 渲染 + 后期
      renderer.setRenderTarget(bloom.rtScene);
      renderer.clear();
      renderer.render(scene, camera);

      matBright.uniforms.tDiffuse.value = bloom.rtScene.texture;
      pass(matBright, bloom.rtBright);

      // 紧致辉光（半分辨率）
      matBlur.uniforms.texel.value.set(1 / bloom.w, 1 / bloom.h);
      matBlur.uniforms.spread.value = 1.0;
      matBlur.uniforms.tDiffuse.value = bloom.rtBright.texture;
      matBlur.uniforms.dir.value.set(1, 0); pass(matBlur, bloom.rtB);
      matBlur.uniforms.tDiffuse.value = bloom.rtB.texture;
      matBlur.uniforms.dir.value.set(0, 1); pass(matBlur, bloom.rtA);

      // 大范围柔光（四分之一分辨率）
      matBlur.uniforms.texel.value.set(1 / bloom.ww, 1 / bloom.wh);
      matBlur.uniforms.spread.value = 1.5;
      matBlur.uniforms.tDiffuse.value = bloom.rtA.texture;
      matBlur.uniforms.dir.value.set(1, 0); pass(matBlur, bloom.rtWB);
      matBlur.uniforms.tDiffuse.value = bloom.rtWB.texture;
      matBlur.uniforms.dir.value.set(0, 1); pass(matBlur, bloom.rtWA);

      matComp.uniforms.tScene.value = bloom.rtScene.texture;
      matComp.uniforms.tBloom.value = bloom.rtA.texture;
      matComp.uniforms.tBloomWide.value = bloom.rtWA.texture;
      matComp.uniforms.uStrength.value = bloom.strength;
      matComp.uniforms.uTime.value = time;
      pass(matComp, null);

      // 统计
      const cpu = performance.now() - t0;
      fpsAcc += realDt; fpsN++;
      statAcc += dt;
      if (statAcc > .5) {
        stats.fps = Math.round(fpsN / fpsAcc);
        stats.cpu = Math.round(clamp(cpu / 16.7 * 100, 0, 100));
        stats.gpu = Math.round(clamp(38 + (60 - stats.fps) * 1.05, 6, 92));
        fpsAcc = 0; fpsN = 0; statAcc = 0;
        // 动态分辨率（仅硬件 GPU）：连续低帧率自动降分辨率，恢复流畅后再逐级升回
        if (!QUALITY.software && document.visibilityState === 'visible' && stats.fps > 0) {
          if (stats.fps < 28) { lowFpsStreak++; highFpsStreak = 0; }
          else if (stats.fps > 52) { highFpsStreak++; lowFpsStreak = 0; }
          else { lowFpsStreak = 0; highFpsStreak = 0; }
          // 触屏设备最低渲染比例抬到 0.8（2x 屏即 1.6x 物理像素），动态降载时也不至于糊；桌面维持 0.62
          const minScale = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? .8 : .62;
          if (lowFpsStreak >= 4 && renderScale > minScale) {
            renderScale = Math.max(minScale, renderScale * .85); lowFpsStreak = 0; highFpsStreak = 0; resize();
          } else if (highFpsStreak >= 14 && renderScale < 1) {
            renderScale = Math.min(1, renderScale / .88); highFpsStreak = 0; resize();
          }
        }
        if (onStats) onStats(stats);
      }
    }

    /* ---------- 交互 ---------- */
    function bindPointer(canvas) {
      let down = false, moved = 0, lx = 0, ly = 0, downT = 0;
      canvas.addEventListener('pointerdown', e => {
        down = true; moved = 0; lx = e.clientX; ly = e.clientY; downT = performance.now();
        canvas._dragDown = true;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      });
      canvas.addEventListener('pointermove', e => {
        if (!down) return;
        const dx = e.clientX - lx, dy = e.clientY - ly;
        lx = e.clientX; ly = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
        spinner.vx += dx * .00030;
        spinner.vy += dy * .00018;
        spinner.manualT = state.time;
      });
      canvas.addEventListener('pointerup', e => {
        down = false;
        canvas._dragDown = false;
        if (moved < 7 && performance.now() - downT < 500) {
          const idx = pickOrb(e.clientX, e.clientY);
          if (idx >= 0 && onOrbClick) onOrbClick(idx);
        }
      });
      canvas.addEventListener('pointerleave', () => { down = false; canvas._dragDown = false; });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        cam.zDist = clamp(cam.zDist + e.deltaY * .012, 11, 27);
        cam.intro = 1;
      }, { passive: false });
      canvas.addEventListener('dblclick', () => { if (!state.exploded) explode(); });
      window.addEventListener('pointermove', e => {
        mouse.x = e.clientX; mouse.y = e.clientY;
        mouse.nx = (e.clientX / W) * 2 - 1;
        mouse.ny = (e.clientY / H2) * 2 - 1;
      }, { passive: true });
      canvas.style.cursor = 'grab';
    }

    function pickOrb(sx, sy) {
      let best = -1, bd = 46;
      const v = new THREE.Vector3();
      orbs.forEach((o, i) => {
        if (!o.group.visible) return;
        o.group.getWorldPosition(v).project(camera);
        const x = (v.x * .5 + .5) * W;
        const y = (-v.y * .5 + .5) * H2;
        const d = Math.hypot(x - sx, y - sy);
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    }

    function nearestOrb(x, y) {
      let best = -1, bd = 190;
      const v = new THREE.Vector3();
      orbs.forEach((o, i) => {
        if (!o.group.visible) return;
        o.group.getWorldPosition(v).project(camera);
        const sx = (v.x * .5 + .5) * W, sy = (-v.y * .5 + .5) * H2;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bd) { bd = d; best = i; }
      });
      if (best < 0 && orbs.length) {
        let bc = 1e9;
        orbs.forEach((o, i) => {
          if (!o.group.visible) return;
          o.group.getWorldPosition(v).project(camera);
          const d = Math.hypot(v.x, v.y);
          if (d < bc) { bc = d; best = i; }
        });
      }
      return best;
    }

    /* ---------- 手势随机取照片 + 流星轨迹定位 ---------- */
    let lastRandOrb = -1;
    // 从当前挂在树上的照片里随机挑一颗（尽量挑屏幕内看得见的，且不连续重复同一颗）
    function randomOrb() {
      const visible = [], onScreen = [], far = [];
      const v = new THREE.Vector3();
      const minR = Math.min(W, H2) * .17;
      orbs.forEach((o, i) => {
        if (!o.group.visible || i >= settings.orbs) return;
        visible.push(i);
        o.group.getWorldPosition(v).project(camera);
        const sx = (v.x * .5 + .5) * W, sy = (-v.y * .5 + .5) * H2;
        if (v.z < 1 && sx > 24 && sx < W - 24 && sy > 36 && sy < H2 - 36) {
          onScreen.push(i);
          // 离画面中心有一定距离的星球才有一道看得清的流星轨迹（正好挡在树后的星球飞出来只有一小截）
          if (Math.hypot(sx - W / 2, sy - H2 / 2) > minR) far.push(i);
        }
      });
      if (!visible.length) return -1;
      const pool = far.length ? far : onScreen.length ? onScreen : visible;
      const filtered = pool.length > 1 ? pool.filter(i => i !== lastRandOrb) : pool;
      const pick = filtered.length ? filtered : pool;
      const idx = pick[Math.floor(Math.random() * pick.length)];
      lastRandOrb = idx;
      return idx;
    }
    // 某颗照片星球的屏幕坐标（CSS 像素，相对视口左上角）
    function getOrbScreen(i) {
      const o = orbs[i];
      if (!o) return null;
      const v = new THREE.Vector3();
      o.group.getWorldPosition(v).project(camera);
      return {
        x: (v.x * .5 + .5) * W,
        y: (-v.y * .5 + .5) * H2,
        z: v.z,
        visible: !!o.group.visible
      };
    }
    function flareOrb(i) {
      if (orbs[i]) orbs[i].flare = 1;
    }

    /* ---------- 保存当前画面（参照 526★ Save Image：重走一遍合成通道后导出 PNG） ---------- */
    function capture() {
      return new Promise(resolve => {
        try {
          if (!inited) return resolve(null);
          matComp.uniforms.uStrength.value = bloom.strength;
          matComp.uniforms.uTime.value = state.time;
          pass(matComp, null);
          if (canvasEl && canvasEl.toBlob) canvasEl.toBlob(b => resolve(b), 'image/png');
          else resolve(null);
        } catch (e) { resolve(null); }
      });
    }

    /* ---------- 手势光标 → 旋转星海 / 全形态手掌旋转 ---------- */
    function setHand(nx, ny, active) {
      const h = state.hand;
      if (!active) h.palm = false;
      const wasActive = h.active;
      h.nx = nx; h.ny = ny; h.active = active;
      // 星光云 / 星光散开里一出现手就旋转：在「手刚出现」这一刻立刻记下基准，
      // 不依赖下一帧渲染；即使设备帧率低、第一帧来得慢，手移动也不会丢掉起始位置
      if (active && !wasActive && (state.exploded || state.mode === 'cloud')) {
        h.rotOn = true;
        h.baseNX = nx; h.baseNY = ny;
        h.baseY = world.rotation.y; h.baseX = world.rotation.x;
      }
    }
    // 当前手型是否为「张开手掌」（且未处于挥手锁定）；只有掌心移动时页面才会把它设为 true
    function setHandPalm(palm) {
      const h = state.hand;
      h.palm = !!(palm && h.active);
    }

    /* ---------- 启动 ---------- */
    function loadImages(urls) {
      return Promise.all(urls.map(u => new Promise(res => {
        let done = false, tm = 0;
        const fin = img => { if (done) return; done = true; clearTimeout(tm); res(img); };
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => fin(img);
        img.onerror = () => fin(null);
        // 移动网络偶发请求挂起时不能让整个启动流程永远等图：超时用暖金占位纹理继续
        tm = setTimeout(() => fin(null), 8000);
        img.src = u;
      })));
    }

    async function setPhotos(urls) {
      photoURLs = urls.slice(0, 40);
      const imgs = await loadImages(photoURLs);
      // 释放上一批照片纹理（反复放入新照片时不会一直占着显存）
      orbTextures.forEach(t => { try { t.dispose(); } catch (e) {} });
      orbTextures = imgs.map((img) => {
        if (img) return orbTexture(img);
        const c = document.createElement('canvas'); c.width = c.height = 256;
        const g = c.getContext('2d');
        const gr = g.createRadialGradient(128, 128, 8, 128, 128, 120);
        gr.addColorStop(0, '#f7dfa8'); gr.addColorStop(1, '#5a3f1c');
        g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
      });
      makeOrbGroup();
      introPlayed = true;
      applySettings(settings);
    }

    function playIntro() {
      if (FAST) return;
      // 开场：所有粒子从星尘云团汇聚成树
      const dur = 3.3;
      systems.forEach(sys => {
        const from = new Float32Array(sys.count * 3);
        for (let i = 0; i < sys.count; i++) {
          const th = rand(0, 6.283), ph = Math.acos(rand(-1, 1)), r = rand(6.5, 17);
          from[i * 3] = Math.sin(ph) * Math.cos(th) * r;
          from[i * 3 + 1] = 1.6 + Math.cos(ph) * r * .62;
          from[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r * .7;
        }
        sys.morph = { from, to: sys.targets.tree, t: 0, dur };
      });
      // 开场：挂饰从散开球壳翻飞汇聚，并依次弹出生长（参照 526★ 的飞散/归位动画语言）
      ornIntroT = 0;
      ornStates.forEach(os => {
        os.cur.copy(os.scatter); os.curScale = 0;
        os.rx = rand(0, 6.28); os.ry = rand(0, 6.28); os.rz = rand(0, 6.28);
      });
    }

    /* ---------- 环境反射 + 灯光（供 PBR 金属挂饰 / 金星使用） ---------- */
    function buildLightsAndEnv() {
      // 程序化 PMREM 环境：暖金主光箱 + 冷蓝轮廓光，让金球呈现真实高光与暗部
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(24, 24, 24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(.018, .026, .052), side: THREE.BackSide })
      );
      envScene.add(box);
      const addCard = (w, h, r, g, b, x, y, z) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide }));
        m.position.set(x, y, z); m.lookAt(0, 0, 0); envScene.add(m);
      };
      addCard(10, 10, 7.5, 5.2, 2.6, 8, 7, 8);      // 右前上方暖金主光箱
      addCard(7, 7, 2.2, 1.6, .9, -9, 4, 6);        // 左前暖辅光
      addCard(9, 6, 1.0, 2.2, 5.2, -7, 3, -9);      // 左后冷蓝轮廓光
      addCard(10, 10, 1.0, .85, .6, 0, 11, 0);      // 顶部柔光
      addCard(8, 3, .7, .5, .35, 0, -9, 4);         // 地面反光
      addCard(4, 4, 3.4, 2.3, 1.0, 2, 6, -10);      // 背后暖点
      const envRT = pmrem.fromScene(envScene, .04);
      scene.environment = envRT.texture;
      pmrem.dispose();
      envScene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });

      // 树体灯光（只作用于 PBR 材质，不影响自发光粒子系统）
      treeLights = new THREE.Group(); scene.add(treeLights);
      treeLights.add(new THREE.AmbientLight(0x9fb4ff, .22));
      const inner = new THREE.PointLight(0xffa64d, 14, 12, 2); inner.position.set(0, 1.2, 1.4); treeLights.add(inner);
      const key = new THREE.DirectionalLight(0xffd28a, 1.7); key.position.set(13, 16, 15); treeLights.add(key);
      const rim = new THREE.DirectionalLight(0x5f86ff, .9); rim.position.set(-13, 7, -11); treeLights.add(rim);
      const fill = new THREE.DirectionalLight(0xfff1d6, .5); fill.position.set(0, 2, 20); treeLights.add(fill);
      treeLights.userData.inner = inner;
    }

    function init(opts) {
      if (inited) return;
      const canvas = opts.canvas;
      canvasEl = canvas;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      } catch (e) {
        // 部分移动浏览器拒绝高性能 / 抗锯齿上下文：退回最基础的 WebGL 参数再试一次
        renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
      }
      // 软件渲染器（SwiftShader / llvmpipe 等）不启用动态降分辨率，避免无意义地越降越糊
      try {
        const gl = renderer.getContext();
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const rn = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : (gl.getParameter(gl.RENDERER) || ''));
        QUALITY.software = /swiftshader|llvmpipe|software|basic render/i.test(rn);
      } catch (e) {}
      console.info('[拾光圣诞] 画质档位：' + QUALITY.tier + '（粒子 ×' + QUALITY.particles + ' · 挂饰 ×' + QUALITY.ornaments + ' · MSAA ' + QUALITY.samples + '）· 可用 ?quality=high|medium|low 强制指定');
      renderer.setClearColor(0x040b18, 1);
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      scene = new THREE.Scene();
      world = new THREE.Group(); scene.add(world);
      camera = new THREE.PerspectiveCamera(42, W / H2, .1, 200);
      camera.position.set(0, 4.5, 34);
      camera.lookAt(0, 1.35, 0);

      TEX_GLOW = glowTexture(false); TEX_SOFT = glowTexture(true);
      TEX_DOT = dotTexture(); TEX_FLARE = flareTexture();
      initBloom();
      buildLightsAndEnv();
      buildBackground();
      buildTreeSystems();
      buildTargets();
      buildTreeExtras();
      playIntro();
      if (FAST) cam.intro = 1;
      applySettings(settings);
      bindPointer(canvas);
      window.addEventListener('resize', resize);
      resize();
      inited = true;
      lastReal = performance.now();
      requestAnimationFrame(tick);
    }

    return {
      init, setPhotos, setMode, explode, gather, applySettings, resize, setHand, setHandPalm, capture,
      pickOrb, nearestOrb, randomOrb, getOrbScreen, flareOrb,
      getRotation: () => ({ x: world.rotation.x, y: world.rotation.y }),
      get handPalm() { return !!(state.hand.active && state.hand.palm); },
      get mode() { return state.mode; },
      get exploded() { return state.exploded; },
      get orbCount() { return orbs.length; },
      get ornTotal() { return ornTotal; },
      get quality() { return QUALITY.tier; },
      set onStats(fn) { onStats = fn; },
      set onOrbClick(fn) { onOrbClick = fn; },
      get settings() { return settings; }
    };
  })();

  window.Engine = Engine;
})();