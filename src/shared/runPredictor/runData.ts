// A deployment simulation as the app keeps it (6z.78): units of the app (ft, lb, in, pcf, psi), turned into the engine's metric
// input here, with the checks around it. A simulation keeps its own copy of the well, wire and string, so a later change
// to any of them does not change what was predicted.
import { MAX_ROWS, PART_KINDS, type PartKind, type Row } from '../diagram';
import { calculate, defaultOperationInputs, displacedKg, solver, specialCalc } from './engine';
import { runStatus, winchRows, type RunStatus, type WinchRow } from './runStatus';
import type { RunPredictorInput, RunPredictorResult, SpecialCalc } from './types';
import { FT, LB, ftToM, kgToLb, kgKmToLbKft, lbKftToKgKm, lbToKg, mToFt, pcfToKgm3, steelWireDefaults, stretchImpToSi, stretchSiToImp, whpForceKgf } from './units';

/* ------------------------------------------------------------------ small readers */
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, n = 120) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v: unknown): number | null => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const between = (v: unknown, lo: number, hi: number): number | null => { const n = num(v); return n === null ? null : Math.min(hi, Math.max(lo, n)); };
const or = (v: number | null, d: number) => (v === null ? d : v);
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export const ENGINE_VERSION = '1.1.0';
/** Share of the weak point lost per °F over 70 °F, from the four Cerberus reports (0.91 at 269 °F). */
const WP_WARM = 0.0005;
const BBL = 0.158987294928;   // m3
export const DEFAULT_LIMIT_PCT = 50;

export interface SurveyRow { md_ft: number; inc_deg: number; azi_deg: number }
export interface GeometryRow { top_ft: number; length_ft: number; desc: string; id_in: number | null }
export interface FluidRow { top_ft: number; bottom_ft: number; name: string; density_pcf: number; visc_cp?: number; factor?: number; gas_sg?: number }
export interface WellData { depth_ref: 'top' | 'bottom'; survey: SurveyRow[]; geometry: GeometryRow[]; fluids: FluidRow[] }
/** A part of the string: a Tool String Diagram row (6z.80), and the friction its rollers take off. */
export interface RunTool extends Row { rollers_pct: number; side_lb?: number; jar_low_lb?: number; jar_high_lb?: number }
const KIND_WORDS: [RegExp, PartKind][] = [[/rope ?socket|cable ?head/i, 'rope_socket'], [/roller/i, 'roller_stem'], [/stem|weight bar|sinker/i, 'stem'], [/knuckle/i, 'knuckle'], [/swivel/i, 'swivel'], [/accelerator/i, 'accelerator'], [/tubular jar/i, 'jar_tubular'],
  [/hyd\w* jar/i, 'jar_hyd'], [/spring jar/i, 'jar_spring'], [/jar/i, 'jar_mech'], [/cross ?over|x-?over/i, 'tool_crossover'], [/gauge cutter/i, 'gauge_cutter'], [/pulling|running|shifting|\bgs\b|\bjdc\b/i, 'pulling_tool'], [/impression|\blib\b/i, 'impression_block'],
  [/blind box/i, 'blind_box'], [/bailer/i, 'bailer'], [/finder|grab/i, 'wire_finder'], [/plug|prong/i, 'plug_prong']];
/** The part type of a name, for strings kept before they were diagram rows. */
export const kindOfName = (name: string): PartKind => KIND_WORDS.find(([re]) => re.test(name))?.[1] ?? 'service_tool';
const given = (k: string, v: unknown, hi: number) => { const n = between(v, 0, hi); return n ? { [k]: n } : {}; };
/** A string part read back, from a diagram row, a Preparation toolstring part or an older simulation. */
export function toTool(v: unknown): RunTool {
  const t = obj(v), name = str(t.name, 80) || str(t.component, 80) || 'Part', k = t.kind as PartKind;
  return {
    part_id: str(t.part_id, 40) || null, kind: PART_KINDS[k]?.family === 'tool' ? k : kindOfName(name), name, rating_psi: null, service: null,
    id_in: between(t.id_in, 0, 12), od_in: between(t.od_in, 0, 12), fn_in: between(t.fn_in, 0, 12), fn_lower_in: between(t.fn_lower_in, 0, 12), top_conn: str(t.top_conn, 60) || null, bottom_conn: str(t.bottom_conn, 60) || null,
    length_ft: between(t.length_ft, 0, 60), weight_lb: between(t.weight_lb, 0, 5000), stroke_ft: between(t.stroke_ft, 0, 60), rams: null, rollers_pct: or(between(t.rollers_pct, 0, 100), 0), ...given('side_lb', t.side_lb, 5000), ...given('jar_low_lb', t.jar_low_lb, 20000), ...given('jar_high_lb', t.jar_high_lb, 20000),
  };
}
export interface RunWire {
  serial: string; grade: string; dia_in: number | null; mbl_lb: number | null; limit_pct: number;
  /** null: worked out for solid steel wire (never for braided line, where it has to be typed). */
  weight_lb_kft: number | null; stretch_ft_kft_klb: number | null; braided: boolean;
  /** null: worked out from the weight in air. */
  water_lb_kft: number | null; max_temp_f: number | null; min_sheave_in: number | null;
}
export interface RunFacts { drss_no: string; ticket_no: string; client: string; well: string; field: string; rig: string; unit_number: string; date: string; prepared_by: string; comments: string }
export interface RunOp {
  siwhp_psi: number | null; sbf_rih_lb: number; sbf_pooh_lb: number; max_depth_ft: number | null;
  wp_low_lb: number | null; wp_high_lb: number | null; mu_band_pct: number; rho_band_pct: number; tool_margin_lb: number;
  speed_rih_fpm: number; speed_pooh_fpm: number; rate_rih_bpm: number; rate_pooh_bpm: number; visc_cp: number; tractor_lb: number; winch_lb: number | null;
  temp_surface_f: number | null; temp_bottom_f: number | null; profile: RunProfileRow[];
  /** 6z.82, from the Cerberus guide. */
  wp_factor_pct: number; crush_threshold_pct: number; crush_caution: number; crush_warning: number; slack_lb: number; ecc: number; rough_in: number; force_in_lb: number; force_out_lb: number; stretch: 'true' | 'effective'; gas: boolean;
  top_ft: number | null; step_ft: number | null; fine_from_ft: number | null; fine_to_ft: number | null; fine_step_ft: number | null; side_from_ft: number | null; side_to_ft: number | null;
  max_speed_fpm: number; pump: { bpm: number; psi: number }[]; wps_normal_pct: number; wps_break_pct: number; read_lb: number | null; read_dir: 'in' | 'out'; read_ft: number | null;
}
/** Conditions down to a depth, when they change on the way (pumping down). Rates: + pumped down, − producing up. */
export interface RunProfileRow { dir: 'in' | 'out'; to_ft: number; speed_fpm: number; whp_psi: number; rate_bpm: number; tractor_lb: number }
export interface RunFriction { wire: number; wire_out: number; tools: number; tools_out: number; factor: number; sections?: { to_ft: number; in: number; out: number }[] }
/** A weight read on a job, with the speed of the line, and the pump's rate and pressure when they were logged. */
export interface FieldPoint { ft: number; lb: number; dir: 'in' | 'out'; fpm?: number; bpm?: number; psi?: number }
/** One logged run; `off` leaves it out of the fit. */
export interface FieldRun { name: string; points: FieldPoint[]; off?: boolean }
export const MAX_FIELD_RUNS = 12, MAX_FIELD_POINTS = 5000;
/** What was planned before values from real runs were put in (6z.85). */
export interface RunPlanned { friction: RunFriction; sbf_rih_lb: number; sbf_pooh_lb: number; factors: (number | null)[]; own_out: boolean; from: string }
export const SENS_PARAMS = ['depth', 'friction_in', 'friction_out', 'whp', 'density', 'flow_in', 'speed_in', 'string', 'force_in', 'mbl'] as const;
export type SensParam = (typeof SENS_PARAMS)[number];
export interface SensSetup { a: SensParam; av: number[]; b: SensParam | null; bv: number[] }
export interface RunData {
  facts: RunFacts; job_id: string | null; run_no: number | null; well_id: string | null; well_source: string;
  well: WellData; wire: RunWire; tools: RunTool[]; op: RunOp; friction: RunFriction;
  /** Pulling out, when the fluids are not the same. */
  fluids_out?: FluidRow[]; real?: FieldRun[]; planned?: RunPlanned; sens?: SensSetup;
}

