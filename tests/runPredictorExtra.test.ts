// The Run Predictor's inputs and calculations from the Cerberus guide (6z.82), against figures worked out by hand.
import { describe, expect, it } from 'vitest';
import { calculate, depthGrid, eccentric, gasDensity, solver } from '../src/shared/runPredictor/engine';
import { applyDefaults, cleanRun, emptyRun, pickDefaults, predict, toEngine, toTool, type FieldPoint, type RunData } from '../src/shared/runPredictor/runData';
import { deepest, fieldPoints, fitFriction, inLimits, jarLoads, runAtDepth, runExtra, sensitivity, toolFit, weakPoint, withParam } from '../src/shared/runPredictor/runExtra';
import { ftToM, kgToLb, lbToKg, mToFt } from '../src/shared/runPredictor/units';

const R = Math.PI / 180;
const base = (op: Partial<RunData['op']> = {}, over: Partial<RunData> = {}): RunData => ({
  ...emptyRun(), well: { depth_ref: 'bottom', survey: [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 10000, inc_deg: 0, azi_deg: 0 }], geometry: [], fluids: [] },
  wire: { ...emptyRun().wire, dia_in: 0.125, mbl_lb: 2700, weight_lb_kft: 41.8, stretch_ft_kft_klb: 2.8 }, tools: [toTool({ name: 'Stem', length_ft: 10, od_in: 1.5, weight_lb: 150 })],
  op: { ...emptyRun().op, siwhp_psi: 0, sbf_rih_lb: 0, sbf_pooh_lb: 0, ...op }, ...over,
});
/** A well that kicks off at 2,000 ft and holds 45° from 4,000. */
const bent = (op: Partial<RunData['op']> = {}, over: Partial<RunData> = {}): RunData => { const d = base(op, over); d.well = { ...d.well, survey: [[0, 0], [2000, 0], [4000, 45], [10000, 45]].map(([md_ft, inc_deg]) => ({ md_ft, inc_deg, azi_deg: 0 })), geometry: [{ top_ft: 0, length_ft: 10000, desc: '', id_in: 2.441 }] }; return d; };
const at = (d: RunData, ft: number) => { const S = solver(toEngine(d)); return { in: S.run(ftToM(ft), -1), out: S.run(ftToM(ft), 1), S }; };

describe('the fluid', () => {
  it('drags a string off the middle less: the published figure is the one the reports gave (0.713)', () => {
    expect(eccentric(0, 0.9)).toBe(1);
    expect(eccentric(0.75, 4.17 / 4.548)).toBeCloseTo(0.715, 3);
    expect(eccentric(1, 0.5)).toBeLessThan(eccentric(0.5, 0.5));
    const wet = (ecc: number) => { const d = bent({ ecc, speed_rih_fpm: 300 }); d.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4 }]; return -at(d, 8000).in.forces.fluid; };
    expect(wet(0)).toBeGreaterThan(wet(0.75));
  });
  it('is a gas of the right density (z = 0.776 at Tr 1.5, Pr 3, Standing and Katz)', () => {
    expect(gasDensity(0.7, 1990 * 6894.757, 106.7) / 16.018463).toBeCloseTo((1990 * 28.97 * 0.7) / (0.776 * 10.7316 * 566.4), 1);
    expect(gasDensity(0.7, 101325, 60) / 16.018463).toBeCloseTo(0.0535, 2);   // at surface: 0.7 of air
  });
  it('gas counts only when it is ticked and the temperatures are given', () => {
    const gas = { top_ft: 0, bottom_ft: 10000, name: 'Gas', density_pcf: 0, gas_sg: 0.65 }, make = (op: Partial<RunData['op']>) => { const d = base({ siwhp_psi: 5000, ...op }); d.well.fluids = [gas]; return kgToLb(at(d, 9000).out.Teff); };
    const dry = make({}), hot = { temp_surface_f: 80, temp_bottom_f: 220 };
    expect(make(hot)).toBeCloseTo(dry, 6); expect(make({ gas: true })).toBeCloseTo(dry, 6);
    const wet = make({ ...hot, gas: true }); expect(wet).toBeLessThan(dry - 8); expect(wet).toBeGreaterThan(dry - 40);
  });
  it('can be another one pulling out, with its own viscosity and factor', () => {
    const d = base(); d.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4 }]; d.fluids_out = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 80 }];
    const r = at(d, 9000), heavy = at({ ...d, well: { ...d.well, fluids: d.fluids_out }, fluids_out: undefined }, 9000);
    expect(r.out.Teff).toBeCloseTo(heavy.out.Teff, 6); expect(r.in.Teff).toBeGreaterThan(heavy.in.Teff);
    const drag = (p: object) => { const x = bent({ speed_pooh_fpm: 300, rate_pooh_bpm: -1 }); x.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4, ...p }]; return at(x, 8000).out.forces.fluid; };
    expect(drag({ factor: 0.5 })).toBeLessThan(drag({})); expect(Math.abs(drag({ visc_cp: 50 }) - drag({}))).toBeGreaterThan(0.2);
  });
});

