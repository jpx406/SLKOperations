import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, FileUp, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { guessChannels, isTdat, parseTdat, tdatTable } from '../../shared/lineminder';
import { applyDefaults, emptyRun, pickDefaults, SENS_PARAMS, type FieldPoint, type FluidRow, type RunAnswer, type RunData, type RunDefaults, type RunOp, type SensParam, type SensSetup } from '../../shared/runPredictor/runData';
import { FIT_MAX, SENS_LABEL, fieldPoints, fitFriction, runExtra, sensitivity, withParam, type FrictionFit, type SensRow } from '../../shared/runPredictor/runExtra';
import { UNIT_DEPTH, UNIT_TENSION, buildSamples, guessMapping, mappingProblems, median, parseTable, type Mapping, type Table } from '../../shared/winchData';
import { splitRuns, steadySamples } from '../../shared/winchRuns';
import { api, apiRaw, saveFile } from '../api';
import { Dialog } from '../components/Dialog';
import { Banner, Button, Field, Skeleton, cx, inputClass } from '../components/ui';
import { FluidTable, NumCell } from './WellData';

// The rest of the Run Predictor (6z.82): more inputs, jars and limits, what the answer depends on, the friction of a real
// job, and the defaults.

const n0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (Math.round(v) || 0).toLocaleString('en-US'));
type Set = (p: Partial<RunData>) => void;
const Num = ({ id, label, unit, v, on, off, hint }: { id: string; label: string; unit?: string; v: number | null; on: (v: number | null) => void; off: boolean; hint?: string }) => <Field id={id} label={unit ? `${label} (${unit})` : label} hint={hint}><NumCell id={id} label={label} className={inputClass} disabled={off} value={v} onSave={on} /></Field>;
const Head = ({ t, children }: { t: string; children?: ReactNode }) => <div className="mb-1.5"><h3 className="text-sm font-semibold">{t}</h3>{children && <p className="text-xs text-text-muted">{children}</p>}</div>;
function Grid({ heads, rows, min = '36rem' }: { heads: string[]; rows: ReactNode[][]; min?: string }) {
  return <div className="max-h-[30rem] overflow-auto rounded-md border border-border"><table className="w-full text-xs" style={{ minWidth: min }}><thead className="sticky top-0 bg-surface-2"><tr>{heads.map((h, i) => <th key={i} scope="col" className={cx('px-2 py-1.5 font-mono text-label text-text-muted', i ? 'text-right' : 'text-left')}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((v, j) => <td key={j} className={cx('px-2 py-1 font-mono', j > 0 && 'text-right')}>{v}</td>)}</tr>)}</tbody></table></div>;
}
/** A small table to fill in. */
function EditRows<T extends object>({ rows, cols, canEdit, add, onChange, name }: { rows: T[]; cols: { key: keyof T & string; label: string }[]; canEdit: boolean; add: () => T; onChange: (r: T[]) => void; name: string }) {
  return <div>
    {rows.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[20rem] text-sm"><thead><tr>{cols.map((c) => <th key={c.key} scope="col" className="px-1 py-1 text-left text-xs font-semibold text-text-muted">{c.label}</th>)}<th /></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.key} className="px-1 py-1"><NumCell label={`${name}, ${c.label}, row ${i + 1}`} className={inputClass} disabled={!canEdit} value={r[c.key] as number} onSave={(v) => onChange(rows.map((x, k) => (k === i ? { ...x, [c.key]: v ?? 0 } : x)))} /></td>)}
        <td>{canEdit && <Button size="sm" variant="ghost" aria-label={`Remove row ${i + 1} of ${name}`} onClick={() => onChange(rows.filter((_, k) => k !== i))}><Trash2 aria-hidden className="size-3.5" /></Button>}</td></tr>)}</tbody></table></div>}
    {canEdit && rows.length < 30 && <Button size="sm" className="mt-1" onClick={() => onChange([...rows, add()])}><Plus aria-hidden className="size-3.5" />Add a row</Button>}
  </div>;
}