export const EMPTY_FACTS: RunFacts = { drss_no: '', ticket_no: '', client: '', well: '', field: '', rig: '', unit_number: '', date: '', prepared_by: '', comments: '' };
export const emptyWell = (): WellData => ({ depth_ref: 'bottom', survey: [], geometry: [], fluids: [] });
export const emptyRun = (): RunData => ({
  facts: { ...EMPTY_FACTS }, job_id: null, run_no: null, well_id: null, well_source: '', well: emptyWell(),
  wire: { serial: '', grade: '', dia_in: null, mbl_lb: null, limit_pct: DEFAULT_LIMIT_PCT, weight_lb_kft: null, stretch_ft_kft_klb: null, braided: false, water_lb_kft: null, max_temp_f: null, min_sheave_in: null },
  tools: [], op: { siwhp_psi: null, sbf_rih_lb: 44, sbf_pooh_lb: 44, max_depth_ft: null, wp_low_lb: null, wp_high_lb: null, mu_band_pct: 10, rho_band_pct: 5, tool_margin_lb: 100,
    speed_rih_fpm: 100, speed_pooh_fpm: 100, rate_rih_bpm: 0, rate_pooh_bpm: 0, visc_cp: 1, tractor_lb: 0, winch_lb: null, temp_surface_f: null, temp_bottom_f: null, profile: [],
    wp_factor_pct: 70, crush_threshold_pct: 25, crush_caution: 2, crush_warning: 3, slack_lb: 0, ecc: 0.75, rough_in: 0.00186, force_in_lb: 0, force_out_lb: 0, stretch: 'true', gas: false, top_ft: null, step_ft: null, fine_from_ft: null, fine_to_ft: null, fine_step_ft: null, side_from_ft: null, side_to_ft: null,
    max_speed_fpm: 300, pump: [], wps_normal_pct: 50, wps_break_pct: 80, read_lb: null, read_dir: 'out', read_ft: null },
  friction: { wire: 0.3, wire_out: 0.25, tools: 0.3, tools_out: 0.25, factor: 1 },
});

