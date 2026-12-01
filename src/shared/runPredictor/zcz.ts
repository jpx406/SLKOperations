// Cerberus portable jobs, .zcz (6z.84): XML around a base64 zip that holds JSON, one file for each fluid, tool string, well,
// line and job. Reads a wireline job into a simulation, and writes a simulation as a job. Units in the file: ft, lb, in,
// psi, °F, lb/gal, gal/min, ft/min, lb per ft of line, ft of stretch per 1,000 ft per 1,000 lb.
import { MAX_ROWS } from '../diagram';
import { zip } from '../xlsx';
import { unzip } from '../xlsxRead';
import { cleanRun, isBraided, toTool, waterShare, wireDefaults, type FluidRow, type GeometryRow, type RunData, type RunFacts, type RunFriction, type RunOp, type RunProfileRow, type RunTool, type RunWire, type WellData } from './runData';
import { FIELD_DATA, FLUID, FORCE_OPTIONS, PERFORATION, PROFILE, PUMPDOWN, REPORT_ROWS, RESERVOIR, RISERLESS_JAR, SCENARIO_OPTIONS, SECTION, SENSITIVITY, SITE_DATA, TOOL, TORTUOSITY, WELL, WELL_TYPE, WIRELINE } from './zczTemplate';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** The file keeps figures as 32-bit numbers (0.287999987…): back to what was typed. */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(7)) : null);
const n0 = (v: unknown) => num(v) ?? 0;
const pos = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const PPG_PCF = 7.48051948;   // lb/ft³ per lb/gal
const GAL_BBL = 42;
const IN = 1, OUT = -1;
/** Put after every name written, so that bringing the file in never replaces a well, line or string of the same name. */
const MARK = ' (SLK Ops)';
const unmark = (s: string) => (s.endsWith(MARK) ? s.slice(0, -MARK.length) : s);

/* ------------------------------------------------------------------ reading */
/** What a file gave; anything it does not hold is left out. */
export interface ZczPart {
  name: string; facts: Partial<RunFacts>; well?: WellData; wire?: RunWire; tools?: RunTool[]; op: Partial<RunOp>; friction?: RunFriction; fluids_out?: FluidRow[] | null;
}
export interface ZczRead { part: ZczPart; notes: string[]; found: string[] }
const NOT_ZCZ = 'This is not a Cerberus portable file (.zcz)';

async function openZcz(bytes: Uint8Array): Promise<Obj[]> {
  let inner = bytes;
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const m = /<EXPORT>([A-Za-z0-9+/=\s]+)<\/EXPORT>/.exec(new TextDecoder().decode(bytes));
    if (!m) throw new Error(NOT_ZCZ);
    let s: string;
    try { s = atob(m[1].replace(/\s+/g, '')); } catch { throw new Error(NOT_ZCZ); }
    inner = Uint8Array.from(s, (c) => c.charCodeAt(0));
  }
  let files: Map<string, Uint8Array>;
  try { files = await unzip(inner, true); } catch { throw new Error(NOT_ZCZ); }
  const out: Obj[] = [];
  for (const [name, data] of files) if (/\.txt$/i.test(name)) try { out.push(obj(JSON.parse(new TextDecoder().decode(data)))); } catch { throw new Error(`${name} in the file could not be read`); }
  if (!out.length) throw new Error(NOT_ZCZ);
  return out;
}

