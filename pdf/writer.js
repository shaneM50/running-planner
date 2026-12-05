'use strict';
/*
 * A small PDF writer with no dependencies.
 *
 * Supports what the exports need: pages, text in Helvetica (regular and
 * bold), filled rectangles, circles and lines, text measurement and word
 * wrapping. Text uses the standard WinAnsi encoding, which covers English
 * and Western European languages (accents, ñ, ß, curly quotes, dashes,
 * ×, •, €). Anything outside it is simplified (é → e) or replaced with "?".
 *
 * Coordinates are in points (1/72 inch) measured from the TOP-LEFT of the
 * page, which is easier for laying out documents; they're flipped to PDF's
 * bottom-left origin when written.
 */
const zlib = require('node:zlib');
const METRICS = require('./metrics');

const FONTS = { regular: 'Helvetica', bold: 'Helvetica-Bold' };
const FONT_KEYS = { regular: 'F1', bold: 'F2' };

// Unicode characters that WinAnsi stores in the 0x80–0x9F range.
const WIN_ANSI_EXTRA = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86,
  0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
// Readable stand-ins for common characters WinAnsi lacks.
const SUBSTITUTES = { '\u2212': '-', '\u2192': '->', '\u2190': '<-', '\u2264': '<=', '\u2265': '>=', '\u2009': ' ', '\u202f': ' ', '\u2011': '-' };

/** Convert a JS string to WinAnsi bytes. */
function encode(str) {
  const out = [];
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) { out.push(code); continue; }
    if (WIN_ANSI_EXTRA[code]) { out.push(WIN_ANSI_EXTRA[code]); continue; }
    if (code === 0x0a || code === 0x09) { out.push(0x20); continue; }
    if (SUBSTITUTES[ch]) { for (const c of SUBSTITUTES[ch]) out.push(c.charCodeAt(0)); continue; }
    // Strip accents from characters outside Latin-1 (e.g. ő → o).
    const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    const b = base.length ? base.codePointAt(0) : 0;
    if (base.length === 1 && b >= 0x20 && b <= 0x7e) out.push(b);
    else if (code >= 0xfe00 && code <= 0xfe0f) continue; // variation selectors
    else out.push(0x3f); // ?
  }
  return out;
}

/** Width of a string in points. */
function measure(str, size, weight = 'regular') {
  const w = METRICS[FONTS[weight]];
  let total = 0;
  for (const b of encode(str)) total += w[b];
  return (total * size) / 1000;
}

/** Break text into lines no wider than maxWidth. Long words are split. */
function wrap(str, maxWidth, size, weight = 'regular') {
  const lines = [];
  for (const para of String(str).split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (let word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (measure(candidate, size, weight) <= maxWidth) { line = candidate; continue; }
      if (line) lines.push(line);
      // A single word wider than the line: split it by characters.
      while (measure(word, size, weight) > maxWidth) {
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut), size, weight) > maxWidth) cut--;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

/** Shorten text with an ellipsis so it fits in maxWidth. */
function truncate(str, maxWidth, size, weight = 'regular') {
  str = String(str);
  if (measure(str, size, weight) <= maxWidth) return str;
  let s = str;
  while (s.length && measure(s + '…', size, weight) > maxWidth) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error('Bad colour ' + hex);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => +(v / 255).toFixed(4));
}
const num = (v) => (Math.round(v * 100) / 100).toString();
const pdfString = (str) => {
  const bytes = encode(str);
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else s += String.fromCharCode(b);
  }
  return s + ')';
};

class Page {
  constructor(width, height) { this.width = width; this.height = height; this.ops = []; }
  _y(y) { return this.height - y; }

  /** Draw text with its top-left corner at (x, y). */
  text(x, y, str, { size = 10, weight = 'regular', color = '#000000', align = 'left', width } = {}) {
    let tx = x;
    if (align !== 'left') {
      const w = measure(str, size, weight);
      tx = align === 'right' ? x + (width ?? 0) - w : x + ((width ?? 0) - w) / 2;
    }
    const [r, g, b] = hexToRgb(color);
    // Baseline sits ~0.8 of the font size below the top of the line.
    this.ops.push(`BT /${FONT_KEYS[weight]} ${num(size)} Tf ${r} ${g} ${b} rg ${num(tx)} ${num(this._y(y + size * 0.8))} Td ${pdfString(str)} Tj ET`);
  }

