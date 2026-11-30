// The run prediction as a PDF (6z.78; parts to choose 6z.79; laid out like a deployment simulation report, 6z.81): a cover
// with the status, then reaching depth, working at depth, tools and wire, the weak point, charts, the winch operator's
// notes and the inputs. The cover is in every report with every stop and caution on it, so a stop can't be left out. The
// tool string is the Tool String Diagram's own sheet (6z.80). Server only: the sheet holds the part pictures.
import { PdfDoc, textWidth, wrap } from '../pdf';
import { NESR_LOGO_DARK_JPEG, SLK_MARK_JPEG } from '../brandLogo';
import { diagramChecks, stringTotals } from '../diagram';
import { diagramPage } from '../diagramPdf';
import { DEFAULT_PARTS, NOT_VALIDATED, type ReportPart } from './reportParts';
import { ENGINE_VERSION, smallestBore, surveyColumns, surveyTotals, waterShare, wireDefaults, workingLimitLb, type RunAnswer, type RunData, type RunSpecial } from './runData';
import { SENS_LABEL, runExtra, sensitivity } from './runExtra';
import { blindCheck, fieldAdvice, fitRun, together } from './fieldFit';
import { overpull, type Check, type Level } from './runStatus';
import type { ResultRow, WirePoint } from './types';
import { kgToLb, mToFt } from './units';

type C = [number, number, number];
type Pt = [number, number];
const GREEN: C = [0.1, 0.36, 0.25], RED: C = [0.78, 0.12, 0.12], BLUE: C = [0.1, 0.3, 0.75], AMBER: C = [0.6, 0.42, 0], GREY: C = [0.4, 0.4, 0.4], BAND: C = [0.95, 0.9, 0.75], VIOLET: C = [0.55, 0.45, 0.85], PURPLE: C = [0.4, 0.1, 0.5], PINK: C = [0.85, 0.1, 0.75], LEAF: C = [0.05, 0.5, 0.15];
const LIGHT: Record<Level, C> = { red: [0.88, 0.1, 0.1], yellow: [0.98, 0.82, 0.1], green: [0.15, 0.7, 0.25], info: [0.82, 0.82, 0.82], na: [1, 1, 1] };
const whole = (n: number) => (Math.round(n) || 0).toLocaleString('en-US');
const decode = (j: { width: number; height: number; base64: string }) => ({ width: j.width, height: j.height, data: Uint8Array.from(atob(j.base64), (c) => c.charCodeAt(0)) });
const LOGO = decode(NESR_LOGO_DARK_JPEG), MARK = decode(SLK_MARK_JPEG);

/** Pages with the NESR logo at the top and the report's name at the foot, but for the tool string sheet, which has its own. */
class Report extends PdfDoc {
  private target?: string[];
  private plain = new Set<string[]>();
  override get page() { return this.target ?? super.page; }
  override addPage() { super.addPage(); this.y = this.height - 96; }
  plainPage() { super.addPage(); this.plain.add(this.page); }
  dress(left: string, project: string, made: string) {
    for (const pg of this.pages) {
      if (this.plain.has(pg)) continue;
      this.target = pg;
      const L = this.margin, R = this.width - L, top = this.height - 34;
      this.text(L, top - 34, left, { size: 13 });
      this.jpeg(LOGO, R - 60, top - 44, 60, 60 * (LOGO.height / LOGO.width));
      this.line(L, top - 48, R, top - 48, 0.2);
      this.jpeg(MARK, L, 40, 20, 20);
      this.text(L + 26, 52, 'Run prediction', { size: 8, bold: true }); this.text(L + 26, 42, `SLK Operations Hub, engine ${ENGINE_VERSION}. Planning aid.`, { size: 7, color: GREY });
      let name = `Project: ${project}`; while (name.length > 12 && textWidth(name, 8) > 250) name = name.slice(0, -1);
      this.text(R - textWidth(name, 8), 52, name, { size: 8 }); this.text(R - textWidth(made, 7), 42, made, { size: 7, color: GREY });
    }
    this.target = undefined;
  }
}
interface Line { label: string; color: C; dash?: boolean; dots?: boolean; pts: Pt[] }

