/**
 * Golden test: the engine must reproduce SmartOffice's own output for LOC1_WELL1.
 * Case recovered from fixtures/LOC1_WELL1.rpr: Deploymentbar (1.52 m, 18 kg) on Slammer 7/32", gas-filled well,
 * μ 0.20, WHP force 23.8 kgf, stuffing box 20 kgf, bottom depth reference.
 * Run: npx vitest run  (in the app: src/shared/runPredictor/engine.test.ts)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { calculate, specialCalc, surveyFn, defaultFriction, defaultOperationInputs } from './engine';
import { readRpr, writeRpr } from './rpr';
import { toolsFromHubToolstring, wireFromHub, wellFromHub, parseWireSize } from './adapters';
import type { RunPredictorInput, Well, Wire } from './types';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, '..', 'fixtures', 'LOC1_WELL1.rpr'));
const ref = readRpr(fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength));

const SURVEY: [number, number, number][] = [[0,0,0],[15,0.2,0],[390,7,357],[740,25.1,340],[865,28.4,340],[1115,36.7,340],[1166,38,340],[1490,31.7,340],[1540,35,340],[1550,33.88,352.5],[1575,34.7,352.8],[1600,35.37,353.8],[1625,35.6,355.5],[1650,35.74,356.9],[1675,35.91,358.1],[1700,35.75,0.2],[1715,35.37,1],[1725,35.37,1.4],[1750,34.94,2.7],[1775,34.45,4.1],[1800,34.14,5.7],[1825,33.82,7.1],[1840,33.74,8.5],[1850,33.74,8.9],[1875,33.96,10.4],[1900,34.18,11.6],[1925,34.46,13.1],[1950,35.6,13.4],[1975,36.91,13.5],[2000,38.25,14.1],[2025,39.42,14],[2050,40.33,14.5],[2075,40.27,14.8],[2100,40.27,15],[2125,40.24,15.6],[2150,40.11,15.8],[2175,39.91,16.1],[2200,40.14,16.3],[2215,40.22,16.5],[2225,40.22,16.6],[2250,40.27,16.7],[2275,40.24,16.6],[2300,40.31,16.9],[2325,40.31,17],[2350,40.37,16.8],[2375,40.41,17.3],[2400,40.11,17.1],[2425,39.88,17.4],[2450,39.93,17.4],[2475,39.75,17.3],[2500,39.71,17.2],[2525,39.65,17.4],[2550,39.77,17.4],[2575,39.76,17.6],[2590,39.47,17.8],[2600,39.47,17.9],[2625,39.51,18.2],[2650,40.03,17.9],[2675,40.48,18.2],[2965,38.1,3],[3242,37.5,0],[3340,3,0],[3349,37.5,0],[3540,25,0]];

const well: Well = {
  loc: 'LOC1', name: 'WELL1', depthRef: 'bottom',
  survey: SURVEY.map(([md, inc, azi]) => ({ md, inc, azi })),
  geometry: [{ top: 0, desc: '10 3/4"-40.50', kind: 'Casing', len: 304.8, id: 9.95 }, { top: 304.8, desc: 'X-Over', kind: 'Component', len: 3.05, id: 0 }, { top: 307.85, desc: '6 5/8"-20.00', kind: 'Casing', len: 3232.15, id: 6.049 }],
  sections: [{ name: 'Section1', top: 0, bottom: 3540, type: 'natural gas', rho: 0 }],
};
const slammer: Wire = { name: 'Slammer', dia: 0.219, breaking: 2200, maxTension: 1320, wAir: 148.8, wH2O: 128.0, stretch: 2.7 };
const calib: RunPredictorInput = {
  well, wire: slammer,
  tools: [{ name: 'Deploymentbar', len: 1.52, od: 1.97, idd: 0, wt: 18 }],
  friction: defaultFriction(),
  op: { ...defaultOperationInputs(), whpRih: 23.8, whpPooh: 23.8, sbfRih: 20, sbfPooh: 20 },
};

const at = <T extends { D: number }>(rows: T[], d: number): T => rows.find((r) => Math.abs(r.D - d) < 0.6)!;

describe('survey', () => {
  it('tangential TVD and minimum-curvature DLS match the SmartOffice well table', () => {
    const sv = surveyFn(well.survey);
    expect(sv.tvd[3]).toBeCloseTo(704.15, 0);        // 740 m MD
    expect(sv.tvd[63]).toBeCloseTo(2990.37, 0);      // TD
    expect(sv.dls[9]).toBeCloseTo(21.78, 0);          // 1550 m
    expect(sv.dls[62]).toBeCloseTo(116.84, 0);        // 3349 m
  });
});

describe('golden: LOC1_WELL1.rpr', () => {
  const res = calculate(calib, { limits: true });
  it('surface tensions are exact', () => {
    expect(at(res.rows, 0).rih).toBeCloseTo(-25.784, 1);
    expect(at(res.rows, 0).pooh).toBeCloseTo(14.216, 1);
  });
  it('tracks SmartOffice within 3 % down to TD', () => {
    for (const d of [390, 1166, 1625, 2350, 2675, 3540]) {
      const r = ref.rows.find((x) => Math.abs(x.D - d) < 1.1)!;
      const m = at(res.rows, d);
      expect(Math.abs(m.rih - r.rih) / r.rih).toBeLessThan(0.03);
      expect(Math.abs(m.pooh - r.pooh) / r.pooh).toBeLessThan(0.03);
    }
  });
  it('rpr round-trips', () => {
    const back = readRpr(writeRpr(res));
    expect(back.rows.length).toBe(res.rows.length);
    expect(back.rows[back.rows.length - 1].pooh).toBeCloseTo(res.tdPooh, 2);
    expect(back.rows[5].rihLo).toBeLessThanOrEqual(back.rows[5].rih);
  });
});

describe('Stroker string (report case)', () => {
  const stroker = toolsFromHubToolstring([
    { component: 'Kabelhode', length_ft: 1.05, od_in: 1.57, weight_lb: 3.09 },
    { component: 'ART', length_ft: 2.30, od_in: 1.97, weight_lb: 72.75 },
    { component: 'Welltech Stroker med', length_ft: 21.03, od_in: 4.72, weight_lb: 198.4 },
    { component: 'Deploymentbar', length_ft: 4.99, od_in: 1.97, weight_lb: 39.7 },
    { component: 'Heavy duty accelerator', length_ft: 7.28, od_in: 2.76, weight_lb: 127.9 },
    { component: 'Heavy duty accelerator', length_ft: 7.28, od_in: 2.76, weight_lb: 127.9 },
    { component: 'Heavy Duty Stem', length_ft: 2.99, od_in: 2.76, weight_lb: 52.9 },
    { component: 'Heavy Duty Spring Jar', length_ft: 6.40, od_in: 2.76, weight_lb: 79.4 },
    { component: 'Heavy duty Tubular jar', length_ft: 7.25, od_in: 2.76, weight_lb: 66.1 },
    { component: 'Heavy Duty Pulling Tool', length_ft: 1.80, od_in: 3.94, weight_lb: 33.1 },
  ]);
  const res = calculate({ ...calib, tools: stroker });
  it('stretch at 15 m matches the SmartOffice chart-data table (0.029 / 0.032 m)', () => {
    const r = at(res.rows, 15);
    expect(r.stRih).toBeCloseTo(0.029, 2);
    expect(r.stPooh).toBeCloseTo(0.032, 2);
  });
  it('special calc returns a weak point window and a minimum weight', () => {
    const sp = specialCalc({ ...calib, tools: stroker }, res);
    expect(sp.wpMin).toBeGreaterThan(0);
    expect(sp.minToolWeight).not.toBeNull();
    expect(sp.minToolWeight!).toBeLessThan(sp.W0);
  });
});

describe('adapters', () => {
  it('builds a wire from a WIREGUARD row with physical defaults', () => {
    const w = wireFromHub({ wire_serial_number: 'W-001', wire_grade: 'GD31Mo', wire_size: '0.108', rated_mbl_lb: 2060 });
    expect(w.dia).toBeCloseTo(0.108, 3);
    expect(w.breaking).toBeCloseTo(934, 0);
    expect(w.maxTension).toBeCloseTo(467, 0);        // 50 % of MBL by default
    expect(w.wAir).toBeCloseTo(46.4, 0);             // kg per 1000 m from steel area
    expect(w.stretch).toBeCloseTo(4.23, 1);
    expect(w.assumptions.length).toBe(3);
  });
  it('parses fractional sizes', () => { expect(parseWireSize('3/16')).toBeCloseTo(0.1875, 4); expect(parseWireSize('0.125"')).toBe(0.125); });
  it('converts a hub well in feet', () => {
    const w = wellFromHub({ country: 'Saudi Arabia', name: 'HRDH-1', survey: [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 10000, inc_deg: 30, azi_deg: 90 }], geometry: [{ top_ft: 0, desc: '7"', kind: 'Casing', length_ft: 10000, id_in: 6.184 }], sections: [{ name: 'brine', top_ft: 0, bottom_ft: 10000, type: 'brine', density_pcf: 70 }] });
    expect(w.survey[1].md).toBeCloseTo(3048, 0);
    expect(w.sections[0].rho).toBeCloseTo(1121.3, 0);
    expect(calculate({ ...calib, well: w }).rows.length).toBeGreaterThan(100);
  });
});