const readWire = (w: Obj): RunWire => {
  const dia = pos(w.NominalDiameter), name = unmark(str(w.Name)).slice(0, 80), k = (v: unknown) => { const x = pos(v); return x === null ? null : round(x * 1000); };
  return { serial: '', grade: name, dia_in: dia, mbl_lb: pos(w.Strength), limit_pct: 50, weight_lb_kft: k(w.WeightInAir), water_lb_kft: k(w.WeightInWater), stretch_ft_kft_klb: pos(w.Stretch),
    braided: n0(w.Conductors) > 0 || isBraided(String(dia ?? '')), max_temp_f: pos(w.MaxTemperatureRating) === null ? null : Math.round(n0(w.MaxTemperatureRating)), min_sheave_in: pos(w.MinSheaveDiameter) };
};
function readTools(ts: Obj, notes: string[]): RunTool[] {
  const tools = arr(ts.Tools).sort((a, b) => n0(a.OrderInToolString) - n0(b.OrderInToolString));
  if (tools.length > MAX_ROWS) throw new Error(`The tool string has ${tools.length} parts: a simulation takes ${MAX_ROWS}`);
  if (ts.HasRoller === true) notes.push('Rollers are not read: type the friction they take off on the part');
  if (ts.HasAdditionNormalForce === true) notes.push('The side force of a part is not read: type it on the part');
  return tools.map((t) => {
    const od = Math.max(0, n0(t.NominalOD), ...arr(t.Sections).map((s) => n0(s.OutsideDiameter))), jar = obj(obj(t.Feature).Jar);
    const r = toTool({ name: str(t.Name) || 'Part', od_in: od || null, id_in: pos(t.NominalID), length_ft: pos(t.Length), weight_lb: num(t.Weight), top_conn: [str(t.UpperConnSize), str(t.UpperConnType)].filter(Boolean).join(' '), bottom_conn: [str(t.LowerConnSize), str(t.LowerConnType)].filter(Boolean).join(' ') });
    // every part carries jar figures in the file: they mean something on a jar only
    return ts.HasAJar === true && r.kind.startsWith('jar_') && pos(jar.JarFFSLow) ? { ...r, jar_low_lb: n0(jar.JarFFSLow), jar_high_lb: n0(jar.JarFFSHigh) } : r;
  });
}
function readWell(w: Obj, notes: string[]): { well: WellData; friction?: RunFriction; temps: { surface: number; bottom: number } | null } {
  const survey = arr(obj(w.Survey).Datas).map((s) => ({ md_ft: n0(s.Depth), inc_deg: n0(s.Inclination), azi_deg: n0(s.Azimuth) })).sort((a, b) => a.md_ft - b.md_ft);
  const secs = arr(w.Sections).sort((a, b) => n0(a.OrderIndex) - n0(b.OrderIndex)).map((s) => {
    const hole = pos(s.OHHoleSize), od = pos(s.ODia), wt = pos(s.Weight);
    return { top: n0(s.Top), bottom: n0(s.Bottom), id: hole ?? pos(s.IDia), desc: hole ? 'Open hole' : [od ? `${round(od)} in` : 'Bore', wt ? `${round(wt)} lb/ft` : ''].filter(Boolean).join(', '),
      in: hole && n0(s.OHMuIn) >= 0 ? n0(s.OHMuIn) : n0(s.MuIn), out: hole && n0(s.OHMuOut) >= 0 ? n0(s.OHMuOut) : n0(s.MuOut) };
  }).filter((s) => s.bottom > s.top);
  const geometry: GeometryRow[] = secs.map((s) => ({ top_ft: s.top, length_ft: round(s.bottom - s.top), desc: s.desc, id_in: s.id }));
  let friction: RunFriction | undefined;
  if (secs.length) {
    // the smallest bore at each depth is the one the line touches
    const ends = [...new Set(secs.flatMap((s) => [s.top, s.bottom]))].sort((a, b) => a - b), rows: { to_ft: number; in: number; out: number }[] = [];
    for (let i = 1; i < ends.length; i++) {
      const mid = (ends[i - 1] + ends[i]) / 2, at = secs.filter((s) => s.top <= mid && s.bottom >= mid).sort((a, b) => (a.id ?? 99) - (b.id ?? 99))[0], last = rows[rows.length - 1];
      if (!at) continue;
      if (last && last.in === at.in && last.out === at.out) last.to_ft = ends[i]; else rows.push({ to_ft: ends[i], in: at.in, out: at.out });
    }
    const f = rows[0];
    friction = { wire: f.in, wire_out: f.out, tools: f.in, tools_out: f.out, factor: 1, ...(rows.length > 1 ? { sections: rows } : {}) };
  }
  for (const [k, what] of [['FrictionSections', 'Friction sections of the well'], ['Plugs', 'Plugs of the well'], ['Breaks', 'Breaks of the well']] as const) if (arr(w[k]).length) notes.push(`${what} are not read`);
  if (n0(obj(w.WellType).WaterDepth) > 0) notes.push('The riser and the water depth are not read');
  const t = arr(w.Temperatures).map((x) => ({ d: n0(x.Depth), f: n0(x.Temperature) })).sort((a, b) => a.d - b.d);
  if (t.length > 2) notes.push('The temperatures between surface and bottom are not read: a straight line is used');
  return { well: { depth_ref: 'bottom', survey, geometry, fluids: [] }, friction, temps: t.length > 1 && t[t.length - 1].d > t[0].d ? { surface: t[0].f, bottom: t[t.length - 1].f } : null };
}
function readFluids(list: Obj[], notes: string[]): FluidRow[] {
  return list.sort((a, b) => n0(a.TopDepth) - n0(b.TopDepth)).map((r) => {
    const f = obj(r.Fluid), rh = arr(f.RheologyParam)[0] ?? {}, name = unmark(str(f.Name)), ppg = num(r.Density) ?? n0(f.LiquidDensity);
    if (n0(f.FluidType) !== 1) notes.push(`${name || 'A fluid'} is not a plain liquid: check its density and viscosity`);
    else if (n0(f.RheologyModel) > 1) notes.push(`${name || 'A fluid'} is not Newtonian: only its density and one viscosity are used`);
    const visc = pos(rh.NewtonianVisc) ?? pos(rh.PV), factor = pos(f.CorrectionFactor);
    return { top_ft: n0(r.TopDepth), bottom_ft: n0(r.BottomDepth), name, density_pcf: round(ppg * PPG_PCF), ...(visc ? { visc_cp: visc } : {}), ...(factor && factor !== 1 ? { factor } : {}) };
  });
}
function readConditions(F: Obj, part: ZczPart, notes: string[], found: string[]) {
  const op = part.op, profile: RunProfileRow[] = [], changes = new Set<string>();
  for (const s of arr(F.Scenarios)) for (const p of arr(s.ForceParameterProfiles).sort((a, b) => n0(a.OrderIndex) - n0(b.OrderIndex))) {
    const way = n0(p.Direction) || n0(s.Direction), dir = way < 0 ? ('out' as const) : ('in' as const), first = !profile.some((x) => x.dir === dir);
    const row: RunProfileRow = { dir, to_ft: round(n0(p.Bottom), 2), speed_fpm: n0(p.Speed), whp_psi: n0(p.WHP), rate_bpm: round(n0(p.AnnularLiquidRate) / GAL_BBL), tractor_lb: n0(p.TractorForceOnEnd) };
    profile.push(row);
    const sbf = n0(p.StripperFriction), end = n0(p.ForceOnEnd), kS = dir === 'in' ? 'sbf_rih_lb' : 'sbf_pooh_lb', kF = dir === 'in' ? 'force_in_lb' : 'force_out_lb';
    if (first) {
      op[kS] = sbf; op[kF] = end;
      op[dir === 'in' ? 'speed_rih_fpm' : 'speed_pooh_fpm'] = row.speed_fpm;
      op[dir === 'in' ? 'rate_rih_bpm' : 'rate_pooh_bpm'] = row.rate_bpm;
      if (dir === 'in') { op.siwhp_psi = row.whp_psi; op.tractor_lb = row.tractor_lb; } else op.siwhp_psi ??= row.whp_psi;
    } else {
      if (sbf !== op[kS]) changes.add('The stuffing box friction');
      if (end !== op[kF]) changes.add('The force on the end');
    }
    if (n0(p.AnnularGasRate)) notes.push(`A gas rate is not read (${dir === 'in' ? 'running in' : 'pulling out'}, to ${row.to_ft} ft)`);
    if (n0(p.BackTension)) notes.push(`A back tension of ${n0(p.BackTension)} lb is not read`);
  }
  for (const c of changes) notes.push(`${c} changes with depth in the file: the first figure is used`);
  op.profile = profile;
  if (profile.length) found.push(`${profile.length} rows of conditions by depth`);
}