describe('more inputs', () => {
  it('friction by depth is used where it says, in place of the single figures', () => {
    const flat = bent(), two = bent({}, { friction: { ...flat.friction, sections: [{ to_ft: 6000, in: 0.1, out: 0.1 }, { to_ft: 10000, in: 0.4, out: 0.35 }] } });
    const only = (v: number, w: number) => bent({}, { friction: { wire: v, wire_out: w, tools: v, tools_out: w, factor: 1 } });
    expect(at(two, 5000).in.Tsurf).toBeCloseTo(at(only(0.1, 0.1), 5000).in.Tsurf, 6);
    expect(at(two, 9000).in.Thead).toBeCloseTo(at(only(0.4, 0.35), 9000).in.Thead, 6);
    expect(at(two, 9000).out.Tsurf).toBeLessThan(at(only(0.4, 0.35), 9000).out.Tsurf);
  });
  it('a force on the end and a side force act at the string', () => {
    const S = at(base({ force_in_lb: -30, force_out_lb: 200 }), 5000);
    expect(kgToLb(S.in.Thead)).toBeCloseTo(120, 1); expect(kgToLb(S.out.Thead)).toBeCloseTo(350, 1);
    const side = (op: Partial<RunData['op']>) => { const d = base(op); d.tools[0].side_lb = 100; return d; };
    expect(kgToLb(at(side({}), 5000).in.Thead)).toBeCloseTo(150 - 30, 1); expect(kgToLb(at(side({}), 5000).out.Thead)).toBeCloseTo(150 + 25, 1);
    expect(kgToLb(at(side({ side_from_ft: 6000 }), 5000).in.Thead)).toBeCloseTo(150, 1);
  });
  it('the stretch can follow the effective tension', () => {
    const a = base({ siwhp_psi: 3000 }), b = base({ siwhp_psi: 3000, stretch: 'effective' });
    expect(at(b, 9000).in.stretch).toBeGreaterThan(at(a, 9000).in.stretch); expect(at(b, 9000).in.stretch).toBeCloseTo(at(base(), 9000).in.stretch, 6);
  });
  it('the slack limit turns the check red and the margin yellow', () => {
    const c1 = (op: Partial<RunData['op']>) => predict(base(op)).status!.checks.find((c) => c.code === 'C1')!.level;
    expect([c1({}), c1({ tool_margin_lb: 160 }), c1({ slack_lb: 160 })]).toEqual(['green', 'yellow', 'red']);
    expect(emptyRun().op.tool_margin_lb).toBe(100);
  });
  it('drum crush counts only over its share of the breaking strength', () => {
    const c3 = (op: Partial<RunData['op']>) => predict(bent({ siwhp_psi: 1500, sbf_rih_lb: 60, sbf_pooh_lb: 60, max_depth_ft: 1500, ...op })).status!.checks.find((c) => c.code === 'C3')!;
    expect(c3({}).level).toBe('green'); expect(c3({}).text[1]).toContain('under 25 %'); expect(c3({ crush_threshold_pct: 0 }).level).toBe('yellow');
  });
  it('the share of the weak point moves the overpull and its words', () => {
    const t = (pct: number) => predict(base({ wp_low_lb: 1000, wp_factor_pct: pct })).status!.checks.find((c) => c.code === 'MD2')!.text[0];
    expect(t(70)).toMatch(/to 70 % of the weak point is 550 lb/); expect(t(50)).toMatch(/to 50 % of the weak point is 350 lb/);
  });
  it('the answer can start lower, go finer, and always has the string entering and leaving a restriction', () => {
    const d = base({ top_ft: 2000, step_ft: 500, fine_from_ft: 5000, fine_to_ft: 5100, fine_step_ft: 10 }); d.well.geometry = [{ top_ft: 7003, length_ft: 4, desc: 'Nipple', id_in: 1.8 }];
    const inp = toEngine(d), g = depthGrid(ftToM(10000), inp.well, inp.op, ftToM(10)).map((x) => mToFt(x));
    expect(g[0]).toBeCloseTo(2000, 0); expect(g.filter((x) => x >= 5000 && x <= 5101).length).toBeGreaterThanOrEqual(11);
    for (const x of [7003, 7007, 7013, 7017]) expect(g.some((y) => Math.abs(y - x) < 0.3), String(x)).toBe(true);
    expect(g.length).toBeLessThan(50); expect(predict(d).notes.join()).toMatch(/Checked from 2,000 ft/);
  });
  it('are read back as saved, cut to their range', () => {
    const d = bent({ read_lb: 500, pump: [{ bpm: 2, psi: 300 }, { bpm: 0, psi: 100 }], ecc: 0.5, gas: true }, { fluids_out: [], sens: { a: 'whp', av: [0, 100], b: null, bv: [] }, field: { name: 'f', points: [{ ft: 100, lb: 50, dir: 'in' }] } });
    const r = (cleanRun(JSON.parse(JSON.stringify(d))) as { data: RunData }).data;
    expect(r.op).toEqual({ ...d.op, pump: [{ bpm: 0, psi: 100 }, { bpm: 2, psi: 300 }] }); expect([r.fluids_out, r.sens, r.field]).toEqual([d.fluids_out, d.sens, d.field]);
    expect((cleanRun({ ...d, op: { ...d.op, ecc: 7, wp_factor_pct: 900 } }) as { data: RunData }).data.op).toMatchObject({ ecc: 1, wp_factor_pct: 100 });
    expect(cleanRun({ ...d, fluids_out: [{ top_ft: 0, bottom_ft: 10, density_pcf: 900 }] })).toHaveProperty('error');
  });
});

