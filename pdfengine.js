/* PDF engine: letterhead, layout with page-break rules, embedded Montserrat with kerning.
   Works in the browser (self.PDFLib) and in Node tests (globalThis.PDFLib). */
(function (root) {
  'use strict';

  const W = 595.28, H = 841.89;
  const M = { l: 54, r: 54, top: 152, bottom: 70 };
  const CW = W - M.l - M.r;
  const C = { ink: [0x3C, 0x3C, 0x39], body: [0x2A, 0x2A, 0x27], grey: [0x66, 0x66, 0x60], line: [0xD6, 0xD6, 0xD0], fill: [0xF4, 0xF4, 0xF1], soft: [0xF8, 0xF8, 0xF6] };
  const S = { body: 10, lead: 15.2, small: 8.4, smallLead: 12, h: 10.4, title: 13 };

  function rgbOf(c) { const P = root.PDFLib; return P.rgb(c[0] / 255, c[1] / 255, c[2] / 255); }

  /* ---------- fonts ---------- */
  class EFont {
    constructor(weight, metrics, bytes) {
      this.weight = weight; this.m = metrics; this.bytes = bytes;
      this.name = 'F' + weight; this.upm = metrics.upm; this.used = new Map();
      this.kern = metrics.kern; this.cmap = metrics.cmap; this.widths = metrics.widths;
    }
    gid(cp) { const g = this.cmap[cp]; return g == null ? null : g; }
    has(cp) { return this.cmap[cp] != null; }
    measure(text, size, tc) {
      let w = 0, prev = null, n = 0;
      for (const ch of text) {
        const g = this.gid(ch.codePointAt(0)); if (g == null) continue;
        w += this.widths[g]; if (prev != null) { const k = this.kern[prev + ',' + g]; if (k) w += k; }
        prev = g; n++;
      }
      return w * size / this.upm + (tc || 0) * Math.max(0, n - 1);
    }
    tj(text, ctx) { /* PDFArray for TJ with kerning */
      const P = root.PDFLib;
      const arr = P.PDFArray.withContext(ctx);
      let hex = '', prev = null;
      for (const ch of text) {
        const cp = ch.codePointAt(0); const g = this.gid(cp); if (g == null) continue;
        if (!this.used.has(g)) this.used.set(g, cp);
        if (prev != null) {
          const k = this.kern[prev + ',' + g];
          if (k) { arr.push(P.PDFHexString.of(hex)); arr.push(P.PDFNumber.of(-k * 1000 / this.upm)); hex = ''; }
        }
        hex += g.toString(16).padStart(4, '0'); prev = g;
      }
      if (hex) arr.push(P.PDFHexString.of(hex));
      return arr;
    }
    embed(doc) {
      const P = root.PDFLib, ctx = doc.context, m = this.m, sc = 1000 / this.upm;
      const tag = 'SAPDF' + String.fromCharCode(65 + (this.weight / 100) % 26);
      const base = tag + '+' + m.postscriptName;
      const file = ctx.flateStream(this.bytes, { Length1: this.bytes.length });
      const fileRef = ctx.register(file);
      const desc = ctx.obj({ Type: 'FontDescriptor', FontName: base, Flags: 32,
        FontBBox: m.bbox.map(v => Math.round(v * sc)), ItalicAngle: 0, Ascent: Math.round(m.ascent * sc),
        Descent: Math.round(m.descent * sc), CapHeight: Math.round(m.capHeight * sc), StemV: 80, FontFile2: fileRef });
      const descRef = ctx.register(desc);
      const gids = [...this.used.keys()].sort((a, b) => a - b);
      const Wa = [];
      for (const g of gids) { Wa.push(g); Wa.push([Math.round(this.widths[g] * sc)]); }
      const cid = ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: base,
        CIDSystemInfo: { Registry: P.PDFString.of('Adobe'), Ordering: P.PDFString.of('Identity'), Supplement: 0 },
        FontDescriptor: descRef, W: Wa, CIDToGIDMap: 'Identity', DW: 600 });
      const cidRef = ctx.register(cid);
      let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
      const entries = gids.map(g => '<' + g.toString(16).padStart(4, '0') + '> <' + utf16hex(this.used.get(g)) + '>');
      for (let i = 0; i < entries.length; i += 100) {
        const chunk = entries.slice(i, i + 100);
        cmap += chunk.length + ' beginbfchar\n' + chunk.join('\n') + '\nendbfchar\n';
      }
      cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
      const tuRef = ctx.register(ctx.flateStream(new TextEncoder().encode(cmap)));
      const t0 = ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: base, Encoding: 'Identity-H', DescendantFonts: [cidRef], ToUnicode: tuRef });
      return ctx.register(t0);
    }
  }
  function utf16hex(cp) {
    if (cp < 0x10000) return cp.toString(16).padStart(4, '0');
    cp -= 0x10000; return ((0xD800 + (cp >> 10)).toString(16) + (0xDC00 + (cp & 0x3FF)).toString(16));
  }

  /* ---------- text model ---------- */
  /* parse "**bold**" into runs; weight 400 or 600 */
  function runsOf(text, baseW, boldW) {
    const out = []; const parts = String(text).split(/(\*\*[^*]+\*\*)/g);
    for (const p of parts) {
      if (!p) continue;
      if (/^\*\*[^*]+\*\*$/.test(p)) out.push({ t: p.slice(2, -2), w: boldW || 600 });
      else out.push({ t: p, w: baseW || 400 });
    }
    return out;
  }

  class Layout {
    constructor(fonts) { this.fonts = fonts; this.missing = new Set(); }
    f(w) { return this.fonts[w] || this.fonts[400]; }
    clean(text, w) { /* replace characters the font cannot print */
      const font = this.f(w); let s = '';
      for (const ch of String(text)) {
        const cp = ch.codePointAt(0);
        if (ch === '\n' || font.has(cp)) s += ch;
        else if (cp === 0x09) s += ' ';
        else { this.missing.add(ch); s += '?'; }
      }
      return s;
    }
    /* Break runs into lines. Returns [{words:[{t,w,x,width}], width, last, hard}] */
    lines(runs, width, size, opts) {
      opts = opts || {};
      const tc = opts.tc || 0;
      const tokens = [];
      for (const r of runs) {
        const txt = this.clean(r.t, r.w);
        const pieces = txt.split(/(\n| +)/);
        for (const pc of pieces) {
          if (pc === '') continue;
          if (pc === '\n') tokens.push({ br: true });
          else if (/^ +$/.test(pc)) tokens.push({ sp: true, w: r.w });
          else {
            const part = { t: pc, w: r.w, width: this.f(r.w).measure(pc, size, tc) };
            const prev = tokens[tokens.length - 1];
            // a word that continues straight from the previous run (e.g. bold text followed by a comma)
            if (prev && !prev.sp && !prev.br) { prev.parts.push(part); prev.width += part.width + tc; prev.t += pc; }
            else tokens.push({ t: pc, w: r.w, width: part.width, parts: [part] });
          }
        }
      }
      const spaceW = w => this.f(w).measure(' ', size, tc) + tc;
      const out = []; let cur = []; let curW = 0; let pendingSpace = null;
      const flush = (hard) => { out.push({ words: cur, width: curW, hard }); cur = []; curW = 0; pendingSpace = null; };
      for (const tk of tokens) {
        if (tk.br) { flush(true); continue; }
        if (tk.sp) { if (cur.length) pendingSpace = tk.w; continue; }
        let word = tk;
        // very long words (emails, URLs): split by characters
        while (word.width > width) {
          if (cur.length) flush(false);
          let cut = word.t.length;
          while (cut > 1 && this.f(word.w).measure(word.t.slice(0, cut), size, tc) > width) cut--;
          const head = { t: word.t.slice(0, cut), w: word.w, width: this.f(word.w).measure(word.t.slice(0, cut), size, tc) };
          head.parts = [{ t: head.t, w: head.w, width: head.width }];
          cur.push(Object.assign(head, { gap: 0 })); curW = head.width; flush(false);
          const rest = word.t.slice(cut);
          word = { t: rest, w: word.w, width: this.f(word.w).measure(rest, size, tc) };
          word.parts = [{ t: rest, w: word.w, width: word.width }];
        }
        const gap = cur.length ? spaceW(pendingSpace != null ? pendingSpace : word.w) : 0;
        if (cur.length && curW + gap + word.width > width) { flush(false); }
        const g2 = cur.length ? spaceW(pendingSpace != null ? pendingSpace : word.w) : 0;
        cur.push(Object.assign({}, word, { gap: g2 })); curW += g2 + word.width; pendingSpace = null;
      }
      flush(true);
      // drop a trailing empty line created by the final flush after a hard break
      if (out.length > 1 && out[out.length - 1].words.length === 0 && !out[out.length - 2].hard) out.pop();
      return out;
    }
  }

  /* ---------- boxes ---------- */
  /* A box: {h, draw(p, x, y), noBreakAfter, tableHeader?, header?} y = top of box */
  function textLineBox(layout, line, x0, width, size, lead, opts) {
    opts = opts || {};
    const align = opts.align || 'left';
    const color = opts.color || C.body;
    const tc = opts.tc || 0;
    return {
      h: lead,
      draw(p, x, y) {
        const base = y + lead * 0.72;
        const words = line.words; if (!words.length) return;
        let pos = x + x0;
        let extra = 0;
        const natural = line.width;
        if (align === 'justify' && !line.hard && words.length > 1) {
          extra = (width - natural) / (words.length - 1);
          if (extra > size * 1.2) extra = 0;
        } else if (align === 'center') pos += (width - natural) / 2;
        else if (align === 'right') pos += width - natural;
        for (let i = 0; i < words.length; i++) {
          const wd = words[i];
          if (i > 0) pos += wd.gap + extra;
          let px = pos;
          for (const pt of (wd.parts || [wd])) { p.text(pt.t, px, base, layout.f(pt.w), size, color, tc); px += pt.width + tc; }
          pos += wd.width;
        }
      }
    };
  }

  function paraBoxes(layout, runs, o) {
    o = o || {};
    const size = o.size || S.body, lead = o.lead || S.lead, indent = o.indent || 0;
    const width = (o.width || CW) - indent;
    const lines = layout.lines(runs, width, size, { tc: o.tc });
    const boxes = lines.map(l => textLineBox(layout, l, indent + (o.x || 0), width, size, lead, { align: o.align || 'justify', color: o.color, tc: o.tc }));
    // orphan/widow control: keep first two and last two lines together
    if (boxes.length >= 2) boxes[0].noBreakAfter = true;
    if (boxes.length >= 3) boxes[boxes.length - 2].noBreakAfter = true;
    if (boxes.length === 3) boxes[1].noBreakAfter = true;
    if (o.before) boxes.unshift({ h: o.before, draw() {}, noBreakAfter: true, spacer: true });
    if (o.after) boxes.push({ h: o.after, draw() {}, spacer: true });
    return boxes;
  }

  function groupBox(boxes) { /* atomic */
    const h = boxes.reduce((a, b) => a + b.h, 0);
    return { h, draw(p, x, y) { let yy = y; for (const b of boxes) { b.draw(p, x, yy); yy += b.h; } } };
  }

  /* ---------- block builders ---------- */
  function build(layout, blocks, ctx) {
    const out = [];
    const push = (arr) => { for (const b of arr) out.push(b); };
    for (const b of blocks) {
      if (!b) continue;
      switch (b.t) {
        case 'title': {
          const runs = [{ t: b.text.toUpperCase(), w: 600 }];
          push(paraBoxes(layout, runs, { size: S.title, lead: 18, align: 'center', color: C.ink, tc: 1.3, before: b.before == null ? 4 : b.before, after: 14 }));
          out[out.length - 1].noBreakAfter = true; break;
        }
        case 'to': {
          const lines = b.lines.filter(Boolean);
          const bs = [];
          lines.forEach((ln, i) => bs.push(...paraBoxes(layout, [{ t: ln, w: i === 0 ? 600 : 400 }], { align: 'left' })));
          bs.push({ h: 10, draw() {} });
          out.push(groupBox(bs)); break;
        }
        case 'subject': {
          const bs = paraBoxes(layout, [{ t: 'Subject: ', w: 600 }, { t: b.text, w: 600 }], { align: 'left', after: 10 });
          out.push(groupBox(bs)); break;
        }
        case 'p': {
          push(paraBoxes(layout, runsOf(b.text), { align: b.align || 'justify', after: b.after == null ? 7 : b.after, size: b.size, lead: b.lead, color: b.color })); break;
        }
        case 'small': {
          push(paraBoxes(layout, runsOf(b.text), { size: S.small, lead: S.smallLead, color: C.grey, align: 'left', after: b.after == null ? 6 : b.after })); break;
        }
        case 'h': {
          const bs = paraBoxes(layout, [{ t: b.text, w: 600 }], { size: S.h, lead: 15, align: 'left', color: C.ink, before: 7, after: 1 });
          bs.forEach(x => { x.noBreakAfter = true; }); push(bs); break;
        }
        case 'list': {
          b.items.forEach((it, i) => {
            const label = b.numbered ? (i + 1) + '.' : '•';
            const bs = paraBoxes(layout, runsOf(it), { indent: 16, align: 'left', after: 4 });
            const first = bs[0]; const orig = first.draw;
            first.draw = (p, x, y) => { p.text(label, x, y + S.lead * 0.72, layout.f(b.numbered ? 500 : 400), S.body, C.ink, 0); orig(p, x, y); };
            push(bs);
          });
          out.push({ h: 4, draw() {}, spacer: true }); break;
        }
        case 'kv': {
          const lw = CW * (b.labelRatio || 0.34), vw = CW - lw - 12;
          const rows = b.rows.filter(r => r && r[1] != null && r[1] !== '');
          rows.forEach((r, i) => {
            const L = layout.lines([{ t: r[0], w: 400 }], lw, 9.4);
            const V = layout.lines(runsOf(String(r[1]), r[2] ? 600 : 500, 600), vw, 10);
            const n = Math.max(L.length, V.length); const h = n * 14.5 + 10;
            out.push({ h, draw(p, x, y) {
              L.forEach((ln, k) => textLineBox(layout, ln, 0, lw, 9.4, 14.5, { color: C.grey, align: 'left' }).draw(p, x, y + 5 + k * 14.5));
              V.forEach((ln, k) => textLineBox(layout, ln, lw + 12, vw, 10, 14.5, { color: C.body, align: 'left' }).draw(p, x, y + 5 + k * 14.5));
              p.line(x, y + h, x + CW, y + h, C.line, 0.5);
              if (i === 0) p.line(x, y, x + CW, y, C.line, 0.5);
            } });
          });
          out.push({ h: 12, draw() {}, spacer: true }); break;
        }
        case 'table': {
          const cols = b.cols; const tot = cols.reduce((a, c) => a + c.w, 0);
          const widths = cols.map(c => c.w / tot * CW);
          const pad = 6;
          const rowBox = (cells, kind) => {
            const size = kind === 'head' ? 8.6 : 9.6; const lead = kind === 'head' ? 12.5 : 13.8;
            const weight = kind === 'body' ? 400 : 600;
            const L = cells.map((c, i) => layout.lines(runsOf(String(c == null ? '' : c), weight), widths[i] - pad * 2, size));
            const n = Math.max(1, ...L.map(l => l.length)); const h = n * lead + pad * 2;
            return { h, draw(p, x, y) {
              if (kind !== 'body') p.rect(x, y, CW, h, kind === 'head' ? C.fill : C.soft);
              let cx = x;
              L.forEach((lines, i) => {
                lines.forEach((ln, k) => textLineBox(layout, ln, 0, widths[i] - pad * 2, size, lead, { align: cols[i].align || 'left', color: kind === 'head' ? C.ink : C.body }).draw(p, cx + pad, y + pad + k * lead));
                cx += widths[i];
              });
              p.line(x, y + h, x + CW, y + h, C.line, 0.5);
              if (kind === 'head') p.line(x, y, x + CW, y, C.line, 0.5);
            } };
          };
          const head = rowBox(cols.map(c => c.label), 'head'); head.tableHeader = true; head.noBreakAfter = true;
          const hdrId = {}; head.headerOf = hdrId;
          out.push(head);
          b.rows.forEach(r => { const bx = rowBox(r, 'body'); bx.repeatHeader = { box: head, id: hdrId }; out.push(bx); });
          if (b.foot) { const f = rowBox(b.foot, 'foot'); f.repeatHeader = { box: head, id: hdrId }; out.push(f); }
          out.push({ h: 12, draw() {}, spacer: true }); break;
        }
        case 'amount': {
          const words = layout.lines([{ t: b.words, w: 500 }], CW - 28, 9.8);
          const h = 30 + 24 + words.length * 14 + 12;
          out.push({ h: h + 12, draw(p, x, y) {
            p.rect(x, y, CW, h, C.soft); p.strokeRect(x, y, CW, h, C.line, 0.6);
            p.text(b.label, x + 14, y + 20, layout.f(500), 8.4, C.grey, 0.4);
            p.text(layout.clean(b.amount, 600), x + 14, y + 46, layout.f(600), 19, C.ink, 0);
            words.forEach((ln, k) => textLineBox(layout, ln, 0, CW - 28, 9.8, 14, { color: C.body, align: 'left' }).draw(p, x + 14, y + 54 + k * 14));
          } }); break;
        }
        case 'sign': {
          const colW = CW / 2 - 10;
          const left = [];
          left.push(...paraBoxes(layout, [{ t: 'For Studio Adrah', w: 500 }], { align: 'left', width: colW }));
          if (b.mode === 'system') {
            left.push({ h: 8, draw() {} });
            const note = layout.lines([{ t: b.systemNote, w: 400 }], colW - 16, 8.2);
            const nh = note.length * 11.5 + 14;
            left.push({ h: nh + 8, draw(p, x, y) { p.rect(x, y, colW, nh, C.soft); note.forEach((ln, k) => textLineBox(layout, ln, 0, colW - 16, 8.2, 11.5, { color: C.grey, align: 'left' }).draw(p, x + 8, y + 7 + k * 11.5)); } });
          } else left.push({ h: 46, draw() {} });
          left.push(...paraBoxes(layout, [{ t: b.name, w: 600 }], { align: 'left', width: colW }));
          if (b.designation) left.push(...paraBoxes(layout, [{ t: b.designation, w: 400 }], { align: 'left', width: colW, size: 9.4, lead: 13.5 }));
          if (b.coa) left.push(...paraBoxes(layout, [{ t: 'Council of Architecture Reg. No. ' + b.coa, w: 400 }], { align: 'left', width: colW, size: 8.4, lead: 12, color: C.grey }));
          const right = [];
          if (b.accept) {
            right.push(...paraBoxes(layout, [{ t: b.accept.title || 'Accepted and agreed', w: 500 }], { align: 'left', width: colW }));
            right.push({ h: 14, draw() {} });
            for (const f of b.accept.fields) {
              const label = f.label + ':'; const val = f.value || '';
              const lf = layout.f(400); const lw = lf.measure(label, 9.6, 0);
              const vl = val ? layout.lines([{ t: val, w: 500 }], colW - lw - 6, 9.6) : [];
              const h = Math.max(22, 8 + vl.length * 13.5);
              right.push({ h, draw(p, x, y) {
                p.text(label, x, y + 14, lf, 9.6, C.grey, 0);
                if (val) vl.forEach((ln, k) => textLineBox(layout, ln, 0, colW - lw - 6, 9.6, 13.5, { align: 'left', color: C.body }).draw(p, x + lw + 6, y + 4 + k * 13.5));
                else p.line(x + lw + 6, y + 16, x + colW, y + 16, C.line, 0.6);
              } });
            }
          }
          const lh = left.reduce((a, c) => a + c.h, 0), rh = right.reduce((a, c) => a + c.h, 0);
          const before = b.before == null ? 18 : b.before;
          out.push({ h: before + Math.max(lh, rh), keepWithPrev: true, draw(p, x, y) {
            let yy = y + before; for (const c of left) { c.draw(p, x, yy); yy += c.h; }
            yy = y + before; for (const c of right) { c.draw(p, x + colW + 20, yy); yy += c.h; }
          } });
          break;
        }
        case 'gap': out.push({ h: b.h || 8, draw() {}, spacer: true }); break;
        case 'keep': { const inner = build(layout, b.blocks, ctx); out.push(groupBox(inner)); break; }
        default: break;
      }
    }
    return out;
  }

  /* ---------- pagination ---------- */
  function paginate(boxes, firstTop, nextTop, bottom) {
    const pages = []; let page = []; let y = firstTop; let top = firstTop;
    const avail = () => bottom - y;
    const newPage = () => { pages.push(page); page = []; top = nextTop; y = nextTop; };
    let i = 0;
    while (i < boxes.length) {
      const b = boxes[i];
      if (b.spacer && page.length === 0) { i++; continue; } // no spacer at page top
      if (b.h <= avail() || page.length === 0) {
        if (page.length === 0 && b.repeatHeader && !b.tableHeader) {
          const hb = b.repeatHeader.box; page.push({ box: hb, y }); y += hb.h;
        }
        page.push({ box: b, y }); y += b.h; i++;
        continue;
      }
      // does not fit: find a break point at or before i
      let j = page.length; // break before boxes[i]
      // walk back while the previous box forbids a break after it, or the current box must stay with
      // the previous one (a spacer between them carries the "keep" further back)
      let carry = false;
      while (j > 0) {
        const prev = page[j - 1].box; const curr = j < page.length ? page[j].box : boxes[i];
        const keep = !!(curr && (curr.keepWithPrev || (carry && curr.spacer)));
        const forbid = prev.noBreakAfter || prev.tableHeader || keep;
        carry = keep;
        if (!forbid) break;
        j--;
      }
      if (j === 0) { // cannot honour rules; force break at i
        newPage();
        continue;
      }
      const moved = page.splice(j);
      i -= moved.length;
      newPage();
    }
    if (page.length) pages.push(page);
    return pages;
  }

  /* ---------- painter ---------- */
  class Painter {
    constructor(doc, page) { this.doc = doc; this.page = page; this.ops = []; }
    text(t, x, y, font, size, color, tc) {
      if (!t) return; const P = root.PDFLib; const pg = this.page;
      const ops = [P.pushGraphicsState(), P.setFillingRgbColor(color[0] / 255, color[1] / 255, color[2] / 255), P.beginText(),
        P.setFontAndSize(font.name, size)];
      if (tc) ops.push(P.setCharacterSpacing(tc));
      ops.push(P.setTextMatrix(1, 0, 0, 1, x, H - y));
      ops.push(P.PDFOperator.of(P.PDFOperatorNames.ShowTextAdjusted, [font.tj(t, this.doc.context)]));
      ops.push(P.endText(), P.popGraphicsState());
      pg.pushOperators(...ops);
    }
    line(x1, y1, x2, y2, color, w) { this.page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: w, color: rgbOf(color) }); }
    rect(x, y, w, h, color) { this.page.drawRectangle({ x, y: H - y - h, width: w, height: h, color: rgbOf(color) }); }
    strokeRect(x, y, w, h, color, bw) { this.page.drawRectangle({ x, y: H - y - h, width: w, height: h, borderColor: rgbOf(color), borderWidth: bw }); }
  }

  const ICONS = {
    phone: 'M3 1.5 L5.5 1.5 L6.6 4.4 L5.2 5.4 C5.8 6.8 7.2 8.2 8.6 8.8 L9.6 7.4 L12.5 8.5 L12.5 11 C12.5 11.8 11.8 12.5 11 12.5 C5.8 12.2 1.8 8.2 1.5 3 C1.5 2.2 2.2 1.5 3 1.5 Z',
    mail: 'M1.5 3 L12.5 3 L12.5 11 L1.5 11 Z M1.5 3 L7 7.4 L12.5 3',
    pin: 'M7 13 C7 13 2.5 8.6 2.5 5.6 C2.5 3.1 4.5 1.2 7 1.2 C9.5 1.2 11.5 3.1 11.5 5.6 C11.5 8.6 7 13 7 13 Z M7 4 A1.6 1.6 0 1 0 7.01 4 Z',
  };

  async function render(doc, assets) {
    const P = root.PDFLib;
    const pdf = await P.PDFDocument.create();
    pdf.setTitle(doc.pdfTitle || doc.title || 'Studio Adrah'); pdf.setAuthor('Studio Adrah'); pdf.setCreator('Studio Adrah Documents');
    pdf.setProducer('Studio Adrah Documents'); pdf.setCreationDate(doc.created || new Date()); pdf.setModificationDate(doc.created || new Date());
    const fonts = {}; for (const w of [400, 500, 600]) fonts[w] = new EFont(w, assets.metrics[w], assets.fonts[w]);
    const layout = new Layout(fonts);
    const logo = await pdf.embedPng(assets.logo);
    const wm = assets.watermark ? await pdf.embedPng(assets.watermark) : null;

    const boxes = build(layout, doc.blocks, {});
    const pages = paginate(boxes, M.top, M.top - 6, H - M.bottom);
    const firm = doc.firm || {};
    const total = pages.length;

    pages.forEach((items, idx) => {
      const page = pdf.addPage([W, H]);
      const p = new Painter(pdf, page);
      if (wm) { const ww = 300, wh = ww * wm.height / wm.width; page.drawImage(wm, { x: (W - ww) / 2, y: (H - wh) / 2 - 10, width: ww, height: wh }); }
      // header: logo + tagline
      const lw = 112, lh = lw * logo.height / logo.width; const ly = 34;
      page.drawImage(logo, { x: M.l, y: H - ly - lh, width: lw, height: lh });
      const tag = 'ARCHITECTURE | INTERIORS'; const tsz = 5.6; const nat = fonts[500].measure(tag, tsz, 0);
      const tcs = Math.max(0, (lw - nat) / (tag.length - 1));
      p.text(tag, M.l, ly + lh + 11, fonts[500], tsz, C.grey, tcs);
      // contact block
      const cx = 378, tx = cx + 13, cw = W - M.r - tx; let cy = 40;
      const contact = [['phone', firm.phone], ['mail', firm.email], ['pin', firm.address]].filter(c => c[1]);
      for (const [ic, val] of contact) {
        page.drawSvgPath(ICONS[ic], { x: cx, y: H - cy + 1.5, scale: 0.62, borderColor: rgbOf(C.ink), borderWidth: 1.1, color: ic === 'phone' ? rgbOf(C.ink) : undefined });
        const ls = layout.lines([{ t: ic === 'mail' ? val : String(val).toUpperCase(), w: 500 }], cw, 7.2);
        ls.forEach((ln, k) => textLineBox(layout, ln, 0, cw, 7.2, 10, { align: 'left', color: C.ink }).draw(p, tx, cy - 7.2 + k * 10));
        cy += ls.length * 10 + 5;
      }
      // rule + ref/date
      const ry = 118;
      p.line(M.l, ry, W - M.r, ry, C.ink, 0.6);
      const refText = doc.ref ? 'Ref: ' + doc.ref : 'Ref: assigned on issue (preview)';
      if (idx === 0) {
        p.text(layout.clean(refText, 500), M.l, ry + 16, fonts[500], 8.6, doc.ref ? C.ink : C.grey, 0);
        const dt = doc.dateText || ''; const dw = fonts[500].measure(dt, 8.6, 0);
        p.text(dt, W - M.r - dw, ry + 16, fonts[500], 8.6, C.ink, 0);
      } else {
        p.text(layout.clean(refText + ' (continued)', 400), M.l, ry + 14, fonts[400], 7.8, C.grey, 0);
      }
      // footer
      const fy = H - 44;
      p.line(M.l, fy, W - M.r, fy, C.line, 0.5);
      const foot = layout.clean(doc.footer || '', 400);
      p.text(foot, M.l, fy + 14, fonts[400], 6.8, C.grey, 0);
      const pg = 'Page ' + (idx + 1) + ' of ' + total; const pw = fonts[400].measure(pg, 6.8, 0);
      p.text(pg, W - M.r - pw, fy + 14, fonts[400], 6.8, C.grey, 0);
      // content
      for (const it of items) it.box.draw(p, M.l, it.y);
    });
    // embed fonts and attach to pages
    const refs = {}; for (const w of [400, 500, 600]) refs[w] = fonts[w].embed(pdf);
    for (const pg of pdf.getPages()) for (const w of [400, 500, 600]) pg.node.setFontDictionary(P.PDFName.of('F' + w), refs[w]);
    const bytes = await pdf.save({ useObjectStreams: true });
    return { bytes, pages: total, missing: [...layout.missing] };
  }

  const api = { render, W, H, CW, _internal: { Layout, EFont, paginate, build, runsOf } };
  root.PdfEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