/** Reads a .zcz file. Throws a sentence the user can act on. */
export async function readZcz(bytes: Uint8Array): Promise<ZczRead> {
  const files = await openZcz(bytes), notes: string[] = [], found: string[] = [];
  const projects = files.filter((f) => Array.isArray(f.ProjectScenarios)), project = projects[0], scenarios = project ? arr(project.ProjectScenarios) : [], sc = scenarios[0] ?? {}, F = obj(sc.Force);
  if (project && ((str(project.ProjectType) && project.ProjectType !== 'Force') || (F.ApplicationType !== undefined && F.ApplicationType !== 2))) throw new Error('The job in the file is not a wireline tension job');
  if (projects.length > 1) notes.push(`The file holds ${projects.length} jobs: only ${unmark(str(project.Name))} was read`);
  if (scenarios.length > 1) notes.push('The job has more than one scenario: only the first was read');
  const has = (v: unknown, test: (o: Obj) => boolean) => (Object.keys(obj(v)).length ? obj(v) : files.find(test));
  const W = has(sc.Well, (f) => !!f.Survey), L = has(sc.WL, (f) => f.NominalDiameter !== undefined && f.Strength !== undefined), T = has(sc.ToolString, (f) => Array.isArray(f.Tools));
  if (!W && !L && !T) throw new Error('There is no wireline job, well, line or tool string in the file');
  const part: ZczPart = { name: unmark(str(project?.Name) || str(W?.Name)).slice(0, 120), facts: {}, op: {} }, op = part.op;
  if (W) {
    const r = readWell(W, notes);
    part.well = r.well; part.friction = r.friction;
    if (r.temps) { op.temp_surface_f = r.temps.surface; op.temp_bottom_f = r.temps.bottom; }
    part.facts = { well: unmark(str(W.Name)), field: str(W.Field), client: str(W.Client) };
    found.push(`${r.well.survey.length} survey stations`, `${r.well.geometry.length} casing or tubing row${r.well.geometry.length === 1 ? '' : 's'}`);
  }
  if (L) { part.wire = readWire(L); found.push(`line ${part.wire.grade}`); }
  if (T) { part.tools = readTools(T, notes); found.push(`${part.tools.length} tool string parts`); }
  if (project) {
    const O = obj(F.Options), pct = (v: unknown, d: number) => (pos(v) === null ? d : round(n0(v) * 100, 1));
    if (part.wire) part.wire.limit_pct = pct(O.WorkingLimitSafetyFactor, 50);
    op.wp_low_lb = O.WeakPoint_Included === true ? pos(O.WeakPointLow) : null;
    op.wp_high_lb = O.WeakPoint_Included === true ? pos(O.WeakPointHi) : null;
    op.wp_factor_pct = pct(O.WeakPointSafetyFactor, 70);
    op.crush_threshold_pct = num(O.DrumCrushThresholdPercentage) === null ? 25 : round(n0(O.DrumCrushThresholdPercentage) * 100, 1);
    if (pos(O.DrumCrushCaution)) op.crush_caution = n0(O.DrumCrushCaution);
    if (pos(O.DrumCrushWarning)) op.crush_warning = n0(O.DrumCrushWarning);
    if (num(O.Eccentricity) !== null) op.ecc = n0(O.Eccentricity);
    if (num(O.AnnularRoughness) !== null) op.rough_in = O.UseRoughness === false ? 0 : n0(O.AnnularRoughness);
    if (pos(O.MaxRIHSpeed)) op.max_speed_fpm = n0(O.MaxRIHSpeed);
    op.stretch = O.UseEffectiveForceForStretch === true ? 'effective' : 'true';
    op.winch_lb = pos(obj(F.ReportSettings).WinchPullingCapacity);
    op.top_ft = pos(F.TripStartDepth); op.max_depth_ft = pos(F.TripEndDepth);
    op.step_ft = O.SmartTripMode === false ? pos(O.TripDepthStep) : null;
    const fine = O.SecondDepthStepMode === true;
    op.fine_from_ft = fine ? n0(O.SecondTripDepthStart) : null; op.fine_to_ft = fine ? pos(O.SecondTripDepthEnd) : null; op.fine_step_ft = fine ? pos(O.SecondTripDepthStep) : null;
    const side = O.AdditionalNormalForce_Included === true && O.AdditionalNormalForce_RIH_Included === true;
    op.side_from_ft = side ? n0(O.AdditionalNormalForce_RIH_Top) : null; op.side_to_ft = side ? pos(O.AdditionalNormalForce_RIH_Bottom) : null;
    if (O.UseProjectDefinedCoF === true && num(O.ProjectDefinedCoF_RIH) !== null) { const i = n0(O.ProjectDefinedCoF_RIH), u = n0(O.ProjectDefinedCoF_POOH); part.friction = { wire: i, wire_out: u, tools: i, tools_out: u, factor: 1 }; }
    for (const [k, t] of [['MicroTortuosity_Included', 'Tortuosity'], ['BuckledProductionTubing_Included', 'Buckled tubing'], ['Agitator_Included', 'The agitator'], ['UseStiffStrModel', 'The stiff string model']] as const) if (O[k] === true) notes.push(`${t} is in the file but not in this simulation`);
    if (O.TempCorrection_Included === false) notes.push('The file does not reduce the weak point with heat: here it is reduced when the temperatures are filled in');
    if (arr(obj(F.FieldData).Data).length) notes.push('The field data is not read: use Real weights to open the winch file');
    if (arr(obj(F.Pumpdown).PumpdownRateVsWHPs).length) notes.push('The table of pump rate and wellhead pressure is not read: type it under More inputs');
    readConditions(F, part, notes, found);
    const all = arr(F.WellFluids), fin = readFluids(all.filter((f) => n0(f.Direction) !== OUT), notes), fout = readFluids(all.filter((f) => n0(f.Direction) === OUT), notes), count = fin.length || fout.length;
    if (part.well) part.well.fluids = fin.length ? fin : fout;
    part.fluids_out = fin.length && fout.length && JSON.stringify(fin) !== JSON.stringify(fout) ? fout : null;
    if (fin[0]?.visc_cp) op.visc_cp = fin[0].visc_cp;
    if (count) found.push(`${count} fluid row${count === 1 ? '' : 's'}`);
    if (str(F.ProjectNotes)) part.facts.comments = str(F.ProjectNotes).slice(0, 500);
  }
  // seen here, not when it is saved: a survey or a fluid the app does not take
  const c = cleanRun({ well: part.well, tools: part.tools, op, fluids_out: part.fluids_out ?? undefined });
  if ('error' in c) throw new Error(`The file could not be used. ${c.error}`);
  return { part, notes: [...new Set(notes)], found };
}