describe('jars', () => {
  const d = base(); d.tools = [toTool({ name: 'Socket', length_ft: 1, od_in: 1.5, weight_lb: 8 }), toTool({ name: 'Stem', length_ft: 10, od_in: 1.5, weight_lb: 60 }), toTool({ name: 'Hydraulic jar', kind: 'jar_hyd', length_ft: 5, od_in: 1.5, weight_lb: 30, jar_low_lb: 400, jar_high_lb: 700 }), toTool({ name: 'Tool', length_ft: 2, od_in: 1.5, weight_lb: 20 })];
  it('fire when the cable head pulls their force and what hangs above them', () => {
    const j = jarLoads(d, toEngine(d), ftToM(10000), [ftToM(8000)])[0];
    expect(j.rows[0].low.head).toBeCloseTo(400 + 98, 1); expect(j.rows[0].high.head).toBeCloseTo(700 + 98, 1);
    expect(j.rows[0].low.sw).toBeCloseTo(498 + (41.8 * (8000 - 18)) / 1000, 0);
  });
  it('are red when that passes a limit, and not listed without a setting', () => {
    expect(predict(d).status!.checks.find((c) => c.code === 'J1')!.level).toBe('info');
    expect(predict({ ...d, op: { ...d.op, wp_low_lb: 450 } }).status!.checks.find((c) => c.code === 'J1')!.level).toBe('red');
    expect(predict(base()).status!.checks.some((c) => c.code === 'J1')).toBe(false);
  });
});

describe('a weight read at surface', () => {
  it('gives the pull downhole that makes that weight', () => {
    const d = bent({ read_lb: 900, read_ft: 9000, siwhp_psi: 1000, sbf_pooh_lb: 30 }), x = runAtDepth(d, toEngine(d))!;
    expect(kgToLb(solver(toEngine(d)).run(ftToM(9000), 1, { head: lbToKg(x.head!) }).Tsurf)).toBeCloseTo(900, 0);
    expect(x.bottom).toBeCloseTo(x.head! - 150 * (Math.cos(45 * R) + 0.25 * Math.sin(45 * R)), 0);
  });
  it('says when the wire alone weighs more', () => { const d = base({ read_lb: 100 }); expect(runAtDepth(d, toEngine(d))!.head).toBeNull(); });
});

