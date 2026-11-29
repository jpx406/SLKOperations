/**
 * Run Predictor engine (6z.78): wire tension running in and pulling out, from the well survey, the wire and the tool string.
 * Pure TypeScript, no DOM, runs in the Worker or the browser. The physics is the owner's package as received: do not tune it.
 *
 * Model: soft-string, integrated from the tool up to surface in 1 m steps.
 *   per cable element   N  = | w·sinθ·Δs  ±  T·DLS |      (− running in, + pulling out)
 *                       ΔT = w·cosθ·Δs  ±  μ·N
 *   tool elements       T += w_tool·cosθ ± μ_tool·w_tool·sinθ   (rigid, buoyancy from the fluid section)
 *   surface             T_surface = T − WHP_force ± SBF
 *   stretch             Σ T[N]·Δs · k / (1000·5000),  k in m/1000m/5000N
 *
 * Compared with one SmartOffice run (tests/fixtures/LOC1_WELL1.rpr: an 18 kg string, gas, no fluid): surface exact, worst
 * depth 3.3 %. Not yet checked with heavy strings, fluid or real jobs. Flow drag on the tool is not modelled.
 */
import type {
  Friction, FluidSection, LimitRow, ResultRow, RunPredictorInput, RunPredictorResult, SpecialCalc, SurveyStation, Tool, Wire,
} from './types';

export const G = 9.80665;
const STEEL = 7850;              // kg/m3
const R = Math.PI / 180;
const STEP = 1.0;                // m

export interface SurveyFn {
  at(md: number): { inc: number; azi: number };
  tvd: number[];
  dls: number[];                 // deg per 100 ft (SmartOffice "deg/30m"), per station
  td: number;
}

/** DLS by minimum curvature, TVD tangential (as SmartOffice), linear interpolation of inclination/azimuth between stations. */
export function surveyFn(st: SurveyStation[]): SurveyFn {
  if (!st.length) throw new Error('survey is empty');
  const n = st.length;
  const tvd = [0];
  const dls = [0];
  for (let i = 1; i < n; i++) {
    const a = st[i - 1], b = st[i];
    const dm = b.md - a.md;
    const i1 = a.inc * R, i2 = b.inc * R, a1 = a.azi * R, a2 = b.azi * R;
    let cosDL = Math.cos(i2 - i1) - Math.sin(i1) * Math.sin(i2) * (1 - Math.cos(a2 - a1));
    cosDL = Math.max(-1, Math.min(1, cosDL));
    const DL = Math.acos(cosDL);
    // SmartOffice reports TVD with the tangential method (cos of the lower station), reproduced here so the
    // Well Data table matches the original. Tension does not use TVD.
    tvd.push(tvd[i - 1] + dm * Math.cos(i2));
    dls.push(dm > 0 ? (DL / R) * 30.48 / dm : 0);   // SmartOffice labels it deg/30 m but computes per 100 ft
  }
  const at = (md: number) => {
    if (md <= st[0].md) return { inc: st[0].inc, azi: st[0].azi };
    if (md > st[n - 1].md) return { inc: st[n - 1].inc, azi: st[n - 1].azi };
    // the first station at or below md (binary search: this runs for every metre of wire)
    let lo = 1, hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (md <= st[m].md) hi = m; else lo = m + 1; }
    const a = st[lo - 1], b = st[lo];
    const f = (md - a.md) / (b.md - a.md || 1);
    const da = ((b.azi - a.azi + 540) % 360) - 180;
    return { inc: a.inc + f * (b.inc - a.inc), azi: a.azi + f * da };
  };
  return { at, tvd, dls, td: st[n - 1].md };
}

function rhoAt(sections: FluidSection[], md: number): number {
  for (const s of sections) if (md >= s.top && md <= s.bottom) return s.rho || 0;
  return 0;
}

/** Cable weight per metre in a fluid of density rho (linear between the air and fresh-water figures). */
export function cableWeightPerM(wire: Wire, rho: number): number {
  const wa = wire.wAir / 1000, ww = wire.wH2O / 1000;
  return Math.max(0, wa - ((wa - ww) / 1000) * rho);
}

interface Mu { wire: number; tool: Record<string, number>; def: number; factor: number }

interface Traverse { Tsurf: number; Thead: number; stretch: number; head: number; bottom: number }

