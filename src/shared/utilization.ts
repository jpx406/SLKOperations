// Unit utilization for the Service Quality > Utilization screen (S15), laid out like the WL Hub's fleet section:
// every calendar day of a unit gets exactly one label, so the cells, the row totals, the month totals and the fleet
// figure all come from the same day counts and always agree.
//
//   W working        from one day before arrival (or the start date) to two days after the end date
//   F field standby  "Backup on location" days that are not working days
//   S shop standby   every other available day
//   M not available  maintenance, loan, transferred and junk days: taken out of the month
//
// Utilization = (W + F) ÷ (W + F + S). A job is counted once, in the month of its end date.

import { MONTHS } from './filters';
import type { StatJob, UnitEvent } from './stats';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => iso(at(d) + n * DAY);
const r1 = (n: number) => Math.round(n * 10) / 10;
const pctOf = (active: number, available: number) => (available > 0 ? r1((active / available) * 100) : null);

const BLOCKING = new Set(['maintenance', 'loan', 'transferred', 'junk']);
const FIELD = 'backup_on_location';

export const MOB_DAYS = 1;
export const DEMOB_DAYS = 2;

export const utilMonthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const monthEnd = (m: string) => iso(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
/** The month a job is reported in: the month of its end date (the start date while it has none). */
export const jobMonth = (j: Pick<StatJob, 'start_date' | 'end_date'>) => (j.end_date ?? j.start_date).slice(0, 7);
/** First and last working day of a job on its unit, with mobilisation and demobilisation. */
export const jobWindow = (j: Pick<StatJob, 'start_date' | 'end_date' | 'arrived_at'>) => ({
  from: addDays(j.arrived_at?.slice(0, 10) ?? j.start_date, -MOB_DAYS),
  to: addDays(j.end_date ?? j.start_date, DEMOB_DAYS),
});

export interface DayCount { working: number; fieldStandby: number; shopStandby: number; notAvailable: number; available: number; pct: number | null }
export interface UtilCell extends DayCount { month: string; jobs: number; opHours: number; inFleet: boolean; jobIds: string[] }
export interface UtilRow extends DayCount { unit: string; cells: UtilCell[]; jobs: number; opHours: number }
export interface UtilMonth extends DayCount { month: string; label: string; jobs: number; opHours: number; jobIds: string[] }
export interface FleetUtil {
  months: string[];
  rows: UtilRow[];
  monthTotals: UtilMonth[];
  totals: DayCount & { jobs: number; opHours: number; avgCell: number | null; best: UtilRow | null; lowest: UtilRow | null };
  /** Active units with no job and no status event yet: not in the fleet figures. */
  notStarted: string[];
}

const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
function total(list: DayCount[]): DayCount {
  const working = sum(list, (c) => c.working), fieldStandby = sum(list, (c) => c.fieldStandby), shopStandby = sum(list, (c) => c.shopStandby);
  const available = working + fieldStandby + shopStandby;
  return { working, fieldStandby, shopStandby, notAvailable: sum(list, (c) => c.notAvailable), available, pct: pctOf(working + fieldStandby, available) };
}

/**
 * The unit × month grid.
 * `first` is each unit's first activity ever (earliest working day or status event, whatever the filters say): the
 * months before it are left out, because the unit was not in the fleet yet.
 */
export function fleetUtilization(units: string[], jobs: StatJob[], events: UnitEvent[], months: string[], first: Record<string, string> = {}): FleetUtil {
  const sorted = [...months].sort();
  const lo = sorted.length ? `${sorted[0]}-01` : '', hi = sorted.length ? monthEnd(sorted[sorted.length - 1]) : '';
  const notStarted: string[] = [];
  const rows: UtilRow[] = [];
  for (const unit of units) {
    const mine = jobs.filter((j) => j.unit_number === unit);
    const evs = events.filter((e) => e.unit_number === unit);
    const starts = [first[unit] && addDays(first[unit], -MOB_DAYS), ...mine.map((j) => jobWindow(j).from), ...evs.map((e) => e.starts_on)].filter(Boolean).sort();
    if (!starts.length) { notStarted.push(unit); continue; }
    const firstMonth = starts[0].slice(0, 7);
    const mark = (set: Set<string>, from: string, to: string) => {
      for (let d = from < lo ? lo : from, end = to > hi ? hi : to; d <= end; d = addDays(d, 1)) set.add(d);
    };
    const blocked = new Set<string>(), working = new Set<string>(), field = new Set<string>();
    if (sorted.length) {
      for (const e of evs) if (BLOCKING.has(e.kind)) mark(blocked, e.starts_on, e.ends_on);
      for (const j of mine) { const w = jobWindow(j); mark(working, w.from, w.to); }
      for (const e of evs) if (e.kind === FIELD) mark(field, e.starts_on, e.ends_on);
    }
    const cells = sorted.map((month): UtilCell => {
      const inMonth = mine.filter((j) => jobMonth(j) === month);
      const cell: UtilCell = {
        month, inFleet: month >= firstMonth, jobs: inMonth.length, jobIds: inMonth.map((j) => j.id), opHours: r1(sum(inMonth, (j) => j.op_hours ?? 0)),
        working: 0, fieldStandby: 0, shopStandby: 0, notAvailable: 0, available: 0, pct: null,
      };
      if (!cell.inFleet) return cell;
      for (let d = `${month}-01`, end = monthEnd(month); d <= end; d = addDays(d, 1)) {
        if (blocked.has(d)) cell.notAvailable++;
        else if (working.has(d)) cell.working++;
        else if (field.has(d)) cell.fieldStandby++;
        else cell.shopStandby++;
      }
      cell.available = cell.working + cell.fieldStandby + cell.shopStandby;
      cell.pct = pctOf(cell.working + cell.fieldStandby, cell.available);
      return cell;
    });
    rows.push({ unit, cells, ...total(cells), jobs: sum(cells, (c) => c.jobs), opHours: r1(sum(cells, (c) => c.opHours)) });
  }
  const monthTotals = sorted.map((month, i): UtilMonth => {
    const col = rows.map((r) => r.cells[i]);
    return { month, label: utilMonthLabel(month), ...total(col), jobs: sum(col, (c) => c.jobs), opHours: r1(sum(col, (c) => c.opHours)), jobIds: col.flatMap((c) => c.jobIds) };
  });
  const cellPcts = rows.flatMap((r) => r.cells.map((c) => c.pct)).filter((p): p is number => p !== null);
  const ranked = rows.filter((r) => r.pct !== null).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  return {
    months: sorted, rows, monthTotals, notStarted,
    totals: {
      ...total(rows), jobs: sum(rows, (r) => r.jobs), opHours: r1(sum(rows, (r) => r.opHours)),
      avgCell: cellPcts.length ? r1(sum(cellPcts, (p) => p) / cellPcts.length) : null,
      best: ranked[0] ?? null, lowest: ranked.length > 1 ? ranked[ranked.length - 1] : null,
    },
  };
}

/** One month in detail: the units from most to least used, and the areas by operating hours. */
export function monthDetail(fleet: FleetUtil, jobs: StatJob[], month: string) {
  const i = fleet.months.indexOf(month);
  const units = i < 0 ? [] : fleet.rows.map((r) => ({ unit: r.unit, ...r.cells[i] })).filter((c) => c.pct !== null)
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0) || b.working - a.working || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  const inScope = new Set(fleet.rows.map((r) => r.unit));
  const byArea = new Map<string, { area: string; opHours: number; jobs: number }>();
  for (const j of jobs) {
    if (!j.unit_number || !inScope.has(j.unit_number) || jobMonth(j) !== month) continue;
    const area = j.field || 'Not set';
    const a = byArea.get(area) ?? { area, opHours: 0, jobs: 0 };
    a.opHours += j.op_hours ?? 0; a.jobs++;
    byArea.set(area, a);
  }
  const areas = [...byArea.values()].map((a) => ({ ...a, opHours: r1(a.opHours) })).sort((a, b) => b.opHours - a.opHours || b.jobs - a.jobs || a.area.localeCompare(b.area));
  return { month, label: utilMonthLabel(month), units, areas };
}

