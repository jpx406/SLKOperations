// Real runs against a prediction (6z.85): the Benchmark and pump readers, the staged fit and what is kept of it.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isBenchmark, parseBenchmark } from '../src/shared/benchmark';
import { pumpSeries, readPump } from '../src/shared/pumpLog';
import { applyFound, blindCheck, fieldAdvice, fieldPoints, fitRun, highestOut, together, weightAt, withDrag } from '../src/shared/runPredictor/fieldFit';
import { cleanLearned, learnedFor, lineOf, toLearn, type LearnedRow } from '../src/shared/runPredictor/learned';
import { cleanRun, emptyRun, planOf, plannedRun, predict, toEngine, toTool, type FieldPoint, type FieldRun, type RunData } from '../src/shared/runPredictor/runData';
import { solver } from '../src/shared/runPredictor/engine';
import { buildSamples, guessMapping, mappingProblems, parseTable } from '../src/shared/winchData';

const K2 = `Log File From 2K Board Backup : 2021.03.26 05:57:33\r\nFile #   Date/Time           Size (bytes)\r\n  541    21/03/20 23:59:58   29344210\r\n\r\nTime Unit Dir +/- Depth Speed Tension Pressure1 Pressure2 BUDepth DrumCount \r\n23:59:58 E S - 52.7 0.0 44  -23.83 -21.51 0 0 0.0 0.0\r\n23:59:59 E D + 0.4 120.5 60  -23.83 -21.51 0 0 0.0 0.0\r\n00:00:01 E D + 14463.0 244.5 1627  14488.15 14489.39 0 0 0.0 0.0\r\n00:00:02 E S + 41264124.0 2 3 0 0 0 0 0 0\r\n<EOF>\r\n`;
const HOIST = `Hoistman Log Begins On: 12-22-2020 At: 16:42:32\r\n\r\n16:42:37 1 Tension Units In Pounds From Acquisition Board\r\n16:42:38     400 Tension Alarm In Pounds From Acquisition Board\r\nTime Unit Stat Dir Depth Speed Tension Raw1 Raw2 Corr\r\n16:42:50 EMS + 215.47    0.0  -1999  215.47   215.47    0.00\r\n18:48:38 Strong:       0 All:       0 Strong Mark Ratio\r\n23:21:14 EsU + 926.90   16.7    417  926.90   -30.00    0.00\r\n01:30:28 E D +5969.50   30.2    971 5969.50   -30.00    0.00\r\n`;
const COMMA = 'Log File From 2K Board Backup : 2021.03.22 15:15:40\nFile #   Date/Time           Size (bytes)\n14067    21/03/15 20:53:19   1612847\n20:53:19, E, S, +3023.7, 0.0, 1209\n20:53:20, E, U, -131.2, 1.6, -43\n20:53:21, E, U, +3023.7, 10.5, 1205\n';

describe('Benchmark logs', () => {
  const read = (t: string) => { expect(isBenchmark(t)).toBe(true); const x = parseTable(t); return x.data.map((r) => [r[0], r[4], r[5], r[6]]); };
  it('reads the 2K backup, over midnight, without a damaged line', () => {
    expect(read(K2)).toEqual([['2021-03-20 23:59:58', '-52.7', '0.0', '44'], ['2021-03-20 23:59:59', '0.4', '120.5', '60'], ['2021-03-21 00:00:01', '14463.0', '244.5', '1627']]);
  });
  it('reads the Hoistman logs past 1,000 ft, where the sign touches the depth', () => {
    expect(read(HOIST)).toEqual([['2020-12-22 16:42:50', '215.47', '0.0', '-1999'], ['2020-12-22 23:21:14', '926.90', '16.7', '417'], ['2020-12-23 01:30:28', '5969.50', '30.2', '971']]);
    expect(read(HOIST.replace('Hoistman Log', 'D Log').replace(/Time Unit.*\r\n/, ''))).toHaveLength(3);
  });
  it('reads the comma export, which has no heading', () => { expect(read(COMMA).map((r) => r[1])).toEqual(['3023.7', '-131.2', '3023.7']); });
  it('is mapped without help, in the places HOISLOG always had', () => {
    const t = parseBenchmark(K2), m = guessMapping(t);
    expect([m.time, m.depth, m.speed, m.tension, m.depthUnit, m.tensionUnit]).toEqual([0, 4, 5, 6, 'ft', 'lbs']); expect(mappingProblems(t, m)).toEqual([]);
    expect(buildSamples(t, m).map((s) => s.depth)).toEqual([0.4, 14463]);
    expect(guessMapping(parseBenchmark(K2.replace(/ E /g, ' M ')))).toMatchObject({ depthUnit: 'm', speedUnit: 'mpm' });
  });
  it('leaves other files alone', () => { for (const t of ['Time,Depth,Tension\n00:00:01,10,200\n00:00:02,11,201', 'Elapsed Depth Tension\n1 10 200\n2 11 201\n']) expect(isBenchmark(t)).toBe(false); });
});
it('a recording with no depth at its start is read (Lineminder)', () => {
  const t = { header: ['DateTime', 'Elapsed (s)', 'Depth (ft)', 'Tension (lb)'], data: [['2022-05-10 00:00:00', '0', '', '1'], ['2022-05-10 00:00:01', '1', '5', '2']], delim: 'x', preview: '', hasHeader: true };
  expect(mappingProblems(t, guessMapping(t))).toEqual([]); expect(mappingProblems({ ...t, data: t.data.slice(0, 1) }, guessMapping(t))).toEqual(['The depth column is not a number']);
});