describe('limits', () => {
  const wet = (op: Partial<RunData['op']> = {}) => { const d = bent(op); d.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4 }]; d.well.survey = [[0, 0], [2000, 0], [5000, 90], [10000, 90]].map(([md_ft, inc_deg]) => ({ md_ft, inc_deg, azi_deg: 0 })); return d; };
  it('the highest speed is the one where the wire just goes slack', () => {
    const d = bent({ max_speed_fpm: 1500 }); d.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4 }]; d.well.geometry[0].id_in = 1.7;
    const inp = toEngine(d), v = inLimits(d, inp, [ftToM(6000)])[0].speed!;
    expect(v).toBeGreaterThan(1); expect(v).toBeLessThan(1500);
    expect(solver(inp).run(ftToM(6000), -1, { speed: ftToM(v * 1.05) }).minT).toBeLessThanOrEqual(0); expect(solver(inp).run(ftToM(6000), -1, { speed: ftToM(v * 0.95) }).minT).toBeGreaterThan(0);
  });
  it('the least pump rate takes it along a flat well, and a higher pressure asks for more', () => {
    const d = wet(), r = inLimits(d, toEngine(d), [ftToM(1500), ftToM(9000)]);
    expect(r[0].pump).toBe(0); expect(r[1].speed).toBeNull(); expect(r[1].pump!).toBeGreaterThan(0.1);
    const S = solver(toEngine(d)); expect(S.run(ftToM(9000), -1, { rate: r[1].pump! * 0.158987294928 }).minT).toBeGreaterThan(0);
    const p = wet({ pump: [{ bpm: 0, psi: 0 }, { bpm: 10, psi: 20000 }] }); const q = inLimits(p, toEngine(p), [ftToM(1500)])[0]; expect(q.pump).toBe(0);
  });
  it('how deep: the first depth that fails, to a foot or so', () => {
    const d = wet(), x = deepest(toEngine(d)); expect(x.way).toBe('in'); expect(x.depth).toBeGreaterThan(2000); expect(x.depth).toBeLessThan(6500);
    const S = solver(toEngine(d)); expect(S.run(ftToM(x.depth - 5), -1).minT).toBeGreaterThan(0); expect(S.run(ftToM(x.depth + 5), -1).minT).toBeLessThanOrEqual(0);
    expect(deepest(toEngine(base()))).toMatchObject({ why: null }); expect(deepest(toEngine(base())).depth).toBeCloseTo(10000, 0);
  });
  it('a weak point between the two shares of the strength, less the wire', () => {
    const d = base(), x = weakPoint(d, toEngine(d), ftToM(10000));
    expect(x.low!).toBeCloseTo(1350 - 41.8 * 9.99, 0); expect(x.high!).toBeCloseTo(2160 - 41.8 * 9.99, 0); expect(x.ok).toBeNull();
    const h = base({ temp_surface_f: 70, temp_bottom_f: 270, wp_low_lb: 1200, wp_high_lb: 1500 }), y = weakPoint(h, toEngine(h), ftToM(10000));
    expect(y.lowCold!).toBeCloseTo(y.low! / 0.9, -1); expect(y.ok).toBe(true);
    const z = base({ wp_low_lb: 500, wp_high_lb: 600 }); expect(weakPoint(z, toEngine(z), ftToM(10000)).ok).toBe(false);
  });
});

describe('passing the curves', () => {
  it('a bar of length L in a curve of radius R takes L²/8R; knuckles split it', () => {
    const d = bent(); d.tools = [toTool({ name: 'Stem', length_ft: 40, od_in: 2.2, weight_lb: 100 })];
    const f = toolFit(d, toEngine(d)), radius = 2000 / (45 * R);
    expect(f.worst!.need).toBeCloseTo(((40 * 40) / (8 * radius)) * 12, 2); expect(f.worst!.gap).toBeCloseTo(0.241, 3); expect(f.worst!.need).toBeGreaterThan(f.worst!.gap);
    d.tools = [toTool({ name: 'A', length_ft: 20, od_in: 2.2, weight_lb: 50 }), toTool({ name: 'K', kind: 'knuckle', length_ft: 1, od_in: 1.5, weight_lb: 5 }), toTool({ name: 'B', length_ft: 19, od_in: 2.2, weight_lb: 50 })];
    const g = toolFit(d, toEngine(d)); expect(g.parts).toHaveLength(2); expect(g.worst!.need).toBeLessThan(f.worst!.need / 3);
    expect(toolFit(base(), toEngine(base())).worst).toBeNull();
  });
});

