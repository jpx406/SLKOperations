import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { guessChannels, isTdat, parseTdat, tdatTable } from '../../shared/lineminder';
import { pumpSeries, readPump, type PumpFile } from '../../shared/pumpLog';
import { FIT_MAX, applyFound, blindCheck, fieldAdvice, fieldPoints, fitRun, highestOut, together, type Blind, type FieldAll, type RunFit, type Spread } from '../../shared/runPredictor/fieldFit';
import { dragOf, learnedFor, lineOf, toLearn, type LearnedRow } from '../../shared/runPredictor/learned';
import { MAX_FIELD_POINTS, MAX_FIELD_RUNS, applyDefaults, cleanRun, emptyRun, pickDefaults, planOf, plannedRun, type FieldRun, type RunData, type RunDefaults } from '../../shared/runPredictor/runData';
import { UNIT_DEPTH, UNIT_TENSION, buildSamples, guessMapping, mappingProblems, median, parseTable, type Mapping, type Sample, type Table } from '../../shared/winchData';
import { SOP_DEFAULTS, detectJarring, heldTimes, splitRuns, steadySamples } from '../../shared/winchRuns';
import { api, apiRaw } from '../api';
import { Banner, Button, Field, cx, inputClass } from '../components/ui';
import { NumCell } from './WellData';

// Real weights (6z.85): the logged runs of a job against the simulation, what they say about the indicator, the stuffing box,
// the friction and the drag, and what is kept of it by line, unit and field.