describe('pump logs', () => {
  const at = Date.UTC(2026, 3, 9, 0, 53, 0) / 1000;
  const one = (rate: number) => readPump('p', `Date,Time,Pump ID,Discharge Pressure,Pump RPM,Discharge Rate,Discharge Total,Charge Pressure\n${[0, 5, 10, 15].map((s) => `04/09/2026,00:53:${String(s).padStart(2, '0')},HP52,6000,900,${rate},5,30`).join('\n')}`);
  it('takes the rate and the discharge pressure, adds the pumps, and finds which way round the date is', () => {
    const p = pumpSeries([one(3.5), one(4)], at, at + 3600); expect(p.at(at + 3)).toMatchObject({ bpm: 7.5, psi: 6000 }); expect(p.at(at + 900)).toBeNull();
    const sept = Date.UTC(2026, 8, 4, 0, 53, 0) / 1000; expect(pumpSeries([one(4)], sept, sept + 3600).at(sept + 3)).toMatchObject({ bpm: 4 });
  });
  it('takes the total when there is a column for each pump, and the clock can be moved', () => {
    const f = readPump('t', 'Date,Time,Discharge Pressure,Discharge Ratep2,Discharge Rate3,Discharge Rate\n4/9/2026,0:53:00,6000,2,3,5\n4/9/2026,0:53:10,6000,2,3,5');
    expect(f.t.header[f.rate]).toBe('Discharge Rate'); expect(pumpSeries([f], at, at + 600, 5).at(at + 300)).toMatchObject({ bpm: 5 });
  });
  it('refuses a file with no rate', () => { expect(() => readPump('x.csv', 'Time,Depth,Tension\n00:00:01,1,2\n00:00:02,1,2')).toThrow('no rate'); });
});

// a well with 6,000 ft straight, a build to 90 and a horizontal part; a made log with a known answer
const survey = [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 6000, inc_deg: 0, azi_deg: 0 }, { md_ft: 7500, inc_deg: 90, azi_deg: 0 }, { md_ft: 10000, inc_deg: 90, azi_deg: 0 }];
const base = (p: Partial<RunData> = {}): RunData => {
  const E = emptyRun(), c = cleanRun({ ...E, facts: { ...E.facts, well: 'TEST-1', field: 'TESTF', unit_number: 'U-1' }, well: { depth_ref: 'bottom', survey, geometry: [{ top_ft: 0, length_ft: 10000, desc: '', id_in: 3.92 }], fluids: [{ top_ft: 0, bottom_ft: 10000, name: 'Water', density_pcf: 62.31, visc_cp: 1 }] },
    wire: { ...E.wire, dia_in: 0.288, mbl_lb: 10200, weight_lb_kft: 157, water_lb_kft: 130, stretch_ft_kft_klb: 1.55, braided: true, grade: 'EHS' }, tools: [toTool({ name: 'Stem', length_ft: 20, od_in: 2.75, weight_lb: 600 })],
    op: { ...E.op, siwhp_psi: 2000, sbf_rih_lb: 50, sbf_pooh_lb: 50, speed_rih_fpm: 100, speed_pooh_fpm: 100, max_depth_ft: 10000 }, friction: { ...E.friction, wire: 0.3, wire_out: 0.25, tools: 0.3, tools_out: 0.25 }, ...p });
  if ('error' in c) throw new Error(c.error);
  return c.data;
};
const truth = base({ op: { ...base().op, sbf_rih_lb: 90, sbf_pooh_lb: 90 }, friction: { wire: 0.21, wire_out: 0.17, tools: 0.21, tools_out: 0.17, factor: 1 } });
/** The log that `t` would give, with the indicator's scale and zero; `pump` gives the rate at a depth, running in. */
const made = (t: RunData, k = 1, z = 0, pump?: (ft: number) => number, name = 'Run'): FieldRun => {
  const S = solver(toEngine(t)), points: FieldPoint[] = [];
  for (let ft = 300; ft < 9900; ft += 100) for (const dir of ['in', 'out'] as const) { const p: FieldPoint = { ft, lb: 0, dir, fpm: dir === 'in' ? 200 : 240, ...(pump && dir === 'in' ? { bpm: pump(ft), psi: pump(ft) ? 2600 : 2000 } : {}) }; points.push({ ...p, lb: Math.round(k * weightAt(S, t, p) + z) }); }
  return { name, points };
};

