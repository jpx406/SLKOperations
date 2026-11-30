// The Run Predictor engine against figures worked out by hand (6z.81).
import { describe, expect, it } from 'vitest';
import { calculate, defaultFriction, defaultOperationInputs, flowThatStops, solver, toolDrag, wireDrag } from '../src/shared/runPredictor/engine';
import type { RunPredictorInput, SurveyStation } from '../src/shared/runPredictor/types';

const R = Math.PI / 180;
const make = (survey: SurveyStation[], over: Partial<RunPredictorInput> = {}): RunPredictorInput => ({
  op: { ...defaultOperationInputs(), sbfRih: 0, sbfPooh: 0 }, friction: { ...defaultFriction(), def: 0.3, wire: 0.3 },
  well: { loc: '', name: '', depthRef: 'top', survey, geometry: [], sections: [] },
  wire: { name: '', dia: 0.125, breaking: 1200, maxTension: 600, wAir: 60, wH2O: 52, stretch: 5 },
  tools: [{ name: 'Stem', len: 3, od: 1.5, idd: 0, wt: 60 }], ...over,
});
const vertical = [{ md: 0, inc: 0, azi: 0 }, { md: 3000, inc: 0, azi: 0 }], fluid = (rho: number) => ({ loc: '', name: '', depthRef: 'top' as const, survey: vertical, geometry: [{ top: 0, desc: '', kind: 'Tubing' as const, len: 3000, id: 2.441 }], sections: [{ name: 'f', top: 0, bottom: 3000, type: 'f', rho }] });

describe('the wire around a curve', () => {
  // 1,000 m of vertical hole, then a 500 m curve to 45°: pulled over the top of the curve
  const curve = [{ md: 0, inc: 0, azi: 0 }, { md: 1000, inc: 0, azi: 0 }, { md: 1500, inc: 45, azi: 0 }];
  it('carries the capstan answer when the wire weighs nothing', () => {
    const inp = make(curve, { wire: { ...make(curve).wire, wAir: 0, wH2O: 0 } }), S = solver(inp);
    const out = S.run(1500, 1, { head: 100 }).Teff, inn = S.run(1500, -1, { head: 100 }).Teff;
    expect(out).toBeCloseTo(100 * Math.exp(0.3 * 45 * R), 1);
    expect(inn).toBeCloseTo(100 * Math.exp(-0.3 * 45 * R), 1);
  });
  it('takes the weight of the wire off the curve’s side force while the hole builds', () => {
    // N = |T·Δinc − w·sinθ| per metre: with a light pull the wire lies on the low side, with a heavy one on the high side
    const S = solver(make(curve)), n: number[] = [];
    S.run(1500, 1, { head: 30, trace: (_md, _T, N) => n.push(N) });
    const T0 = 30, dInc = (45 * R) / 500, w = 0.06;
    expect(n[0]).toBeCloseTo(Math.abs(T0 * dInc - w * Math.sin(45 * R)), 3);
  });
  it('adds the turn at right angles', () => {
    const S = solver(make([{ md: 0, inc: 45, azi: 0 }, { md: 1000, inc: 45, azi: 90 }])), n: number[] = [];
    S.run(1000, 1, { head: 50, trace: (_md, _T, N) => n.push(N) });
    expect(n[0]).toBeCloseTo(Math.hypot(0.06 * Math.sin(45 * R), 50 * ((90 * R) / 1000) * Math.sin(45 * R)), 3);
  });
});

describe('the string', () => {
  it('floats by the volume of its OD, or as steel when the OD is not known', () => {
    const well = fluid(1000), v = (Math.PI / 4) * (1.5 * 0.0254) ** 2 * 3;
    expect(solver(make(vertical, { well })).run(1000, 1).forces.weight).toBeCloseTo(60 - 1000 * v, 4);
    expect(solver(make(vertical, { well, tools: [{ name: 'Stem', len: 3, od: 0, idd: 0, wt: 60 }] })).run(1000, 1).forces.weight).toBeCloseTo(60 * (1 - 1000 / 7850), 4);
  });
  it('hangs its length below the cable head when the depth is to its bottom', () => {
    const S = solver(make(vertical, { well: { ...fluid(0), depthRef: 'bottom' } }));
    expect(S.run(1000, 1).head).toBe(997);
    expect(S.run(1000, 1).Teff).toBeCloseTo(60 + 0.06 * 997, 6);
    expect(S.run(2, 1).head).toBe(0);
  });
  it('has its own friction running in and pulling out', () => {
    const inc = [{ md: 0, inc: 60, azi: 0 }, { md: 1000, inc: 60, azi: 0 }], S = solver(make(inc, { friction: { def: 0.3, out: 0.2, wire: 0.3, wireOut: 0.2, factor: 1, tool: {} } }));
    const N = 0.06 * 1000 * Math.sin(60 * R), W = 0.06 * 1000 * Math.cos(60 * R);
    expect(S.run(1000, -1).Teff).toBeCloseTo(60 * Math.cos(60 * R) + W - 0.3 * (60 * Math.sin(60 * R) + N), 2);
    expect(S.run(1000, 1).Teff).toBeCloseTo(60 * Math.cos(60 * R) + W + 0.2 * (60 * Math.sin(60 * R) + N), 2);
  });
  it('is pulled in by a tractor, running in only', () => {
    const inp = make(vertical); inp.op.tractor = 40; const S = solver(inp);
    expect(S.run(1000, -1).Thead).toBeCloseTo(100, 6); expect(S.run(1000, 1).Thead).toBeCloseTo(60, 6);
  });
});