/* ------------------------------------------------------------------ reading saved or uploaded data */
export const MAX_STATIONS = 2000;
/** Puts a survey in order: by depth, one row a depth, from 0. Returns what is wrong with it, if anything. */
export function cleanSurvey(v: unknown): { survey: SurveyRow[] } | { error: string } {
  const rows = arr(v);
  if (rows.length > MAX_STATIONS) return { error: `A survey has at most ${MAX_STATIONS.toLocaleString('en-US')} stations` };
  const out: SurveyRow[] = [];
  for (const [i, r0] of rows.entries()) {
    const r = obj(r0), md = num(r.md_ft), inc = num(r.inc_deg), azi = num(r.azi_deg);
    if (md === null || inc === null || azi === null) return { error: `Station ${i + 1}: depth, inclination and azimuth are needed` };
    if (md < 0 || md > 60000) return { error: `Station ${i + 1}: the depth is 0 to 60,000 ft` };
    if (inc < 0 || inc > 180) return { error: `Station ${i + 1}: the inclination is 0 to 180°` };
    if (azi < -360 || azi > 360) return { error: `Station ${i + 1}: the azimuth is 0 to 360°` };
    out.push({ md_ft: round(md, 3), inc_deg: round(inc, 3), azi_deg: round((azi + 360) % 360, 3) });
  }
  out.sort((a, b) => a.md_ft - b.md_ft);
  for (let i = 1; i < out.length; i++) if (out[i].md_ft === out[i - 1].md_ft) {
    if (out[i].inc_deg !== out[i - 1].inc_deg || out[i].azi_deg !== out[i - 1].azi_deg) return { error: `Two different stations at ${out[i].md_ft} ft` };
    out.splice(i--, 1);
  }
  if (out.length && out[0].md_ft > 0) out.unshift({ md_ft: 0, inc_deg: 0, azi_deg: 0 });
  return { survey: out };
}
export function cleanFluids(v: unknown): { fluids: FluidRow[] } | { error: string } {
  const fluids: FluidRow[] = [];
  for (const f0 of arr(v).slice(0, 20)) {
    const f = obj(f0), top = num(f.top_ft), bot = num(f.bottom_ft), d = num(f.density_pcf);
    if (top === null && bot === null && !str(f.name)) continue;
    if (top === null || top < 0 || bot === null || bot <= top) return { error: 'Fluids: each row needs its top and a deeper bottom' };
    if (d === null || d < 0 || d > 200) return { error: 'Fluids: the density is 0 (gas) to 200 pcf' };
    const visc = between(f.visc_cp, 0.005, 1000), factor = between(f.factor, 0.1, 3), sg = between(f.gas_sg, 0.5, 2);
    fluids.push({ top_ft: round(top), bottom_ft: round(bot), name: str(f.name, 60), density_pcf: round(d, 3), ...(visc ? { visc_cp: visc } : {}), ...(factor && factor !== 1 ? { factor } : {}), ...(sg ? { gas_sg: sg } : {}) });
  }
  fluids.sort((a, b) => a.top_ft - b.top_ft);
  for (let i = 1; i < fluids.length; i++) if (fluids[i].top_ft < fluids[i - 1].bottom_ft) return { error: 'Fluids: the rows overlap' };
  return { fluids };
}
export function cleanWell(v: unknown): { well: WellData } | { error: string } {
  const o = obj(v), s = cleanSurvey(o.survey);
  if ('error' in s) return s;
  const geometry: GeometryRow[] = [];
  for (const g0 of arr(o.geometry).slice(0, 60)) {
    const g = obj(g0), top = num(g.top_ft), len = num(g.length_ft), id = num(g.id_in);
    if (top === null && len === null && !str(g.desc)) continue;
    if (top === null || top < 0 || len === null || len <= 0) return { error: 'Casing and tubing: each row needs its top and its length' };
    if (id !== null && (id <= 0 || id > 60)) return { error: 'Casing and tubing: the ID is in inches' };
    geometry.push({ top_ft: round(top), length_ft: round(len), desc: str(g.desc, 60), id_in: id });
  }
  const f = cleanFluids(o.fluids);
  if ('error' in f) return f;
  return { well: { depth_ref: o.depth_ref === 'top' ? 'top' : 'bottom', survey: s.survey, geometry, fluids: f.fluids } };
}
export function cleanRun(v: unknown): { data: RunData } | { error: string } {
  const o = obj(v), w = cleanWell(o.well);
  if ('error' in w) return w;
  const f = obj(o.facts), wire = obj(o.wire), op = obj(o.op), fr = obj(o.friction);
  if (arr(o.tools).length > MAX_ROWS) return { error: `A string has at most ${MAX_ROWS} parts` };
  const facts = { ...EMPTY_FACTS };
  for (const k of Object.keys(facts) as (keyof RunFacts)[]) facts[k] = str(f[k], k === 'comments' ? 500 : 120);
  const D = emptyRun(), wIn = or(between(fr.wire, 0, 1), D.friction.wire), tIn = or(between(fr.tools, 0, 1), D.friction.tools);
  const profile: RunProfileRow[] = [];
  for (const r0 of arr(op.profile).slice(0, 60)) {
    const r = obj(r0), to = between(r.to_ft, 1, 60000);
    if (to === null) continue;
    profile.push({ dir: r.dir === 'out' ? 'out' : 'in', to_ft: round(to), speed_fpm: or(between(r.speed_fpm, 0, 2000), 0), whp_psi: or(between(r.whp_psi, 0, 30000), 0), rate_bpm: or(between(r.rate_bpm, -100, 100), 0), tractor_lb: or(between(r.tractor_lb, 0, 10000), 0) });
  }
  profile.sort((a, b) => (a.dir === b.dir ? a.to_ft - b.to_ft : a.dir === 'in' ? -1 : 1));
  const out = o.fluids_out === undefined || o.fluids_out === null ? null : cleanFluids(o.fluids_out);
  if (out && 'error' in out) return { error: out.error.replace('Fluids', 'Fluids pulling out') };
  // one run only, in `field`, in a simulation kept before 6z.85
  let room = MAX_FIELD_POINTS;
  const real = (o.real === undefined && o.field ? [o.field] : arr(o.real)).slice(0, MAX_FIELD_RUNS).flatMap((r0): FieldRun[] => {
    const r = obj(r0), points = arr(r.points).slice(0, Math.min(1200, room)).flatMap((p0): FieldPoint[] => {
      const p = obj(p0), ft = between(p.ft, 0, 60000), lb = between(p.lb, -5000, 50000), fpm = between(p.fpm, 0, 3000), bpm = between(p.bpm, 0, 200), psi = between(p.psi, 0, 30000);
      return ft === null || lb === null ? [] : [{ ft: round(ft, 1), lb: round(lb, 1), dir: p.dir === 'out' ? 'out' : 'in', ...(fpm ? { fpm: Math.round(fpm) } : {}), ...(bpm === null ? {} : { bpm: round(bpm, 1), psi: Math.round(psi ?? 0) }) }];
    });
    room -= points.length;
    return points.length ? [{ name: str(r.name, 120), points, ...(r.off === true ? { off: true } : {}) }] : [];
  });
  const sn = obj(o.sens), isP = (v: unknown): v is SensParam => SENS_PARAMS.includes(v as SensParam), nums = (v: unknown, n: number) => arr(v).map(num).filter((x): x is number => x !== null).slice(0, n);
  const sens = isP(sn.a) && nums(sn.av, 10).length ? { a: sn.a, av: nums(sn.av, 10), b: isP(sn.b) && sn.b !== sn.a ? sn.b : null, bv: nums(sn.bv, 5) } : null;
  const readSections = (v: unknown) => arr(v).slice(0, 30).flatMap((r0) => { const r = obj(r0), to = between(r.to_ft, 1, 60000), i = between(r.in, 0, 1), u = between(r.out, 0, 1); return to === null || i === null || u === null ? [] : [{ to_ft: round(to), in: i, out: u }]; }).sort((p, q) => p.to_ft - q.to_ft);
  const sections = readSections(fr.sections);
  const pl = obj(o.planned), pf = obj(pl.friction), planned: RunPlanned | null = o.planned ? { friction: { wire: or(between(pf.wire, 0, 1), D.friction.wire), wire_out: or(between(pf.wire_out, 0, 1), D.friction.wire_out), tools: or(between(pf.tools, 0, 1), D.friction.tools), tools_out: or(between(pf.tools_out, 0, 1), D.friction.tools_out), factor: or(between(pf.factor, 0.1, 5), 1), ...(readSections(pf.sections).length ? { sections: readSections(pf.sections) } : {}) },
    sbf_rih_lb: or(between(pl.sbf_rih_lb, 0, 2000), D.op.sbf_rih_lb), sbf_pooh_lb: or(between(pl.sbf_pooh_lb, 0, 2000), D.op.sbf_pooh_lb), factors: arr(pl.factors).slice(0, 60).map((x) => between(x, 0.1, 3)), own_out: pl.own_out === true, from: str(pl.from, 200) } : null;
  const pump = arr(op.pump).slice(0, 30).flatMap((r0) => { const r = obj(r0), q = between(r.bpm, 0, 100), w = between(r.psi, 0, 30000); return q === null || w === null ? [] : [{ bpm: q, psi: w }]; }).sort((p, q) => p.bpm - q.bpm);
  const O = D.op, n = (k: keyof RunOp, lo: number, hi: number) => or(between(op[k], lo, hi), O[k] as number), nn = (k: keyof RunOp, lo: number, hi: number) => between(op[k], lo, hi);
  return { data: {
    facts, job_id: str(o.job_id, 60) || null, run_no: between(o.run_no, 1, 99), well_id: str(o.well_id, 60) || null, well_source: str(o.well_source, 200), well: w.well,
    wire: { serial: str(wire.serial, 80), grade: str(wire.grade, 80), dia_in: between(wire.dia_in, 0.02, 1), mbl_lb: between(wire.mbl_lb, 1, 100000), limit_pct: or(between(wire.limit_pct, 10, 90), DEFAULT_LIMIT_PCT),
      weight_lb_kft: between(wire.weight_lb_kft, 1, 2000), stretch_ft_kft_klb: between(wire.stretch_ft_kft_klb, 0.01, 100), braided: wire.braided === true,
      water_lb_kft: between(wire.water_lb_kft, 1, 2000), max_temp_f: between(wire.max_temp_f, 50, 1000), min_sheave_in: between(wire.min_sheave_in, 1, 60) },
    tools: arr(o.tools).map(toTool),
    op: { siwhp_psi: between(op.siwhp_psi, 0, 30000), sbf_rih_lb: or(between(op.sbf_rih_lb, 0, 2000), D.op.sbf_rih_lb), sbf_pooh_lb: or(between(op.sbf_pooh_lb, 0, 2000), D.op.sbf_pooh_lb),
      max_depth_ft: between(op.max_depth_ft, 1, 60000), wp_low_lb: between(op.wp_low_lb, 0, 20000), wp_high_lb: between(op.wp_high_lb, 0, 20000),
      mu_band_pct: or(between(op.mu_band_pct, 0, 50), 10), rho_band_pct: or(between(op.rho_band_pct, 0, 50), 5), tool_margin_lb: or(between(op.tool_margin_lb, 0, 2000), D.op.tool_margin_lb),
      speed_rih_fpm: or(between(op.speed_rih_fpm, 0, 2000), D.op.speed_rih_fpm), speed_pooh_fpm: or(between(op.speed_pooh_fpm, 0, 2000), D.op.speed_pooh_fpm), rate_rih_bpm: or(between(op.rate_rih_bpm, -100, 100), 0), rate_pooh_bpm: or(between(op.rate_pooh_bpm, -100, 100), 0),
      visc_cp: or(between(op.visc_cp, 0.01, 1000), 1), tractor_lb: or(between(op.tractor_lb, 0, 10000), 0), winch_lb: between(op.winch_lb, 1, 100000), temp_surface_f: between(op.temp_surface_f, -60, 250), temp_bottom_f: between(op.temp_bottom_f, -60, 700), profile,
      wp_factor_pct: n('wp_factor_pct', 10, 100), crush_threshold_pct: n('crush_threshold_pct', 0, 100), crush_caution: n('crush_caution', 1, 20), crush_warning: n('crush_warning', 1, 20), slack_lb: n('slack_lb', 0, 2000), ecc: n('ecc', 0, 1), rough_in: n('rough_in', 0, 0.1),
      force_in_lb: n('force_in_lb', -20000, 20000), force_out_lb: n('force_out_lb', -20000, 20000), stretch: op.stretch === 'effective' ? 'effective' : 'true', gas: op.gas === true, top_ft: nn('top_ft', 0, 60000), step_ft: nn('step_ft', 5, 1000), fine_from_ft: nn('fine_from_ft', 0, 60000), fine_to_ft: nn('fine_to_ft', 0, 60000), fine_step_ft: nn('fine_step_ft', 1, 500),
      side_from_ft: nn('side_from_ft', 0, 60000), side_to_ft: nn('side_to_ft', 0, 60000), max_speed_fpm: n('max_speed_fpm', 10, 2000), pump, wps_normal_pct: n('wps_normal_pct', 5, 100), wps_break_pct: n('wps_break_pct', 5, 100), read_lb: nn('read_lb', -5000, 50000), read_dir: op.read_dir === 'in' ? 'in' : 'out', read_ft: nn('read_ft', 1, 60000) },
    // one friction for both ways in a simulation kept before 6z.81
    friction: { wire: wIn, wire_out: or(between(fr.wire_out, 0, 1), fr.wire === undefined ? D.friction.wire_out : wIn), tools: tIn, tools_out: or(between(fr.tools_out, 0, 1), fr.tools === undefined ? D.friction.tools_out : tIn), factor: or(between(fr.factor, 0.1, 5), 1), ...(sections.length ? { sections } : {}) },
    ...(out ? { fluids_out: out.fluids } : {}), ...(real.length ? { real } : {}), ...(planned ? { planned } : {}), ...(sens ? { sens } : {}),
  } };
}

