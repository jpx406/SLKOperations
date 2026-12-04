import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Copy, FileDown, FileUp, FolderOpen, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { riyadhStamp } from '../../shared/dates';
import { stringTotals, type Row } from '../../shared/diagram';
import { NO_ANSWER, cleanRun, emptyWell, isBraided, parseWireSize, predict, runSpecial, smallestBore, toTool, wireDefaults, workingLimitLb, type RunAnswer, type FieldPoint, type RunData, type RunSpecial, type RunProfileRow, type RunTool, type WellData } from '../../shared/runPredictor/runData';
import { ALL_PARTS, DEFAULT_PARTS, NOT_VALIDATED, REPORT_PARTS, SUMMARY_PARTS, emptyParts, readParts, type ReportPart } from '../../shared/runPredictor/reportParts';
import type { Level } from '../../shared/runPredictor/runStatus';
import { readRpr, writeRpr, type RprRecord } from '../../shared/runPredictor/rpr';
import { applyZcz, readZcz, writeZcz, zczMissing, type ZczRead } from '../../shared/runPredictor/zcz';
import { kgToLb, mToFt } from '../../shared/runPredictor/units';
import { ApiError, api, apiRaw, saveFile } from '../api';
import { useMe } from '../auth';
import { Dialog } from '../components/Dialog';
import { SearchSelect } from '../components/SearchSelect';
import { Banner, Button, Card, EmptyState, Field, PageTitle, Skeleton, cx, inputClass } from '../components/ui';
import { DiagramWorkspace } from './DiagramWorkspace';
import type { JobFacts } from './Diagrams';
import { DefaultsDialog, ExtraTab, MoreInputs, SensitivityTab } from './RunExtras';
import { FieldTab } from './RunField';
import { NumCell, WellForm, WellPath } from './WellData';

// Deployment Simulation (6z.78): the wire tension running in and pulling out, worked out in the page as the inputs change and
// again on the server when it is saved. It starts from a job (by DRSS) or empty.

const n0 = (n: number) => Math.round(n).toLocaleString('en-US');
const BASE = '/utilities/deployment-simulation';
const btnLink = 'inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold hover:bg-surface-3';

const MAX_ZCZ = 20 * 1024 * 1024;
const openZcz = async (f: File) => { if (f.size > MAX_ZCZ) throw new Error(`${f.name} is over 20 MB`); return readZcz(new Uint8Array(await f.arrayBuffer())); };
/** A button that picks a .zcz file. */
function ZczPick({ label, onFile, className }: { label: string; onFile: (f: File) => void; className?: string }) {
  return <label className={cx(btnLink, 'cursor-pointer focus-within:outline-2 focus-within:outline-focus', className)}><FileUp aria-hidden className="size-3.5" />{label}<input type="file" accept=".zcz" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} /></label>;
}
/** What was read from the file and what was not, before it is used. */
function ZczDialog({ file, r, onUse, onClose, use, busy, error, warn }: { file: string; r: ZczRead; onUse: () => void; onClose: () => void; use: string; busy?: boolean; error?: string; warn?: string }) {
  return (
    <Dialog title={`Import ${file}`} onClose={onClose}><div className="space-y-3 text-sm">
      {error && <Banner tone="danger">{error}</Banner>}
      <p><b>{r.part.name || 'No name'}</b></p>
      <ul className="list-disc space-y-0.5 pl-5">{r.found.map((x) => <li key={x}>{x}</li>)}</ul>
      {r.notes.length > 0 && <div><p className="mb-1 font-semibold">To check</p><ul className="list-disc space-y-0.5 pl-5 text-text-muted">{r.notes.map((x) => <li key={x}>{x}.</li>)}</ul></div>}
      {warn && <p className="text-text-muted">{warn}</p>}
      <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={onUse}>{use}</Button></div>
    </div></Dialog>
  );
}

interface RunListRow { id: string; name: string; job_id: string | null; well: string | null; drss_no: string | null; max_pooh_lb: number | null; max_pooh_pct: number | null; dangers: number; updated_at: string; updated_by_name: string; canDelete: boolean }
interface JobHit { id: string; drss_no: string | null; ticket_no: string | null; well: string | null; rig: string | null; start_date: string | null }

