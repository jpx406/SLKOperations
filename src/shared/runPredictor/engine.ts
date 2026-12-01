/**
 * Deployment Simulation engine: wire tension running in and pulling out, from the well survey, the wire and the tool string.
 * Pure TypeScript, no DOM, runs in the Worker or the browser.
 *
 * Model (6z.81): soft string, integrated from the tool up to surface.
 *   per wire element    N  = hypot(T·Δinc − w·sinθ, T·Δazi·sinθ)      (inclination building downwards is positive)
 *                       ΔT = w·cosθ ± μ·N + flow drag                (− running in, + pulling out)
 *   tool elements       T += w·cosθ ± μ·w·sinθ + flow drag           (w: weight in air less the fluid it displaces)
 *   surface             T_surface = T − pressure force ± stuffing box
 *   stretch             Σ (T − pressure·area)·Δs·k + heat
 * The depth is the one of the well's reference: "bottom" puts the cable head a string length above it.
 *
 * Compared with four Cerberus 14.5 runs (tests/runPredictorBenchmark.test.ts) and one SmartOffice run (gas, 18 kg string).
 * The two disagree on how the curve and the weight of the wire add up; the Cerberus reports are followed. Three figures are
 * fitted to those reports: UP, WIRE_V and the weak point's loss with heat (runData). Not checked against field jobs.
 * 6z.82: eccentricity by the published turbulent correlation (Haciislamoglu), friction and fluids by depth and direction,
 * gas density, force on the end, side force on a part.
 */
import type {
  FluidSection, Forces, Friction, GeometryItem, LimitRow, ResultRow, RunPredictorInput, RunPredictorResult, SpecialCalc, SurveyStation, Tool, Wire, WirePoint,
} from './types';

export const G = 9.80665;
const STEEL = 7850;              // kg/m3
const R = Math.PI / 180;
const STEP = 2.0;                // m
export const ROUGH = 0.00186 * 0.0254;  // m, wire and pipe
const UP = 0.64;                 // and when the fluid passes it upwards
const WIRE_V = 0.5;              // share of the wire speed felt by the fluid around it
const HEAT = 7e-6;               // stretch per °F over the surface temperature
const M2 = (dIn: number) => (Math.PI / 4) * (dIn * 0.0254) ** 2;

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

/** Cable weight per metre in a fluid of density rho (linear between the air and fresh-water figures). */
export function cableWeightPerM(wire: Wire, rho: number): number {
  const wa = wire.wAir / 1000, ww = wire.wH2O / 1000;
  return Math.max(0, wa - ((wa - ww) / 1000) * rho);
}

/** Smallest bore at a depth, inch; 0 when it is not known. */
function boreAt(geometry: GeometryItem[], md: number): number {
  let id = 0;
  for (const g of geometry) if (g.id > 0 && md >= g.top && md <= g.top + g.len && (!id || g.id < id)) id = g.id;
  return id;
}
/** Darcy friction factor. */
const darcy = (Re: number, rr: number) => (Re < 1e-6 ? 0 : Re < 2300 ? 64 / Re : (-1.8 * Math.log10(Math.pow(rr / 3.7, 1.11) + 6.9 / Re)) ** -2);

/** Pressure loss of a string off the middle over one in the middle, turbulent flow. e: 0 to 1; k: part over bore. */
export const eccentric = (e: number, k: number) => 1 - 0.048 * e * k ** 0.8454 - (2 / 3) * e * e * k ** 0.1852 + 0.285 * e ** 3 * k ** 0.2527;
/** Density of a natural gas, kg/m3 (Sutton's pseudo-critical figures, the Dranchuk and Abou-Kassem z factor). */
export function gasDensity(sg: number, pa: number, tempF: number): number {
  const p = Math.max(14.7, pa / 6894.757), t = tempF + 459.67, tr = t / (169.2 + 349.5 * sg - 74 * sg * sg), pr = p / (756.8 - 131 * sg - 3.6 * sg * sg);
  const c1 = 0.3265 - 1.07 / tr - 0.5339 / tr ** 3 + 0.01569 / tr ** 4 - 0.05165 / tr ** 5, c2 = 0.5475 - 0.7361 / tr + 0.1844 / tr ** 2, c3 = 0.1056 * (-0.7361 / tr + 0.1844 / tr ** 2);
  const f = (z: number) => { const r = (0.27 * pr) / (z * tr); return z - (1 + c1 * r + c2 * r * r - c3 * r ** 5 + 0.6134 * (1 + 0.721 * r * r) * (r * r / tr ** 3) * Math.exp(-0.721 * r * r)); };
  let lo = 0.15, hi = 3.5;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(m) > 0) hi = m; else lo = m; }
  return ((p * 28.97 * sg) / (((lo + hi) / 2) * 10.7316 * t)) * 16.018463;
}