/* ------------------------------------------------------------------ the survey */
const R = Math.PI / 180;
/** TVD (minimum curvature) and dogleg (per 100 ft) at each station. */
export function surveyColumns(s: SurveyRow[]): { tvd: number[]; dls: number[]; north: number[]; east: number[] } {
  const tvd: number[] = [], dls: number[] = [], north: number[] = [], east: number[] = [];
  s.forEach((b, i) => {
    if (!i) { tvd.push(b.md_ft); dls.push(0); north.push(0); east.push(0); return; }
    const a = s[i - 1], dm = b.md_ft - a.md_ft, i1 = a.inc_deg * R, i2 = b.inc_deg * R, a1 = a.azi_deg * R, a2 = b.azi_deg * R;
    const dl = Math.acos(Math.max(-1, Math.min(1, Math.cos(i2 - i1) - Math.sin(i1) * Math.sin(i2) * (1 - Math.cos(a2 - a1)))));
    const rf = dl < 1e-6 ? 1 : (2 / dl) * Math.tan(dl / 2);
    tvd.push(tvd[i - 1] + (dm / 2) * (Math.cos(i1) + Math.cos(i2)) * rf);
    north.push(north[i - 1] + (dm / 2) * (Math.sin(i1) * Math.cos(a1) + Math.sin(i2) * Math.cos(a2)) * rf);
    east.push(east[i - 1] + (dm / 2) * (Math.sin(i1) * Math.sin(a1) + Math.sin(i2) * Math.sin(a2)) * rf);
    dls.push(dm > 0 ? (dl / R) * (100 / dm) : 0);
  });
  return { tvd, dls, north, east };
}
export function surveyTotals(s: SurveyRow[]): { td_ft: number | null; max_inc: number | null; max_dls: number | null; max_dls_ft: number | null; tvd_ft: number | null } {
  if (!s.length) return { td_ft: null, max_inc: null, max_dls: null, max_dls_ft: null, tvd_ft: null };
  const c = surveyColumns(s), k = c.dls.indexOf(Math.max(...c.dls));
  return { td_ft: s[s.length - 1].md_ft, max_inc: Math.max(...s.map((r) => r.inc_deg)), max_dls: round(c.dls[k]), max_dls_ft: s[k].md_ft, tvd_ft: round(c.tvd[c.tvd.length - 1], 1) };
}
/** A dogleg above this is more often a typing mistake than a well. */
export const DLS_CHECK = 15;

