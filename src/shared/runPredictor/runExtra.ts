// More about a run (6z.82): the jars, a weight read at surface, how fast it can go in, the pump rate it needs, choosing a weak
// point, how deep it can go, whether the string passes the curves, what the answer depends on, and the friction of a real
// job. ft, lb and bpm outside; the engine's metric inside. Client safe.
import { calculate, depthGrid, solver, type Solver } from './engine';
import type { RunPredictorInput } from './types';
import { toEngine, workingLimitLb, type FieldPoint, type RunData, type SensParam, type SensSetup } from './runData';
import { ftToM, kgToLb, lbToKg, mToFt, whpForceKgf } from './units';

const BBL = 0.158987294928, lb = kgToLb, ft = mToFt;

// ---- jars
export interface JarRow { depth: number; low: { head: number; sw: number }; high: { head: number; sw: number } }
export interface JarLoads { name: string; low: number; high: number; rows: JarRow[] }
/** The pull that fires each jar with a setting: the jar's force, plus what hangs between it and the cable head. */
export function jarLoads(d: RunData, inp: RunPredictorInput, maxD: number, depths: number[], S: Solver = solver(inp)): JarLoads[] {
  return d.tools.flatMap((t, k) => {
    if (!t.jar_low_lb) return [];
    const low = t.jar_low_lb, high = Math.max(low, t.jar_high_lb ?? low);
    return [{ name: t.name, low, high, rows: depths.map((D0) => {
      const D = Math.min(D0, maxD), above = S.hang(D, 1, k), at = (f: number) => { const head = lbToKg(f) + above; return { head: lb(head), sw: lb(S.run(D, 1, { head }).Tsurf) }; };
      return { depth: ft(D), low: at(low), high: at(high) };
    }) }];
  });
}

// ---- a weight read at surface
export interface RunAtDepth { depth: number; head: number | null; bottom: number; stretch: number; wpPct: number | null; topTension: number; limitPct: number }
/** The pull at the cable head and at the bottom of the string, for a weight read at surface. */
export function runAtDepth(d: RunData, inp: RunPredictorInput): RunAtDepth | null {
  if (d.op.read_lb === null) return null;
  const S = solver(inp), dir = d.op.read_dir === 'in' ? -1 : 1, D = Math.min(d.op.read_ft ? ftToM(d.op.read_ft) : inp.op.maxDepth || S.sv.td, S.sv.td), head = S.headFor(D, dir, lbToKg(d.op.read_lb));
  if (head === null) return { depth: ft(D), head: null, bottom: 0, stretch: 0, wpPct: null, topTension: 0, limitPct: 0 };
  const r = S.run(D, dir, { head }), wp = d.op.wp_low_lb ? S.wpAt(r.head, inp.op.wpLow) : 0, top = lb(r.Tsurf + Math.max(0, r.whp - dir * r.sbf)), limit = workingLimitLb(d.wire) ?? 0;
  return { depth: ft(D), head: lb(head), bottom: lb(head - S.hang(D, dir, inp.tools.length - 1)), stretch: ft(r.stretch), wpPct: wp ? (head / wp) * 100 : null, topTension: top, limitPct: limit ? (top / limit) * 100 : 0 };
}

// ---- limits on the way in
export interface LimitsRow { depth: number; speed: number | null; pump: number | null }
const goes = (S: Solver, inp: RunPredictorInput, D: number, o: { speed?: number; rate?: number; whp?: number }) => { const r = S.run(D, -1, o); return r.minT > (inp.op.slack ?? 0) && r.Tsurf > 0; };
/** At each depth: the highest speed before the wire goes slack (null: it does at any speed), and the least pump rate that keeps
 *  it tight (0: none needed; null: none up to 20 bpm). With a table of wellhead pressure by rate, that pressure is used. */
export function inLimits(d: RunData, inp: RunPredictorInput, depths: number[], S: Solver = solver(inp)): LimitsRow[] {
  const cap = ftToM(d.op.max_speed_fpm), wet = d.well.fluids.some((f) => f.density_pcf > 0) && d.well.geometry.some((g) => g.id_in), tab = d.op.pump, dia = d.wire.dia_in ?? 0;
  const whp = (bpm: number) => {
    if (!tab.length) return undefined;
    const i = tab.findIndex((r) => bpm <= r.bpm), a = i < 0 ? tab[tab.length - 1] : tab[Math.max(0, i - 1)], b = i < 0 ? a : tab[i];
    return whpForceKgf(b.bpm > a.bpm ? a.psi + ((bpm - a.bpm) / (b.bpm - a.bpm)) * (b.psi - a.psi) : b.psi, dia);
  };
  return depths.map((D) => {
    let speed: number | null = null;
    if (goes(S, inp, D, { speed: 0 })) { let lo = 0, hi = cap; if (goes(S, inp, D, { speed: cap })) lo = cap; else for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (goes(S, inp, D, { speed: m })) lo = m; else hi = m; } speed = lo; }
    let pump: number | null = null;
    const ok = (q: number) => goes(S, inp, D, { rate: q * BBL, whp: whp(q) });
    if (ok(0)) pump = 0;
    else if (wet) for (let q = 1; q <= 20; q++) if (ok(q)) { let lo = q - 1, hi = q; for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; } pump = hi; break; }
    return { depth: ft(D), speed: speed === null ? null : ft(speed), pump };
  });
}