describe('the staged fit', () => {
  it('finds the scale, the zero, the stuffing box and the friction that made the log', () => {
    const f = fitRun(base(), made(truth, 0.87, -60));
    expect(f.straight!.scale).toBeCloseTo(0.87, 2); expect(f.straight!.zero).toBeCloseTo(-60, -1); expect(f.straight!.sbf).toBeCloseTo(90, -0.5); expect(f.straight!.ok).toBe(true);
    expect(f.out!.mu).toBeCloseTo(0.17, 2); expect(f.in!.mu).toBeCloseTo(0.21, 1); expect(f.straight!.rmsFit).toBeLessThan(3); expect(f.out!.rmsFit).toBeLessThan(6);
    expect(f.zones.map((z) => z.label)).toEqual(['Straight, upper half', 'Straight, lower half', 'Build', 'Horizontal']); for (const z of f.zones) { expect(Math.abs(z.outFit!)).toBeLessThan(12); expect(Math.abs(z.outNow!)).toBeGreaterThan(25); }
    expect(fieldAdvice(together([f]), [])[0]).toContain('87 %');
  });
  it('does not put a wrong scale into the friction', () => { const a = fitRun(base(), made(truth)), b = fitRun(base(), made(truth, 0.85)); expect(Math.abs(a.out!.mu - b.out!.mu)).toBeLessThan(0.01); });
  it('uses the logged speed, not the planned one', () => {
    const S = solver(toEngine(truth)), p: FieldPoint = { ft: 5000, lb: 0, dir: 'in' }; expect(weightAt(S, truth, { ...p, fpm: 300 })).toBeLessThan(weightAt(S, truth, { ...p, fpm: 50 }) - 3);
  });
  it('leaves out the weights pumped with no pump log, and says so', () => {
    const op = { ...base().op, profile: [{ dir: 'in', to_ft: 5900, speed_fpm: 200, whp_psi: 2000, rate_bpm: 0, tractor_lb: 0 }, { dir: 'in', to_ft: 10000, speed_fpm: 160, whp_psi: 2500, rate_bpm: 6, tractor_lb: 0 }, { dir: 'out', to_ft: 10000, speed_fpm: 200, whp_psi: 2000, rate_bpm: 0, tractor_lb: 0 }] };
    const f = fitRun(base({ op } as never), made(truth)); expect(f.in).toBeNull(); expect(f.out!.mu).toBeCloseTo(0.17, 1); expect(f.notes.join()).toContain('no pump log');
  });
  it('finds the drag from a pump log, with the friction found where it was not pumped', () => {
    const rate = (ft: number) => (ft < 7000 ? 0 : ft < 8500 ? 3 : 6), f = fitRun(base(), made(withDrag(truth, 1.4), 0.9, -20, rate));
    expect(f.in!.mu).toBeCloseTo(0.21, 1); expect(f.drag!.own).toBe(true); expect(f.drag!.factor).toBeGreaterThan(1.3); expect(f.drag!.factor).toBeLessThan(1.5); expect(f.drag!.rmsFit).toBeLessThan(f.drag!.rmsNow);
    const g = fitRun(base(), made(withDrag(base({ friction: { wire: 0.2, wire_out: 0.2, tools: 0.2, tools_out: 0.2, factor: 1 } }), 1.4), 1, 0, (ft) => (ft < 5500 ? 0 : 5)));
    expect(g.in).toBeNull(); expect(g.drag).toMatchObject({ own: false }); expect(g.drag!.factor).toBeCloseTo(1.4, 0); expect(g.notes.join()).toContain('friction out in its place');
  });
  it('refuses a log of another string, one with no straight hole, and a friction at the limit', () => {
    const other = fitRun(base(), made(truth, 0.55)); expect(other.straight!.ok).toBe(false); expect(other.out).toBeNull(); expect(other.notes.join()).toMatch(/55 %.*not the one given/s);
    const r = made(truth), deep = fitRun(base(), { ...r, points: r.points.filter((p) => p.ft > 7000) }); expect(deep.straight).toBeNull(); expect(deep.out).toBeNull(); expect(deep.notes.join()).toContain('No straight hole');
    const hi = fitRun(base(), { ...r, points: r.points.map((p) => (p.dir === 'out' && p.ft > 6100 ? { ...p, lb: p.lb + 4000 } : p)) }); expect(hi.out!.atEdge).toBe(true); expect(together([hi]).out).toBeNull(); expect(toLearn([hi])[0].out).toBeNull();
  });
  it('a short straight part keeps the scale at 1; one way only leaves the stuffing box out', () => {
    const r = made(truth, 1, 30), s = fitRun(base(), { ...r, points: r.points.filter((p) => p.ft > 4600) }); expect(s.straight).toMatchObject({ scaled: false, scale: 1 }); expect(s.straight!.zero).toBeCloseTo(30, -1);
    const o = fitRun(base(), { ...r, points: r.points.filter((p) => p.dir === 'out') }); expect(o.straight!.sbf).toBeNull(); expect(o.in).toBeNull(); expect(o.out).not.toBeNull();
  });
  it('a bad reading or two does not move it', () => { const r = made(truth, 0.9, 0); r.points[20].lb += 900; r.points[33].lb -= 700; const f = fitRun(base(), r); expect(f.straight!.scale).toBeCloseTo(0.9, 2); });
  it('each run is predicted from the others, and the one that came out low is said', () => {
    const runs = [0.88, 0.9, 0.92, 1.05].map((k, i) => made(truth, k, 0, undefined, `R${i}`)), fits = runs.map((r) => fitRun(base(), r)), b = blindCheck(base(), runs, fits), a = together(fits);
    expect(b).toHaveLength(4); expect(b[1].rmsFound).toBeLessThan(b[1].rmsPlan); expect(b[3].found).toBeLessThan(b[3].read); expect(fieldAdvice(a, b).join()).toContain('Keep the planned weights');
    expect(a.scale).toMatchObject({ n: 4, lo: 0.88, hi: 1.05 }); expect(blindCheck(base(), runs.slice(0, 2), fits.slice(0, 2))).toEqual([]);
  });
});

