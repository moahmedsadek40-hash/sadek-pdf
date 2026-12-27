/* SADEK .PDF — محرر PDF عربي في المتصفح */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var FONTS = {
    cairo:    { label: 'كايرو',     css: 'SadekCairo',  reg: 'fonts/Cairo-Regular.ttf',                bold: 'fonts/Cairo-Bold.ttf' },
    plex:     { label: 'IBM بلكس',  css: 'SadekPlex',   reg: 'fonts/IBMPlexSansArabic-Regular.ttf',    bold: 'fonts/IBMPlexSansArabic-Bold.ttf' },
    tajawal:  { label: 'تجوال',     css: 'SadekTajawal',reg: 'fonts/Tajawal-Regular.ttf',              bold: 'fonts/Tajawal-Bold.ttf' }
  };
  var fontData = {};        // family -> {reg:ArrayBuffer, bold:ArrayBuffer}
  var fontsReady = null;

  var LEVELS = {
    light:  { scale: 1.70, q: 0.82 },
    medium: { scale: 1.25, q: 0.70 },
    strong: { scale: 0.95, q: 0.55 }
  };

  var S = {
    bytes: null, pdf: null, numPages: 0, sizes: [], page: 1, zoom: 1,
    fileName: 'ملف.pdf',
    tool: 'select', objs: {}, sel: null, undo: [], redo: [],
    opts: { size: 18, color: '#111111', bold: false, align: 'right', family: 'cairo', ink: 2.5, hlColor: '#ffe066', hlAlpha: 0.35 },
    textIndex: {}, editing: null, drag: null, pendingImage: null,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    busy: 0
  };

  var stage = $('stage'), pageWrap = $('pageWrap'), pageCanvas = $('pageCanvas'),
      ov = $('ovCanvas'), editor = $('textEditor'), handle = $('handle'),
      fileInput = $('fileInput'), imgInput = $('imgInput');

  /* ---------- helpers ---------- */
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, ms || 3200);
  }
  function busy(on, text) {
    S.busy += on ? 1 : -1;
    if (S.busy < 0) S.busy = 0;
    $('busyText').textContent = text || 'شغال…';
    $('busy').hidden = S.busy === 0;
  }
  function fmtSize(b) {
    if (b < 1024) return b + ' بايت';
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' كيلو';
    return (b / (1024 * 1024)).toFixed(2) + ' ميجا';
  }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function objH(o) {
    if (o.t === 'text') return o._h || o.size * PDFText.LINE_H;
    return o.h;
  }
  function list(page) {
    if (!S.objs[page]) S.objs[page] = [];
    return S.objs[page];
  }

  /* ---------- fonts ---------- */
  function loadFonts() {
    if (fontsReady) return fontsReady;
    fontsReady = Promise.all(Object.keys(FONTS).map(function (k) {
      var f = FONTS[k];
      return Promise.all([
        fetch(f.reg).then(function (r) { return r.arrayBuffer(); }),
        fetch(f.bold).then(function (r) { return r.arrayBuffer(); })
      ]).then(function (pair) {
        fontData[k] = { reg: pair[0], bold: pair[1] };
        return Promise.all([
          new FontFace(f.css, pair[0]).load().then(function (ff) { document.fonts.add(ff); }),
          new FontFace(f.css, pair[1], { weight: '700' }).load().then(function (ff) { document.fonts.add(ff); })
        ]);
      });
    })).then(function () { if (S.pdf) drawOverlay(); });
    return fontsReady;
  }

  /* ---------- measuring (1 unit = 1pt) ---------- */
  var meas = document.createElement('canvas').getContext('2d');
  function measureFor(o) {
    meas.font = (o.bold ? '700 ' : '400 ') + o.size + 'px ' + FONTS[o.family].css;
    return function (t) { return meas.measureText(t).width; };
  }
  function objLines(o) {
    if (!o._lines) o._lines = PDFText.wrapText(o.text, Math.max(8, o.w), measureFor(o));
    return o._lines;
  }
  function recalc(o) { o._lines = null; o._h = null; }

  /* ---------- open ---------- */
  function openFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('الملف لازم يكون PDF'); return; }
    S.fileName = file.name;
    busy(true, 'بفتح الملف…');
    var fr = new FileReader();
    fr.onload = function () {
      var bytes = new Uint8Array(fr.result);
      pdfjsLib.getDocument({
        data: bytes.slice(0),
        cMapUrl: 'vendor/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: 'vendor/standard_fonts/',
        disableFontFace: true
      }).promise.then(function (pdf) {
        S.pdf = pdf; S.bytes = bytes; S.numPages = pdf.numPages;
        S.page = 1; S.objs = {}; S.sel = null; S.undo = []; S.redo = []; S.textIndex = {};
        var jobs = [];
        for (var i = 1; i <= pdf.numPages; i++) {
          jobs.push(pdf.getPage(i).then(function (pg) {
            var vp = pg.getViewport({ scale: 1 });
            S.sizes[pg.pageNumber - 1] = { w: vp.width, h: vp.height };
          }));
        }
        return Promise.all(jobs).then(function () {
          $('emptyState').hidden = true;
          pageWrap.hidden = false;
          $('bottombar').hidden = false;
          $('saveBtn').disabled = false;
          $('nativeBtn').disabled = false;
          $('pageCount').textContent = S.numPages;
          $('pageInput').max = S.numPages;
          $('pageInput').value = 1;
          syncUndo();
          return loadFonts();
        }).then(fitWidth);
      }).catch(function (e) {
        toast('مش عارف أفتح الملف: ' + (e && e.message ? e.message : 'ملف غير مدعوم'));
      }).then(function () { busy(false); });
    };
    fr.onerror = function () { busy(false); toast('مشكلة في قراءة الملف'); };
    fr.readAsArrayBuffer(file);
  }

  /* ---------- render ---------- */
  function renderPage() {
    if (!S.pdf) return Promise.resolve();
    return S.pdf.getPage(S.page).then(function (pg) {
      var vp = pg.getViewport({ scale: S.zoom });
      var dpr = S.dpr;
      [pageCanvas, ov].forEach(function (c) {
        c.width = Math.max(1, Math.floor(vp.width * dpr));
        c.height = Math.max(1, Math.floor(vp.height * dpr));
        c.style.width = vp.width + 'px';
        c.style.height = vp.height + 'px';
      });
      pageWrap.style.width = vp.width + 'px';
      var ctx = pageCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return pg.render({ canvasContext: ctx, viewport: vp }).promise;
    }).then(function () {
      drawOverlay();
      updateZoomLabel();
    });
  }

  var imgCacheMap = {};
  function imgCache(src) {
    if (!imgCacheMap[src]) { var im = new Image(); im.src = src; imgCacheMap[src] = im; }
    return imgCacheMap[src];
  }

  function drawOverlay() {
    if (!S.pdf) return;
    syncBars();
    var ctx = ov.getContext('2d'), dpr = S.dpr, z = S.zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ov.width / dpr, ov.height / dpr);
    list(S.page).forEach(function (o) {
      ctx.save();
      if (o.t === 'text') {
        var lines = objLines(o);
        ctx.font = (o.bold ? '700 ' : '400 ') + (o.size * z) + 'px ' + FONTS[o.family].css;
        ctx.fillStyle = o.color;
        ctx.direction = o.dir || 'rtl';
        ctx.textBaseline = 'alphabetic';
        var lh = o.size * PDFText.LINE_H;
        lines.forEach(function (ln, i) {
          var base = (o.y + i * lh + o.size * PDFText.ASC) * z;
          var x;
          if (o.align === 'right') { ctx.textAlign = 'right'; x = (o.x + o.w) * z; }
          else if (o.align === 'center') { ctx.textAlign = 'center'; x = (o.x + o.w / 2) * z; }
          else { ctx.textAlign = 'left'; x = o.x * z; }
          ctx.fillText(ln, x, base);
        });
        o._h = lines.length * lh;
      } else if (o.t === 'ink') {
        ctx.strokeStyle = o.color; ctx.lineWidth = Math.max(0.4, o.width * z);
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath();
        o.pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0] * z, p[1] * z); else ctx.moveTo(p[0] * z, p[1] * z); });
        if (o.pts.length === 1) { ctx.lineTo(o.pts[0][0] * z + 0.1, o.pts[0][1] * z + 0.1); }
        ctx.stroke();
      } else if (o.t === 'rect') {
        ctx.globalAlpha = (o.opacity == null ? 1 : o.opacity);
        ctx.fillStyle = o.color;
        ctx.fillRect(o.x * z, o.y * z, o.w * z, o.h * z);
      } else if (o.t === 'img') {
        var im = imgCache(o.src);
        if (im.complete && im.naturalWidth) ctx.drawImage(im, o.x * z, o.y * z, o.w * z, o.h * z);
      }
      ctx.restore();
    });
    var sel = S.sel;
    if (sel) {
      ctx.save();
      ctx.strokeStyle = '#22c1a4'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
      if (sel.t === 'ink') {
        var xs = sel.pts.map(function (p) { return p[0]; }), ys = sel.pts.map(function (p) { return p[1]; });
        var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
        ctx.strokeRect(x0 * z - 2, y0 * z - 2, (Math.max.apply(null, xs) - x0) * z + 4, (Math.max.apply(null, ys) - y0) * z + 4);
      } else {
        ctx.strokeRect(sel.x * z, sel.y * z, sel.w * z, objH(sel) * z);
      }
      ctx.restore();
    }
    updateHandle();
  }

  function updateHandle() {
    var o = S.sel;
    if (!o || o.t === 'ink' || o.t === 'rect') { handle.hidden = true; return; }
    var z = S.zoom;
    handle.hidden = false;
    handle.style.left = (o.x * z - 8) + 'px';
    handle.style.top = ((o.y + objH(o)) * z - 8) + 'px';
  }

  function setHidden(el, v) { if (el && el.hidden !== v) el.hidden = v; }
  function syncBars() {
    var isImgSel = !!(S.sel && S.sel.t === 'img');
    setHidden($('hlBar'), S.tool !== 'highlight');
    setHidden($('imgBar'), !(S.tool === 'image' || isImgSel));
  }

  function updateZoomLabel() { $('zoomLabel').textContent = Math.round(S.zoom * 100) + '%'; }

  function fitWidth() {
    if (!S.sizes.length) return;
    var avail = Math.max(200, stage.clientWidth - 24);
    S.zoom = clamp(avail / S.sizes[S.page - 1].w, 0.15, 3);
    renderPage();
  }

  /* ---------- undo ---------- */
  function snapshot() {
    S.undo.push(JSON.stringify(S.objs));
    if (S.undo.length > 80) S.undo.shift();
    S.redo.length = 0;
    syncUndo();
  }
  function syncUndo() {
    $('undoBtn').disabled = !S.undo.length;
    $('redoBtn').disabled = !S.redo.length;
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.objs));
    S.objs = JSON.parse(S.undo.pop());
    S.sel = null; S.editing = null; editor.hidden = true;
    drawOverlay(); syncUndo();
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.objs));
    S.objs = JSON.parse(S.redo.pop());
    S.sel = null; drawOverlay(); syncUndo();
  }

  /* ---------- tools ---------- */
  function setTool(t) {
    S.tool = t;
    document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tool') === t);
    });
    if (t !== 'select' && S.sel) { S.sel = null; drawOverlay(); }
    syncBars();
    if (t === 'pickup') buildTextIndex(S.page);
  }

  function evPt(e) {
    var r = ov.getBoundingClientRect();
    return { x: (e.clientX - r.left) / S.zoom, y: (e.clientY - r.top) / S.zoom };
  }

  function hitTest(p) {
    var arr = list(S.page);
    for (var i = arr.length - 1; i >= 0; i--) {
      var o = arr[i];
      if (o.t === 'ink') {
        for (var k = 0; k < o.pts.length; k++) {
          var d = Math.hypot(o.pts[k][0] - p.x, o.pts[k][1] - p.y);
          if (d <= Math.max(6 / S.zoom, o.width)) return o;
        }
      } else {
        var h = objH(o);
        if (p.x >= o.x - 3 && p.x <= o.x + o.w + 3 && p.y >= o.y - 3 && p.y <= o.y + h + 3) return o;
      }
    }
    return null;
  }

  function createText(p) {
    snapshot();
    var o = {
      t: 'text', x: clamp(p.x, 0, S.sizes[S.page - 1].w - 40), y: p.y,
      w: Math.min(220, S.sizes[S.page - 1].w - p.x - 10),
      text: '', size: S.opts.size, color: S.opts.color, bold: S.opts.bold,
      align: S.opts.align, family: S.opts.family, dir: 'rtl'
    };
    if (o.w < 40) o.w = 40;
    list(S.page).push(o);
    S.sel = o;
    drawOverlay();
    openEditor(o);
  }

  function removeObj(o) {
    var arr = list(S.page), i = arr.indexOf(o);
    if (i >= 0) arr.splice(i, 1);
    if (S.sel === o) S.sel = null;
    drawOverlay();
  }

  /* ---------- text editing ---------- */
  function openEditor(o) {
    S.editing = o;
    editor.hidden = false;
    editor.value = o.text;
    editor.dir = o.dir || 'rtl';
    editor.style.direction = o.dir || 'rtl';
    editor.style.textAlign = o.align;
    editor.style.font = (o.bold ? '700 ' : '400 ') + (o.size * S.zoom) + 'px ' + FONTS[o.family].css;
    editor.style.color = o.color;
    editor.style.lineHeight = PDFText.LINE_H;
    layoutEditor(o);
    setTimeout(function () { editor.focus(); try { editor.setSelectionRange(editor.value.length, editor.value.length); } catch (e) {} }, 30);
  }
  function layoutEditor(o) {
    var z = S.zoom;
    editor.style.left = (o.x * z) + 'px';
    editor.style.top = (o.y * z) + 'px';
    editor.style.width = (o.w * z) + 'px';
    editor.style.height = Math.max(o.size * PDFText.LINE_H, objLines(o).length * o.size * PDFText.LINE_H) * z + 'px';
  }
  function commitEditor() {
    var o = S.editing;
    if (!o) return;
    S.editing = null;
    editor.hidden = true;
    if (!o.text.trim()) { removeObj(o); return; }
    recalc(o);
    drawOverlay();
  }

  editor.addEventListener('input', function () {
    var o = S.editing;
    if (!o) return;
    o.text = editor.value;
    recalc(o);
    var lines = objLines(o);
    var z = S.zoom;
    editor.style.height = Math.max(1, lines.length * o.size * PDFText.LINE_H) * z + 'px';
    drawOverlay();
  });
  editor.addEventListener('blur', commitEditor);
  editor.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); editor.blur(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); editor.blur(); }
  });

  /* ---------- pointer ---------- */
  function onDown(e) {
    if (!S.pdf) return;
    if (S.editing) { editor.blur(); }
    var p = evPt(e);
    var tool = S.tool;
    try { ov.setPointerCapture(e.pointerId); } catch (err) {}

    if (tool === 'pickup') { buildTextIndex(S.page).then(function () { pickupAt(p); }); return; }
    if (tool === 'text') { createText(p); return; }
    if (tool === 'image') { S.pendingImage = p; imgInput.click(); return; }
    if (tool === 'erase') {
      var hit = hitTest(p);
      if (hit) { snapshot(); removeObj(hit); toast('اتمسح'); }
      return;
    }
    if (tool === 'ink') {
      snapshot();
      var o = { t: 'ink', pts: [[p.x, p.y]], color: S.opts.color, width: S.opts.ink };
      list(S.page).push(o);
      S.drag = { mode: 'ink', o: o };
      drawOverlay();
      return;
    }
    if (tool === 'rect' || tool === 'highlight' || tool === 'whiteout') {
      snapshot();
      var color = tool === 'highlight' ? S.opts.hlColor : tool === 'whiteout' ? '#ffffff' : S.opts.color;
      var r = { t: 'rect', x: p.x, y: p.y, w: 0, h: 0, color: color, opacity: tool === 'highlight' ? S.opts.hlAlpha : 1, hl: tool === 'highlight' };
      list(S.page).push(r);
      S.drag = { mode: 'rect', o: r, sx: p.x, sy: p.y };
      drawOverlay();
      return;
    }
    // select
    var h = hitTest(p);
    if (h) {
      S.sel = h;
      if (h.t === 'rect' && h.hl) {
        S.opts.hlColor = h.color; S.opts.hlAlpha = h.opacity == null ? 0.35 : h.opacity;
        $('hlBar').hidden = false; syncHl();
      }
      if (h.t !== 'ink') S.drag = { mode: 'move', o: h, sx: p.x, sy: p.y, ox: h.x, oy: h.y };
      else S.drag = { mode: 'moveink', o: h, sx: p.x, sy: p.y, pts: h.pts.map(function (q) { return [q[0], q[1]]; }) };
      drawOverlay();
    } else {
      S.sel = null; S.drag = null; drawOverlay();
    }
  }

  var raf = null;
  function onMove(e) {
    var d = S.drag;
    if (!d) return;
    var p = evPt(e);
    if (d.mode === 'move') {
      d.o.x = d.ox + (p.x - d.sx);
      d.o.y = d.oy + (p.y - d.sy);
    } else if (d.mode === 'moveink') {
      d.o.pts = d.pts.map(function (q) { return [q[0] + (p.x - d.sx), q[1] + (p.y - d.sy)]; });
    } else if (d.mode === 'ink') {
      var last = d.o.pts[d.o.pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) > 1.2) d.o.pts.push([p.x, p.y]);
    } else if (d.mode === 'rect') {
      d.o.x = Math.min(d.sx, p.x); d.o.y = Math.min(d.sy, p.y);
      d.o.w = Math.abs(p.x - d.sx); d.o.h = Math.abs(p.y - d.sy);
    } else if (d.mode === 'resize') {
      var right = d.ox + d.ow;
      var nx = Math.min(p.x, right - 30);
      d.o.x = nx; d.o.w = right - nx;
      if (d.o.t === 'img' && d.ratio) { d.o.h = d.o.w / d.ratio; }
      else recalc(d.o);
    }
    if (!raf) raf = requestAnimationFrame(function () { raf = null; drawOverlay(); });
  }

  function onUp() {
    var d = S.drag;
    S.drag = null;
    if (!d) return;
    if (d.mode === 'rect' && (d.o.w < 3 || d.o.h < 3)) {
      var arr = list(S.page), i = arr.indexOf(d.o);
      if (i >= 0) arr.splice(i, 1);
    }
    if (d.mode === 'ink' && d.o.pts.length < 2) {
      d.o.pts.push([d.o.pts[0][0] + 0.4, d.o.pts[0][1] + 0.4]);
    }
    drawOverlay();
  }

  ov.addEventListener('pointerdown', onDown);
  ov.addEventListener('pointermove', onMove);
  ov.addEventListener('pointerup', onUp);
  ov.addEventListener('pointercancel', onUp);
  ov.addEventListener('dblclick', function (e) {
    if (S.tool !== 'select') return;
    var p = evPt(e), h = hitTest(p);
    if (h && h.t === 'text') { S.sel = h; openEditor(h); }
  });

  /* resize handle */
  handle.addEventListener('pointerdown', function (e) {
    e.stopPropagation();
    if (!S.sel) return;
    snapshot();
    S.drag = { mode: 'resize', o: S.sel, ox: S.sel.x, ow: S.sel.w,
      ratio: (S.sel.t === 'img' && S.sel.h) ? (S.sel.w / S.sel.h) : 0 };
    try { handle.setPointerCapture(e.pointerId); } catch (err) {}
  });
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);

  /* ---------- font pickup ---------- */
  function buildTextIndex(pageNum) {
    if (S.textIndex[pageNum] || !S.pdf) return Promise.resolve();
    return S.pdf.getPage(pageNum).then(function (pg) {
      return Promise.all([pg.getTextContent(), pg.getViewport({ scale: 1 })]);
    }).then(function (r) {
      var tc = r[0], vp = r[1], items = [];
      tc.items.forEach(function (it) {
        if (!it.str || !it.str.trim()) return;
        var tx = pdfjsLib.Util.transform(vp.transform, it.transform);
        var size = Math.hypot(it.transform[2], it.transform[3]);
        var style = tc.styles[it.fontName] || {};
        items.push({
          str: it.str, x: tx[4], y: tx[5], w: it.width * vp.scale,
          size: size || 10, family: style.fontFamily || ''
        });
      });
      S.textIndex[pageNum] = items;
    });
  }

  function sampleColor(it) {
    var dpr = S.dpr, z = S.zoom;
    var x0 = Math.max(0, Math.floor((it.x - 1) * z * dpr));
    var y0 = Math.max(0, Math.floor((it.y - it.size) * z * dpr));
    var w = Math.max(2, Math.ceil(it.w * z * dpr));
    var h = Math.max(2, Math.ceil(it.size * 1.25 * z * dpr));
    var ctx = pageCanvas.getContext('2d'), data;
    try { data = ctx.getImageData(x0, y0, w, h).data; } catch (e) { return '#111111'; }
    var rs = 0, gs = 0, bs = 0, n = 0;
    for (var i = 0; i < data.length; i += 4) {
      var a = data[i + 3]; if (a < 60) continue;
      var r = data[i], g = data[i + 1], b = data[i + 2];
      var lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 150) { rs += r; gs += g; bs += b; n++; }
    }
    if (!n) return '#111111';
    return rgbToHex([Math.round(rs / n), Math.round(gs / n), Math.round(bs / n)]);
  }
  function rgbToHex(c) {
    return '#' + c.map(function (v) { return ('0' + clamp(v, 0, 255).toString(16)).slice(-2); }).join('');
  }
  function pickFamily(name) {
    var n = String(name).toLowerCase();
    if (n.indexOf('plex') >= 0) return 'plex';
    if (n.indexOf('tajawal') >= 0) return 'tajawal';
    return 'cairo';
  }

  function pickupAt(p) {
    var items = S.textIndex[S.page] || [], best = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (p.x >= it.x - 2 && p.x <= it.x + it.w + 2 && p.y >= it.y - it.size * 1.05 && p.y <= it.y + it.size * 0.35) { best = it; break; }
    }
    if (!best) { toast('مفيش نص عند النقطة دي — دوس على كلمة موجودة في الصفحة'); return; }
    var color = sampleColor(best);
    var bold = /bold|black|heavy|semibold|demi/i.test(best.family);
    S.opts.size = Math.round(best.size * 10) / 10;
    S.opts.color = color;
    S.opts.bold = bold;
    S.opts.family = pickFamily(best.family);
    syncOptions();
    var nm = best.family.split('+').pop() || 'خط الملف';
    toast('اتاخد الخط: ' + nm + ' — حجم ' + (Math.round(best.size * 10) / 10) + ' — لون ' + color, 4200);
    setTool('text');
  }

  /* ---------- options ---------- */
  function syncOptions() {
    $('sizeInput').value = S.opts.size;
    $('colorInput').value = S.opts.color;
    $('boldBtn').classList.toggle('active', !!S.opts.bold);
    $('familySelect').value = S.opts.family;
    document.querySelectorAll('.chip.align').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-align') === S.opts.align);
    });
  }

  function applyOptsToSelection() {
    var o = S.sel;
    if (!o || o.t !== 'text') return;
    o.size = S.opts.size; o.color = S.opts.color; o.bold = S.opts.bold;
    o.align = S.opts.align; o.family = S.opts.family;
    recalc(o); drawOverlay();
  }

  $('sizeInput').addEventListener('change', function () {
    S.opts.size = clamp(parseFloat(this.value) || 16, 6, 160);
    syncOptions(); applyOptsToSelection();
  });
  $('colorInput').addEventListener('input', function () {
    S.opts.color = this.value; applyOptsToSelection();
  });
  $('boldBtn').addEventListener('click', function () {
    S.opts.bold = !S.opts.bold; syncOptions(); applyOptsToSelection();
  });
  $('familySelect').addEventListener('change', function () {
    S.opts.family = this.value; applyOptsToSelection();
  });
  document.querySelectorAll('.chip.align').forEach(function (b) {
    b.addEventListener('click', function () {
      S.opts.align = b.getAttribute('data-align');
      syncOptions(); applyOptsToSelection();
    });
  });
  $('deleteBtn').addEventListener('click', function () {
    if (!S.sel) { toast('اختار عنصر الأول'); return; }
    snapshot(); removeObj(S.sel);
  });

  /* ---------- ألوان التظليل ---------- */
  function syncHl() {
    document.querySelectorAll('.sw').forEach(function (b) {
      b.classList.toggle('active', (b.getAttribute('data-hl') || '').toLowerCase() === String(S.opts.hlColor).toLowerCase());
    });
    var cu = $('hlCustom');
    if (cu && /^#[0-9a-f]{6}$/i.test(S.opts.hlColor)) cu.value = S.opts.hlColor;
    var al = $('hlAlpha');
    if (al) al.value = Math.round(S.opts.hlAlpha * 100);
  }
  function applyHlToSelection() {
    var o = S.sel;
    if (o && o.t === 'rect' && o.hl) {
      o.color = S.opts.hlColor;
      o.opacity = S.opts.hlAlpha;
      drawOverlay();
    }
  }
  document.querySelectorAll('.sw').forEach(function (b) {
    b.addEventListener('click', function () {
      S.opts.hlColor = b.getAttribute('data-hl');
      syncHl(); applyHlToSelection();
    });
  });
  $('hlCustom').addEventListener('input', function () {
    S.opts.hlColor = this.value; syncHl(); applyHlToSelection();
  });
  $('hlAlpha').addEventListener('input', function () {
    S.opts.hlAlpha = clamp(parseInt(this.value, 10) / 100, 0.1, 0.7);
    applyHlToSelection();
  });

  /* ---------- pages / zoom ---------- */
  function gotoPage(n) {
    if (!S.pdf) return;
    n = clamp(n | 0, 1, S.numPages);
    if (n === S.page) return;
    S.page = n; S.sel = null; S.editing = null; editor.hidden = true;
    $('pageInput').value = n;
    renderPage();
  }
  $('prevBtn').addEventListener('click', function () { gotoPage(S.page - 1); });
  $('nextBtn').addEventListener('click', function () { gotoPage(S.page + 1); });
  $('pageInput').addEventListener('change', function () { gotoPage(parseInt(this.value, 10)); });
  $('zoomIn').addEventListener('click', function () { S.zoom = clamp(S.zoom * 1.2, 0.15, 4); renderPage(); });
  $('zoomOut').addEventListener('click', function () { S.zoom = clamp(S.zoom / 1.2, 0.15, 4); renderPage(); });
  $('fitBtn').addEventListener('click', fitWidth);
  $('undoBtn').addEventListener('click', undo);
  $('redoBtn').addEventListener('click', redo);

  document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
    b.addEventListener('click', function () { setTool(b.getAttribute('data-tool')); });
  });

  /* ---------- save ---------- */
  function dataUrlBytes(dataUrl) {
    var b64 = dataUrl.split(',')[1];
    var bin = atob(b64), len = bin.length, out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function download(bytes, name) {
    var blob = new Blob([bytes], { type: 'application/pdf' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function outName() {
    return String(S.fileName).replace(/\.pdf$/i, '') + ' - SADEK.pdf';
  }

  /* النص بيترسم على canvas بنفس شكل المعاينة، وبيتحول صورة PNG عالية الدقة
     وبيتدرج في الملف — كده الملف المحفوظ مطابق للمعاينة بالظبط. */
  function textToImage(o) {
    var scale = 4;
    var lines = objLines(o);
    var lh = o.size * PDFText.LINE_H;
    var h = Math.max(lh, lines.length * lh);
    var w = Math.max(8, o.w);
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * scale));
    c.height = Math.max(1, Math.ceil(h * scale));
    var ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    ctx.font = (o.bold ? '700 ' : '400 ') + o.size + 'px ' + FONTS[o.family].css;
    ctx.fillStyle = o.color;
    ctx.direction = o.dir || 'rtl';
    ctx.textBaseline = 'alphabetic';
    lines.forEach(function (ln, i) {
      if (!ln) return;
      var base = i * lh + o.size * PDFText.ASC;
      var x;
      if (o.align === 'right') { ctx.textAlign = 'right'; x = w; }
      else if (o.align === 'center') { ctx.textAlign = 'center'; x = w / 2; }
      else { ctx.textAlign = 'left'; x = 0; }
      ctx.fillText(ln, x, base);
    });
    return Promise.resolve(c.toDataURL('image/png'));
  }

  function buildPdf() {
    var PDFLib = window.PDFLib;
    var cache = {};
    var doc;
    return PDFLib.PDFDocument.load(S.bytes, { ignoreEncryption: true }).then(function (d) {
      doc = d;
      return loadFonts();
    }).then(function () {
      var pages = doc.getPages();
      var chain = Promise.resolve();
      for (var i = 1; i <= S.numPages; i++) {
        (function (pn) {
          var items = S.objs[pn] || [];
          if (!items.length) return;
          chain = chain.then(function () {
            var page = pages[pn - 1];
            if (!page) return;
            var H = S.sizes[pn - 1].h;
            var seq = Promise.resolve();
            items.forEach(function (o) {
              seq = seq.then(function () {
                if (o.t === 'text') {
                  return textToImage(o).then(function (dataUrl) {
                    return doc.embedPng(dataUrl).then(function (png) {
                      var h = objH(o);
                      page.drawImage(png, { x: o.x, y: H - o.y - h, width: o.w, height: h });
                    });
                  });
                }
                if (o.t === 'ink') {
                  var col = PDFText.hexToRgb(o.color, PDFLib.rgb);
                  if (o.pts.length === 1) {
                    page.drawCircle({ x: o.pts[0][0], y: H - o.pts[0][1], size: Math.max(0.4, o.width / 2), color: col });
                  }
                  for (var k = 1; k < o.pts.length; k++) {
                    page.drawLine({
                      start: { x: o.pts[k - 1][0], y: H - o.pts[k - 1][1] },
                      end: { x: o.pts[k][0], y: H - o.pts[k][1] },
                      thickness: o.width, color: col,
                      lineCap: PDFLib.LineCapStyle.Round
                    });
                  }
                  return;
                }
                if (o.t === 'rect') {
                  page.drawRectangle({
                    x: o.x, y: H - o.y - o.h, width: o.w, height: o.h,
                    color: PDFText.hexToRgb(o.color, PDFLib.rgb),
                    opacity: o.opacity == null ? 1 : o.opacity, borderWidth: 0
                  });
                  return;
                }
                if (o.t === 'img') {
                  var bytes = dataUrlBytes(o.src);
                  var isJpg = /^data:image\/jpe?g/i.test(o.src);
                  return (isJpg ? doc.embedJpg(bytes) : doc.embedPng(bytes)).then(function (img) {
                    page.drawImage(img, { x: o.x, y: H - o.y - o.h, width: o.w, height: o.h });
                  });
                }
              });
            });
            return seq;
          });
        })(i);
      }
      return chain;
    }).then(function () {
      return doc.save({ useObjectStreams: true });
    });
  }

  $('saveBtn').addEventListener('click', function () {
    if (!S.pdf) return;
    busy(true, 'بجهّز الملف…');
    buildPdf().then(function (bytes) {
      download(bytes, outName());
      toast('الملف جاهز — ' + fmtSize(bytes.length));
    }).catch(function (e) {
      toast('مشكلة وأنا بحفظ: ' + (e && e.message ? e.message : e));
    }).then(function () { busy(false); });
  });

  function scaleImg(o, f) {
    var pw = S.sizes[S.page - 1].w, ph = S.sizes[S.page - 1].h;
    var cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    var nw = clamp(o.w * f, 24, pw * 0.98);
    var nh = nw * (o.h / o.w);
    if (nh > ph * 0.98) { nh = ph * 0.98; nw = nh * (o.w / o.h); }
    o.w = nw; o.h = nh;
    o.x = clamp(cx - nw / 2, 0, Math.max(0, pw - nw));
    o.y = clamp(cy - nh / 2, 0, Math.max(0, ph - nh));
    drawOverlay(); updateHandle();
  }
  function selImg() {
    if (!S.sel || S.sel.t !== 'img') { toast('اختار صورة الأول (أداة تحديد)'); return null; }
    return S.sel;
  }
  $('imgBig').addEventListener('click', function () { var o = selImg(); if (o) { snapshot(); scaleImg(o, 1.15); } });
  $('imgSmall').addEventListener('click', function () { var o = selImg(); if (o) { snapshot(); scaleImg(o, 0.87); } });
  $('imgFit').addEventListener('click', function () {
    var o = selImg(); if (!o) return;
    var pw = S.sizes[S.page - 1].w;
    snapshot();
    var cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    var nw = pw * 0.9, nh = nw * (o.h / o.w);
    o.w = nw; o.h = nh;
    o.x = clamp(cx - nw / 2, 0, Math.max(0, pw - nw));
    o.y = clamp(cy - nh / 2, 0, Math.max(0, S.sizes[S.page - 1].h - nh));
    drawOverlay(); updateHandle();
  });

  $('nativeBtn').addEventListener('click', function () {
    if (!S.bytes) return;
    var blob = new Blob([S.bytes], { type: 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var w = window.open(url, '_blank');
    if (!w) { toast('المتصفح منع الفتح — اسمح بالنوافذ المنبثقة وجرب تاني'); return; }
    setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
  });

  /* ---------- compress ---------- */
  var cFile = null, cOut = null;
  $('compressBtn').addEventListener('click', function () { $('compressModal').hidden = false; });
  $('cClose').addEventListener('click', function () { $('compressModal').hidden = true; });
  $('cFileInput').addEventListener('change', function () {
    cFile = this.files && this.files[0];
    cOut = null;
    $('cResult').hidden = true;
    $('cDownload').hidden = true;
    $('cRun').disabled = !cFile;
    if (cFile) toast('الملف الأصلي: ' + fmtSize(cFile.size));
  });
  $('cRun').addEventListener('click', function () {
    if (!cFile) return;
    var level = (document.querySelector('input[name=lvl]:checked') || {}).value || 'light';
    var cfg = LEVELS[level];
    cOut = null;
    $('cDownload').hidden = true;
    busy(true, 'بضغط الصفحات…');
    var buf;
    new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.readAsArrayBuffer(cFile); })
      .then(function (b) {
        buf = b;
        return pdfjsLib.getDocument({
          data: new Uint8Array(b).slice(0),
          cMapUrl: 'vendor/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'vendor/standard_fonts/',
          disableFontFace: true
        }).promise;
      })
      .then(function (pdf) {
        var PDFLib = window.PDFLib;
        return PDFLib.PDFDocument.create().then(function (out) {
          var chain = Promise.resolve();
          for (var i = 1; i <= pdf.numPages; i++) {
            (function (n) {
              chain = chain.then(function () {
                $('busyText').textContent = 'صفحة ' + n + ' من ' + pdf.numPages + '…';
                return pdf.getPage(n).then(function (page) {
                  var base = page.getViewport({ scale: 1 });
                  var vp = page.getViewport({ scale: cfg.scale });
                  var c = document.createElement('canvas');
                  c.width = Math.max(1, Math.round(vp.width));
                  c.height = Math.max(1, Math.round(vp.height));
                  var ctx = c.getContext('2d');
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, c.width, c.height);
                  return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                    var dataUrl = c.toDataURL('image/jpeg', cfg.q);
                    return out.embedJpg(dataUrl).then(function (img) {
                      var p = out.addPage([base.width, base.height]);
                      p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
                    });
                  });
                });
              });
            })(i);
          }
          return chain.then(function () { return out.save({ useObjectStreams: true }); });
        });
      })
      .then(function (bytes) {
        cOut = bytes;
        var before = cFile.size, after = bytes.length;
        var pct = before ? Math.round((1 - after / before) * 100) : 0;
        var box = $('cResult');
        box.hidden = false;
        box.innerHTML = 'قبل: <b>' + fmtSize(before) + '</b> &nbsp;→&nbsp; بعد: <b>' + fmtSize(after) + '</b>' +
          (pct > 0 ? ' &nbsp;(وفّرت ' + pct + '%)' : ' &nbsp;(مفيش توفير — جرّب مستوى أقوى)');
        $('cDownload').hidden = false;
      })
      .catch(function (e) { toast('مشكلة في الضغط: ' + (e && e.message ? e.message : e)); })
      .then(function () { busy(false); });
  });
  $('cDownload').addEventListener('click', function () {
    if (!cOut) return;
    var nm = (cFile && cFile.name ? cFile.name.replace(/\.pdf$/i, '') : 'ملف') + ' - مضغوط - SADEK.pdf';
    download(cOut, nm);
  });

  /* ---------- misc wiring ---------- */
  $('openBtn').addEventListener('click', function () { fileInput.click(); });
  $('openBtn2').addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { openFile(this.files && this.files[0]); this.value = ''; });
  $('helpBtn').addEventListener('click', function () { $('helpModal').hidden = false; });
  $('helpClose').addEventListener('click', function () { $('helpModal').hidden = true; });
  imgInput.addEventListener('change', function () {
    var f = this.files && this.files[0];
    this.value = '';
    if (!f || !S.pdf) return;
    var pw0 = S.sizes[S.page - 1].w, ph0 = S.sizes[S.page - 1].h;
    var p = S.pendingImage || { x: pw0 / 2, y: ph0 * 0.5 };
    var fr = new FileReader();
    fr.onload = function () {
      var im = new Image();
      im.onload = function () {
        var pw = S.sizes[S.page - 1].w, ph = S.sizes[S.page - 1].h;
        var maxW = Math.min(pw * 0.45, 220);
        var scale = Math.min(maxW / im.naturalWidth, (ph * 0.6) / im.naturalHeight, 1);
        var w = im.naturalWidth * scale, h = im.naturalHeight * scale;
        var x = clamp(p.x - w / 2, 2, Math.max(2, pw - w - 2));
        var y = clamp(p.y - h / 2, 2, Math.max(2, ph - h - 2));
        snapshot();
        S.pendingImage = null;
        var o = { t: 'img', x: x, y: y, w: w, h: h, src: im.src };
        list(S.page).push(o);
        S.sel = o;
        setTool('select');
        drawOverlay();
        toast('الصورة اتحطت — اسحبها تحرّكها، والمربع اللي تحتها يكبّرها');
      };
      im.src = fr.result;
    };
    fr.readAsDataURL(f);
  });

  stage.addEventListener('dragover', function (e) { e.preventDefault(); stage.classList.add('drag'); });
  stage.addEventListener('dragleave', function () { stage.classList.remove('drag'); });
  stage.addEventListener('drop', function (e) {
    e.preventDefault(); stage.classList.remove('drag');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) openFile(f);
  });

  document.addEventListener('keydown', function (e) {
    if (S.editing) return;
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (S.sel) { e.preventDefault(); snapshot(); removeObj(S.sel); }
    }
    if (e.key === 'Escape') { S.sel = null; drawOverlay(); }
  });

  window.addEventListener('resize', function () {
    clearTimeout(window._rt);
    window._rt = setTimeout(function () { if (S.pdf) fitWidth(); }, 250);
  });

  /* hook بسيط للاختبار والتشغيل الآلي */
  window.SadekPDF = {
    state: S,
    build: buildPdf,
    setTool: setTool,
    addObject: function (o) { list(o.page || S.page).push(o); recalc(o); drawOverlay(); },
    redraw: drawOverlay
  };

  /* boot */
  loadFonts();
  syncOptions();
  syncHl();
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
})();
