import { useQuery } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { FAMILY_OF, MAX_ROWS, diagramChecks, insertIndex, rowFromPart, type DiagramKind, type Part, type Row } from '../../shared/diagram';
import { api } from '../api';
import { Banner, Button, Card, cx } from '../components/ui';
import { Catalogue, RowEditor, Sheet, Totals, type JobFacts } from './Diagrams';

/**
 * The diagram editor without a job: the catalogue, the sheet, the part's details and the checks. Used by the Utilities
 * diagrams and by Deployment Simulation's tool string (6z.80), so both are built and look the same. The rows are the
 * caller's: every change is handed to onRows.
 */
export function DiagramWorkspace({ kind, rows, onRows, job, run, rev, canEdit, start, end, side }: {
  kind: DiagramKind; rows: Row[]; onRows: (rows: Row[]) => void; job: JobFacts; run: number; rev: number; canEdit: boolean;
  /** The toolbar, after Undo and the units, and at its end. */
  start?: ReactNode; end?: ReactNode;
  /** Under the part's details or the totals, for the row picked (null when none). */
  side?: (sel: number | null) => ReactNode;
}) {
  const family = FAMILY_OF[kind];
  const parts = useQuery({ queryKey: ['parts'], queryFn: () => api<Part[]>('/diagrams/parts'), staleTime: 5 * 60_000 });
  const [picked, setSel] = useState<number | null>(null);
  const [history, setHistory] = useState<Row[][]>([]);
  const [unit, setUnit] = useState<'ft' | 'm'>('ft');
  const [error, setError] = useState<string | null>(null);
  const sel = picked != null && rows[picked] ? picked : null;
  const change = (next: Row[], keepSel?: number | null) => {
    if (!canEdit) return;
    setHistory((h) => [...h.slice(-49), rows]);
    if (keepSel !== undefined) setSel(keepSel);
    setError(null); onRows(next);
  };
  const undo = () => { const prev = history[history.length - 1]; if (!prev) return; setHistory((h) => h.slice(0, -1)); setSel(null); onRows(prev); };
  const addPart = (r: Row, at?: number) => {
    if (rows.length >= MAX_ROWS) { setError(`A diagram has at most ${MAX_ROWS} parts`); return; }
    const i = at ?? insertIndex(rows, r.kind);
    change([...rows.slice(0, i), r, ...rows.slice(i)], i);
  };
  const move = (i: number, by: number) => { const j = i + by; if (j < 0 || j >= rows.length) return; const n = [...rows]; [n[i], n[j]] = [n[j], n[i]]; change(n, j); };
  const { siwhp_psi, h2s_ppm, min_restriction_in, wire_in } = job;
  const well = useMemo(() => ({ mpwhp_psi: siwhp_psi, h2s_ppm, min_id_in: min_restriction_in, wire_in }), [siwhp_psi, h2s_ppm, min_restriction_in, wire_in]);
  const checks = useMemo(() => diagramChecks(kind, kind === 'rigup' ? rows : null, kind === 'toolstring' ? [rows] : [], well), [kind, rows, well]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2">
        <Button size="sm" variant="ghost" onClick={undo} disabled={!history.length || !canEdit}><Undo2 aria-hidden className="size-3.5" />Undo</Button>
        <div role="group" aria-label="Units" className="flex rounded-md border border-border-strong p-0.5">
          {(['ft', 'm'] as const).map((u) => <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)} className={cx('h-7 rounded px-2.5 text-xs font-semibold', unit === u ? 'bg-surface-3 text-text' : 'text-text-muted')}>{u}</button>)}
        </div>
        {start}
        <span className="flex-1" />
        {end}
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[14rem_minmax(0,1fr)_18rem]">
        <div className="order-2 xl:order-1">
          <Catalogue family={family} parts={parts.data ?? []} loading={parts.isPending} canEdit={canEdit} well={well} onAdd={(p) => addPart(rowFromPart(p))} />
        </div>
        <div className="order-1 min-w-0 xl:order-2">
          <Sheet kind={kind} run={run} rows={rows} sel={sel} unit={unit} job={job} rev={rev} diagram={null} canEdit={canEdit}
            onSelect={setSel} onMove={move} onChange={change} onDropPart={(pid, at) => { const pt = parts.data?.find((x) => x.id === pid); if (pt) addPart(rowFromPart(pt), at); }} />
        </div>
        <div className="order-3 space-y-4">
          {sel != null ? (
            <RowEditor key={`${sel}`} family={family} row={rows[sel]} index={sel} canEdit={canEdit} onChange={(r) => change(rows.map((x, i) => (i === sel ? r : x)), sel)} onClose={() => setSel(null)} />
          ) : <Totals kind={kind} rows={rows} unit={unit} />}
          {side?.(sel)}
          <Card className="p-4">
            <h2 className="label-caps mb-2 text-text-muted">Checks</h2>
            <ul className="space-y-1.5">
              {checks.map((c) => (
                <li key={c.text} className={cx('grid grid-cols-[1rem_1fr] gap-2 rounded-md px-2.5 py-2 text-xs', c.level === 'ok' ? 'bg-success-subtle' : c.level === 'warning' ? 'bg-warning-subtle' : 'bg-danger-subtle')}>
                  <span aria-hidden className={cx('font-bold', c.level === 'ok' ? 'text-success' : c.level === 'warning' ? 'text-warning' : 'text-danger')}>{c.level === 'ok' ? '✓' : c.level === 'warning' ? '!' : '✕'}</span>
                  <span><span className="sr-only">{c.level === 'ok' ? 'Pass: ' : c.level === 'warning' ? 'Review: ' : 'Fix: '}</span>{c.text}<span className="mt-0.5 block text-text-subtle">{c.cite}</span></span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
