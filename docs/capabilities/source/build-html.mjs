// Builds capabilities.html (16:9 pages) from content.mjs. Print it to PDF with Chrome or Edge:
//   node docs/capabilities/source/build-html.mjs
//   chrome --headless=new --no-pdf-header-footer --print-to-pdf=docs/capabilities/SLK-Operations-Hub-Capabilities.pdf docs/capabilities/source/capabilities.html
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { meta, groups, overview, flow, pages } from './content.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const logo = 'data:image/png;base64,' + readFileSync(join(root, 'public', 'brand', 'nesr-dark-320.png')).toString('base64');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ul = (items) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
const total = pages.length + 2;
const foot = (n) => `<footer><span>${esc(meta.footer)}</span><span>${n} / ${total}</span></footer>`;

const css = `
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 1280px; height: 720px; position: relative; overflow: hidden; page-break-after: always; break-after: page; padding: 30px 44px 0; background: #fff; }
@media screen { body:has(.page:target) .page:not(:target) { display: none; } }
.page:last-child { page-break-after: auto; break-after: auto; }
.logo { position: absolute; top: 26px; right: 44px; height: 40px; }
footer { position: absolute; left: 44px; right: 44px; bottom: 14px; display: flex; justify-content: space-between; font-size: 10.5px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 6px; }
.head { display: flex; align-items: center; gap: 16px; }
.badge { width: 58px; height: 58px; border-radius: 50%; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 24px; flex: none; }
h1 { margin: 0; font-size: 31px; font-weight: 800; line-height: 1.1; }
.kicker { font-size: 11.5px; letter-spacing: .22em; color: #475569; margin-top: 5px; text-transform: uppercase; }
.lede { font-style: italic; font-size: 15px; color: #1e293b; margin: 14px 0 14px; line-height: 1.35; max-width: 1150px; }
.cols { display: grid; grid-template-columns: 1fr 30px 1.3fr 30px 1fr; height: 418px; }
.col { border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 1px 2px rgba(15,23,42,.06); }
.col h2 { margin: 0; font-size: 12px; letter-spacing: .2em; padding: 11px 16px; background: #f1f5f9; color: #334155; font-weight: 700; }
.col.mid { border-width: 1.5px; }
.col.mid h2 { color: #fff; }
.col ul { margin: 0; padding: 10px 16px 10px 30px; font-size: 14px; line-height: 1.38; }
.col li { margin: 0 0 7px; }
.col li::marker { color: #64748b; }
.arrow { display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 700; }
.rules { margin-top: 14px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; background: #f7f9e3; border: 1px solid #d9e08a; border-radius: 8px; padding: 10px 6px; }
.rules div { padding: 0 14px; font-size: 12px; line-height: 1.3; color: #1e293b; }
.rules b { display: block; color: #465000; font-size: 12.5px; margin-bottom: 2px; }
.group { position: absolute; top: 72px; right: 44px; font-size: 10.5px; letter-spacing: .18em; color: #64748b; text-transform: uppercase; }

/* overview */
.ov h1 { font-size: 34px; }
.ov .sub { font-size: 16px; color: #475569; margin-top: 4px; }
.ov .sub b { color: #465000; }
.ov .sub i { font-style: normal; color: #94a3b8; padding: 0 6px; }
.topline { position: relative; height: 34px; margin-top: 8px; font-size: 11.5px; color: #334155; text-align: center; }
.topline .ln { position: absolute; left: 190px; right: 190px; top: 8px; height: 26px; border: 1.5px solid #475569; border-bottom: 0; }
.topline .tx { position: relative; top: 0; background: #fff; display: inline-block; padding: 0 10px; }
.cards { display: grid; grid-template-columns: 1fr 110px 1fr 110px 1fr; height: 268px; }
.card { border: 1px solid #cbd5e1; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 1px 3px rgba(15,23,42,.08); }
.card .ch { color: #fff; padding: 12px 16px; display: flex; gap: 12px; align-items: center; height: 74px; }
.card .cl { width: 44px; height: 44px; border-radius: 50%; background: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 21px; flex: none; }
.card .ct { font-weight: 700; font-size: 17px; line-height: 1.15; }
.card .ck { font-size: 9.5px; letter-spacing: .12em; opacity: .9; margin-top: 3px; }
.card .cb { padding: 10px 16px; font-size: 13px; }
.card .cb i { color: #475569; display: block; margin-bottom: 6px; font-size: 13.5px; }
.card ul { margin: 0; padding-left: 18px; line-height: 1.45; }
.flowarr { display: flex; flex-direction: column; justify-content: center; align-items: center; font-size: 10.5px; color: #334155; text-align: center; gap: 4px; line-height: 1.2; }
.flowarr .a { font-size: 20px; color: #1d4ed8; line-height: 1; }
.flowarr .b { font-size: 20px; color: #465000; line-height: 1; }
.downs { display: grid; grid-template-columns: 1fr 110px 1fr 110px 1fr; height: 26px; }
.downs div { text-align: center; color: #15803d; font-size: 18px; line-height: 26px; }
.dbar { background: #15803d; color: #fff; border-radius: 10px; padding: 12px 18px; display: flex; gap: 16px; align-items: center; }
.dbar .cl { width: 44px; height: 44px; border-radius: 50%; background: #fff; color: #15803d; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 21px; flex: none; }
.dbar .t { font-weight: 700; font-size: 17px; }
.dbar .t span { font-weight: 400; font-size: 13px; opacity: .9; margin-left: 8px; }
.dbar .x { font-size: 12.5px; margin-top: 3px; }
.strips { display: grid; grid-template-columns: 3fr 1.25fr; gap: 18px; margin-top: 12px; }
.strip { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 9px 14px; font-size: 12px; color: #334155; line-height: 1.35; }
.strip b { color: #475569; letter-spacing: .06em; }
.strip.dash { background: #fff; border-style: dashed; }
.measures { display: grid; grid-template-columns: repeat(5, 1fr); background: #f7f9e3; border: 1px solid #d9e08a; border-radius: 8px; padding: 9px 4px; margin-top: 12px; }
.measures div { padding: 0 12px; font-size: 11.5px; line-height: 1.3; }
.measures b { display: block; color: #465000; font-size: 12.5px; margin-bottom: 2px; }

/* flow */
.flowsvg text { font-family: 'Segoe UI', Inter, Arial, sans-serif; }
.note { font-size: 12px; color: #334155; margin-top: 6px; line-height: 1.35; }
`;