// ---- more inputs
export function MoreInputs({ d, set, canEdit, onClose }: { d: RunData; set: Set; canEdit: boolean; onClose: () => void }) {
  const op = d.op, put = (p: Partial<RunOp>) => set({ op: { ...d.op, ...p } }), off = !canEdit, td = d.op.max_depth_ft ?? d.well.survey[d.well.survey.length - 1]?.md_ft ?? 1000;
  const N = (k: keyof RunOp, label: string, unit: string, hint?: string) => <Num id={`mi-${k}`} label={label} unit={unit} v={op[k] as number} off={off} hint={hint} on={(v) => put({ [k]: v ?? (emptyRun().op[k] as number) })} />;
  const B = (k: keyof RunOp, label: string, unit: string, hint?: string) => <Num id={`mi-${k}`} label={label} unit={unit} v={op[k] as number | null} off={off} hint={hint} on={(v) => put({ [k]: v })} />;
  const row = 'grid grid-cols-2 gap-3 sm:grid-cols-3';
  return (
    <Dialog title="More inputs" onClose={onClose} size="xl">
      <div className="space-y-6">
        <section><Head t="Limits">The share of the weak point that may be used, and when a change of tension can crush the wire on the drum.</Head><div className={row}>
          {N('wp_factor_pct', 'Weak point used', '%')}{N('crush_threshold_pct', 'Drum crush from', '% of MBL')}{N('crush_caution', 'Crush caution ratio', 'to 1')}{N('crush_warning', 'Crush high ratio', 'to 1')}
          {N('slack_lb', 'Wire is slack at', 'lb', '0: no tension at all')}{N('max_speed_fpm', 'Highest speed in', 'ft/min', 'Where the search stops')}</div></section>
        <section><Head t="Fluid drag">0 is a string in the middle of the bore, the worst case; 1 is against the wall.</Head><div className={row}>{N('ecc', 'Eccentricity', '0 to 1')}{N('rough_in', 'Roughness', 'in')}</div></section>
        <section><Head t="Force on the end of the string">+ pulls down, − pushes up.</Head><div className={row}>{N('force_in_lb', 'Running in', 'lb')}{N('force_out_lb', 'Pulling out', 'lb')}</div></section>
        <section><Head t="Stretch and gas" /><div className={row}>
          <Field id="mi-st" label="Stretch by"><select id="mi-st" className={inputClass} disabled={off} value={op.stretch} onChange={(e) => put({ stretch: e.target.value === 'effective' ? 'effective' : 'true' })}><option value="true">True tension</option><option value="effective">Effective tension</option></select></Field>
          <label className="col-span-2 flex items-center gap-2 self-center text-sm"><input type="checkbox" className="size-4" disabled={off} checked={op.gas} onChange={(e) => put({ gas: e.target.checked })} />Work out the gas density from pressure and temperature, where a fluid has a gas gravity</label></div></section>
        <section><Head t="Depths worked out">Start blank means from surface. A finer step helps at a restriction; the string entering and leaving each one is always worked out.</Head><div className={row}>{B('top_ft', 'Start at', 'ft')}{B('step_ft', 'Step', 'ft', 'Blank: 82')}<span className="hidden sm:block" />{B('fine_from_ft', 'Finer from', 'ft')}{B('fine_to_ft', 'Finer to', 'ft')}{B('fine_step_ft', 'Finer step', 'ft')}</div></section>
        <section><Head t="Side force on parts">Set on a part in the tool string diagram (sticking, magnets). It acts between these depths; blank means all the way.</Head><div className={row}>{B('side_from_ft', 'From', 'ft')}{B('side_to_ft', 'To', 'ft')}</div></section>
        <section><Head t="Friction by depth">Each row holds from the row above down to its depth. With rows, they are used for the wire and the tools in place of the four figures.</Head>
          <EditRows name="Friction by depth" rows={d.friction.sections ?? []} canEdit={canEdit} cols={[{ key: 'to_ft', label: 'Down to (ft)' }, { key: 'in', label: 'In' }, { key: 'out', label: 'Out' }]} add={() => ({ to_ft: td, in: d.friction.wire, out: d.friction.wire_out })}
            onChange={(sections) => set({ friction: { ...d.friction, sections: sections.length ? sections : undefined } })} /></section>
        <section><Head t="Fluids pulling out"><span /></Head>
          <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" disabled={off} checked={!!d.fluids_out} onChange={(e) => set({ fluids_out: e.target.checked ? structuredClone(d.well.fluids) as FluidRow[] : undefined })} />Not the same as running in</label>
          {d.fluids_out && <FluidTable fluids={d.fluids_out} unit="ft" td={td} canEdit={canEdit} onChange={(fluids_out) => set({ fluids_out })} />}</section>
        <section><Head t="Wellhead pressure by pump rate">For the least pump rate. With no rows, the wellhead pressure of the prediction is used.</Head>
          <EditRows name="Wellhead pressure by pump rate" rows={op.pump} canEdit={canEdit} cols={[{ key: 'bpm', label: 'Pump rate (bpm)' }, { key: 'psi', label: 'Wellhead (psi)' }]} add={() => ({ bpm: (op.pump[op.pump.length - 1]?.bpm ?? -1) + 1, psi: op.pump[op.pump.length - 1]?.psi ?? op.siwhp_psi ?? 0 })} onChange={(pump) => put({ pump })} /></section>
      </div>
    </Dialog>
  );
}

