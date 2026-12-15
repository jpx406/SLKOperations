import { useQuery } from '@tanstack/react-query';
import { BookOpen, ChevronRight, FileDown, FileSpreadsheet, Printer, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filtersToQuery } from '../../shared/filters';
import { crewUtilization, type Assignment, type Person } from '../../shared/people';
import { periodRange, utilBand, PERIODS, type Period, type StatJob, type UnitEvent } from '../../shared/stats';
import {
  EXAMPLE_DAYS, fleetUtilization, jobWindow, monthDetail, scopeMonths, utilMonthLabel, type DayCount, type FleetUtil, type UtilCell,
} from '../../shared/utilization';
import { workbookSheets, type Cell } from '../../shared/xlsx';
import { api, formatDate } from '../api';
import { BarChart, KpiTile, saveFile } from '../components/charts';
import { Dialog } from '../components/Dialog';
import { FilterBar, useFilters } from '../components/FilterBar';
import { Banner, Button, Card, PageTitle, Skeleton, cx } from '../components/ui';
import { Link, useSearchParams } from 'react-router';
import { PeriodPicker } from './Statistics';

// Service Quality: Utilization (S15). The units part follows the WL Hub's fleet section: a bar per month, six
// figures, the worked example and the unit × month heatmap with its day totals. All numbers come from
// src/shared/utilization.ts, so every figure on the page is built from the same day counts.

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CELL: Record<string, string> = { high: 'bg-success text-on-accent', mid: 'bg-warning text-on-accent', low: 'bg-sev-major text-on-sev', idle: 'bg-danger-subtle text-danger', none: 'text-text-subtle' };
const BAR: Record<string, string> = { high: 'bg-success', mid: 'bg-warning', low: 'bg-sev-major', idle: 'bg-danger', none: 'bg-transparent' };
const TEXT: Record<string, string> = { high: 'text-success', mid: 'text-warning', low: 'text-sev-major', idle: 'text-danger', none: 'text-text-subtle' };
const DAY_STYLE = { W: 'bg-success text-on-accent', F: 'bg-warning text-on-accent', S: 'bg-danger-subtle text-danger', M: 'bg-surface-2 text-text-muted' } as const;
const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
const d = (n: number) => `${n}d`;

interface UtilData { rows: StatJob[]; units: string[]; events: UnitEvent[]; unitFirst?: Record<string, string> }