/**
 * The months on screen: the period, narrowed by the Year and Month filters when they are set.
 * With no bounds at all (All time, no year picked) the months run from the first activity to the last.
 */
export function scopeMonths(o: { from: string | null; to: string | null; years?: string[]; monthsOfYear?: string[]; firstActivity?: string | null; lastActivity?: string | null; today: string }): string[] {
  const years = o.years?.length ? [...o.years].sort() : null;
  let from = o.from, to = o.to;
  if (years) { from = `${years[0]}-01-01`; to = `${years[years.length - 1]}-12-31`; }
  from ??= o.firstActivity ?? o.today;
  to ??= o.lastActivity && o.lastActivity > o.today ? o.lastActivity : o.today;
  const out: string[] = [];
  for (let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))]; out.length < 120; m === 12 ? (y++, m = 1) : m++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > to.slice(0, 7)) break;
    if (years && !years.includes(String(y))) continue;
    if (o.monthsOfYear?.length && !o.monthsOfYear.includes(key.slice(5, 7))) continue;
    out.push(key);
  }
  return out;
}

/** The worked example in "How these numbers are calculated": one unit over 16 days. */
export const EXAMPLE_DAYS: { label: 'W' | 'F' | 'S' | 'M'; note?: string; job?: 'A' | 'B' }[] = [
  { label: 'S' },
  { label: 'W', note: '−1d', job: 'A' }, { label: 'W', note: 'Arrive', job: 'A' }, { label: 'W', job: 'A' }, { label: 'W', job: 'A' },
  { label: 'W', note: 'End', job: 'A' }, { label: 'W', note: '+1d', job: 'A' }, { label: 'W', note: '+2d', job: 'A' },
  { label: 'S' }, { label: 'M' }, { label: 'M' }, { label: 'F' }, { label: 'F' },
  { label: 'W', note: '−1d', job: 'B' }, { label: 'W', note: 'Arrive', job: 'B' }, { label: 'W', job: 'B' },
];
