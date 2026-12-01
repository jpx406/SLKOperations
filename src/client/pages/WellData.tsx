import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ClipboardPaste, FileUp, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { riyadhStamp } from '../../shared/dates';
import { DLS_CHECK, cleanWell, emptyWell, parseSurvey, surveyColumns, surveyTotals, type FluidRow, type GeometryRow, type SurveyRow, type WellData } from '../../shared/runPredictor/runData';
import { FT } from '../../shared/runPredictor/units';
import { ApiError, api } from '../api';
import { Collapsible } from '../components/Collapsible';
import { Dialog } from '../components/Dialog';
import { Banner, Button, Card, EmptyState, Field, PageTitle, Skeleton, cx, inputClass } from '../components/ui';

// Well Data (6z.78): each well's survey, casing and tubing, and fluids, for Deployment Simulation. The same editor opens on a
// job's Preparation for the job's well.

const cell = cx(inputClass, 'h-(--layout-control-sm) px-2 font-mono text-xs');
const fmt = (n: number, d = 1) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const asNum = (s: string) => (s.trim() === '' ? null : Number(s));

/** A number typed freely, handed over when the field is left. */
export function NumCell({ value, onSave, label, disabled, className, id }: { value: number | null; onSave: (v: number | null) => void; label: string; disabled?: boolean; className?: string; id?: string }) {
  const [v, setV] = useState<string | null>(null);
  return <input id={id} aria-label={label} inputMode="decimal" disabled={disabled} className={className ?? cell} value={v ?? value ?? ''}
    onChange={(e) => setV(e.target.value)}
    onBlur={() => { if (v !== null) { const n = asNum(v); if (n === null || Number.isFinite(n)) { if (n !== value) onSave(n); } setV(null); } }}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

/** The well as drawn: the vertical section and the view from above. */
export function WellPath({ survey }: { survey: SurveyRow[] }) {
  const p = useMemo(() => {
    const c = surveyColumns(survey), out = survey.map((_, i) => ({ x: Math.hypot(c.north[i], c.east[i]), tvd: c.tvd[i], n: c.north[i], e: c.east[i], dls: c.dls[i] }));
    return out;
  }, [survey]);
  if (survey.length < 2) return <EmptyState title="No path yet">Add at least two survey stations.</EmptyState>;
  const W = 300, H = 300, M = 34, maxX = Math.max(1, ...p.map((q) => q.x)), maxT = Math.max(1, ...p.map((q) => q.tvd));
  const s = Math.min((W - 2 * M) / maxX, (H - 2 * M) / maxT), r = Math.max(1, ...p.map((q) => Math.max(Math.abs(q.n), Math.abs(q.e)))), k = (W / 2 - M) / r;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Vertical section: ${fmt(maxT, 0)} ft deep, ${fmt(maxX, 0)} ft away`} className="w-full rounded-md border border-border bg-surface">
          <polyline fill="none" stroke="var(--color-chart-1)" strokeWidth="2" points={p.map((q) => `${M + q.x * s},${M + q.tvd * s}`).join(' ')} />
          {p.map((q, i) => q.dls > 6 && <circle key={i} cx={M + q.x * s} cy={M + q.tvd * s} r="3" fill="var(--color-warning)"><title>{fmt(survey[i].md_ft, 0)} ft: {fmt(q.dls)}° per 100 ft</title></circle>)}
          <text x={M} y={20} className="fill-text-muted" fontSize="11">Vertical section</text>
          <text x={M} y={H - 10} className="fill-text-subtle" fontSize="10">TVD {fmt(maxT, 0)} ft · {fmt(maxX, 0)} ft away</text>
        </svg>
      </figure>
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The well from above, north up" className="w-full rounded-md border border-border bg-surface">
          <line x1={W / 2} y1={M} x2={W / 2} y2={H - M} stroke="var(--color-border)" /><line x1={M} y1={H / 2} x2={W - M} y2={H / 2} stroke="var(--color-border)" />
          <polyline fill="none" stroke="var(--color-chart-2)" strokeWidth="2" points={p.map((q) => `${W / 2 + q.e * k},${H / 2 - q.n * k}`).join(' ')} />
          <text x={M} y={20} className="fill-text-muted" fontSize="11">From above</text><text x={W / 2 - 4} y={M - 4} className="fill-text-subtle" fontSize="10">N</text>
        </svg>
      </figure>
    </div>
  );
}

function ImportSurvey({ onDone, onClose }: { onDone: (s: SurveyRow[], note: string) => void; onClose: () => void }) {
  const [unit, setUnit] = useState<'ft' | 'm' | ''>('');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const got = useMemo(() => (text.trim() ? parseSurvey(text, unit || 'ft') : null), [text, unit]);
  const hint = got && 'survey' in got ? got.unitHint : null;
  const file = async (f: File | undefined) => {
    if (!f) return;
    setErr(''); setName(f.name);
    try {
      if (f.size > 5_000_000) throw new Error('The file is over 5 MB');
      if (/\.xlsx$/i.test(f.name)) {
        const { sheetRows } = await import('../competency/sheet');
        setText((await sheetRows(await f.arrayBuffer())).map((r) => Array.from(r ?? [], (x) => x ?? '').join('\t')).join('\n'));
      } else setText(await f.text());
    } catch (e) { setErr(`${f.name} could not be read: ${(e as Error).message}`); }
  };
  const t = got && 'survey' in got ? surveyTotals(got.survey) : null;
  return (
    <Dialog title="Import a survey" onClose={onClose} size="lg">
      <div className="space-y-3">
        <p className="text-sm text-text-muted">An Excel, CSV, text or LAS file with measured depth, inclination and azimuth, or cells pasted from a sheet.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex h-(--layout-control-sm) cursor-pointer items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-surface-3">
            <FileUp aria-hidden className="size-4" />Choose a file<input type="file" className="sr-only" accept=".xlsx,.csv,.txt,.las,.asc,.prn" onChange={(e) => { void file(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <span className="text-xs text-text-subtle">{name}</span>
        </div>
        <Field id="sv-paste" label="Or paste it here"><textarea id="sv-paste" rows={6} className={cx(inputClass, 'h-auto py-2 font-mono text-xs')} value={text} placeholder={'MD\tInc\tAzi\n0\t0\t0\n1000\t2.5\t340'} onChange={(e) => { setText(e.target.value); setName(''); }} /></Field>
        <fieldset className="text-sm"><legend className="mb-1 font-semibold">The depths are in</legend>
          {(['ft', 'm'] as const).map((u) => <label key={u} className="mr-4 inline-flex items-center gap-1.5"><input type="radio" name="sv-unit" checked={unit === u} onChange={() => setUnit(u)} />{u === 'ft' ? 'feet' : 'metres'}</label>)}
          {hint && unit && hint !== unit && <p className="mt-1 text-xs text-warning">The file looks like it is in {hint === 'ft' ? 'feet' : 'metres'}. Check before you import.</p>}
        </fieldset>
        {(err || (got && 'error' in got)) && <Banner tone="danger">{err || (got as { error: string }).error}</Banner>}
        {got && 'survey' in got && <p className="text-sm">{got.survey.length} stations from {got.columns}{unit ? `, to ${fmt(t!.td_ft!, 0)} ft, up to ${t!.max_inc}°` : ''}{unit && t!.max_dls! > DLS_CHECK ? `. Check ${t!.max_dls}° per 100 ft at ${fmt(t!.max_dls_ft!, 0)} ft` : ''}.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!unit || !got || 'error' in got} onClick={() => { if (got && 'survey' in got) onDone(got.survey, `Survey read: ${got.survey.length} stations. Save to keep it.`); }}>Replace the survey</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** The fluids by depth. Viscosity, the factor on friction pressure and the gas gravity can stay blank. */
export function FluidTable({ fluids, unit, td, canEdit, onChange }: { fluids: FluidRow[]; unit: 'ft' | 'm'; td: number; canEdit: boolean; onChange: (f: FluidRow[]) => void }) {
  const k = unit === 'm' ? FT : 1, show = (ft: number) => Math.round(ft * k * 100) / 100, read = (v: number) => v / k, th = 'px-2 py-1.5 text-left font-mono text-label font-semibold uppercase text-text-muted';
  return <div>
    {fluids.length > 0 && <div className="overflow-x-auto rounded-md border border-border"><table className="w-full min-w-[50rem] text-xs">
      <thead className="bg-surface-2"><tr>{['Fluid', `Top ${unit}`, `Bottom ${unit}`, 'Density pcf', 'Viscosity cp', 'Friction factor', 'Gas gravity', ''].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
      <tbody>{fluids.map((f, i) => { const set = (p: Partial<FluidRow>) => onChange(fluids.map((r, j) => (j === i ? { ...r, ...p } : r))); return (
        <tr key={i} className="border-t border-border">
          <td className="p-1"><input aria-label={`Fluid ${i + 1}`} disabled={!canEdit} className={cell} value={f.name} placeholder="e.g. Brine" onChange={(e) => set({ name: e.target.value })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} top`} disabled={!canEdit} value={show(f.top_ft)} onSave={(v) => set({ top_ft: read(v ?? 0) })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} bottom`} disabled={!canEdit} value={show(f.bottom_ft)} onSave={(v) => set({ bottom_ft: read(v ?? 0) })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} density`} disabled={!canEdit} value={f.density_pcf} onSave={(v) => set({ density_pcf: v ?? 0 })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} viscosity`} disabled={!canEdit} value={f.visc_cp ?? null} onSave={(v) => set({ visc_cp: v ?? undefined })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} friction factor`} disabled={!canEdit} value={f.factor ?? null} onSave={(v) => set({ factor: v ?? undefined })} /></td>
          <td className="p-1"><NumCell label={`Fluid ${i + 1} gas gravity`} disabled={!canEdit} value={f.gas_sg ?? null} onSave={(v) => set({ gas_sg: v ?? undefined })} /></td>
          <td className="px-1 text-right">{canEdit && <Button size="sm" variant="ghost" aria-label={`Remove fluid ${i + 1}`} onClick={() => onChange(fluids.filter((_, j) => j !== i))}><Trash2 aria-hidden className="size-3.5" /></Button>}</td>
        </tr>); })}</tbody></table></div>}
    {canEdit && <Button size="sm" variant="ghost" onClick={() => { const l = fluids[fluids.length - 1]; onChange([...fluids, { top_ft: l?.bottom_ft ?? 0, bottom_ft: Math.max(td, (l?.bottom_ft ?? 0) + 100), name: '', density_pcf: 62.4 }]); }}><Plus aria-hidden className="size-4" />Row</Button>}
  </div>;
}

