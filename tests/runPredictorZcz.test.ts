// Cerberus .zcz files (6z.84). The shape test needs a real file, which holds a client's well: it stays in replica/sources
// (gitignored) and that part is skipped without it.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanRun, emptyRun, predict, type RunData } from '../src/shared/runPredictor/runData';
import { applyZcz, readZcz, writeZcz, zczMissing } from '../src/shared/runPredictor/zcz';
import { zip } from '../src/shared/xlsx';
import { unzip } from '../src/shared/xlsxRead';

const E = emptyRun();
const full = (): RunData => {
  const c = cleanRun({ ...E, facts: { ...E.facts, well: 'TEST "A"/1', field: 'F & G', client: 'Client', comments: 'Note <1>' },
    well: { depth_ref: 'bottom', survey: [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 4000, inc_deg: 2.5, azi_deg: 40 }, { md_ft: 9000, inc_deg: 45.25, azi_deg: 41 }], geometry: [{ top_ft: 0, length_ft: 8000, desc: '4.5 in, 12.6 lb/ft', id_in: 3.958 }, { top_ft: 8000, length_ft: 1000, desc: 'Liner', id_in: 2.992 }],
      fluids: [{ top_ft: 0, bottom_ft: 3000, name: 'Oil', density_pcf: 52.36, visc_cp: 2 }, { top_ft: 3000, bottom_ft: 9000, name: 'Water', density_pcf: 62.31, visc_cp: 0.88, factor: 1.1 }] },
    fluids_out: [{ top_ft: 0, bottom_ft: 9000, name: 'Water', density_pcf: 62.31, visc_cp: 0.88, factor: 1.1 }],
    wire: { serial: '', grade: 'Line 5/16', dia_in: 0.3125, mbl_lb: 11000, limit_pct: 45, weight_lb_kft: 180, water_lb_kft: 148, stretch_ft_kft_klb: 1.4, braided: true, max_temp_f: 350, min_sheave_in: 18 },
    tools: [{ name: 'Rope socket', od_in: 1.5, length_ft: 1, weight_lb: 8 }, { name: 'Stem', od_in: 2.5, length_ft: 10, weight_lb: 250 }, { name: 'Spring jar', kind: 'jar_spring', od_in: 2.5, length_ft: 6, weight_lb: 60, jar_low_lb: 700, jar_high_lb: 1900 }],
    op: { ...E.op, siwhp_psi: 1500, max_depth_ft: 8800, top_ft: 50, sbf_rih_lb: 60, sbf_pooh_lb: 70, wp_low_lb: 3000, wp_high_lb: 3400, wp_factor_pct: 65, crush_threshold_pct: 20, crush_caution: 2.2, crush_warning: 3.3, ecc: 0.6, rough_in: 0.002, max_speed_fpm: 350, stretch: 'effective', winch_lb: 9000, temp_surface_f: 70, temp_bottom_f: 240,
      step_ft: 250, fine_from_ft: 8000, fine_to_ft: 8800, fine_step_ft: 20, side_from_ft: 100, side_to_ft: 8000, force_in_lb: -20, force_out_lb: 30,
      profile: [{ dir: 'in', to_ft: 5000, speed_fpm: 200, whp_psi: 1500, rate_bpm: 0, tractor_lb: 0 }, { dir: 'in', to_ft: 9000, speed_fpm: 120, whp_psi: 1700, rate_bpm: 2.5, tractor_lb: 150 }, { dir: 'out', to_ft: 9000, speed_fpm: 250, whp_psi: 1400, rate_bpm: -0.5, tractor_lb: 0 }] },
    friction: { wire: 0.3, wire_out: 0.25, tools: 0.3, tools_out: 0.25, factor: 1, sections: [{ to_ft: 5000, in: 0.3, out: 0.25 }, { to_ft: 9000, in: 0.35, out: 0.28 }] } });
  if ('error' in c) throw new Error(c.error);
  return c.data;
};
const at = new Date('2026-11-30T10:00:00Z');
const write = (d: RunData) => writeZcz(d, { name: 'Run 1', by: 'Me', at });
const back = async (bytes: Uint8Array) => { const r = await readZcz(bytes), c = cleanRun(applyZcz(emptyRun(), r.part, 'x.zcz')); if ('error' in c) throw new Error(c.error); return { r, d: c.data }; };
const inside = async (bytes: Uint8Array) => unzip(Uint8Array.from(atob(/<EXPORT>(.*)<\/EXPORT>/s.exec(new TextDecoder().decode(bytes))![1]), (c) => c.charCodeAt(0)), true);