describe('what is found, on the prediction', () => {
  it('keeps the plan beside it, warns when the pull comes out lower, and goes back', () => {
    const d = base({ friction: { wire: 0.3, wire_out: 0.25, tools: 0.3, tools_out: 0.25, factor: 1.1 } }), x = { ...applyFound(d, { out: 0.15, sbf: 80, drag: 1.3 }), planned: planOf(d, '2 runs') }, c = cleanRun(JSON.parse(JSON.stringify(x)));
    if ('error' in c) throw new Error(c.error);
    expect(c.data.friction).toMatchObject({ wire: 0.33, wire_out: 0.15, tools_out: 0.15, factor: 1 }); expect(c.data.op.sbf_rih_lb).toBe(80); expect(c.data.well.fluids[0].factor).toBe(1.3);
    const a = predict(c.data); expect(a.planned_lb!).toBeCloseTo(highestOut(d), 6); expect(a.warnings.map((w) => w.text).join()).toContain('as planned'); expect(a.notes.join()).toContain('Values from real runs: 2 runs');
    const back = plannedRun(c.data); expect(back.friction).toEqual(d.friction); expect(back.op).toEqual(d.op); expect(back.well).toEqual(d.well); expect(back.planned).toBeUndefined(); expect(back.fluids_out).toBeUndefined();
    // the first plan stays when values are put on again
    expect(planOf(c.data, 'again').friction).toEqual(d.friction);
  });
  it('a prediction kept with one run before 6z.85 still opens', () => {
    const c = cleanRun({ ...base(), field: { name: 'old', points: [{ ft: 100, lb: 50, dir: 'in' }] } }); if ('error' in c) throw new Error(c.error);
    expect(c.data.real).toEqual([{ name: 'old', points: [{ ft: 100, lb: 50, dir: 'in' }] }]);
  });
  it('keeps at most 12 runs and 5,000 points', () => {
    const c = cleanRun({ ...base(), real: Array.from({ length: 20 }, (_, i) => ({ name: `${i}`, points: Array.from({ length: 900 }, (_x, k) => ({ ft: k * 10, lb: 100, dir: 'out', bpm: 3, psi: 100.4, fpm: 120 })) })) }); if ('error' in c) throw new Error(c.error);
    expect(c.data.real!.reduce((a, r) => a + r.points.length, 0)).toBe(5000); expect(c.data.real![0].points[0]).toEqual({ ft: 0, lb: 100, dir: 'out', fpm: 120, bpm: 3, psi: 100 });
  });
});

