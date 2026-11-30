// What the weights of real runs say about a prediction (6z.85). First the straight hole, where friction hardly matters: the
// weight indicator's scale and zero and the stuffing box. Then, with those taken out, the friction where the well turns, out
// and in, and the drag of the fluid where a pump log gives the rate. The other order puts a wrong scale into the friction.
// A log cannot tell a wrong load cell from a wrong line weight, nor the zero from the wellhead pressure: it says so.
import { calculate, solver, type Solver } from './engine';
import { toEngine, type FieldPoint, type FieldRun, type RunData } from './runData';
import { withParam } from './runExtra';
import { ftToM, kgToLb, whpForceKgf } from './units';

const BBL = 0.158987294928;
export const FIT_MAX = 0.5;
/** Friction counts below the first inclination over this; a straight part needs this much log. */
const KICK_INC = 5, TOP_FT = 600, MIN_SPAN = 2000, MIN_PTS = 6, MOST = 45;

export interface FieldSample { depth: number; ten: number; dir: string; sp?: number; bpm?: number; psi?: number }
const mid = (v: number[]) => { const a = [...v].sort((x, y) => x - y), n = a.length; return n === 0 ? NaN : n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2; };
/** Steady samples of a winch file as one point each 100 ft and way (the middle value), with the speed, and the pump's rate and
 *  pressure when they were logged. Readings taken while the speed was changing are left out. */
export function fieldPoints(samples: FieldSample[], step = 100): FieldPoint[] {
  const bins = new Map<string, FieldSample[]>();
  for (const s of samples) {
    if (s.dir !== 'RIH' && s.dir !== 'POOH') continue;
    const key = `${s.dir}|${Math.floor(s.depth / step)}`, b = bins.get(key);
    if (b) b.push(s); else bins.set(key, [s]);
  }
  return [...bins].flatMap(([k, all]): FieldPoint[] => {
    const v = mid(all.flatMap((s) => (s.sp === undefined ? [] : [s.sp]))), b = Number.isFinite(v) ? all.filter((s) => s.sp === undefined || Math.abs(s.sp - v) <= Math.max(25, v * 0.3)) : all;
    if (b.length < 3) return [];
    const bpm = b.flatMap((s) => (s.bpm === undefined ? [] : [s.bpm])), psi = b.flatMap((s) => (s.psi === undefined ? [] : [s.psi]));
    return [{ ft: Math.round(mid(b.map((s) => s.depth))), lb: Math.round(mid(b.map((s) => s.ten))), dir: k.startsWith('RIH') ? 'in' : 'out', ...(Number.isFinite(v) ? { fpm: Math.round(v) } : {}), ...(bpm.length ? { bpm: Math.round(mid(bpm) * 10) / 10, psi: Math.round(mid(psi)) } : {}) }];
  }).sort((x, y) => x.ft - y.ft).slice(0, 800);
}

/** The surface weight predicted for a point, lb: its own speed, and its own rate and pressure when they were logged. */
export function weightAt(S: Solver, d: RunData, p: FieldPoint): number {
  const dir = p.dir === 'in' ? -1 : 1, o: { speed?: number; rate?: number; whp?: number } = {};
  if (p.fpm) o.speed = ftToM(Math.round(p.fpm / 10) * 10);
  if (p.bpm !== undefined) { o.rate = p.bpm >= 0.2 ? Math.round(p.bpm * 2) / 2 * BBL : 0; if (p.bpm >= 0.2 && p.psi) o.whp = whpForceKgf(p.psi, d.wire.dia_in ?? 0); }
  return kgToLb(S.run(ftToM(p.ft), dir, o).Tsurf);
}
const rms = (v: number[]) => (v.length ? Math.sqrt(v.reduce((a, x) => a + x * x, 0) / v.length) : 0);
const thin = <T,>(v: T[], n = MOST): T[] => (v.length <= n ? v : Array.from({ length: n }, (_, i) => v[Math.round((i * (v.length - 1)) / (n - 1))]));