describe('a prediction as a .zcz and back', () => {
  it('keeps every figure the file has a place for', async () => {
    const d = full(), { r, d: b } = await back((await write(d)).bytes);
    expect(r.part.name).toBe('Run 1'); expect(r.notes).toEqual([]);
    expect(b.well.survey).toEqual(d.well.survey); expect(b.well.fluids).toEqual(d.well.fluids); expect(b.fluids_out).toEqual(d.fluids_out);
    expect(b.wire).toEqual(d.wire); expect(b.op).toEqual({ ...d.op, speed_rih_fpm: 200, speed_pooh_fpm: 250, rate_pooh_bpm: -0.5, visc_cp: 2 });
    expect(b.friction).toEqual(d.friction);
    const t = (x: RunData) => x.tools.map((p) => [p.name, p.kind, p.od_in, p.length_ft, p.weight_lb, p.jar_low_lb, p.jar_high_lb]);
    expect(t(b)).toEqual(t(d));
    expect(b.facts).toMatchObject({ well: 'TEST "A"/1', field: 'F & G', client: 'Client', comments: 'Note <1>' });
    // the casing is cut where the friction changes
    expect(b.well.geometry.map((g) => [g.top_ft, g.length_ft, g.id_in])).toEqual([[0, 5000, 3.958], [5000, 3000, 3.958], [8000, 1000, 2.992]]);
    expect(Math.abs(predict(b).kpis!.max_pooh_lb - predict(d).kpis!.max_pooh_lb)).toBeLessThan(0.5);
  });
  it('marks every name, so nothing of the same name is replaced, and says what is not in it', async () => {
    const d = full(); d.tools[1].rollers_pct = 50; d.tools[1].side_lb = 40; d.op.pump = [{ bpm: 1, psi: 2 }]; d.friction.tools = 0.2;
    const { bytes, notes } = await write(d), files = await inside(bytes), names = [...files.keys()];
    expect(names).toHaveLength(7); expect(names.filter((n) => n.endsWith('.txt')).every((n) => n.endsWith(' (SLK Ops).txt') && !/["/\\]/.test(n))).toBe(true);
    const index = new TextDecoder().decode(files.get('ZCYIndexFile.xml')); expect(index).toContain('16^^TEST "A"/1 (SLK Ops).txt'); expect(index).toContain('&#xB;');
    expect(notes.join(' ')).toMatch(/rollers.*side force.*friction of the string.*pump rate/s);
  });
  it('is not made without a bore, the ODs and the fluids', async () => {
    const d = full(); d.well.geometry = []; d.well.fluids = []; d.tools[0].od_in = null;
    expect(zczMissing(d)).toEqual(['the casing or tubing ID', 'the OD of 1 part of the string', 'the fluids']);
    await expect(write(d)).rejects.toThrow('The file needs');
  });
  it('keeps the job and the facts already typed', async () => {
    const { r } = await back((await write(full())).bytes), base = { ...emptyRun(), job_id: 'j1', facts: { ...E.facts, well: 'MY-1', drss_no: 'D1' } }, n = applyZcz(base, r.part, 'x.zcz');
    expect(n).toMatchObject({ job_id: 'j1', facts: { well: 'MY-1', drss_no: 'D1', field: 'F & G' }, well_id: null, well_source: 'Well, survey and casing from x.zcz' });
  });
  it('refuses what is not a wireline job', async () => {
    const enc = new TextEncoder(), z = (o: unknown) => zip([{ name: 'a.txt', data: enc.encode(JSON.stringify(o)) }]);
    for (const [b, why] of [[enc.encode('hello'), 'not a Cerberus'], [enc.encode('<EXPORT>AAAA</EXPORT>'), 'not a Cerberus'], [z({ ProjectScenarios: [{ Force: { ApplicationType: 0 } }] }), 'not a wireline'], [z({ x: 1 }), 'no wireline job'], [z({ Tools: Array(31).fill({ Name: 'a' }) }), '31 parts']] as const) await expect(readZcz(b)).rejects.toThrow(why);
  });
});

const REAL = 'replica/sources/cerberus-job.zcz';
describe.skipIf(!existsSync(REAL))('a real file (local)', () => {
  const bytes = existsSync(REAL) ? new Uint8Array(readFileSync(REAL)) : new Uint8Array();
  const json = async (b: Uint8Array) => [...(await inside(b))].filter(([n]) => n.endsWith('.txt')).sort(([a], [c]) => parseInt(a) - parseInt(c)).map(([, v]) => JSON.parse(new TextDecoder().decode(v)) as unknown);
  /** Every path with the type of its value; the rows of a list count once. */
  const shape = (v: unknown, p = '', out = new Map<string, Set<string>>()) => {
    if (Array.isArray(v)) for (const x of v) shape(x, `${p}[]`, out);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) shape(x, `${p}.${k}`, out);
    else (out.get(p) ?? out.set(p, new Set()).get(p)!).add(v === null ? 'null' : typeof v);
    return out;
  };
  it('reads whole, predicts, and gives back the same answer once written and read again', async () => {
    const a = await back(bytes), w = await write(a.d), b = await back(w.bytes);
    expect(a.r.notes).toEqual([]); expect(predict(a.d).missing).toEqual([]);
    expect(b.d).toEqual(a.d); expect(predict(b.d).kpis).toEqual(predict(a.d).kpis); expect(w.notes).toEqual([]);
  });
  it('is written with every field of the real one and no other', async () => {
    const real = await json(bytes), ours = await json((await write((await back(bytes)).d)).bytes);
    expect(ours).toHaveLength(real.length);
    for (const [i, r] of real.entries()) {
      const x = shape(r), y = shape(ours[i]);
      expect([...y.keys()].sort()).toEqual([...x.keys()].sort());
      for (const [k, t] of y) if (!/CheckedOutBy$|ModifiedBy$|\.Operator$/.test(k)) expect([k, [...t].sort()]).toEqual([k, [...x.get(k)!].sort()]);
    }
  });
});