export interface DragOpts { up?: number; ecc?: number; rough?: number; factor?: number }
/** Drag of the fluid on a part of the string, N, + down: the shear along it and the pressure lost past it.
 *  d, H: part and bore, m · L: length, m · Q: m3/s, + down · V: speed of the part, m/s, + down. */
export function toolDrag(d: number, H: number, L: number, Q: number, V: number, rho: number, mu: number, o: DragOpts = {}): { force: number; vr: number; area: number } {
  const At = (Math.PI / 4) * d * d, Aa = (Math.PI / 4) * H * H - At;
  if (Aa <= 0 || rho <= 0) return { force: 0, vr: 0, area: At };
  const va = (Q - V * At) / Aa, vr = va - V, Dh = H - d, rr = (o.rough ?? ROUGH) / Dh, k = eccentric(o.ecc ?? 0.75, d / H) * (o.factor ?? 1);
  const tw = (darcy((rho * Math.abs(va) * Dh) / mu, rr) / 8) * rho * va * Math.abs(va);
  const tt = (darcy((rho * Math.abs(vr) * Dh) / mu, rr) / 8) * rho * vr * Math.abs(vr);
  const dp = ((tw * Math.PI * H + tt * Math.PI * d) / Aa) * k;
  return { force: (tt * k * Math.PI * d * L + dp * L * At) * (vr < 0 ? o.up ?? UP : 1), vr, area: At };
}
/** Drag of the fluid on the wire, N per m, + down. */
export function wireDrag(d: number, H: number, Q: number, V: number, rho: number, mu: number, rough = ROUGH, factor = 1): number {
  if (H <= d || rho <= 0) return 0;
  const v = Q / ((Math.PI / 4) * (H * H - d * d)), Dh = H - d, f = darcy((rho * Math.abs(v) * Dh) / mu, rough / Dh) * factor;
  return (f / 8) * rho * Math.abs(v) * (v - WIRE_V * V) * Math.PI * d + ((f * rho * v * Math.abs(v)) / (2 * Dh)) * (Math.PI / 4) * d * d - (2 * Math.PI * mu * V) / Math.log(H / d);
}

export interface Conditions { speed: number; whp: number; rate: number; tractor: number }
export interface Traverse { Tsurf: number; Teff: number; Thead: number; stretch: number; head: number; minT: number; minAt: number; forces: Forces; whp: number; sbf: number }
interface RunOpts { head?: number; rate?: number; speed?: number; whp?: number; up?: number; trace?: (md: number, T: number, nPerM: number) => void }

/** A fluid column cut into the steps of the well: density, viscosity, the wire's weight in it and the pressure it adds. */
interface Medium { dens: Float64Array; visc: Float64Array; fk: Float64Array; wc: Float64Array; ws: Float64Array; hyd: Float64Array }

