// Builds SLK-Operations-Hub-Capabilities.pptx from content.mjs, with the same pages as the PDF.
// pptxgenjs is not a project dependency: install it anywhere and point PPTXGENJS at it, for example
//   npm i --prefix <folder> pptxgenjs@3
//   PPTXGENJS=<folder>/node_modules/pptxgenjs node docs/capabilities/source/build-pptx.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { meta, groups, overview, flow, pages } from './content.mjs';
import { flowGeometry } from './build-html.mjs';

const require = createRequire(import.meta.url);
const PptxGenJS = require(process.env.PPTXGENJS || 'pptxgenjs');
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const logo = 'image/png;base64,' + readFileSync(join(root, 'public', 'brand', 'nesr-dark-320.png')).toString('base64');

const FONT = 'Segoe UI';
const INK = '0F172A', MUTED = '475569', RULE = 'CBD5E1', OLIVE = '465000', STRIP = 'F7F9E3', STRIPEDGE = 'D9E08A';
const W = 13.333, L = 0.458, R = W - 0.458, CW = R - L;
const total = pages.length + 2;

const pres = new PptxGenJS();
pres.layout = 'LAYOUT_WIDE';
pres.title = meta.docTitle;
pres.company = 'NESR';

function frame(slide, n) {
  slide.background = { color: 'FFFFFF' };
  slide.addImage({ data: logo, x: R - 0.547, y: 0.27, w: 0.547, h: 0.417 });
  slide.addShape(pres.shapes.LINE, { x: L, y: 7.14, w: CW, h: 0, line: { color: 'E2E8F0', width: 0.75 } });
  slide.addText(meta.footer, { x: L, y: 7.17, w: 8, h: 0.22, fontFace: FONT, fontSize: 8, color: '64748B', margin: 0 });
  slide.addText(`${n} / ${total}`, { x: R - 2, y: 7.17, w: 2, h: 0.22, fontFace: FONT, fontSize: 8, color: '64748B', align: 'right', margin: 0 });
}

function header(slide, badge, title, kicker, color) {
  slide.addShape(pres.shapes.OVAL, { x: L, y: 0.31, w: 0.6, h: 0.6, fill: { color }, line: { color } });
  slide.addText(badge, { x: L, y: 0.31, w: 0.6, h: 0.6, fontFace: FONT, fontSize: badge.length > 1 ? 16 : 18, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0 });
  slide.addText(title, { x: 1.23, y: 0.28, w: 10.5, h: 0.48, fontFace: FONT, fontSize: 24, bold: true, color, margin: 0, valign: 'middle' });
  slide.addText(kicker, { x: 1.23, y: 0.76, w: 10.8, h: 0.22, fontFace: FONT, fontSize: 8.5, color: MUTED, charSpacing: 1.5, margin: 0 });
}

const bullets = (items, size) => items.map((t) => ({ text: t, options: { bullet: { indent: 12 }, paraSpaceAfter: 5, breakLine: true } }));

function strip(slide, y, h, cells) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: L, y, w: CW, h, fill: { color: STRIP }, line: { color: STRIPEDGE, width: 0.75 }, rectRadius: 0.08 });
  const cw = CW / cells.length;
  cells.forEach((c, i) => {
    slide.addText([
      { text: c.t, options: { bold: true, color: OLIVE, fontSize: 9.5, breakLine: true } },
      { text: c.d, options: { color: '1E293B', fontSize: 9 } },
    ], { x: L + i * cw + 0.1, y: y + 0.05, w: cw - 0.2, h: h - 0.1, fontFace: FONT, valign: 'top', margin: 2 });
  });
}