export function RunList() {
  const qc = useQueryClient(), navigate = useNavigate();
  const q = useQuery({ queryKey: ['run-predictions'], queryFn: () => api<{ runs: RunListRow[]; canEdit: boolean }>('/run-predictor') });
  const [starting, setStarting] = useState(false), [zcz, setZcz] = useState<{ file: string; r: ZczRead } | null>(null), [deleting, setDeleting] = useState<RunListRow | null>(null), [error, setError] = useState('');
  const dup = useMutation({ mutationFn: (id: string) => api(`/run-predictor/${id}/duplicate`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['run-predictions'] }), onError: (e: ApiError) => setError(e.message) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/run-predictor/${id}`, { method: 'DELETE' }), onSuccess: () => { setDeleting(null); qc.invalidateQueries({ queryKey: ['run-predictions'] }); }, onError: (e: ApiError) => setError(e.message) });
  const bring = useMutation({ mutationFn: (z: { file: string; r: ZczRead }) => api<{ id: string }>('/run-predictor', { method: 'POST', json: { name: z.r.part.name, imported: z.r.part, file: z.file } }), onSuccess: (x) => { qc.invalidateQueries({ queryKey: ['run-predictions'] }); navigate(`${BASE}/${x.id}`); } });
  const pick = async (f: File) => { setError(''); bring.reset(); try { setZcz({ file: f.name, r: await openZcz(f) }); } catch (e) { setError((e as Error).message); } };
  return (
    <section aria-labelledby="rp-title">
      <PageTitle><span id="rp-title">Deployment Simulation</span></PageTitle>
      <p className="-mt-3 mb-4 text-sm text-text-muted">The wire tension running in and pulling out, before the run. {NOT_VALIDATED}</p>
      {error && <div className="mb-3"><Banner tone="danger">{error}</Banner></div>}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {q.data?.canEdit && <><Button variant="primary" onClick={() => setStarting(true)}><Plus aria-hidden className="size-4" />New simulation</Button><ZczPick label="Import Cerberus .zcz" onFile={(f) => void pick(f)} className="h-(--layout-control-md)" /></>}
        <Link to={`${BASE}/manual`} className={cx(btnLink, 'h-(--layout-control-md)')}><BookOpen aria-hidden className="size-3.5" />Manual</Link>
      </div>
      {q.isPending ? <Skeleton className="h-40" /> : q.isError ? <Banner tone="danger">{q.error.message}</Banner> : !q.data.runs.length ? <EmptyState title="No simulations yet">Start one from a job or empty.</EmptyState> : (
        <Card className="overflow-x-auto p-0"><table className="w-full min-w-[46rem] text-sm">
          <thead><tr className="border-b border-border">{['Simulation', 'Well', 'DRSS', 'Pulling out', 'Last saved', ''].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left font-mono text-label font-semibold uppercase text-text-muted">{h}</th>)}</tr></thead>
          <tbody>{q.data.runs.map((r) => <tr key={r.id} className="border-b border-border last:border-0 hover:bg-surface-2">
            <td className="px-3 py-2 font-semibold"><Link className="hover:underline" to={`${BASE}/${r.id}`}>{r.name}</Link></td><td className="px-3 py-2">{r.well || '—'}</td><td className="px-3 py-2 font-mono text-xs">{r.drss_no || '—'}</td>
            <td className="px-3 py-2">{r.max_pooh_lb === null ? <span className="text-text-subtle">Not complete</span> : <><span className="font-mono">{n0(r.max_pooh_lb)} lb · {Math.round(r.max_pooh_pct ?? 0)} %</span>{r.dangers > 0 && <span className="ml-2 font-semibold text-danger">{r.dangers} stop</span>}</>}</td>
            <td className="px-3 py-2 text-text-muted">{riyadhStamp(r.updated_at)} · {r.updated_by_name}</td>
            <td className="px-3 py-2"><div className="flex justify-end gap-1"><Link to={`${BASE}/${r.id}`} className="inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-sm px-2 text-xs font-semibold hover:bg-surface-3"><FolderOpen aria-hidden className="size-3.5" />Open</Link>
              {q.data.canEdit && <Button size="sm" variant="ghost" aria-label={`Duplicate ${r.name}`} onClick={() => dup.mutate(r.id)}><Copy aria-hidden className="size-3.5" /></Button>}
              {r.canDelete && <Button size="sm" variant="ghost" className="text-danger" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}><Trash2 aria-hidden className="size-3.5" /></Button>}</div></td>
          </tr>)}</tbody></table></Card>)}
      {zcz && <ZczDialog file={zcz.file} r={zcz.r} use="Make the simulation" busy={bring.isPending} error={bring.error?.message} onUse={() => bring.mutate(zcz)} onClose={() => setZcz(null)} />}
      {starting && <StartDialog onClose={() => setStarting(false)} onStarted={(id) => { qc.invalidateQueries({ queryKey: ['run-predictions'] }); navigate(`${BASE}/${id}`); }} />}
      {deleting && <Dialog title={`Delete “${deleting.name}”?`} onClose={() => setDeleting(null)}><p className="mb-4 text-sm">The simulation is deleted for everyone. This cannot be undone.</p>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDeleting(null)}>Keep it</Button><Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting.id)}>Delete</Button></div></Dialog>}
    </section>
  );
}

/** Asks first: link it to a job (DRSS number), or not. */
function StartDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (id: string) => void }) {
  const { data: me } = useMe();
  const seesJobs = !!me?.menus.jobs?.view;
  const [linked, setLinked] = useState(seesJobs), [find, setFind] = useState(''), [job, setJob] = useState<JobHit | null>(null), [run, setRun] = useState<number | null>(null), [name, setName] = useState(''), [error, setError] = useState('');
  const term = useDeferredValue(find.trim());
  const hits = useQuery({ queryKey: ['run-jobs', term], queryFn: () => api<JobHit[]>(`/run-predictor/jobs?q=${encodeURIComponent(term)}`), enabled: linked && !job });
  const from = useQuery({ queryKey: ['run-from', job?.id], queryFn: () => api<{ data: RunData; runs: number[] }>(`/run-predictor/from-job/${job!.id}`), enabled: !!job });
  const start = useMutation({ mutationFn: () => api<{ id: string }>('/run-predictor', { method: 'POST', json: { name, ...(linked && job ? { job_id: job.id, run: run ?? from.data?.runs[0] ?? null } : {}) } }), onSuccess: (r) => onStarted(r.id), onError: (e: ApiError) => setError(e.message) });
  const d = from.data?.data;
  return (
    <Dialog title="New simulation" onClose={onClose} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
        {error && <Banner tone="danger">{error}</Banner>}
        <fieldset><legend className="mb-1 text-sm font-semibold">Link it to a job?</legend>
          <label className={cx('mr-5 inline-flex items-center gap-1.5 text-sm', !seesJobs && 'opacity-50')}><input type="radio" name="rp-link" disabled={!seesJobs} checked={linked} onChange={() => setLinked(true)} />Yes, by DRSS number</label>
          <label className="inline-flex items-center gap-1.5 text-sm"><input type="radio" name="rp-link" checked={!linked} onChange={() => { setLinked(false); setJob(null); }} />No, start empty</label>
        </fieldset>
        {linked && !job && <>
          <Field id="rp-find" label="DRSS number" hint="Or the ticket or the well"><input id="rp-find" className={inputClass} value={find} autoFocus onChange={(e) => setFind(e.target.value)} /></Field>
          <ul className="max-h-60 divide-y divide-border overflow-auto rounded-md border border-border" aria-label="Jobs">
            {(hits.data ?? []).map((j) => <li key={j.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => { setJob(j); setRun(null); }}><span className="font-mono font-semibold">{j.drss_no || 'No DRSS'}</span> · {j.well || 'No well'}{j.rig ? ` · ${j.rig}` : ''} <span className="text-xs text-text-subtle">{[j.ticket_no && `ticket ${j.ticket_no}`, j.start_date].filter(Boolean).join(' · ')}</span></button></li>)}
            {hits.data?.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No job matches.</li>}
          </ul></>}
        {job && <div className="rounded-md border border-border p-3 text-sm">
          <div className="flex items-center gap-2"><span><b className="font-mono">{job.drss_no || 'No DRSS'}</b> · {job.well || 'No well'}</span><span className="flex-1" /><Button size="sm" variant="ghost" type="button" onClick={() => setJob(null)}>Change</Button></div>
          {from.isPending ? <Skeleton className="mt-2 h-16" /> : from.isError ? <Banner tone="danger">{from.error.message}</Banner> : d && <>
            {from.data!.runs.length > 1 && <div className="my-2 max-w-40"><Field id="rp-run" label="Tool string of run"><select id="rp-run" className={inputClass} value={run ?? from.data!.runs[0]} onChange={(e) => setRun(Number(e.target.value))}>{from.data!.runs.map((x) => <option key={x} value={x}>Run {x}</option>)}</select></Field></div>}
            <ul className="mt-2 space-y-0.5 text-xs text-text-muted">
              <li>{d.well_id ? `Survey: ${d.well.survey.length} stations from Well Data` : d.well.survey.length ? 'No survey on file: a rough path from the job. You can add the survey on Preparation first' : 'No survey and no target depth on the job'}</li>
              <li>{d.tools.length ? `BHA: ${from.data!.runs.length ? `tool string diagram, run ${run ?? from.data!.runs[0]}` : `${d.tools.length} parts from Preparation`}` : 'No tool string on the job yet'}</li>
              <li>{d.wire.serial ? `Wire: ${d.wire.serial}${d.wire.dia_in ? ` ${d.wire.dia_in} in` : ''}${d.wire.mbl_lb ? `, MBL ${n0(d.wire.mbl_lb)} lb` : ', no MBL'}` : 'No wire on the job yet'}</li>
              <li>SIWHP {d.op.siwhp_psi ?? 'not filled in'}{d.op.siwhp_psi !== null ? ' psi' : ''} · target depth {d.op.max_depth_ft ? `${n0(d.op.max_depth_ft)} ft` : 'not filled in'}</li>
            </ul></>}
        </div>}
        <Field id="rp-name" label="Name" hint="Blank: the well, DRSS and run"><input id="rp-name" className={inputClass} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={linked && (!job || !d)} loading={start.isPending}>Start</Button></div>
      </form>
    </Dialog>
  );
}

// ---- one simulation

interface RunReply { id: string; name: string; country: string; job_id: string | null; data: RunData; updated_at: string; canEdit: boolean }
export function RunEditor() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['run-prediction', id], queryFn: () => api<RunReply>(`/run-predictor/${id}`), gcTime: 0, refetchOnWindowFocus: false });
  if (q.isPending) return <Skeleton className="h-[60vh]" />;
  if (q.isError) return <Banner tone="danger" action={<Link className="underline" to={BASE}>Back to the simulations</Link>}>{q.error.message}</Banner>;
  return <Editor key={q.data.updated_at} run={q.data} />;
}

type Tab = 'tension' | 'head' | 'stretch' | 'checks' | 'notes' | 'extra' | 'sens' | 'field' | 'path' | 'table';
const TABS: [Tab, string][] = [['tension', 'Tension'], ['head', 'Cable head'], ['stretch', 'Stretch'], ['checks', 'Checks'], ['notes', 'Winch notes'], ['extra', 'Jars and limits'], ['sens', 'Sensitivity'], ['field', 'Real weights'], ['path', 'Well path'], ['table', 'Table']];

/** The view stays the same when the simulation is saved (the editor starts again then). */
const lastTab: { id: string; tab: Tab } = { id: '', tab: 'tension' };
function Editor({ run }: { run: RunReply }) {
  const qc = useQueryClient();
  const setTab = (t: Tab) => { lastTab.id = run.id; lastTab.tab = t; setTabNow(t); };
  const [d, setD] = useState(run.data), [name, setName] = useState(run.name), [tab, setTabNow] = useState<Tab>(lastTab.id === run.id ? lastTab.tab : 'tension'), [open, setOpen] = useState<'' | 'well' | 'job' | 'report' | 'profile' | 'more' | 'defaults'>('');
  const [view, setView] = useState<'run' | 'string'>('run'), [metric, setMetric] = useState(false), [ref, setRef] = useState<{ name: string; rows: RprRecord[] } | null>(null), [special, setSpecial] = useState<{ for: RunData; s: RunSpecial } | null>(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [zcz, setZcz] = useState<{ file: string; r: ZczRead } | null>(null);
  const { data: me } = useMe();
  const canEdit = run.canEdit, set = (p: Partial<RunData>) => { setMsg(null); setD((x) => ({ ...x, ...p })); };
  const shown = useDeferredValue(d);
  const a: RunAnswer = useMemo(() => { try { const c = cleanRun(shown); return 'error' in c ? { missing: [c.error], ...NO_ANSWER } : predict(c.data); } catch (e) { return { missing: [`It could not be worked out: ${(e as Error).message}`], ...NO_ANSWER }; } }, [shown]);
  const dirty = d !== run.data || name !== run.name, stale = shown !== d;
  const save = useMutation({ mutationFn: () => api(`/run-predictor/${run.id}`, { method: 'PUT', json: { name, data: d, updated_at: run.updated_at } }), onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['run-prediction', run.id] }); await qc.invalidateQueries({ queryKey: ['run-predictions'] }); }, onError: (e: Error) => setMsg({ ok: false, t: e.message }) });
  const reload = useMutation({
    mutationFn: () => api<{ data: RunData }>(`/run-predictor/from-job/${run.job_id}${d.run_no ? `?run=${d.run_no}` : ''}`),
    onSuccess: (r) => { set({ ...r.data, op: { ...d.op, siwhp_psi: r.data.op.siwhp_psi, max_depth_ft: r.data.op.max_depth_ft, temp_bottom_f: r.data.op.temp_bottom_f ?? d.op.temp_bottom_f, temp_surface_f: d.op.temp_surface_f ?? r.data.op.temp_surface_f }, friction: d.friction, wire: r.data.wire.serial === d.wire.serial ? d.wire : r.data.wire, facts: { ...r.data.facts, prepared_by: d.facts.prepared_by, comments: d.facts.comments } }); setMsg({ ok: true, t: 'Filled in again from the job. Save to keep it.' }); },
    onError: (e: Error) => setMsg({ ok: false, t: e.message }),
  });
  // every run in use, thinned so the chart stays quick
  const points = useMemo(() => { const v = (d.real ?? []).flatMap((r) => (r.off ? [] : r.points)), e = Math.ceil(v.length / 1200); return v.filter((_, i) => i % e === 0); }, [d.real]);
  const k = a.kpis, sp = special && special.for === d ? special.s : null;
  const fileName = (ext: string) => `${(name || 'run').replace(/[\\/:*?"<>|]/g, '-')}.${ext}`;
  const makeRpr = async () => {
    setMsg(null);
    try { await api(`/run-predictor/${run.id}/exported`, { method: 'POST' }); saveFile(fileName('rpr'), writeRpr(a.result!), 'application/octet-stream'); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); }
  };
  const makeZcz = async () => {
    setMsg(null);
    try {
      const z = await writeZcz(d, { name, by: d.facts.prepared_by || me?.fullName || '' });
      await api(`/run-predictor/${run.id}/exported`, { method: 'POST', json: { kind: 'zcz' } });
      saveFile(fileName('zcz'), z.bytes, 'application/octet-stream');
      setMsg({ ok: true, t: `${fileName('zcz')} made. In Cerberus use File, Import.${z.notes.length ? ` ${z.notes.join('. ')}.` : ''}` });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); }
  };
  const pickZcz = async (f: File) => { setMsg(null); try { setZcz({ file: f.name, r: await openZcz(f) }); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } };
  const makePdf = async (parts: ReportPart[]) => {
    const res = await apiRaw(`/run-predictor/${run.id}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parts }) });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `the server answered ${res.status}`);
    saveFile(fileName('pdf'), await res.blob(), 'application/pdf');
  };
  const doSpecial = () => { setBusy(true); setTimeout(() => { try { setSpecial({ for: d, s: runSpecial(d, a.result!) }); } finally { setBusy(false); } }, 30); };
  const stop = a.warnings.some((w) => w.level === 'danger');
  const totals = stringTotals(d.tools);
  const why = !a.result ? 'Fill in what is missing first' : dirty ? 'Save first' : undefined, zMiss = zczMissing(d), whyZ = why ?? (zMiss.length ? `Needs ${zMiss.join(', ')}` : undefined);
  return (
    <section aria-labelledby="re-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={BASE} className={btnLink}><ArrowLeft aria-hidden className="size-4" />Simulations</Link>
        <h1 id="re-title" className="sr-only">{name}</h1>
        <input aria-label="Name of the simulation" className={cx(inputClass, 'h-(--layout-control-sm) max-w-sm font-semibold')} disabled={!canEdit} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        {run.job_id && <Link to={`/operation/jobs/${run.job_id}/preparation`} className="text-xs text-accent-text underline">Job{d.facts.drss_no ? ` DRSS ${d.facts.drss_no}` : ''}</Link>}
        <span className="flex-1" />
        {dirty ? <span className="text-xs text-warning">Not saved</span> : <span className="text-xs text-text-subtle">Saved {riyadhStamp(run.updated_at)}</span>}
        <div role="group" aria-label="Units of the answer" className="flex rounded-md border border-border-strong p-0.5">{([false, true] as const).map((m) => <button type="button" key={String(m)} aria-pressed={metric === m} onClick={() => setMetric(m)} className={cx('h-7 rounded px-2.5 text-xs font-semibold', metric === m ? 'bg-surface-3 text-text' : 'text-text-muted')}>{m ? 'm, kgf' : 'ft, lb'}</button>)}</div>
        {run.job_id && canEdit && <Button size="sm" variant="ghost" loading={reload.isPending} onClick={() => reload.mutate()}><RefreshCw aria-hidden className="size-3.5" />From the job</Button>}
        <Link to={`${BASE}/manual`} className={btnLink}><BookOpen aria-hidden className="size-3.5" />Manual</Link>
        <Button size="sm" disabled={!!why} title={why} onClick={() => setOpen('report')}><FileDown aria-hidden className="size-3.5" />Report</Button>
        {canEdit && <Button size="sm" disabled={!!why} title={why} onClick={() => void makeRpr()}><FileDown aria-hidden className="size-3.5" />.rpr</Button>}
        {canEdit && <Button size="sm" disabled={!!whyZ} title={whyZ ?? 'The job as a Cerberus file'} onClick={() => void makeZcz()}><FileDown aria-hidden className="size-3.5" />.zcz</Button>}
        {canEdit && <ZczPick label="Import .zcz" onFile={(f) => void pickZcz(f)} />}
        {canEdit && <Button size="sm" variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => { setMsg(null); save.mutate(); }}>Save</Button>}
      </div>
      {msg && <Banner tone={msg.ok ? 'success' : 'danger'}>{msg.t}</Banner>}
      {zcz && <ZczDialog file={zcz.file} r={zcz.r} use="Use it here" warn="It replaces what it holds on this simulation: well, line, tool string and conditions. Nothing is kept until you save." onClose={() => setZcz(null)}
        onUse={() => { const next = applyZcz(d, zcz.r.part, zcz.file), c = cleanRun(next); setZcz(null); if ('error' in c) { setMsg({ ok: false, t: c.error }); return; } setD(c.data); setMsg({ ok: true, t: `Filled in from ${zcz.file}. Save to keep it.` }); }} />}
      {view === 'string' ? <>
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => setView('run')}><ArrowLeft aria-hidden className="size-3.5" />Back to the simulation</Button><h2 className="text-sm font-semibold">Tool string</h2>{k && <span className="text-xs text-text-muted">Pulling out {n0(k.max_pooh_lb)} lb, {Math.round(k.max_pooh_pct)} % of the working limit</span>}{stop && <span className="text-xs font-bold text-danger">Stop: see the simulation</span>}</div>
        <StringView d={d} set={set} canEdit={canEdit} runId={run.id} />
      </> : <>
      <Banner tone="info">{NOT_VALIDATED}</Banner>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_29rem]">
        <div className="min-w-0 space-y-4" aria-busy={stale}>
          {a.missing.length > 0 && <Banner tone="warning">Still needed: {a.missing.join('; ')}.</Banner>}
          {a.warnings.length > 0 && <ul className="space-y-1.5" aria-label="Warnings">{a.warnings.map((w) => <li key={w.text}><Banner tone={w.level === 'danger' ? 'danger' : 'warning'}><b>{w.level === 'danger' ? 'Stop: ' : 'Check: '}</b>{w.text}.</Banner></li>)}</ul>}
          {a.status && <p className="flex items-center gap-2 text-sm font-semibold"><Dot level={a.status.overall} />{a.status.line}</p>}
          {k && <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Kpi label="Highest pull, pulling out" v={k.max_pooh_lb} m={metric} bad={k.max_pooh_pct > 100} note={`${Math.round(k.max_pooh_pct)} % of the working limit${a.planned_lb === undefined ? '' : ` · planned ${n0(metric ? a.planned_lb * 0.45359237 : a.planned_lb)}`}`} />
            <Kpi label="At depth, running in" v={k.td_rih_lb} m={metric} bad={k.td_rih_lb <= 0} note={`Out ${n0(metric ? k.td_pooh_lb * 0.45359237 : k.td_pooh_lb)} ${metric ? 'kgf' : 'lb'}`} />
            <Kpi label="Lowest, running in" v={k.min_rih_lb} m={metric} bad={k.min_rih_lb <= 0} note={k.no_go_to_ft === null ? 'Runs in all the way' : 'Does not run in on its own'} />
            <Kpi label="Working limit" v={k.limit_lb} m={metric} note={`${d.wire.limit_pct} % of MBL`} />
          </dl>}
          {k && a.result && <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="Views" className="flex flex-wrap gap-1">{TABS.map(([t, l]) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('h-8 rounded-md px-3 text-xs font-semibold', tab === t ? 'bg-surface-3 text-text' : 'text-text-muted hover:bg-surface-2')}>{l}</button>)}</div>
              <span className="flex-1" />
              {tab === 'tension' && <label className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-text-muted focus-within:outline-2 focus-within:outline-focus hover:bg-surface-2"><FileUp aria-hidden className="size-3.5" />Compare a .rpr<input type="file" accept=".rpr" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setRef({ name: f.name, rows: readRpr(await f.arrayBuffer()).rows }); } catch { setMsg({ ok: false, t: `${f.name} is not an .rpr file` }); } }} /></label>}
              {tab === 'tension' && ref && <Button size="sm" variant="ghost" onClick={() => setRef(null)}>Remove {ref.name}</Button>}
            </div>
            {tab === 'path' ? <WellPath survey={d.well.survey} /> : tab === 'checks' ? <Checks a={a} /> : tab === 'extra' ? <ExtraTab d={shown} a={a} set={set} canEdit={canEdit} /> : tab === 'sens' ? <SensitivityTab d={d} set={set} canEdit={canEdit} /> : tab === 'field' ? <FieldTab d={d} set={set} canEdit={canEdit} runId={run.id} dirty={dirty} country={run.country} /> : tab === 'notes' ? <WinchNotes a={a} metric={metric} name={fileName('csv').replace('.csv', ' winch notes.csv')} /> : tab === 'table' ? <ResultTable a={a} metric={metric} name={fileName('csv')} /> : <DepthChart kind={tab} a={a} metric={metric} reference={tab === 'tension' ? ref : null} wp={d.op.wp_low_lb} field={points} />}
          </Card>}
          {k && <Card className="p-4 text-sm"><h2 className="label-caps mb-2 text-text-muted">Assumed</h2><ul className="list-disc space-y-0.5 pl-5 text-text-muted">{a.notes.map((t) => <li key={t}>{t}</li>)}</ul>
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3"><Button size="sm" loading={busy} onClick={doSpecial}>Least string weight and weak point</Button>
              {sp && <span role="status">{sp.min_string_lb === null ? 'No string weight up to ten times this one runs in.' : <>Least string to run in: <b className="font-mono">{n0(sp.min_string_lb)} lb</b> (now {n0(sp.string_lb)} lb).</>} {sp.wp_ok ? <>Weak point: <b className="font-mono">{n0(sp.wp_min_lb)} to {n0(sp.wp_max_lb)} lb</b> at the cable head.</> : 'No weak point fits: the pull at the head leaves no room below the working limit.'}</span>}</div></Card>}
          {stop && <p className="sr-only" role="alert">This simulation has stop warnings.</p>}
        </div>

        <div className="space-y-4">
          <Group title="Well" aside={<Button size="sm" variant="ghost" onClick={() => setOpen('well')}>{canEdit ? 'Edit' : 'See'}</Button>}>
            <p className="text-sm">{d.well.survey.length > 1 ? `${d.well.survey.length} stations to ${n0(d.well.survey[d.well.survey.length - 1].md_ft)} ft` : 'No survey'} · {d.well.geometry.length} casing rows · {d.well.fluids.length || 'no'} fluids</p>
            {d.well_source && <p className="mt-1 text-xs text-warning">{d.well_source}.</p>}
            {canEdit && <WellPick onPick={(id, well, nm, field) => set({ well, well_id: id, well_source: '', facts: { ...d.facts, well: nm, field: field ?? d.facts.field } })} />}
          </Group>
          <Group title="Wire">{canEdit && <WirePick d={d} set={set} />}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Num id="w-dia" label="Size" unit="in" v={d.wire.dia_in} off={!canEdit} on={(v) => set({ wire: { ...d.wire, dia_in: v } })} />
              <Num id="w-mbl" label="MBL" unit="lb" v={d.wire.mbl_lb} off={!canEdit} on={(v) => set({ wire: { ...d.wire, mbl_lb: v } })} />
              <Num id="w-pct" label="Working limit" unit="% MBL" v={d.wire.limit_pct} off={!canEdit} on={(v) => set({ wire: { ...d.wire, limit_pct: v ?? 50 } })} hint={workingLimitLb(d.wire) ? `${n0(workingLimitLb(d.wire)!)} lb` : undefined} />
              <label className="flex items-center gap-2 self-center text-xs"><input type="checkbox" disabled={!canEdit} checked={d.wire.braided} onChange={(e) => set({ wire: { ...d.wire, braided: e.target.checked } })} />Braided line</label>
              <Num id="w-wt" label="Weight in air" unit="lb/kft" v={d.wire.weight_lb_kft} off={!canEdit} on={(v) => set({ wire: { ...d.wire, weight_lb_kft: v } })} hint={d.wire.braided ? 'From the supplier' : `Blank: ${wireDefaults(d.wire).weight_lb_kft ?? '—'}`} />
              <Num id="w-st" label="Stretch" unit="ft/kft/klb" v={d.wire.stretch_ft_kft_klb} off={!canEdit} on={(v) => set({ wire: { ...d.wire, stretch_ft_kft_klb: v } })} hint={d.wire.braided ? 'From the supplier' : `Blank: ${wireDefaults(d.wire).stretch_ft_kft_klb ?? '—'}`} />
              <Num id="w-wa" label="Weight in water" unit="lb/kft" v={d.wire.water_lb_kft} off={!canEdit} on={(v) => set({ wire: { ...d.wire, water_lb_kft: v } })} hint="Blank: worked out" />
              <Num id="w-mt" label="Highest temperature" unit="°F" v={d.wire.max_temp_f} off={!canEdit} on={(v) => set({ wire: { ...d.wire, max_temp_f: v } })} />
              <Num id="w-sh" label="Smallest sheave" unit="in" v={d.wire.min_sheave_in} off={!canEdit} on={(v) => set({ wire: { ...d.wire, min_sheave_in: v } })} />
            </div></Group>
          <Group title="Tool string" aside={<Button size="sm" variant="ghost" onClick={() => setView('string')}>{canEdit ? 'Edit' : 'See'} the diagram</Button>}>
            {d.tools.length ? <><ol className="space-y-0.5 text-xs">{d.tools.map((t, i) => <li key={i} className="flex gap-2"><span className="w-4 text-right text-text-subtle">{i + 1}</span><span className="min-w-0 flex-1 truncate">{t.name}</span><span className={cx('font-mono', (t.weight_lb === null || !t.length_ft) && 'font-bold text-warning')}>{t.length_ft ?? '—'} ft · {t.weight_lb ?? '—'} lb</span></li>)}</ol>
              <p className="mt-2 text-xs text-text-muted">{totals.length_ft.toFixed(1)} ft · {(totals.weight_lb ?? 0).toFixed(1)} lb · largest OD {totals.max_od_in ?? '—'} in</p></> : <p className="text-sm text-text-muted">No tool string yet.</p>}
          </Group>
          <Group title="Operation" aside={<span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setOpen('defaults')}>Defaults</Button><Button size="sm" variant="ghost" onClick={() => setOpen('more')}>More inputs</Button></span>}><div className="grid grid-cols-2 gap-3">
            <Num id="o-wp" label="SIWHP" unit="psi" v={d.op.siwhp_psi} off={!canEdit} on={(v) => set({ op: { ...d.op, siwhp_psi: v } })} hint="0 when there is none" />
            <Num id="o-dep" label="Depth" unit="ft" v={d.op.max_depth_ft} off={!canEdit} on={(v) => set({ op: { ...d.op, max_depth_ft: v } })} hint="Blank: survey TD" />
            <Num id="o-sbi" label="Stuffing box, in" unit="lb" v={d.op.sbf_rih_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, sbf_rih_lb: v ?? 0 } })} />
            <Num id="o-sbo" label="Stuffing box, out" unit="lb" v={d.op.sbf_pooh_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, sbf_pooh_lb: v ?? 0 } })} />
            <Num id="o-wl" label="Weak point low" unit="lb" v={d.op.wp_low_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, wp_low_lb: v } })} />
            <Num id="o-wh" label="Weak point high" unit="lb" v={d.op.wp_high_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, wp_high_lb: v } })} />
            <Num id="o-wi" label="Winch pull" unit="lb" v={d.op.winch_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, winch_lb: v } })} hint="Blank: not checked" />
            <Num id="o-mg" label="Tension margin" unit="lb" v={d.op.tool_margin_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, tool_margin_lb: v ?? 100 } })} hint="Lowest wanted on the wire" />
          </div></Group>
          <Group title="Speed and flow" aside={<Button size="sm" variant="ghost" onClick={() => setOpen('profile')}>By depth{d.op.profile.length ? ` (${d.op.profile.length})` : ''}</Button>}>
            {d.op.profile.length > 0 && <p className="mb-2 text-xs text-warning">Rows by depth are used in place of the speed, flow, tractor and SIWHP {d.op.profile.every((r) => r.dir === 'in') ? 'on the way in' : d.op.profile.every((r) => r.dir === 'out') ? 'on the way out' : 'here'}.</p>}
            <div className="grid grid-cols-2 gap-3">
              <Num id="s-in" label="Speed, in" unit="ft/min" v={d.op.speed_rih_fpm} off={!canEdit} on={(v) => set({ op: { ...d.op, speed_rih_fpm: v ?? 0 } })} />
              <Num id="s-out" label="Speed, out" unit="ft/min" v={d.op.speed_pooh_fpm} off={!canEdit} on={(v) => set({ op: { ...d.op, speed_pooh_fpm: v ?? 0 } })} />
              <Num id="s-qi" label="Flow, in" unit="bpm" v={d.op.rate_rih_bpm} off={!canEdit} on={(v) => set({ op: { ...d.op, rate_rih_bpm: v ?? 0 } })} hint="+ pumped down, − producing" />
              <Num id="s-qo" label="Flow, out" unit="bpm" v={d.op.rate_pooh_bpm} off={!canEdit} on={(v) => set({ op: { ...d.op, rate_pooh_bpm: v ?? 0 } })} hint="+ pumped down, − producing" />
              <Num id="s-vi" label="Fluid viscosity" unit="cp" v={d.op.visc_cp} off={!canEdit} on={(v) => set({ op: { ...d.op, visc_cp: v ?? 1 } })} />
              <Num id="s-tr" label="Tractor pull, in" unit="lb" v={d.op.tractor_lb} off={!canEdit} on={(v) => set({ op: { ...d.op, tractor_lb: v ?? 0 } })} />
              <Num id="s-ts" label="Surface temperature" unit="°F" v={d.op.temp_surface_f} off={!canEdit} on={(v) => set({ op: { ...d.op, temp_surface_f: v } })} />
              <Num id="s-tb" label="Bottom temperature" unit="°F" v={d.op.temp_bottom_f} off={!canEdit} on={(v) => set({ op: { ...d.op, temp_bottom_f: v } })} hint="At the end of the survey" />
            </div></Group>
          <Group title="Friction and band"><div className="grid grid-cols-2 gap-3">
            <Num id="f-w" label="Wire, in" v={d.friction.wire} off={!canEdit} on={(v) => set({ friction: { ...d.friction, wire: v ?? 0.3 } })} />
            <Num id="f-wo" label="Wire, out" v={d.friction.wire_out} off={!canEdit} on={(v) => set({ friction: { ...d.friction, wire_out: v ?? 0.25 } })} />
            <Num id="f-t" label="Tools, in" v={d.friction.tools} off={!canEdit} on={(v) => set({ friction: { ...d.friction, tools: v ?? 0.3 } })} />
            <Num id="f-to" label="Tools, out" v={d.friction.tools_out} off={!canEdit} on={(v) => set({ friction: { ...d.friction, tools_out: v ?? 0.25 } })} />
            <Num id="f-m" label="Friction band" unit="± %" v={d.op.mu_band_pct} off={!canEdit} on={(v) => set({ op: { ...d.op, mu_band_pct: v ?? 10 } })} />
            <Num id="f-r" label="Density band" unit="± %" v={d.op.rho_band_pct} off={!canEdit} on={(v) => set({ op: { ...d.op, rho_band_pct: v ?? 5 } })} />
          </div></Group>
          <Group title="Details" aside={<Button size="sm" variant="ghost" onClick={() => setOpen('job')}>{canEdit ? 'Edit' : 'See'}</Button>}><p className="text-sm text-text-muted">{[d.facts.well, d.facts.field, d.facts.rig, d.facts.drss_no && `DRSS ${d.facts.drss_no}`, d.run_no && `Run ${d.run_no}`].filter(Boolean).join(' · ') || 'Not filled in'}</p></Group>
        </div>
      </div>

      </>}

      {open === 'well' && <Dialog title={`Well of this simulation${d.facts.well ? `: ${d.facts.well}` : ''}`} onClose={() => setOpen('')} size="xl">
        <p className="mb-3 text-xs text-text-muted">This is the simulation’s own copy. Changing it here does not change Well Data.</p>
        <WellForm well={d.well} canEdit={canEdit} onChange={(well: WellData) => set({ well, well_source: well.survey === d.well.survey ? d.well_source : '', well_id: well.survey === d.well.survey ? d.well_id : null })} /></Dialog>}
      {open === 'more' && <MoreInputs d={d} set={set} canEdit={canEdit} onClose={() => setOpen('')} />}
      {open === 'defaults' && <DefaultsDialog d={d} set={set} canEdit={canEdit} country={run.country} onClose={() => setOpen('')} />}
      {open === 'profile' && <Dialog title="Conditions by depth" onClose={() => setOpen('')} size="xl"><ProfileForm rows={d.op.profile} canEdit={canEdit} start={d} onChange={(profile) => set({ op: { ...d.op, profile } })} /></Dialog>}
      {open === 'report' && <ReportDialog empty={emptyParts(d)} onClose={() => setOpen('')} onMake={async (parts) => { await makePdf(parts); setOpen(''); }} />}
      {open === 'job' && <Dialog title="Details" onClose={() => setOpen('')}><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {([['drss_no', 'DRSS'], ['ticket_no', 'Ticket'], ['client', 'Client'], ['well', 'Well'], ['field', 'Field'], ['rig', 'Rig'], ['unit_number', 'Unit'], ['date', 'Date'], ['prepared_by', 'Prepared by'], ['comments', 'Comments']] as const).map(([key, l]) => <Field key={key} id={`fa-${key}`} label={l}><input id={`fa-${key}`} type={key === 'date' ? 'date' : 'text'} className={inputClass} disabled={!canEdit} value={d.facts[key]} onChange={(e) => set({ facts: { ...d.facts, [key]: e.target.value } })} /></Field>)}
      </div></Dialog>}
    </section>
  );
}

/** What goes in the PDF. The choice is remembered on this device. */
const PARTS_KEY = 'slk-run-report-parts-3';
function ReportDialog({ empty, onClose, onMake }: { empty: ReportPart[]; onClose: () => void; onMake: (parts: ReportPart[]) => Promise<void> }) {
  const [on, setOn] = useState<ReportPart[]>(() => { try { return readParts(JSON.parse(localStorage.getItem(PARTS_KEY) ?? 'null')) ?? DEFAULT_PARTS; } catch { return DEFAULT_PARTS; } });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pick = (k: ReportPart, yes: boolean) => setOn(ALL_PARTS.filter((x) => (x === k ? yes : on.includes(x))));
  const make = async () => {
    setBusy(true); setError('');
    try { localStorage.setItem(PARTS_KEY, JSON.stringify(on)); } catch { /* private window: not remembered */ }
    try { await onMake(on); } catch (e) { setError(`The report could not be made: ${(e as Error).message}`); setBusy(false); }
  };
  return (
    <Dialog title="What goes in the report" onClose={onClose} size="lg">
      <div className="space-y-4">
        {error && <Banner tone="danger">{error}</Banner>}
        <div className="flex flex-wrap gap-2">{([['Summary', SUMMARY_PARTS], ['Standard', DEFAULT_PARTS], ['Everything', ALL_PARTS], ['None', []]] as [string, ReportPart[]][]).map(([l, v]) => <Button key={l} size="sm" variant="ghost" type="button" aria-pressed={v.length === on.length && v.every((x) => on.includes(x))} onClick={() => setOn([...v])}>{l}</Button>)}</div>
        <p className="rounded-md border border-border bg-surface-2 p-3 text-xs text-text-muted"><b className="text-text">Always in the report:</b> the cover, with the job details, the status, every stop and caution, what was assumed and the planning aid notice.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {[...new Set(REPORT_PARTS.map((p) => p.group))].map((g) => <fieldset key={g}><legend className="label-caps mb-1.5 text-text-muted">{g}</legend>
            {REPORT_PARTS.filter((p) => p.group === g).map((p) => <label key={p.key} className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={on.includes(p.key)} onChange={(e) => pick(p.key, e.target.checked)} />{p.label}{empty.includes(p.key) && <span className="text-xs text-text-subtle">none on this simulation</span>}</label>)}
          </fieldset>)}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2"><span className="mr-auto text-xs text-text-subtle">{on.length} of {ALL_PARTS.length} chosen</span><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="button" loading={busy} onClick={() => void make()}><FileDown aria-hidden className="size-4" />Make the PDF</Button></div>
      </div>
    </Dialog>
  );
}

const Group = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => <Card className="p-4"><div className="mb-2 flex items-center justify-between"><h2 className="label-caps text-text-muted">{title}</h2>{aside}</div>{children}</Card>;
const Num = ({ id, label, unit, v, on, off, hint }: { id: string; label: string; unit?: string; v: number | null; on: (v: number | null) => void; off: boolean; hint?: string }) => <Field id={id} label={unit ? `${label} (${unit})` : label} hint={hint}><NumCell id={id} label={label} className={inputClass} disabled={off} value={v} onSave={on} /></Field>;
const Kpi = ({ label, v, m, note, bad }: { label: string; v: number; m: boolean; note: string; bad?: boolean }) => <div className={cx('rounded-md border p-3', bad ? 'border-danger bg-danger-subtle' : 'border-border bg-surface')}><dt className="text-xs text-text-muted">{label}</dt><dd className={cx('font-mono text-lg font-bold', bad && 'text-danger')}>{n0(m ? v * 0.45359237 : v)} <span className="text-xs font-normal">{m ? 'kgf' : 'lb'}</span></dd><dd className="text-xs text-text-subtle">{note}</dd></div>;

// ---- the checks, the winch operator's notes and the conditions by depth
const DOT: Record<Level, string> = { red: 'bg-danger', yellow: 'bg-warning', green: 'bg-success', info: 'bg-surface-3', na: 'bg-transparent' };
const SAYS: Record<Level, string> = { red: 'Stop', yellow: 'Caution', green: 'Good', info: 'Information', na: 'Not worked out' };
const Dot = ({ level }: { level: Level }) => <span role="img" aria-label={SAYS[level]} title={SAYS[level]} className={cx('mt-0.5 inline-block size-3.5 shrink-0 rounded-sm border border-border-strong', DOT[level])} />;
function Checks({ a }: { a: RunAnswer }) {
  return <div className="space-y-4">{([['reach', 'Reaching depth'], ['depth', 'Working at depth'], ['tools', 'Tools'], ['wire', 'Wire'], ['weak', 'Pulling the weak point']] as const).map(([sec, t]) => <section key={sec}><h3 className="label-caps mb-1.5 text-text-muted">{t}</h3>
    <ul className="space-y-1.5 text-sm">{a.status!.checks.filter((c) => c.section === sec).map((c, i) => <li key={i} className="flex gap-2"><span className="w-9 shrink-0 font-mono text-xs leading-5 text-text-subtle">{c.code}</span><Dot level={c.level} /><span className="min-w-0">{c.text.map((x) => <span key={x} className="block">{x}</span>)}</span></li>)}</ul></section>)}</div>;
}
function WinchNotes({ a, metric, name }: { a: RunAnswer; metric: boolean; name: string }) {
  const f = (v: number | null) => (v === null ? '—' : n0(metric ? v * 0.45359237 : v)), len = (v: number) => (metric ? v * 0.3048 : v).toFixed(1), fu = metric ? 'kgf' : 'lb', du = metric ? 'm' : 'ft';
  const heads = [`Tool ${du}`, `In ${fu}`, `Out ${fu}`, 'Safe load', '70 % WP', 'WP low', 'WP high', `Stretch in ${du}`, `Stretch out ${du}`, 'Head in', 'Head out', 'Pick-up'];
  const body = a.winch.map((r) => ({ over: [r.rih, r.pooh, 0, r.sw70, r.swLo, r.swHi].map((v) => (v ?? 0) > r.sol + 0.5), v: [n0(metric ? r.depth * 0.3048 : r.depth), f(r.rih), f(r.pooh), f(r.sol), f(r.sw70), f(r.swLo), f(r.swHi), len(r.stIn), len(r.stOut), f(r.headIn), f(r.headOut), f(r.pick)] }));
  return <div><div className="mb-2 flex items-center justify-between gap-2"><p className="text-xs text-text-muted">Red with a star: over the safe operating load.</p><Button size="sm" variant="ghost" onClick={() => saveFile(name, [heads, ...body.map((b) => b.v.map((x) => x.replace(/,/g, '')))].map((r) => r.join(',')).join('\r\n'), 'text/csv')}><FileDown aria-hidden className="size-3.5" />CSV</Button></div>
    <div className="max-h-[32rem] overflow-auto rounded-md border border-border"><table className="w-full min-w-[56rem] text-xs"><thead className="sticky top-0 bg-surface-2"><tr>{heads.map((h) => <th key={h} scope="col" className="px-2 py-1.5 text-right font-mono text-label text-text-muted">{h}</th>)}</tr></thead>
      <tbody>{body.map((b, i) => <tr key={i} className="border-t border-border">{b.v.map((v, j) => { const o = j > 0 && b.over[j - 1]; return <td key={j} className={cx('px-2 py-1 text-right font-mono', o && 'font-bold text-danger')}>{o ? `*${v}` : v}</td>; })}</tr>)}</tbody></table></div></div>;
}
function ProfileForm({ rows, canEdit, start, onChange }: { rows: RunProfileRow[]; canEdit: boolean; start: RunData; onChange: (r: RunProfileRow[]) => void }) {
  const cols = [['to_ft', 'Down to (ft)'], ['speed_fpm', 'Speed (ft/min)'], ['whp_psi', 'Wellhead (psi)'], ['rate_bpm', 'Flow (bpm)'], ['tractor_lb', 'Tractor (lb)']] as const;
  const put = (i: number, p: Partial<RunProfileRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  return <div className="space-y-4"><p className="text-xs text-text-muted">For a run where the speed, the pressure or the flow change on the way, such as pumping down. Each row holds from the row above down to its depth, and the last one to the bottom. Flow: + pumped down, − producing. With no rows, the figures on the page are used.</p>
    {(['in', 'out'] as const).map((dir) => { const list = rows.map((r, i) => ({ r, i })).filter((x) => x.r.dir === dir), last = list[list.length - 1]?.r; return <section key={dir}><h3 className="mb-1.5 text-sm font-semibold">{dir === 'in' ? 'Running in' : 'Pulling out'}</h3>
      {list.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-sm"><thead><tr>{cols.map(([c, l]) => <th key={c} scope="col" className="px-1 py-1 text-left text-xs font-semibold text-text-muted">{l}</th>)}<th /></tr></thead>
        <tbody>{list.map(({ r, i }, n) => <tr key={i}>{cols.map(([c, l]) => <td key={c} className="px-1 py-1"><NumCell id={`pf-${i}-${c}`} label={`${l}, row ${n + 1}`} className={inputClass} disabled={!canEdit} value={r[c]} onSave={(v) => put(i, { [c]: v ?? 0 })} /></td>)}<td>{canEdit && <Button size="sm" variant="ghost" aria-label={`Remove row ${n + 1}`} onClick={() => onChange(rows.filter((_, k) => k !== i))}><Trash2 aria-hidden className="size-3.5" /></Button>}</td></tr>)}</tbody></table></div>}
      {canEdit && rows.length < 60 && <Button size="sm" className="mt-1" onClick={() => onChange([...rows, { ...(last ?? { speed_fpm: dir === 'in' ? start.op.speed_rih_fpm : start.op.speed_pooh_fpm, whp_psi: start.op.siwhp_psi ?? 0, rate_bpm: dir === 'in' ? start.op.rate_rih_bpm : start.op.rate_pooh_bpm, tractor_lb: dir === 'in' ? start.op.tractor_lb : 0 }), dir, to_ft: last ? last.to_ft + 1000 : start.op.max_depth_ft ?? 1000 }])}><Plus aria-hidden className="size-3.5" />Add a row</Button>}</section>; })}
  </div>;
}

function WellPick({ onPick }: { onPick: (id: string, w: WellData, name: string, field: string | null) => void }) {
  const q = useQuery({ queryKey: ['well-data'], queryFn: () => api<{ wells: { id: string; name: string; field: string | null; stations: number }[] }>('/run-predictor/wells') });
  const [err, setErr] = useState('');
  const pick = async (id: string) => { if (!id) return; setErr(''); try { const w = await api<{ name: string; field: string | null; well: WellData }>(`/run-predictor/wells/${id}`); onPick(id, w.well ?? emptyWell(), w.name, w.field); } catch (e) { setErr((e as Error).message); } };
  return <div className="mt-3"><SearchSelect ariaLabel="Take a well from Well Data" value="" onChange={(v) => void pick(v)} placeholder="Take from Well Data…" allowEmpty={false} options={(q.data?.wells ?? []).map((w) => ({ value: w.id, label: w.name, hint: `${w.field ?? ''} ${w.stations} stations` }))} />{err && <p className="mt-1 text-xs text-danger">{err}</p>}</div>;
}
function WirePick({ d, set }: { d: RunData; set: (p: Partial<RunData>) => void }) {
  const q = useQuery({ queryKey: ['run-wires'], queryFn: () => api<{ serial: string; grade: string | null; size: string | null; mbl_lb: number | null; drum_no: string | null }[]>('/run-predictor/wires'), staleTime: 60_000 });
  const list = q.data ?? [], opts = list.map((w) => ({ value: w.serial, label: w.serial, hint: [w.grade, w.size, w.drum_no && `drum ${w.drum_no}`].filter(Boolean).join(' · ') }));
  if (d.wire.serial && !list.some((w) => w.serial === d.wire.serial)) opts.unshift({ value: d.wire.serial, label: d.wire.serial, hint: d.wire.grade });
  return <SearchSelect ariaLabel="Wire from WIREGUARD" value={d.wire.serial} placeholder="Wire from WIREGUARD…" options={opts} onChange={(v) => { const w = list.find((x) => x.serial === v); set({ wire: w ? { ...d.wire, serial: w.serial, grade: w.grade ?? '', dia_in: parseWireSize(w.size), mbl_lb: w.mbl_lb, braided: isBraided(w.size), weight_lb_kft: null, stretch_ft_kft_klb: null, water_lb_kft: null, max_temp_f: null, min_sheave_in: null } : { ...d.wire, serial: '', grade: '' } }); }} />;
}

/** The tool string, in the Tool String Diagram's own editor. */
function StringView({ d, set, canEdit, runId }: { d: RunData; set: (p: Partial<RunData>) => void; canEdit: boolean; runId: string }) {
  const strings = useQuery({ queryKey: ['utilities', 'toolstring'], queryFn: () => api<{ projects: { id: string; name: string; well: string | null }[] }>('/utilities?kind=toolstring') });
  const [err, setErr] = useState(''), [taken, setTaken] = useState(0);
  const take = async (id: string) => {
    if (!id) return; setErr('');
    try { const p = await api<{ data: { rows?: unknown[]; run?: number } }>(`/utilities/${id}`), r = p.data.rows ?? []; if (!r.length) throw new Error('That tool string has no parts'); set({ tools: r.map(toTool), run_no: d.job_id ? d.run_no : Number(p.data.run) || 1 }); setTaken((n) => n + 1); } catch (e) { setErr((e as Error).message); }
  };
  const f = d.facts;
  const job: JobFacts = { client: f.client, id: runId, ticket_no: f.ticket_no || null, drss_no: f.drss_no || null, well: f.well || null, field: f.field || null, rig: f.rig || null, unit_number: f.unit_number || null, start_date: f.date || null, sdm_username: null, sdm_name: null,
    siwhp_psi: d.op.siwhp_psi, h2s_ppm: null, min_restriction_in: smallestBore(d), wire_serial_number: d.wire.serial || null, wire_in: d.wire.dia_in, target_depth_ft: d.op.max_depth_ft };
  // a row that came from the catalogue has no rollers yet
  const put = (rows: Row[]) => set({ tools: rows.map((r) => ({ ...r, rollers_pct: (r as Partial<RunTool>).rollers_pct ?? 0 })) });
  return (
    <div className="space-y-3">
      {err && <Banner tone="danger">{err}</Banner>}
      <DiagramWorkspace key={taken} kind="toolstring" rows={d.tools} onRows={put} job={job} run={d.run_no ?? 1} rev={0} canEdit={canEdit}
        start={canEdit && <div className="w-64"><SearchSelect ariaLabel="Take a Tool String Diagram" value="" allowEmpty={false} placeholder="Take a Tool String Diagram…" options={(strings.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.well ?? '' }))} onChange={(v) => void take(v)} /></div>}
        side={(sel) => sel != null && d.tools[sel] ? <Card className="space-y-3 p-4"><Num id="t-rol" label="Friction the rollers take off" unit="%" v={d.tools[sel].rollers_pct || null} off={!canEdit} hint="Deployment Simulation only; blank when there are none" on={(v) => put(d.tools.map((t, i) => (i === sel ? { ...t, rollers_pct: Math.min(100, Math.max(0, v ?? 0)) } : t)))} />
          <Num id="t-side" label="Side force" unit="lb" v={d.tools[sel].side_lb ?? null} off={!canEdit} hint="Pushes the part to the wall: sticking, magnets. Blank when there is none" on={(v) => put(d.tools.map((t, i) => (i === sel ? { ...t, side_lb: v || undefined } : t)))} />
          {/jar/.test(d.tools[sel].kind) && <div className="grid grid-cols-2 gap-3"><Num id="t-jl" label="Jar fires at, low" unit="lb" v={d.tools[sel].jar_low_lb ?? null} off={!canEdit} on={(v) => put(d.tools.map((t, i) => (i === sel ? { ...t, jar_low_lb: v || undefined } : t)))} /><Num id="t-jh" label="High" unit="lb" v={d.tools[sel].jar_high_lb ?? null} off={!canEdit} hint="Blank: the same" on={(v) => put(d.tools.map((t, i) => (i === sel ? { ...t, jar_high_lb: v || undefined } : t)))} /></div>}</Card> : null} />
    </div>
  );
}

/* ------------------------------------------------------------------ the chart: depth down, the value across */
interface Line { label: string; color: string; dash?: string; pts: { x: number; y: number }[] }
const nice = (span: number) => { const s = 10 ** Math.floor(Math.log10(span / 5 || 1)); return [1, 2, 5, 10].map((m) => m * s).find((m) => span / m <= 7) ?? s * 10; };
function DepthChart({ kind, a, metric, reference, wp, field }: { field?: FieldPoint[]; kind: 'tension' | 'head' | 'stretch'; a: RunAnswer; metric: boolean; reference: { name: string; rows: RprRecord[] } | null; wp: number | null }) {
  const [hover, setHover] = useState<number | null>(null), dots = field ?? [];
  const rows = a.result!.rows, f = (kg: number) => (metric ? kg : kgToLb(kg)), dep = (m: number) => (metric ? m : mToFt(m)), fu = metric ? 'kgf' : 'lb', du = metric ? 'm' : 'ft', lb = (v: number) => (metric ? v * 0.45359237 : v);
  const mk = (label: string, color: string, g: (r: (typeof rows)[number]) => number, dash?: string): Line => ({ label, color, dash, pts: rows.map((r) => ({ x: g(r), y: dep(r.D) })) });
  const lines = kind === 'tension' ? [mk('Running in', 'var(--color-chart-4)', (r) => f(r.rih)), mk('Pulling out', 'var(--color-chart-1)', (r) => f(r.pooh))]
    : kind === 'head' ? [mk('Running in', 'var(--color-chart-4)', (r) => f(r.rihHead)), mk('Pulling out', 'var(--color-chart-1)', (r) => f(r.poohHead))]
      : [mk('Running in', 'var(--color-chart-4)', (r) => dep(r.stRih)), mk('Pulling out', 'var(--color-chart-1)', (r) => dep(r.stPooh))];
  const refs: Line[] = reference ? [{ label: `${reference.name} in`, color: 'var(--color-chart-4)', dash: '5 4', pts: reference.rows.map((r) => ({ x: f(r.rih), y: dep(r.D) })) }, { label: `${reference.name} out`, color: 'var(--color-chart-1)', dash: '5 4', pts: reference.rows.map((r) => ({ x: f(r.pooh), y: dep(r.D) })) }] : [];
  const marks = kind === 'tension' ? [{ x: lb(a.kpis!.limit_lb), label: 'Working limit', color: 'var(--color-chart-3)' }] : kind === 'head' && wp ? [{ x: lb(wp), label: 'Weak point low', color: 'var(--color-chart-3)' }] : [];
  const band = kind === 'tension' ? a.result!.limits : null;
  const W = 760, H = 520, L = 62, T = 34, Rr = 16, B = 14;
  const xs = [...lines, ...refs].flatMap((l) => l.pts.map((p) => p.x)).concat(marks.map((m) => m.x), dots.map((p) => lb(p.lb)), band ? band.map((b) => f(b.poohHi)) : []);
  const lo = Math.min(0, ...xs), hi = Math.max(1e-6, ...xs) * 1.06, dm = Math.max(1, ...[...lines, ...refs].flatMap((l) => l.pts.map((p) => p.y)));
  const X = (v: number) => L + ((v - lo) / (hi - lo)) * (W - L - Rr), Y = (v: number) => T + (v / dm) * (H - T - B);
  const sx = nice(hi - lo), sy = nice(dm), path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join('');
  const ticks = (from: number, to: number, s: number) => { const o: number[] = []; for (let v = Math.ceil(from / s) * s; v <= to + 1e-9; v += s) o.push(v); return o; };
  const at = hover === null ? null : lines[0].pts.reduce((b, p, i) => (Math.abs(p.y - hover) < Math.abs(lines[0].pts[b].y - hover) ? i : b), 0);
  const unit = kind === 'stretch' ? du : fu, dec = (v: number) => (kind === 'stretch' ? v.toFixed(1) : n0(v));
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${kind === 'tension' ? 'Tension at surface' : kind === 'head' ? 'Tension at the cable head' : 'Wire stretch'} against depth, running in and pulling out. The figures are in the Table tab.`}
        onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(), y = ((e.clientY - b.top) / b.height) * H; setHover(y < T || y > H - B ? null : ((y - T) / (H - T - B)) * dm); }} onPointerLeave={() => setHover(null)}>
        {ticks(lo, hi, sx).map((v) => <g key={`x${v}`}><line x1={X(v)} x2={X(v)} y1={T} y2={H - B} stroke={Math.abs(v) < 1e-9 ? 'var(--color-border-strong)' : 'var(--color-border)'} /><text x={X(v)} y={T - 8} textAnchor="middle" fontSize="11" className="fill-text-subtle">{kind === 'stretch' && sx < 1 ? v.toFixed(1) : n0(v)}</text></g>)}
        {ticks(0, dm, sy).map((v) => <g key={`y${v}`}><line x1={L} x2={W - Rr} y1={Y(v)} y2={Y(v)} stroke="var(--color-border)" /><text x={L - 8} y={Y(v) + 4} textAnchor="end" fontSize="11" className="fill-text-subtle">{n0(v)}</text></g>)}
        {band && <path d={`${path(band.map((b) => ({ x: f(b.poohLo), y: dep(b.D) })))}${path([...band].reverse().map((b) => ({ x: f(b.poohHi), y: dep(b.D) }))).replace('M', 'L')}Z`} fill="var(--color-chart-1)" opacity="0.15" />}
        {marks.map((m) => <g key={m.label}><line x1={X(m.x)} x2={X(m.x)} y1={T} y2={H - B} stroke={m.color} strokeWidth="2" strokeDasharray="8 4" /><text x={X(m.x) - 5} y={H - B - 8} textAnchor="end" fontSize="11" className="fill-text-muted">{m.label} {n0(m.x)}</text></g>)}
        {[...refs, ...lines].map((l) => <path key={l.label} d={path(l.pts)} fill="none" stroke={l.color} strokeWidth="2" strokeDasharray={l.dash} opacity={l.dash ? 0.75 : 1} />)}
        {(['in', 'out'] as const).map((k) => dots.filter((p) => p.dir === k).map((p, i) => <circle key={`${k}${i}`} cx={X(lb(p.lb))} cy={Y(metric ? p.ft * 0.3048 : p.ft)} r="3" fill="none" strokeWidth="1.5" stroke={k === 'in' ? 'var(--color-chart-4)' : 'var(--color-chart-1)'} />))}
        {at !== null && <g pointerEvents="none"><line x1={L} x2={W - Rr} y1={Y(lines[0].pts[at].y)} y2={Y(lines[0].pts[at].y)} stroke="var(--color-text-muted)" strokeDasharray="3 3" />{lines.map((l) => <circle key={l.label} cx={X(l.pts[at].x)} cy={Y(l.pts[at].y)} r="4" fill={l.color} stroke="var(--color-surface)" strokeWidth="2" />)}</g>}
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {lines.map((l) => <span key={l.label} className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-5" style={{ background: l.color }} />{l.label}</span>)}
        {band && <span className="text-text-subtle">Shaded: pulling out over the friction and density band</span>}{refs.length > 0 && <span className="text-text-subtle">Dashed: {reference!.name}</span>}{!!field?.length && <span className="text-text-subtle">Circles: weights read on real runs</span>}
        <span className="ml-auto font-mono text-text-muted">{at !== null ? `${n0(lines[0].pts[at].y)} ${du}: in ${dec(lines[0].pts[at].x)}, out ${dec(lines[1].pts[at].x)} ${unit}` : `${unit} across, ${du} down`}</span>
      </figcaption>
    </figure>
  );
}

function ResultTable({ a, metric, name }: { a: RunAnswer; metric: boolean; name: string }) {
  const f = (kg: number) => Math.round(metric ? kg : kgToLb(kg)), dep = (m: number) => Math.round((metric ? m : mToFt(m)) * 10) / 10, u = metric ? ['m', 'kgf'] : ['ft', 'lb'];
  const heads = [`Depth ${u[0]}`, `In ${u[1]}`, `Out ${u[1]}`, `Out low ${u[1]}`, `Out high ${u[1]}`, `Head in ${u[1]}`, `Head out ${u[1]}`, `Stretch out ${u[0]}`];
  const body = a.result!.rows.map((r, i) => [dep(r.D), f(r.rih), f(r.pooh), f(a.result!.limits![i].poohLo), f(a.result!.limits![i].poohHi), f(r.rihHead), f(r.poohHead), dep(r.stPooh)]);
  return (
    <div><div className="mb-2 flex justify-end"><Button size="sm" variant="ghost" onClick={() => saveFile(name, [heads, ...body].map((r) => r.join(',')).join('\r\n'), 'text/csv')}><FileDown aria-hidden className="size-3.5" />CSV</Button></div>
      <div className="max-h-[32rem] overflow-auto rounded-md border border-border"><table className="w-full min-w-[40rem] text-xs"><thead className="sticky top-0 bg-surface-2"><tr>{heads.map((h) => <th key={h} scope="col" className="px-2 py-1.5 text-right font-mono text-label text-text-muted">{h}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i} className="border-t border-border">{r.map((v, j) => <td key={j} className={cx('px-2 py-1 text-right font-mono', j === 1 && v <= 0 && 'font-bold text-danger')}>{v.toLocaleString('en-US')}</td>)}</tr>)}</tbody></table></div></div>
  );
}