// ---- jars, limits, a weight read at surface
export function ExtraTab({ d, a, set, canEdit }: { d: RunData; a: RunAnswer; set: Set; canEdit: boolean }) {
  const depth = a.kpis!.max_depth_ft, x = useMemo(() => { try { return runExtra(d, depth); } catch { return null; } }, [d, depth]), op = d.op, put = (p: Partial<RunOp>) => set({ op: { ...d.op, ...p } });
  if (!x) return <Banner tone="warning">It could not be worked out with these inputs.</Banner>;
  return (
    <div className="space-y-6 text-sm">
      <section><Head t="How deep it goes" /><p>{x.reach.why === null ? <>It goes to the end of the survey, <b className="font-mono">{n0(x.reach.td)} ft</b>, and comes back.</> : <>The deepest point is <b className="font-mono">{n0(x.reach.depth)} ft</b> of {n0(x.reach.td)} ft: below it {x.reach.why}.</>}</p></section>
      <section><Head t="A weight read at surface">Type the weight the indicator shows to see the pull downhole, for a stuck string.</Head>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Num id="rd-lb" label="Weight read" unit="lb" v={op.read_lb} off={!canEdit} on={(v) => put({ read_lb: v })} /><Num id="rd-ft" label="String at" unit="ft" v={op.read_ft} off={!canEdit} on={(v) => put({ read_ft: v })} hint="Blank: target depth" />
          <Field id="rd-dir" label="Moving"><select id="rd-dir" className={inputClass} disabled={!canEdit} value={op.read_dir} onChange={(e) => put({ read_dir: e.target.value === 'in' ? 'in' : 'out' })}><option value="out">Pulling out</option><option value="in">Slacking off</option></select></Field></div>
        {x.read && <p className="mt-2" role="status">{x.read.head === null ? 'The wire alone already weighs more than that: no pull reaches the cable head.' : <>Pull at the cable head <b className="font-mono">{n0(x.read.head)} lb</b>, at the bottom of the string <b className="font-mono">{n0(x.read.bottom)} lb</b>. Stretch {x.read.stretch.toFixed(1)} ft. {x.read.wpPct !== null && <span className={cx(x.read.wpPct > 100 ? 'font-bold text-danger' : x.read.wpPct > op.wp_factor_pct && 'font-bold text-warning')}>{Math.round(x.read.wpPct)} % of the low weak point. </span>}<span className={cx(x.read.limitPct > 100 && 'font-bold text-danger')}>{Math.round(x.read.limitPct)} % of the safe operating load.</span></>}</p>}</section>
      <section><Head t="Choosing a weak point">High enough to work the wire to the first share of its strength, low enough to part before the second, at {n0(x.weak.depth)} ft.</Head>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Num id="wps-a" label="Working pull" unit="% of MBL" v={op.wps_normal_pct} off={!canEdit} on={(v) => put({ wps_normal_pct: v ?? 50 })} /><Num id="wps-b" label="Must part before" unit="% of MBL" v={op.wps_break_pct} off={!canEdit} on={(v) => put({ wps_break_pct: v ?? 80 })} /></div>
        <p className="mt-2">{x.weak.lowCold === null || x.weak.highCold === null || x.weak.lowCold >= x.weak.highCold ? 'No weak point fits these two limits at this depth.' : <>Pick a rating from <b className="font-mono">{n0(x.weak.lowCold)} to {n0(x.weak.highCold)} lb</b>{x.weak.low !== x.weak.lowCold && <> (it is {n0(x.weak.low)} to {n0(x.weak.high)} lb at that temperature)</>}. {x.weak.ok === null ? '' : x.weak.ok ? <span className="text-success">The one given fits.</span> : <span className="font-semibold text-warning">The one given does not fit.</span>}</>}</p></section>
      <section><Head t="Speed and pump rate on the way in">The highest speed before the wire goes slack above the string, and the least pump rate that keeps it tight.</Head>
        <Grid min="24rem" heads={['Depth ft', 'Highest speed ft/min', 'Least pump rate bpm']} rows={x.limits.map((r) => [n0(r.depth), r.speed === null ? <span key="s" className="font-bold text-danger">Slack</span> : r.speed >= op.max_speed_fpm - 0.5 ? `${n0(op.max_speed_fpm)} or more` : n0(r.speed), r.pump === null ? <span key="p" className="font-bold text-danger">None works</span> : r.pump ? r.pump.toFixed(1) : 'Not needed'])} /></section>
      <section><Head t="Jars">The settings are typed on the jar, in the tool string diagram.</Head>
        {x.jars.length ? x.jars.map((j, i) => <div key={i} className="mb-3"><p className="mb-1 font-semibold">{j.name}: {n0(j.low)}{j.high > j.low ? ` to ${n0(j.high)}` : ''} lb</p>
          <Grid heads={['Depth ft', 'Low: indicator lb', 'Low: cable head lb', 'High: indicator lb', 'High: cable head lb']} rows={j.rows.map((r) => [n0(r.depth), n0(r.low.sw), n0(r.low.head), n0(r.high.sw), n0(r.high.head)])} /></div>) : <p className="text-text-muted">No jar has a setting.</p>}</section>
      <section><Head t="Passing the curves">Each rigid length, between knuckles, as a straight bar.</Head>
        {x.fit.length ? <Grid min="44rem" heads={['Rigid length', 'ft', 'OD in', 'Tightest at ft', 'Taken in', 'Clearance in', '']} rows={x.fit.map((f) => [f.from === f.to ? f.from : `${f.from} to ${f.to}`, f.len.toFixed(1), f.od, n0(f.ft), f.need.toFixed(3), f.gap.toFixed(3), f.need > f.gap ? <span key="b" className="font-bold text-warning">Has to bend</span> : 'Passes'])} /> : <p className="text-text-muted">It needs the casing or tubing ID and the OD of the parts.</p>}</section>
    </div>
  );
}