/* ------------------------------------------------------------------ the wire */
export function parseWireSize(size: string | null | undefined): number | null {
  const s = String(size ?? '').trim().replace(/\s*(in|")\.?$/i, '');
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  const v = m ? Number(m[1]) / Number(m[2]) : Number(s);
  return Number.isFinite(v) && v > 0 && v < 2 ? round(v, 4) : null;
}
/** Braided line comes in fractions (3/16, 7/32, 1/4); slickline in decimals up to 0.160. */
export const isBraided = (size: string | null | undefined) => /\//.test(String(size ?? '')) || (parseWireSize(size) ?? 0) > 0.165;
export function wireDefaults(w: RunWire): { weight_lb_kft: number | null; stretch_ft_kft_klb: number | null } {
  if (!w.dia_in || w.braided) return { weight_lb_kft: null, stretch_ft_kft_klb: null };
  const d = steelWireDefaults(w.dia_in);
  return { weight_lb_kft: round(kgKmToLbKft(d.wAir), 1), stretch_ft_kft_klb: round(stretchSiToImp(d.stretch), 2) };
}
export const workingLimitLb = (w: RunWire) => (w.mbl_lb ? (w.mbl_lb * w.limit_pct) / 100 : null);

/* ------------------------------------------------------------------ the engine's input */
/** What stops a simulation: without these the numbers would be wrong, not just rough. */
export function missingInputs(d: RunData): string[] {
  const out: string[] = [];
  if (d.well.survey.length < 2) out.push('The well survey (at least two stations)');
  if (!d.wire.dia_in) out.push('The wire size');
  if (!d.wire.mbl_lb) out.push('The wire MBL');
  const def = wireDefaults(d.wire);
  if (d.wire.dia_in && !(d.wire.weight_lb_kft ?? def.weight_lb_kft)) out.push('The weight of the line, from the supplier (braided line is not solid steel)');
  if (d.wire.dia_in && !(d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb)) out.push('The stretch of the line, from the supplier');
  if (!d.tools.length) out.push('The tool string');
  const noWt = d.tools.filter((t) => t.weight_lb === null), noLen = d.tools.filter((t) => !t.length_ft);
  if (noWt.length) out.push(`The weight of ${noWt.length === 1 ? noWt[0].name || 'one part' : `${noWt.length} parts`} in the string`);
  if (noLen.length) out.push(`The length of ${noLen.length === 1 ? noLen[0].name || 'one part' : `${noLen.length} parts`} in the string`);
  if (d.op.siwhp_psi === null) out.push('The wellhead pressure (SIWHP); 0 when there is none');
  return out;
}
/** Weight in water over the weight in air: solid steel, or the usual figure for braided line (more volume for its weight). */
export const waterShare = (w: RunWire) => (w.braided ? 0.827 : 6850 / 7850);
const section = (f: FluidRow) => ({ name: f.name, top: ftToM(f.top_ft), bottom: ftToM(f.bottom_ft), type: f.name, rho: pcfToKgm3(f.density_pcf), visc: f.visc_cp ? f.visc_cp / 1000 : undefined, factor: f.factor, sg: f.gas_sg });
export function toEngine(d: RunData): RunPredictorInput {
  const def = wireDefaults(d.wire), dia = d.wire.dia_in ?? 0;
  const s = d.well.survey.map((r) => ({ md: ftToM(r.md_ft), inc: r.inc_deg, azi: r.azi_deg }));
  // deeper than the survey: the last direction carries on (said in the notes)
  const last = s[s.length - 1], max = d.op.max_depth_ft ? ftToM(d.op.max_depth_ft) : 0;
  if (last && max > last.md + 0.01) s.push({ ...last, md: max });
  const whp = whpForceKgf(d.op.siwhp_psi ?? 0, dia);
  const wAir = lbKftToKgKm(d.wire.weight_lb_kft ?? def.weight_lb_kft ?? 0);
  return {
    well: { loc: d.facts.field, name: d.facts.well, depthRef: d.well.depth_ref, survey: s,
      geometry: d.well.geometry.map((g) => ({ top: ftToM(g.top_ft), desc: g.desc, kind: 'Casing' as const, len: ftToM(g.length_ft), id: g.id_in ?? 0 })),
      sections: d.well.fluids.map(section), ...(d.fluids_out ? { sectionsOut: d.fluids_out.map(section) } : {}) },
    wire: { name: d.wire.serial, dia, breaking: lbToKg(d.wire.mbl_lb ?? 0), maxTension: lbToKg(workingLimitLb(d.wire) ?? 0), wAir, wH2O: d.wire.water_lb_kft ? lbKftToKgKm(d.wire.water_lb_kft) : wAir * waterShare(d.wire), stretch: stretchImpToSi(d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb ?? 0) },
    tools: d.tools.map((t) => ({ name: t.name, len: ftToM(t.length_ft ?? 0), od: t.od_in ?? 0, idd: 0, wt: lbToKg(t.weight_lb ?? 0), rollers: t.rollers_pct > 0, rollersPct: t.rollers_pct, side: t.side_lb ? lbToKg(t.side_lb) : undefined })),
    friction: { def: d.friction.tools, wire: d.friction.wire, out: d.friction.tools_out, wireOut: d.friction.wire_out, factor: d.friction.factor, tool: {}, sections: d.friction.sections?.map((r) => ({ to: ftToM(r.to_ft), in: r.in, out: r.out })) },
    op: { ...defaultOperationInputs(), id: d.facts.drss_no || d.facts.ticket_no || 'run', whpRih: whp, whpPooh: whp, sbfRih: lbToKg(d.op.sbf_rih_lb), sbfPooh: lbToKg(d.op.sbf_pooh_lb),
      wpLow: lbToKg(d.op.wp_low_lb ?? 0), wpHigh: lbToKg(d.op.wp_high_lb ?? 0), useWp: !!d.op.wp_low_lb, maxDepth: max, toolMargin: lbToKg(d.op.tool_margin_lb),
      speedRih: ftToM(d.op.speed_rih_fpm), speedPooh: ftToM(d.op.speed_pooh_fpm), rateRih: d.op.rate_rih_bpm * BBL, ratePooh: d.op.rate_pooh_bpm * BBL, visc: d.op.visc_cp / 1000, tractor: lbToKg(d.op.tractor_lb), sol: lbToKg(workingLimitLb(d.wire) ?? 0),
      surfF: d.op.temp_surface_f, bottomF: d.op.temp_bottom_f, wpWarm: WP_WARM,
      ecc: d.op.ecc, rough: d.op.rough_in * 0.0254, forceIn: lbToKg(d.op.force_in_lb), forceOut: lbToKg(d.op.force_out_lb), stretchEff: d.op.stretch === 'effective', slack: lbToKg(d.op.slack_lb), wpFactor: d.op.wp_factor_pct / 100, gas: d.op.gas, topDepth: ftToM(d.op.top_ft ?? 0), stepMax: d.op.step_ft ? ftToM(d.op.step_ft) : undefined,
      fine: d.op.fine_from_ft !== null && d.op.fine_to_ft !== null && d.op.fine_to_ft > d.op.fine_from_ft && d.op.fine_step_ft ? { from: ftToM(d.op.fine_from_ft), to: ftToM(d.op.fine_to_ft), step: ftToM(d.op.fine_step_ft) } : null, sideFrom: d.op.side_from_ft === null ? undefined : ftToM(d.op.side_from_ft), sideTo: d.op.side_to_ft === null ? undefined : ftToM(d.op.side_to_ft),
      profile: d.op.profile.map((p) => ({ dir: p.dir === 'in' ? (-1 as const) : (1 as const), to: ftToM(p.to_ft), speed: ftToM(p.speed_fpm), whp: whpForceKgf(p.whp_psi, dia), rate: p.rate_bpm * BBL, tractor: lbToKg(p.tractor_lb) })),
      limits: { muLow: d.op.mu_band_pct, muHigh: d.op.mu_band_pct, rhoLow: d.op.rho_band_pct, rhoHigh: d.op.rho_band_pct } },
  };
}

/* ------------------------------------------------------------------ the answer */
export interface RunWarning { level: 'danger' | 'warning' | 'info'; text: string }
export interface RunKpis {
  max_depth_ft: number; max_pooh_lb: number; max_pooh_ft: number; max_pooh_pct: number; limit_lb: number; td_rih_lb: number; td_pooh_lb: number;
  min_rih_lb: number; surface_need_lb: number; string_weight_lb: number; no_go_to_ft: number | null; compression_ft: number | null; stretch_ft: number; max_head_pooh_lb: number; max_pooh_high_lb: number;
}
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
/** From which depth the string starts to run in on its own weight against the pressure and the stuffing box: null from
 *  the surface, or the last depth where it still does not. */
function noGoTo(res: RunPredictorResult): number | null {
  let last: number | null = null;
  for (const r of res.rows) if (r.rih <= 0) last = r.D;
  return last;
}
export function runKpis(d: RunData, res: RunPredictorResult): RunKpis {
  const limit = workingLimitLb(d.wire) ?? 0, at = res.rows.find((r) => r.pooh === res.maxPooh) ?? res.rows[res.rows.length - 1], last = res.rows[res.rows.length - 1];
  const lb = (kg: number) => round(kgToLb(kg), 1), ng = noGoTo(res);
  const W = d.tools.reduce((a, t) => a + (t.weight_lb ?? 0), 0);
  return {
    max_depth_ft: round(mToFt(res.maxD), 1), max_pooh_lb: lb(res.maxPooh), max_pooh_ft: round(mToFt(at.D)), max_pooh_pct: limit ? round((kgToLb(res.maxPooh) / limit) * 100, 1) : 0, limit_lb: round(limit, 1),
    td_rih_lb: lb(last.rih), td_pooh_lb: lb(last.pooh), min_rih_lb: lb(res.minRih), string_weight_lb: round(W, 1),
    surface_need_lb: round(kgToLb(whpForceKgf(d.op.siwhp_psi ?? 0, d.wire.dia_in ?? 0)) + d.op.sbf_rih_lb, 1),
    no_go_to_ft: ng === null ? null : round(mToFt(ng)), compression_ft: res.compression === null ? null : round(mToFt(res.compression)),
    stretch_ft: round(mToFt(last.stPooh), 1), max_head_pooh_lb: lb(res.maxPoohHead), max_pooh_high_lb: res.limits ? lb(Math.max(...res.limits.map((l) => l.poohHi))) : lb(res.maxPooh),
  };
}
export function runWarnings(d: RunData, k: RunKpis): RunWarning[] {
  const out: RunWarning[] = [];
  const add = (level: RunWarning['level'], text: string) => out.push({ level, text });
  if (k.no_go_to_ft !== null) add('danger', k.no_go_to_ft === 0
    ? `The string does not go in on its own: it weighs ${whole(k.string_weight_lb)} lb and the wellhead pressure and stuffing box hold up to ${whole(k.surface_need_lb)} lb at surface. Add stem weight`
    : `Running in, the wire goes slack at surface down to ${whole(k.no_go_to_ft)} ft (lowest ${whole(k.min_rih_lb)} lb). Add stem weight`);
  if (k.compression_ft !== null && k.compression_ft > 0) add('danger', `The wire goes slack downhole with the string at ${whole(k.compression_ft)} ft: too steep or too much flow for its weight and friction`);
  if (k.max_pooh_pct > 100) add('danger', `Pulling out needs ${whole(k.max_pooh_lb)} lb, over the wire working limit of ${whole(k.limit_lb)} lb (${d.wire.limit_pct} % of MBL)`);
  else if (k.max_pooh_pct > 85) add('warning', `Pulling out needs ${Math.round(k.max_pooh_pct)} % of the wire working limit`);
  if (k.max_pooh_pct <= 100 && k.max_pooh_high_lb > k.limit_lb) add('warning', `With the friction ${d.op.mu_band_pct} % higher, pulling out needs ${whole(k.max_pooh_high_lb)} lb: over the working limit`);
  const od = Math.max(0, ...d.tools.map((t) => t.od_in ?? 0));
  for (const g of d.well.geometry) if (g.id_in && od >= g.id_in && g.top_ft < k.max_depth_ft) add('danger', `The largest tool OD (${od} in) does not pass ${g.desc || 'the bore'} of ${g.id_in} in at ${whole(g.top_ft)} ft`);
  if (d.op.wp_low_lb && k.max_head_pooh_lb > d.op.wp_low_lb) add('warning', `The pull at the cable head reaches ${whole(k.max_head_pooh_lb)} lb, over the weak point low of ${whole(d.op.wp_low_lb)} lb`);
  return out;
}
/** The smallest bore on the way to the depth of the run. */
export function smallestBore(d: RunData): number | null {
  const depth = d.op.max_depth_ft ?? Infinity, ids = d.well.geometry.filter((g) => g.id_in && g.top_ft < depth).map((g) => g.id_in!);
  return ids.length ? Math.min(...ids) : null;
}
/** What was assumed, always shown next to the answer. */
export function runNotes(d: RunData): string[] {
  const out: string[] = [];
  const s = d.well.survey, td = s.length ? s[s.length - 1].md_ft : 0, depth = d.op.max_depth_ft ?? td;
  if (d.well_source) out.push(d.well_source);
  out.push(`Working limit: ${d.wire.limit_pct} % of MBL`);
  if (d.op.top_ft) out.push(`Checked from ${whole(d.op.top_ft)} ft down: nothing above it is in the answer`);
  if (d.planned) out.push(`Values from real runs: ${d.planned.from}. Planned: friction ${d.planned.friction.wire} in and ${d.planned.friction.wire_out} out, stuffing box ${whole(d.planned.sbf_rih_lb)} lb`);
  if (d.friction.sections?.length) out.push('Friction by depth is used in place of the single figures');
  if (d.fluids_out) out.push('Other fluids pulling out than running in');
  if (d.op.gas) out.push(d.op.temp_surface_f === null || d.op.temp_bottom_f === null ? 'Gas density needs the temperatures: the density typed is used' : 'Gas density worked out from pressure, temperature and gravity, where a gravity is given');
  if (d.op.stretch === 'effective') out.push('Stretch by the effective tension');
  if (d.wire.weight_lb_kft === null && !d.wire.braided) out.push('Wire weight worked out for solid steel of this size');
  if (d.wire.water_lb_kft === null && d.wire.braided && d.well.fluids.length) out.push('Weight of the line in water taken as 82.7 % of its weight in air');
  if (d.wire.stretch_ft_kft_klb === null && !d.wire.braided) out.push('Wire stretch worked out from steel (E = 200 GPa)');
  if (depth > td + 0.1 && s.length) out.push(`The survey ends at ${whole(td)} ft: below it the well carries on at ${s[s.length - 1].inc_deg}°`);
  if (!d.well.fluids.length) out.push('No fluids: gas all the way (no buoyancy)');
  else {
    let reach = 0, gap = false;
    for (const f of d.well.fluids) { if (f.top_ft > reach + 0.1) gap = true; reach = Math.max(reach, f.bottom_ft); }
    if (gap || reach < depth - 0.1) out.push('The fluids do not cover the whole depth: gas (no buoyancy) where there is none');
  }
  const dragged = d.well.fluids.some((f) => f.density_pcf > 0);
  if (dragged && !d.well.geometry.some((g) => g.id_in)) out.push('No casing or tubing ID: the drag of the fluid is left out');
  const heavy = Math.max(0, ...d.well.fluids.map((f) => f.density_pcf)), float = d.tools.filter((t) => t.weight_lb !== null && t.od_in && t.length_ft && heavy > 0 && displacedKg({ name: '', len: ftToM(t.length_ft), od: t.od_in, idd: 0, wt: lbToKg(t.weight_lb) }, pcfToKgm3(heavy)) >= lbToKg(t.weight_lb));
  if (float.length) out.push(`By its OD and weight, ${float.map((t) => t.name).slice(0, 3).join(', ')} would float: check both`);
  out.push(d.op.temp_surface_f === null || d.op.temp_bottom_f === null ? 'No temperatures: no heat in the stretch, and the weak point is not reduced' : `Weak point reduced by ${WP_WARM * 1000} % for each 10 °F over 70 °F`);
  const c = surveyTotals(s);
  if (c.max_dls !== null && c.max_dls > DLS_CHECK) out.push(`Check the survey: ${c.max_dls}° per 100 ft at ${whole(c.max_dls_ft!)} ft`);
  if (d.tools.some((t) => t.od_in === null)) out.push('Some parts have no OD: the bore check leaves them out');
  if (!d.well.geometry.some((g) => g.id_in)) out.push('No casing or tubing ID: the tool OD is not checked against the bore');
  return out;
}
export interface RunAnswer { /** The highest weight pulling out as planned, when values from real runs are in use. */ planned_lb?: number; missing: string[]; result: RunPredictorResult | null; kpis: RunKpis | null; warnings: RunWarning[]; notes: string[]; status: RunStatus | null; winch: WinchRow[] }
export const NO_ANSWER: Omit<RunAnswer, 'missing'> = { result: null, kpis: null, warnings: [], notes: [], status: null, winch: [] };
export function predict(d: RunData): RunAnswer {
  const missing = missingInputs(d);
  if (missing.length) return { missing, ...NO_ANSWER };
  const inp = toEngine(d), result = calculate(inp, { limits: true, pulls: true }), kpis = runKpis(d, result);
  const planned_lb = d.planned ? kgToLb(Math.max(...calculate(toEngine(plannedRun(d)), { coarse: true }).rows.map((r) => r.pooh))) : undefined, warnings = runWarnings(d, kpis);
  if (planned_lb !== undefined && planned_lb > kpis.max_pooh_lb * 1.01) warnings.push({ level: 'warning', text: `Values from real runs give ${whole(kpis.max_pooh_lb)} lb pulling out; as planned it was ${whole(planned_lb)} lb. Use the planned weight for the limits` });
  return { missing, ...(planned_lb === undefined ? {} : { planned_lb }), result, kpis, warnings, notes: runNotes(d), status: runStatus(d, inp, result), winch: winchRows(inp, result.maxD, solver(inp)) };
}
/** What stands now, kept as the plan before values from real runs go in. A plan already kept stays. */
export const planOf = (d: RunData, from: string): RunPlanned => d.planned ? { ...d.planned, from } : { friction: d.friction, sbf_rih_lb: d.op.sbf_rih_lb, sbf_pooh_lb: d.op.sbf_pooh_lb, factors: d.well.fluids.map((f) => f.factor ?? null), own_out: !!d.fluids_out, from };
/** The simulation as it was planned. */
export function plannedRun(d: RunData): RunData {
  const p = d.planned;
  if (!p) return d;
  const { planned: _gone, ...rest } = d, fluids = d.well.fluids.map((f, i) => { const { factor: _f, ...q } = f, was = p.factors[i]; return was ? { ...q, factor: was } : q; });
  void _gone;
  const x: RunData = { ...rest, friction: p.friction, op: { ...d.op, sbf_rih_lb: p.sbf_rih_lb, sbf_pooh_lb: p.sbf_pooh_lb }, well: { ...d.well, fluids } };
  if (!p.own_out) delete x.fluids_out;
  return x;
}
/** What can be kept as defaults: how this unit works, not what belongs to one well or job. */
const DEFAULT_KEYS = ['sbf_rih_lb', 'sbf_pooh_lb', 'mu_band_pct', 'rho_band_pct', 'tool_margin_lb', 'speed_rih_fpm', 'speed_pooh_fpm', 'visc_cp', 'winch_lb', 'temp_surface_f', 'wp_factor_pct', 'crush_threshold_pct', 'crush_caution', 'crush_warning', 'slack_lb', 'ecc', 'rough_in', 'stretch', 'gas', 'step_ft', 'max_speed_fpm', 'wps_normal_pct', 'wps_break_pct'] as const;
export interface RunDefaults { op: Partial<RunOp>; friction: { wire: number; wire_out: number; tools: number; tools_out: number }; limit_pct: number }
export function pickDefaults(d: RunData): RunDefaults {
  const { wire, wire_out, tools, tools_out } = d.friction;
  return { op: Object.fromEntries(DEFAULT_KEYS.map((k) => [k, d.op[k]])) as Partial<RunOp>, friction: { wire, wire_out, tools, tools_out }, limit_pct: d.wire.limit_pct };
}
/** A simulation with the defaults in place; anything unknown or out of range falls back. */
export function applyDefaults(d: RunData, v: unknown): RunData {
  const o = obj(v), op = obj(o.op), fr = obj(o.friction), keep = Object.fromEntries(DEFAULT_KEYS.filter((k) => op[k] !== undefined && (op[k] !== null || d.op[k] === null)).map((k) => [k, op[k]]));
  const c = cleanRun({ ...d, op: { ...d.op, ...keep }, friction: { ...d.friction, ...Object.fromEntries((['wire', 'wire_out', 'tools', 'tools_out'] as const).filter((k) => num(fr[k]) !== null).map((k) => [k, fr[k]])) }, wire: { ...d.wire, limit_pct: num(o.limit_pct) ?? d.wire.limit_pct } });
  return 'error' in c ? d : c.data;
}
export interface RunSpecial { min_string_lb: number | null; string_lb: number; wp_min_lb: number; wp_max_lb: number; wp_ok: boolean }
/** The least string weight that still runs in, and the weak point window. Slower: 30 simulations. */
export function runSpecial(d: RunData, res: RunPredictorResult): RunSpecial {
  const s: SpecialCalc = specialCalc(toEngine(d), res), lb = (k: number) => Math.round(kgToLb(k));
  return { min_string_lb: s.minToolWeight === null ? null : lb(s.minToolWeight), string_lb: lb(s.W0), wp_min_lb: lb(s.wpMin), wp_max_lb: lb(s.wpMax), wp_ok: s.wpOk };
}

/* ------------------------------------------------------------------ from a job */
export interface JobForRun {
  id: string; drss_no: string | null; ticket_no: string | null; well: string | null; field: string | null; rig: string | null; unit_number: string | null; start_date: string | null; client: string | null;
  siwhp_psi: number | null; target_depth_ft: number | null; max_inclination_deg: number | null; max_deviation_depth_ft: number | null; min_restriction_in: number | null; min_restriction_depth_ft: number | null;
  fluid_type: string | null; fluid_weight_pcf: number | null; bht_f?: number | null;
}
/** A path from the job's own figures, for a job whose well has no survey: straight, built to the maximum deviation at its
 *  depth, then held. Rough on purpose, and said so. */
export function wellFromJob(j: JobForRun): { well: WellData; source: string } {
  const td = j.target_depth_ft ?? 0, inc = j.max_inclination_deg ?? 0;
  const well = emptyWell();
  if (td > 0) {
    if (inc <= 0) well.survey = [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: td, inc_deg: 0, azi_deg: 0 }];
    else {
      const at = j.max_deviation_depth_ft && j.max_deviation_depth_ft > 0 && j.max_deviation_depth_ft < td ? j.max_deviation_depth_ft : td * 0.6;
      well.survey = [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: round(at * 0.5), inc_deg: 0, azi_deg: 0 }, { md_ft: round(at), inc_deg: inc, azi_deg: 0 }, { md_ft: td, inc_deg: inc, azi_deg: 0 }];
    }
    if (j.fluid_weight_pcf) well.fluids = [{ top_ft: 0, bottom_ft: td, name: j.fluid_type ?? 'Fluid', density_pcf: j.fluid_weight_pcf }];
  }
  return { well, source: td > 0 ? (inc > 0 ? 'No survey on file: a rough path from the job’s maximum deviation. Add the survey before relying on this' : 'No survey on file: taken as a vertical well. Add the survey before relying on this') : '' };
}
export function runFromJob(j: JobForRun, o: { saved: { id: string; well: WellData } | null; wire: { serial: string; grade: string | null; size: string | null; mbl_lb: number | null } | null; tools: RunTool[]; run_no: number | null; prepared_by: string }): RunData {
  const d = emptyRun(), rough = wellFromJob(j);
  d.facts = { ...EMPTY_FACTS, drss_no: j.drss_no ?? '', ticket_no: j.ticket_no ?? '', client: j.client ?? '', well: j.well ?? '', field: j.field ?? '', rig: j.rig ?? '', unit_number: j.unit_number ?? '', date: j.start_date ?? '', prepared_by: o.prepared_by };
  d.job_id = j.id; d.run_no = o.run_no;
  if (o.saved && o.saved.well.survey.length > 1) { d.well = structuredClone(o.saved.well); d.well_id = o.saved.id; if (!d.well.fluids.length) d.well.fluids = rough.well.fluids; } else { d.well = rough.well; d.well_source = rough.source; if (o.saved) { d.well.geometry = o.saved.well.geometry; if (o.saved.well.fluids.length) d.well.fluids = o.saved.well.fluids; } }
  if (j.min_restriction_in) d.well.geometry = [...d.well.geometry, { top_ft: j.min_restriction_depth_ft ?? 0, length_ft: 1, desc: 'Minimum restriction', id_in: j.min_restriction_in }].sort((a, b) => a.top_ft - b.top_ft);
  if (o.wire) d.wire = { ...d.wire, serial: o.wire.serial, grade: o.wire.grade ?? '', dia_in: parseWireSize(o.wire.size), mbl_lb: o.wire.mbl_lb, braided: isBraided(o.wire.size) };
  d.tools = o.tools;
  d.op.siwhp_psi = j.siwhp_psi; d.op.max_depth_ft = j.target_depth_ft; d.op.temp_bottom_f = j.bht_f ?? null; if (j.bht_f) d.op.temp_surface_f = 80;
  return d;
}