/** The well cut into steps once, so each tool position is a short loop. */
export function solver(inp: RunPredictorInput, muScale = 1, rhoScale = 1) {
  const { wire, tools, op, well, friction: f } = inp, sv = surveyFn(well.survey);
  const n = Math.max(1, Math.ceil(sv.td / STEP - 1e-9)), z = (i: number) => Math.min(i * STEP, sv.td);
  const h = new Float64Array(n), ci = new Float64Array(n), si = new Float64Array(n), dt = new Float64Array(n), da = new Float64Array(n), heat = new Float64Array(n), bore = new Float64Array(n), muIn = new Float64Array(n), muOut = new Float64Array(n);
  const tvd = new Float64Array(n + 1), A = M2(wire.dia), fac = (f.factor || 1) * muScale, rough = op.rough ?? ROUGH, ecc = op.ecc ?? 0.75;
  const wireIn = f.wire ?? f.def, wireOut = f.wireOut ?? f.wire ?? f.out ?? f.def, secs = f.sections ?? [];
  const section = (md: number) => (secs.length ? secs.find((r) => md <= r.to + 0.01) ?? secs[secs.length - 1] : null);
  let p0 = sv.at(0);
  for (let i = 0; i < n; i++) {
    const p1 = sv.at(z(i + 1)), dz = z(i + 1) - z(i), mid = z(i) + dz / 2, im = ((p0.inc + p1.inc) / 2) * R, sec = section(mid);
    h[i] = dz; ci[i] = Math.cos(im); si[i] = Math.sin(im);
    dt[i] = ((p1.inc - p0.inc) * R) / (dz || 1); da[i] = ((((p1.azi - p0.azi + 540) % 360) - 180) * R * Math.sin(im)) / (dz || 1);
    bore[i] = boreAt(well.geometry, mid) * 0.0254; muIn[i] = -(sec ? sec.in : wireIn) * fac; muOut[i] = (sec ? sec.out : wireOut) * fac;
    tvd[i + 1] = tvd[i] + dz * ci[i];
    p0 = p1;
  }
  const grad = op.surfF != null && op.bottomF != null && tvd[n] > 0 ? (op.bottomF - op.surfF) / tvd[n] : 0, hot = op.surfF != null && op.bottomF != null;
  for (let i = 0; i < n; i++) heat[i] = HEAT * grad * (tvd[i] + (tvd[i + 1] - tvd[i]) / 2);
  const medium = (list: FluidSection[], whp: number): Medium => {
    const m: Medium = { dens: new Float64Array(n), visc: new Float64Array(n), fk: new Float64Array(n), wc: new Float64Array(n), ws: new Float64Array(n), hyd: new Float64Array(n) };
    let column = 0;   // kgf per m2
    for (let i = 0; i < n; i++) {
      const mid = z(i) + h[i] / 2, dv = tvd[i + 1] - tvd[i], sec = list.find((x) => mid >= x.top && mid <= x.bottom), gas = !!(op.gas && hot && sec?.sg);
      const rho = (gas ? gasDensity(sec!.sg!, A > 0 ? (whp * G) / A + column * G : column * G, op.surfF! + grad * (tvd[i] + dv / 2)) : sec?.rho || 0) * rhoScale, w = cableWeightPerM(wire, rho);
      m.dens[i] = rho; m.visc[i] = sec?.visc ?? (gas ? 0.00002 : op.visc || 0.001); m.fk[i] = sec?.factor ?? 1; m.wc[i] = w * ci[i]; m.ws[i] = w * si[i];
      m.hyd[i] = (column + (rho * dv) / 2) * A; column += rho * dv;
    }
    return m;
  };
  const mIn = medium(well.sections, op.whpRih), mOut = well.sectionsOut || (op.gas && op.whpPooh !== op.whpRih) ? medium(well.sectionsOut ?? well.sections, op.whpPooh) : mIn;
  const at = (md: number) => Math.min(n - 1, Math.max(0, Math.floor(md / STEP)));
  const tvdAt = (md: number) => { const i = at(md); return tvd[i] + ((Math.min(md, sv.td) - z(i)) / (h[i] || 1)) * (tvd[i + 1] - tvd[i]); };
  const tempF = (md: number): number | null => (!hot ? null : op.surfF! + grad * tvdAt(md));
  const Ltool = tools.reduce((a, t) => a + t.len, 0), bigOd = Math.max(0, ...tools.map((t) => t.od));
  const headOf = (D: number) => (well.depthRef === 'top' ? Math.min(D, sv.td) : Math.max(0, Math.min(D, sv.td) - Ltool));
  const inRows = (op.profile ?? []).filter((r) => r.dir < 0), outRows = (op.profile ?? []).filter((r) => r.dir > 0);
  const conditions = (D: number, dir: 1 | -1): Conditions => {
    const rows = dir < 0 ? inRows : outRows;
    if (rows.length) return rows.find((r) => D <= r.to + 0.01) ?? rows[rows.length - 1];
    return { speed: dir < 0 ? op.speedRih : op.speedPooh, whp: dir < 0 ? op.whpRih : op.whpPooh, rate: (dir < 0 ? op.rateRih : op.ratePooh) ?? 0, tractor: dir < 0 ? op.tractor ?? 0 : 0 };
  };
  // the drag on the wire for a rate and a speed, kgf per m, worked out once for each bore and fluid
  const cache = [new Map<string, Float64Array>(), new Map<string, Float64Array>()];
  const wireDrags = (m: Medium, rate: number, speed: number) => {
    const c = cache[m === mIn ? 0 : 1], key = `${rate}|${speed}`; let a = c.get(key);
    if (!a) {
      a = new Float64Array(n);
      for (let i = 0; i < n; i++) a[i] = i && bore[i] === bore[i - 1] && m.dens[i] === m.dens[i - 1] && m.visc[i] === m.visc[i - 1] && m.fk[i] === m.fk[i - 1] ? a[i - 1] : bore[i] ? wireDrag(wire.dia * 0.0254, bore[i], rate / 60, speed / 60, m.dens[i], m.visc[i], rough, m.fk[i]) / G : 0;
      if (c.size > 40) c.clear();
      c.set(key, a);
    }
    return a;
  };
  // what the flow takes off the pressure down to each step, as a force on the wire, kgf (+: less pressure, pumping down)
  const losses = [new Map<number, Float64Array>(), new Map<number, Float64Array>()], none = new Float64Array(n);
  const flowLoss = (m: Medium, rate: number) => {
    if (!rate) return none;
    const c = losses[m === mIn ? 0 : 1]; let a = c.get(rate);
    if (!a) {
      a = new Float64Array(n); let sum = 0;
      for (let i = 0; i < n; i++) {
        const d = wire.dia * 0.0254, H = bore[i], Dh = H - d, v = H > d ? rate / 60 / ((Math.PI / 4) * (H * H - d * d)) : 0;
        const g = v && m.dens[i] > 0 ? ((darcy((m.dens[i] * Math.abs(v) * Dh) / m.visc[i], rough / Dh) * m.fk[i] * m.dens[i] * v * Math.abs(v)) / (2 * Dh) / G) * A * h[i] : 0;
        a[i] = sum + g / 2; sum += g;
      }
      if (c.size > 40) c.clear();
      c.set(rate, a);
    }
    return a;
  };
  /** What hangs at the cable head, or the parts `from` to `to` only (no force on the end, no tractor then). */
  const string = (D: number, dir: 1 | -1, speed: number, rate: number, tractor: number, up?: number, from = 0, to = tools.length - 1) => {
    const whole = from === 0 && to === tools.length - 1, M = dir < 0 ? mIn : mOut;
    const F = { weight: 0, friction: 0, fluid: 0, tractor: whole && dir < 0 ? tractor : 0, end: whole ? (dir < 0 ? op.forceIn : op.forceOut) ?? 0 : 0 }, V = (-dir * speed) / 60;
    let s = headOf(D) + Ltool;
    for (let k = tools.length - 1; k >= 0; k--) {
      const t = tools[k], mid = Math.max(0, s - t.len / 2), i = at(mid), inc = sv.at(mid).inc * R, rho = M.dens[i];
      s = Math.max(0, s - t.len);
      if (k < from || k > to) continue;
      const w = t.wt - displacedKg(t, rho), sec = section(mid);
      let m = (f.tool[t.name] ?? (sec ? (dir > 0 ? sec.out : sec.in) : dir > 0 ? f.out ?? f.def : f.def)) * fac;
      if (t.rollers) m *= 1 - (t.rollersPct || 0) / 100;
      F.weight += w * Math.cos(inc); F.friction += dir * m * Math.abs(w) * Math.sin(inc);
      if (t.side && mid >= (op.sideFrom ?? 0) && mid <= (op.sideTo ?? Infinity)) F.friction += dir * m * t.side;
      const H = bore[i];
      if (t.od > 0 && H > t.od * 0.0254) F.fluid += toolDrag(t.od * 0.0254, H, t.len, rate / 60, V, rho, M.visc[i], { up, ecc, rough, factor: M.fk[i] }).force / G;
    }
    // the ends of the largest part
    const i = at(Math.min(D, sv.td)), H = bore[i], rho = M.dens[i];
    if (whole && bigOd > 0 && H > bigOd * 0.0254) { const g = toolDrag(bigOd * 0.0254, H, 1, rate / 60, V, rho, M.visc[i], { up, ecc, rough }); F.fluid += (0.5 * rho * g.vr * Math.abs(g.vr) * g.area * (g.vr < 0 ? up ?? UP : 1)) / G; }
    return F;
  };
  /** One tool position D, running in (-1) or pulling out (+1). With `head`, that tension at the cable head instead. */
  const run = (D: number, dir: 1 | -1, o: RunOpts = {}): Traverse => {
    const c = conditions(D, dir), rate = o.rate ?? c.rate, speed = o.speed ?? c.speed, whp = o.whp ?? c.whp, M = dir < 0 ? mIn : mOut, S = string(D, dir, speed, rate, c.tractor, o.up), V = -dir * speed;
    const mu = dir < 0 ? muIn : muOut, fd = wireDrags(M, rate, V), loss = flowLoss(M, rate), head = headOf(D), kN = wire.stretch / (1000 * 5000), real = op.stretchEff ? 0 : 1, { wc, ws, hyd } = M;
    const Thead = o.head ?? S.weight + S.friction + S.fluid + S.tractor + S.end;
    let T = Thead, minT = T, minAt = head, st = 0, fr = 0, fl = 0, wt = 0;
    for (let i = at(head); i >= 0; i--) {
      const dz = Math.min(h[i], head - i * STEP);
      if (dz <= 0) continue;
      const a = T * dt[i] - ws[i], b = T * da[i], N = Math.sqrt(a * a + b * b);
      if (o.trace) o.trace(i * STEP + dz / 2, T, N);
      st += ((T - real * (whp + hyd[i] - loss[i])) * G * kN + heat[i]) * dz;
      wt += wc[i] * dz; fr += mu[i] * N * dz; fl += fd[i] * dz;
      T += (wc[i] + mu[i] * N + fd[i]) * dz;
      if (T < minT) { minT = T; minAt = i * STEP; }
    }
    const sbf = dir > 0 ? op.sbfPooh : op.sbfRih;
    return { Tsurf: T - whp + dir * sbf, Teff: T, Thead, stretch: Math.max(0, st), head, minT, minAt, forces: { ...S, wireWeight: wt, wireFriction: fr, wireFluid: fl }, whp, sbf };
  };
  /** The tension at the cable head that gives a surface weight; null when the wire alone already weighs it. */
  const headFor = (D: number, dir: 1 | -1, sw: number): number | null => {
    let a = 0, fa = run(D, dir, { head: 0 }).Tsurf - sw;
    if (fa >= 0) return null;
    let b = -fa, fb = run(D, dir, { head: b }).Tsurf - sw;
    for (let i = 0; i < 12 && Math.abs(fb) > 0.02; i++) { const k = b - (fb * (b - a)) / (fb - fa || 1e-9); a = b; fa = fb; b = Math.max(0, k); fb = run(D, dir, { head: b }).Tsurf - sw; }
    return b;
  };
  const pickUp = (D: number, sw: number) => headFor(D, 1, sw);
  const wpAt = (md: number, wp: number) => { const t = tempF(md); return wp * (t === null ? 1 : 1 - (op.wpWarm ?? 0) * Math.max(0, t - 70)); };
  const velocity = (md: number, rate: number) => { const i = at(md), a = (Math.PI / 4) * (bore[i] ** 2 - (wire.dia * 0.0254) ** 2); return bore[i] > 0 && a > 0 ? rate / 60 / a : 0; };
  const pressure = (md: number, c: Conditions, dir: 1 | -1 = -1) => { const M = dir < 0 ? mIn : mOut; return A > 0 ? ((c.whp + M.hyd[at(md)] - flowLoss(M, c.rate)[at(md)]) * G) / A : 0; };
  const density = (md: number, dir: 1 | -1 = -1) => (dir < 0 ? mIn : mOut).dens[at(md)];
  /** The parts from the cable head down to part `to`, pulling out at D: weight and friction, kgf. */
  const hang = (D: number, dir: 1 | -1, to: number) => { const F = string(D, dir, 0, 0, 0, undefined, 0, to); return F.weight + F.friction; };
  return { sv, run, pickUp, headFor, hang, wpAt, headOf, tempF, tvdAt, conditions, velocity, pressure, density, Ltool, bore: (md: number) => bore[at(md)] };
}
export type Solver = ReturnType<typeof solver>;
/** What the fluid takes off a part, kg: by the volume of its OD, as steel when the OD is not known. */
export const displacedKg = (t: Tool, rho: number) => (t.od > 0 && t.len > 0 ? rho * M2(t.od) * t.len : (rho / STEEL) * t.wt);