describe('the fluid', () => {
  const D = 2.441 * 0.0254, d = 1.5 * 0.0254;
  it('pushes the string the way it passes it, and not at all when it moves with it', () => {
    expect(toolDrag(d, D, 3, 0.005, 0, 1000, 0.001).force).toBeGreaterThan(0);
    expect(toolDrag(d, D, 3, -0.005, 0, 1000, 0.001).force).toBeLessThan(0);
    expect(toolDrag(d, D, 3, 0, 1, 1000, 0.001).force).toBeLessThan(0);
    expect(toolDrag(d, D, 3, 0, 0, 1000, 0.001).force).toBe(0);
    expect(toolDrag(D, D, 3, 0.005, 0, 1000, 0.001).force).toBe(0);   // it does not fit: nothing to work out
    expect(toolDrag(d, D, 3, 0.005, 0, 0, 0.001).force).toBe(0);      // gas
  });
  it('drags the wire as a still wire in still fluid: not at all; pumped down, down', () => {
    expect(wireDrag(0.003, D, 0, 0, 1000, 0.001)).toBe(0);
    expect(wireDrag(0.003, D, 0.005, 0, 1000, 0.001)).toBeGreaterThan(0);
    expect(wireDrag(0.003, D, 0, 1, 1000, 0.001)).toBeCloseTo((-2 * Math.PI * 0.001) / Math.log(D / 0.003), 6);
  });
  it('flowing up, stops a light string at a lower rate than a heavy one', () => {
    const at = (wt: number) => flowThatStops(make(vertical, { well: fluid(1000), tools: [{ name: 's', len: 3, od: 1.5, idd: 0, wt }] }), [2000])!.rate;
    expect(at(30)).toBeLessThan(at(60));
    const r = flowThatStops(make(vertical, { well: fluid(1000) }), [2000])!, S = solver(make(vertical, { well: fluid(1000) }));
    expect(S.run(2000, -1, { rate: -r.rate, up: 1 }).minT).toBeCloseTo(0, 1);
  });
  it('gives the pressure of the column, less what the flow takes off it', () => {
    const inp = make(vertical, { well: fluid(1000) }), S = solver(inp), still = S.pressure(2000, { speed: 0, whp: 0, rate: 0, tractor: 0 });
    expect(still / 9.80665 / 1000).toBeCloseTo(2000, -1);
    expect(S.pressure(2000, { speed: 0, whp: 0, rate: 0.3, tractor: 0 })).toBeLessThan(still);
    expect(S.pressure(2000, { speed: 0, whp: 0, rate: -0.3, tractor: 0 })).toBeGreaterThan(still);
  });
});

describe('stretch, weak point and pulls', () => {
  it('stretches a hanging wire by its pull, less the pressure, plus the heat', () => {
    const inp = make(vertical), k = 5 / (1000 * 5000), T = 60 * 1000 + (0.06 * 1000 ** 2) / 2;
    expect(solver(inp).run(1000, 1).stretch).toBeCloseTo(T * 9.80665 * k, 2);
    inp.op.whpRih = 20; expect(solver(inp).run(1000, -1).stretch).toBeCloseTo((T - 20 * 1000) * 9.80665 * k, 2);
    inp.op.whpRih = 0; inp.op.surfF = 70; inp.op.bottomF = 370;   // 0.1 °F per m: 50 °F on average over 1,000 m
    expect(solver(inp).run(1000, 1).stretch).toBeCloseTo(T * 9.80665 * k + 7e-6 * 50 * 1000, 2);
  });
  it('lowers the weak point with heat', () => {
    const inp = make(vertical); inp.op.surfF = 70; inp.op.bottomF = 270; inp.op.wpWarm = 0.0005;
    expect(solver(inp).wpAt(3000, 1000)).toBeCloseTo(900, 3); expect(solver(inp).wpAt(0, 1000)).toBeCloseTo(1000, 3);
  });
  it('finds the pick-up that gives the safe operating load at surface', () => {
    const inp = make(vertical); inp.op.sol = 500; inp.op.whpPooh = 30; inp.op.sbfPooh = 10;
    const r = calculate(inp, { pulls: true }).rows.at(-1)!;
    expect(r.solSw).toBe(480);                                  // the wire below the stuffing box carries 500
    expect(r.solHead!).toBeCloseTo(480 + 30 - 10 - 0.06 * r.head, 1);
  });
  it('uses the conditions of the depth', () => {
    const inp = make(vertical); inp.op.profile = [{ dir: -1, to: 1000, speed: 10, whp: 5, rate: 0, tractor: 0 }, { dir: -1, to: 3000, speed: 10, whp: 25, rate: 0, tractor: 7 }];
    const S = solver(inp);
    expect([S.conditions(500, -1).whp, S.conditions(1000, -1).whp, S.conditions(1001, -1).whp, S.conditions(9000, -1).tractor, S.conditions(500, 1).whp]).toEqual([5, 5, 25, 7, 0]);
  });
  it('finds the lowest tension anywhere on the wire, not only at the head', () => {
    const flat = [{ md: 0, inc: 0, azi: 0 }, { md: 500, inc: 0, azi: 0 }, { md: 800, inc: 89, azi: 0 }, { md: 2500, inc: 89, azi: 0 }];
    const r = solver(make(flat, { tools: [{ name: 's', len: 3, od: 1.5, idd: 0, wt: 60, rollers: true, rollersPct: 100 }] })).run(2500, -1);
    expect(r.minT).toBeLessThan(r.Thead); expect(r.minAt).toBeGreaterThan(400); expect(r.minAt).toBeLessThan(800);
  });
});