  rect(x, y, w, h, { fill, stroke, lineWidth = 0.5 } = {}) {
    const parts = ['q'];
    if (fill) parts.push(hexToRgb(fill).join(' ') + ' rg');
    if (stroke) parts.push(hexToRgb(stroke).join(' ') + ' RG', num(lineWidth) + ' w');
    parts.push(`${num(x)} ${num(this._y(y + h))} ${num(w)} ${num(h)} re`, fill && stroke ? 'B' : fill ? 'f' : 'S', 'Q');
    this.ops.push(parts.join(' '));
  }

  line(x1, y1, x2, y2, { color = '#000000', width = 0.5, dash } = {}) {
    this.ops.push(`q ${hexToRgb(color).join(' ')} RG ${num(width)} w ${dash ? `[${dash.join(' ')}] 0 d ` : ''}${num(x1)} ${num(this._y(y1))} m ${num(x2)} ${num(this._y(y2))} l S Q`);
  }

  circle(cx, cy, r, { fill = '#000000' } = {}) {
    // Four Bézier curves approximate a circle.
    const k = 0.5523 * r, y = this._y(cy);
    this.ops.push(`q ${hexToRgb(fill).join(' ')} rg ${num(cx + r)} ${num(y)} m ` +
      `${num(cx + r)} ${num(y + k)} ${num(cx + k)} ${num(y + r)} ${num(cx)} ${num(y + r)} c ` +
      `${num(cx - k)} ${num(y + r)} ${num(cx - r)} ${num(y + k)} ${num(cx - r)} ${num(y)} c ` +
      `${num(cx - r)} ${num(y - k)} ${num(cx - k)} ${num(y - r)} ${num(cx)} ${num(y - r)} c ` +
      `${num(cx + k)} ${num(y - r)} ${num(cx + r)} ${num(y - k)} ${num(cx + r)} ${num(y)} c f Q`);
  }
}

class PdfDocument {
  /** Sizes in points. A4 portrait is 595 × 842. */
  constructor({ width = 595.28, height = 841.89, title = '', author = '' } = {}) {
    this.width = width; this.height = height; this.title = title; this.author = author;
    this.pages = [];
  }

  addPage() { const p = new Page(this.width, this.height); this.pages.push(p); return p; }

  /** Serialise to a Buffer containing a complete PDF file. */
  toBuffer({ compress = true, now = new Date() } = {}) {
    const objects = []; // index i holds object number i + 1
    const add = (body) => { objects.push(body); return objects.length; };
    const reserve = () => { objects.push(null); return objects.length; };

    const catalogId = reserve();
    const pagesId = reserve();
    const f1 = add(Buffer.from(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS.regular} /Encoding /WinAnsiEncoding >>`));
    const f2 = add(Buffer.from(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS.bold} /Encoding /WinAnsiEncoding >>`));
    const pageIds = [];
    for (const page of this.pages) {
      let data = Buffer.from(page.ops.join('\n'), 'latin1');
      let filter = '';
      if (compress) { data = zlib.deflateSync(data); filter = ' /Filter /FlateDecode'; }
      const contentId = add(Buffer.concat([Buffer.from(`<< /Length ${data.length}${filter} >>\nstream\n`), data, Buffer.from('\nendstream')]));
      pageIds.push(add(Buffer.from(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] ` +
        `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`)));
    }
    objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`);
    const d = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const infoId = add(Buffer.from(`<< /Title ${pdfString(this.title)} /Author ${pdfString(this.author)} /Producer (Running training planner) /CreationDate (D:${d}Z) >>`));

    const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = chunks[0].length;
    const offsets = [];
    objects.forEach((body, i) => {
      offsets.push(offset);
      const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
      chunks.push(chunk);
      offset += chunk.length;
    });
    const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
    for (const o of offsets) xref.push(String(o).padStart(10, '0') + ' 00000 n ');
    chunks.push(Buffer.from(xref.join('\n') + '\n' +
      `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
    return Buffer.concat(chunks);
  }
}

module.exports = { PdfDocument, encode, measure, wrap, truncate };