export function runPdf(o: { name: string; data: RunData; answer: RunAnswer; special: RunSpecial | null; saved: string; savedAt: string; by: string; parts?: readonly ReportPart[] }): Uint8Array {
  const { data: d, answer: a } = o, k = a.kpis!, rows = a.result!.rows, lim = a.result!.limits, st = a.status!, f = d.facts;
  const on = new Set<ReportPart>(o.parts ?? DEFAULT_PARTS), depth = k.max_depth_ft || 1, def = wireDefaults(d.wire);
  const p = new Report(), L = p.margin, W = p.width - 2 * L;
  const s = d.well.survey, col = surveyColumns(s), tot = surveyTotals(s), lb = kgToLb, ft = mToFt, bore = smallestBore(d);
  /** Text made smaller, then cut, to stay inside its column. */
  const fit = (x: number, y: number, t0: string, width: number, size: number, bold = false, color?: C, right = false) => {
    let t = t0, z = size;
    while (z > 5.5 && textWidth(t, z, bold) > width) z -= 0.25;
    while (t.length > 1 && textWidth(t, z, bold) > width) t = t.slice(0, -1);
    p.text(right ? x + width - textWidth(t, z, bold) : x, y, t, { size: z, bold, color });
  };
  // ---- headings
  let fresh = true;   // a page with nothing on it yet
  const page = () => { if (!fresh) p.addPage(); fresh = true; };
  const title = (t: string) => { p.text(L, p.y - 12, t, { size: 14, bold: true, color: GREEN }); p.y -= 18; p.stroke(L, p.y, L + W, p.y, GREEN, 1); p.y -= 4; fresh = false; };
  const sub = (t: string, room = 40) => { p.need(room + 24); p.y -= 16; p.text(L, p.y, t, { size: 10, bold: true }); p.stroke(L, p.y - 2.5, L + textWidth(t, 10, true), p.y - 2.5, [0, 0, 0], 0.6); p.y -= 6; fresh = false; };
  const square = (x: number, y: number, level: Level) => { p.rect(x, y, 8, 8, LIGHT[level]); p.box(x, y, 8, 8, 0.15, 0.5); };
  const check = (c: Check) => {
    const lines = c.text.flatMap((t) => wrap(t, W - 52, 9)); p.need(lines.length * 12 + 4); p.y -= 13;
    if (c.code) p.text(L, p.y, c.code, { size: 9, bold: true });
    square(L + 32, p.y - 1, c.level);
    lines.forEach((t, i) => { if (i) p.y -= 11.5; p.text(L + 50, p.y, t, { size: 9 }); });
    p.y -= 2; fresh = false;
  };
  const checks = (section: Check['section'], skip: string[] = []) => { let g = ''; for (const c of st.checks) if (c.section === section && !skip.includes(c.group)) { if (c.group !== g) { g = c.group; sub(g); } check(c); } };
  /** Label and value pairs in two columns. */
  const pairs = (list: [string, string][]) => {
    const half = W / 2;
    for (let i = 0; i < list.length; i += 2) {
      p.need(16); p.y -= 13;
      list.slice(i, i + 2).forEach(([t, v], j) => { const x = L + half * j; fit(x, p.y, `${t}:`, half * 0.46, 8.5, false, GREY, true); fit(x + half * 0.46 + 6, p.y, v || '-', half * 0.54 - 14, 9); });
    }
    p.y -= 4; fresh = false;
  };
  const table = (name: string, heads: string[], widths: number[], body: string[][], size = 8) => {
    const row = (cells: string[], bold = false) => { p.y -= size + 3; let x = L; cells.forEach((t, i) => { fit(x + 2, p.y, t, widths[i] * W - 5, size, bold, t.startsWith('*') ? RED : undefined, i > 0); x += widths[i] * W; }); p.line(L, p.y - 3, L + W, p.y - 3, 0.88); };
    sub(name); row(heads, true);
    for (const b of body) { if (p.y - size - 5 < p.margin + 24) { p.addPage(); row(heads, true); } row(b); }
    p.y -= 5; fresh = false;
  };
  // ---- charts
  const step = (span: number, n = 7) => { const z = 10 ** Math.floor(Math.log10((span || 1) / 5)); return [1, 2, 5, 10].map((m) => m * z).find((m) => span / m <= n) ?? z * 10; };
  const path = (pts: Pt[], c: C, width: number, dash?: boolean) => { if (pts.length > 1) p.page.push(`q ${c.join(' ')} RG ${width} w ${dash ? '[4 3] 0 d ' : ''}${pts.map(([x, y], i) => `${x.toFixed(1)} ${y.toFixed(1)} ${i ? 'l' : 'm'}`).join(' ')} S Q`); };
  const thin = <T,>(v: T[], n = 220) => { const e = Math.ceil(v.length / n); return v.filter((_, i) => i % e === 0 || i === v.length - 1); };
  /** Lines against depth, 0 at the top, in a box. */
  const plot = (x: number, top: number, w: number, h: number, lines: Line[], xLabel: string, opt: { dec?: number; band?: [Pt[], Pt[]]; max?: number; ticks?: number } = {}) => {
    const x0 = x + 36, x1 = x + w, y0 = top - 12, y1 = top - h + 14, all = lines.flatMap((q) => q.pts.map((v) => v[0])).concat(opt.band ? opt.band[1].map((v) => v[0]) : []), deep = Math.max(1, depth, ...lines.flatMap((q) => q.pts.map((v) => v[1])));
    const lo0 = Math.min(0, ...all), hi0 = opt.max ?? Math.max(1e-6, ...all) * 1.04, sx = step(hi0 - lo0, opt.ticks), sy = step(deep), lo = Math.floor(lo0 / sx) * sx, hi = opt.max ?? hi0;
    const X = (v: number) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0), Y = (v: number) => y0 - (v / deep) * (y0 - y1), fmt = (v: number) => (opt.dec !== undefined && sx < 1 ? v.toFixed(opt.dec) : whole(v));
    if (opt.band) p.page.push(`q ${BAND.join(' ')} rg ${[...opt.band[0], ...[...opt.band[1]].reverse()].map(([v, y], i) => `${X(v).toFixed(1)} ${Y(y).toFixed(1)} ${i ? 'l' : 'm'}`).join(' ')} h f Q`);
    for (let v = lo; v <= hi + 1e-9; v += sx) { p.line(X(v), y0, X(v), y1, Math.abs(v) < 1e-9 ? 0.4 : 0.87); const t = fmt(v); p.text(X(v) - textWidth(t, 6.5) / 2, y0 + 4, t, { size: 6.5, color: GREY }); }
    for (let v = 0; v <= deep + 1e-9; v += sy) { p.line(x0, Y(v), x1, Y(v), 0.87); p.text(x0 - 4 - textWidth(whole(v), 6.5), Y(v) - 2, whole(v), { size: 6.5, color: GREY }); }
    p.box(x0, y1, x1 - x0, y0 - y1, 0.3, 0.6);
    for (const q of lines) if (q.dots) { for (const [v, y] of q.pts) p.circle(X(Math.max(lo, Math.min(hi, v))), Y(Math.min(y, deep)), 1.7, null, q.color, 0.8); } else path(thin(q.pts).map(([v, y]) => [X(Math.max(lo, Math.min(hi, v))), Y(y)]), q.color, 1.2, q.dash);
    p.text((x0 + x1) / 2 - textWidth(xLabel, 8) / 2, y1 - 11, xLabel, { size: 8, color: GREY });
    fresh = false;
  };
  const legend = (x: number, top: number, lines: Line[], width: number) => { let y = top; for (const q of lines) { if (q.dots) p.circle(x + 8, y + 3, 1.7, null, q.color, 0.8); else path([[x, y + 3], [x + 16, y + 3]], q.color, 1.6, q.dash); const t = wrap(q.label, width - 22, 7.5); t.forEach((z, i) => p.text(x + 21, y - i * 9, z, { size: 7.5 })); y -= 6 + 9 * t.length; } };
  /** A chart the width of the page with its legend at the right. */
  const chart = (name: string, lines: Line[], xLabel: string, opt: { dec?: number; band?: [Pt[], Pt[]]; h?: number; note?: string } = {}) => {
    const h = opt.h ?? 262; sub(name, h + 6); const top = p.y - 4; plot(L, top, W - 128, h, lines, xLabel, opt);
    legend(L + W - 120, top - 20, opt.band ? [...lines, { label: opt.note ?? '', color: BAND, pts: [] }] : lines, 120); p.y = top - h - 4;
  };
  const dep = (q: ResultRow) => ft(q.D), line = (label: string, color: C, g: (q: ResultRow) => number | null, dash?: boolean): Line => ({ label, color, dash, pts: rows.map((q) => [g(q), dep(q)] as [number | null, number]).filter((v): v is Pt => v[0] !== null) });
  const along = (label: string, color: C, g: (q: WirePoint) => number): Line => ({ label, color, pts: a.result!.wire.map((q) => [g(q), ft(q.md)] as Pt) });
  const pw = `${d.op.wp_factor_pct} %`, wp = !!d.op.wp_low_lb, wpHi = !!d.op.wp_high_lb, sol = `Safe operating load (${d.wire.limit_pct} %)`;

  // ==== cover
  const mid = (t: string, size: number, color: C) => p.text(p.width / 2 - textWidth(t, size, true) / 2, p.y, t, { size, bold: true, color });
  p.y -= 10; mid('RUN PREDICTION', 16, GREEN); p.y -= 15; mid('Slickline tool deployment simulation', 10.5, GREY); p.y -= 8;
  pairs([['Project', o.name], ['Well', f.well], ['Prepared by', f.prepared_by || o.by], ['Wire', [d.wire.grade || d.wire.serial, d.wire.dia_in ? `${d.wire.dia_in} in` : ''].filter(Boolean).join(', ')], ['Client company', f.client], ['Tool string', `${d.run_no ? `Run ${d.run_no}, ` : ''}${d.tools.length} parts, ${whole(k.string_weight_lb)} lb`],
    ['Simulation date', o.saved], ['Weak point, low / high', wp ? `${whole(d.op.wp_low_lb!)} / ${wpHi ? whole(d.op.wp_high_lb!) : '-'} lb` : 'Not given'], ['Field', f.field], ['DRSS / ticket', [f.drss_no, f.ticket_no].filter(Boolean).join(' / ')], ['Rig / location', f.rig], ['Unit / job date', [f.unit_number, f.date].filter(Boolean).join(' / ')]]);
  if (f.comments) p.para(`Comments: ${f.comments}`, { size: 8.5, gap: 2 });
  p.y -= 4; p.line(L, p.y, L + W, p.y, 0.6); p.para(NOT_VALIDATED, { size: 8, bold: true, color: AMBER, gap: 4 }); p.line(L, p.y, L + W, p.y, 0.6); p.y -= 2;
  sub('Summary');
  check({ code: 'A1', section: 'reach', group: '', level: st.overall, text: [st.line] });
  p.y -= 4;
  { // the answer in six figures
    const six: [string, string][] = [['Highest pull', `${whole(k.max_pooh_lb)} lb`], ['Of the working limit', `${k.max_pooh_pct} %`], ['At depth, in / out', `${whole(k.td_rih_lb)} / ${whole(k.td_pooh_lb)} lb`], ['Lowest on the wire', `${whole(Math.min(...rows.map((q) => lb(q.minIn))))} lb`], ['Stretch at depth', `${k.stretch_ft} ft`], ['Depth', `${whole(depth)} ft`]];
    p.y -= 34; six.forEach(([t, v], i) => { const x = L + (W / 6) * i; p.rect(x, p.y, W / 6 - 4, 32, [0.94, 0.95, 0.94]); fit(x + 5, p.y + 20, t, W / 6 - 14, 7.5, false, GREY); fit(x + 5, p.y + 7, v, W / 6 - 14, 10, true); });
    p.y -= 4;
  }
  const seen = new Set<string>(), bad = [...st.checks.filter((c) => c.level === 'red'), ...st.checks.filter((c) => c.level === 'yellow')].filter((c) => !seen.has(c.text[0]) && seen.add(c.text[0]));
  for (const w of a.warnings) p.para(`${w.level === 'danger' ? 'STOP: ' : 'Check: '}${w.text}.`, { size: 8.5, bold: w.level === 'danger', color: w.level === 'danger' ? RED : AMBER, gap: 1 });
  for (const c of bad) { const t = `${c.code ? `${c.code}  ` : ''}${c.text.join(' ')}`, z = wrap(t, W - 16, 8); p.need(z.length * 10); z.forEach((q, i) => { p.y -= 10; if (!i) { p.rect(L + 1, p.y, 5.5, 5.5, LIGHT[c.level]); p.box(L + 1, p.y, 5.5, 5.5, 0.15, 0.4); } p.text(L + 12, p.y, q, { size: 8 }); }); }
  if (!bad.length && !a.warnings.length) p.para('No warnings.', { size: 8.5, color: LEAF });
  p.para(`Assumed: ${a.notes.join('. ')}.`, { size: 7.5, color: GREY, gap: 2 });
  fresh = false;
  { // the well: casing and tubing, and the path
    p.need(200); const H = Math.min(290, p.y - 82), top = p.y - 16, bot = top - H + 24, cx = L + 118, geo = [...d.well.geometry].filter((g) => g.top_ft < Math.max(depth, tot.td_ft ?? 0)), deep = Math.max(depth, tot.td_ft ?? 0, ...geo.filter((g) => g.length_ft >= 30).map((g) => g.top_ft + g.length_ft)), Y = (v: number) => top - (Math.min(v, deep) / deep) * (top - bot);
    p.line(L + 50, top, L + 186, top, 0); let ly = Infinity;
    const label = (v: number, t: string) => { const y = Math.min(Y(v), ly - 9); ly = y; p.line(L + 42, Y(v), L + 70, Y(v), 0.5); p.text(L + 38 - textWidth(t, 7), y - 2, t, { size: 7 }); };
    const pipes = geo.filter((g) => g.length_ft >= 30 && g.id_in).sort((x, y) => y.id_in! - x.id_in!), big = Math.max(1, ...pipes.map((g) => g.id_in!));
    for (const g of pipes) { const hw = 10 + 26 * (g.id_in! / big), y0 = Y(g.top_ft), y1 = Y(g.top_ft + g.length_ft); for (const sg of [-1, 1]) { p.stroke(cx + sg * hw, y0, cx + sg * hw, y1, [0, 0, 0], 1.4); p.poly([[cx + sg * hw, y1], [cx + sg * (hw + 7), y1], [cx + sg * hw, y1 + 9]], [0.75, 0.75, 0.75]); } }
    const ends = new Map<number, string>(); for (const g of pipes) ends.set(Math.round(g.top_ft + g.length_ft), whole(g.top_ft + g.length_ft)); ends.set(Math.round(depth), whole(depth)); ends.set(Math.round(deep), whole(deep));
    for (const [v, t] of [...ends].sort((x, y) => x[0] - y[0])) label(v, t);
    let ry = Infinity; for (const g of geo.filter((q) => q.length_ft < 30 && q.id_in)) { const y = Math.min(Y(g.top_ft), ry - 9); ry = y; for (const sg of [-1, 1]) p.poly([[cx + sg * 12, Y(g.top_ft) + 3], [cx + sg * 5, Y(g.top_ft)], [cx + sg * 12, Y(g.top_ft) - 3]], [0.4, 0.4, 0.4]); fit(cx + 50, y - 2, `${g.id_in} in, ${g.desc}`, 74, 7); }
    p.stroke(cx, top + 6, cx, Y(depth) + 12, BLUE, 0.9); p.rect(cx - 2, Y(depth), 4, 14, [0.15, 0.15, 0.15]);
    if (!pipes.length) p.text(cx + 30, (top + bot) / 2, 'No casing or tubing given', { size: 7, color: GREY });
    // the path, seen from the side at an angle
    const bx = L + 262, bw = W - 262, bh = H - 70, e = col.east, n = col.north, span = Math.max(tot.tvd_ft ?? 1, 1) * 0.35, mids = (v: number[]) => (Math.min(0, ...v) + Math.max(0, ...v)) / 2, size = Math.max(span, Math.max(0, ...e) - Math.min(0, ...e), Math.max(0, ...n) - Math.min(0, ...n)) * 1.05, e0 = mids(e) - size / 2, n0 = mids(n) - size / 2, zm = Math.max(1, ...col.tvd);
    const iso = (x: number, y: number, z: number): Pt => [(x - y) * 0.82, -z - (x + y) * 0.34], flat = [iso(e0, n0, 0), iso(e0 + size, n0, 0), iso(e0, n0 + size, 0), iso(e0 + size, n0 + size, 0), iso(e0, n0, zm), iso(e0 + size, n0 + size, zm)], xs = flat.map((q) => q[0]), ys = flat.map((q) => q[1]);
    const kk = Math.min((bw - 30) / (Math.max(...xs) - Math.min(...xs)), bh / (Math.max(...ys) - Math.min(...ys))), ox = bx + (bw - 30) / 2 - (kk * (Math.max(...xs) + Math.min(...xs))) / 2, oy = top - kk * Math.max(...ys), P = (x: number, y: number, z: number): Pt => { const q = iso(x, y, z); return [ox + q[0] * kk, oy + q[1] * kk]; }, seg = (q: Pt, r: Pt, g = 0.86) => p.line(q[0], q[1], r[0], r[1], g);
    for (let i = 0; i <= 4; i++) { const u = (size * i) / 4, z = (zm * i) / 4; seg(P(e0 + u, n0, zm), P(e0 + u, n0 + size, zm)); seg(P(e0, n0 + u, zm), P(e0 + size, n0 + u, zm)); seg(P(e0 + u, n0, 0), P(e0 + u, n0, zm)); seg(P(e0, n0 + u, 0), P(e0, n0 + u, zm)); seg(P(e0, n0, z), P(e0 + size, n0, z)); seg(P(e0, n0, z), P(e0, n0 + size, z)); const q = P(e0 + size, n0, z); p.text(q[0] + 4, q[1] - 2, whole(z), { size: 6.5, color: GREY }); }
    path(s.map((_, i) => P(e[i], n[i], zm)), [0.55, 0.7, 0.7], 0.8);
    const way = s.map((_, i) => P(e[i], n[i], col.tvd[i])); path(way, [0.85, 0.62, 0.4], 5); path(way, [0.98, 0.88, 0.75], 3.4);
    const end = way[way.length - 1]; if (end) { p.poly([[end[0], end[1]], [end[0] + 8, end[1] + 4], [end[0] + 8, end[1] - 4]], RED); p.text(end[0] + 11, end[1] - 2.5, whole(tot.td_ft ?? 0), { size: 8, bold: true, color: RED }); }
    const imax = s.reduce((x, q, i) => (q.inc_deg > s[x].inc_deg ? i : x), 0); let y = top - H + 46;
    for (const [t, v] of [['Well name', f.well || '-'], ['Total depth', `${whole(tot.td_ft ?? 0)} ft MD, ${whole(tot.tvd_ft ?? 0)} ft TVD`], ['Max inclination', `${tot.max_inc}° at ${whole(s[imax]?.md_ft ?? 0)} ft`], ['Max dogleg', `${tot.max_dls}°/100 ft at ${whole(tot.max_dls_ft ?? 0)} ft`], ['Smallest bore', bore ? `${bore} in` : 'Not given'], ['Wellhead pressure', `${whole(d.op.siwhp_psi ?? 0)} psi`]] as const) { fit(bx, y, `${t}:`, 78, 8, false, GREY, true); fit(bx + 84, y, v, bw - 88, 8); y -= 11; }
    p.y = y - 4;
  }

  // ==== results
  if (on.has('reach')) {
    page(); title('Reaching depth'); sub('Surface weight and well path', 300);
    const top = p.y - 6, big: Line[] = [line('Surface weight, running in', BLUE, (q) => lb(q.rih)), line('Surface weight, pulling out', LEAF, (q) => lb(q.pooh)), line('Surface weight when the wire goes slack at the head', RED, (q) => lb(q.slack))];
    plot(L, top, 290, 260, big, 'Surface weight (lb)'); legend(L + 298, top - 20, big, 92);
    const inc: Line[] = [{ label: '', color: BLUE, pts: s.map((q) => [q.inc_deg, q.md_ft] as Pt).filter((q) => q[1] <= Math.max(depth, 1)) }, { label: '', color: RED, pts: s.flatMap((q, i) => (i ? [[Math.min(col.dls[i] * 10, 180), s[i - 1].md_ft], [Math.min(col.dls[i] * 10, 180), q.md_ft]] as Pt[] : [])).filter((q) => q[1] <= depth) }];
    plot(L + 384, top, W - 384, 260, inc, 'Inclination (°)', { max: Math.max(90, ...inc.flatMap((q) => q.pts.map((v) => v[0]))), ticks: 5 });
    p.text(L + 424, top - 266, 'Dogleg x 10 (°/100 ft)', { size: 8, color: RED });
    p.y = top - 272; checks('reach');
  }
  const extra = (q: ResultRow) => overpull(q, d.op.wp_factor_pct / 100), pos = (v: number | null) => (v === null ? null : Math.max(0, v));
  const overLines: Line[] = [...(wp ? [line(`To ${pw} of the low weak point`, VIOLET, (q) => pos(extra(q).wp) === null ? null : lb(pos(extra(q).wp)!), true), line('To the low weak point', VIOLET, (q) => lb(Math.max(0, q.wpLo - q.poohHead)))] : []), ...(wpHi ? [line('To the high weak point', PURPLE, (q) => lb(Math.max(0, q.wpHi - q.poohHead)))] : []), line(`To the safe operating load (${d.wire.limit_pct} %)`, RED, (q) => (extra(q).sol === null ? null : lb(pos(extra(q).sol)!)))];
  if (on.has('depth')) {
    page(); title('Working at depth'); checks('depth', ['Change of flow']);
    chart('Most overpull at the cable head', overLines, 'Overpull (lb)', { h: 230 });
    for (const [i, c] of st.checks.filter((q) => q.section === 'depth' && q.group === 'Change of flow').entries()) { if (!i) sub('Change of flow'); check(c); }
  }
  if (on.has('tools')) {
    page(); title('Tools and wire'); checks('tools');
    const t = stringTotals(d.tools), vol = d.tools.reduce((x, q) => x + (q.od_in && q.length_ft ? (Math.PI / 4) * (q.od_in / 12) ** 2 * q.length_ft : 0), 0) / 5.61458;
    p.y -= 4; pairs([['String length', `${t.length_ft.toFixed(2)} ft`], ['Weight in air', `${k.string_weight_lb} lb`], ['Largest OD', `${t.max_od_in ?? '-'} in`], ['Displacement', `${vol.toFixed(3)} bbl`],
      ...(on.has('special') && o.special ? [['Least string to run in', o.special.min_string_lb === null ? 'None works' : `${whole(o.special.min_string_lb)} lb`], ['Weak point window', o.special.wp_ok ? `${whole(o.special.wp_min_lb)} to ${whole(o.special.wp_max_lb)} lb` : 'None: the string pulls too much']] as [string, string][] : [])]);
    checks('wire');
  } else if (on.has('special') && o.special) {
    page(); title('Tools and wire'); pairs([['Least string to run in', o.special.min_string_lb === null ? 'None works' : `${whole(o.special.min_string_lb)} lb`], ['Weak point window', o.special.wp_ok ? `${whole(o.special.wp_min_lb)} to ${whole(o.special.wp_max_lb)} lb` : 'None: the string pulls too much']]);
  }
  // the tool string sheet, the same as the Tool String Diagram prints, on a page of its own
  if (on.has('string_drawing') && d.tools.length) {
    p.plainPage();
    diagramPage(p, {
      style: 'sheet', kind: 'toolstring', run_no: d.run_no ?? 1, rev: 0, status: 'draft', rows: d.tools,
      checks: diagramChecks('toolstring', null, [d.tools], { mpwhp_psi: d.op.siwhp_psi, h2s_ppm: null, min_id_in: bore, wire_in: d.wire.dia_in }),
      job: { client: f.client, well: f.well || null, field: f.field || null, rig: f.rig || null, unit_number: f.unit_number || null, date: f.date || null, ticket_no: f.ticket_no || null, drss_no: f.drss_no || null },
      facts: { siwhp_psi: d.op.siwhp_psi, h2s_ppm: null, min_restriction_in: bore, wire_in: d.wire.dia_in, md_ft: k.max_depth_ft, tvd_ft: null },
      prepared: f.prepared_by ? { by: f.prepared_by, at: o.savedAt } : null, verified: null, reviewed: null,
    });
    fresh = false;
  }
  if (on.has('weak')) {
    page(); title('Contingencies'); checks('weak'); sub('Legend');
    for (const [lv, t] of [['red', 'The result will probably stop the job.'], ['yellow', 'The result is marginal or needs attention.'], ['green', 'The result is in the range wanted.'], ['info', 'For information only.'], ['na', 'Not worked out, or it does not apply.']] as [Level, string][]) check({ code: '', section: 'weak', group: '', level: lv, text: [t] });
  }

  // ==== jars and limits
  if ((['jars', 'limits', 'read'] as const).some((q) => on.has(q))) {
    const x = runExtra(d, depth), name = (q: { from: string; to: string }) => (q.from === q.to ? q.from : `${q.from} to ${q.to}`);
    let open = false; const begin = () => { if (!open) { page(); title('Jars and limits'); open = true; } };
    if (on.has('limits')) {
      begin(); sub('Deepest point');
      p.para(x.reach.why === null ? `It goes to the end of the survey, ${whole(x.reach.td)} ft, and comes back.` : `The deepest point is ${whole(x.reach.depth)} ft of ${whole(x.reach.td)} ft: below it ${x.reach.why}.`, { size: 9 });
      sub('Choosing a weak point');
      p.para(x.weak.lowCold === null || x.weak.highCold === null || x.weak.lowCold >= x.weak.highCold ? `No weak point lets the wire work to ${d.op.wps_normal_pct} % and parts before ${d.op.wps_break_pct} % of its breaking strength at ${whole(x.weak.depth)} ft.` : `A rating from ${whole(x.weak.lowCold)} to ${whole(x.weak.highCold)} lb lets the wire work to ${d.op.wps_normal_pct} % of its breaking strength and parts before ${d.op.wps_break_pct} %, at ${whole(x.weak.depth)} ft.${x.weak.ok === null ? '' : x.weak.ok ? ' The one given fits.' : ' The one given does not fit.'}`, { size: 9 });
    }
    if (on.has('read') && x.read) {
      begin(); sub(`A weight of ${whole(d.op.read_lb!)} lb read at ${whole(x.read.depth)} ft, ${d.op.read_dir === 'in' ? 'slacking off' : 'pulling out'}`);
      if (x.read.head === null) p.para('The wire alone already weighs more than that: no pull reaches the cable head.', { size: 9 });
      else pairs([['Pull at the cable head', `${whole(x.read.head)} lb`], ['Pull at the bottom of the string', `${whole(x.read.bottom)} lb`], ['Of the low weak point', x.read.wpPct === null ? 'Not given' : `${Math.round(x.read.wpPct)} %`], ['Of the safe operating load', `${Math.round(x.read.limitPct)} %`], ['Stretch', `${x.read.stretch.toFixed(1)} ft`]]);
    }
    if (on.has('jars')) for (const j of x.jars) { begin(); table(`Jar activation: ${j.name}, ${whole(j.low)}${j.high > j.low ? ` to ${whole(j.high)}` : ''} lb`, ['Depth ft', 'Low, indicator lb', 'Low, cable head lb', 'High, indicator lb', 'High, cable head lb'], [0.2, 0.2, 0.2, 0.2, 0.2], j.rows.map((r) => [whole(r.depth), whole(r.low.sw), whole(r.low.head), whole(r.high.sw), whole(r.high.head)])); }
    if (on.has('limits')) {
      table('Speed and pump rate on the way in', ['Depth ft', 'Highest speed ft/min', 'Least pump rate bpm'], [0.34, 0.33, 0.33], x.limits.map((r) => [whole(r.depth), r.speed === null ? 'Slack' : r.speed >= d.op.max_speed_fpm - 0.5 ? `${whole(d.op.max_speed_fpm)} or more` : whole(r.speed), r.pump === null ? 'None works' : r.pump ? r.pump.toFixed(1) : 'Not needed']));
      if (x.fit.length) table('Passing the curves as a straight bar', ['Rigid length', 'Length ft', 'OD in', 'Tightest at ft', 'Taken in', 'Clearance in', ''], [0.32, 0.1, 0.1, 0.14, 0.1, 0.12, 0.12], x.fit.map((q) => [name(q), q.len.toFixed(1), String(q.od), whole(q.ft), q.need.toFixed(3), q.gap.toFixed(3), q.need > q.gap ? 'Has to bend' : 'Passes']));
    }
  }

  // ==== charts, two to a page
  const charts: [ReportPart, () => void][] = [
    ['tension_chart', () => chart('Surface weight', [line('At the slack limit', RED, (q) => lb(q.slack)), line('Running in', BLUE, (q) => lb(q.rih)), line('Pulling out', LEAF, (q) => lb(q.pooh)), ...(wp ? [line(`At ${pw} of the low weak point`, VIOLET, (q) => lb(q.sw70), true), line('At the low weak point', VIOLET, (q) => lb(q.swLo))] : []), ...(wpHi ? [line('At the high weak point', PURPLE, (q) => lb(q.swHi))] : []), line(sol, PINK, (q) => lb(q.solSw))], 'Surface weight (lb)',
      lim ? { band: [lim.map((q) => [lb(q.poohLo), ft(q.D)]), lim.map((q) => [lb(q.poohHi), ft(q.D)])], note: `Pulling out, friction ±${d.op.mu_band_pct} %, density ±${d.op.rho_band_pct} %` } : {})],
    ['head_chart', () => chart('Cable head tension', [line('Running in', BLUE, (q) => lb(q.rihHead)), line('Pulling out', LEAF, (q) => lb(q.poohHead)), ...(wp ? [line(`${pw} of the low weak point`, VIOLET, (q) => lb((d.op.wp_factor_pct / 100) * q.wpLo), true), line('Low weak point', VIOLET, (q) => lb(q.wpLo))] : []), ...(wpHi ? [line('High weak point', PURPLE, (q) => lb(q.wpHi))] : []), line('Pick-up at the safe operating load', RED, (q) => (q.solHead === null ? null : lb(q.solHead)))], 'Cable head tension (lb)')],
    ['stretch_chart', () => { chart('Wire stretch', [line('Running in', BLUE, (q) => ft(q.stRih)), line('Pulling out', LEAF, (q) => ft(q.stPooh))], 'Stretch (ft)', { dec: 1 }); if (rows.some((q) => q.tractor > 0.5)) chart('Tractor pull needed', [line('Beyond the pull entered', BLUE, (q) => lb(q.tractor))], 'Tractor pull (lb)'); }],
    ['pressure_chart', () => { chart(`Pressure along the wire, string at ${whole(depth)} ft`, [along('Running in', BLUE, (q) => q.pIn / 6894.757), along('Pulling out', LEAF, (q) => q.pOut / 6894.757)], 'Pressure (psi)'); chart(`Side force of the wire on the pipe, string at ${whole(depth)} ft`, [along('Running in', BLUE, (q) => lb(q.nIn) * 0.3048), along('Pulling out', LEAF, (q) => lb(q.nOut) * 0.3048)], 'Side force (lb per ft)', { dec: 2 }); }],
    ['force_chart', () => chart(`Tension along the wire, string at ${whole(depth)} ft`, [along('Running in', BLUE, (q) => lb(q.tIn)), along('Pulling out', LEAF, (q) => lb(q.tOut))], 'Effective tension (lb)')],
    ['flow_chart', () => chart(`Fluid speed, string at ${whole(depth)} ft`, [along('Running in', BLUE, (q) => ft(q.vIn) * 60), along('Pulling out', LEAF, (q) => ft(q.vOut) * 60)], 'Speed (ft/min), + down')],
    ['overpull_chart', () => { chart('Lowest tension on the wire', [line('Running in', BLUE, (q) => lb(q.minIn)), line('Pulling out', LEAF, (q) => lb(q.minOut))], 'Lowest tension (lb)'); chart('Most overpull', overLines, 'Overpull (lb)'); }],
  ];
  const picked = charts.filter(([key]) => on.has(key));
  if (picked.length) { page(); title('Graphs'); for (const [, draw] of picked) draw(); }
  if (on.has('path')) {
    const H = 190, half = W / 2 - 10; if (!picked.length) { page(); title('Graphs'); } sub('Well path', H + 30);
    const top = p.y - 18, away = s.map((_, i) => Math.hypot(col.north[i], col.east[i]));
    const mx = Math.max(1, ...away), mt = Math.max(1, ...col.tvd), k1 = Math.min((half - 30) / mx, (H - 4) / mt), mr = Math.max(1, ...col.north.map(Math.abs), ...col.east.map(Math.abs)), k2 = (Math.min(half, H) / 2 - 8) / mr, cx = L + W / 2 + 10 + half / 2, cy = top - H / 2;
    p.text(L, p.y - 12, `Vertical section: TVD ${whole(mt)} ft, ${whole(mx)} ft away`, { size: 8, color: GREY }); p.text(L + W / 2 + 10, p.y - 12, `From above, north up: ${whole(mr)} ft to the edge`, { size: 8, color: GREY });
    p.box(L, top - H, half, H, 0.8); p.box(L + W / 2 + 10, top - H, half, H, 0.8); p.line(cx, top, cx, top - H, 0.9); p.line(L + W / 2 + 10, cy, L + W, cy, 0.9);
    path(s.map((_, i) => [L + 10 + away[i] * k1, top - 2 - col.tvd[i] * k1]), BLUE, 1.3); path(s.map((_, i) => [cx + col.east[i] * k2, cy + col.north[i] * k2]), GREEN, 1.3);
    p.y = top - H - 6;
  }

  if (on.has('sens') && d.sens) {
    const z = d.sens, r = sensitivity(d, z), lab = (q: keyof typeof SENS_LABEL) => `${SENS_LABEL[q][0]}${SENS_LABEL[q][1] ? ` ${SENS_LABEL[q][1]}` : ''}`;
    page(); title('Sensitivity');
    const body = r.map((q) => [String(q.a), ...(z.b ? [String(q.b ?? '-')] : []), whole(q.reach), whole(q.minIn), whole(q.minTension), whole(q.maxOut), q.maxPct.toFixed(1), whole(q.headIn), q.overpull === null ? '-' : whole(q.overpull)]), n = z.b ? 9 : 8;
    table('What the answer depends on', [lab(z.a), ...(z.b ? [lab(z.b)] : []), 'Deepest ft', 'Lowest in', 'Lowest on wire', 'Highest out', '% of MBL', 'Head in', 'Overpull'], Array<number>(n).fill(1 / n), body);
  }
  if (on.has('field') && d.real?.length) {
    const runs = d.real.filter((r) => !r.off), fits = runs.map((r) => fitRun(d, r)), all = together(fits), blind = blindCheck(d, runs, fits);
    const num = (v: number | null | undefined) => (v === null || v === undefined ? '-' : (v > 0 ? '+' : '') + whole(v)), rng = (q: { mid: number; lo: number; hi: number } | null, dec: number) => (q ? `${q.mid.toFixed(dec)} (${q.lo.toFixed(dec)} to ${q.hi.toFixed(dec)})` : '-');
    page(); title('Weights of real runs');
    const dots = (k1: 'in' | 'out'): Line => ({ label: k1 === 'in' ? 'Read running in' : 'Read pulling out', color: k1 === 'in' ? BLUE : LEAF, dots: true, pts: runs.flatMap((r) => r.points.filter((q) => q.dir === k1 && q.ft <= depth).filter((_, i, v) => v.length * runs.length < 600 || i % Math.ceil((v.length * runs.length) / 600) === 0).map((q) => [q.lb, q.ft] as Pt)) });
    chart('Surface weight, prediction and read', [line('Running in', BLUE, (q) => lb(q.rih)), line('Pulling out', LEAF, (q) => lb(q.pooh)), dots('in'), dots('out')], 'Surface weight (lb)', { h: 300 });
    for (const t of fieldAdvice(all, blind)) p.para(`Check: ${t}.`, { size: 8.5, color: AMBER, gap: 2 });
    table('What each run gave', ['Run', 'Points', 'Off, now', 'After', 'Scale', 'Zero lb', 'Box lb', 'Mu in', 'Mu out', 'Drag'], [0.28, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.08],
      [...fits.map((q) => [q.name, String(q.points), q.straight ? whole(q.straight.rmsNow) : '-', q.straight ? whole(q.straight.rmsFit) : '-', q.straight?.scaled ? q.straight.scale.toFixed(3) : '-', num(q.straight?.zero), q.straight?.sbf === null || !q.straight ? '-' : whole(q.straight.sbf), q.in ? (q.in.atEdge ? 'at limit' : q.in.mu.toFixed(3)) : '-', q.out ? (q.out.atEdge ? 'at limit' : q.out.mu.toFixed(3)) : '-', q.drag ? (q.drag.atEdge ? 'at limit' : q.drag.factor.toFixed(2)) : '-'])]);
    p.para('Off, now and After: how far the readings in the straight hole are from the prediction, lb. Scale, Zero and Box: the weight indicator and the stuffing box. Mu: the friction found below, with those taken out.', { size: 7.5, color: GREY, gap: 2 });
    pairs([['Indicator scale', rng(all.scale, 3)], ['Stuffing box, lb', rng(all.sbf, 0)], ['Friction in', rng(all.in, 3)], ['Friction out', rng(all.out, 3)], ['Zero, lb', rng(all.zero, 0)], ['Drag while pumping', rng(all.drag, 2)]]);
    table('Read less predicted, lb', ['Run', 'Part of the well', 'ft', 'In, now', 'Out, now', 'In, after', 'Out, after'], [0.28, 0.2, 0.16, 0.09, 0.09, 0.09, 0.09], fits.flatMap((q) => q.zones.map((z) => [q.name, z.label, `${whole(z.from)} to ${whole(z.to)}`, num(z.inNow), num(z.outNow), num(z.inFit), num(z.outFit)])), 7.5);
    if (blind.length) table('Each run predicted from the others, pulling out', ['Run', 'Off as planned', 'Off as found', 'Highest read', 'Highest planned', 'Highest found'], [0.35, 0.13, 0.13, 0.13, 0.13, 0.13], blind.map((q) => [q.name, whole(q.rmsPlan), whole(q.rmsFound), whole(q.read), whole(q.plan), q.found < q.read ? `*${whole(q.found)}` : whole(q.found)]));
    const notes = [...new Set(fits.flatMap((q) => q.notes))];
    if (notes.length) p.para(`${notes.join('. ')}.`, { size: 7.5, color: GREY, gap: 2 });
  }

  // ==== winch operator's notes
  if (on.has('notes')) {
    page(); title("Winch operator's notes");
    pairs([['Well', f.well], ['Weak point, low / high', wp ? `${whole(d.op.wp_low_lb!)} / ${wpHi ? whole(d.op.wp_high_lb!) : '-'} lb` : 'Not given'], ['Wire', [d.wire.grade, d.wire.dia_in ? `${d.wire.dia_in} in` : '', d.wire.serial].filter(Boolean).join(', ')], [`${pw} of the low weak point`, wp ? `${whole((d.op.wp_factor_pct / 100) * d.op.wp_low_lb!)} lb` : 'Not given'], ['Breaking strength', `${whole(d.wire.mbl_lb ?? 0)} lb`], ['Safe operating load', `${whole(workingLimitLb(d.wire) ?? 0)} lb (${d.wire.limit_pct} %)`]]);
    const star = (v: number | null, lm: number) => (v === null ? '-' : v > lm + 0.5 ? `*${whole(v)}` : whole(v));
    table('Surface weight (lb), stretch (ft) and cable head tension (lb)', ['Tool ft', 'In', 'Out', 'Safe load', `${pw} WP`, 'WP low', 'WP high', 'Stretch in', 'Stretch out', 'Head in', 'Head out', 'Pick-up'], [0.09, 0.08, 0.08, 0.09, 0.085, 0.085, 0.085, 0.085, 0.09, 0.075, 0.08, 0.075],
      a.winch.map((q) => [whole(q.depth), star(q.rih, q.sol), star(q.pooh, q.sol), whole(q.sol), star(q.sw70, q.sol), star(q.swLo, q.sol), star(q.swHi, q.sol), q.stIn.toFixed(2), q.stOut.toFixed(2), whole(q.headIn), whole(q.headOut), q.pick === null ? '-' : whole(q.pick)]), 7.5);
    p.para(`* Over the safe operating load: do not pull to this weight. In and Out: the weight running in and pulling out. ${pw} WP, WP low and WP high: the weight when the cable head pulls that share of the weak point. Pick-up: the cable head tension at the safe operating load.`, { size: 7.5, color: GREY, gap: 2 });
  }

  // ==== inputs
  const inputs: ReportPart[] = ['operation', 'options', 'wire', 'friction', 'string', 'casing', 'fluids', 'conditions', 'survey'];
  if (inputs.some((key) => on.has(key))) { page(); title('Input data'); }
  const op = d.op, vary = (dir: 'in' | 'out', one: string) => (op.profile.some((q) => q.dir === dir) ? 'Changes with depth' : one), rate = (v: number) => (v ? `${Math.abs(v)} bpm ${v > 0 ? 'down' : 'up'}` : 'None');
  if (on.has('operation')) {
    sub('Operation');
    pairs([['Calculation depth', `${whole(depth)} ft, to the ${d.well.depth_ref} of the string`], ['Well depth', `${whole(tot.td_ft ?? 0)} ft`], ['Wellhead pressure', `${whole(op.siwhp_psi ?? 0)} psi`], ['Stuffing box, in / out', `${op.sbf_rih_lb} / ${op.sbf_pooh_lb} lb`], ['Speed, in', vary('in', `${op.speed_rih_fpm} ft/min`)], ['Speed, out', vary('out', `${op.speed_pooh_fpm} ft/min`)], ['Flow, in', vary('in', rate(op.rate_rih_bpm))], ['Flow, out', vary('out', rate(op.rate_pooh_bpm))], ['Tractor', vary('in', `${op.tractor_lb} lb`)], ['Winch pull', op.winch_lb ? `${whole(op.winch_lb)} lb` : 'Not given'],
      ['Safe operating load', `${d.wire.limit_pct} % of the breaking strength`], ['Fluid viscosity', `${op.visc_cp} cp`], ['Weak point, low / high', wp || wpHi ? `${wp ? whole(op.wp_low_lb!) : '-'} / ${wpHi ? whole(op.wp_high_lb!) : '-'} lb` : 'Not given'], ['Tension margin', `${op.tool_margin_lb} lb`]]);
  }
  if (on.has('options')) {
    sub('Limits and how it is worked out');
    pairs([['Weak point used', pw], ['Drum crush', `from ${op.crush_threshold_pct} % of MBL, ratio ${op.crush_caution} and ${op.crush_warning}`], ['Wire is slack at', `${op.slack_lb} lb`], ['Stretch by', op.stretch === 'true' ? 'true tension' : 'effective tension'], ['Eccentricity', String(op.ecc)], ['Roughness', `${op.rough_in} in`], ['Force on the end, in / out', `${op.force_in_lb} / ${op.force_out_lb} lb`], ['Gas density', op.gas ? 'worked out' : 'as typed'], ['Worked out from', op.top_ft ? `${whole(op.top_ft)} ft` : 'surface'], ['Step', op.step_ft ? `${op.step_ft} ft` : '82 ft'],
      ...(op.fine_step_ft && op.fine_from_ft !== null && op.fine_to_ft !== null ? [['Finer step', `${op.fine_step_ft} ft, ${whole(op.fine_from_ft)} to ${whole(op.fine_to_ft)} ft`]] as [string, string][] : []), ...(d.tools.some((t) => t.side_lb) ? [['Side force', d.tools.filter((t) => t.side_lb).map((t) => `${t.name} ${t.side_lb} lb`).join(', ')]] as [string, string][] : [])]);
  }
  if (on.has('wire')) {
    sub('Wire'); const wt = d.wire.weight_lb_kft ?? def.weight_lb_kft;
    pairs([['Wire', d.wire.serial], ['Grade', d.wire.grade], ['Diameter', `${d.wire.dia_in ?? '-'} in`], ['Breaking strength (MBL)', `${whole(d.wire.mbl_lb ?? 0)} lb`], ['Weight in air', `${wt ?? '-'} lb/kft`], ['Weight in water', `${d.wire.water_lb_kft ?? (wt ? (wt * waterShare(d.wire)).toFixed(1) : '-')} lb/kft`], ['Stretch', `${d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb ?? '-'} ft/kft/klb`], ['Highest temperature', d.wire.max_temp_f ? `${d.wire.max_temp_f} °F` : 'Not given'], ['Smallest sheave', d.wire.min_sheave_in ? `${d.wire.min_sheave_in} in` : 'Not given'], ['Working limit', `${whole(workingLimitLb(d.wire) ?? 0)} lb (${d.wire.limit_pct} %)`]]);
  }
  if (on.has('friction')) { sub('Friction and band'); pairs([['Wire, in / out', `${d.friction.wire} / ${d.friction.wire_out}`], ['Tools, in / out', `${d.friction.tools} / ${d.friction.tools_out}`], ['Factor', String(d.friction.factor)], ['Band', `friction ±${op.mu_band_pct} %, density ±${op.rho_band_pct} %`]]); }
  if (on.has('friction') && d.friction.sections?.length) table('Friction by depth', ['From ft', 'To ft', 'In', 'Out'], [0.25, 0.25, 0.25, 0.25], d.friction.sections.map((q, i, v) => [whole(i ? v[i - 1].to_ft : 0), whole(q.to_ft), String(q.in), String(q.out)]));
  const four = [0.55, 0.15, 0.15, 0.15], six6 = [0.28, 0.14, 0.14, 0.16, 0.14, 0.14], fluidRows = (v: typeof d.well.fluids) => v.map((g) => [g.name || '-', whole(g.top_ft), whole(g.bottom_ft), op.gas && g.gas_sg ? `gas ${g.gas_sg}` : String(g.density_pcf), String(g.visc_cp ?? op.visc_cp), String(g.factor ?? 1)]);
  if (on.has('string')) table('Tool string, top to bottom', ['Part', 'OD in', 'Length ft', 'Weight lb'], four, d.tools.map((t) => [t.name + (t.rollers_pct ? ` (rollers ${t.rollers_pct} %)` : ''), String(t.od_in ?? '-'), String(t.length_ft ?? '-'), String(t.weight_lb ?? '-')]));
  if (on.has('casing') && d.well.geometry.length) table('Casing and tubing', ['Description', 'Top ft', 'Length ft', 'ID in'], four, d.well.geometry.map((g) => [g.desc || '-', whole(g.top_ft), whole(g.length_ft), String(g.id_in ?? '-')]));
  if (on.has('fluids') && d.well.fluids.length) { table(d.fluids_out ? 'Well fluid, running in' : 'Well fluid', ['Fluid', 'Top ft', 'Bottom ft', 'Density pcf', 'Viscosity cp', 'Factor'], six6, fluidRows(d.well.fluids)); if (d.fluids_out) table('Well fluid, pulling out', ['Fluid', 'Top ft', 'Bottom ft', 'Density pcf', 'Viscosity cp', 'Factor'], six6, fluidRows(d.fluids_out)); }
  if (on.has('conditions')) {
    if (op.temp_surface_f !== null && op.temp_bottom_f !== null) { sub('Temperature'); pairs([['Surface', `${op.temp_surface_f} °F`], ['Bottom of the well', `${op.temp_bottom_f} °F at ${whole(tot.td_ft ?? 0)} ft`], ['Gradient', `${(((op.temp_bottom_f - op.temp_surface_f) / Math.max(1, tot.tvd_ft ?? 1)) * 100).toFixed(2)} °F per 100 ft of TVD`]]); }
    for (const [dir, t] of [['in', 'Conditions on the way in'], ['out', 'Conditions on the way out']] as const) { const r = op.profile.filter((q) => q.dir === dir); if (r.length) table(t, ['From ft', 'To ft', 'Speed ft/min', 'Wellhead psi', 'Flow bpm', 'Tractor lb'], [0.16, 0.16, 0.17, 0.17, 0.17, 0.17], r.map((q, i) => [whole(i ? r[i - 1].to_ft : 0), whole(q.to_ft), whole(q.speed_fpm), whole(q.whp_psi), String(q.rate_bpm), whole(q.tractor_lb)])); }
  }
  if (on.has('survey')) table('Survey data', ['MD ft', 'Inclination', 'Azimuth', 'TVD ft', 'Dogleg per 100 ft'], [0.2, 0.2, 0.2, 0.2, 0.2], s.map((q, i) => [q.md_ft.toFixed(1), q.inc_deg.toFixed(2), q.azi_deg.toFixed(2), col.tvd[i].toFixed(1), col.dls[i].toFixed(2)]));

  // ==== tables
  const w0 = (v: number) => whole(lb(v)), five = [0.2, 0.2, 0.2, 0.2, 0.2], three = [0.34, 0.33, 0.33], wd = (q: ResultRow) => whole(dep(q));
  if (on.has('tension_data')) { page(); title('Tension data'); table('Tension at surface (lb)', ['Depth ft', 'Running in', 'Pulling out', 'Out, low', 'Out, high'], five, rows.map((q, i) => [wd(q), w0(q.rih), w0(q.pooh), lim ? w0(lim[i].poohLo) : '-', lim ? w0(lim[i].poohHi) : '-'])); }
  if (on.has('head_data')) { page(); title('Cable head data'); table('Tension at the cable head (lb)', ['Depth ft', 'Running in', 'Pulling out'], three, rows.map((q) => [wd(q), w0(q.rihHead), w0(q.poohHead)])); }
  if (on.has('stretch_data')) { page(); title('Stretch data'); table('Wire stretch (ft)', ['Depth ft', 'Running in', 'Pulling out'], three, rows.map((q) => [wd(q), ft(q.stRih).toFixed(2), ft(q.stPooh).toFixed(2)])); }
  p.dress('NESR Slickline', o.name, `Prepared ${o.saved}`);
  return p.bytes(`Run prediction · ${o.name} · engine ${ENGINE_VERSION} · planning aid`);
}