/** One traverse for a tool position D and direction dir (+1 POOH, −1 RIH). */
function traverse(inp: RunPredictorInput, sv: SurveyFn, D: number, dir: 1 | -1, mu: Mu, rhoScale: number): Traverse {
  const { wire, tools, op, well } = inp;
  const sections = well.sections;
  const muW = mu.wire * mu.factor;
  const Ltool = tools.reduce((s, t) => s + t.len, 0);
  // D is the depth-counter reading, i.e. the wire length in the hole (SmartMonitor compares the .rpr at counter depth,
  // and SmartOffice's stretch table is non-zero at 15 m with a 20 m string). The depth reference only moves the tool.
  const head = Math.min(D, sv.td);
  const bottom = well.depthRef === 'top' ? head + Ltool : Math.max(head, Ltool);

  // tool string, element by element from the bottom
  let T = 0;
  let s = bottom;
  for (let k = tools.length - 1; k >= 0; k--) {
    const t = tools[k];
    const mid = Math.max(0, s - t.len / 2);
    const inc = sv.at(mid).inc * R;
    const rho = rhoAt(sections, mid) * rhoScale;
    const w = t.wt * (1 - rho / STEEL);
    let muT = (mu.tool[t.name] ?? mu.def) * mu.factor;
    if (t.rollers) muT *= 1 - (t.rollersPct || 0) / 100;
    T += w * Math.cos(inc) + dir * muT * w * Math.sin(inc);
    s = Math.max(0, s - t.len);
  }
  const Thead = T;

  // cable
  let stretch = 0;
  s = head;
  let p0 = sv.at(s);
  while (s > 0) {
    const step = Math.min(STEP, s);
    const p1 = sv.at(s - step);
    const im = ((p0.inc + p1.inc) / 2) * R;
    const dinc = (p1.inc - p0.inc) * R;
    const dazi = (((p1.azi - p0.azi + 540) % 360) - 180) * R;
    const dl = Math.sqrt(dinc * dinc + Math.pow(dazi * Math.sin(im), 2));
    const rho = rhoAt(sections, s - step / 2) * rhoScale;
    const w = cableWeightPerM(wire, rho) * step;
    const N = Math.abs(w * Math.sin(im) + dir * T * dl);
    stretch += Math.max(0, T) * G * step * wire.stretch / (1000 * 5000);
    T += w * Math.cos(im) + dir * muW * N;
    s -= step;
    p0 = p1;
  }

  const whp = dir > 0 ? op.whpPooh : op.whpRih;
  const sbf = dir > 0 ? op.sbfPooh : op.sbfRih;
  return { Tsurf: T - whp + dir * sbf, Thead, stretch, head, bottom };
}

/** Depth grid: survey stations, geometry boundaries, every 25 m, and the simulation depth. */
export function depthGrid(maxD: number, well: RunPredictorInput['well']): number[] {
  const set = new Set<number>([0]);
  for (const s of well.survey) if (s.md <= maxD) set.add(+s.md.toFixed(1));
  for (const g of well.geometry) {
    if (g.top <= maxD) set.add(+g.top.toFixed(1));
    const b = g.top + g.len;
    if (b <= maxD) set.add(+b.toFixed(1));
  }
  for (let d = 0; d <= maxD; d += 25) set.add(d);
  set.add(+maxD.toFixed(1));
  return [...set].sort((a, b) => a - b);
}

export function calculate(inp: RunPredictorInput, opts: { limits?: boolean } = {}): RunPredictorResult {
  const sv = surveyFn(inp.well.survey);
  const maxD = inp.op.maxDepth > 0 ? Math.min(inp.op.maxDepth, sv.td) : sv.td;
  const f: Friction = inp.friction;
  const mu: Mu = { wire: f.wire ?? f.def, tool: f.tool || {}, def: f.def, factor: f.factor || 1 };
  const grid = depthGrid(maxD, inp.well);

  const run = (muScale: number, rhoScale: number): ResultRow[] => {
    const m: Mu = { ...mu, factor: mu.factor * muScale };
    return grid.map((D) => {
      const r = traverse(inp, sv, D, -1, m, rhoScale);
      const p = traverse(inp, sv, D, +1, m, rhoScale);
      return {
        D, rih: r.Tsurf, pooh: p.Tsurf, rihHead: r.Thead, poohHead: p.Thead,
        stRih: r.stretch, stPooh: p.stretch, tractor: Math.max(0, -r.Thead), head: r.head,
      };
    });
  };

  const rows = run(1, 1);
  let limits: LimitRow[] | null = null;
  if (opts.limits) {
    const L = inp.op.limits;
    const lo = run(1 - L.muLow / 100, 1 - L.rhoLow / 100);
    const hi = run(1 + L.muHigh / 100, 1 + L.rhoHigh / 100);
    limits = rows.map((b, i) => ({
      D: b.D,
      rihLo: Math.min(lo[i].rih, hi[i].rih), rihHi: Math.max(lo[i].rih, hi[i].rih),
      poohLo: Math.min(lo[i].pooh, hi[i].pooh), poohHi: Math.max(lo[i].pooh, hi[i].pooh),
    }));
  }
  let compression: number | null = null;
  for (const r of rows) if (r.rihHead <= 0) { compression = r.D; break; }
  const last = rows[rows.length - 1];
  return {
    rows, limits, maxD, compression,
    maxPooh: Math.max(...rows.map((r) => r.pooh)), maxPoohHead: Math.max(...rows.map((r) => r.poohHead)),
    minRih: Math.min(...rows.map((r) => r.rih)), minRihHead: Math.min(...rows.map((r) => r.rihHead)),
    tdRih: last.rih, tdPooh: last.pooh, tvd: sv.tvd, dls: sv.dls,
  };
}

