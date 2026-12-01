// The checks of a deployment simulation (6z.81), in the order of the report: reaching depth, working at depth, tools and wire,
// and pulling the weak point. Each has a code, a colour and what it says. Client safe.
import { displacedKg, flowThatStops, rowAt, solver, type Solver } from './engine';
import { jarLoads, toolFit } from './runExtra';
import type { ResultRow, RunPredictorInput, RunPredictorResult } from './types';
import { smallestBore, workingLimitLb, type RunData } from './runData';
import { ftToM, kgToLb, mToFt, whpForceKgf } from './units';

export type Level = 'red' | 'yellow' | 'green' | 'info' | 'na';
export interface Check { code: string; section: 'reach' | 'depth' | 'tools' | 'wire' | 'weak'; group: string; level: Level; text: string[] }
export interface RunStatus { overall: 'red' | 'yellow' | 'green'; line: string; checks: Check[] }
/** One line of the winch operator's notes, lb and ft. null: not worked out (no weak point given). */
export interface WinchRow { depth: number; rih: number; pooh: number; sol: number; sw70: number | null; swLo: number | null; swHi: number | null; stIn: number; stOut: number; headIn: number; headOut: number; pick: number | null }

const n0 = (n: number) => (Math.round(n) || 0).toLocaleString('en-US');
const lb = kgToLb, ft = mToFt;
const BPM = 0.158987294928;   // m3 per barrel
export const WINCH_STEP_FT = 500;

export function winchRows(inp: RunPredictorInput, maxD: number, S: Solver = solver(inp)): WinchRow[] {
  const last = ft(maxD), first = Math.ceil(ft(S.Ltool)), at: number[] = first < last ? [first] : [];
  for (let d = WINCH_STEP_FT; d < last - 1; d += WINCH_STEP_FT) if (d > first) at.push(d);
  at.push(last);
  return at.map((d) => {
    const r = rowAt(S, inp, Math.min(ftToM(d), maxD), true);
    return { depth: Math.round(d), rih: lb(r.rih), pooh: lb(r.pooh), sol: lb(r.solSw), sw70: r.wpLo ? lb(r.sw70) : null, swLo: r.wpLo ? lb(r.swLo) : null, swHi: r.wpHi ? lb(r.swHi) : null,
      stIn: ft(r.stRih), stOut: ft(r.stPooh), headIn: lb(r.rihHead), headOut: lb(r.poohHead), pick: r.solHead === null ? null : lb(r.solHead) };
  });
}
/** The extra pull left at the cable head, kgf: to the share of the weak point that may be used and to the safe operating load. */
export const overpull = (r: ResultRow, share = 0.7) => ({ wp: r.wpLo ? r.wpLo * share - r.poohHead : null, sol: r.solHead === null ? null : r.solHead - r.poohHead });
const least = (r: ResultRow, share: number): number | null => { const o = overpull(r, share), v = [o.wp, o.sol].filter((x): x is number => x !== null); return v.length ? Math.min(...v) : null; };

