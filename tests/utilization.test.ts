import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { StatJob } from '../src/shared/stats';
import { EXAMPLE_DAYS, fleetUtilization, monthDetail, scopeMonths } from '../src/shared/utilization';

let n = 0;
const job = (o: Partial<StatJob>): StatJob => ({
  id: `j${++n}`, ticket_no: null, well: null, status: 'completed', start_date: '2026-10-01', end_date: null, arrived_at: null,
  unit_number: 'SL-40', sdm: 'A', location: null, field: null, conveyance: null, op_hours: null, npt_hours: 0, failure: null,
  runs_ok: null, runs_failed: null, wellsite_audit: null, services: [], domains: [], crew: [], ...o,
});
const ev = (kind: string, starts_on: string, ends_on: string, unit_number = 'SL-40') => ({ unit_number, kind, starts_on, ends_on });

describe('unit utilization by day', () => {
  it('gives every day one label: working, field standby, shop standby or not available', () => {
    // the worked example on the page, laid on 1 to 16 June, with the rest of June in maintenance
    const jobs = [job({ start_date: '2026-06-03', arrived_at: '2026-06-03T06:00', end_date: '2026-06-06', op_hours: 40 }), job({ start_date: '2026-06-15', end_date: '2026-06-30' })];
    const events = [ev('maintenance', '2026-06-10', '2026-06-11'), ev('backup_on_location', '2026-06-12', '2026-06-14'), ev('loan', '2026-06-17', '2026-06-30')];
    const f = fleetUtilization(['SL-40'], jobs, events, ['2026-06']);
    const c = f.rows[0].cells[0];
    const count = (l: string) => EXAMPLE_DAYS.filter((x) => x.label === l).length;
    expect([c.working, c.fieldStandby, c.shopStandby]).toEqual([count('W'), count('F'), count('S')]);
    expect(c).toMatchObject({ working: 10, fieldStandby: 2, shopStandby: 2, notAvailable: 16, available: 14, pct: 85.7, jobs: 2, opHours: 40 });
  });
  it('counts a day once when jobs overlap, and a job in the month of its end date', () => {
    const jobs = [job({ start_date: '2026-10-28', end_date: '2026-11-02' }), job({ start_date: '2026-10-29', end_date: '2026-10-30' })];
    const f = fleetUtilization(['SL-40'], jobs, [], ['2026-10', '2026-11'], { 'SL-40': '2026-01-05' });
    const [oct, nov] = f.rows[0].cells;
    expect(oct).toMatchObject({ jobs: 1, working: 5, shopStandby: 26, pct: 16.1 });
    expect(nov).toMatchObject({ jobs: 1, working: 4, available: 30 });
  });
  it('leaves out the months before a unit’s first activity, and units with none', () => {
    const f = fleetUtilization(['SL-40', 'SL-41', 'SL-42'], [job({ start_date: '2026-03-10', end_date: '2026-03-12' })], [], ['2026-01', '2026-02', '2026-03'], { 'SL-41': '2025-06-01' });
    expect(f.rows.map((r) => r.unit)).toEqual(['SL-40', 'SL-41']);
    expect(f.notStarted).toEqual(['SL-42']);
    expect(f.rows[0].cells.map((c) => c.pct)).toEqual([null, null, 19.4]);
    expect(f.rows[1].cells.map((c) => c.pct)).toEqual([0, 0, 0]);
    // the Average row sums days, so January is SL-41 alone
    expect(f.monthTotals.map((m) => m.available)).toEqual([31, 28, 62]);
  });
  it('shows no figure for a month with no available day', () => {
    const f = fleetUtilization(['SL-40'], [], [ev('junk', '2026-02-01', '9999-12-31')], ['2026-02', '2026-03']);
    expect(f.rows[0].cells.map((c) => c.pct)).toEqual([null, null]);
    expect(f.totals.pct).toBeNull();
  });
  it('makes the row, month and fleet totals agree', () => {
    const jobs = [job({ start_date: '2026-10-05', end_date: '2026-10-20', op_hours: 100, field: 'HRDH' }), job({ unit_number: 'SL-41', start_date: '2026-11-03', end_date: '2026-11-04', op_hours: 12.5, field: 'UTMN' }), job({ unit_number: null })];
    const f = fleetUtilization(['SL-40', 'SL-41'], jobs, [ev('backup_on_location', '2026-11-10', '2026-11-14', 'SL-41')], ['2026-10', '2026-11'], { 'SL-41': '2026-10-01' });
    const days = (list: { working: number; fieldStandby: number; shopStandby: number }[]) => list.reduce((a, x) => a + x.working + x.fieldStandby + x.shopStandby, 0);
    expect(days(f.rows)).toBe(days(f.monthTotals));
    expect(days(f.rows)).toBe(f.totals.available);
    expect(f.totals).toMatchObject({ jobs: 2, opHours: 112.5, working: 24, fieldStandby: 5, available: 122, pct: 23.8 });
    expect(f.totals.best?.unit).toBe('SL-40');
    expect(f.totals.lowest?.unit).toBe('SL-41');
    const det = monthDetail(f, jobs, '2026-11');
    expect(det.units.map((u) => [u.unit, u.pct])).toEqual([['SL-41', 33.3], ['SL-40', 0]]);
    expect(det.areas).toEqual([{ area: 'UTMN', opHours: 12.5, jobs: 1 }]);
  });
});

describe('months on screen', () => {
  const base = { from: null, to: null, today: '2026-12-15' };
  it('follows the period', () => {
    expect(scopeMonths({ ...base, from: '2026-10-01', to: '2026-12-15' })).toEqual(['2026-10', '2026-11', '2026-12']);
  });
  it('lets Year and Month take over', () => {
    expect(scopeMonths({ ...base, from: '2026-01-01', to: '2026-12-15', years: ['2025'], monthsOfYear: ['02', '11'] })).toEqual(['2025-02', '2025-11']);
    expect(scopeMonths({ ...base, from: '2026-10-01', to: '2026-12-15', monthsOfYear: ['11'] })).toEqual(['2026-11']);
  });
  it('runs from the first to the last activity for All time', () => {
    expect(scopeMonths({ ...base, firstActivity: '2026-09-20', lastActivity: '2027-01-03' })).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
  });
});

describe('the Unit utilization manual (6z.94)', () => {
  const manual = readFileSync('src/client/manuals/unit-utilization.html', 'utf8');
  it('is one page with its own title, and its section links have their sections', () => {
    expect(manual.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(manual).toContain('<title>Unit Utilization Manual</title>');
    expect(manual).toContain('<html lang="en">');
    const links = [...manual.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(10);
    expect(links.filter((id) => !manual.includes(`id="${id}"`))).toEqual([]);
    expect(manual).toMatch(/closest\('a\[href\^="#"\]'\)[\s\S]*preventDefault\(\)/);
  });
  it('shows the same worked example as the page, with the answer the code gives', () => {
    const labels = [...manual.matchAll(/<li class="d ([WFSM])">/g)].map((m) => m[1]);
    expect(labels).toEqual(EXAMPLE_DAYS.map((x) => x.label));
    const n = (l: string) => labels.filter((x) => x === l).length;
    expect(manual).toContain(`<b>${Math.round(((n('W') + n('F')) / (n('W') + n('F') + n('S'))) * 1000) / 10}%</b>`);
  });
});