const n0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (Math.round(v) || 0).toLocaleString('en-US'));
const sign = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${n0(v)}`);
const range = (s: Spread | null, dec: number) => (s ? `${s.mid.toFixed(dec)}${s.n > 1 ? ` (${s.lo.toFixed(dec)} to ${s.hi.toFixed(dec)})` : ''}` : '—');
const Head = ({ t, children }: { t: string; children?: ReactNode }) => <div className="mb-1.5"><h3 className="text-sm font-semibold">{t}</h3>{children && <p className="text-xs text-text-muted">{children}</p>}</div>;
function Grid({ heads, rows, min = '40rem', label }: { heads: string[]; rows: ReactNode[][]; min?: string; label: string }) {
  return <div role="region" aria-label={label} tabIndex={0} className="max-h-[26rem] overflow-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-focus"><table className="w-full text-xs" style={{ minWidth: min }}><thead className="sticky top-0 bg-surface-2"><tr>{heads.map((h, i) => <th key={i} scope="col" className={cx('px-2 py-1.5 font-mono text-label text-text-muted', i ? 'text-right' : 'text-left')}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((v, j) => <td key={j} className={cx('px-2 py-1 font-mono', j > 0 && 'text-right')}>{v}</td>)}</tr>)}</tbody></table></div>;
}
function Pick({ label, accept, onFiles, busy }: { label: string; accept: string; onFiles: (f: File[]) => void; busy?: boolean }) {
  return <label className="inline-flex h-(--layout-control-sm) cursor-pointer items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-surface-3"><FileUp aria-hidden className="size-3.5" />{busy ? 'Reading…' : label}<input type="file" multiple accept={accept} className="sr-only" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f); }} /></label>;
}

interface Read { name: string; t: Table; m: Mapping }
function readWinch(name: string, buf: ArrayBuffer): Read {
  let t: Table;
  if (isTdat(buf)) { const f = parseTdat(buf), g = guessChannels(f); if (g.depth < 0 || g.tension < 0) throw new Error(`${name} has no depth or no tension channel`); t = tdatTable(f, { channels: [g.depth, g.tension, ...(g.speed >= 0 ? [g.speed] : [])] }); } else t = parseTable(new TextDecoder().decode(buf));
  if (!t.data.length) throw new Error(`${name} has no rows of numbers`);
  return { name, t, m: guessMapping(t) };
}
/** The files as one recording in time order. Clocks with no date follow one another in the order the files were added. */
function joined(files: Read[]): Sample[] {
  const parts = files.map((f) => buildSamples(f.t, f.m)).filter((S) => S.length);
  let end = -Infinity;
  for (const S of parts) { if (S[0].t < 1e7 && S[0].t < end) { const add = Math.ceil((end - S[0].t) / 86400) * 86400; S.forEach((s) => { s.t += add; }); } end = Math.max(end, S[S.length - 1].t); }
  const all = parts.flat().sort((a, b) => a.t - b.t), out: Sample[] = [];
  for (const s of all) if (!out.length || s.t > out[out.length - 1].t) out.push(s);
  return out;
}

interface Found { of: string; fits: RunFit[]; all: FieldAll; blind: Blind[]; plan: number; with: number }
/** What was found on each simulation, so it is still there once the simulation is saved (the editor starts again then). */
const lastFound = new Map<string, Found>();
/** What a fit depends on, the same before and after a save. */
const fitKey = (d: RunData) => { const c = cleanRun(d); return JSON.stringify({ ...('data' in c ? c.data : d), facts: null, planned: null, sens: null }); };

export function FieldTab({ d, set, canEdit, runId, dirty, country }: { d: RunData; set: (p: Partial<RunData>) => void; canEdit: boolean; runId: string; dirty: boolean; country: string }) {
  const [files, setFiles] = useState<Read[]>([]), [pumps, setPumps] = useState<PumpFile[]>([]), [shift, setShift] = useState(0), [off, setOff] = useState<Set<number>>(new Set()), [err, setErr] = useState(''), [busy, setBusy] = useState('');
  const [found, keepFound] = useState<Found | null>(lastFound.get(runId) ?? null), [msg, setMsg] = useState('');
  const setFound = (f: Found | null) => { if (f) lastFound.set(runId, f); else lastFound.delete(runId); keepFound(f); };
  const atts = useQuery({ queryKey: ['attachments', 'job', d.job_id], queryFn: () => api<{ files: { id: string; file_name: string; note: string | null }[] }>(`/attachments/job/${d.job_id}`), enabled: !!d.job_id, retry: false });
  const kept = (atts.data?.files ?? []).filter((f) => (f.note ?? '').startsWith('Winch data file'));
  const add = async (list: { name: string; get: () => Promise<ArrayBuffer> }[]) => {
    setErr(''); setMsg(''); setBusy('files');
    try { const more: Read[] = []; for (const f of list) more.push(readWinch(f.name, await f.get())); setFiles((x) => [...x.filter((q) => !more.some((m) => m.name === q.name)), ...more]); setOff(new Set()); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  const addPump = async (list: File[]) => { setErr(''); try { const more: PumpFile[] = []; for (const f of list) more.push(readPump(f.name, await f.text())); setPumps((x) => [...x.filter((q) => !more.some((m) => m.name === q.name)), ...more]); } catch (e) { setErr((e as Error).message); } };
  const read = useMemo(() => {
    if (!files.length) return null;
    const bad = files.flatMap((f) => mappingProblems(f.t, f.m).map((x) => `${f.name}: ${x}`));
    if (bad.length) return { bad, S: [] as Sample[], runs: [] };
    try { const S = joined(files), runs = splitRuns(S).filter((r) => r.maxD >= 500); return { bad, S, runs }; } catch (e) { return { bad: [(e as Error).message], S: [], runs: [] }; }
  }, [files]);
  const pump = useMemo(() => { if (!pumps.length || !read?.S.length) return null; return pumpSeries(pumps, read.S[0].t, read.S[read.S.length - 1].t, shift); }, [pumps, read, shift]);
  const real = d.real ?? [], used = real.filter((r) => !r.off);
  const use = () => {
    const S = read!.S, gap = median(S.slice(1, 400).map((x, i) => x.t - S[i].t)), base = files.length > 1 ? `${files[0].name} + ${files.length - 1}` : files[0].name, more: FieldRun[] = [];
    read!.runs.forEach((r, i) => {
      if (off.has(i)) return;
      const s = S.slice(r.i0, r.i1 + 1), st = steadySamples(s, { windowSec: Math.max(5, (gap || 0) * 4), held: heldTimes(detectJarring(s, SOP_DEFAULTS)) });
      const points = fieldPoints(st.map((x) => { const q = pump?.at(x.t); return { depth: x.depth, ten: x.ten, dir: x.dir, sp: x.sp, ...(q ? { bpm: q.bpm, psi: q.psi } : {}) }; }));
      if (points.length >= 6) more.push({ name: read!.runs.length > 1 ? `${base}, run ${r.n}` : base, points });
    });
    if (!more.length) { setErr('Too few steady readings in those runs'); return; }
    // the same run from another file, or again with a pump log, takes the place of the first
    const sig = (r: FieldRun) => r.points.map((p) => `${p.dir}${p.ft}:${p.lb}`).join(), next = [...real.filter((x) => !more.some((m) => m.name === x.name || sig(m) === sig(x))), ...more];
    if (next.length > MAX_FIELD_RUNS) { setErr(`A simulation holds ${MAX_FIELD_RUNS} runs. Take some off first`); return; }
    if (next.reduce((a, r) => a + r.points.length, 0) > MAX_FIELD_POINTS) { setErr('Those runs are too long to keep together. Take some off first'); return; }
    set({ real: next }); setFiles([]); setPumps([]); setFound(null);
  };
  // what was found stands while the simulation it was found on does
  const key = useMemo(() => fitKey(d), [d]), now = found?.of === key ? found : null;
  const doFit = () => { setBusy('fit'); setErr(''); setMsg(''); setTimeout(() => {
    try {
      const fits = used.map((r) => fitRun(d, r)), all = together(fits), blind = blindCheck(d, used, fits), b = { in: all.in?.mid ?? null, out: all.out?.mid ?? null, sbf: all.sbf?.mid ?? null, drag: all.drag?.mid ?? null };
      setFound({ of: key, fits, all, blind, plan: highestOut(plannedRun(d)), with: highestOut(applyFound(d, b)) });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  }, 30); };
  const put = (v: { in?: number | null; out?: number | null; sbf?: number | null; drag?: number | null }, from: string) => {
    const x = applyFound(d, v);
    set({ friction: x.friction, op: x.op, well: x.well, fluids_out: x.fluids_out, planned: planOf(d, from) });
    setMsg('Put on this simulation, with the planned values kept beside it. Save it to keep them.');
  };
  const back = () => { const x = plannedRun(d); set({ friction: x.friction, op: x.op, well: x.well, fluids_out: x.fluids_out, planned: undefined }); setMsg('The planned values are back.'); };
  const canApply = now && (now.all.in || now.all.out || now.all.sbf || now.all.drag);
  const col = (f: Read, id: string, label: string, v: number, on: (n: number) => void) => <Field id={id} label={label}><select id={id} className={inputClass} value={v} onChange={(e) => on(Number(e.target.value))}>{f.t.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select></Field>;
  const change = (f: Read, m: Partial<Mapping>) => setFiles((x) => x.map((q) => (q.t.header.join('|') === f.t.header.join('|') ? { ...q, m: { ...q.m, ...m } } : q)));
  const kinds = files.filter((f, i) => files.findIndex((q) => q.t.header.join('|') === f.t.header.join('|')) === i && f.t.delim !== 'Benchmark' && f.t.delim !== 'Lineminder');
  return (
    <div className="space-y-5 text-sm">
      <p className="text-xs text-text-muted">Compare the weights of real runs with the simulation, and find the indicator’s scale, the stuffing box, the friction and the drag. Nothing changes until you apply it.</p>
      {err && <Banner tone="danger">{err}</Banner>}{msg && <Banner tone="success">{msg}</Banner>}
      {d.planned && <div className="rounded-md border border-border p-3"><p>Values from real runs are in use ({d.planned.from}). Planned: friction {d.planned.friction.wire} in and {d.planned.friction.wire_out} out, stuffing box {n0(d.planned.sbf_rih_lb)} lb.</p>{canEdit && <Button size="sm" className="mt-2" onClick={back}>Put the planned values back</Button>}</div>}
      {canEdit && <section><Head t="Winch files">Lineminder, Benchmark (2K backup, DLOG, HOISLOG), CSV or text. Several files are joined.{d.job_id ? ' The files kept on the job’s Closure are listed.' : ''}</Head>
        <div className="flex flex-wrap gap-2"><Pick label="Choose winch files" accept=".da_tdat,.dat,.txt,.csv,.tsv,.log,.prn" busy={busy === 'files'} onFiles={(f) => void add(f.map((x) => ({ name: x.name, get: () => x.arrayBuffer() })))} />
          {kept.map((f) => <Button key={f.id} size="sm" onClick={() => void add([{ name: f.file_name, get: async () => { const r = await apiRaw(`/attachments/job/${d.job_id}/${f.id}`); if (!r.ok) throw new Error('The file could not be read'); return r.arrayBuffer(); } }])}>{f.file_name}</Button>)}</div></section>}
      {files.length > 0 && read && <section className="space-y-3 rounded-md border border-border p-3" aria-label="Files to add">
        <ul className="space-y-1">{files.map((f) => <li key={f.name} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate"><b>{f.name}</b> <span className="text-xs text-text-muted">{f.t.delim === 'Benchmark' || f.t.delim === 'Lineminder' ? `${f.t.delim}, ` : ''}{n0(f.t.data.length)} rows</span></span><Button size="sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((q) => q !== f))}><Trash2 aria-hidden className="size-3.5" /></Button></li>)}</ul>
        {kinds.map((f, i) => <div key={f.name} className="grid grid-cols-2 gap-3 sm:grid-cols-4">{col(f, `fd-d${i}`, 'Depth', f.m.depth, (depth) => change(f, { depth }))}
          <Field id={`fd-du${i}`} label="Depth unit"><select id={`fd-du${i}`} className={inputClass} value={f.m.depthUnit} onChange={(e) => change(f, { depthUnit: e.target.value as Mapping['depthUnit'] })}>{Object.keys(UNIT_DEPTH).map((u) => <option key={u}>{u}</option>)}</select></Field>
          {col(f, `fd-t${i}`, 'Weight', f.m.tension, (tension) => change(f, { tension }))}
          <Field id={`fd-tu${i}`} label="Weight unit"><select id={`fd-tu${i}`} className={inputClass} value={f.m.tensionUnit} onChange={(e) => change(f, { tensionUnit: e.target.value as Mapping['tensionUnit'] })}>{Object.keys(UNIT_TENSION).map((u) => <option key={u}>{u}</option>)}</select></Field></div>)}
        {read.bad.length > 0 ? <Banner tone="warning">{read.bad.join('. ')}.</Banner> : read.runs.length === 0 ? <Banner tone="warning">No run from surface to 500 ft or more and back was found in {n0(read.S.length)} readings.</Banner> : <>
          <fieldset><legend className="mb-1 text-xs font-semibold">Runs found</legend><div className="flex flex-wrap gap-x-4 gap-y-1">{read.runs.map((r, i) => <label key={i} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!off.has(i)} onChange={() => setOff((x) => { const y = new Set(x); if (!y.delete(i)) y.add(i); return y; })} />Run {r.n}, to {n0(r.maxD)} ft{r.partial ? ' (part)' : ''}</label>)}</div></fieldset>
          <div><Head t="Pump log (if pumping)">The rate and pressure against time, one file for each pump or their total. It is needed for the friction in and the drag while pumping down.</Head>
            <div className="flex flex-wrap items-end gap-3"><Pick label="Choose pump files" accept=".csv,.txt,.tsv,.log" onFiles={(f) => void addPump(f)} />
              {pumps.map((p) => <Button key={p.name} size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => setPumps((x) => x.filter((q) => q !== p))}>{p.name}<Trash2 aria-hidden className="size-3.5" /></Button>)}
              {pumps.length > 0 && <div className="w-44"><Field id="fd-sh" label="Add to the pump’s clock (min)"><NumCell id="fd-sh" label="Add to the pump’s clock" className={inputClass} disabled={false} value={shift} onSave={(v) => setShift(v ?? 0)} /></Field></div>}
              {pump && <span className={cx('text-xs', pump.minutes ? 'text-text-muted' : 'text-danger')}>{pump.minutes ? `${n0(pump.minutes)} min of it fall on the winch log` : 'None of it falls on the winch log: check the clock and the date'}</span>}</div></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-text-muted">{n0(read.S.length)} readings</span><span className="flex-1" /><Button variant="ghost" size="sm" onClick={() => { setFiles([]); setPumps([]); }}>Cancel</Button><Button variant="primary" size="sm" disabled={off.size >= read.runs.length} onClick={use}>Add these runs</Button></div></>}
      </section>}
      {real.length > 0 ? <section><Head t="Runs">One point each 100 ft and way, from the steady readings. Jarring and stops are left out.</Head>
        <ul className="mb-3 space-y-1">{real.map((r, i) => <li key={`${r.name}${i}`} className="flex items-center gap-2"><label className="inline-flex min-w-0 flex-1 items-center gap-1.5"><input type="checkbox" disabled={!canEdit} checked={!r.off} onChange={() => set({ real: real.map((x, k) => (k === i ? { ...x, off: !x.off } : x)) })} /><span className="min-w-0 truncate">{r.name}</span></label><span className="text-xs whitespace-nowrap text-text-muted">{r.points.length} points{r.points.some((p) => p.bpm !== undefined) ? ', pump log' : ''}</span>{canEdit && <Button size="sm" variant="ghost" aria-label={`Take off ${r.name}`} onClick={() => set({ real: real.length > 1 ? real.filter((_, k) => k !== i) : undefined })}><Trash2 aria-hidden className="size-3.5" /></Button>}</li>)}</ul>
        <Button variant="primary" loading={busy === 'fit'} disabled={!used.length} onClick={doFit}>Compare and find the values</Button></section> : <p className="text-text-muted">No runs yet.</p>}
      {now && <div className="space-y-4" role="status">
        {fieldAdvice(now.all, now.blind).map((t) => <Banner key={t} tone="warning">{t}.</Banner>)}
        <section><Head t="What each run gave">Straight hole first: the scale, zero and stuffing box. Then the friction, with those taken out.</Head>
          <Grid label="What each run gave" min="58rem" heads={['Run', 'Straight hole off, lb', 'After', 'Indicator scale', 'Zero lb', 'Stuffing box lb', 'Friction in', 'Friction out', 'Drag']} rows={[[<b key="t">Together</b>, '', '', range(now.all.scale, 3), range(now.all.zero, 0), range(now.all.sbf, 0), range(now.all.in, 3), range(now.all.out, 3), range(now.all.drag, 2)], ...now.fits.map((f) => {
            const s = f.straight, mu = (q: RunFit['in']) => (q ? q.atEdge ? <span key="e" className="text-danger">at the limit</span> : <b key="m">{q.mu.toFixed(3)}</b> : '—');
            return [f.name, n0(s?.rmsNow), n0(s?.rmsFit), s ? (s.scaled ? <span key="s" className={cx(!s.ok && 'text-danger')}>{s.scale.toFixed(3)}</span> : 'taken as 1') : '—', sign(s?.zero), n0(s?.sbf), mu(f.in), mu(f.out), f.drag ? (f.drag.atEdge ? 'at the limit' : f.drag.factor.toFixed(2)) : '—'];
          })]} />
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-text-muted">{[...new Set(now.fits.flatMap((f) => f.notes.map((t) => (now.fits.length > 1 && now.fits.some((g) => !g.notes.includes(t)) ? `${f.name}: ${t}` : t))))].map((t) => <li key={t}>{t}.</li>)}<li>A friction is searched from 0 to {FIT_MAX}. One at the limit is not used.</li></ul></section>
        <section><Head t="Read less predicted, lb">By part of the well, as the simulation stands and after what was found.</Head>
          <Grid label="Read less predicted" heads={['Run and part', 'ft', 'In, now', 'Out, now', 'In, after', 'Out, after']} rows={now.fits.flatMap((f) => f.zones.map((z) => [now.fits.length > 1 ? `${f.name}: ${z.label}` : z.label, `${n0(z.from)} to ${n0(z.to)}`, sign(z.inNow), sign(z.outNow), sign(z.inFit), sign(z.outFit)]))} /></section>
        {now.blind.length > 0 && <section><Head t="Each run predicted from the others, pulling out">What these values are worth on a run they have not seen.</Head>
          <Grid label="Each run predicted from the others" heads={['Run', 'Off as planned, lb', 'Off as found', 'Highest read', 'Highest planned', 'Highest found']} rows={now.blind.map((b) => [b.name, n0(b.rmsPlan), n0(b.rmsFound), n0(b.read), n0(b.plan), <span key="f" className={cx(b.found < b.read && 'font-bold text-danger')}>{n0(b.found)}</span>])} /></section>}
        {canEdit && canApply && <section className="rounded-md border border-border p-3"><Head t="Put it on this simulation">Friction, stuffing box and drag only. The indicator’s scale and zero are not part of a simulation.</Head>
          <p className="mb-2">Highest weight pulling out: planned <b className="font-mono">{n0(now.plan)} lb</b>, with these <b className={cx('font-mono', now.with < now.plan * 0.99 && 'text-warning')}>{n0(now.with)} lb</b>.{now.with < now.plan * 0.99 ? ' The planned weight stays beside it: use that one for the limits.' : ''}</p>
          <Button variant="primary" size="sm" onClick={() => put({ in: now.all.in?.mid ?? null, out: now.all.out?.mid ?? null, sbf: now.all.sbf?.mid ?? null, drag: now.all.drag?.mid ?? null }, `${used.length} logged run${used.length === 1 ? '' : 's'}`)}>Apply</Button></section>}
      </div>}
      <Learned d={d} canEdit={canEdit} runId={runId} dirty={dirty} country={country} fits={now?.fits ?? null} onPut={put} />
    </div>
  );
}

/** What real runs of other jobs gave, for this line, unit and field. */
function Learned({ d, canEdit, runId, dirty, country, fits, onPut }: { d: RunData; canEdit: boolean; runId: string; dirty: boolean; country: string; fits: RunFit[] | null; onPut: (v: { in?: number | null; out?: number | null; sbf?: number | null; drag?: number | null }, from: string) => void }) {
  const qc = useQueryClient(), key = ['run-learned', country], q = useQuery({ queryKey: key, queryFn: () => api<{ rows: LearnedRow[] }>(`/run-predictor/learned?country=${encodeURIComponent(country)}`) });
  const def = useQuery({ queryKey: ['run-defaults', country], queryFn: () => api<{ defaults: RunDefaults | null; canSet: boolean }>(`/run-predictor/defaults?country=${encodeURIComponent(country)}`) });
  const [msg, setMsg] = useState(''), [all, setAll] = useState(false), [ask, setAsk] = useState('');
  const runs = fits ? toLearn(fits, dragOf(d)) : [], rows = q.data?.rows ?? [], mine = rows.find((r) => r.run_id === runId), groups = learnedFor(rows, d);
  const keep = useMutation({ mutationFn: () => api('/run-predictor/learned', { method: 'POST', json: { run_id: runId, runs } }), onSuccess: () => { setMsg('Kept.'); void qc.invalidateQueries({ queryKey: key }); } });
  const del = useMutation({ mutationFn: (id: string) => api(`/run-predictor/learned/${id}`, { method: 'DELETE' }), onSuccess: () => { setMsg('Deleted.'); void qc.invalidateQueries({ queryKey: key }); } });
  const toDefault = useMutation({
    mutationFn: (g: (typeof groups)[number]) => { const b = applyDefaults(emptyRun(), def.data!.defaults ?? pickDefaults(emptyRun())), x = applyFound(b, { in: g.in?.mid ?? null, out: g.out?.mid ?? null, sbf: g.sbf?.mid ?? null }); return api('/run-predictor/defaults', { method: 'PUT', json: { country, data: pickDefaults(x) } }); },
    onSuccess: () => { setAsk(''); setMsg(`Saved as the defaults of ${country}. Simulations already made do not change.`); void qc.invalidateQueries({ queryKey: ['run-defaults', country] }); },
  });
  const fail = keep.error ?? del.error ?? toDefault.error;
  const why = dirty ? 'Save the simulation first' : !lineOf(d.wire) || !(d.facts.field.trim() || d.facts.unit_number.trim()) ? 'Fill in the line, and the field or the unit, first' : undefined;
  return (
    <section className="border-t border-border pt-4"><Head t="Learned from real runs">Kept by line, unit and field in {country}, and shown from three runs up. They change no simulation by themselves.</Head>
      {fail && <Banner tone="danger">{fail.message}</Banner>}{msg && <Banner tone="success">{msg}</Banner>}
      {canEdit && runs.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2"><Button size="sm" loading={keep.isPending} disabled={!!why} title={why} onClick={() => { setMsg(''); keep.mutate(); }}>{mine ? 'Keep again' : 'Keep'} the values of {runs.length} run{runs.length === 1 ? '' : 's'}</Button><span className="text-xs text-text-muted">{why ?? [lineOf(d.wire), d.facts.unit_number && `unit ${d.facts.unit_number}`, d.facts.field].filter(Boolean).join(' · ')}</span></div>}
      {q.isError ? <Banner tone="danger">{q.error.message}</Banner> : groups.length === 0 ? <p className="text-text-muted">{q.isPending ? 'Loading…' : 'Nothing yet for this line, unit and field.'}</p> : <ul className="space-y-2">{groups.map((g) => <li key={g.key} className="rounded-md border border-border p-3"><p className="font-semibold">{g.label} <span className="text-xs font-normal text-text-muted">{g.runs} runs in {g.wells} well{g.wells === 1 ? '' : 's'}</span></p>
        <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2 lg:grid-cols-3">{([['Friction in', range(g.in, 3)], ['Friction out', range(g.out, 3)], ['Stuffing box, lb', range(g.sbf, 0)], ['Drag while pumping', range(g.drag, 2)], ['Indicator scale', range(g.scale, 3)]] as const).map(([k, v]) => <div key={k} className="flex gap-2"><dt className="text-text-muted">{k}</dt><dd className="font-mono">{v}</dd></div>)}</dl>
        <div className="mt-2 flex flex-wrap items-center gap-2">{canEdit && (g.in || g.out || g.sbf || g.drag) && <Button size="sm" onClick={() => onPut({ in: g.in?.mid ?? null, out: g.out?.mid ?? null, sbf: g.sbf?.mid ?? null, drag: g.drag ? g.drag.mid / dragOf(d) : null }, `${g.label.replace(/^This/, 'this')}, ${g.runs} runs`)}>Put on this simulation</Button>}
          {def.data?.canSet && (g.in || g.out || g.sbf) && (ask === g.key ? <><span className="text-xs">New jobs in {country} will start with these instead of {def.data.defaults ? `${def.data.defaults.friction.wire} in, ${def.data.defaults.friction.wire_out} out` : 'the app’s 0.3 in, 0.25 out'}.</span><Button size="sm" variant="primary" loading={toDefault.isPending} onClick={() => { setMsg(''); toDefault.mutate(g); }}>Make them the defaults</Button><Button size="sm" variant="ghost" onClick={() => setAsk('')}>Cancel</Button></> : <Button size="sm" variant="ghost" onClick={() => setAsk(g.key)}>Make the country’s defaults…</Button>)}</div></li>)}</ul>}
      {rows.length > 0 && <div className="mt-2"><Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Hide' : 'See'} what is kept ({rows.length})</Button>
        {all && <ul className="mt-1 divide-y divide-border">{rows.map((r) => <li key={r.id} className="flex items-center gap-2 py-1.5"><span className="min-w-0 flex-1"><b>{r.name}</b> <span className="text-xs text-text-muted">{[r.well, r.line, r.unit && `unit ${r.unit}`, r.field, `${r.runs.length} run${r.runs.length === 1 ? '' : 's'}`, r.updated_by_name].filter(Boolean).join(' · ')}</span></span>{r.canDelete && <Button size="sm" variant="ghost" loading={del.isPending && del.variables === r.id} aria-label={`Delete the values of ${r.name}`} onClick={() => { setMsg(''); del.mutate(r.id); }}><Trash2 aria-hidden className="size-3.5" /></Button>}</li>)}</ul>}</div>}
    </section>
  );
}