// ---- choosing a weak point
export interface WeakPoint { depth: number; low: number | null; high: number | null; lowCold: number | null; highCold: number | null; ok: boolean | null }
/** The weak point that lets the wire work to the first share of its strength and parts before the second, at the target
 *  depth. Cold: the rating to pick, as it is lower downhole. */
export function weakPoint(d: RunData, inp: RunPredictorInput, maxD: number, S: Solver = solver(inp)): WeakPoint {
  const r = S.run(maxD, 1), at = (pct: number) => { const t = lbToKg(((d.wire.mbl_lb ?? 0) * pct) / 100) - Math.max(0, r.whp - r.sbf); return S.pickUp(maxD, t); };
  const a = at(d.op.wps_normal_pct), b = at(d.op.wps_break_pct), k = S.wpAt(r.head, 1) || 1, low = a === null ? null : lb(a), high = b === null ? null : lb(b);
  const have = d.op.wp_low_lb, hi = d.op.wp_high_lb ?? have;
  return { depth: ft(maxD), low, high, lowCold: low === null ? null : low / k, highCold: high === null ? null : high / k, ok: have && hi && low !== null && high !== null ? have * k >= low && hi * k <= high : null };
}

// ---- how deep
export interface Reach { depth: number; td: number; why: string | null; way: 'in' | 'out' | null }
/** The deepest point of the survey the string goes to and comes back from, and what stops it. */
export function deepest(inp: RunPredictorInput, S: Solver = solver(inp), coarse = false): Reach {
  const td = S.sv.td, slack = inp.op.slack ?? 0, sol = inp.op.sol ?? 0;
  const why = (D: number): { why: string; way: 'in' | 'out' } | null => {
    const r = S.run(D, -1);
    if (r.Tsurf <= 0) return { why: 'it does not go in against the pressure and the stuffing box', way: 'in' };
    if (r.minT <= slack) return { why: 'the wire goes slack', way: 'in' };
    const p = S.run(D, 1);
    return sol && p.Tsurf > sol - Math.max(0, p.whp - p.sbf) ? { why: 'pulling out passes the safe operating load', way: 'out' } : null;
  };
  let prev = 0;
  for (const D of depthGrid(td, inp.well, undefined, S.Ltool, coarse)) {
    const w = why(D);
    if (w) { let lo = prev, hi = D; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (why(m)) hi = m; else lo = m; } return { depth: ft(lo), td: ft(td), ...w }; }
    prev = D;
  }
  return { depth: ft(td), td: ft(td), why: null, way: null };
}

// ---- passing the curves
export interface Fit { from: string; to: string; len: number; od: number; ft: number; need: number; gap: number }
/** Each rigid length of the string (between knuckles) against the curves of the well: what the curve takes (in) and the
 *  clearance there (in). A bar of length L in a curve of radius R takes L²/8R across. */
export function toolFit(d: RunData, inp: RunPredictorInput): { parts: Fit[]; worst: Fit | null } {
  const S = solver(inp), depth = Math.min(inp.op.maxDepth || S.sv.td, S.sv.td), R = Math.PI / 180, parts: Fit[] = [];
  if (!d.well.geometry.some((g) => g.id_in)) return { parts, worst: null };
  const groups: { i: number; j: number }[] = [];
  let start = 0;
  d.tools.forEach((t, i) => { if (t.kind === 'knuckle') { if (i > start) groups.push({ i: start, j: i - 1 }); start = i + 1; } });
  if (start < d.tools.length) groups.push({ i: start, j: d.tools.length - 1 });
  for (const g of groups) {
    const list = d.tools.slice(g.i, g.j + 1), L = ftToM(list.reduce((a, t) => a + (t.length_ft ?? 0), 0)), od = Math.max(0, ...list.map((t) => t.od_in ?? 0));
    if (!L || !od) continue;
    let w: Fit | null = null;
    for (let md = 0; md + L <= depth; md += Math.max(1.5, L / 4)) {
      const a = S.sv.at(md), b = S.sv.at(md + L), bend = Math.acos(Math.max(-1, Math.min(1, Math.cos((b.inc - a.inc) * R) - Math.sin(a.inc * R) * Math.sin(b.inc * R) * (1 - Math.cos((b.azi - a.azi) * R)))));
      let H = Infinity; for (const x of [0, 0.25, 0.5, 0.75, 1]) { const v = S.bore(md + L * x); if (v > 0) H = Math.min(H, v); }
      if (!Number.isFinite(H)) continue;
      const need = ((L * bend) / 8) / 0.0254, gap = H / 0.0254 - od;
      if (!w || need - gap > w.need - w.gap) w = { from: list[0].name, to: list[list.length - 1].name, len: ft(L), od, ft: ft(md + L / 2), need, gap };
    }
    if (w) parts.push(w);
  }
  return { parts, worst: parts.reduce<Fit | null>((a, p) => (!a || p.need - p.gap > a.need - a.gap ? p : a), null) };
}