/** Survey, casing and tubing, fluids. `onChange` gets every change; nothing is saved here. */
export function WellForm({ well, onChange, canEdit }: { well: WellData; onChange: (w: WellData) => void; canEdit: boolean }) {
  const uid = useId();
  const [unit, setUnit] = useState<'ft' | 'm'>('ft');
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState('');
  const k = unit === 'm' ? FT : 1, show = (ft: number) => Math.round(ft * k * 100) / 100, read = (v: number) => v / k;
  const cols = useMemo(() => surveyColumns(well.survey), [well.survey]), t = useMemo(() => surveyTotals(well.survey), [well.survey]);
  const setS = (survey: SurveyRow[]) => { setNote(''); onChange({ ...well, survey }); };
  const station = (i: number, patch: Partial<SurveyRow>) => setS(well.survey.map((r, j) => (j === i ? { ...r, ...patch } : r)).sort((a, b) => a.md_ft - b.md_ft));
  const rowsOf = <T,>(list: T[], i: number, patch: Partial<T>) => list.map((r, j) => (j === i ? { ...r, ...patch } : r));
  const th = 'px-2 py-1.5 text-left font-mono text-label font-semibold uppercase text-text-muted';
  const del = (label: string, on: () => void) => canEdit && <Button size="sm" variant="ghost" aria-label={label} onClick={on}><Trash2 aria-hidden className="size-3.5" /></Button>;
  return (
    <div className="space-y-5">
      <section aria-labelledby={`${uid}-s`}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 id={`${uid}-s`} className="text-sm font-semibold">Survey</h3>
          {t.td_ft !== null && <span className="text-xs text-text-muted">{well.survey.length} stations to {fmt(show(t.td_ft), 0)} {unit} · TVD {fmt(show(t.tvd_ft!), 0)} {unit} · up to {t.max_inc}° · worst dogleg {t.max_dls}° per 100 ft at {fmt(show(t.max_dls_ft!), 0)} {unit}</span>}
          <span className="flex-1" />
          <div role="group" aria-label="Depth units" className="flex rounded-md border border-border-strong p-0.5">{(['ft', 'm'] as const).map((u) => <button type="button" key={u} aria-pressed={unit === u} onClick={() => setUnit(u)} className={cx('h-7 rounded px-2.5 text-xs font-semibold', unit === u ? 'bg-surface-3 text-text' : 'text-text-muted')}>{u}</button>)}</div>
          {canEdit && <Button size="sm" onClick={() => setImporting(true)}><ClipboardPaste aria-hidden className="size-4" />Import or paste</Button>}
          {canEdit && <Button size="sm" variant="ghost" onClick={() => { const l = well.survey[well.survey.length - 1]; setS(l ? [...well.survey, { ...l, md_ft: l.md_ft + 100 }] : [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }]); }}><Plus aria-hidden className="size-4" />Station</Button>}
        </div>
        {note && <p role="status" className="mb-2 text-xs text-success">{note}</p>}
        {t.max_dls !== null && t.max_dls > DLS_CHECK && <div className="mb-2"><Banner tone="warning">Check the station at {fmt(show(t.max_dls_ft!), 0)} {unit}: {t.max_dls}° per 100 ft is more often a typing mistake than a well.</Banner></div>}
        {!well.survey.length ? <EmptyState title="No survey yet">{canEdit ? 'Import a file, paste it, or add the stations.' : 'Nobody has added one.'}</EmptyState> : (
          <div className="max-h-96 overflow-auto rounded-md border border-border">
            <table className="w-full min-w-[34rem] text-xs">
              <thead className="sticky top-0 z-10 bg-surface-2"><tr>{[`MD ${unit}`, 'Inc °', 'Azi °', `TVD ${unit}`, '°/100 ft', ''].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
              <tbody>{well.survey.map((r, i) => (
                <tr key={`${i}-${r.md_ft}`} className="border-t border-border">
                  <td className="p-1"><NumCell label={`Station ${i + 1} depth`} disabled={!canEdit} value={show(r.md_ft)} onSave={(v) => v !== null && station(i, { md_ft: read(v) })} /></td>
                  <td className="p-1"><NumCell label={`Station ${i + 1} inclination`} disabled={!canEdit} value={r.inc_deg} onSave={(v) => v !== null && station(i, { inc_deg: v })} /></td>
                  <td className="p-1"><NumCell label={`Station ${i + 1} azimuth`} disabled={!canEdit} value={r.azi_deg} onSave={(v) => v !== null && station(i, { azi_deg: v })} /></td>
                  <td className="px-2 font-mono text-text-muted">{fmt(show(cols.tvd[i]))}</td>
                  <td className={cx('px-2 font-mono', cols.dls[i] > DLS_CHECK ? 'font-bold text-warning' : 'text-text-muted')}>{fmt(cols.dls[i])}</td>
                  <td className="px-1 text-right">{del(`Remove station ${i + 1}`, () => setS(well.survey.filter((_, j) => j !== i)))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby={`${uid}-g`}>
        <div className="mb-2 flex items-center gap-2"><h3 id={`${uid}-g`} className="text-sm font-semibold">Casing and tubing <span className="font-normal text-text-subtle">for the bore check</span></h3><span className="flex-1" />
          {canEdit && <Button size="sm" variant="ghost" onClick={() => onChange({ ...well, geometry: [...well.geometry, { top_ft: 0, length_ft: t.td_ft ?? 1000, desc: '', id_in: null }] })}><Plus aria-hidden className="size-4" />Row</Button>}</div>
        {well.geometry.length > 0 && <div className="overflow-x-auto rounded-md border border-border"><table className="w-full min-w-[34rem] text-xs">
          <thead className="bg-surface-2"><tr>{['Description', `Top ${unit}`, `Length ${unit}`, 'ID in', ''].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
          <tbody>{well.geometry.map((g, i) => { const set = (p: Partial<GeometryRow>) => onChange({ ...well, geometry: rowsOf(well.geometry, i, p) }); return (
            <tr key={i} className="border-t border-border">
              <td className="p-1"><input aria-label={`Row ${i + 1} description`} disabled={!canEdit} className={cell} value={g.desc} placeholder='e.g. 7" 29 lb/ft' onChange={(e) => set({ desc: e.target.value })} /></td>
              <td className="p-1"><NumCell label={`Row ${i + 1} top`} disabled={!canEdit} value={show(g.top_ft)} onSave={(v) => set({ top_ft: read(v ?? 0) })} /></td>
              <td className="p-1"><NumCell label={`Row ${i + 1} length`} disabled={!canEdit} value={show(g.length_ft)} onSave={(v) => set({ length_ft: read(v ?? 0) })} /></td>
              <td className="p-1"><NumCell label={`Row ${i + 1} ID`} disabled={!canEdit} value={g.id_in} onSave={(v) => set({ id_in: v })} /></td>
              <td className="px-1 text-right">{del(`Remove row ${i + 1}`, () => onChange({ ...well, geometry: well.geometry.filter((_, j) => j !== i) }))}</td>
            </tr>); })}</tbody></table></div>}
      </section>

      <section aria-labelledby={`${uid}-f`}>
        <h3 id={`${uid}-f`} className="mb-2 text-sm font-semibold">Fluids <span className="font-normal text-text-subtle">none means gas; density 0 is gas</span></h3>
        <FluidTable fluids={well.fluids} unit={unit} td={t.td_ft ?? 1000} canEdit={canEdit} onChange={(fluids) => onChange({ ...well, fluids })} />
      </section>
      <Field id={`${uid}-ref`} label="The depth is to the"><select id={`${uid}-ref`} className={cx(inputClass, 'max-w-xs')} disabled={!canEdit} value={well.depth_ref} onChange={(e) => onChange({ ...well, depth_ref: e.target.value === 'top' ? 'top' : 'bottom' })}><option value="bottom">Bottom of the tool string</option><option value="top">Top of the tool string</option></select></Field>
      {importing && <ImportSurvey onClose={() => setImporting(false)} onDone={(s, n) => { setImporting(false); setS(s); setNote(n); }} />}
    </div>
  );
}

// ---- the list and one well

interface WellListRow { id: string; name: string; field: string | null; country: string; td_ft: number | null; max_inc: number | null; max_dls: number | null; stations: number; updated_at: string; updated_by_name: string; canDelete: boolean }
export function WellList() {
  const qc = useQueryClient(), navigate = useNavigate();
  const q = useQuery({ queryKey: ['well-data'], queryFn: () => api<{ wells: WellListRow[]; canEdit: boolean }>('/run-predictor/wells') });
  const [name, setName] = useState(''), [find, setFind] = useState('');
  const [deleting, setDeleting] = useState<WellListRow | null>(null);
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => api<{ id: string }>('/run-predictor/wells', { method: 'POST', json: { name, data: emptyWell() } }), onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['well-data'] }); navigate(`/utilities/wells/${r.id}`); }, onError: (e: ApiError) => setError(e.message) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/run-predictor/wells/${id}`, { method: 'DELETE' }), onSuccess: () => { setDeleting(null); qc.invalidateQueries({ queryKey: ['well-data'] }); }, onError: (e: ApiError) => setError(e.message) });
  const shown = (q.data?.wells ?? []).filter((w) => `${w.name} ${w.field ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <section aria-labelledby="wd-title">
      <PageTitle><span id="wd-title">Well Data</span></PageTitle>
      <p className="-mt-3 mb-4 text-sm text-text-muted">Each well’s survey, casing and fluids, used by Deployment Simulation. A survey added on a job’s Preparation is kept here too, under the job’s well.</p>
      {error && <div className="mb-3"><Banner tone="danger">{error}</Banner></div>}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {q.data?.canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setError(''); add.mutate(); }}>
          <Field id="wd-new" label="New well"><input id="wd-new" className={inputClass} value={name} maxLength={60} placeholder="As on the job, e.g. HRDH-1234" onChange={(e) => setName(e.target.value)} /></Field>
          <Button type="submit" variant="primary" disabled={!name.trim()} loading={add.isPending}><Plus aria-hidden className="size-4" />Add</Button>
        </form>}
        <Field id="wd-find" label="Find"><input id="wd-find" className={inputClass} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Well or field" /></Field>
      </div>
      {q.isPending ? <Skeleton className="h-40" /> : q.isError ? <Banner tone="danger">{q.error.message}</Banner> : !shown.length ? <EmptyState title={find ? 'No well matches' : 'No wells yet'}>{find ? 'Try another name.' : 'Add one here, or a survey on a job’s Preparation.'}</EmptyState> : (
        <Card className="overflow-x-auto p-0"><table className="w-full min-w-[44rem] text-sm">
          <thead><tr className="border-b border-border">{['Well', 'Field', 'Stations', 'TD ft', 'Max °', '°/100 ft', 'Last saved', ''].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left font-mono text-label font-semibold uppercase text-text-muted">{h}</th>)}</tr></thead>
          <tbody>{shown.map((w) => <tr key={w.id} className="border-b border-border last:border-0 hover:bg-surface-2">
            <td className="px-3 py-2 font-semibold"><Link className="hover:underline" to={`/utilities/wells/${w.id}`}>{w.name}</Link></td><td className="px-3 py-2">{w.field ?? '—'}</td>
            <td className="px-3 py-2 font-mono">{w.stations || <span className="text-warning">None</span>}</td><td className="px-3 py-2 font-mono">{w.td_ft ? fmt(w.td_ft, 0) : '—'}</td><td className="px-3 py-2 font-mono">{w.max_inc ?? '—'}</td>
            <td className={cx('px-3 py-2 font-mono', (w.max_dls ?? 0) > DLS_CHECK && 'font-bold text-warning')}>{w.max_dls ?? '—'}</td><td className="px-3 py-2 text-text-muted">{riyadhStamp(w.updated_at)} · {w.updated_by_name}</td>
            <td className="px-3 py-2"><div className="flex justify-end gap-1"><Link to={`/utilities/wells/${w.id}`} className="inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-sm px-2 text-xs font-semibold hover:bg-surface-3"><FolderOpen aria-hidden className="size-3.5" />Open</Link>
              {w.canDelete && <Button size="sm" variant="ghost" className="text-danger" aria-label={`Delete ${w.name}`} onClick={() => setDeleting(w)}><Trash2 aria-hidden className="size-3.5" /></Button>}</div></td>
          </tr>)}</tbody></table></Card>)}
      {deleting && <Dialog title={`Delete ${deleting.name}?`} onClose={() => setDeleting(null)}>
        <p className="mb-4 text-sm">The survey, casing and fluids go for everyone. Simulations already made keep their own copy.</p>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDeleting(null)}>Keep it</Button><Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting.id)}>Delete</Button></div></Dialog>}
    </section>
  );
}