describe('what the answer depends on', () => {
  it('each row is the prediction with that one input changed', () => {
    const d = bent(), rows = sensitivity(d, { a: 'friction_in', av: [0.1, 0.3], b: 'string', bv: [150, 300] });
    expect(rows).toHaveLength(4); expect(rows.map((r) => [r.a, r.b])).toEqual([[0.1, 150], [0.1, 300], [0.3, 150], [0.3, 300]]);
    expect(rows[3].headIn).toBeCloseTo(kgToLb(calculate(toEngine(withParam(withParam(d, 'friction_in', 0.3), 'string', 300)), { coarse: true }).rows.at(-1)!.rihHead), 6);
    expect(rows[0].minTension).toBeGreaterThan(rows[2].minTension);
  });
  it('changes a copy, never the prediction', () => { const d = bent(), was = JSON.stringify(d); for (const k of ['depth', 'whp', 'density', 'flow_in', 'speed_in', 'force_in', 'mbl'] as const) withParam(d, k, 5); expect(JSON.stringify(d)).toBe(was); });
});

describe('the friction of a real job', () => {
  const truth = bent({ siwhp_psi: 500, sbf_rih_lb: 40, sbf_pooh_lb: 40 }, { friction: { wire: 0.21, wire_out: 0.17, tools: 0.21, tools_out: 0.17, factor: 1 } }), S = solver(toEngine(truth));
  const made = (off = 0): FieldPoint[] => Array.from({ length: 95 }, (_, i) => 300 + i * 100).flatMap((ft) => [{ ft, lb: kgToLb(S.run(ftToM(ft), -1).Tsurf) + off, dir: 'in' as const }, { ft, lb: kgToLb(S.run(ftToM(ft), 1).Tsurf) + off, dir: 'out' as const }]);
  it('is found back from the weights it made', () => {
    const d = bent({ siwhp_psi: 500, sbf_rih_lb: 40, sbf_pooh_lb: 40 }), f = fitFriction(d, made());
    expect(f.in!.mu).toBeCloseTo(0.21, 2); expect(f.out!.mu).toBeCloseTo(0.17, 2); expect(f.in!.rmsFit).toBeLessThan(1); expect(f.in!.rmsNow).toBeGreaterThan(f.in!.rmsFit + 5); expect(f.stuffing).toMatchObject({ offset: 0, sbf: 40 });
  });
  it('the straight part gives the stuffing box and the indicator’s offset', () => { const f = fitFriction(bent({ siwhp_psi: 500, sbf_rih_lb: 20, sbf_pooh_lb: 20 }), made(15)); expect(f.stuffing).toMatchObject({ offset: 15, sbf: 40 }); });
  it('says when it runs into the edge of the range, or has too few points', () => {
    const f = fitFriction(bent({ siwhp_psi: 500, sbf_rih_lb: 40, sbf_pooh_lb: 40 }), made().map((p) => ({ ...p, lb: p.dir === 'out' ? p.lb + 2000 : p.lb })));
    expect(f.out!.atEdge).toBe(true); expect(fitFriction(base(), made()).in).toBeNull();
  });
  it('takes the steady readings as one point each 100 ft and way', () => {
    const s = [...Array.from({ length: 9 }, (_, i) => ({ depth: 100 + i, ten: 50 + i, dir: 'RIH' })), { depth: 150, ten: 900, dir: 'STOP' }, { depth: 120, ten: 1, dir: 'POOH' }];
    expect(fieldPoints(s)).toEqual([{ ft: 104, lb: 54, dir: 'in' }]);
  });
});

describe('defaults', () => {
  it('keep how the run is worked out, never the well, the wire or the pressures', () => {
    const d = bent({ sbf_rih_lb: 77, siwhp_psi: 999, ecc: 0.4, max_depth_ft: 5000, wp_low_lb: 800 }), v = JSON.parse(JSON.stringify(pickDefaults(d))), x = applyDefaults(base({ siwhp_psi: 10 }), v);
    expect(x.op).toMatchObject({ sbf_rih_lb: 77, ecc: 0.4, siwhp_psi: 10, max_depth_ft: null, wp_low_lb: null });
    expect(JSON.stringify(v)).not.toMatch(/survey|serial|siwhp/);
  });
  it('fall back when they are damaged', () => { expect(applyDefaults(base(), { op: { ecc: 'x', sbf_rih_lb: -5 }, friction: { wire: 'y' } }).op).toMatchObject({ ecc: 0.75, sbf_rih_lb: 0 }); expect(applyDefaults(base(), null)).toEqual(applyDefaults(base(), {})); });
});

it('everything together is quick enough to work out as the page is used', () => {
  const d = bent(); d.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: '', density_pcf: 62.4 }];
  const t = performance.now(), x = runExtra(d, 10000); expect(performance.now() - t).toBeLessThan(3000); expect(x.limits).toHaveLength(20);
});