/**
 * Special calculations (SmartOffice "Special Calc").
 *  - weak point window: ≥ 1.25 × max expected cable-head POOH, ≤ wire max tension − cable contribution at TD
 *  - minimal tool weight: smallest scaled string weight keeping RIH cable-head tension ≥ margin everywhere and the wire in tension at surface
 */
export function specialCalc(inp: RunPredictorInput, res: RunPredictorResult): SpecialCalc {
  const last = res.rows[res.rows.length - 1];
  const cableAbove = res.tdPooh - last.poohHead;
  const wpMax = inp.wire.maxTension - cableAbove;
  const wpMin = res.maxPoohHead * 1.25;
  const margin = inp.op.toolMargin ?? 20;
  const W0 = inp.tools.reduce((s, t) => s + t.wt, 0);
  const scale = (f: number): RunPredictorInput => ({ ...inp, tools: inp.tools.map((t) => ({ ...t, wt: t.wt * f })) });
  // only running in matters for the weight: the same traverse as calculate(), one direction
  const sv = surveyFn(inp.well.survey);
  const maxD = inp.op.maxDepth > 0 ? Math.min(inp.op.maxDepth, sv.td) : sv.td;
  const grid = depthGrid(maxD, inp.well), fr = inp.friction;
  const mu: Mu = { wire: fr.wire ?? fr.def, tool: fr.tool || {}, def: fr.def, factor: fr.factor || 1 };
  const runsIn = (x: RunPredictorInput) => grid.every((D) => { const r = traverse(x, sv, D, -1, mu, 1); return r.Thead >= margin && r.Tsurf > 0; });
  let lo = 0.01, hi = 10, best: number | null = null;
  for (let i = 0; i < 30; i++) {
    const f = (lo + hi) / 2;
    if (runsIn(scale(f))) { hi = f; best = f; } else lo = f;
  }
  return { wpMin, wpMax, wpOk: wpMax > wpMin, minToolWeight: best === null ? null : best * W0, margin, W0 };
}

/** Warnings shown in the KPI rail and stored with the prediction. */
export function warnings(inp: RunPredictorInput, res: RunPredictorResult): { level: 'danger' | 'warning'; text: string }[] {
  const out: { level: 'danger' | 'warning'; text: string }[] = [];
  const od = Math.max(0, ...inp.tools.map((t) => t.od));
  for (const g of inp.well.geometry) if (g.id > 0 && od >= g.id) out.push({ level: 'danger', text: `Tool OD ${od.toFixed(2)}" ≥ ID ${g.id.toFixed(3)}" of ${g.desc} (top ${g.top} m)` });
  const pct = (res.maxPooh / inp.wire.maxTension) * 100;
  if (pct > 100) out.push({ level: 'danger', text: `Predicted POOH ${res.maxPooh.toFixed(0)} kgf exceeds the wire maximum tension ${inp.wire.maxTension} kgf` });
  else if (pct > 85) out.push({ level: 'warning', text: `Predicted POOH is ${pct.toFixed(0)} % of the wire maximum tension` });
  if (res.compression !== null) out.push({ level: 'danger', text: `Tool string goes into compression at ${res.compression.toFixed(0)} m` });
  if (inp.op.useWp && inp.op.wpLow > 0 && res.maxPoohHead > inp.op.wpLow) out.push({ level: 'warning', text: `Expected cable-head POOH ${res.maxPoohHead.toFixed(0)} kgf exceeds weak point low ${inp.op.wpLow} kgf` });
  return out;
}

export const defaultOperationInputs = (): RunPredictorInput['op'] => ({
  id: 'default', user: '', comments: '',
  fluidRih: 0, fluidPooh: 0, gasRih: 0, gasPooh: 0, speedRih: 50, speedPooh: 50,
  whpRih: 0, whpPooh: 0, sbfRih: 20, sbfPooh: 20,
  wpLow: 0, wpHigh: 0, useWp: false, maxDepth: 0,
  limits: { muLow: 10, muHigh: 10, rhoLow: 5, rhoHigh: 5 }, toolMargin: 20,
});

export const defaultFriction = (): Friction => ({ def: 0.2, wire: 0.2, factor: 1, tool: {} });

export type { Tool };