// Slide 1: overview
{
  const s = pres.addSlide();
  frame(s, 1);
  const o = overview;
  s.addText(o.title, { x: L, y: 0.3, w: 9, h: 0.5, fontFace: FONT, fontSize: 26, bold: true, color: INK, margin: 0 });
  s.addText([
    { text: o.subtitle + ' ', options: { color: MUTED } },
    ...o.thread.flatMap((t, i) => [
      { text: t, options: { bold: true, color: OLIVE } },
      ...(i < o.thread.length - 1 ? [{ text: '  →  ', options: { color: '94A3B8' } }] : []),
    ]),
  ], { x: L, y: 0.8, w: 11.5, h: 0.3, fontFace: FONT, fontSize: 12, margin: 0 });

  const cardW = (CW - 2 * 1.146) / 3, cardY = 1.4, cardH = 2.79, gap = 1.146;
  // return line over the cards
  const ax = L + cardW / 2, cx = L + 2 * (cardW + gap) + cardW / 2;
  s.addShape(pres.shapes.LINE, { x: ax, y: 1.17, w: 0, h: 0.23, line: { color: MUTED, width: 1.25, endArrowType: 'triangle' } });
  s.addShape(pres.shapes.LINE, { x: ax, y: 1.17, w: cx - ax, h: 0, line: { color: MUTED, width: 1.25 } });
  s.addShape(pres.shapes.LINE, { x: cx, y: 1.17, w: 0, h: 0.23, line: { color: MUTED, width: 1.25 } });
  s.addText(o.topArrow, { x: ax + 1.2, y: 1.06, w: cx - ax - 2.4, h: 0.22, fontFace: FONT, fontSize: 8.5, color: '334155', align: 'center', fill: { color: 'FFFFFF' }, margin: 0 });

  o.cards.forEach((c, i) => {
    const x = L + i * (cardW + gap);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: cardY, w: cardW, h: cardH, fill: { color: 'FFFFFF' }, line: { color: RULE, width: 0.75 }, rectRadius: 0.1 });
    s.addShape(pres.shapes.RECTANGLE, { x, y: cardY, w: cardW, h: 0.77, fill: { color: c.color }, line: { color: c.color } });
    s.addShape(pres.shapes.OVAL, { x: x + 0.17, y: cardY + 0.155, w: 0.46, h: 0.46, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    s.addText(c.letter, { x: x + 0.17, y: cardY + 0.155, w: 0.46, h: 0.46, fontFace: FONT, fontSize: 16, bold: true, color: c.color, align: 'center', valign: 'middle', margin: 0 });
    s.addText([
      { text: c.title, options: { bold: true, fontSize: 13, breakLine: true } },
      { text: c.kicker, options: { fontSize: 7.5, charSpacing: 1 } },
    ], { x: x + 0.75, y: cardY + 0.05, w: cardW - 0.85, h: 0.67, fontFace: FONT, color: 'FFFFFF', valign: 'middle', margin: 0 });
    s.addText([
      { text: c.lede, options: { italic: true, color: MUTED, fontSize: 10.5, breakLine: true, paraSpaceAfter: 4 } },
      ...c.bullets.map((b) => ({ text: b, options: { bullet: { indent: 11 }, fontSize: 10, color: INK, breakLine: true, paraSpaceAfter: 2 } })),
    ], { x: x + 0.1, y: cardY + 0.85, w: cardW - 0.2, h: cardH - 0.95, fontFace: FONT, valign: 'top', margin: 3 });
    // down arrow to D
    s.addShape(pres.shapes.LINE, { x: x + cardW / 2, y: cardY + cardH + 0.03, w: 0, h: 0.22, line: { color: '15803D', width: 1.25, endArrowType: 'triangle' } });
  });
  [0, 1].forEach((i) => {
    const x = L + cardW + i * (cardW + gap);
    const a = o.arrows[i], b = o.arrowsBack[i];
    s.addText(`${a.top} ${a.bottom}`, { x: x + 0.05, y: cardY + 0.55, w: gap - 0.1, h: 0.55, fontFace: FONT, fontSize: 8, color: '334155', align: 'center', valign: 'bottom', margin: 0 });
    s.addShape(pres.shapes.LINE, { x: x + 0.2, y: cardY + 1.2, w: gap - 0.4, h: 0, line: { color: '1D4ED8', width: 1.5, endArrowType: 'triangle' } });
    s.addShape(pres.shapes.LINE, { x: x + 0.2, y: cardY + 1.45, w: gap - 0.4, h: 0, line: { color: OLIVE, width: 1.5, beginArrowType: 'triangle' } });
    s.addText(b.text, { x: x + 0.05, y: cardY + 1.55, w: gap - 0.1, h: 0.55, fontFace: FONT, fontSize: 8, color: '334155', align: 'center', valign: 'top', margin: 0 });
  });
  const dY = cardY + cardH + 0.27;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: L, y: dY, w: CW, h: 0.7, fill: { color: '15803D' }, line: { color: '15803D' }, rectRadius: 0.1 });
  s.addShape(pres.shapes.OVAL, { x: L + 0.19, y: dY + 0.12, w: 0.46, h: 0.46, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
  s.addText(o.d.letter, { x: L + 0.19, y: dY + 0.12, w: 0.46, h: 0.46, fontFace: FONT, fontSize: 16, bold: true, color: '15803D', align: 'center', valign: 'middle', margin: 0 });
  s.addText([
    { text: o.d.title, options: { bold: true, fontSize: 13 } },
    { text: `   — ${o.d.kicker}`, options: { fontSize: 10, breakLine: true } },
    { text: o.d.text, options: { fontSize: 9.5 } },
  ], { x: L + 0.8, y: dY + 0.04, w: CW - 1, h: 0.62, fontFace: FONT, color: 'FFFFFF', valign: 'middle', margin: 0 });

  const sY = dY + 0.82, sW = (CW - 0.19) * 3 / 4.25;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: L, y: sY, w: sW, h: 0.55, fill: { color: 'F1F5F9' }, line: { color: RULE, width: 0.75 }, rectRadius: 0.08 });
  s.addText([{ text: o.strip.label + '   ', options: { bold: true, color: MUTED } }, { text: o.strip.text, options: { color: '334155' } }],
    { x: L + 0.1, y: sY, w: sW - 0.2, h: 0.55, fontFace: FONT, fontSize: 9, valign: 'middle', margin: 2 });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: L + sW + 0.19, y: sY, w: CW - sW - 0.19, h: 0.55, fill: { color: 'FFFFFF' }, line: { color: '94A3B8', width: 0.75, dashType: 'dash' }, rectRadius: 0.08 });
  s.addText([{ text: o.side.label + '   ', options: { bold: true, color: MUTED } }, { text: o.side.text, options: { color: '334155' } }],
    { x: L + sW + 0.29, y: sY, w: CW - sW - 0.39, h: 0.55, fontFace: FONT, fontSize: 9, valign: 'middle', margin: 2 });
  strip(s, sY + 0.68, 0.72, o.measures);
}

