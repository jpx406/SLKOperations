// The Run Predictor against four Cerberus 14.5 reports (6z.81). The reports hold client wells, so their figures stay in
// replica/sources (gitignored): without that file these tests are skipped, and runPredictorPhysics.test.ts still runs.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanRun, predict, type RunData } from '../src/shared/runPredictor/runData';

const FILE = 'replica/sources/cerberus-runs.json';
interface Case { name: string; data: unknown; notes: number[][]; checks: { minT: number[]; temp: number; c2: number; press: number[]; wire: number[]; wp1: number[]; sol?: number } }
const cases: Case[] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : [];
/** Mean and worst difference allowed, lb: [running in, pulling out]. The long wells are pumped down: the worst is where the rate changes. */
const MEAN: Record<string, [number, number]> = { abqq: [1.5, 1.5], khrs: [7, 11], hz1: [18, 11], hz2: [10, 11] };
const WORST: Record<string, [number, number]> = { abqq: [2.5, 2.5], khrs: [20, 18], hz1: [105, 105], hz2: [55, 100] };

describe.skipIf(!cases.length)('against the Cerberus reports (local file)', () => {
  for (const c of cases) describe(c.name, () => {
    const a = predict((cleanRun(c.data) as { data: RunData }).data), pairs = c.notes.map((n) => ({ n, w: a.winch.find((x) => Math.abs(x.depth - n[0]) <= 1.5) })).filter((p) => p.w);
    const diff = (k: 'rih' | 'pooh' | 'headIn' | 'headOut' | 'stIn' | 'stOut' | 'pick' | 'sol' | 'sw70' | 'swLo' | 'swHi', col: number) => pairs.map(({ n, w }) => Math.abs((w![k] ?? NaN) - n[col]));
    const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    it('surface weight, running in and pulling out, at every depth of the winch notes', () => {
      expect(pairs.length).toBeGreaterThan(c.notes.length - 2);
      for (const [i, k] of (['rih', 'pooh'] as const).entries()) { const v = diff(k, i + 1); expect(mean(v), k).toBeLessThan(MEAN[c.name][i]); expect(Math.max(...v), k).toBeLessThan(WORST[c.name][i]); }
    });
    it('pulling out at the deepest point within 1 %', () => { const { n, w } = pairs[pairs.length - 1]; expect(Math.abs(w!.pooh / n[2] - 1)).toBeLessThan(0.01); });
    it('stretch, safe operating load, pick-up and weak point weights', () => {
      expect(Math.max(...diff('stIn', 7), ...diff('stOut', 8))).toBeLessThan(2);
      expect(Math.max(...diff('sol', 3))).toBeLessThan(4);
      expect(Math.max(...diff('pick', 11))).toBeLessThan(15);
      for (const [k, col] of [['sw70', 4], ['swLo', 5], ['swHi', 6]] as const) for (const [i, v] of diff(k, col).entries()) expect(v / pairs[i].n[col], k).toBeLessThan(0.01);
    });
    it('temperature, pressure, wire forces and the pull on the weak point', () => {
      const t = a.status!.checks, say = (code: string) => t.find((x) => x.code === code)!.text.join(' '), num = (s: string) => Number(s.replace(/,/g, ''));
      expect(say('T7')).toContain(`${c.checks.temp} °F`);
      const p = /is ([\d,]+) psi running in and ([\d,]+) psi pulling out/.exec(say('T8'))!;
      expect(Math.abs(num(p[1]) / c.checks.press[0] - 1)).toBeLessThan(0.025); expect(Math.abs(num(p[2]) / c.checks.press[1] - 1)).toBeLessThan(0.05);
      const w = /is ([\d,]+) lb, pulling/.exec(say('C2'))!; expect(Math.abs(num(w[1]) / c.checks.c2 - 1)).toBeLessThan(0.01);
      const y = /up to ([\d,]+) lb on the wire/.exec(say('WP1'))!; expect(Math.abs(num(y[1]) / c.checks.wp1[0] - 1)).toBeLessThan(0.01);
      const f = /weight ([\d,]+), friction (-?[\d,]+)/.exec(say('C5'))!; expect(Math.abs(num(f[1]) - c.checks.wire[0])).toBeLessThan(15); expect(Math.abs(num(f[2]) - c.checks.wire[1])).toBeLessThan(10);
    });
  });
});