export function runStatus(d: RunData, inp: RunPredictorInput, res: RunPredictorResult): RunStatus {
  const out: Check[] = [], S = solver(inp), rows = res.rows, last = rows[rows.length - 1], depth = ft(res.maxD), W = d.tools.reduce((a, t) => a + (t.weight_lb ?? 0), 0);
  const add = (section: Check['section'], group: string, code: string, level: Level, ...text: string[]) => out.push({ code, section, group, level, text });
  const mbl = d.wire.mbl_lb ?? 0, limit = workingLimitLb(d.wire) ?? 0, pct = d.wire.limit_pct, wpLow = d.op.wp_low_lb, margin = d.op.tool_margin_lb;
  const share = d.op.wp_factor_pct / 100, pw = `${d.op.wp_factor_pct} %`, slack = d.op.slack_lb;
  /** Drum crush: only when the higher tension passes the threshold; then by how much more it is. */
  const crush = (x: number, highKg: number): [Level, string] => (lb(highKg) < (mbl * d.op.crush_threshold_pct) / 100 ? ['green', `low (the tension stays under ${d.op.crush_threshold_pct} % of the breaking strength)`] : x >= d.op.crush_warning ? ['yellow', 'high'] : x >= d.op.crush_caution ? ['yellow', 'moderate'] : ['green', 'low']);
  const minBy = (f: (r: ResultRow) => number) => rows.reduce((a, r) => (f(r) < f(a) ? r : a)), maxBy = (f: (r: ResultRow) => number) => minBy((r) => -f(r));

  // ---- reaching depth
  const low = minBy((r) => r.minIn), slackTop = rows.find((r) => r.rih <= 0), overIn = rows.find((r) => r.rih > r.solSw), overOut = rows.find((r) => r.pooh > r.solSw), headOver = rows.find((r) => r.wpLo > 0 && r.poohHead > r.wpLo), headNear = rows.find((r) => r.wpLo > 0 && r.poohHead > share * r.wpLo);
  const g1 = 'Running in and pulling out';
  const stopIn = lb(low.minIn) <= slack ? `the wire goes ${slack ? `under ${n0(slack)} lb` : 'slack'} at ${n0(ft(low.minInAt))} ft with the string at ${n0(ft(rows.find((r) => lb(r.minIn) <= slack)!.D))} ft` : slackTop ? `the string does not go in against the pressure and the stuffing box at ${n0(ft(slackTop.D))} ft` : '';
  add('reach', g1, 'B1', stopIn || overIn ? 'red' : 'green', stopIn ? `Running in: the string does not reach ${n0(depth)} ft.` : `Running in: the string reaches the target depth of ${n0(depth)} ft.`,
    stopIn ? `- ${stopIn}` : '- the wire stays tight all the way', overIn ? `- over the safe operating load at ${n0(ft(overIn.D))} ft` : '- the safe operating load is not passed');
  add('reach', g1, 'B2', overOut || headOver ? 'red' : headNear ? 'yellow' : 'green', overOut || headOver ? `Pulling out: the limits are passed coming back from ${n0(depth)} ft.` : `Pulling out: the string comes back to surface from ${n0(depth)} ft.`,
    overOut ? `- over the safe operating load with the string at ${n0(ft(overOut.D))} ft` : '- the safe operating load is not passed',
    !wpLow ? '- no weak point given' : headOver ? `- over the weak point with the string at ${n0(ft(headOver.D))} ft` : headNear ? `- over ${pw} of the weak point with the string at ${n0(ft(headNear.D))} ft` : `- ${pw} of the weak point is not passed`);
  const c1: Level = lb(low.minIn) <= slack ? 'red' : lb(low.minIn) < margin ? 'yellow' : 'green';
  const c1t = `The lowest tension on the wire is ${n0(lb(low.minIn))} lb at ${n0(ft(low.minInAt))} ft, running in with the string at ${n0(ft(low.D))} ft${c1 === 'yellow' ? ` (the margin asked for is ${n0(margin)} lb)` : ''}.`;
  add('reach', g1, 'C1', c1, c1t);
  const tight = rows.filter((r) => least(r, share) !== null).reduce<ResultRow | null>((a, r) => (a === null || least(r, share)! < least(a, share)! ? r : a), null);
  const overLevel = (v: number): Level => (v <= 0 ? 'red' : v < 1.5 * W ? 'yellow' : 'green');
  const c6t = tight ? `The least overpull left while pulling out is ${n0(lb(least(tight, share)!))} lb, with the string at ${n0(ft(tight.D))} ft (the smaller of ${pw} of the weak point and the safe operating load).` : 'The overpull is not worked out: the wire alone is over the safe operating load.';
  add('reach', g1, 'C6', tight ? overLevel(lb(least(tight, share)!)) : 'red', c6t);
  const tractor = Math.max(d.op.tractor_lb, ...d.op.profile.filter((p) => p.dir === 'in').map((p) => p.tractor_lb)), need = Math.max(0, ...rows.map((r) => lb(S.conditions(r.D, -1).tractor - r.minIn) + slack));
  add('reach', 'Tractor', 'TR1', need > tractor + 0.5 ? 'red' : 'green', need < 0.5 ? 'No tractor is needed to reach the target depth.' : `A tractor pull of at least ${n0(need)} lb is needed to reach the target depth. The pull entered is ${n0(tractor)} lb.`);
  const pump = rows.some((r) => S.conditions(r.D, -1).rate > 0);
  if (pump) add('reach', 'Pumping down', 'PD1', stopIn ? 'red' : 'green', stopIn ? 'The string does not reach the target depth at this pump rate.' : 'The string reaches the target depth at this pump rate.');
  const wet = d.well.fluids.some((f) => f.density_pcf > 0 || (d.op.gas && f.gas_sg)) && d.well.geometry.some((g) => g.id_in);
  const dry = 'Not worked out: it needs the fluid and the casing or tubing ID.';
  const step = Math.max(1, Math.floor(rows.length / 40)), stopFlow = wet && !stopIn ? flowThatStops(inp, rows.filter((r, i) => r.D > S.Ltool && (i % step === 0 || r === last)).map((r) => r.D)) : null;
  add('reach', 'Producing well', 'F1', 'info', !wet ? dry : stopIn ? 'The string stops even with no production.' : stopFlow && !stopFlow.rate ? `Even with no production, the string stops at ${n0(ft(stopFlow.D))} ft without pumping.` : stopFlow ? `Running in against production: ${(stopFlow.rate / BPM).toFixed(1)} bpm flowing up stops the string, at ${n0(ft(stopFlow.D))} ft.` : 'Running in against production: up to 60 bpm does not stop the string.');

  // ---- working at depth
  const g2 = `At ${n0(depth)} ft`, o = overpull(last, share), pc = (v: number) => (W ? (lb(v) / W) * 100 : 0), pcText = (v: number, to: string) => `The overpull to ${to} is ${n0(pc(v))} % of the string weight in air. At least 150 % is recommended and 75 % is the least.`, pcLevel = (v: number): Level => (pc(v) < 75 ? 'red' : pc(v) < 150 ? 'yellow' : 'green');
  if (o.sol === null) add('depth', g2, 'MD1', 'red', 'No overpull is left: the wire alone is over the safe operating load.');
  else {
    add('depth', g2, 'MD1', o.sol <= 0 ? 'red' : 'green', `The most overpull to the safe operating load (${pct} % of the breaking strength) is ${n0(lb(o.sol))} lb.`, `The weight indicator then reads ${n0(lb(last.solSw))} lb.`);
    add('depth', g2, '', pcLevel(o.sol), pcText(o.sol, 'the safe operating load'));
  }
  if (d.op.winch_lb) { const r = (d.op.winch_lb / Math.max(1, lb(last.solSw))) * 100; add('depth', g2, '', r < 100 ? 'red' : 'green', `The winch pulls ${n0(d.op.winch_lb)} lb, ${n0(r)} % of that reading.`); }
  if (o.wp === null) add('depth', g2, 'MD2', 'na', 'No weak point given.');
  else {
    add('depth', g2, 'MD2', o.wp <= 0 ? 'red' : 'green', `The most overpull to ${pw} of the weak point is ${n0(lb(o.wp))} lb.`, `The weight indicator then reads ${n0(lb(last.sw70))} lb.`);
    add('depth', g2, '', pcLevel(o.wp), pcText(o.wp, `${pw} of the weak point`));
  }
  add('depth', g2, 'MD4', 'info', `Wire stretch running in at ${n0(depth)} ft is ${ft(last.stRih).toFixed(1)} ft.`, `Wire stretch pulling out at ${n0(depth)} ft is ${ft(last.stPooh).toFixed(1)} ft.`);
  const there = wet && last.minIn > 0 && last.rih > 0 ? flowThatStops(inp, [res.maxD]) : null;
  add('depth', 'Change of flow', 'F2', 'info', !wet ? dry : last.minIn <= 0 || last.rih <= 0 ? 'The wire is slack even with no production.' : there && !there.rate ? 'Even with no production, the string does not hang free at this depth without pumping.' : there ? `With the string at ${n0(depth)} ft, production of ${(there.rate / BPM).toFixed(1)} bpm lifts it.` : `With the string at ${n0(depth)} ft, up to 60 bpm does not lift it.`);

  // ---- tools
  const g3 = 'Tools', rho0 = S.density(1), buoy = inp.tools.reduce((a, t) => a + displacedKg(t, rho0), 0), whp = kgToLb(whpForceKgf(d.op.siwhp_psi ?? 0, d.wire.dia_in ?? 0)), minW = whp + d.op.sbf_rih_lb + lb(buoy);
  add('tools', g3, 'T1', 'info', `The string weighs ${n0(W)} lb in air.`);
  add('tools', g3, 'T2', W > minW ? 'green' : 'red', `The least weight to go in at surface is ${n0(minW)} lb: ${n0(whp)} lb for the wellhead pressure of ${n0(d.op.siwhp_psi ?? 0)} psi, ${n0(d.op.sbf_rih_lb)} lb for the stuffing box and ${n0(lb(buoy))} lb of buoyancy.`);
  add('tools', g3, 'T3', W > minW ? 'green' : 'red', W > minW ? 'No more weight is needed.' : `At least ${n0(minW - W)} lb more is needed.`);
  add('tools', g3, 'T5', 'info', wpLow ? `The string is ${((W / wpLow) * 100).toFixed(1)} % of the low weak point.` : 'No weak point given.');
  const od = Math.max(0, ...d.tools.map((t) => t.od_in ?? 0)), bore = smallestBore(d), tightAt = d.well.geometry.find((g) => g.id_in === bore);
  add('tools', g3, 'T6', !bore || !od ? 'na' : od >= bore ? 'red' : bore - od < 0.125 ? 'yellow' : 'green', !bore || !od ? 'The clearance is not worked out: it needs the OD of the parts and the bore.' : `The largest OD is ${od.toFixed(3)} in and the smallest bore is ${bore.toFixed(3)} in at ${tightAt && tightAt.top_ft > 0 ? `${n0(tightAt.top_ft)} ft` : 'surface'}: ${(bore - od).toFixed(3)} in of clearance.`);
  const temp = S.tempF(res.maxD), hot = temp !== null && d.wire.max_temp_f !== null && temp > d.wire.max_temp_f;
  add('tools', g3, 'T7', temp === null ? 'na' : hot ? 'red' : 'info', temp === null ? 'No temperatures given.' : `The temperature at ${n0(depth)} ft is ${n0(temp)} °F${hot ? `, over the ${n0(d.wire.max_temp_f!)} °F of the wire` : ''}.`);
  const at = res.wire[res.wire.length - 1], psi = (pa: number) => pa / 6894.757;
  if (at) add('tools', g3, 'T8', 'info', `The pressure at the string is ${n0(psi(S.pressure(res.maxD, S.conditions(res.maxD, -1))))} psi running in and ${n0(psi(S.pressure(res.maxD, S.conditions(res.maxD, 1), 1)))} psi pulling out.`);
  for (const [key, label, row] of [['in', 'running in', last.rihHead], ['out', 'pulling out', last.poohHead]] as const) { const p = res.parts[key]; add('tools', g3, key === 'in' ? 'T9' : '', 'info', `Cable head tension ${label} at ${n0(depth)} ft is ${n0(lb(row))} lb: weight ${n0(lb(p.weight))}, friction ${n0(lb(p.friction))}, fluid ${n0(lb(p.fluid))}${p.end ? `, force on the end ${n0(lb(p.end))}` : ''}${p.tractor ? `, tractor ${n0(lb(p.tractor))}` : ''} lb.`); }

  const fits = toolFit(d, inp);
  if (fits.worst) add('tools', g3, 'T10', fits.worst.need > fits.worst.gap ? 'info' : 'green', fits.worst.need > fits.worst.gap ? `Taken as a rigid bar, a length of ${fits.worst.len.toFixed(1)} ft (${fits.worst.from} to ${fits.worst.to}) has to bend at ${n0(fits.worst.ft)} ft: the curve takes ${fits.worst.need.toFixed(3)} in and there is ${fits.worst.gap.toFixed(3)} in of clearance. Steel strings bend; a stiff or close-fitting one may not pass.` : `The string passes the curves as a rigid bar: the tightest is at ${n0(fits.worst.ft)} ft, ${fits.worst.need.toFixed(3)} in taken of ${fits.worst.gap.toFixed(3)} in of clearance.`);
  for (const j of jarLoads(d, inp, res.maxD, [res.maxD], S)) { const r = j.rows[0], over = r.low.sw > lb(last.solSw) || (!!wpLow && r.low.head > lb(last.wpLo)); add('tools', g3, 'J1', over ? 'red' : 'info', `${j.name}: to fire at ${n0(j.low)}${j.high > j.low ? ` to ${n0(j.high)}` : ''} lb at ${n0(depth)} ft, pull to ${n0(r.low.sw)}${j.high > j.low ? ` to ${n0(r.high.sw)}` : ''} lb on the weight indicator (cable head ${n0(r.low.head)}${j.high > j.low ? ` to ${n0(r.high.head)}` : ''} lb)${over ? ': over the safe operating load or the weak point' : ''}.`); }

  // ---- wire
  const g4 = 'Wire', top = maxBy((r) => r.pooh + Math.max(0, r.whpOut - inp.op.sbfPooh)), c2 = lb(top.pooh + Math.max(0, top.whpOut - inp.op.sbfPooh));
  add('wire', g4, 'C1', c1, c1t);
  add('wire', g4, 'C2', c2 > limit ? 'red' : c2 > 0.85 * limit ? 'yellow' : 'green', `The highest tension on the wire is ${n0(c2)} lb, pulling out with the string at ${n0(ft(top.D))} ft: ${((c2 / Math.max(1, mbl)) * 100).toFixed(1)} % of the breaking strength, safe operating load ${n0(limit)} lb.`);
  const turn = maxBy((r) => r.pooh - r.rih), ratio3 = turn.rih > 0 ? turn.pooh / turn.rih : Infinity, k3 = crush(ratio3, turn.pooh), rt = (x: number) => (Number.isFinite(x) && x < 100 ? `${x.toFixed(1)} to 1` : 'over 100 to 1');
  add('wire', g4, 'C3', k3[0], `The most the surface weight changes from running in to pulling out is ${n0(lb(turn.pooh - turn.rih))} lb, with the string at ${n0(ft(turn.D))} ft.`, `Ratio ${rt(ratio3)}: the risk of crushing the wire on the drum is ${k3[1]}.`);
  const maxWork = last.sw70 ? Math.min(last.sw70, last.solSw) : last.solSw, ratio4 = last.slack > 0 ? maxWork / last.slack : Infinity, k4 = crush(ratio4, maxWork);
  add('wire', g4, 'C4', k4[0], `Working a stuck string at ${n0(depth)} ft, the surface weight goes from ${n0(lb(last.slack))} lb (slack at the head) to ${n0(lb(maxWork))} lb.`, `Ratio ${rt(ratio4)}: the risk of crushing the wire on the drum is ${k4[1]}.`);
  for (const key of ['in', 'out'] as const) { const p = res.parts[key]; add('wire', g4, key === 'in' ? 'C5' : '', 'info', `Force on the wire ${key === 'in' ? 'running in' : 'pulling out'} at ${n0(depth)} ft is ${n0(lb(p.wireWeight + p.wireFriction + p.wireFluid))} lb: weight ${n0(lb(p.wireWeight))}, friction ${n0(lb(p.wireFriction))}, fluid ${n0(lb(p.wireFluid))} lb.`); }
  add('wire', g4, 'C6', tight ? overLevel(lb(least(tight, share)!)) : 'red', c6t);

  // ---- pulling the weak point
  const g5 = 'Pulling the weak point', strong = d.op.wp_high_lb ? last.swHi : last.swLo;
  if (!strong) add('weak', g5, 'WP1', 'na', 'No weak point given.');
  else {
    const t = strong + Math.max(0, last.whpOut - inp.op.sbfPooh), p = (lb(t) / Math.max(1, mbl)) * 100, r = last.pooh > 0 ? t / last.pooh : Infinity, k = crush(r, t);
    add('weak', g5, 'WP1', 'info', `Pulling the ${d.op.wp_high_lb ? 'high' : 'low'} weak point with the string stuck at ${n0(depth)} ft puts up to ${n0(lb(t))} lb on the wire.`, `The weight indicator then reads ${n0(lb(strong))} lb.`);
    add('weak', g5, 'WP2', p >= 100 ? 'red' : p > pct ? 'yellow' : 'green', `That is ${p.toFixed(1)} % of the breaking strength of ${n0(mbl)} lb${p >= 100 ? ': the wire can part before the weak point' : p > pct ? `, over the safe operating load of ${pct} %` : ''}.`);
    add('weak', g5, 'WP3', k[0], `Between pulling the weak point and pulling out free, the surface weight changes by ${n0(lb(strong - last.pooh))} lb.`, `Ratio ${rt(r)}: the risk of crushing the wire on the drum is ${k[1]}.`);
  }
  const reds = out.filter((c) => c.level === 'red'), yellows = out.filter((c) => c.level === 'yellow'), overall = reds.length ? 'red' : yellows.length ? 'yellow' : 'green';
  return { overall, checks: out, line: overall === 'red' ? 'Stop: with these inputs the job probably can’t be done.' : overall === 'yellow' ? 'Caution: the job can be done, with points that need attention.' : 'The job can be done with these inputs.' };
}