/** One line of the answer: everything at a tool position. `pulls`: also the weak point and the safe operating load. */
export function rowAt(S: Solver, inp: RunPredictorInput, D: number, pulls: boolean): ResultRow {
  const op = inp.op, r = S.run(D, -1), p = S.run(D, 1), head = r.head;
  const wpLo = op.wpLow > 0 ? S.wpAt(head, op.wpLow) : 0, wpHi = op.wpHigh > 0 ? S.wpAt(head, op.wpHigh) : 0, sw = (T: number) => (pulls && T > 0 ? S.run(D, 1, { head: T }).Tsurf : 0);
  const solSw = op.sol ? op.sol - Math.max(0, p.whp - p.sbf) : 0;
  return {
    D, rih: r.Tsurf, pooh: p.Tsurf, rihHead: r.Thead, poohHead: p.Thead, stRih: r.stretch, stPooh: p.stretch, tractor: Math.max(0, -r.minT), head,
    minIn: r.minT, minInAt: r.minAt, minOut: p.minT, minOutAt: p.minAt, slack: pulls ? Math.max(0, S.run(D, -1, { head: 0 }).Tsurf) : 0, whpIn: r.whp, whpOut: p.whp,
    solSw, solHead: pulls && solSw > 0 ? S.pickUp(D, solSw) : null, wpLo, wpHi, sw70: sw((op.wpFactor ?? 0.7) * wpLo), swLo: sw(wpLo), swHi: sw(wpHi),
  };
}