// ---- sensitivity
const START: Record<SensParam, (d: RunData) => number> = { depth: (d) => d.op.max_depth_ft ?? d.well.survey[d.well.survey.length - 1]?.md_ft ?? 0, friction_in: (d) => d.friction.wire, friction_out: (d) => d.friction.wire_out, whp: (d) => d.op.siwhp_psi ?? 0, density: (d) => d.well.fluids[0]?.density_pcf ?? 62.4, flow_in: (d) => d.op.rate_rih_bpm, speed_in: (d) => d.op.speed_rih_fpm, string: (d) => d.tools.reduce((a, t) => a + (t.weight_lb ?? 0), 0), force_in: (d) => d.op.force_in_lb, mbl: (d) => d.wire.mbl_lb ?? 0 };
function around(d: RunData, k: SensParam): number[] {
  const v = START[k](d), step = { friction_in: 0.05, friction_out: 0.05, flow_in: 1, force_in: 50 } as Partial<Record<SensParam, number>>, st = step[k] ?? Math.max(1, Math.round(v * 0.1));
  return [-2, -1, 0, 1, 2].map((i) => Math.round((v + i * st) * 1000) / 1000).filter((x) => k === 'flow_in' || k === 'force_in' || x >= 0);
}
const listText = (v: number[]) => v.join(', '), readList = (t: string, n: number) => t.split(/[,;\s]+/).filter(Boolean).map(Number).filter(Number.isFinite).slice(0, n);
const OUT: [keyof SensRow & string, string, (v: number) => string][] = [['reach', 'Deepest ft', n0], ['minIn', 'Lowest weight in lb', n0], ['minTension', 'Lowest on the wire lb', n0], ['maxOut', 'Highest out lb', n0], ['maxPct', 'Highest, % of MBL', (v) => v.toFixed(1)], ['headIn', 'Cable head in lb', n0], ['overpull', 'Overpull lb', n0]];
export function SensitivityTab({ d, set, canEdit }: { d: RunData; set: Set; canEdit: boolean }) {
  const s: SensSetup = d.sens ?? { a: 'friction_in', av: around(d, 'friction_in'), b: null, bv: [] };
  const [done, setDone] = useState<{ of: string; rows: SensRow[] } | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const key = JSON.stringify({ ...d, sens: s });   // kept with the prediction, so the report has it
  const put = (p: Partial<SensSetup>) => set({ sens: { ...s, ...p } });
  const run = () => { setBusy(true); setErr(''); setTimeout(() => { try { setDone({ of: key, rows: sensitivity(d, s) }); if (!d.sens) set({ sens: s }); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }, 30); };
  const pick = (id: string, v: SensParam | null, on: (k: SensParam | null) => void, none: boolean) => <select id={id} className={inputClass} disabled={!canEdit} value={v ?? ''} onChange={(e) => on((e.target.value || null) as SensParam | null)}>{none && <option value="">Nothing else</option>}{SENS_PARAMS.filter((k) => !none || k !== s.a).map((k) => <option key={k} value={k}>{SENS_LABEL[k][0]}{SENS_LABEL[k][1] ? ` (${SENS_LABEL[k][1]})` : ''}</option>)}</select>;
  const shown = done?.of === key ? done.rows : null;
  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-text-muted">Change one input, or two together, and see what it does to the answer. Up to 10 and 5 values, with commas.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="se-a" label="Change">{pick('se-a', s.a, (k) => k && put({ a: k, av: around(d, k), b: s.b === k ? null : s.b }), false)}</Field>
        <Field id="se-av" label="Values"><ListInput key={`${s.a}-${listText(s.av)}`} id="se-av" off={!canEdit} v={s.av} n={10} on={(av) => put({ av })} /></Field>
        <Field id="se-b" label="And">{pick('se-b', s.b, (k) => put({ b: k, bv: k ? around(d, k).filter((_, i) => i % 2 === 0) : [] }), true)}</Field>
        {s.b && <Field id="se-bv" label="Values"><ListInput key={`${s.b}-${listText(s.bv)}`} id="se-bv" off={!canEdit} v={s.bv} n={5} on={(bv) => put({ bv })} /></Field>}
      </div>
      <Button loading={busy} disabled={!s.av.length} onClick={run}>Work it out</Button>
      {err && <Banner tone="danger">{err}</Banner>}
      {shown && <Grid min="46rem" heads={[SENS_LABEL[s.a][0], ...(s.b ? [SENS_LABEL[s.b][0]] : []), ...OUT.map((o) => o[1])]} rows={shown.map((r) => [r.a, ...(s.b ? [r.b] : []), ...OUT.map(([k, , f]) => { const v = r[k]; return v === null ? '—' : <span key={k} className={cx((k === 'minIn' || k === 'minTension') && v <= 0 && 'font-bold text-danger')}>{f(v)}</span>; })])} />}
      {shown && <Button size="sm" variant="ghost" onClick={() => saveFile('sensitivity.csv', [[SENS_LABEL[s.a][0], ...(s.b ? [SENS_LABEL[s.b][0]] : []), ...OUT.map((o) => o[1])], ...shown.map((r) => [r.a, ...(s.b ? [r.b] : []), ...OUT.map(([k]) => r[k] ?? '')])].map((r) => r.join(',')).join('\r\n'), 'text/csv')}><FileDown aria-hidden className="size-3.5" />CSV</Button>}
    </div>
  );
}
function ListInput({ id, v, n, off, on }: { id: string; v: number[]; n: number; off: boolean; on: (v: number[]) => void }) {
  const [t, setT] = useState(listText(v));
  return <input id={id} className={inputClass} disabled={off} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => { const x = readList(t, n); if (x.length && listText(x) !== listText(v)) on(x); else setT(listText(v)); }} />;
}