describe('learned values', () => {
  const row = (id: string, p: Partial<LearnedRow>, n: number): LearnedRow => ({ id, run_id: id, name: id, well: id, line: lineOf(base().wire), unit: 'U-1', field: 'TESTF', updated_at: '', runs: Array.from({ length: n }, (_, i) => ({ scale: 0.9 + i / 100, zero: 0, sbf: 60, in: null, out: 0.2 + i / 100, drag: null })), ...p });
  it('show from three runs up, closest first, the same rows once', () => {
    expect(learnedFor([row('a', {}, 2)], base())).toEqual([]);
    const g = learnedFor([row('a', {}, 2), row('b', { unit: 'u-1 ', field: 'testf' }, 1), row('c', { unit: 'U-9' }, 4)], base());
    expect(g.map((x) => [x.key, x.runs, x.wells])).toEqual([['all', 3, 2], ['line_field', 7, 3]]); expect(g[0].out).toMatchObject({ n: 3, mid: 0.2, lo: 0.2, hi: 0.21 }); expect(g[0].in).toBeNull();
    expect(learnedFor([row('a', { line: 'Wire 0.125 in' }, 5)], base()).map((x) => x.key)).toEqual(['unit']);
  });
  it('of a copied prediction count once', () => { expect(learnedFor([row('a', {}, 2), row('b', {}, 2)], base())).toEqual([]); });
  it('hold only figures in range', () => { expect(cleanLearned([{ out: 0.2, in: 0.9, scale: 'x', sbf: -4 }, { out: 2 }, null])).toEqual([{ scale: null, zero: null, sbf: null, in: null, out: 0.2, drag: null }]); });
});
it('takes the steady readings as one point each 100 ft and way, with the speed and the pump', () => {
  const s = [...Array.from({ length: 9 }, (_, i) => ({ depth: 100 + i, ten: 50 + i, dir: 'RIH' })), { depth: 150, ten: 900, dir: 'STOP' }, { depth: 120, ten: 1, dir: 'POOH' }];
  expect(fieldPoints(s)).toEqual([{ ft: 104, lb: 54, dir: 'in' }]);
  expect(fieldPoints([...s.slice(0, 9).map((x) => ({ ...x, sp: 200, bpm: 3, psi: 900 })), { depth: 120, ten: 9000, dir: 'RIH', sp: 20 }])).toEqual([{ ft: 104, lb: 54, dir: 'in', fpm: 200, bpm: 3, psi: 900 }]);
});

// ten runs of one horizontal well: a client's, so kept in replica/sources (gitignored)
const REAL = 'replica/sources/field-runs.json';
describe.skipIf(!existsSync(REAL))('a real job (local)', () => {
  it('scale 0.87, friction out 0.23, and better than the plan on a run it has not seen', () => {
    const { data, runs } = JSON.parse(readFileSync(REAL, 'utf8')) as { data: RunData; runs: FieldRun[] }, fits = runs.map((r) => fitRun(data, r)), a = together(fits), b = blindCheck(data, runs, fits);
    expect(a.scale!.mid).toBeCloseTo(0.873, 2); expect(a.out!.mid).toBeCloseTo(0.231, 2); expect(a.in).toBeNull(); expect(a.scale!.n).toBe(10); expect(fits.at(-1)!.straight!.ok).toBe(false);
    expect(b.filter((x) => x.rmsFound < x.rmsPlan)).toHaveLength(9);
  });
});