// ---- what the answer depends on
export const SENS_LABEL: Record<SensParam, [string, string]> = { depth: ['Depth', 'ft'], friction_in: ['Friction, in', ''], friction_out: ['Friction, out', ''], whp: ['Wellhead pressure', 'psi'], density: ['Fluid density', 'pcf'], flow_in: ['Flow, in', 'bpm'], speed_in: ['Speed, in', 'ft/min'], string: ['String weight', 'lb'], force_in: ['Force on the end, in', 'lb'], mbl: ['Breaking strength', 'lb'] };
export interface SensRow { a: number; b: number | null; reach: number; minIn: number; minTension: number; maxOut: number; maxPct: number; headIn: number; overpull: number | null }
/** A prediction with one input changed. */
export function withParam(d: RunData, k: SensParam, v: number): RunData {
  const x = structuredClone(d), W = x.tools.reduce((a, t) => a + (t.weight_lb ?? 0), 0);
  if (k === 'depth') x.op.max_depth_ft = v;
  else if (k === 'friction_in') { x.friction.wire = x.friction.tools = v; x.friction.sections?.forEach((r) => { r.in = v; }); }
  else if (k === 'friction_out') { x.friction.wire_out = x.friction.tools_out = v; x.friction.sections?.forEach((r) => { r.out = v; }); }
  else if (k === 'whp') { x.op.siwhp_psi = v; x.op.profile.forEach((r) => { r.whp_psi = v; }); }
  else if (k === 'density') { x.well.fluids.forEach((f) => { f.density_pcf = v; delete f.gas_sg; }); x.fluids_out?.forEach((f) => { f.density_pcf = v; delete f.gas_sg; }); if (!x.well.fluids.length) x.well.fluids = [{ top_ft: 0, bottom_ft: 60000, name: '', density_pcf: v }]; }
  else if (k === 'flow_in') { x.op.rate_rih_bpm = v; x.op.profile.forEach((r) => { if (r.dir === 'in') r.rate_bpm = v; }); }
  else if (k === 'speed_in') { x.op.speed_rih_fpm = v; x.op.profile.forEach((r) => { if (r.dir === 'in') r.speed_fpm = v; }); }
  else if (k === 'string') { if (W > 0) x.tools.forEach((t) => { t.weight_lb = (t.weight_lb ?? 0) * (v / W); }); }
  else if (k === 'force_in') x.op.force_in_lb = v;
  else x.wire.mbl_lb = v;
  return x;
}
export function sensitivity(d: RunData, set: SensSetup): SensRow[] {
  return set.av.flatMap((a) => (set.b && set.bv.length ? set.bv : [null]).map((b): SensRow => {
    const x = b === null ? withParam(d, set.a, a) : withParam(withParam(d, set.a, a), set.b!, b), inp = toEngine(x), r = calculate(inp, { coarse: true }), S = solver(inp), last = r.rows[r.rows.length - 1], p = S.run(last.D, 1), limit = inp.op.sol ?? 0, pick = limit ? S.pickUp(last.D, limit - Math.max(0, p.whp - p.sbf)) : null;
    const top = Math.max(...r.rows.map((q) => q.pooh + Math.max(0, q.whpOut - inp.op.sbfPooh)));
    return { a, b, reach: deepest(inp, S, true).depth, minIn: lb(r.minRih), minTension: lb(Math.min(...r.rows.map((q) => q.minIn))), maxOut: lb(r.maxPooh), maxPct: x.wire.mbl_lb ? (lb(top) / x.wire.mbl_lb) * 100 : 0, headIn: lb(last.rihHead), overpull: pick === null ? null : lb(pick - last.poohHead) };
  }));
}