interface WellReply { id: string; name: string; country: string; field: string | null; updated_at: string; well: WellData; canEdit: boolean }
export function WellEditor() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['well-data', id], queryFn: () => api<WellReply>(`/run-predictor/wells/${id}`), gcTime: 0, refetchOnWindowFocus: false });
  if (q.isPending) return <Skeleton className="h-[60vh]" />;
  if (q.isError) return <Banner tone="danger" action={<Link className="underline" to="/utilities/wells">Back to Well Data</Link>}>{q.error.message}</Banner>;
  return <WellEdit key={q.data.updated_at} w={q.data} />;
}
function WellEdit({ w }: { w: WellReply }) {
  const qc = useQueryClient();
  const [well, setWell] = useState(w.well), [field, setField] = useState(w.field ?? ''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const dirty = well !== w.well || field !== (w.field ?? '');
  const save = useMutation({
    mutationFn: () => { const c = cleanWell(well); if ('error' in c) throw new Error(c.error); return api<{ updated_at: string }>(`/run-predictor/wells/${w.id}`, { method: 'PUT', json: { data: c.well, field, updated_at: w.updated_at } }); },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['well-data'] }); }, onError: (e: Error) => setMsg({ ok: false, t: e.message }),
  });
  return (
    <section aria-labelledby="we-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/utilities/wells" className="inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold hover:bg-surface-3"><ArrowLeft aria-hidden className="size-4" />Well Data</Link>
        <h1 id="we-title" className="font-display text-xl font-bold">{w.name}</h1><span className="text-xs text-text-subtle">{w.country} · saved {riyadhStamp(w.updated_at)}</span><span className="flex-1" />
        {dirty && <span className="text-xs text-warning">Not saved</span>}
        {w.canEdit && <Button variant="primary" size="sm" disabled={!dirty} loading={save.isPending} onClick={() => { setMsg(null); save.mutate(); }}>Save</Button>}
      </div>
      {msg && <Banner tone={msg.ok ? 'success' : 'danger'}>{msg.t}</Banner>}
      <Card className="p-4"><div className="mb-4 max-w-xs"><Field id="we-field" label="Field"><input id="we-field" className={inputClass} disabled={!w.canEdit} value={field} maxLength={60} onChange={(e) => setField(e.target.value)} /></Field></div>
        <WellForm well={well} onChange={setWell} canEdit={w.canEdit} /></Card>
      <Card className="p-4"><h2 className="mb-3 text-sm font-semibold">Path</h2><WellPath survey={well.survey} /></Card>
    </section>
  );
}

