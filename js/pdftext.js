/* SADEK .PDF — محرك النص العربي
   بيقسّم السطر لمقاطع (عربي / لاتيني) وبيرتّبها بصريًا،
   لأن pdf-lib بيرتّب الحرف العربي لوحده لكن مش بيعمل ترتيب السطور المختلطة.
   المتغيرات كلها بنقاط PDF (1pt = 1/72 بوصة). */
(function (global) {
  'use strict';

  var ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  var LATIN = /[0-9A-Za-z\u00C0-\u024F\u0660-\u0669\u06F0-\u06F9]/;
  var OPEN_BR = '([{<\u00AB\u201C\u2018';
  var LINE_H = 1.42;   // ارتفاع السطر = الحجم × 1.42
  var ASC = 1.02;      // خط الأساس جوه السطر

  function dirOf(ch) {
    if (ARABIC.test(ch)) return 'rtl';
    if (LATIN.test(ch)) return 'ltr';
    return 'n';
  }

  /* تقسيم السطر لمقاطع. المحايد (مسافات وعلامات) بيلزق في المقطع اللي قبله،
     إلا لو جاي بعده حرف لاتيني والمحايد بيبدأ بقوس فاتح — ساعتها بيلزق قدامه
     عشان "(A)" تطلع زي ما هي مش ")A(". */
  function splitRuns(line) {
    var runs = [], cur = null, pending = '';
    for (var i = 0; i < line.length; i++) {
      var ch = line[i], d = dirOf(ch);
      if (d === 'n') { pending += ch; continue; }
      if (pending) {
        if (d === 'ltr' && cur && cur.dir === 'rtl' && OPEN_BR.indexOf(pending[0]) >= 0) {
          runs.push({ dir: 'ltr', text: pending });
          cur = runs[runs.length - 1];
        } else if (cur) {
          cur.text += pending;
        } else {
          cur = { dir: d === 'ltr' ? 'ltr' : 'rtl', text: pending };
          runs.push(cur);
        }
        pending = '';
      }
      if (!cur || cur.dir !== d) { cur = { dir: d, text: ch }; runs.push(cur); }
      else cur.text += ch;
    }
    if (pending) {
      if (cur) cur.text += pending;
      else runs.push({ dir: 'rtl', text: pending });
    }
    return runs;
  }

  function runsWidth(runs, measure) {
    var w = 0;
    for (var i = 0; i < runs.length; i++) w += measure(runs[i].text);
    return w;
  }

  function lineWidth(line, measure) { return runsWidth(splitRuns(line), measure); }

  /* لفّ النص على عرض معيّن. measure(text) بترجّع العرض بوحدات PDF. */
  function wrapText(text, maxW, measure) {
    var out = [];
    var paras = String(text == null ? '' : text).split('\n');
    for (var p = 0; p < paras.length; p++) {
      var words = paras[p].split(' ');
      var line = '';
      for (var i = 0; i < words.length; i++) {
        var cand = line ? line + ' ' + words[i] : words[i];
        if (!line || lineWidth(cand, measure) <= maxW) line = cand;
        else { out.push(line); line = words[i]; }
      }
      out.push(line);
    }
    return out;
  }

  /* رسم كائن نص جوه صفحة pdf-lib.
     obj: {x,y,w,text,size,color,bold,align,dir} — x,y فوق شمال بالنقاط. */
  function drawTextObject(page, obj, lines, font, pageH, rgb) {
    var size = obj.size || 16;
    var lh = size * LINE_H;
    var color = hexToRgb(obj.color || '#111111', rgb);
    var rtl = (obj.dir || 'rtl') === 'rtl';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      var runs = splitRuns(line);
      var ordered = rtl ? runs.slice().reverse() : runs;
      var widths = [], total = 0, k;
      for (k = 0; k < ordered.length; k++) {
        var w = font.widthOfTextAtSize(ordered[k].text, size);
        widths.push(w); total += w;
      }
      var x = obj.align === 'right' ? obj.x + obj.w - total
            : obj.align === 'center' ? obj.x + (obj.w - total) / 2
            : obj.x;
      var baseline = obj.y + i * lh + size * ASC;
      var y = pageH - baseline;
      for (k = 0; k < ordered.length; k++) {
        var t = ordered[k].text;
        if (t && t.trim() !== '') {
          try { page.drawText(t, { x: x, y: y, size: size, font: font, color: color }); }
          catch (e) { /* حرف مش موجود في الخط — نتخطاه بدل ما نقف */ }
        }
        x += widths[k];
      }
    }
  }

  function hexToRgb(hex, rgb) {
    var h = String(hex || '#111111').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) n = 0x111111;
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }

  global.PDFText = {
    splitRuns: splitRuns,
    wrapText: wrapText,
    lineWidth: lineWidth,
    drawTextObject: drawTextObject,
    hexToRgb: hexToRgb,
    LINE_H: LINE_H,
    ASC: ASC
  };
})(window);