/** Least squares by the normal equations; null when the points cannot tell the unknowns apart. */
function solve(A: number[][], y: number[]): number[] | null {
  const n = A[0].length, M = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)), A.reduce((s, r, k) => s + r[i] * y[k], 0)]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-9) return null;
    for (let k = 0; k < n; k++) if (k !== i) { const q = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= q * M[i][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

export interface Straight { points: number; from: number; to: number; scale: number; scaled: boolean; zero: number; sbf: number | null; rmsNow: number; rmsFit: number; ok: boolean }
export interface FitSide { used: number; now: number; mu: number; rmsNow: number; rmsFit: number; atEdge: boolean }
export interface DragFit { used: number; factor: number; mu: number; own: boolean; rmsNow: number; rmsFit: number; atEdge: boolean }
export interface Zone { label: string; from: number; to: number; inNow: number | null; outNow: number | null; inFit: number | null; outFit: number | null; points: number }
export interface RunFit { name: string; points: number; kick: number; straight: Straight | null; in: FitSide | null; out: FitSide | null; drag: DragFit | null; zones: Zone[]; notes: string[]; maxRead: number | null; maxPlan: number | null }

const golden = (f: (x: number) => number, a: number, b: number, n: number) => {
  const g = (Math.sqrt(5) - 1) / 2; let x1 = b - g * (b - a), x2 = a + g * (b - a), f1 = f(x1), f2 = f(x2);
  for (let i = 0; i < n; i++) if (f1 < f2) { b = x2; x2 = x1; f2 = f1; x1 = b - g * (b - a); f1 = f(x1); } else { a = x1; x1 = x2; f1 = f2; x2 = a + g * (b - a); f2 = f(x2); }
  return f1 < f2 ? x1 : x2;
};
/** The lowest of f over lo to hi: a coarse look, then closer around it. */
const lowest = (f: (x: number) => number, lo: number, hi: number, step: number) => {
  let best = lo, low = Infinity;
  for (let x = lo; x <= hi + 1e-9; x += step) { const v = f(x); if (v < low) { low = v; best = x; } }
  return golden(f, Math.max(lo, best - step), Math.min(hi, best + step), 7);
};
/** The prediction with a friction one way, and without the runs, so copies are quick. */
const withMu = (d: RunData, dir: 'in' | 'out', mu: number) => { const x = withParam({ ...d, real: undefined }, dir === 'in' ? 'friction_in' : 'friction_out', mu); x.friction.factor = 1; return x; };
/** The prediction with the drag of every fluid running in multiplied. */
export const withDrag = (d: RunData, factor: number): RunData => ({ ...d, fluids_out: d.fluids_out ?? d.well.fluids, well: { ...d.well, fluids: d.well.fluids.map((f) => ({ ...f, factor: (f.factor ?? 1) * factor })) } });
/** The depth where the well first leaves the vertical, ft; null: it never does. */
function kickOf(S: Solver): number | null { for (let m = 0; m <= S.sv.td; m += 5) if (S.sv.at(m).inc > KICK_INC) return m / 0.3048; return null; }

/** One run. */
export function fitRun(d0: RunData, r: FieldRun): RunFit {
  const d: RunData = { ...d0, real: undefined }, S = solver(toEngine(d)), td = S.sv.td / 0.3048, Lt = S.Ltool / 0.3048, kick = kickOf(S) ?? td, notes: string[] = [];
  const pts = r.points.filter((p) => p.ft > Lt + 50 && p.ft <= td + 1);
  const T = new Map<FieldPoint, number>(); const at0 = (p: FieldPoint) => { let v = T.get(p); if (v === undefined) { v = weightAt(S, d, p); T.set(p, v); } return v; };
  const rateOf = (p: FieldPoint) => p.bpm ?? S.conditions(ftToM(p.ft), p.dir === 'in' ? -1 : 1).rate / BBL, pumped = (p: FieldPoint) => Math.abs(rateOf(p)) >= 0.2;

  // the straight hole
  const top = thin(pts.filter((p) => p.ft > TOP_FT && p.ft < kick && !pumped(p)), 160);
  let straight: Straight | null = null;
  const nIn = top.filter((p) => p.dir === 'in').length, nOut = top.length - nIn, fts = top.map((p) => p.ft), span = top.length ? Math.max(...fts) - Math.min(...fts) : 0;
  if (Math.max(nIn, nOut) >= MIN_PTS && span >= 500) {
    const both = nIn >= MIN_PTS && nOut >= MIN_PTS, scaled = span >= MIN_SPAN, sgn = (p: FieldPoint) => (p.dir === 'in' ? -1 : 1);
    const row = (p: FieldPoint) => [...(scaled ? [at0(p)] : []), 1, ...(both ? [sgn(p)] : [])], rhs = (p: FieldPoint) => p.lb - (scaled ? 0 : at0(p));
    const read = (v: number[]) => { let i = 0; const k = scaled ? v[i++] : 1, b = v[i++], s = both ? v[i] : 0; return { k, b, s }; };
    let use = top, x = solve(use.map(row), use.map(rhs));
    if (x) {
      // once more without the readings far off the line
      const v = read(x), e = (p: FieldPoint) => Math.abs(p.lb - (v.k * at0(p) + v.b + v.s * sgn(p))), lim = Math.max(20, 4 * mid(top.map(e)));
      use = top.filter((p) => e(p) <= lim); x = use.length >= MIN_PTS * 2 ? solve(use.map(row), use.map(rhs)) ?? x : x;
      const { k, b, s } = read(x), sbf = both ? (d.op.sbf_rih_lb + d.op.sbf_pooh_lb) / 2 + s / k : null, fit = rms(top.map((p) => p.lb - (k * at0(p) + b + s * sgn(p))));
      straight = { points: top.length, from: Math.min(...fts), to: Math.max(...fts), scale: k, scaled, zero: b, sbf: sbf === null ? null : Math.max(0, sbf), rmsNow: rms(top.map((p) => p.lb - at0(p))), rmsFit: fit,
        ok: k >= 0.7 && k <= 1.3 && Math.abs(b) <= 600 && fit <= 120 };
      if (!both) notes.push(`Only ${nIn ? 'running in' : 'pulling out'} is logged in the straight hole: the stuffing box is not known, and the zero holds it`);
      if (!scaled) notes.push(`The straight part is ${Math.round(span).toLocaleString('en-US')} ft: too short for the scale, taken as right`);
      if (!straight.ok) notes.push(k < 0.7 || k > 1.3 ? `The weights read are ${Math.round(k * 100)} % of those predicted in the straight hole: the string, the line or the log is not the one given` : 'The straight hole does not fit: check the string, the pressure and the fluid');
    }
  }
  if (!straight) notes.push('No straight hole in the log: the scale and zero are not known, so a friction found would hold their error');

  const st = straight?.ok ? straight : null, half = st?.sbf === null || st?.sbf === undefined ? 0 : (st.sbf - (d.op.sbf_rih_lb + d.op.sbf_pooh_lb) / 2) * st.scale;
  /** The reading with the scale, the zero and the stuffing box taken out. */
  const clean = (p: FieldPoint) => (st ? (p.lb - st.zero - half * (p.dir === 'in' ? -1 : 1)) / st.scale : p.lb);
  const below = pts.filter((p) => p.ft > kick + 100);
  const side = (dir: 'in' | 'out'): FitSide | null => {
    const use = thin(below.filter((p) => p.dir === dir && !pumped(p)));
    if (!st || use.length < MIN_PTS) return null;
    const y = use.map(clean), err = (mu: number) => { const x = withMu(d, dir, mu), q = solver(toEngine(x)); return rms(use.map((p, i) => weightAt(q, x, p) - y[i])); };
    const mu = Math.round(lowest(err, 0, FIT_MAX, 0.05) * 1000) / 1000;
    return { used: use.length, now: dir === 'in' ? d.friction.wire : d.friction.wire_out, mu, rmsNow: rms(use.map((p) => p.lb - at0(p))), rmsFit: err(mu), atEdge: mu <= 0.005 || mu >= FIT_MAX - 0.005 };
  };
  const out = side('out'), inn = side('in');

  // the drag while pumping, with the friction found
  let drag: DragFit | null = null;
  const pumpedPts = thin(pts.filter((p) => p.dir === 'in' && p.bpm !== undefined && p.bpm >= 0.2 && p.ft > TOP_FT));
  const planned = below.some((p) => p.dir === 'in' && p.bpm === undefined && pumped(p));
  if (planned) notes.push('Pumped down with no pump log: those weights are left out');
  if (st && pumpedPts.length >= MIN_PTS && d.well.fluids.length) {
    const ownMu = inn && !inn.atEdge, mu = ownMu ? inn.mu : out && !out.atEdge ? out.mu : null;
    if (mu === null) notes.push('The drag needs a friction first: none was found');
    else {
      const y = pumpedPts.map(clean), b = withMu(d, 'in', mu), err = (k: number) => { const x = withDrag(b, k), q = solver(toEngine(x)); return rms(pumpedPts.map((p, i) => weightAt(q, x, p) - y[i])); };
      const f = Math.round(lowest(err, 0.2, 2.6, 0.3) * 100) / 100;
      drag = { used: pumpedPts.length, factor: f, mu, own: !!ownMu, rmsNow: rms(pumpedPts.map((p) => p.lb - at0(p))), rmsFit: err(f), atEdge: f <= 0.22 || f >= 2.58 };
      if (!ownMu) notes.push('The friction in was pumped all the way: the drag is found with the friction out in its place');
    }
  }

  // read less predicted, by part of the well, before and after
  const muIn = inn && !inn.atEdge ? inn.mu : null, muOut = out && !out.atEdge ? out.mu : null;
  let x: RunData = { ...d, friction: { ...d.friction } };
  if (muIn !== null) x = withMu(x, 'in', muIn);
  if (muOut !== null) x = withMu(x, 'out', muOut);
  if (drag && !drag.atEdge) x = withDrag(x, drag.factor);
  const Q = solver(toEngine(x)), fitted = (p: FieldPoint) => { const w = weightAt(Q, x, p); return st ? st.scale * w + st.zero + half * (p.dir === 'in' ? -1 : 1) : w; };
  let steep: number | null = null; for (let m = kick * 0.3048; m <= S.sv.td; m += 5) if (S.sv.at(m).inc >= 80) { steep = m / 0.3048; break; }
  const cuts: [string, number, number][] = [['Straight, upper half', TOP_FT, kick / 2], ['Straight, lower half', kick / 2, kick], ['Build', kick, steep ?? td], ['Horizontal', steep ?? td, td + 1]];
  const zones = cuts.flatMap(([label, a, b]): Zone[] => {
    const z = pts.filter((p) => p.ft >= a && p.ft < b && b - a > 200);
    if (z.length < 3) return [];
    const diff = (dir: string, f: (p: FieldPoint) => number) => { const v = thin(z.filter((p) => p.dir === dir), 20).map((p) => p.lb - f(p)); return v.length >= 3 ? Math.round(mid(v)) : null; };
    return [{ label, from: Math.round(a), to: Math.round(Math.min(b, td)), points: z.length, inNow: diff('in', at0), outNow: diff('out', at0), inFit: st ? diff('in', fitted) : null, outFit: st ? diff('out', fitted) : null }];
  });
  const outs = pts.filter((p) => p.dir === 'out');
  return { name: r.name, points: pts.length, kick, straight, in: inn, out, drag, zones, notes, maxRead: outs.length ? Math.max(...outs.map((p) => p.lb)) : null, maxPlan: outs.length ? Math.max(...thin(outs, 60).map(at0)) : null };
}

export interface Spread { n: number; mid: number; lo: number; hi: number }
export interface FieldAll { scale: Spread | null; zero: Spread | null; sbf: Spread | null; in: Spread | null; out: Spread | null; drag: Spread | null }
export const spread = (v: number[], dec = 3): Spread | null => { const r = (x: number) => Number(x.toFixed(dec)); return v.length ? { n: v.length, mid: r(mid(v)), lo: r(Math.min(...v)), hi: r(Math.max(...v)) } : null; };
/** The runs together: the middle value and the range of each. Only what was found, never a value at a limit. */
export function together(fits: RunFit[]): FieldAll {
  const ok = fits.flatMap((f) => (f.straight?.ok ? [f.straight] : [])), mus = (k: 'in' | 'out') => fits.flatMap((f) => { const s = f[k]; return s && !s.atEdge ? [s.mu] : []; });
  return { scale: spread(ok.filter((s) => s.scaled).map((s) => s.scale)), zero: spread(ok.map((s) => s.zero), 0), sbf: spread(ok.flatMap((s) => (s.sbf === null ? [] : [s.sbf])), 0), in: spread(mus('in')), out: spread(mus('out')), drag: spread(fits.flatMap((f) => (f.drag && !f.drag.atEdge ? [f.drag.factor] : [])), 2) };
}
/** The prediction with what was found: friction, stuffing box and drag. Never the scale or the zero, which are the indicator's. */
export function applyFound(d: RunData, f: { in?: number | null; out?: number | null; sbf?: number | null; drag?: number | null }): RunData {
  let x: RunData = { ...d, friction: { ...d.friction } };
  // a single figure for all depths only for the way that was found
  if (f.in !== null && f.in !== undefined) { x = withParam(x, 'friction_in', f.in); }
  if (f.out !== null && f.out !== undefined) { x = withParam(x, 'friction_out', f.out); }
  if (x.friction.factor !== 1 && (f.in !== undefined || f.out !== undefined)) {
    const k = x.friction.factor, keepIn = f.in === null || f.in === undefined, keepOut = f.out === null || f.out === undefined, r = (v: number) => Math.round(Math.min(1, v) * 1000) / 1000;
    // the factor goes into the figures that were not found, so they stay as they were
    x = { ...x, friction: { ...x.friction, factor: 1, ...(keepIn ? { wire: r(x.friction.wire * k), tools: r(x.friction.tools * k) } : {}), ...(keepOut ? { wire_out: r(x.friction.wire_out * k), tools_out: r(x.friction.tools_out * k) } : {}),
      ...(x.friction.sections ? { sections: x.friction.sections.map((s) => ({ ...s, in: keepIn ? r(s.in * k) : s.in, out: keepOut ? r(s.out * k) : s.out })) } : {}) } };
  }
  if (f.sbf !== null && f.sbf !== undefined) x = { ...x, op: { ...x.op, sbf_rih_lb: Math.round(f.sbf), sbf_pooh_lb: Math.round(f.sbf) } };
  if (f.drag !== null && f.drag !== undefined && f.drag !== 1) { const y = withDrag(x, f.drag); x = { ...y, well: { ...y.well, fluids: y.well.fluids.map((q) => ({ ...q, factor: Math.round(Math.max(0.1, Math.min(3, q.factor ?? 1)) * 100) / 100 })) } }; }
  return x;
}
/** The highest weight pulling out, lb. */
export const highestOut = (d: RunData) => kgToLb(Math.max(...calculate(toEngine({ ...d, real: undefined }), { coarse: true }).rows.map((r) => r.pooh)));

export interface Blind { name: string; rmsPlan: number; rmsFound: number; read: number; plan: number; found: number }
/** Each run pulling out predicted from what the other runs gave: what the values are worth on a run they have not seen. */
export function blindCheck(d0: RunData, runs: FieldRun[], fits: RunFit[]): Blind[] {
  const d: RunData = { ...d0, real: undefined }, have = runs.map((r, i) => ({ r, f: fits[i] })).filter((x) => x.f?.straight?.ok && x.f.out && !x.f.out.atEdge);
  if (have.length < 3) return [];
  const S0 = solver(toEngine(d));
  return have.map(({ r, f }) => {
    const o = together(have.filter((x) => x.f !== f).map((x) => x.f)), k = o.scale?.mid ?? 1, b = o.zero?.mid ?? 0, x = applyFound(d, { out: o.out!.mid, sbf: o.sbf?.mid ?? null }), S = solver(toEngine(x));
    const use = thin(r.points.filter((p) => p.dir === 'out' && p.ft > TOP_FT && ftToM(p.ft) <= S.sv.td), 90), plan = use.map((p) => weightAt(S0, d, p)), found = use.map((p) => k * weightAt(S, x, p) + b);
    return { name: r.name, rmsPlan: Math.round(rms(use.map((p, i) => p.lb - plan[i]))), rmsFound: Math.round(rms(use.map((p, i) => p.lb - found[i]))), read: Math.max(...use.map((p) => p.lb)), plan: Math.round(Math.max(...plan)), found: Math.round(Math.max(...found)) };
  });
}
/** In words, for the page and the report. */
export function fieldAdvice(a: FieldAll, blind: Blind[]): string[] {
  const out: string[] = [], pc = (x: number) => `${Math.round(x * 100)} %`;
  if (a.scale && (a.scale.mid < 0.95 || a.scale.mid > 1.05)) out.push(`In the straight hole the indicator reads ${pc(a.scale.mid)} of the weight predicted (${pc(a.scale.lo)} to ${pc(a.scale.hi)}). Check the load cell calibration, the sheave angle and the weight of the line. It is not put into the friction`);
  if (a.zero && Math.abs(a.zero.mid) > 100) out.push(`The weight reads ${Math.abs(a.zero.mid)} lb too ${a.zero.mid < 0 ? 'low' : 'high'} at every depth: the indicator's zero, or a wellhead pressure other than the one typed`);
  if (a.out && a.out.n >= 2 && a.out.hi - a.out.lo > 0.12) out.push('The friction out is not the same from run to run: look for what changed between them');
  const under = blind.filter((b) => b.found < b.read);
  if (under.length) out.push(`Predicted from the other runs, ${under.length} of ${blind.length} came out under the highest weight really read, by up to ${Math.max(...under.map((b) => b.read - b.found))} lb. Keep the planned weights for the limits`);
  return out;
}