function areaPage(p, n) {
  const color = '#' + groups[p.group].color;
  return `<section class="page" id="p${n}">
  <img class="logo" src="${logo}" alt="NESR">
  <div class="head"><div class="badge" style="background:${color}">${esc(p.badge)}</div>
    <div><h1 style="color:${color}">${esc(p.title)}</h1><div class="kicker">${esc(p.kicker)}</div></div></div>
  <div class="lede">${esc(p.lede)}</div>
  <div class="cols">
    <div class="col"><h2>INPUTS</h2>${ul(p.inputs)}</div>
    <div class="arrow" style="color:${color}">→</div>
    <div class="col mid" style="border-color:${color}"><h2 style="background:${color}">WHAT IT DOES</h2>${ul(p.does)}</div>
    <div class="arrow" style="color:${color}">→</div>
    <div class="col"><h2>OUTPUTS · FEEDS</h2>${ul(p.outputs)}</div>
  </div>
  <div class="rules">${p.rules.map((r) => `<div><b>${esc(r.t)}</b>${esc(r.d)}</div>`).join('')}</div>
  ${foot(n)}
</section>`;
}

function overviewPage() {
  const o = overview;
  const card = (c) => `<div class="card"><div class="ch" style="background:#${c.color}"><div class="cl" style="color:#${c.color}">${c.letter}</div>
    <div><div class="ct">${esc(c.title)}</div><div class="ck">${esc(c.kicker)}</div></div></div>
    <div class="cb"><i>${esc(c.lede)}</i>${ul(c.bullets)}</div></div>`;
  const arr = (a, b) => `<div class="flowarr"><div>${esc(a.top)}<br>${esc(a.bottom)}</div><div class="a">⟶</div><div class="b">⟵</div><div>${esc(b.text)}</div></div>`;
  return `<section class="page ov" id="p1">
  <img class="logo" src="${logo}" alt="NESR">
  <h1>${esc(o.title)}</h1>
  <div class="sub">${esc(o.subtitle)} ${o.thread.map((t) => `<b>${esc(t)}</b>`).join('<i>→</i>')}</div>
  <div class="topline"><div class="ln"></div><div class="tx">${esc(o.topArrow)}</div></div>
  <div class="cards">${card(o.cards[0])}${arr(o.arrows[0], o.arrowsBack[0])}${card(o.cards[1])}${arr(o.arrows[1], o.arrowsBack[1])}${card(o.cards[2])}</div>
  <div class="downs"><div>↓</div><div></div><div>↓</div><div></div><div>↓</div></div>
  <div class="dbar"><div class="cl">${o.d.letter}</div><div><div class="t">${esc(o.d.title)}<span>— ${esc(o.d.kicker)}</span></div><div class="x">${esc(o.d.text)}</div></div></div>
  <div class="strips"><div class="strip"><b>${esc(o.strip.label)}</b>&nbsp; ${esc(o.strip.text)}</div><div class="strip dash"><b>${esc(o.side.label)}</b>&nbsp; ${esc(o.side.text)}</div></div>
  <div class="measures">${o.measures.map((m) => `<div><b>${esc(m.t)}</b>${esc(m.d)}</div>`).join('')}</div>
  ${foot(1)}
</section>`;
}