/** The production rate (m3/min) that stops the string running in, and the depth where it takes the least. The fluid is taken
 *  at its full drag here (no UP factor), which comes out 1 % from the one report that gives this figure. null: none to `cap`. */
export function flowThatStops(inp: RunPredictorInput, depths: number[], cap = 9.54): { D: number; rate: number } | null {
  const S = solver(inp);
  let best: { D: number; rate: number } | null = null as { D: number; rate: number } | null;
  const stops = (D: number, q: number) => { const r = S.run(D, -1, { rate: -q, up: 1 }); return r.minT <= (inp.op.slack ?? 0) || r.Tsurf <= 0; };
  for (const D of depths) {
    if (stops(D, 0)) return { D, rate: 0 };
    if (!stops(D, best?.rate ?? cap)) continue;
    let lo = 0, hi: number = best?.rate ?? cap;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (stops(D, m)) hi = m; else lo = m; }
    best = { D, rate: hi };
  }
  return best;
}

/** Depth grid: survey stations, restrictions as the string enters and leaves them, every 25 m (or the step asked for), and
 *  the simulation depth. */
export function depthGrid(maxD: number, well: RunPredictorInput['well'], op?: RunPredictorInput['op'], Ltool = 0, coarse = false): number[] {
  const set = new Set<number>(), top = Math.min(op?.topDepth ?? 0, maxD), put = (d: number) => { if (d >= top && d <= maxD) set.add(+d.toFixed(1)); };
  put(top);
  if (!coarse) for (const s of well.survey) put(s.md);
  for (const g of well.geometry) for (const b of [g.top, g.top + g.len]) { put(b); if (Ltool > 0) put(b + Ltool); }
  const step = Math.max(coarse ? maxD / 40 : 0, op?.stepMax && op.stepMax > 0 ? op.stepMax : 25, maxD / 3000);
  for (let d = 0; d <= maxD; d += step) put(d);
  if (op?.fine && !coarse && op.fine.step > 0) { const st = Math.max(op.fine.step, (op.fine.to - op.fine.from) / 500); for (let d = op.fine.from; d <= op.fine.to; d += st) put(d); }
  put(maxD); set.add(+maxD.toFixed(1));
  return [...set].sort((a, b) => a - b);
}