// ---- on a job's Preparation

interface JobWell { name: string | null; saved: { id: string; name: string; updated_at: string; well: WellData } | null; canEdit: boolean }
export function JobWellSurvey({ jobId, well }: { jobId: string; well: string | null }) {
  const q = useQuery({ queryKey: ['job-well', jobId, well], queryFn: () => api<JobWell>(`/run-predictor/job-well/${jobId}`), refetchOnWindowFocus: false });
  const s = q.data?.saved?.well.survey.length ?? 0;
  return (
    <Collapsible title="Well survey" status={q.data?.name ? { done: s > 1 ? 1 : 0, total: 1, note: 'No survey' } : null} aside={s > 1 ? `${s} stations to ${fmt(q.data!.saved!.well.survey[s - 1].md_ft, 0)} ft` : 'For Deployment Simulation'}>
      {q.isPending ? <Skeleton className="h-20" /> : q.isError ? <Banner tone="danger">{q.error.message}</Banner> : !q.data.name ? <p className="text-sm text-text-muted">Fill in the well on Design and save the job to add its survey.</p> : <JobWellForm key={q.data.saved?.updated_at ?? 'new'} jobId={jobId} d={q.data} />}
    </Collapsible>
  );
}
function JobWellForm({ jobId, d }: { jobId: string; d: JobWell }) {
  const qc = useQueryClient();
  const start = useMemo(() => d.saved?.well ?? emptyWell(), [d.saved]);
  const [well, setWell] = useState(start), [err, setErr] = useState('');
  const save = useMutation({
    mutationFn: () => { const c = cleanWell(well); if ('error' in c) throw new Error(c.error); return api(`/run-predictor/job-well/${jobId}`, { method: 'PUT', json: { data: c.well, updated_at: d.saved?.updated_at } }); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['job-well'] }), onError: (e: Error) => setErr(e.message),
  });
  return (
    <div className="space-y-3">
      <p className="text-xs text-text-muted">The survey of {d.name}, shared by every job on this well. It saves on its own, apart from the job.</p>
      {err && <Banner tone="danger">{err}</Banner>}
      <WellForm well={well} onChange={setWell} canEdit={d.canEdit} />
      {d.canEdit && <div className="flex items-center gap-3"><Button size="sm" variant="primary" type="button" disabled={well === start} loading={save.isPending} onClick={() => { setErr(''); save.mutate(); }}>Save the survey</Button>{well !== start && <span className="text-xs text-warning">Not saved</span>}</div>}
    </div>
  );
}
