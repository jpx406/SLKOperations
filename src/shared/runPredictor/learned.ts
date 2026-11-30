// Values learned from real runs (6z.85), kept by line, unit and field. Shown only from three runs up, as a range. They change
// no prediction by themselves.
import { spread, type RunFit, type Spread } from './fieldFit';
import type { RunData, RunWire } from './runData';

export const LEARN_MIN = 3;
export interface LearnedRun { scale: number | null; zero: number | null; sbf: number | null; in: number | null; out: number | null; drag: number | null }
export interface LearnedRow { id: string; run_id: string | null; name: string; well: string; line: string; unit: string; field: string; runs: LearnedRun[]; updated_at: string; updated_by_name?: string; canDelete?: boolean }

/** Lines of the same size and grade are the same line, whatever the drum. */
export const lineOf = (w: RunWire) => (w.dia_in ? `${w.braided ? 'Braided' : 'Wire'} ${w.dia_in} in${w.grade ? ` ${w.grade.trim()}` : ''}` : '');
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

const LIMITS: Record<keyof LearnedRun, [number, number]> = { scale: [0.7, 1.3], zero: [-600, 600], sbf: [0, 2000], in: [0.005, 0.5], out: [0.005, 0.5], drag: [0.2, 2.6] };
export function cleanLearned(v: unknown): LearnedRun[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 12).flatMap((r0): LearnedRun[] => {
    const r = (r0 && typeof r0 === 'object' ? r0 : {}) as Record<string, unknown>;
    const x = Object.fromEntries((Object.keys(LIMITS) as (keyof LearnedRun)[]).map((k) => { const n = r[k]; return [k, typeof n === 'number' && Number.isFinite(n) && n >= LIMITS[k][0] && n <= LIMITS[k][1] ? Math.round(n * 1000) / 1000 : null]; })) as unknown as LearnedRun;
    return Object.values(x).some((n) => n !== null) ? [x] : [];
  });
}
/** The drag the prediction has now, which a fit is found on top of. */
export const dragOf = (d: RunData) => d.well.fluids[0]?.factor ?? 1;
/** What a fitted run gives to keep, the drag over all: nothing from one whose straight hole did not fit. */
export function toLearn(fits: RunFit[], dragNow = 1): LearnedRun[] {
  return cleanLearned(fits.flatMap((f) => {
    const s = f.straight, mu = (k: 'in' | 'out') => { const q = f[k]; return q && !q.atEdge ? q.mu : null; };
    return s?.ok ? [{ scale: s.scaled ? s.scale : null, zero: s.zero, sbf: s.sbf, in: mu('in'), out: mu('out'), drag: f.drag && !f.drag.atEdge ? f.drag.factor * dragNow : null }] : [];
  }));
}
export interface LearnedGroup { key: string; label: string; runs: number; wells: number; scale: Spread | null; sbf: Spread | null; in: Spread | null; out: Spread | null; drag: Spread | null }
/** What is known for this line, unit and field, the closest first. Groups with under three runs are left out. */
export function learnedFor(rows: LearnedRow[], d: RunData): LearnedGroup[] {
  const line = lineOf(d.wire), unit = d.facts.unit_number, field = d.facts.field, is = (r: LearnedRow, k: 'line' | 'unit' | 'field', v: string) => !!v.trim() && same(r[k], v);
  const sets: [string, string, (r: LearnedRow) => boolean][] = [
    ['all', 'This line, unit and field', (r) => is(r, 'line', line) && is(r, 'unit', unit) && is(r, 'field', field)],
    ['line_field', 'This line in this field', (r) => is(r, 'line', line) && is(r, 'field', field)],
    ['line', `This line: ${line}`, (r) => is(r, 'line', line)],
    ['unit', `This unit: ${unit}`, (r) => is(r, 'unit', unit)],
    ['field', `This field: ${field}`, (r) => is(r, 'field', field)],
  ];
  // a copied prediction keeps the same runs: they count once
  const once = rows.filter((r, i) => rows.findIndex((q) => JSON.stringify(q.runs) === JSON.stringify(r.runs)) === i), out: LearnedGroup[] = [], seen = new Set<string>();
  for (const [key, label, f] of sets) {
    const rs = once.filter(f), runs = rs.flatMap((r) => r.runs), ids = rs.map((r) => r.id).join();
    if (runs.length < LEARN_MIN || seen.has(ids)) continue;
    seen.add(ids);
    const of = (k: keyof LearnedRun, dec: number) => { const v = runs.flatMap((r) => (r[k] === null ? [] : [r[k]])); return v.length >= LEARN_MIN ? spread(v, dec) : null; };
    out.push({ key, label, runs: runs.length, wells: new Set(rs.map((r) => r.well.trim().toLowerCase())).size, scale: of('scale', 3), sbf: of('sbf', 0), in: of('in', 3), out: of('out', 3), drag: of('drag', 2) });
  }
  return out;
}