// Slide 2: flow
{
  const s = pres.addSlide();
  frame(s, 2);
  header(s, '→', flow.title, flow.kicker, INK);
  const g = flowGeometry();
  flow.lanes.forEach((l, i) => {
    const y = g.top + i * g.laneH;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: g.left, y, w: g.width, h: g.laneH - 0.04, fill: { color: l.fill }, line: { color: l.fill }, rectRadius: 0.08 });
    s.addText([{ text: l.name, options: { bold: true, fontSize: 10.5, color: INK, breakLine: true } }, { text: l.sub, options: { fontSize: 8, color: MUTED } }],
      { x: g.left + 0.1, y, w: g.labelW - 0.1, h: g.laneH - 0.04, fontFace: FONT, valign: 'middle', margin: 2 });
  });
  g.segs.forEach((seg) => {
    seg.pts.slice(1).forEach((p, i) => {
      const a = seg.pts[i];
      const last = i === seg.pts.length - 2;
      const x = Math.min(a[0], p[0]), y = Math.min(a[1], p[1]);
      const flipH = p[0] < a[0], flipV = p[1] < a[1];
      s.addShape(pres.shapes.LINE, { x, y, w: Math.abs(p[0] - a[0]), h: Math.abs(p[1] - a[1]), flipH, flipV,
        line: { color: MUTED, width: 1.25, ...(last ? { endArrowType: 'triangle' } : {}) } });
    });
    if (seg.label) {
      const [p0, p1] = seg.pts;
      const vertical = p0[0] === p1[0];
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      s.addText(seg.label, vertical
        ? { x: mx + 0.05, y: my - 0.1, w: 1.0, h: 0.2, fontFace: FONT, fontSize: 8, italic: true, color: '1E293B', margin: 0 }
        : { x: mx - 0.6, y: my - 0.24, w: 1.2, h: 0.2, fontFace: FONT, fontSize: 8, italic: true, color: '1E293B', align: 'center', margin: 0 });
    }
  });
  Object.values(flow.nodes).forEach(([lane, col, t, sub]) => {
    const b = g.box(lane, col);
    const stroke = lane === 4 ? '1D4ED8' : lane === 3 ? OLIVE : lane === 1 ? '7F1D1D' : '334155';
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: b.x, y: b.y, w: b.w, h: b.h, fill: { color: 'FFFFFF' }, line: { color: stroke, width: 1 }, rectRadius: 0.06 });
    s.addText([{ text: t, options: { bold: true, fontSize: 9.5, color: INK, breakLine: true } }, { text: sub, options: { fontSize: 7.5, color: MUTED } }],
      { x: b.x, y: b.y, w: b.w, h: b.h, fontFace: FONT, align: 'center', valign: 'middle', margin: 1 });
  });
  s.addText(flow.note, { x: L, y: g.top + 5 * g.laneH + 0.06, w: CW, h: 0.45, fontFace: FONT, fontSize: 9, color: '334155', valign: 'top', margin: 0 });
}

