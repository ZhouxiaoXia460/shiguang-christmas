/* 拾光圣诞 · 照片直接放入入口
   整页拖拽 / Ctrl+V 粘贴 / 缩略图 “+” / 右下角悬浮按钮
   统一复用 #fileInput 的 change 流程（app.js 内已有完整导入逻辑） */
(function () {
  'use strict';

  if (window.__photoDropInstalled) return;
  window.__photoDropInstalled = true;

  var MAX_FILES = 60;
  var TYPE_RE = /^image\//i;
  var EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

  function isImage(file) {
    if (!file) return false;
    return TYPE_RE.test(file.type || '') || EXT_RE.test(file.name || '');
  }

  function getInput() { return document.getElementById('fileInput'); }

  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(el._pdTimer);
    el._pdTimer = setTimeout(function () { el.classList.remove('on'); }, 2400);
  }

  function addFiles(fileList) {
    var input = getInput();
    if (!input) { toast('照片入口还没准备好，请刷新页面'); return; }

    var files = Array.prototype.slice.call(fileList || []).filter(isImage);
    if (!files.length) { toast('请放入 JPG / PNG / WebP 图片'); return; }
    if (files.length > MAX_FILES) {
      files = files.slice(0, MAX_FILES);
      toast('一次最多放入 ' + MAX_FILES + ' 张，已取前 ' + MAX_FILES + ' 张');
    }

    try {
      var dt = new DataTransfer();
      files.forEach(function (f) { dt.items.add(f); });
      input.files = dt.files;
    } catch (err) {
      toast('这个浏览器不支持直接放入，请点“+ 放入我的照片”选择');
      return;
    }

    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function openPicker() {
    var input = getInput();
    if (!input) { toast('照片入口还没准备好，请稍等'); return; }
    input.click();
  }

  /* ---------------- 全屏投放层 ---------------- */

  var overlay = null;
  var dragDepth = 0;

  function buildOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'dropOverlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML =
      '<div class="do-card">' +
        '<div class="do-star">✦</div>' +
        '<div class="do-title">把照片放到这里</div>' +
        '<div class="do-sub">松开鼠标，让它们成为树上的星光</div>' +
        '<div class="do-hint">支持 JPG / PNG / WebP · 可一次放多张</div>' +
      '</div>';
    document.body.appendChild(overlay);
    return overlay;
  }

  function hasFiles(e) {
    var dt = e.dataTransfer;
    if (!dt || !dt.types) return false;
    for (var i = 0; i < dt.types.length; i++) {
      if (dt.types[i] === 'Files') return true;
    }
    return false;
  }

  function showOverlay() {
    var el = buildOverlay();
    el.classList.add('on');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(hideOverlay, 9000);
  }

  function hideOverlay() {
    dragDepth = 0;
    if (overlay) {
      overlay.classList.remove('on');
      clearTimeout(overlay._hideTimer);
    }
  }

  window.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    showOverlay();
  }, true);

  window.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    var el = buildOverlay();
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(hideOverlay, 9000);
  }, true);

  window.addEventListener('dragleave', function (e) {
    if (!overlay || !overlay.classList.contains('on')) return;
    dragDepth--;
    if (dragDepth <= 0 || e.clientX <= 0 || e.clientY <= 0) hideOverlay();
  }, true);

  window.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    var files = e.dataTransfer && e.dataTransfer.files;
    hideOverlay();
    if (files && files.length) addFiles(files);
  }, true);

  window.addEventListener('dragend', hideOverlay, true);

  /* ---------------- Ctrl+V 粘贴 ---------------- */

  document.addEventListener('paste', function (e) {
    var t = e.target;
    // 只有可输入文字的元素才屏蔽粘贴；滑块 / 复选框获得焦点时 Ctrl+V 仍然应该能放照片
    if (t && (t.tagName === 'TEXTAREA' || t.isContentEditable ||
        (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit|reset|file|color)$/i.test(t.type || 'text')))) return;

    var cd = e.clipboardData;
    if (!cd) return;

    var files = [];
    if (cd.files && cd.files.length) {
      files = Array.prototype.slice.call(cd.files).filter(isImage);
    } else if (cd.items) {
      for (var i = 0; i < cd.items.length; i++) {
        var it = cd.items[i];
        if (it.kind === 'file') {
          var f = it.getAsFile();
          if (isImage(f)) files.push(f);
        }
      }
    }
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });

  /* ---------------- 缩略图 “+” 圆点 ---------------- */

  var thumbsObserver = null;

  function ensurePlus() {
    var thumbs = document.getElementById('thumbs');
    if (!thumbs) return;

    if (!thumbsObserver || thumbsObserver._target !== thumbs) {
      if (thumbsObserver) thumbsObserver.disconnect();
      thumbsObserver = new MutationObserver(function () { ensurePlus(); });
      thumbsObserver._target = thumbs;
      thumbsObserver.observe(thumbs, { childList: true });
    }

    if (thumbs.querySelector('.thumb-add')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'thumb-add';
    b.title = '放入照片（也可以直接拖到页面任意位置，或 Ctrl+V 粘贴）';
    b.innerHTML = '<span>＋</span>';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openPicker();
    });
    thumbs.insertBefore(b, thumbs.firstChild);
  }

  /* ---------------- 右下角悬浮入口 ---------------- */

  function ensureFab() {
    if (document.getElementById('photoFab')) return;
    var b = document.createElement('button');
    b.id = 'photoFab';
    b.type = 'button';
    b.setAttribute('aria-label', '放入照片');
    b.innerHTML = '<span class="fabIc">＋</span><span class="fabTx">放入照片</span>';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openPicker();
    });
    // 放进 #ui：跟着 16:9 画布一起缩放/居中，并且按 H 隐藏界面时一起淡出
    var host = document.getElementById('ui') || document.body;
    host.appendChild(b);
  }

  function boot() {
    buildOverlay();
    ensurePlus();
    ensureFab();
    setInterval(function () { ensurePlus(); ensureFab(); }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
