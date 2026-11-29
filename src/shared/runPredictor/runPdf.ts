// The run prediction as a PDF (6z.78; the parts to include are chosen, 6z.79). The job, the answer, its warnings, what was
// assumed and the planning-aid notice are in every report, so a stop can't be left out. The tool string is the Tool String
// Diagram's own sheet (6z.80). Server only: the sheet holds the part pictures.
import { PdfDoc, textWidth } from '../pdf';
import { diagramChecks } from '../diagram';
import { diagramPage } from '../diagramPdf';
import { DEFAULT_PARTS, NOT_VALIDATED, type ReportPart } from './reportParts';
import { ENGINE_VERSION, smallestBore, surveyColumns, wireDefaults, workingLimitLb, type RunAnswer, type RunData, type RunSpecial } from './runData';
import { kgToLb, mToFt } from './units';

type C = [number, number, number];
const GREEN: C = [0.1, 0.36, 0.25], RED: C = [0.75, 0.15, 0.15], BLUE: C = [0.12, 0.35, 0.7], AMBER: C = [0.6, 0.42, 0], GREY: C = [0.4, 0.4, 0.4], BAND: C = [0.95, 0.9, 0.75];
const whole = (n: number) => Math.round(n).toLocaleString('en-US');

export function runPdf(o: { name: string; data: RunData; answer: RunAnswer; special: RunSpecial | null; saved: string; savedAt: string; by: string; parts?: readonly ReportPart[] }): Uint8Array {
  const { data: d, answer: a } = o, k = a.kpis!, rows = a.result!.rows, lim = a.result!.limits;
  const on = new Set<ReportPart>(o.parts ?? DEFAULT_PARTS), depth = k.max_depth_ft || 1;
  const p = new PdfDoc(), L = p.margin, W = p.width - 2 * L;
  const head = (t: string, room = 40) => { p.need(room + 30); p.y -= 20; p.rect(L, p.y - 4, W, 15, GREEN); p.text(L + 5, p.y, t, { size: 9.5, bold: true, color: [1, 1, 1] }); p.y -= 8; };
  p.rect(L, p.y - 30, W, 34, GREEN);
  p.text(L + 8, p.y - 12, 'Run prediction', { size: 15, bold: true, color: [1, 1, 1] });
  p.text(L + 8, p.y - 24, o.name, { size: 9, color: [1, 1, 1] });
  const r = `NESR Slickline · saved ${o.saved} · ${o.by}`;
  p.text(p.width - L - 8 - textWidth(r, 8), p.y - 24, r, { size: 8, color: [1, 1, 1] });
  p.y -= 38;
  /** Text made smaller, then cut, to stay inside its column. */
  const fit = (x: number, y: number, t0: string, width: number, size: number, bold = false, color?: C) => {
    let t = t0, z = size;
    while (z > 6 && textWidth(t, z, bold) > width) z -= 0.25;
    while (t.length > 1 && textWidth(t, z, bold) > width) t = t.slice(0, -1);
    p.text(x, y, t, { size: z, bold, color });
  };
  const f = d.facts, pairs = (list: [string, string][], cols = 4) => {
    for (let i = 0; i < list.length; i += cols) {
      p.need(26); p.y -= 10;
      list.slice(i, i + cols).forEach(([a1, b1], j) => { const x = L + (W / cols) * j; fit(x, p.y, a1, W / cols - 8, 7, false, GREY); fit(x, p.y - 10, b1 || '-', W / cols - 8, 9, true); });
      p.y -= 15;
    }
  };
  const table = (title: string, heads: string[], widths: number[], body: string[][]) => {
    const row = (cells: string[], bold = false) => { p.y -= 11; let x = L; cells.forEach((t, i) => { fit(x + 2, p.y, t, widths[i] * W - 8, 8, bold); x += widths[i] * W; }); p.line(L, p.y - 3, L + W, p.y - 3, 0.88); };
    head(title); row(heads, true);
    for (const b of body) { if (p.y - 13 < p.margin + 24) { p.addPage(); row(heads, true); } row(b); }
  };
  const step = (span: number) => { const s = 10 ** Math.floor(Math.log10((span || 1) / 5)); return [1, 2, 5, 10].map((m) => m * s).find((m) => span / m <= 7) ?? s * 10; };
  /** Two lines against depth, 0 at the top. */
  const chart = (title: string, inV: (q: (typeof rows)[number]) => number, outV: (q: (typeof rows)[number]) => number, opt: { mark?: { v: number; label: string }; band?: boolean; dec?: number } = {}) => {
    const H = 250; head(title, H + 40);
    const x0 = L + 40, y0 = p.y - 16, w = W - 50, fmt = (v: number) => (opt.dec ? v.toFixed(opt.dec) : whole(v));
    const all = rows.flatMap((q) => [inV(q), outV(q)]).concat(opt.mark ? [opt.mark.v] : [], opt.band && lim ? lim.map((q) => kgToLb(q.poohHi)) : []);
    const lo = Math.min(0, ...all), hi = Math.max(1e-6, ...all) * 1.05, X = (v: number) => x0 + ((v - lo) / (hi - lo)) * w, Y = (ft: number) => y0 - (ft / depth) * H, sx = step(hi - lo), sy = step(depth);
    if (opt.band && lim) p.poly([...lim.map((q) => [X(kgToLb(q.poohLo)), Y(mToFt(q.D))] as [number, number]), ...[...lim].reverse().map((q) => [X(kgToLb(q.poohHi)), Y(mToFt(q.D))] as [number, number])], BAND);
    for (let v = Math.ceil(lo / sx) * sx; v <= hi; v += sx) { p.line(X(v), y0, X(v), y0 - H, Math.abs(v) < 1e-9 ? 0.3 : 0.85); const t = fmt(v); p.text(X(v) - textWidth(t, 7) / 2, y0 + 4, t, { size: 7, color: GREY }); }
    for (let v = 0; v <= depth; v += sy) { p.line(x0, Y(v), x0 + w, Y(v), 0.88); p.text(x0 - 5 - textWidth(whole(v), 7), Y(v) - 2, whole(v), { size: 7, color: GREY }); }
    const draw = (g: (q: (typeof rows)[number]) => number, c: C) => { for (let i = 1; i < rows.length; i++) p.stroke(X(g(rows[i - 1])), Y(mToFt(rows[i - 1].D)), X(g(rows[i])), Y(mToFt(rows[i].D)), c, 1.3); };
    draw(inV, RED); draw(outV, BLUE);
    if (opt.mark) p.stroke(X(opt.mark.v), y0, X(opt.mark.v), y0 - H, AMBER, 1.2);
    p.y = y0 - H - 12;
    ([['Running in', RED], ['Pulling out', BLUE], ...(opt.mark ? [[opt.mark.label, AMBER]] : [])] as [string, C][]).reduce((x, [t, c]) => { p.stroke(x, p.y + 3, x + 16, p.y + 3, c, 2); p.text(x + 20, p.y, t, { size: 8 }); return x + 34 + textWidth(t, 8); }, x0);
    p.y -= 4;
  };

  // ---- in every report
  pairs([['DRSS', f.drss_no], ['Ticket', f.ticket_no], ['Well', f.well], ['Field', f.field], ['Client', f.client], ['Rig', f.rig], ['Unit', f.unit_number], ['Date', f.date]]);
  head('Answer');
  pairs([['Highest pull (pulling out)', `${whole(k.max_pooh_lb)} lb at ${whole(k.max_pooh_ft)} ft`], ['Of the wire working limit', `${k.max_pooh_pct} % of ${whole(k.limit_lb)} lb`], ['At depth, in / out', `${whole(k.td_rih_lb)} / ${whole(k.td_pooh_lb)} lb`], ['Depth', `${whole(k.max_depth_ft)} ft`],
    ['Lowest running in', `${whole(k.min_rih_lb)} lb`], ['String weight', `${whole(k.string_weight_lb)} lb`], ['Held up at surface', `${whole(k.surface_need_lb)} lb`], ['Wire stretch at depth', `${k.stretch_ft} ft`],
    ...(on.has('special') && o.special ? [['Least string to run in', o.special.min_string_lb === null ? 'None works' : `${whole(o.special.min_string_lb)} lb`], ['Weak point window', o.special.wp_ok ? `${whole(o.special.wp_min_lb)} to ${whole(o.special.wp_max_lb)} lb` : 'None: the string pulls too much']] as [string, string][] : [])]);
  for (const w of a.warnings) p.para(`${w.level === 'danger' ? 'STOP: ' : 'Check: '}${w.text}.`, { size: 9, bold: w.level === 'danger', color: w.level === 'danger' ? RED : AMBER, gap: 2 });
  if (!a.warnings.length) p.para('No warnings.', { size: 9, color: GREEN });
  p.para(`Assumed: ${a.notes.join('. ')}.`, { size: 8, color: GREY, gap: 2 });
  if (f.comments) p.para(`Comments: ${f.comments}`, { size: 8, gap: 2 });
  p.para(NOT_VALIDATED, { size: 8, bold: true, color: AMBER, gap: 4 });

  // ---- charts and drawings
  if (on.has('tension_chart')) chart('Wire tension at surface (lb) against depth (ft)', (q) => kgToLb(q.rih), (q) => kgToLb(q.pooh), { mark: { v: k.limit_lb, label: `Working limit ${whole(k.limit_lb)} lb` }, band: true });
  if (on.has('head_chart')) chart('Tension at the cable head (lb) against depth (ft)', (q) => kgToLb(q.rihHead), (q) => kgToLb(q.poohHead), d.op.wp_low_lb ? { mark: { v: d.op.wp_low_lb, label: `Weak point low ${whole(d.op.wp_low_lb)} lb` } } : {});
  if (on.has('stretch_chart')) chart('Wire stretch (ft) against depth (ft)', (q) => mToFt(q.stRih), (q) => mToFt(q.stPooh), { dec: 1 });
  const s = d.well.survey, col = surveyColumns(s);
  if (on.has('path')) {
    const H = 190, half = W / 2 - 10; head('Well path', H + 30);
    const top = p.y - 18, away = s.map((_, i) => Math.hypot(col.north[i], col.east[i]));
    const mx = Math.max(1, ...away), mt = Math.max(1, ...col.tvd), k1 = Math.min((half - 30) / mx, H / mt), mr = Math.max(1, ...col.north.map(Math.abs), ...col.east.map(Math.abs)), k2 = (Math.min(half, H) / 2 - 8) / mr, cx = L + W / 2 + 10 + half / 2, cy = top - H / 2;
    p.text(L, p.y - 12, `Vertical section: TVD ${whole(mt)} ft, ${whole(mx)} ft away`, { size: 8, color: GREY }); p.text(L + W / 2 + 10, p.y - 12, `From above, north up: ${whole(mr)} ft to the edge`, { size: 8, color: GREY });
    p.box(L, top - H, half, H, 0.8); p.box(L + W / 2 + 10, top - H, half, H, 0.8); p.line(cx, top, cx, top - H, 0.9); p.line(L + W / 2 + 10, cy, L + W, cy, 0.9);
    for (let i = 1; i < s.length; i++) {
      p.stroke(L + 10 + away[i - 1] * k1, top - col.tvd[i - 1] * k1, L + 10 + away[i] * k1, top - col.tvd[i] * k1, BLUE, 1.3);
      p.stroke(cx + col.east[i - 1] * k2, cy + col.north[i - 1] * k2, cx + col.east[i] * k2, cy + col.north[i] * k2, GREEN, 1.3);
    }
    p.y = top - H - 6;
  }
  // ---- inputs
  const def = wireDefaults(d.wire);
  if (on.has('operation')) {
    head('Operation');
    pairs([['SIWHP', `${whole(d.op.siwhp_psi ?? 0)} psi`], ['Stuffing box, in / out', `${d.op.sbf_rih_lb} / ${d.op.sbf_pooh_lb} lb`], ['Depth', `${whole(depth)} ft to the ${d.well.depth_ref} of the string`], ['Weak point, low / high', d.op.wp_low_lb || d.op.wp_high_lb ? `${d.op.wp_low_lb ?? '-'} / ${d.op.wp_high_lb ?? '-'} lb` : 'Not set']]);
  }
  if (on.has('wire')) {
    head('Wire');
    pairs([['Wire', d.wire.serial], ['Grade and size', `${d.wire.grade} ${d.wire.dia_in ?? ''} in`], ['MBL / working limit', `${whole(d.wire.mbl_lb ?? 0)} / ${whole(workingLimitLb(d.wire) ?? 0)} lb (${d.wire.limit_pct} %)`], ['Weight, stretch (per kft)', `${d.wire.weight_lb_kft ?? def.weight_lb_kft} lb, ${d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb} ft/klb`]]);
  }
  if (on.has('friction')) {
    head('Friction and band');
    pairs([['Wire', String(d.friction.wire)], ['Tools', String(d.friction.tools)], ['Factor', String(d.friction.factor)], ['Band', `friction ±${d.op.mu_band_pct} %, density ±${d.op.rho_band_pct} %`]]);
  }
  const four = [0.55, 0.15, 0.15, 0.15];
  if (on.has('string')) table('Tool string, top to bottom', ['Part', 'OD in', 'Length ft', 'Weight lb'], four, d.tools.map((t) => [t.name + (t.rollers_pct ? ` (rollers ${t.rollers_pct} %)` : ''), String(t.od_in ?? '-'), String(t.length_ft ?? '-'), String(t.weight_lb ?? '-')]));
  if (on.has('casing') && d.well.geometry.length) table('Casing and tubing', ['Description', 'Top ft', 'Length ft', 'ID in'], four, d.well.geometry.map((g) => [g.desc, whole(g.top_ft), whole(g.length_ft), String(g.id_in ?? '-')]));
  if (on.has('fluids') && d.well.fluids.length) table('Fluids', ['Fluid', 'Top ft', 'Bottom ft', 'Density pcf'], four, d.well.fluids.map((g) => [g.name, whole(g.top_ft), whole(g.bottom_ft), String(g.density_pcf)]));
  if (on.has('survey')) table('Well survey', ['MD ft', 'Inclination', 'Azimuth', 'TVD ft', 'Dogleg per 100 ft'], [0.2, 0.2, 0.2, 0.2, 0.2], s.map((q, i) => [q.md_ft.toFixed(1), q.inc_deg.toFixed(2), q.azi_deg.toFixed(2), col.tvd[i].toFixed(1), col.dls[i].toFixed(2)]));

  // ---- tables
  const dep = (q: (typeof rows)[number]) => whole(mToFt(q.D)), lb = (v: number) => whole(kgToLb(v)), five = [0.2, 0.2, 0.2, 0.2, 0.2], three = [0.34, 0.33, 0.33];
  if (on.has('tension_data')) table('Tension at surface (lb)', ['Depth ft', 'Running in', 'Pulling out', 'Out, low', 'Out, high'], five, rows.map((q, i) => [dep(q), lb(q.rih), lb(q.pooh), lim ? lb(lim[i].poohLo) : '-', lim ? lb(lim[i].poohHi) : '-']));
  if (on.has('head_data')) table('Tension at the cable head (lb)', ['Depth ft', 'Running in', 'Pulling out'], three, rows.map((q) => [dep(q), lb(q.rihHead), lb(q.poohHead)]));
  if (on.has('stretch_data')) table('Wire stretch (ft)', ['Depth ft', 'Running in', 'Pulling out'], three, rows.map((q) => [dep(q), mToFt(q.stRih).toFixed(2), mToFt(q.stPooh).toFixed(2)]));
  // ---- the tool string sheet, the same as the Tool String Diagram prints, on a page of its own
  if (on.has('string_drawing') && d.tools.length) {
    const bore = smallestBore(d);
    p.addPage();
    diagramPage(p, {
      style: 'sheet', kind: 'toolstring', run_no: d.run_no ?? 1, rev: 0, status: 'draft', rows: d.tools,
      checks: diagramChecks('toolstring', null, [d.tools], { mpwhp_psi: d.op.siwhp_psi, h2s_ppm: null, min_id_in: bore, wire_in: d.wire.dia_in }),
      job: { client: f.client, well: f.well || null, field: f.field || null, rig: f.rig || null, unit_number: f.unit_number || null, date: f.date || null, ticket_no: f.ticket_no || null, drss_no: f.drss_no || null },
      facts: { siwhp_psi: d.op.siwhp_psi, h2s_ppm: null, min_restriction_in: bore, wire_in: d.wire.dia_in, md_ft: k.max_depth_ft, tvd_ft: null },
      prepared: f.prepared_by ? { by: f.prepared_by, at: o.savedAt } : null, verified: null, reviewed: null,
    });
  }
  return p.bytes(`Run prediction · ${o.name} · engine ${ENGINE_VERSION} · planning aid`);
}
