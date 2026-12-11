/**
 * Tonight's specials as a two-sided PDF: US Letter pages (portrait), each
 * holding two identical menus 4.25" x 11", to cut down the long center line.
 * Page 1 (front) is the food specials with the NC shellfish advisory; page 2
 * (back) is the cocktail specials, drawn upright like the front (print
 * flipping on the long edge). Every half sheet
 * has food on one side and cocktails on the other. A side with no specials is
 * left out (a one-page PDF).
 * Layout after Olivero's menu (run-in items: bold NAME, ingredients, bare
 * price), in Half Shell's typefaces (Playfair Display, Lato) and colours,
 * with everything centred on each half, inside a thin navy and orange frame.
 * The item text grows when the night is short (up to 12pt) and shrinks when
 * it is long (down to 6.5pt); the gaps between items stretch with it, with a
 * short orange dash in each. A QR code to hsoysters.com ("See tonight's
 * oysters") always follows the items, sized and spaced with the text.
 *
 * Vector text with embedded fonts, built by pdf-lib (src/vendor/, loaded only
 * when a manager exports). The layout (build) runs in Node too, for tests:
 *   build(PDFLib, fontkit, fonts, night) -> Promise<Uint8Array>
 *   fonts: { serif, serifItalic, sans, sansBold } font file bytes
 *   night: { date: 'YYYY-MM-DD', items: [food], cocktails: [cocktail] }, each { name, ingredients, description, allergens, price }
 *   -> { bytes, fits, nameSize (front), sides: [{ side: 'food' | 'cocktails', fits, nameSize }] }
 * In the page, HS_SPECIALS_PDF.download(night) loads everything and saves
 * the file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HS_SPECIALS_PDF = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var IN = 72;
  var PAGE = { w: 8.5 * IN, h: 11 * IN };
  var PANEL = { w: PAGE.w / 2, side: 0.42 * IN, top: 0.62 * IN, bottom: 0.5 * IN };
  var TEXT_SIDE = 0.55 * IN; // item text margin inside each half for 9.5pt names and up; a long night that
  // has to shrink goes back to the advisory's 0.42in so the lines hold more
  var FRAME_INSET = 0.25 * IN; // frame distance from the panel edge, inside most printers' margins
  var GROW = { max: 12, fill: 0.75, stretch: 4.5 }; // largest name size; share of the space a short list may fill; widest gap, in name sizes
  // QR code for https://hsoysters.com (version 2, error correction M), one string per row, 1 = dark.
  var QR_URL = 'hsoysters.com';
  var QR = ["1111111011010010101111111", "1000001001011110101000001", "1011101011110110101011101", "1011101001001110101011101", "1011101001111110001011101", "1000001010001100001000001", "1111111010101010101111111", "0000000001000011000000000", "1010001100101001000100101", "1110100110011101111101011", "0001011101001001011111101", "1010000011111010111011000", "0010011010001001101100001", "0101010111101101101100011", "1111111111101101100001101", "0011000100111010111111000", "1100111011000111111110010", "0000000011000101100010001", "1111111010010000101010001", "1000001001000101100010010", "1011101001111101111110001", "1011101000001001110010110", "1011101010101111100111011", "1000001000011011101110000", "1111111011100110101001001"];
  var NAVY = [0x0e, 0x2d, 0x3a], ORANGE = [0xe8, 0x94, 0x38], TEAL = [0x14, 0x6c, 0x7b];

  var ADVISORY = 'CONSUMER ADVISORY — Eating raw, or undercooked oysters, clams or mussels may cause severe illness. ' +
    'People with the following conditions are at especially high risk: liver disease, alcoholism, diabetes, cancer, ' +
    'stomach or blood disorder, or weakened immune system. Ask your doctor if you are unsure of your risk. ' +
    'If you eat raw, or undercooked shellfish and become sick, see a doctor immediately.';

  function menuPrice(cents) {
    if (typeof cents !== 'number' || !isFinite(cents) || Math.floor(cents) !== cents) return '';
    var d = Math.floor(cents / 100), c = cents % 100;
    if (!c) return String(d);
    return d + '.' + (c % 10 ? (c < 10 ? '0' : '') + c : String(c / 10));
  }
  function niceDate(iso) {
    var p = String(iso || '').split('-').map(Number);
    if (p.length !== 3 || !p[0]) return '';
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
    var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return days[d.getUTCDay()] + ', ' + months[d.getUTCMonth()] + ' ' + d.getUTCDate();
  }
  // Characters the embedded fonts may lack; straighten the usual suspects.
  function clean(s) {
    return String(s || '').replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  }

  /**
   * Word-wraps runs of mixed fonts into centred lines.
   * runs: [{ text, font, size, track, color }]. Returns [{ width, height, pieces: [{ text, font, size, track, color, x }] }].
   */
  function wrap(runs, maxW) {
    var words = [];
    runs.forEach(function (r) {
      // Keep "  14" glued to the word before it; split elsewhere on spaces.
      String(r.text).split(/( +)/).forEach(function (w) {
        if (w === '') return;
        words.push({ text: w, run: r, space: /^ +$/.test(w) });
      });
    });
    var lines = [], cur = [], curW = 0;
    function width(t, r) { return r.font.widthOfTextAtSize(t, r.size) + r.track * t.length; }
    function push() {
      while (cur.length && cur[cur.length - 1].space) { curW -= cur[cur.length - 1].w; cur.pop(); }
      if (cur.length) lines.push({ width: curW, items: cur });
      cur = []; curW = 0;
    }
    words.forEach(function (w, i) {
      w.w = width(w.text, w.run);
      if (w.space) { if (cur.length) { cur.push(w); curW += w.w; } return; }
      // A price stays with the word before it, and so does anything with no
      // space before it (the comma after a name in bold).
      var prev = words[i - 1];
      var glue = cur.length && (w.run.glue || (prev && !prev.space));
      if (curW + w.w > maxW && cur.length && !glue) push();
      cur.push(w); curW += w.w;
    });
    push();
    return lines.map(function (l) {
      var h = 0, x = 0, pieces = [];
      l.items.forEach(function (w) {
        h = Math.max(h, w.run.size);
        var last = pieces[pieces.length - 1];
        if (last && last.run === w.run) last.text += w.text;
        else pieces.push({ text: w.text, run: w.run, x: x });
        x += w.w;
      });
      return { width: l.width, height: h, pieces: pieces };
    });
  }

  // Centred text reads best with even lines: the narrowest width that keeps
  // the same number of lines (so no lone word on the last line).
  function balanced(runs, maxW) {
    var best = wrap(runs, maxW), n = best.length;
    if (n < 2) return best;
    var lo = maxW * 0.45, hi = maxW;
    for (var k = 0; k < 14; k++) {
      var mid = (lo + hi) / 2, t = wrap(runs, mid);
      if (t.length === n && t.every(function (l) { return l.width <= mid + 0.01; })) { hi = mid; best = t; } else lo = mid;
    }
    return best;
  }

  function itemBlocks(items, f, s, side) {
    // s: item name size; everything else scales with it.
    return items.map(function (it) {
      var name = { text: clean(it.name).toUpperCase(), font: f.sansBold, size: s, track: s * 0.06, color: NAVY };
      var runs = [name];
      var ing = clean(it.ingredients);
      if (ing) runs.push({ text: ', ' + ing.toUpperCase(), font: f.sans, size: s, track: s * 0.04, color: NAVY });
      var price = menuPrice(it.price);
      if (price) runs.push({ text: '\u00a0\u00a0' + price, font: f.sans, size: s, track: s * 0.04, color: NAVY, glue: true });
      var W = PANEL.w - 2 * side;
      var parts = [{ lines: balanced(runs, W), lead: s * 1.42 }];
      var desc = clean(it.description);
      if (desc) parts.push({ lines: balanced([{ text: desc, font: f.serifItalic, size: s * 1.02, track: 0, color: NAVY }], W - 0.2 * IN), lead: s * 1.38, gapBefore: s * 0.3 });
      var al = (it.allergens || []).map(function (a) { return clean(a).toUpperCase(); });
      if (al.length) parts.push({ lines: wrap([{ text: 'CONTAINS ' + al.join(' · '), font: f.sans, size: s * 0.66, track: s * 0.09, color: TEAL }], W), lead: s * 1.05, gapBefore: s * 0.45 });
      var h = 0;
      parts.forEach(function (p) { h += (p.gapBefore || 0) + p.lines.length * p.lead; });
      return { parts: parts, height: h };
    });
  }

  // The QR block scales with the item text: full size (0.78in) from 11.5pt
  // names up, down to 70% (0.55in) on a crowded night. Returns its sizes and height.
  function qrBlock(s) {
    var k = Math.max(0.7, Math.min(1, s / 11.5));
    var q = { k: k, box: 0.78 * IN * k, caption: 6.6 * k, url: 8 * k };
    q.height = q.caption + 7 * k + q.box + 5 * k + q.url;
    return q;
  }

  /**
   * Draws one side: two identical panels on a fresh page.
   * opts: { title, date, items, advisory: true for the shellfish advisory footer }.
   */
  function drawSide(PDFLib, doc, f, c, opts) {
    var page = doc.addPage([PAGE.w, PAGE.h]);
    var items = (opts.items || []).filter(function (i) { return clean(i.name); });

    // Header and footer are fixed; measured once, drawn on both halves.
    var headH = 0.62 * IN /* sun + horizon */ + 16 + 46 + 18 + 18;
    var adv = opts.advisory ? wrap([{ text: ADVISORY, font: f.sans, size: 5.6, track: 0.05, color: NAVY }], PANEL.w - 2 * PANEL.side - 0.1 * IN) : [];
    var advLead = 7.3, footH = opts.advisory ? 14 + adv.length * advLead : 0;
    var areaTop = PAGE.h - PANEL.top - headH, areaBottom = PANEL.bottom + footH + 0.3 * IN;
    var avail = areaTop - areaBottom;

    // Name size: a long night shrinks from 9.5pt (down to 6.5pt) until it
    // fits, closing the gaps up at the floor; a short night grows, up to
    // GROW.max, while the items and QR block fill at most GROW.fill of the
    // space. The QR block follows the items after one gap.
    var n = items.length, blocks, gap, qr, total;
    function measure(s, g) {
      blocks = itemBlocks(items, f, s, s < 9.5 ? PANEL.side : TEXT_SIDE); gap = s * g; qr = qrBlock(s);
      total = blocks.reduce(function (a, b) { return a + b.height; }, 0) + gap * n + qr.height;
      return total;
    }
    var s = 9.5;
    for (;;) { measure(s, 2.1); if (total <= avail || s <= 6.5) break; s = Math.round((s - 0.25) * 100) / 100; }
    if (s === 9.5 && measure(GROW.max, 2.1) <= avail * GROW.fill) s = GROW.max;
    else if (s === 9.5) {
      var lo = 9.5, hi = GROW.max;
      for (var t = 0; t < 16; t++) { var m = (lo + hi) / 2; if (measure(m, 2.1) <= avail * GROW.fill) lo = m; else hi = m; }
      s = Math.floor(lo * 4) / 4;
    }
    measure(s, 2.1);
    if (total > avail) measure(s, 1.3);
    // Hand spare height to the gaps (between items, and before the QR block), up to GROW.stretch.
    var extra = Math.min(Math.max(0, avail - total) * 0.7 / Math.max(1, n), s * GROW.stretch - gap);
    if (extra > 0) { gap += extra; total += extra * n; }

    [0, PANEL.w].forEach(function (x0) {
      var cx = x0 + PANEL.w / 2, y = PAGE.h - PANEL.top;
      // Frame: navy rule with a fine orange rule just inside it.
      page.drawRectangle({ x: x0 + FRAME_INSET, y: FRAME_INSET, width: PANEL.w - 2 * FRAME_INSET, height: PAGE.h - 2 * FRAME_INSET, borderColor: c(NAVY), borderWidth: 0.8 });
      page.drawRectangle({ x: x0 + FRAME_INSET + 3, y: FRAME_INSET + 3, width: PANEL.w - 2 * FRAME_INSET - 6, height: PAGE.h - 2 * FRAME_INSET - 6, borderColor: c(ORANGE), borderWidth: 0.4 });
      function centred(text, font, size, track, color, yy) {
        var w = font.widthOfTextAtSize(text, size) + track * Math.max(0, text.length - 1);
        if (!track) { page.drawText(text, { x: cx - w / 2, y: yy, size: size, font: font, color: c(color) }); return; }
        var x = cx - w / 2;
        for (var i = 0; i < text.length; i++) {
          page.drawText(text[i], { x: x, y: yy, size: size, font: font, color: c(color) });
          x += font.widthOfTextAtSize(text[i], size) + track;
        }
      }
      // Sun on the horizon, with two small waves.
      var r = 0.17 * IN, hz = y - 0.36 * IN;
      page.drawSvgPath('M ' + (-r) + ' 0 A ' + r + ' ' + r + ' 0 0 1 ' + r + ' 0 Z', { x: cx, y: hz, color: c(ORANGE), scale: 1 });
      var wave = function (yy, half) {
        var d = 'M ' + (-half) + ' 0', step = half / 3;
        for (var k = 0; k < 6; k++) d += ' q ' + step / 2 + ' ' + (k % 2 ? 1.6 : -1.6) + ' ' + step + ' 0';
        page.drawSvgPath(d, { x: cx, y: yy, borderColor: c(TEAL), borderWidth: 0.9, scale: 1 });
      };
      wave(hz - 3.5, 0.42 * IN); wave(hz - 7.5, 0.42 * IN);
      y = hz - 0.26 * IN - 10;
      centred('HALF SHELL', f.serif, 10.5, 3.2, NAVY, y);
      y -= 46;
      centred(opts.title, f.serifItalic, 40, 0.4, NAVY, y);
      y -= 18;
      centred(niceDate(opts.date).toUpperCase(), f.sansBold, 7, 1.9, TEAL, y);
      y -= 12;
      page.drawLine({ start: { x: cx - 18, y: y }, end: { x: cx + 18, y: y }, thickness: 1, color: c(ORANGE) });

      // Items, centred as a block in the space between header and footer.
      var spare = Math.max(0, avail - total), by = areaTop - spare * 0.44;
      blocks.forEach(function (b, bi) {
        b.parts.forEach(function (p) {
          by -= p.gapBefore || 0;
          p.lines.forEach(function (ln) {
            by -= p.lead;
            var lx = cx - ln.width / 2, base = by + (p.lead - ln.height) / 2 + ln.height * 0.18;
            ln.pieces.forEach(function (pc) {
              var R = pc.run, x = lx + pc.x;
              if (!R.track) { page.drawText(pc.text, { x: x, y: base, size: R.size, font: R.font, color: c(R.color) }); return; }
              for (var i = 0; i < pc.text.length; i++) {
                var ch = pc.text[i];
                if (ch !== ' ' && ch !== ' ') page.drawText(ch, { x: x, y: base, size: R.size, font: R.font, color: c(R.color) });
                x += R.font.widthOfTextAtSize(ch, R.size) + R.track;
              }
            });
          });
        });
        // A short orange dash in each gap between items.
        if (bi < blocks.length - 1) page.drawLine({ start: { x: cx - 10, y: by - gap / 2 }, end: { x: cx + 10, y: by - gap / 2 }, thickness: 0.8, color: c(ORANGE) });
        by -= gap;
      });

      // QR block: caption, code, address.
      by -= qr.caption;
      centred('SEE TONIGHT\'S OYSTERS', f.sansBold, qr.caption, 1.6 * qr.k, TEAL, by);
      by -= 7 * qr.k + qr.box;
      var cell = qr.box / QR.length, qx = cx - qr.box / 2;
      QR.forEach(function (row, r) {
        for (var col = 0; col < row.length; col++) {
          if (row[col] === '1') page.drawRectangle({ x: qx + col * cell, y: by + (QR.length - 1 - r) * cell, width: cell + 0.05, height: cell + 0.05, color: c(NAVY) });
        }
      });
      by -= 5 * qr.k + qr.url;
      centred(QR_URL, f.serifItalic, qr.url, 0, NAVY, by);

      // Footer (front only): the North Carolina shellfish advisory, required wording.
      if (!opts.advisory) return;
      var fy = PANEL.bottom + footH;
      page.drawLine({ start: { x: cx - 18, y: fy }, end: { x: cx + 18, y: fy }, thickness: 0.8, color: c(ORANGE) });
      fy -= 14;
      adv.forEach(function (ln) {
        var x = cx - ln.width / 2;
        ln.pieces.forEach(function (pc) {
          var R = pc.run, xx = x + pc.x;
          for (var i = 0; i < pc.text.length; i++) {
            if (pc.text[i] !== ' ') page.drawText(pc.text[i], { x: xx, y: fy, size: R.size, font: R.font, color: c(R.color) });
            xx += R.font.widthOfTextAtSize(pc.text[i], R.size) + R.track;
          }
        });
        fy -= advLead;
      });
    });

    // Cut marks at the top and bottom of the centre line (outside the text);
    // the centre line is in the same place on both sides.
    var mid = PAGE.w / 2, grey = c([184, 194, 199]);
    page.drawLine({ start: { x: mid, y: PAGE.h }, end: { x: mid, y: PAGE.h - 0.22 * IN }, thickness: 0.5, color: grey });
    page.drawLine({ start: { x: mid, y: 0 }, end: { x: mid, y: 0.22 * IN }, thickness: 0.5, color: grey });
    return { nameSize: s, fits: total <= avail };
  }

  function build(PDFLib, fontkit, fonts, night) {
    var rgb = PDFLib.rgb, c = function (a) { return rgb(a[0] / 255, a[1] / 255, a[2] / 255); };
    var has = function (l) { return (l || []).some(function (i) { return clean(i && i.name); }); };
    return PDFLib.PDFDocument.create().then(function (doc) {
      doc.registerFontkit(fontkit);
      doc.setTitle('Half Shell Specials ' + (night.date || ''));
      doc.setAuthor('Half Shell'); doc.setCreator('hsoysters.com employee page');
      return Promise.all([
        doc.embedFont(fonts.serif, { subset: true }), doc.embedFont(fonts.serifItalic, { subset: true }),
        doc.embedFont(fonts.sans, { subset: true }), doc.embedFont(fonts.sansBold, { subset: true }),
      ]).then(function (e) {
        var f = { serif: e[0], serifItalic: e[1], sans: e[2], sansBold: e[3] };
        var sides = [];
        // Front: food (also when the night has nothing at all, so there is always a page).
        if (has(night.items) || !has(night.cocktails)) sides.push(Object.assign({ side: 'food' }, drawSide(PDFLib, doc, f, c, { title: 'Specials', date: night.date, items: night.items, advisory: true })));
        // Back: cocktails.
        if (has(night.cocktails)) sides.push(Object.assign({ side: 'cocktails' }, drawSide(PDFLib, doc, f, c, { title: 'Cocktails', date: night.date, items: night.cocktails, advisory: false })));
        return doc.save().then(function (bytes) {
          return { bytes: bytes, sides: sides, nameSize: sides[0].nameSize, fits: sides.every(function (x) { return x.fits; }) };
        });
      });
    });
  }

  // ── In the page: load pdf-lib and the fonts once, then save the file. ──
  var ready = null;
  function script(src) {
    return new Promise(function (ok, bad) {
      var t = document.createElement('script'); t.src = src; t.async = true;
      t.onload = ok; t.onerror = function () { bad(new Error('Could not load ' + src)); };
      document.head.appendChild(t);
    });
  }
  function bytes(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('Could not load ' + url); return r.arrayBuffer(); });
  }
  function load() {
    if (!ready) {
      ready = Promise.all([
        window.PDFLib ? null : script('src/vendor/pdf-lib.min.js'),
        window.fontkit ? null : script('src/vendor/fontkit.umd.min.js'),
        bytes('assets/fonts/PlayfairDisplay-Regular.ttf'), bytes('assets/fonts/PlayfairDisplay-Italic.ttf'),
        bytes('assets/fonts/Lato-Regular.ttf'), bytes('assets/fonts/Lato-Bold.ttf'),
      ]).then(function (r) { return { serif: r[2], serifItalic: r[3], sans: r[4], sansBold: r[5] }; });
      ready.catch(function () { ready = null; });
    }
    return ready;
  }
  function download(night) {
    return load().then(function (fonts) { return build(window.PDFLib, window.fontkit, fonts, night); }).then(function (out) {
      var blob = new Blob([out.bytes], { type: 'application/pdf' });
      var url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = 'Half Shell Specials ' + night.date + '.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      return out;
    });
  }

  return { build: build, download: download, menuPrice: menuPrice, niceDate: niceDate, ADVISORY: ADVISORY, wrap: wrap };
});