export function calculate(inp: RunPredictorInput, opts: { limits?: boolean; pulls?: boolean; coarse?: boolean } = {}): RunPredictorResult {
  const S = solver(inp), sv = S.sv;
  const maxD = inp.op.maxDepth > 0 ? Math.min(inp.op.maxDepth, sv.td) : sv.td;
  const grid = depthGrid(maxD, inp.well, inp.op, S.Ltool, opts.coarse);
  const rows = grid.map((D) => rowAt(S, inp, D, !!opts.pulls));
  let limits: LimitRow[] | null = null;
  if (opts.limits) {
    const L = inp.op.limits, band = (k: number, q: number) => { const s = solver(inp, k, q); return grid.map((D) => [s.run(D, -1).Tsurf, s.run(D, 1).Tsurf]); };
    const lo = band(1 - L.muLow / 100, 1 - L.rhoLow / 100), hi = band(1 + L.muHigh / 100, 1 + L.rhoHigh / 100);
    limits = rows.map((b, i) => ({
      D: b.D, rihLo: Math.min(lo[i][0], hi[i][0]), rihHi: Math.max(lo[i][0], hi[i][0]), poohLo: Math.min(lo[i][1], hi[i][1]), poohHi: Math.max(lo[i][1], hi[i][1]),
    }));
  }
  let compression: number | null = null;
  for (const r of rows) if (r.minIn <= (inp.op.slack ?? 0)) { compression = r.D; break; }
  const last = rows[rows.length - 1];
  // along the wire with the string at the last depth
  const wire: WirePoint[] = [], ins: [number, number, number][] = [], outs: [number, number][] = [];
  const rin = S.run(maxD, -1, { trace: (md, T, N) => ins.push([md, T, N]) }), rout = S.run(maxD, 1, { trace: (_md, T, N) => outs.push([T, N]) });
  const ci = S.conditions(maxD, -1), co = S.conditions(maxD, 1), every = Math.max(1, Math.floor(ins.length / 300));
  for (let i = ins.length - 1; i >= 0; i--) if (i % every === 0 || i === ins.length - 1) {
    const [md, tIn, nIn] = ins[i], [tOut, nOut] = outs[i];
    wire.push({ md, tIn, tOut, nIn, nOut, pIn: S.pressure(md, ci, -1), pOut: S.pressure(md, co, 1), vIn: S.velocity(md, ci.rate), vOut: S.velocity(md, co.rate) });
  }
  return {
    rows, limits, maxD, compression,
    maxPooh: Math.max(...rows.map((r) => r.pooh)), maxPoohHead: Math.max(...rows.map((r) => r.poohHead)),
    minRih: Math.min(...rows.map((r) => r.rih)), minRihHead: Math.min(...rows.map((r) => r.rihHead)),
    tdRih: last.rih, tdPooh: last.pooh, tvd: sv.tvd, dls: sv.dls, parts: { in: rin.forces, out: rout.forces }, wire,
  };
}