function useUtilization() {
  const [filters] = useFilters();
  const [params, setParams] = useSearchParams();
  const period = (PERIODS.some((p) => p.key === params.get('period')) ? params.get('period') : 'ytd') as Period;
  // Year and Month choose the months on screen here, so the jobs are not cut by start date: a job that started the
  // month before still fills its days, and it is counted in the month it ended.
  const { year, month, ...rest } = filters;
  const qs = filtersToQuery(rest);
  const q = useQuery({ queryKey: ['stats-utilization', qs], queryFn: () => api<UtilData>(`/stats?${qs}`) });
  const setPeriod = (p: Period) => { const n = new URLSearchParams(params); n.set('period', p); setParams(n, { replace: true }); };
  const fleet = useMemo(() => {
    if (!q.data) return null;
    const units = q.data.units.filter((u) => !filters.unit?.length || filters.unit.includes(u));
    const firsts = [...Object.values(q.data.unitFirst ?? {}), ...q.data.events.map((e) => e.starts_on), ...q.data.rows.map((j) => j.start_date)].sort();
    const lasts = q.data.rows.map((j) => jobWindow(j).to).sort();
    const range = periodRange(period, today());
    const months = scopeMonths({ ...range, years: year, monthsOfYear: month, firstActivity: firsts[0] ?? null, lastActivity: lasts[lasts.length - 1] ?? null, today: today() });
    return fleetUtilization(units, q.data.rows, q.data.events, months, q.data.unitFirst);
    // filters come from the address: their text is the stable key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, period, JSON.stringify([year, month, filters.unit])]);
  return { q, fleet, period, setPeriod, yearPicked: !!year?.length };
}

function usePeople() {
  return useQuery({ queryKey: ['stats-people'], queryFn: () => api<{ people: Person[]; assignments: Assignment[] }>('/stats/people') });
}

const cellTip = (unit: string, c: UtilCell) => !c.inFleet ? `${unit} · ${utilMonthLabel(c.month)}: not in the fleet yet`
  : `${unit} · ${utilMonthLabel(c.month)}\nJobs: ${c.jobs}\nWorking: ${d(c.working)}\nStandby on field: ${d(c.fieldStandby)}\nStandby in shop: ${d(c.shopStandby)}\nNot available: ${d(c.notAvailable)}\nAvailable: ${d(c.available)}`;

/** Working / field standby / shop standby as one bar. */
function SplitBar({ c }: { c: DayCount }) {
  const w = (n: number) => ({ width: `${c.available ? (n / c.available) * 100 : 0}%` });
  return (
    <div className="min-w-36">
      <div className="font-mono whitespace-nowrap"><span className="text-success">{d(c.working)}</span> / <span className="text-warning">{d(c.fieldStandby)}</span> / <span className="text-danger">{d(c.shopStandby)}</span></div>
      <div aria-hidden className="mt-0.5 flex h-1 overflow-hidden rounded-pill bg-surface-2">
        <span className="bg-success" style={w(c.working)} /><span className="bg-warning" style={w(c.fieldStandby)} /><span className="bg-danger" style={w(c.shopStandby)} />
      </div>
    </div>
  );
}

function MonthBars({ fleet, selected, onSelect }: { fleet: FleetUtil; selected: string | null; onSelect: (m: string) => void }) {
  return (
    <Card className="mb-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-sm font-semibold">Average fleet utilization per month</h2>
        <p className="text-xs text-text-subtle print:hidden">Pick a month to see its best used units and areas.</p>
      </div>
      {!fleet.monthTotals.length ? <p className="py-8 text-center text-xs text-text-subtle">No months in this selection.</p> : (
        <div role="list" className="flex h-44 items-end gap-1.5 overflow-x-auto">
          {fleet.monthTotals.map((m) => {
            const band = utilBand(m.pct);
            return (
              <button key={m.month} type="button" role="listitem" aria-pressed={selected === m.month} onClick={() => onSelect(m.month)}
                aria-label={`${m.label}: ${m.pct == null ? 'no available days' : `${m.pct}%`}, ${m.jobs} job${m.jobs === 1 ? '' : 's'}. Show the details`}
                className="group flex h-full w-12 min-w-11 shrink-0 flex-col items-center gap-1">
                <span className={cx('font-mono text-label font-semibold', TEXT[band])}>{pct(m.pct)}</span>
                <span className="flex w-6 flex-1 items-end overflow-hidden rounded-xs bg-surface-2 group-hover:ring-2 group-hover:ring-focus">
                  <span className={cx('block w-full rounded-t-xs', BAR[band])} style={{ height: `${Math.max(m.pct ? 3 : 0, m.pct ?? 0)}%` }} />
                </span>
                <span className="text-label whitespace-nowrap text-text-muted">{m.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <table className="sr-only">
        <caption>Average fleet utilization per month</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Utilization</th><th scope="col">Jobs</th></tr></thead>
        <tbody>{fleet.monthTotals.map((m) => <tr key={m.month}><th scope="row">{m.label}</th><td>{pct(m.pct)}</td><td>{m.jobs}</td></tr>)}</tbody>
      </table>
    </Card>
  );
}

function MonthDialog({ fleet, rows, month, onClose }: { fleet: FleetUtil; rows: StatJob[]; month: string; onClose: () => void }) {
  const det = monthDetail(fleet, rows, month);
  const exportXlsx = () => saveFile(`utilization-${month}.xlsx`, workbookSheets([
    { name: 'Units', header: ['Rank', 'Unit', 'Utilization %', 'Jobs', 'Working days', 'Field standby days', 'Shop standby days', 'Not available days', 'Available days'],
      rows: det.units.map((u, i) => [i + 1, u.unit, u.pct, u.jobs, u.working, u.fieldStandby, u.shopStandby, u.notAvailable, u.available]), widths: [6, 12, 12, 7, 12, 16, 16, 16, 13] },
    { name: 'Areas', header: ['Rank', 'Area', 'Operating hours', 'Jobs'], rows: det.areas.map((a, i) => [i + 1, a.area, a.opHours, a.jobs]), widths: [6, 26, 15, 7] },
  ]), XLSX);
  const rank = (i: number, top = true) => (i === 0 && top ? <Trophy aria-label="First" className="size-3.5 text-warning" /> : <span className="font-mono text-text-subtle">{i + 1}.</span>);
  return (
    <Dialog title={`${det.label}: utilization details`} onClose={onClose} size="lg">
      <div className="mb-4 flex flex-wrap gap-2">
        <Button size="sm" onClick={exportXlsx}><FileSpreadsheet aria-hidden className="size-4" />XLSX</Button>
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div>
          <h3 className="label-caps mb-2 text-success">Best used units</h3>
          {!det.units.length ? <p className="text-sm text-text-subtle">No unit had available days this month.</p> : (
            <ol className="space-y-1.5 text-sm">
              {det.units.slice(0, 8).map((u, i) => (
                <li key={u.unit} className="flex items-center gap-2">
                  <span className="flex w-5 justify-center">{rank(i, !!u.pct)}</span>
                  <span className="flex-1 font-mono font-semibold">{u.unit}</span>
                  <span className={cx('font-mono font-semibold', TEXT[utilBand(u.pct)])}>{pct(u.pct)}</span>
                  <span className="w-16 text-right font-mono text-xs text-text-subtle">{u.working + u.fieldStandby}/{u.available}d</span>
                </li>
              ))}
            </ol>
          )}
          {det.units.length > 8 && <p className="mt-2 text-xs text-text-subtle">+ {det.units.length - 8} more in the XLSX</p>}
        </div>
        <div>
          <h3 className="label-caps mb-2 text-info">Best used areas</h3>
          {!det.areas.length ? <p className="text-sm text-text-subtle">No job ended this month.</p> : (
            <ol className="space-y-1.5 text-sm">
              {det.areas.slice(0, 8).map((a, i) => (
                <li key={a.area} className="flex items-center gap-2">
                  <span className="flex w-5 justify-center">{rank(i)}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold" title={a.area}>{a.area}</span>
                  <span className="font-mono font-semibold text-info">{a.opHours.toLocaleString()}h</span>
                  <span className="w-16 text-right font-mono text-xs text-text-subtle">{a.jobs} job{a.jobs === 1 ? '' : 's'}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      <p className="mt-4 text-xs text-text-subtle">Units: working and field standby days over available days. Areas: operating hours of the jobs that ended this month.</p>
    </Dialog>
  );
}

function HowItWorks() {
  const [open, setOpen] = useState(false);
  const n = (l: string) => EXAMPLE_DAYS.filter((x) => x.label === l).length;
  const [w, f, s, m] = [n('W'), n('F'), n('S'), n('M')];
  const avail = w + f + s;
  return (
    <Card className="mb-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left text-sm font-semibold text-accent-text print:hidden">
        <ChevronRight aria-hidden className={cx('size-4 transition-transform', open && 'rotate-90')} />How these numbers are calculated
      </button>
      <div className={cx('mt-4 text-sm', !open && 'hidden print:block')}>
        <p className="mb-3 text-text-muted">One unit over {EXAMPLE_DAYS.length} days. Every calendar day gets one label only:</p>
        <ol aria-label="Example days" className="mb-3 flex gap-1 overflow-x-auto pb-1">
          {EXAMPLE_DAYS.map((x, i) => (
            <li key={i} className="flex w-11 shrink-0 flex-col items-center gap-0.5">
              <span className="font-mono text-label text-text-subtle">D{i + 1}</span>
              <span className={cx('flex h-8 w-full items-center justify-center rounded-xs font-mono font-bold', DAY_STYLE[x.label])}>{x.label}</span>
              <span className="h-4 font-mono text-label text-text-muted">{x.note ?? ''}</span>
            </li>
          ))}
        </ol>
        <p className="mb-4 text-xs text-text-subtle">Job A runs from D2 to D8: one day before arrival to two days after the end. Job B starts on D14 and goes on.</p>
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {([
            ['Jobs', null, 'A job is counted once, in the month of its end date. Canceled jobs are not counted.'],
            [`Working (${w}d here)`, 'W', 'Every day from one day before arrival on site (the start date when there is no arrival) to two days after the job ends. Jobs that overlap on one unit count a day once.'],
            [`Standby on field (${f}d)`, 'F', 'Days with a Backup on location status (Schedule, Unit status) that are not working days already.'],
            [`Standby in shop (${s}d)`, 'S', 'Every other available day: the unit is in service with no job and no field standby.'],
            [`Not available (${m}d)`, 'M', 'Maintenance, loan, transferred and junk days are taken out of the month. So are the months before a unit’s first activity.'],
          ] as const).map(([t, k, body]) => (
            <div key={t} className="rounded-md border border-border p-3">
              <dt className="mb-1 flex items-center gap-2 font-semibold">{k && <span className={cx('flex size-5 items-center justify-center rounded-xs font-mono text-xs font-bold', DAY_STYLE[k])}>{k}</span>}{t}</dt>
              <dd className="text-text-muted">{body}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 rounded-md bg-surface-2 p-3 font-mono text-xs">
          <p>Available days = W + F + S = {w} + {f} + {s} = {avail}d ({EXAMPLE_DAYS.length} calendar days − {m} not available)</p>
          <p className="mt-1 font-bold">Utilization % = (W + F) ÷ available = ({w} + {f}) ÷ {avail} = {Math.round(((w + f) / avail) * 1000) / 10}%</p>
        </div>
        <p className="mt-3 text-xs text-text-subtle">A unit’s average, the Average row, the bars and the Fleet utilization figure all use this formula on the summed days, so they agree with the totals under the heatmap.</p>
      </div>
    </Card>
  );
}

function Heatmap({ fleet }: { fleet: FleetUtil }) {
  const th = 'px-2 py-1.5 text-right font-mono font-normal whitespace-nowrap text-text-muted';
  const foot = (label: string, cells: (string | number)[], end: string, cls?: string) => (
    <tr className="border-t border-border">
      <th scope="row" className="sticky left-0 bg-surface px-2 py-1.5 text-left whitespace-nowrap">{label}</th>
      {cells.map((c, i) => <td key={i} className={cx('px-1 py-1.5 text-center font-mono', cls)}>{c}</td>)}
      <td colSpan={3} className="px-2 py-1.5 font-mono font-semibold whitespace-nowrap">{end}</td>
    </tr>
  );
  const t = fleet.totals;
  return (
    <Card className="mb-4">
      <h2 className="text-sm font-semibold">Utilization % heatmap</h2>
      <p className="mb-2 text-xs text-text-subtle">Working and field standby days, each day once, over available days. Hold the pointer on a cell for its days.</p>
      <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-subtle">
        {([['high', '75% and over'], ['mid', '50 to 75%'], ['low', '25 to 49%'], ['idle', 'under 25%']] as const).map(([k, l]) => (
          <span key={k}><span className={cx('mr-1 inline-block size-2.5 rounded-xs align-middle', BAR[k])} />{l}</span>
        ))}
        <span>— not in the fleet, or no available day</span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="sticky left-0 bg-surface px-2 py-1.5 text-left label-caps text-text-muted">Unit</th>
              {fleet.months.map((m) => <th key={m} scope="col" className="px-1 py-1.5 text-center font-mono font-normal whitespace-nowrap text-text-muted">{utilMonthLabel(m)}</th>)}
              <th scope="col" className={th}>Jobs</th><th scope="col" className={th}>Avg util %</th>
              <th scope="col" className="px-2 py-1.5 text-left font-mono font-normal whitespace-nowrap"><span className="text-success">Working</span> / <span className="text-warning">Field SB</span> / <span className="text-danger">Shop SB</span></th>
            </tr>
          </thead>
          <tbody>
            {fleet.rows.map((r) => (
              <tr key={r.unit}>
                <th scope="row" className="sticky left-0 bg-surface px-2 py-0.5 text-left font-mono whitespace-nowrap">{r.unit}</th>
                {r.cells.map((c) => (
                  <td key={c.month} className="p-0.5">
                    <span title={cellTip(r.unit, c)} className={cx('flex h-7 min-w-14 items-center justify-center rounded-xs font-mono font-semibold', CELL[utilBand(c.pct)])}>{pct(c.pct)}</span>
                  </td>
                ))}
                <td className="px-2 text-right font-mono">{r.jobs}</td>
                <td className={cx('px-2 text-right font-mono font-bold', TEXT[utilBand(r.pct)])}>{pct(r.pct)}</td>
                <td className="px-2 py-1"><SplitBar c={r} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {foot('Average', fleet.monthTotals.map((m) => pct(m.pct)), `${pct(t.pct)} fleet`, 'font-semibold')}
            {foot('Total jobs', fleet.monthTotals.map((m) => m.jobs), `${t.jobs} total`)}
            {foot('Working days', fleet.monthTotals.map((m) => (m.working ? d(m.working) : '—')), `${d(t.working)} total`, 'text-success')}
            {foot('Standby, field', fleet.monthTotals.map((m) => (m.fieldStandby ? d(m.fieldStandby) : '—')), `${d(t.fieldStandby)} total`, 'text-warning')}
            {foot('Standby, shop', fleet.monthTotals.map((m) => (m.shopStandby ? d(m.shopStandby) : '—')), `${d(t.shopStandby)} total`, 'text-danger')}
          </tfoot>
        </table>
      </div>
      {fleet.notStarted.length > 0 && (
        <p className="mt-3 text-xs text-text-subtle">Left out, with no job and no status event yet: <span className="font-mono">{fleet.notStarted.join(', ')}</span>.</p>
      )}
    </Card>
  );
}

function exportWorkbook(fleet: FleetUtil) {
  const labels = fleet.months.map(utilMonthLabel);
  const t = fleet.totals;
  const days: Cell[][] = fleet.rows.flatMap((r) => r.cells.filter((c) => c.inFleet).map((c) => [r.unit, utilMonthLabel(c.month), c.jobs, c.opHours, c.working, c.fieldStandby, c.shopStandby, c.notAvailable, c.available, c.pct]));
  return workbookSheets([
    { name: 'Utilization %', header: ['Unit', ...labels, 'Jobs', 'Avg util %', 'Working days', 'Field standby days', 'Shop standby days', 'Available days', 'Op hours'],
      rows: [
        ...fleet.rows.map((r): Cell[] => [r.unit, ...r.cells.map((c) => c.pct), r.jobs, r.pct, r.working, r.fieldStandby, r.shopStandby, r.available, r.opHours]),
        ['Average', ...fleet.monthTotals.map((m) => m.pct), t.jobs, t.pct, t.working, t.fieldStandby, t.shopStandby, t.available, t.opHours],
        ['Total jobs', ...fleet.monthTotals.map((m) => m.jobs)],
        ['Working days', ...fleet.monthTotals.map((m) => m.working)],
        ['Standby, field', ...fleet.monthTotals.map((m) => m.fieldStandby)],
        ['Standby, shop', ...fleet.monthTotals.map((m) => m.shopStandby)],
      ],
      muted: [0, 1, 2, 3, 4].map((i) => fleet.rows.length + i),
      widths: [14, ...labels.map(() => 10), 7, 11, 13, 17, 17, 14, 10] },
    { name: 'Days by unit and month', header: ['Unit', 'Month', 'Jobs', 'Op hours', 'Working days', 'Field standby days', 'Shop standby days', 'Not available days', 'Available days', 'Utilization %'],
      rows: days, widths: [12, 11, 7, 10, 13, 17, 17, 17, 14, 13] },
    { name: 'Summary', header: ['Figure', 'Value'],
      rows: [['Fleet utilization %', t.pct], ['Average per unit-month %', t.avgCell], ['Jobs on units', t.jobs], ['Operating hours', t.opHours],
        ['Best unit', t.best ? `${t.best.unit} (${t.best.pct}%)` : null], ['Lowest unit', t.lowest ? `${t.lowest.unit} (${t.lowest.pct}%)` : null],
        ['Months', labels.length ? `${labels[0]} to ${labels[labels.length - 1]}` : null], ['Made on', today()]],
      widths: [28, 24] },
  ]);
}

export function Utilization() {
  const { q, fleet, period, setPeriod, yearPicked } = useUtilization();
  const people = usePeople();
  const [month, setMonth] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const crew = useMemo(() => (people.data && fleet ? crewUtilization(people.data.people, people.data.assignments, fleet.months) : null), [people.data, fleet]);
  const t = fleet?.totals;
  const scope = fleet?.months.length ? `${utilMonthLabel(fleet.months[0])} to ${utilMonthLabel(fleet.months[fleet.months.length - 1])}` : 'No months';
  const report = async () => {
    if (!fleet) return;
    setBusy(true); setError(null);
    try {
      const { buildUtilizationPdf } = await import('./utilizationPdf');
      saveFile(`unit-utilization-${today()}.pdf`, await buildUtilizationPdf(fleet, scope, new Date()), 'application/pdf');
    } catch (e) { setError(`The report could not be made: ${(e as Error).message}`); } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="util-title">
      <PageTitle aside={
        <div className="flex flex-wrap items-center gap-2">
          {!yearPicked && <PeriodPicker period={period} onChange={setPeriod} />}
          <span className="flex flex-wrap gap-2 print:hidden">
            <Button size="sm" variant="primary" onClick={report} loading={busy} disabled={!fleet?.rows.length}><FileDown aria-hidden className="size-4" />Download report</Button>
            <Button size="sm" onClick={() => fleet && saveFile(`unit-utilization-${today()}.xlsx`, exportWorkbook(fleet), XLSX)} disabled={!fleet?.rows.length}><FileSpreadsheet aria-hidden className="size-4" />XLSX</Button>
            <Button size="sm" onClick={() => window.print()}><Printer aria-hidden className="size-4" />Print</Button>
            <Link to="/quality/utilization/manual" className="inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold hover:bg-surface-3"><BookOpen aria-hidden className="size-3.5" />Manual</Link>
          </span>
        </div>
      }><span id="util-title">Unit utilization</span></PageTitle>
      <FilterBar optionsPath="/filter-options" withStatus={false} />
      {error && <Banner tone="danger">{error}</Banner>}
      {q.isPending && <Skeleton className="h-96" />}
      {q.isError && <Banner tone="danger">{q.error.message}</Banner>}
      {fleet && t && (
        <>
          <p className="mb-4 rounded-md border border-border bg-surface px-3 py-2 text-xs text-text-muted">
            <span className="font-semibold text-accent-text">How it is measured: </span>
            every calendar day of the month counts, weekends too, less the unit’s maintenance, loan, transferred and junk days (set on the Schedule).
            Active days run from arrival on site (or the job start) to the job end, with one day before to mobilise and two after to demobilise; jobs that overlap never count a day twice.
            Utilization = active ÷ available. {scope}{yearPicked ? '' : `, ${PERIODS.find((p) => p.key === period)?.label.toLowerCase()}`}, as of {formatDate(today())}.
          </p>
          <MonthBars fleet={fleet} selected={month} onSelect={setMonth} />
          <h2 className="mb-3 font-display text-lg font-extrabold uppercase text-success">1. Units utilization <span className="text-sm font-semibold normal-case text-text-muted">(active SLK units)</span></h2>
          <dl className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiTile label="Fleet utilization" value={t.pct} unit="%" note="all units and months" />
            <KpiTile label="Avg (per unit-month)" value={t.avgCell} unit="%" note="average of the cells" />
            <KpiTile label="Jobs (units)" value={t.jobs} note="jobs with a unit only" />
            <KpiTile label="Op. hours" value={t.opHours.toLocaleString()} unit="h" note="total unit hours" />
            <KpiTile label="Best unit" value={t.best?.unit ?? null} note={t.best ? `${t.best.pct}% avg` : undefined} />
            <KpiTile label="Lowest unit" value={t.lowest?.unit ?? null} note={t.lowest ? `${t.lowest.pct}% avg` : undefined} />
          </dl>
          <HowItWorks />
          {!fleet.rows.length ? <Banner>No active unit has a job or a status event in this selection.</Banner> : <Heatmap fleet={fleet} />}
          {crew && (
            <>
              <h2 className="mb-3 font-display text-lg font-extrabold uppercase text-text-muted">2. Crew utilization</h2>
              <BarChart title="Average crew utilization per month" unit="%" max={100}
                buckets={crew.perMonth.map((m) => ({ key: m.month, label: utilMonthLabel(m.month), value: m.avg, ids: [] }))}
                note={`${crew.headcount} field people. Each person’s rotation sets the days on duty (60/30 means two thirds); idle people count as 0%.`} />
            </>
          )}
          {month && q.data && <MonthDialog fleet={fleet} rows={q.data.rows} month={month} onClose={() => setMonth(null)} />}
        </>
      )}
    </section>
  );
}