// Area slides
const colTop = 1.42, colH = 4.35, colBodyTop = colTop + 0.42;
const fr = (CW - 2 * 0.3125) / 3.3, colWs = [fr, 0.3125, fr * 1.3, 0.3125, fr];
const colXs = colWs.reduce((acc, w, i) => (acc.push(i ? acc[i - 1] + colWs[i - 1] : L), acc), []);

pages.forEach((p, i) => {
  const s = pres.addSlide();
  const color = groups[p.group].color;
  frame(s, i + 3);
  header(s, p.badge, p.title, p.kicker, color);
  s.addText(p.lede, { x: L, y: 1.02, w: 12.0, h: 0.34, fontFace: FONT, fontSize: 11, italic: true, color: '1E293B', margin: 0, valign: 'middle' });
  const cols = [['INPUTS', p.inputs, false], null, ['WHAT IT DOES', p.does, true], null, ['OUTPUTS · FEEDS', p.outputs, false]];
  cols.forEach((c, k) => {
    const x = colXs[k], w = colWs[k];
    if (!c) {
      s.addText('→', { x, y: colTop, w, h: colH, fontFace: FONT, fontSize: 16, bold: true, color, align: 'center', valign: 'middle', margin: 0 });
      return;
    }
    const [label, items, mid] = c;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: colTop, w, h: colH, fill: { color: 'FFFFFF' }, line: { color: mid ? color : RULE, width: mid ? 1.25 : 0.75 }, rectRadius: 0.08 });
    s.addShape(pres.shapes.RECTANGLE, { x: x + 0.01, y: colTop + 0.01, w: w - 0.02, h: 0.38, fill: { color: mid ? color : 'F1F5F9' }, line: { color: mid ? color : 'F1F5F9' } });
    s.addText(label, { x: x + 0.15, y: colTop, w: w - 0.3, h: 0.4, fontFace: FONT, fontSize: 9, bold: true, charSpacing: 2.5, color: mid ? 'FFFFFF' : '334155', valign: 'middle', margin: 0 });
    s.addText(bullets(items), { x: x + 0.08, y: colBodyTop, w: w - 0.18, h: colH - 0.5, fontFace: FONT, fontSize: 10.5, color: INK, valign: 'top', margin: 4, lineSpacingMultiple: 1.05 });
  });
  strip(s, colTop + colH + 0.15, 0.74, p.rules);
});

const out = join(here, '..', 'SLK-Operations-Hub-Capabilities.pptx');
await pres.writeFile({ fileName: out });
console.log('wrote', out);
