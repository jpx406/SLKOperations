// The run prediction as a PDF (6z.78): the answer and its warnings first, then the tension chart, the inputs and the table.
import { PdfDoc, textWidth } from '../pdf';
import { ENGINE_VERSION, wireDefaults, workingLimitLb, type RunAnswer, type RunData, type RunSpecial } from './runData';
import { kgToLb, mToFt } from './units';

type C = [number, number, number];
const GREEN: C = [0.1, 0.36, 0.25], RED: C = [0.75, 0.15, 0.15], BLUE: C = [0.12, 0.35, 0.7], AMBER: C = [0.6, 0.42, 0], GREY: C = [0.4, 0.4, 0.4], BAND: C = [0.95, 0.9, 0.75];
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
export const NOT_VALIDATED = 'Planning aid. The calculation has been compared with one SmartOffice run only, not with field jobs. It does not replace the job program or the operator’s judgement.';

export function runPdf(o: { name: string; data: RunData; answer: RunAnswer; special: RunSpecial | null; saved: string; by: string }): Uint8Array {
  const { data: d, answer: a } = o, k = a.kpis!, rows = a.result!.rows, lim = a.result!.limits;
  const p = new PdfDoc(), L = p.margin, W = p.width - 2 * L;
  const head = (t: string) => { p.need(40); p.y -= 20; p.rect(L, p.y - 4, W, 15, GREEN); p.text(L + 5, p.y, t, { size: 9.5, bold: true, color: [1, 1, 1] }); p.y -= 8; };
  p.rect(L, p.y - 30, W, 34, GREEN);
  p.text(L + 8, p.y - 12, 'Run prediction', { size: 15, bold: true, color: [1, 1, 1] });
  p.text(L + 8, p.y - 24, o.name, { size: 9, color: [1, 1, 1] });
  const r = `NESR Slickline · saved ${o.saved} · ${o.by}`;
  p.text(p.width - L - 8 - textWidth(r, 8), p.y - 24, r, { size: 8, color: [1, 1, 1] });
  p.y -= 38;
  const f = d.facts, pairs = (list: [string, string][], cols = 4) => {
    for (let i = 0; i < list.length; i += cols) {
      p.need(26); p.y -= 10;
      list.slice(i, i + cols).forEach(([a1, b1], j) => { const x = L + (W / cols) * j; p.text(x, p.y, a1, { size: 7, color: GREY }); p.text(x, p.y - 10, (b1 || '-').slice(0, 34), { size: 9, bold: true }); });
      p.y -= 15;
    }
  };
  pairs([['DRSS', f.drss_no], ['Ticket', f.ticket_no], ['Well', f.well], ['Field', f.field], ['Client', f.client], ['Rig', f.rig], ['Unit', f.unit_number], ['Date', f.date]]);

  head('Answer');
  pairs([['Highest pull (pulling out)', `${whole(k.max_pooh_lb)} lb at ${whole(k.max_pooh_ft)} ft`], ['Of the wire working limit', `${k.max_pooh_pct} % of ${whole(k.limit_lb)} lb`], ['At depth, in / out', `${whole(k.td_rih_lb)} / ${whole(k.td_pooh_lb)} lb`], ['Depth', `${whole(k.max_depth_ft)} ft`],
    ['Lowest running in', `${whole(k.min_rih_lb)} lb`], ['String weight', `${whole(k.string_weight_lb)} lb`], ['Held up at surface', `${whole(k.surface_need_lb)} lb`], ['Wire stretch at depth', `${k.stretch_ft} ft`],
    ...(o.special ? [['Least string to run in', o.special.min_string_lb === null ? 'None works' : `${whole(o.special.min_string_lb)} lb`], ['Weak point window', o.special.wp_ok ? `${whole(o.special.wp_min_lb)} to ${whole(o.special.wp_max_lb)} lb` : 'None: the string pulls too much']] as [string, string][] : [])]);
  for (const w of a.warnings) p.para(`${w.level === 'danger' ? 'STOP: ' : 'Check: '}${w.text}.`, { size: 9, bold: w.level === 'danger', color: w.level === 'danger' ? RED : AMBER, gap: 2 });
  if (!a.warnings.length) p.para('No warnings.', { size: 9, color: GREEN });
  p.para(`Assumed: ${a.notes.join('. ')}.`, { size: 8, color: GREY, gap: 2 });
  p.para(NOT_VALIDATED, { size: 8, bold: true, color: AMBER, gap: 4 });

  // tension against depth, 0 at the top
  const H = 260; p.need(H + 60); head('Wire tension at surface (lb) against depth (ft)');
  const x0 = L + 40, y0 = p.y - 16, w = W - 50, depth = k.max_depth_ft || 1;
  const all = rows.flatMap((q) => [kgToLb(q.rih), kgToLb(q.pooh)]).concat(k.limit_lb, lim ? lim.map((q) => kgToLb(q.poohHi)) : []);
  const lo = Math.min(0, ...all), hi = Math.max(...all) * 1.05, X = (v: number) => x0 + ((v - lo) / (hi - lo)) * w, Y = (ft: number) => y0 - (ft / depth) * H;
  const step = (span: number) => { const s = 10 ** Math.floor(Math.log10(span / 5)); return [1, 2, 5, 10].map((m) => m * s).find((m) => span / m <= 7)!; };
  const sx = step(hi - lo), sy = step(depth);
  if (lim) p.poly([...lim.map((q) => [X(kgToLb(q.poohLo)), Y(mToFt(q.D))] as [number, number]), ...[...lim].reverse().map((q) => [X(kgToLb(q.poohHi)), Y(mToFt(q.D))] as [number, number])], BAND);
  for (let v = Math.ceil(lo / sx) * sx; v <= hi; v += sx) { p.line(X(v), y0, X(v), y0 - H, v === 0 ? 0.3 : 0.85); p.text(X(v) - textWidth(whole(v), 7) / 2, y0 + 4, whole(v), { size: 7, color: GREY }); }
  for (let v = 0; v <= depth; v += sy) { p.line(x0, Y(v), x0 + w, Y(v), 0.88); p.text(x0 - 5 - textWidth(whole(v), 7), Y(v) - 2, whole(v), { size: 7, color: GREY }); }
  const draw = (get: (q: (typeof rows)[number]) => number, c: C) => { for (let i = 1; i < rows.length; i++) p.stroke(X(kgToLb(get(rows[i - 1]))), Y(mToFt(rows[i - 1].D)), X(kgToLb(get(rows[i]))), Y(mToFt(rows[i].D)), c, 1.3); };
  draw((q) => q.rih, RED); draw((q) => q.pooh, BLUE);
  p.stroke(X(k.limit_lb), y0, X(k.limit_lb), y0 - H, AMBER, 1.2);
  p.y = y0 - H - 12;
  ([['Running in', RED], ['Pulling out', BLUE], [`Working limit ${whole(k.limit_lb)} lb`, AMBER]] as [string, C][]).reduce((x, [t, c]) => { p.stroke(x, p.y + 3, x + 16, p.y + 3, c, 2); p.text(x + 20, p.y, t, { size: 8 }); return x + 34 + textWidth(t, 8); }, x0);
  p.y -= 4;

  head('Wire and operation');
  const def = wireDefaults(d.wire);
  pairs([['Wire', d.wire.serial], ['Grade and size', `${d.wire.grade} ${d.wire.dia_in ?? ''} in`], ['MBL / working limit', `${whole(d.wire.mbl_lb ?? 0)} / ${whole(workingLimitLb(d.wire) ?? 0)} lb`], ['Weight, stretch (per kft)', `${d.wire.weight_lb_kft ?? def.weight_lb_kft} lb, ${d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb} ft/klb`],
    ['SIWHP', `${whole(d.op.siwhp_psi ?? 0)} psi`], ['Stuffing box, in / out', `${d.op.sbf_rih_lb} / ${d.op.sbf_pooh_lb} lb`], ['Friction, wire / tools', `${d.friction.wire} / ${d.friction.tools}${d.friction.factor !== 1 ? ` x ${d.friction.factor}` : ''}`], ['Band', `friction ±${d.op.mu_band_pct} %, density ±${d.op.rho_band_pct} %`]]);
  const table = (heads: string[], widths: number[], body: string[][]) => {
    const row = (cells: string[], bold = false) => { p.need(13); p.y -= 11; let x = L; cells.forEach((t, i) => { p.text(x + 2, p.y, t.slice(0, Math.floor(widths[i] * W / 4.2)), { size: 8, bold }); x += widths[i] * W; }); p.line(L, p.y - 3, L + W, p.y - 3, 0.88); };
    row(heads, true); body.forEach((b) => row(b));
  };
  head('Tool string, top to bottom');
  table(['Part', 'OD in', 'Length ft', 'Weight lb'], [0.55, 0.15, 0.15, 0.15], d.tools.map((t) => [t.name + (t.rollers_pct ? ` (rollers ${t.rollers_pct} %)` : ''), String(t.od_in ?? '-'), String(t.length_ft ?? '-'), String(t.weight_lb ?? '-')]));
  if (d.well.geometry.length) { head('Casing and tubing'); table(['Description', 'Top ft', 'Length ft', 'ID in'], [0.55, 0.15, 0.15, 0.15], d.well.geometry.map((g) => [g.desc, whole(g.top_ft), whole(g.length_ft), String(g.id_in ?? '-')])); }
  if (d.well.fluids.length) { head('Fluids'); table(['Fluid', 'Top ft', 'Bottom ft', 'Density pcf'], [0.55, 0.15, 0.15, 0.15], d.well.fluids.map((g) => [g.name, whole(g.top_ft), whole(g.bottom_ft), String(g.density_pcf)])); }
  head('Tension table (lb)');
  const every = Math.max(1, Math.ceil(rows.length / 60)), pick = rows.filter((_, i) => i % every === 0 || i === rows.length - 1);
  table(['Depth ft', 'Running in', 'Pulling out', 'Head in', 'Head out', 'Stretch out ft'], [0.17, 0.17, 0.17, 0.16, 0.16, 0.17], pick.map((q) => [whole(mToFt(q.D)), whole(kgToLb(q.rih)), whole(kgToLb(q.pooh)), whole(kgToLb(q.rihHead)), whole(kgToLb(q.poohHead)), mToFt(q.stPooh).toFixed(1)]));
  return p.bytes(`Run prediction · ${o.name} · engine ${ENGINE_VERSION} · planning aid`);
}