/** A simulation with what the file gave in place. The job it belongs to, and the facts typed already, stay. */
export function applyZcz(base: RunData, p: ZczPart, file: string): RunData {
  const facts = { ...base.facts };
  for (const k of ['well', 'field', 'client', 'comments'] as const) if (!facts[k] && p.facts?.[k]) facts[k] = p.facts[k]!;
  const next: RunData = { ...base, facts, op: { ...base.op, ...p.op }, ...(p.wire ? { wire: p.wire } : {}), ...(p.tools ? { tools: p.tools } : {}), ...(p.friction ? { friction: p.friction } : {}),
    ...(p.well ? { well: p.fluids_out !== undefined ? p.well : { ...p.well, fluids: base.well.fluids }, well_id: null, well_source: `Well, survey and casing from ${file}` } : {}) };
  if (p.fluids_out) next.fluids_out = p.fluids_out; else if (p.fluids_out === null) delete next.fluids_out;
  return next;
}

/* ------------------------------------------------------------------ writing */
const ZERO = '00000000-0000-0000-0000-000000000000', STORE = 'da2edbd0-8d9f-403f-9919-90e7ea140dca';   // the program's own local store
const id = () => crypto.randomUUID();
/** A plain grey block, 11 × 35: every part needs a picture. */
function plainPicture(): string {
  const w = 11, h = 35, b = new Uint8Array(54 + w * h * 4), dv = new DataView(b.buffer);
  b[0] = 0x42; b[1] = 0x4d; dv.setUint32(2, b.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true); dv.setUint16(28, 32, true); dv.setUint32(34, w * h * 4, true);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const g = x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 0 : 0xc0; b.set([g, g, g, 0xff], 54 + (y * w + x) * 4); }
  return btoa(String.fromCharCode(...b));
}
const deflate = async (data: Uint8Array) => new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\v/g, '&#xB;');
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/[\u0000-\u001f]/g, ' ').trim();
const OD_TEXT = /^([\d.]+) in(?:, ([\d.]+) lb\/ft)?$/;

/** What stops a file being made, besides what the simulation itself still needs. */
export function zczMissing(d: RunData): string[] {
  const out: string[] = [], noOd = d.tools.filter((t) => !t.od_in).length;
  if (!d.well.geometry.some((g) => g.id_in)) out.push('the casing or tubing ID');
  if (noOd) out.push(`the OD of ${noOd} part${noOd === 1 ? '' : 's'} of the string`);
  if (!d.well.fluids.length) out.push('the fluids');
  return out;
}