/**
 * Special calculations (SmartOffice "Special Calc").
 *  - weak point window: ≥ 1.25 × max expected cable-head POOH, ≤ wire max tension − cable contribution at TD
 *  - minimal tool weight: smallest scaled string weight keeping the wire in tension everywhere running in, with the margin, and in tension at surface
 */
export function specialCalc(inp: RunPredictorInput, res: RunPredictorResult): SpecialCalc {
  const last = res.rows[res.rows.length - 1];
  const cableAbove = res.tdPooh - last.poohHead;
  const wpMax = inp.wire.maxTension - cableAbove;
  const wpMin = res.maxPoohHead * 1.25;
  const margin = inp.op.toolMargin ?? 20;
  const W0 = inp.tools.reduce((s, t) => s + t.wt, 0);
  const scale = (f: number): RunPredictorInput => ({ ...inp, tools: inp.tools.map((t) => ({ ...t, wt: t.wt * f })) });
  const grid = depthGrid(res.maxD, inp.well, inp.op, 0, true);
  const runsIn = (x: RunPredictorInput) => { const S = solver(x); return grid.every((D) => { const r = S.run(D, -1); return r.minT >= margin && r.Tsurf > 0; }); };
  // a pumped string can be too heavy as well as too light: when this one runs in, only lighter ones are looked at
  const now = runsIn(inp);
  let lo = 0.01, hi = now ? 1 : 10, best: number | null = now ? 1 : null;
  for (let i = 0; i < 24; i++) {
    const f = (lo + hi) / 2;
    if (runsIn(scale(f))) { hi = f; best = f; } else lo = f;
  }
  return { wpMin, wpMax, wpOk: wpMax > wpMin, minToolWeight: best === null ? null : best * W0, margin, W0 };
}

export const defaultOperationInputs = (): RunPredictorInput['op'] => ({
  id: 'default', user: '', comments: '',
  speedRih: 0, speedPooh: 0,
  whpRih: 0, whpPooh: 0, sbfRih: 20, sbfPooh: 20,
  wpLow: 0, wpHigh: 0, useWp: false, maxDepth: 0,
  limits: { muLow: 10, muHigh: 10, rhoLow: 5, rhoHigh: 5 }, toolMargin: 20,
});

export const defaultFriction = (): Friction => ({ def: 0.2, wire: 0.2, factor: 1, tool: {} });

export type { Tool };
