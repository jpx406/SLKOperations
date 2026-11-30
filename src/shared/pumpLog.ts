// Pump recordings (6z.85): the rate and pressure against time, to read the weights logged while pumping down. A file can hold
// one pump, or the total of several, so several files are added together. bpm and psi.

import { median, num, parseTable, parseTime, type Table } from './winchData';

export interface PumpFile { name: string; t: Table; time: number; date: number; rate: number; psi: number }
export interface PumpPoint { t: number; bpm: number; psi: number }

const find = (h: string[], re: RegExp[]) => {
  for (const r of re) for (let i = h.length - 1; i >= 0; i--) if (r.test(h[i].trim())) return i;
  return -1;
};
export function readPump(name: string, text: string): PumpFile {
  const t = parseTable(text), h = t.header;
  if (!t.data.length) throw new Error(`${name} has no rows of numbers`);
  const time = find(h, [/^time$/i, /date ?time/i, /time/i]), date = find(h, [/^date$/i]);
  // the total, when the file has a column for each pump and their total
  const rate = find(h, [/^((discharge|slurry|pump|flow|total) )*rate( ?\(?bpm\)?)?$/i, /rate/i]), psi = find(h, [/^(treating|well ?head|surface|line).*press/i, /discharge press/i, /press/i]);
  if (time < 0 || rate < 0) throw new Error(`${name} has no time or no rate column`);
  return { name, t, time, date, rate, psi };
}
/** 04/09/2026 is 9 April or 4 September: month first or day first. */
const dayOf = (s: string, monthFirst: boolean): number => {
  const a = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s), b = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (a) return Date.UTC(+a[1], +a[2] - 1, +a[3]) / 1000;
  return b ? Date.UTC(+b[3], (monthFirst ? +b[1] : +b[2]) - 1, monthFirst ? +b[2] : +b[1]) / 1000 : NaN;
};
function points(f: PumpFile, monthFirst: boolean): PumpPoint[] {
  const out: PumpPoint[] = [];
  let last = -Infinity, off = 0;
  for (const r of f.t.data) {
    const cell = (r[f.time] ?? '').trim(), own = /\d[-/.]\d/.test(cell), d = own ? dayOf(cell, monthFirst) : f.date >= 0 ? dayOf(r[f.date] ?? '', monthFirst) : NaN;
    const clock = parseTime(own ? cell.replace(/^\S+\s+/, '') : cell, 'clock'), bpm = num(r[f.rate]), psi = f.psi >= 0 ? num(r[f.psi]) : 0;
    if (!Number.isFinite(clock) || !Number.isFinite(bpm)) continue;
    let t = clock;
    if (Number.isFinite(d)) t += d;
    else { if (t + off < last - 3600) off += 86400; t += off; }
    last = t;
    out.push({ t, bpm: Math.max(0, bpm), psi: Number.isFinite(psi) ? Math.max(0, psi) : 0 });
  }
  return out.sort((a, b) => a.t - b.t);
}
const overlap = (p: PumpPoint[], t0: number, t1: number) => (p.length ? Math.max(0, Math.min(t1, p[p.length - 1].t) - Math.max(t0, p[0].t)) : 0);

/** Every pump together, each 10 s: the rates added, the highest pressure. t0 to t1 are the times of the winch log; `shiftMin`
 *  is added to the pumps' clock. Dates are read month first or day first, whichever falls on the winch log; a file with no
 *  date is laid on its first day. */
export function pumpSeries(files: PumpFile[], t0: number, t1: number, shiftMin = 0): { at: (t: number) => PumpPoint | null; minutes: number } {
  const STEP = 10, sum = new Map<number, PumpPoint>();
  for (const f of files) {
    const read = (monthFirst: boolean) => {
      const p = points(f, monthFirst), dated = p.length > 0 && p[0].t > 1e7, add = shiftMin * 60 + (!dated && t0 > 1e7 ? Math.floor(t0 / 86400) * 86400 : 0);
      return p.map((x) => ({ ...x, t: x.t + add }));
    };
    const a = read(true), b = read(false), use = overlap(a, t0, t1) >= overlap(b, t0, t1) ? a : b, mine = new Map<number, PumpPoint[]>();
    for (const q of use) { const k = Math.floor(q.t / STEP), l = mine.get(k); if (l) l.push(q); else mine.set(k, [q]); }
    for (const [k, l] of mine) { const was = sum.get(k); sum.set(k, { t: k * STEP, bpm: (was?.bpm ?? 0) + median(l.map((q) => q.bpm)), psi: Math.max(was?.psi ?? 0, median(l.map((q) => q.psi))) }); }
  }
  const at = (t: number) => { const k = Math.floor(t / STEP); return sum.get(k) ?? sum.get(k - 1) ?? sum.get(k + 1) ?? null; };
  let n = 0;
  for (const k of sum.keys()) if (k * STEP >= t0 && k * STEP <= t1) n++;
  return { at, minutes: Math.round((n * STEP) / 60) };
}