// ---- the friction of a real job
/** Steady samples of a winch file as one point each 100 ft and direction (the middle value). */
export function fieldPoints(samples: { depth: number; ten: number; dir: string }[], step = 100): FieldPoint[] {
  const bins = new Map<string, { ft: number[]; lb: number[] }>();
  for (const s of samples) {
    if (s.dir !== 'RIH' && s.dir !== 'POOH') continue;
    const key = `${s.dir}|${Math.floor(s.depth / step)}`, b = bins.get(key) ?? { ft: [], lb: [] };
    b.ft.push(s.depth); b.lb.push(s.ten); bins.set(key, b);
  }
  const mid = (v: number[]) => { const a = [...v].sort((x, y) => x - y); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
  return [...bins].filter(([, b]) => b.lb.length >= 3).map(([k, b]): FieldPoint => ({ ft: Math.round(mid(b.ft)), lb: Math.round(mid(b.lb)), dir: k.startsWith('RIH') ? 'in' : 'out' })).sort((x, y) => x.ft - y.ft).slice(0, 1200);
}
export interface FitSide { used: number; now: number; mu: number; rmsNow: number; rmsFit: number; atEdge: boolean }
export interface FrictionFit { in: FitSide | null; out: FitSide | null; stuffing: { points: number; offset: number; sbf: number } | null }
export const FIT_MAX = 0.5;
/** The friction that brings the prediction closest to the weights read on the job, in and out on their own. Only points
 *  where the well is over `minInc` count: above them friction hardly matters. Those above give the weight indicator's offset
 *  and the stuffing box instead, when there are some both ways. */
export function fitFriction(d: RunData, points: FieldPoint[], minInc = 5): FrictionFit {
  const base = toEngine(d), S0 = solver(base), inc = (md: number) => S0.sv.at(md).inc, deep = (p: FieldPoint) => ftToM(p.ft) <= S0.sv.td && ftToM(p.ft) > S0.Ltool;
  // friction matters below the first depth over the limit
  let kick = Infinity; for (let md = 0; md <= S0.sv.td; md += 5) if (inc(md) > minInc) { kick = md; break; }
  const side = (dir: 'in' | 'out'): FitSide | null => {
    const use = points.filter((p) => p.dir === dir && deep(p) && ftToM(p.ft) > kick);
    if (use.length < 3) return null;
    const rms = (S: Solver) => Math.sqrt(use.reduce((a, p) => a + (lb(S.run(ftToM(p.ft), dir === 'in' ? -1 : 1).Tsurf) - p.lb) ** 2, 0) / use.length);
    const at = (mu: number) => { const x = withParam(d, dir === 'in' ? 'friction_in' : 'friction_out', mu); x.friction.factor = 1; return rms(solver(toEngine(x))); };
    let best = 0, low = Infinity;
    for (let m = 0; m <= FIT_MAX + 1e-9; m += 0.05) { const v = at(m); if (v < low) { low = v; best = m; } }
    for (const st of [0.01, 0.002]) { const c = best; for (let k = -5; k <= 5; k++) { const m = c + k * st; if (m < 0 || m > FIT_MAX) continue; const v = at(m); if (v < low) { low = v; best = m; } } }
    best = Math.round(best * 1000) / 1000;
    return { used: use.length, now: dir === 'in' ? d.friction.wire : d.friction.wire_out, mu: best, rmsNow: rms(S0), rmsFit: low, atEdge: best <= 0.001 || best >= FIT_MAX - 0.001 };
  };
  const top = points.filter((p) => deep(p) && ftToM(p.ft) <= kick && Number.isFinite(p.lb)), off = (dir: 'in' | 'out') => { const v = top.filter((p) => p.dir === dir).map((p) => p.lb - lb(S0.run(ftToM(p.ft), dir === 'in' ? -1 : 1).Tsurf)); return v.length >= 3 ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  const oi = off('in'), oo = off('out');
  return { in: side('in'), out: side('out'), stuffing: oi === null || oo === null ? null : { points: top.length, offset: Math.round((oi + oo) / 2), sbf: Math.max(0, Math.round((d.op.sbf_rih_lb + d.op.sbf_pooh_lb) / 2 + (oo - oi) / 2)) } };
}

// ---- together, for the page and the report
export interface RunExtra { jars: JarLoads[]; read: RunAtDepth | null; limits: LimitsRow[]; weak: WeakPoint; reach: Reach; fit: Fit[] }
export function runExtra(d: RunData, maxDepthFt: number): RunExtra {
  const inp = toEngine(d), S = solver(inp), maxD = Math.min(ftToM(maxDepthFt), S.sv.td), list: number[] = [];
  for (let x = 500; x < maxDepthFt - 1; x += 500) list.push(ftToM(x));
  list.push(maxD);
  const use = list.filter((x) => x >= S.Ltool);
  return { jars: jarLoads(d, inp, maxD, use, S), read: runAtDepth(d, inp), limits: inLimits(d, inp, use, S), weak: weakPoint(d, inp, maxD, S), reach: deepest(inp, S), fit: toolFit(d, inp).parts };
}