/** The simulation as a .zcz file, with what could not be put in it. */
export async function writeZcz(d: RunData, o: { name: string; by: string; at?: Date }): Promise<{ bytes: Uint8Array<ArrayBuffer>; notes: string[] }> {
  const miss = zczMissing(d);
  if (miss.length) throw new Error(`The file needs ${miss.join(', ')}`);
  const at = o.at ?? new Date(), iso = at.toISOString().replace('Z', ''), notes: string[] = [], by = plain(o.by).slice(0, 60), P = d.op;
  const mark = (s: string) => `${plain(s).slice(0, 60)}${MARK}`;
  const meta = (name: string, key: number, dirty = true) => ({ Name: name, ModifiedBy: by, ModifiedDate: iso, DataState: 'IsLocalData', CheckedOutBy: '', CheckedOutByUserId: ZERO, CheckedOutComputer: '', DataStoreId: STORE, DataVersion: 1, AllowSave: true, IsNew: false, ActiveState: 0, SaveAllCollection: false, ParentKey: key, IsDirty: dirty });

  // the line
  const def = wireDefaults(d.wire), air = d.wire.weight_lb_kft ?? def.weight_lb_kft ?? 0, wireId = id();
  const wire = { ...WIRELINE, Conductors: d.wire.braided ? 1 : 0, NominalDiameter: d.wire.dia_in ?? 0, WeightInAir: round(air / 1000, 6), WeightInWater: round((d.wire.water_lb_kft ?? air * waterShare(d.wire)) / 1000, 6),
    Strength: d.wire.mbl_lb ?? 0, Stretch: d.wire.stretch_ft_kft_klb ?? def.stretch_ft_kft_klb ?? 0, DrumCrushCaution: P.crush_caution, DrumCrushWarning: P.crush_warning, MaxTemperatureRating: d.wire.max_temp_f ?? 400,
    SafetyFactorFreeTool: d.wire.limit_pct / 100, SafetyFactorBreakWeakPoint: P.wp_factor_pct / 100, Editable: true, MinSheaveDiameter: d.wire.min_sheave_in ?? -1, OperationalMinSheaveDiameter: -1, OperationalApproved: false,
    Id: wireId, ...meta(mark(d.wire.grade || d.wire.serial || `Wire ${d.wire.dia_in} in`), 8) };
  if (!d.wire.max_temp_f) notes.push('The temperature rating of the line is written as 400 °F: check it');

  // the string
  const stringId = id(), picId = id(), pic = { Id: picId, Data: plainPicture() };
  const tools = d.tools.map((t, i) => {
    const tid = id(), sid = id(), od = t.od_in ?? 0, inner = t.id_in ?? 0, len = t.length_ft ?? 0, wt = t.weight_lb ?? 0;
    return { ...TOOL, NominalOD: od, NominalID: inner, Length: len, Weight: wt, MaximumOD: od, UpperConnSize: t.top_conn ?? '', LowerConnSize: t.bottom_conn ?? '',
      Sections: [{ Id: sid, OutsideDiameter: od, InsideDiameter: inner, Length: len, HydraulicOD: od, Weight: wt, Feature: { Id: sid, Centralizer: { CentralizerArmWidth: 1, CentralizerMaxOD: 1.5, CentralizerMinOD: 1.5, ToolSectionFeatures: null, Id: sid }, Nozzle: [], ToolSection: null }, OrderIndex: 1, Tool: null }],
      Feature: { Id: tid, Packer: { ToolFeatures: null, Id: tid }, Jar: { JarFFSLow: t.jar_low_lb ?? 1800, JarFFSHigh: t.jar_high_lb ?? 4000, JarFFSTolerance: 500, JarImpulseFactor: 5, JarFiringSafetyMargin: 330, JarRigupSafetyMargin: 330, ToolFeatures: null, Id: tid }, PressureDrop: [], FluidSelection: { ToolFeatures: null, Id: tid }, Tool: null },
      ImageId: picId, Image: pic, OrderInToolString: i + 1, ToolStringId: stringId, Id: tid, ...meta(plain(t.name), 0, false) };
  });
  const total = (k: 'length_ft' | 'weight_lb') => round(d.tools.reduce((a, t) => a + (t[k] ?? 0), 0));
  const string = { Tools: tools, HasAdditionNormalForce: false, HasAJar: d.tools.some((t) => !!t.jar_low_lb), HasRoller: false, HasTemperatureRating: false, HasPressureRating: false, Length: total('length_ft'), Weight: total('weight_lb'), Id: stringId, ...meta(mark(`${o.name} string`), 10) };
  if (d.tools.some((t) => t.rollers_pct > 0)) notes.push('The rollers of the string are not written: add them in the tool editor');
  if (d.tools.some((t) => t.side_lb)) notes.push('The side force of a part is not written: add it in the tool editor');

  // the well: casing rows cut where the friction changes
  const wellId = id(), s = d.well.survey, td = Math.max(s.length ? s[s.length - 1].md_ft : 0, P.max_depth_ft ?? 0), depth = Math.max(...d.well.geometry.filter((g) => g.id_in).map((g) => g.top_ft + g.length_ft)), k = d.friction.factor, bySection = d.friction.sections ?? [];
  const muAt = (md: number) => { const r = bySection.find((x) => md <= x.to_ft); return r ?? { in: d.friction.wire, out: d.friction.wire_out }; };
  const sections: Obj[] = [];
  for (const g of d.well.geometry) {
    if (!g.id_in) { notes.push(`${g.desc || 'A casing row'} at ${g.top_ft} ft has no ID and is not written`); continue; }
    const m = OD_TEXT.exec(g.desc), end = g.top_ft + g.length_ft, cuts = [g.top_ft, ...bySection.map((x) => x.to_ft).filter((x) => x > g.top_ft && x < end), end];
    if (g.desc === 'Open hole') notes.push('Open hole is written as a bore of that size');
    else if (!m) notes.push('The OD and weight of the casing are not kept here: a 0.5 in wall is written. They do not change the tension');
    for (let i = 1; i < cuts.length; i++) {
      const mu = muAt((cuts[i - 1] + cuts[i]) / 2);
      sections.push({ Id: id(), ...SECTION, Top: round(cuts[i - 1]), Bottom: round(cuts[i]), ODia: m ? Number(m[1]) : round(g.id_in + 1), IDia: g.id_in, MuIn: round(mu.in * k, 4), MuOut: round(mu.out * k, 4), Weight: m?.[2] ? Number(m[2]) : 0, OrderIndex: sections.length + 1 });
    }
  }
  if (d.friction.tools !== d.friction.wire || d.friction.tools_out !== d.friction.wire_out) notes.push('The friction of the string differs from the wire’s: the file has one, the wire’s is written');
  // the program takes the well as deep as its casing
  if ((P.max_depth_ft ?? td) > depth + 0.1) notes.push(`The casing ends at ${round(depth)} ft, above the depth of the run: make it deeper, or the job stops there`);
  const heat = P.temp_surface_f !== null && P.temp_bottom_f !== null;
  if (!heat) notes.push('There are no temperatures: 60 °F is written at surface and bottom');
  const well = { ...WELL, Depth: depth, Client: d.facts.client, Field: d.facts.field, Info_Location: d.facts.well, TempDepth: depth, Operator: null,
    Reservoir: { Id: wellId, ...RESERVOIR }, Perforation: { Id: wellId, ...PERFORATION }, WellType: { Id: wellId, ...WELL_TYPE },
    Survey: { Id: wellId, Datas: s.map((r, i) => ({ Id: id(), OrderIndex: i + 1, Inclination: r.inc_deg, Azimuth: r.azi_deg, Depth: r.md_ft, TransformAction: 0, Survey: null })), Well: null },
    Formation: { Id: wellId, Layers: [], Well: null }, Sections: sections, TortuosityPoints: TORTUOSITY.map((t) => ({ Id: id(), ...t, DepthTo: depth })),
    Temperatures: [[0, heat ? P.temp_surface_f : 60], [depth, heat ? P.temp_bottom_f : 60]].map(([md, f], i) => ({ Id: id(), Depth: md, Temperature: f, OrderIndex: i, TransformAction: 0, Well: null })),
    Plugs: [], FrictionSections: [], Breaks: [], OceanCurrents: [0, 500].map((md, i) => ({ Id: id(), Depth: md, Direction: 0, Speed: 0, OrderIndex: i, TransformAction: 0, Well: null })), Id: wellId, ...meta(mark(d.facts.well || o.name), 11) };

  // the fluids, each once
  const fluids = new Map<string, Obj & { Id: string; Name: string; LiquidDensity: number }>();
  const fluidOf = (f: FluidRow) => {
    const ppg = round(f.density_pcf / PPG_PCF, 4), visc = f.visc_cp ?? P.visc_cp, key = JSON.stringify([f.name, ppg, visc, f.factor ?? 1]), had = fluids.get(key);
    if (had) return had;
    if (f.density_pcf <= 0 || f.gas_sg) notes.push(`${f.name || 'A gas'} is written as a liquid of its density: change it to a gas in the fluid editor`);
    const fid = id(), base = f.name || `Fluid ${round(ppg, 2)} lb-gal`, used = [...fluids.values()].map((y) => y.Name);
    let name = mark(base);
    for (let i = 2; used.includes(name); i++) name = mark(`${base.slice(0, 55)} ${i}`);
    const own = <T extends object>(v: T) => ({ Id: fid, ...v }), kPl = round(visc * 2.08854e-3, 6);   // consistency, lbf·s/100 ft²
    const x = { ...FLUID, LiquidDensity: Math.max(ppg, 0.01), CorrectionFactor: f.factor ?? 1, Editable: true, ViscometerParam: own(FLUID.ViscometerParam), MultiphaseParam: own(FLUID.MultiphaseParam), EmpiricalParam: own(FLUID.EmpiricalParam),
      RheologyParam: [{ Id: id(), ...FLUID.RheologyParam[0], NewtonianVisc: visc, PV: visc, K: kPl, HB_K: kPl }], Id: fid, ...meta(name, 26) };
    fluids.set(key, x);
    return x;
  };
  const wellFluid = (dir: number) => (f: FluidRow, i: number) => { const x = fluidOf(f); return { Id: id(), Force: null, TopDepth: f.top_ft, BottomDepth: f.bottom_ft, Fluid: { ...x, ParentKey: 0 }, Fluid_Id: x.Id, Density: x.LiquidDensity, Direction: dir, OrderIndex: i + 1, TransformAction: 0 }; };
  const wellFluids = [...(d.fluids_out ?? d.well.fluids).map(wellFluid(OUT)), ...d.well.fluids.map(wellFluid(IN))];

  // the conditions
  const rowsOf = (dir: 'in' | 'out'): RunProfileRow[] => {
    const r = P.profile.filter((p) => p.dir === dir), i = dir === 'in';
    return r.length ? r : [{ dir, to_ft: depth, speed_fpm: i ? P.speed_rih_fpm : P.speed_pooh_fpm, whp_psi: P.siwhp_psi ?? 0, rate_bpm: i ? P.rate_rih_bpm : P.rate_pooh_bpm, tractor_lb: i ? P.tractor_lb : 0 }];
  };
  const scenario = (dir: 'in' | 'out', order: number) => ({ Id: id(), Direction: dir === 'in' ? IN : OUT, FlowPath: 1, UseGLR: false, SpecifyAnnularFlow: false, OrderIndex: order, TripCalcOpt: 3,
    ForceParameterProfiles: rowsOf(dir).map((p, i) => ({ Id: id(), ...PROFILE, Direction: dir === 'in' ? IN : OUT, AnnularLiquidRate: round(p.rate_bpm * GAL_BBL), ForceOnEnd: dir === 'in' ? P.force_in_lb : P.force_out_lb, Speed: p.speed_fpm,
      StripperFriction: dir === 'in' ? P.sbf_rih_lb : P.sbf_pooh_lb, Bottom: p.to_ft, TractorForceOnEnd: p.tractor_lb, WHP: p.whp_psi, ToolstringID: stringId, ToolstringName: string.Name, ToolstrForCalc: string, ToolstrStruct: string, OrderIndex: i + 1 })), TransformAction: 0, Force: null });

  // the job
  const projId = id(), scId = id(), fId = id(), fine = P.fine_step_ft !== null && P.fine_from_ft !== null && P.fine_to_ft !== null, side = P.side_from_ft !== null && P.side_to_ft !== null, title = mark(o.name), own = (v: object) => ({ Id: fId, ...v });
  const force = { ApplicationType: 2, ProjectNotes: d.facts.comments, TripStartDepth: P.top_ft ?? 0, TripEndDepth: P.max_depth_ft ?? td, WellFlowDepth: -1,
    Options: own({ ...FORCE_OPTIONS, WorkingLimitSafetyFactor: d.wire.limit_pct / 100, WeakPoint_Included: !!P.wp_low_lb, WeakPointLow: P.wp_low_lb ?? 0, WeakPointHi: P.wp_high_lb ?? P.wp_low_lb ?? 0, TempCorrection_Included: heat, WeakPointSafetyFactor: P.wp_factor_pct / 100, JarFiringDepth: td,
      AdditionalNormalForce_RIH_Top: side ? P.side_from_ft : 0, AdditionalNormalForce_POOH_Top: side ? P.side_from_ft : 0, AdditionalNormalForce_RIH_Bottom: side ? P.side_to_ft : td, AdditionalNormalForce_POOH_Bottom: side ? P.side_to_ft : td, AdditionalNormalForce_Included: side,
      TripDepthStep: P.step_ft ?? 100, SmartTripMode: P.step_ft === null, SecondDepthStepMode: fine, ...(fine ? { SecondTripDepthStep: P.fine_step_ft, SecondTripDepthStart: P.fine_from_ft, SecondTripDepthEnd: P.fine_to_ft } : {}),
      UseRoughness: P.rough_in > 0, PipeRoughness: P.rough_in, AnnularRoughness: P.rough_in, Eccentricity: P.ecc, MaxRIHSpeed: P.max_speed_fpm, UseEffectiveForceForStretch: P.stretch === 'effective', DrumCrushThresholdPercentage: P.crush_threshold_pct / 100, DrumCrushCaution: P.crush_caution, DrumCrushWarning: P.crush_warning,
      ProjectDefinedCoF_RIH: round(d.friction.wire * k, 4), ProjectDefinedCoF_POOH: round(d.friction.wire_out * k, 4) }),
    ReportSettings: own({ WinchPullingCapacity: P.winch_lb ?? 0, Settings: REPORT_ROWS.map(([pre, mode, order, a, b, response]) => ({ Id: id(), Item: 0, Response: response, DefaultDescription: null, Status: 0, Display: 0, Mode: mode, Limit1: a, Limit2: b, ModePrefix: pre, OrderIndex: order, TransformAction: 0, ForceReportSettings: null })), Force: null }),
    FieldData: own(FIELD_DATA), RiserlessJar: own(RISERLESS_JAR), Pumpdown: own(PUMPDOWN), SensitivitySetting: own({ Mode: 2, PlotGraph: false, PrimaryParameter: 0, SensitivityParam: own(SENSITIVITY), SensitivityMatrix: [] }), Graphs: [],
    Scenarios: [scenario('in', 1), scenario('out', 2)], PipeFluids: [], WellFluids: wellFluids, ForceBuckledTubings: [], ModifiedDatas: [], SaveModifiedDatas: true, Id: fId, ...meta(title, 0, false) };
  if (P.pump.length) notes.push('The table of wellhead pressure by pump rate is not written');
  if (d.real?.length) notes.push('The real weights are not written');
  if (d.sens) notes.push('The sensitivity is not written');
  const so = SCENARIO_OPTIONS, sd = SITE_DATA, sown = <T extends object>(v: T) => ({ Id: scId, ...v });
  const project = { ProjectScenarios: [{ Reel_Id: null, ToolString_Id: stringId, ToolString: string, Well_Id: wellId, Well: well, CT_Id: null, JP_Id: null, WL_Id: wireId, WL: wire, ProjectScenarioFluids: [], Force: force,
    Options: sown({ ...so, ForceOptions: sown(so.ForceOptions), HydraulicOptions: sown(so.HydraulicOptions) }), CTWellSiteData: sown({ ...sd, Geometry: sown(sd.Geometry), JobEquipment: sown(sd.JobEquipment) }), Id: scId, ...meta(`${title} Scenario`, 0, false) }],
  Mode: 2, ProjectType: 'Force', CoverpageInfo: { Id: projId, Title: '', ProjectName: title, CoverpageFor: '', Company: d.facts.client, CoverpageBy: null, Remarks: null, OrderNumber: '', Project: null }, Id: projId, ...meta(title, 0) };

  // the index, then everything in the zip
  const comps: { t: number; kind: string; parent: string; o: { Name: string } }[] = [...[...fluids.values()].map((f) => ({ t: 13, kind: 'Fluid', parent: 'Fluids', o: f })), { t: 15, kind: 'Toolstring', parent: 'Toolstrings', o: string }, { t: 16, kind: 'Well', parent: 'Wells', o: well }, { t: 17, kind: 'Wireline', parent: 'Wirelines', o: wire }];
  const file = (t: number, n: string) => `${t}^^${n}.txt`, inZip = (n: string) => n.replace(/[\\/:*?"<>|]/g, ''), sorted = [...comps].sort((a, b) => (a.o.Name < b.o.Name ? -1 : 1)), p2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${p2(at.getMonth() + 1)}/${p2(at.getDate())}/${at.getFullYear()} ${p2(at.getHours())}:${p2(at.getMinutes())}:${p2(at.getSeconds())}`;
  const el = (tag: string, kids: [string, string][]) => `  <${tag}>\r\n${kids.map(([n, v]) => `    <${n}>${xml(v)}</${n}>\r\n`).join('')}  </${tag}>\r\n`, cols = ['cName', 'cParent', 'cType', 'cDependentNames', 'cDependentTypes', 'cOtherInfo'];
  const shape = (n: string, c: string[]) => `<xs:element name="${n}"><xs:complexType><xs:sequence>${c.map((x) => `<xs:element name="${x}" type="xs:string" minOccurs="0" />`).join('')}</xs:sequence></xs:complexType></xs:element>`;
  const support: [string, string][] = [['XML Index Version', '1.0'], ['Cerberus Company Number', '616'], ['Cerberus Install Version', '14.5.28'], ['Export DataPath', 'C:\\ProgramData\\CTES\\Data'], ['Export Version', '14.5.0.80'], ['Export Date', stamp], ['OS Computer', 'SLK Operations Hub'],
    ['OS Version', '6.2.9200.0'], ['OS Platform', 'Win32NT'], ['OS 64-Bit', 'True'], ['Networked Machine', 'False'], ['XML Parms', 'SilentMode w/Backups EmailWrapper'], ['XML Type', 'Orpheus'], ['XML XFiles', title]];
  const index = '<?xml version="1.0" standalone="yes"?>\r\n<NewDataSet>\r\n  <xs:schema id="NewDataSet" xmlns="" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata"><xs:element name="NewDataSet" msdata:IsDataSet="true" msdata:UseCurrentLocale="true"><xs:complexType><xs:choice minOccurs="0" maxOccurs="unbounded">'
    + `${shape('Support', ['cName', 'cInfo'])}${shape('Components', cols)}${shape('Projects', cols)}</xs:choice></xs:complexType></xs:element></xs:schema>\r\n${support.map(([n, v]) => el('Support', [['cName', n], ['cInfo', v]])).join('')}`
    + comps.map((c) => el('Components', [['cName', c.o.Name], ['cParent', c.parent], ['cType', c.kind], ['cDependentNames', title], ['cDependentTypes', '2'], ['cOtherInfo', file(c.t, c.o.Name)]])).join('')
    + `${el('Projects', [['cName', title], ['cParent', 'Orpheus Projects'], ['cType', 'Orpheus'], ['cDependentNames', sorted.map((c) => c.o.Name).join('\v')], ['cDependentTypes', sorted.map((c) => c.t).join('\v')], ['cOtherInfo', file(2, title)]])}</NewDataSet>`;
  const enc = new TextEncoder(), parts = [...comps.map((c) => ({ name: inZip(file(c.t, c.o.Name)), data: enc.encode(JSON.stringify(c.o)) })), { name: inZip(file(2, title)), data: enc.encode(JSON.stringify(project)) }, { name: 'ZCYIndexFile.xml', data: enc.encode(index) }];
  const z = zip(await Promise.all(parts.map(async (p) => ({ ...p, packed: await deflate(p.data) }))), at);
  let b64 = '';
  for (let i = 0; i < z.length; i += 0x6000) b64 += btoa(String.fromCharCode(...z.subarray(i, i + 0x6000)));
  return { bytes: new Uint8Array(enc.encode(`\ufeff<?xml version="1.0" encoding="utf-8"?><EXPORT>${b64}</EXPORT>`)), notes: [...new Set(notes)] };
}