/* ------------------------------------------------------------------ importing a survey */
/** Reads a survey from CSV, tab or space separated text, pasted cells or a LAS file: finds the MD, inclination and azimuth
 *  columns by name, else takes the first three numbers of each row. */
export function parseSurvey(text: string, unit: 'ft' | 'm'): { survey: SurveyRow[]; columns: string; unitHint: 'ft' | 'm' | null } | { error: string } {
  const lines = text.replace(/\r/g, '').split('\n');
  const isLas = lines.some((l) => /^~A/i.test(l.trim()));
  let names: string[] | null = null, unitHint: 'ft' | 'm' | null = null, rows: string[][] = [];
  const hint = (s: string) => { if (/\bft\b|feet|\(f\)/i.test(s)) unitHint = 'ft'; else if (/(\(|\[|\.|\s)m(etres?|eters?)?(\)|\]|\s|$)/i.test(s)) unitHint = 'm'; };
  const split = (l: string) => (/[\t;]/.test(l) ? l.split(/[\t;]/) : /,/.test(l) ? l.split(',') : l.trim().split(/\s+/)).map((x) => x.trim().replace(/^"|"$/g, ''));
  if (isLas) {
    let sec = ''; names = [];
    for (const l of lines) {
      const t = l.trim();
      if (!t || t.startsWith('#')) continue;
      if (t.startsWith('~')) { sec = t[1].toUpperCase(); continue; }
      if (sec === 'C') { const m = /^([^.\s]+)\s*\.(\S*)/.exec(t); if (m) { names.push(m[1]); if (names.length === 1) hint(` ${m[2]} `); } }
      else if (sec === 'A') rows.push(t.split(/\s+/));
    }
  } else {
    const all = lines.filter((l) => l.trim()).map(split);
    const isNum = (x: string) => x !== '' && Number.isFinite(Number(x));
    const first = all.findIndex((r) => r.filter(isNum).length >= 3);
    if (first < 0) return { error: 'No rows with depth, inclination and azimuth were found' };
    // the header is the nearest row above with names we know
    for (let i = first - 1; i >= Math.max(0, first - 4); i--) if (all[i].some((x) => /\b(md|depth)\b|meas/i.test(x)) && all[i].some((x) => /inc|devi|angle/i.test(x))) { names = all[i]; all[i].forEach(hint); if (all[i + 1] && i + 1 < first) hint(` ${all[i + 1][names.findIndex((x) => /\bmd\b|depth|meas/i.test(x))] ?? ''} `); break; }
    rows = all.slice(first);
  }
  const find = (re: RegExp) => names?.findIndex((n) => re.test(n)) ?? -1;
  let md = find(/^(md|dept|depth|mdepth)\b|^md|measured|meas\.? ?d/i), inc = find(/inc|devi|drift|^angle/i), azi = find(/azi|azm|hazi|bearing/i);
  const named = md >= 0 && inc >= 0 && azi >= 0;
  if (names?.length && !named && isLas) return { error: 'The LAS file has no depth, inclination and azimuth curves' };
  if (!named) { md = 0; inc = 1; azi = 2; }
  const k = unit === 'm' ? 1 / FT : 1, out: SurveyRow[] = [];
  for (const r of rows) {
    const v = [r[md], r[inc], r[azi]].map((x) => (x === undefined || x === '' ? NaN : Number(x)));
    if (v.some((x) => !Number.isFinite(x)) || v.some((x) => x <= -999)) continue;   // blank, note or null value
    out.push({ md_ft: v[0] * k, inc_deg: v[1], azi_deg: v[2] });
  }
  if (out.length < 2) return { error: 'No rows with depth, inclination and azimuth were found' };
  const c = cleanSurvey(out);
  if ('error' in c) return c;
  return { survey: c.survey, columns: named ? `${names![md]}, ${names![inc]}, ${names![azi]}` : 'the first three columns', unitHint };
}

export const kgfToLb = (v: number) => v / LB;
export const metresToFt = (v: number) => v / FT;
