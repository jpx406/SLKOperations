// Benchmark wireline logger text files (6z.85): the 2K board backup (spaces, or commas with no heading), and the Hoistman
// DLOG and HOISLOG. One reading is: clock, E or M (units), a flag, S, U or D, the sign and the depth, speed, tension, more.
// From 1,000 ft the Hoistman logs write the sign against the depth (+5969.50), so columns cannot be counted: each line is
// read by its shape. The columns keep the places HOISLOG always had (depth 4, speed 5, tension 6).

import type { Table } from './winchData';

const ROW = /^(\d{1,2}):(\d{2}):(\d{2}),?\s+([EM])[,\s]*[A-Za-z]?[,\s]*([SUD]),?\s+([+-])\s*(\d+(?:\.\d+)?),?\s+(-?\d+(?:\.\d+)?),?\s+(-?\d+(?:\.\d+)?)/;
const START = /^\s*(?:\d+\s+)?(\d{2})\/(\d{2})\/(\d{2})\s+\d{1,2}:\d{2}:\d{2}/; // 541  21/03/20 02:22:55 in a 2K file
const BEGINS = /Log Begins On:\s*(\d{2})-(\d{2})-(\d{4})/i; // 12-22-2020, month first
const FT = 0.3048;

/** Whether the text is a Benchmark log: most of its first lines with a clock read as readings. */
export function isBenchmark(text: string): boolean {
  const L = text.slice(0, 40000).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\d{1,2}:\d{2}:\d{2}/.test(l)).slice(0, 400);
  const n = L.filter((l) => ROW.test(l)).length;
  return n >= 2 && (n >= L.length * 0.5 || /2K Board Backup|Log Begins On:/i.test(text.slice(0, 2000)));
}

/** The readings as a table, the depth with its sign, dated when the file has a date. */
export function parseBenchmark(text: string): Table {
  const data: string[][] = [], lines = text.split(/\r?\n/), kg = /Tension Units In (?:Kilo|Kg)/i.test(text.slice(0, 5000));
  let day: number | null = null, last = -1, unit = '';
  for (const l0 of lines) {
    const l = l0.trim();
    if (!l) continue;
    const m = ROW.exec(l);
    if (!m) {
      const b = BEGINS.exec(l), s = b ? null : START.exec(l);
      if (b) { day = Date.UTC(+b[3], +b[1] - 1, +b[2]); last = -1; }
      else if (s) { day = Date.UTC(2000 + +s[1], +s[2] - 1, +s[3]); last = -1; }
      continue;
    }
    if (Number(m[7]) > 60000 || Math.abs(Number(m[9])) > 60000) continue; // a damaged line
    const sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
    if (last >= 0 && sec < last - 3600 && day !== null) day += 86_400_000; // past midnight
    last = sec;
    unit ||= m[4];
    const k = m[4] === unit ? 1 : unit === 'E' ? 1 / FT : FT, clock = `${m[1].padStart(2, '0')}:${m[2]}:${m[3]}`;
    const as = (v: string) => (k === 1 ? v : String(+(Number(v) * k).toFixed(2)));
    data.push([day === null ? clock : `${new Date(day).toISOString().slice(0, 10)} ${clock}`, m[4], m[5], m[6], `${m[6] === '-' && Number(m[7]) ? '-' : ''}${as(m[7])}`, as(m[8]), m[9]]);
  }
  const u = unit === 'M' ? ['m', 'm/min'] : ['ft', 'ft/min'];
  return { header: ['Time', 'Unit', 'State', 'Sign', `Depth (${u[0]})`, `Speed (${u[1]})`, `Tension (${kg ? 'kgf' : 'lb'})`], data, delim: 'Benchmark', preview: lines.filter((l) => l.trim()).slice(0, 8).join('\n'), hasHeader: true };
}