// ---- friction of a real job
interface Read { name: string; t: Table; m: Mapping }
const readWinch = (name: string, buf: ArrayBuffer): Read => {
  let t: Table;
  if (isTdat(buf)) { const f = parseTdat(buf), g = guessChannels(f); if (g.depth < 0 || g.tension < 0) throw new Error('The recording has no depth or no tension channel'); t = tdatTable(f, { channels: [g.depth, g.tension, ...(g.speed >= 0 ? [g.speed] : [])] }); } else t = parseTable(new TextDecoder().decode(buf));
  if (!t.data.length) throw new Error(`${name} has no rows of numbers`);
  return { name, t, m: guessMapping(t) };
};
export function FieldTab({ d, set, canEdit }: { d: RunData; set: Set; canEdit: boolean }) {
  const [file, setFile] = useState<Read | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [run, setRun] = useState(0), [fit, setFit] = useState<{ of: RunData; f: FrictionFit } | null>(null);
  const atts = useQuery({ queryKey: ['attachments', 'job', d.job_id], queryFn: () => api<{ files: { id: string; file_name: string; note: string | null }[] }>(`/attachments/job/${d.job_id}`), enabled: !!d.job_id, retry: false });
  const winch = (atts.data?.files ?? []).filter((f) => (f.note ?? '').startsWith('Winch data file'));
  const take = async (name: string, get: () => Promise<ArrayBuffer>) => { setErr(''); setBusy(name); try { setFile(readWinch(name, await get())); setRun(0); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } };
  const read = useMemo(() => {
    if (!file) return null;
    try { const bad = mappingProblems(file.t, file.m); if (bad.length) return { bad, runs: [], S: [] }; const S = buildSamples(file.t, file.m); return { bad: [] as string[], S, runs: splitRuns(S) }; } catch (e) { return { bad: [(e as Error).message], runs: [], S: [] }; }
  }, [file]);
  const use = () => {
    const r = read!.runs[run], S = r ? read!.S.slice(r.i0, r.i1 + 1) : read!.S, gap = median(S.slice(1, 400).map((x, i) => x.t - S[i].t)), points = fieldPoints(steadySamples(S, { windowSec: Math.max(5, (gap || 0) * 4) }));   // a slow recording needs a longer window to see the movement
    if (points.length < 6) { setErr('Too few steady readings in that run'); return; }
    set({ field: { name: `${file!.name}${read!.runs.length > 1 ? `, run ${run + 1}` : ''}`, points } }); setFile(null);
  };
  const pts = d.field?.points ?? [], now = fit?.of === d ? fit.f : null;
  const doFit = () => { setBusy('fit'); setErr(''); setTimeout(() => { try { setFit({ of: d, f: fitFriction(d, pts) }); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } }, 30); };
  const apply = (f: FrictionFit) => { let x = d; if (f.in && !f.in.atEdge) x = withParam(x, 'friction_in', f.in.mu); if (f.out && !f.out.atEdge) x = withParam(x, 'friction_out', f.out.mu); set({ friction: { ...x.friction, factor: 1 } }); };
  const col = (id: string, label: string, v: number, on: (n: number) => void) => <Field id={id} label={label}><select id={id} className={inputClass} value={v} onChange={(e) => on(Number(e.target.value))}>{file!.t.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select></Field>;
  return (
    <div className="space-y-5 text-sm">
      <p className="text-xs text-text-muted">Put the weights of a real run on the chart, and find the friction that brings the prediction closest to them. Nothing changes until you apply it.</p>
      {err && <Banner tone="danger">{err}</Banner>}
      {canEdit && <section><Head t="Winch file">Lineminder recording, CSV or text.{d.job_id ? ' The files kept on the job’s Closure are listed.' : ''}</Head>
        <div className="flex flex-wrap gap-2"><label className="inline-flex h-(--layout-control-sm) cursor-pointer items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-surface-3"><FileUp aria-hidden className="size-3.5" />Choose a file<input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f.name, () => f.arrayBuffer()); }} /></label>
          {winch.map((f) => <Button key={f.id} size="sm" loading={busy === f.file_name} onClick={() => void take(f.file_name, async () => { const r = await apiRaw(`/attachments/job/${d.job_id}/${f.id}`); if (!r.ok) throw new Error('The file could not be read'); return r.arrayBuffer(); })}>{f.file_name}</Button>)}</div></section>}
      {file && read && <section className="rounded-md border border-border p-3"><p className="mb-2 font-semibold">{file.name}</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{col('fd-d', 'Depth', file.m.depth, (depth) => setFile({ ...file, m: { ...file.m, depth } }))}
          <Field id="fd-du" label="Depth unit"><select id="fd-du" className={inputClass} value={file.m.depthUnit} onChange={(e) => setFile({ ...file, m: { ...file.m, depthUnit: e.target.value as Mapping['depthUnit'] } })}>{Object.keys(UNIT_DEPTH).map((u) => <option key={u}>{u}</option>)}</select></Field>
          {col('fd-t', 'Weight', file.m.tension, (tension) => setFile({ ...file, m: { ...file.m, tension } }))}
          <Field id="fd-tu" label="Weight unit"><select id="fd-tu" className={inputClass} value={file.m.tensionUnit} onChange={(e) => setFile({ ...file, m: { ...file.m, tensionUnit: e.target.value as Mapping['tensionUnit'] } })}>{Object.keys(UNIT_TENSION).map((u) => <option key={u}>{u}</option>)}</select></Field></div>
        {read.bad.length > 0 ? <div className="mt-2"><Banner tone="warning">{read.bad.join('; ')}.</Banner></div> : <div className="mt-3 flex flex-wrap items-end gap-3">
          {read.runs.length > 1 && <Field id="fd-r" label="Run"><select id="fd-r" className={inputClass} value={run} onChange={(e) => setRun(Number(e.target.value))}>{read.runs.map((r, i) => <option key={i} value={i}>Run {r.n}, to {n0(r.maxD)} ft</option>)}</select></Field>}
          <span className="text-xs text-text-muted">{n0(read.S.length)} readings{read.runs.length === 1 ? `, to ${n0(read.runs[0].maxD)} ft` : read.runs.length ? '' : ', no full run found'}</span><span className="flex-1" /><Button variant="ghost" size="sm" onClick={() => setFile(null)}>Cancel</Button><Button variant="primary" size="sm" onClick={use}>Use these weights</Button></div>}</section>}
      {pts.length > 0 ? <section><Head t="On the chart" /><p className="mb-2">{d.field!.name}: {pts.length} points, one each 100 ft and direction. {canEdit && <Button size="sm" variant="ghost" onClick={() => set({ field: undefined })}>Take them off</Button>}</p>
        <Button loading={busy === 'fit'} onClick={doFit}>Find the friction</Button>
        {now && <div className="mt-3 space-y-2" role="status">
          <Grid min="34rem" heads={['', 'Points', 'Friction now', 'Friction found', 'Off now lb', 'Off then lb']} rows={([['Running in', now.in], ['Pulling out', now.out]] as const).map(([l, f]) => (f ? [l, f.used, f.now, <b key="m">{f.mu.toFixed(3)}</b>, n0(f.rmsNow), n0(f.rmsFit)] : [l, '—', '—', 'Too few points below the kick-off', '—', '—']))} />
          {[now.in, now.out].some((f) => f?.atEdge) && <Banner tone="warning">The friction found is at the edge of the range (0 to {FIT_MAX}): something else is different, such as the weight, the pressure or the fluid. It is not applied.</Banner>}
          {now.stuffing && <p>In the straight hole above: the stuffing box looks like <b className="font-mono">{n0(now.stuffing.sbf)} lb</b>, and the weight indicator reads <b className="font-mono">{now.stuffing.offset > 0 ? '+' : ''}{n0(now.stuffing.offset)} lb</b> off, from {now.stuffing.points} points.</p>}
          {canEdit && <div className="flex flex-wrap gap-2"><Button variant="primary" size="sm" disabled={![now.in, now.out].some((f) => f && !f.atEdge)} onClick={() => apply(now)}>Apply the friction</Button>{now.stuffing && <Button size="sm" onClick={() => set({ op: { ...d.op, sbf_rih_lb: now.stuffing!.sbf, sbf_pooh_lb: now.stuffing!.sbf } })}>Apply the stuffing box</Button>}</div>}
        </div>}</section> : <p className="text-text-muted">No weights yet.</p>}
    </div>
  );
}
export const fieldLine = (pts: FieldPoint[] | undefined, dir: 'in' | 'out') => (pts ?? []).filter((p) => p.dir === dir);