// Flow geometry, shared with the PowerPoint builder (in inches on a 13.333 × 7.5 slide).
export function flowGeometry() {
  const left = 0.46, top = 1.42, labelW = 1.25, width = 13.333 - 0.46 * 2, laneH = 0.98;
  const cols = 7, colW = (width - labelW) / cols, boxW = colW - 0.14, boxH = 0.7;
  const box = (lane, col) => {
    const x = left + labelW + (col - 1) * colW + (colW - boxW) / 2;
    const y = top + lane * laneH + (laneH - boxH) / 2;
    return { x, y, w: boxW, h: boxH, cx: x + boxW / 2, cy: y + boxH / 2 };
  };
  const segs = flow.edges.map(([a, b, label, kind]) => {
    const A = box(flow.nodes[a][0], flow.nodes[a][1]);
    const B = box(flow.nodes[b][0], flow.nodes[b][1]);
    const sameLane = flow.nodes[a][0] === flow.nodes[b][0];
    const sameCol = flow.nodes[a][1] === flow.nodes[b][1];
    let pts;
    if (sameLane) pts = [[A.x + A.w, A.cy], [B.x, B.cy]];
    else if (sameCol) pts = A.cy < B.cy ? [[A.cx, A.y + A.h], [B.cx, B.y]] : [[A.cx, A.y], [B.cx, B.y + B.h]];
    else pts = [[A.x + A.w, A.cy], [B.cx, A.cy], B.cy > A.cy ? [B.cx, B.y] : [B.cx, B.y + B.h]];
    return { pts, label, kind };
  });
  return { left, top, labelW, width, laneH, box, segs };
}

function flowPage() {
  const g = flowGeometry();
  const P = 96; // px per inch
  const lanes = flow.lanes.map((l, i) => {
    const y = (g.top + i * g.laneH) * P;
    return `<rect x="${g.left * P}" y="${y}" width="${g.width * P}" height="${g.laneH * P - 4}" rx="8" fill="#${l.fill}"/>
      <text x="${(g.left + 0.14) * P}" y="${y + g.laneH * P / 2 - 4}" font-size="14" font-weight="700" fill="#0f172a">${esc(l.name)}</text>
      <text x="${(g.left + 0.14) * P}" y="${y + g.laneH * P / 2 + 13}" font-size="10.5" fill="#475569">${esc(l.sub)}</text>`;
  }).join('');
  const boxes = Object.values(flow.nodes).map(([lane, col, t, s]) => {
    const b = g.box(lane, col);
    const stroke = lane === 4 ? '#1d4ed8' : lane === 3 ? '#465000' : lane === 1 ? '#7f1d1d' : '#334155';
    return `<rect x="${b.x * P}" y="${b.y * P}" width="${b.w * P}" height="${b.h * P}" rx="6" fill="#fff" stroke="${stroke}" stroke-width="1.3"/>
      <text x="${b.cx * P}" y="${b.y * P + 26}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0f172a">${esc(t)}</text>
      <text x="${b.cx * P}" y="${b.y * P + 45}" text-anchor="middle" font-size="10" fill="#475569">${esc(s)}</text>`;
  }).join('');
  const lines = g.segs.map((s) => {
    const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${p[0] * P},${p[1] * P}`).join(' ');
    let lab = '';
    if (s.label) {
      const [p0, p1] = s.pts;
      const mx = (p0[0] + p1[0]) / 2 * P, my = (p0[1] + p1[1]) / 2 * P;
      const vertical = p0[0] === p1[0];
      lab = `<text x="${vertical ? mx + 6 : mx}" y="${vertical ? my + 4 : my - 6}" text-anchor="${vertical ? 'start' : 'middle'}" font-size="10.5" font-style="italic" fill="#1e293b">${esc(s.label)}</text>`;
    }
    return `<path d="${d}" fill="none" stroke="#475569" stroke-width="1.5" marker-end="url(#ah)"/>${lab}`;
  }).join('');
  return `<section class="page" id="p2">
  <img class="logo" src="${logo}" alt="NESR">
  <div class="head"><div class="badge" style="background:#0f172a">→</div>
    <div><h1 style="color:#0f172a">${esc(flow.title)}</h1><div class="kicker">${esc(flow.kicker)}</div></div></div>
  <svg class="flowsvg" style="position:absolute;left:0;top:0" width="1280" height="720" viewBox="0 0 1280 720">
    <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#475569"/></marker></defs>
    ${lanes}${lines}${boxes}
  </svg>
  <div class="note" style="position:absolute;left:44px;right:44px;top:${(g.top + 5 * g.laneH) * P + 6}px">${esc(flow.note)}</div>
  ${foot(2)}
</section>`;
}

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(meta.docTitle)}</title><style>${css}</style></head><body>
${overviewPage()}
${flowPage()}
${pages.map((p, i) => areaPage(p, i + 3)).join('\n')}
</body></html>`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(here, 'capabilities.html'), html);
  console.log('wrote', join(here, 'capabilities.html'));
}