// ---- defaults: the country's, set by an admin; what is changed here stays with this prediction and its job
interface Defaults { defaults: RunDefaults | null; country: string | null; canSet: boolean }
export function DefaultsDialog({ d, set, canEdit, country, onClose }: { d: RunData; set: Set; canEdit: boolean; country: string; onClose: () => void }) {
  const qc = useQueryClient(), key = ['run-defaults', country], q = useQuery({ queryKey: key, queryFn: () => api<Defaults>(`/run-predictor/defaults?country=${encodeURIComponent(country)}`) }), [msg, setMsg] = useState('');
  const save = useMutation({ mutationFn: (data: RunDefaults | null) => api('/run-predictor/defaults', { method: 'PUT', json: { country, data } }), onSuccess: (_, v) => { setMsg(v ? `Saved. New jobs in ${country} start with these.` : `Removed. New jobs in ${country} start with the app’s own.`); void qc.invalidateQueries({ queryKey: key }); } });
  const use = (v: RunDefaults | null) => { const x = applyDefaults(d, v ?? pickDefaults(emptyRun())); set({ op: x.op, friction: { ...x.friction, sections: v ? x.friction.sections : undefined }, wire: x.wire }); setMsg('Put on this prediction. Save it to keep them.'); };
  const v = q.data?.defaults ?? null;
  return (
    <Dialog title="Defaults" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-xs text-text-muted">Every job starts with the defaults of its country, set by an admin, or with the app’s own when there are none: friction, stuffing box, speeds, limits, drag and how it is worked out. What you change on a prediction stays with it and its job, and never changes other jobs.</p>
        {save.error && <Banner tone="danger">{save.error.message}</Banner>}{msg && <Banner tone="success">{msg}</Banner>}
        {q.isPending ? <Skeleton className="h-24" /> : q.isError ? <Banner tone="danger">{q.error.message}</Banner> : <>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><span className="min-w-40 flex-1 font-semibold">{country}<span className="block text-xs font-normal text-text-muted">{v ? `Friction ${v.friction.wire} in, ${v.friction.wire_out} out · working limit ${v.limit_pct} %` : 'Not set: the app’s own are used'}</span></span>
            {canEdit && v && <Button size="sm" onClick={() => use(v)}>Put on this prediction</Button>}</div>
          {canEdit && <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><span className="min-w-40 flex-1 font-semibold">The app’s own<span className="block text-xs font-normal text-text-muted">Friction 0.3 in, 0.25 out · working limit 50 %</span></span><Button size="sm" onClick={() => use(null)}>Put on this prediction</Button></div>}
          {q.data.canSet ? <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><span className="min-w-40 flex-1 font-semibold">Admin<span className="block text-xs font-normal text-text-muted">For new jobs in {country}. Predictions already made do not change.</span></span>
            <Button size="sm" loading={save.isPending && !!save.variables} onClick={() => { setMsg(''); save.mutate(pickDefaults(d)); }}>Save this prediction’s as the defaults</Button>{v && <Button size="sm" variant="ghost" aria-label={`Remove the defaults of ${country}`} onClick={() => { setMsg(''); save.mutate(null); }}><Trash2 aria-hidden className="size-3.5" /></Button>}</div>
            : <p className="border-t border-border pt-3 text-xs text-text-subtle">An admin sets the defaults of the country.</p>}
        </>}
      </div>
    </Dialog>
  );
}
