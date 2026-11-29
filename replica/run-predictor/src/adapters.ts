/**
 * Adapters: hub rows (D1, imperial) → engine inputs (metric).
 * Target path in the app: src/shared/runPredictor/adapters.ts
 *
 * Sources inside SLK Operations:
 *   tool string  ← Utilities › Toolstring Creator (`toolstrings.items`) or the job's own `jobs.toolstring` (same row shape)
 *   wire         ← WIREGUARD mirror `wg_wires` (serial, grade, size, MBL) + local `wire_specs` (weight, stretch, max tension %)
 *   well         ← Utilities › Well Data (`wells`: survey, geometry, fluid sections), matched to the job by country + well name
 *   operation    ← job fields (siwhp_psi, lubricator / stuffing box) with Run Predictor defaults
 */
import type { FluidSection, GeometryItem, OperationInputs, SurveyStation, Tool, Well, Wire } from './types';
import { defaultOperationInputs } from './engine';
import { ftToM, lbToKg, pcfToKgm3, lbKftToKgKm, stretchImpToSi, whpForceKgf, steelWireDefaults } from './units';

/* ---------- tool string ---------- */

/** One row of `jobs.toolstring` / `toolstrings.items` (ToolstringBuilder, design/components.md). */
export interface HubToolstringRow {
  component: string;          // 'rope socket', 'stem', 'knuckle joint', 'spang jar' … or a library component name
  component_id?: string;      // toolstring_components.id when picked from the library
  od_in?: number;
  id_in?: number;
  length_ft?: number;
  weight_lb?: number;
  rollers?: boolean;
  rollers_pct?: number;
  knuckle?: boolean;
  color?: string;
}

export function toolsFromHubToolstring(rows: HubToolstringRow[]): Tool[] {
  return rows.map((r) => ({
    name: r.component,
    len: ftToM(r.length_ft ?? 0),
    od: r.od_in ?? 0,
    idd: r.id_in ?? 0,
    wt: lbToKg(r.weight_lb ?? 0),
    rollers: !!r.rollers,
    rollersPct: r.rollers_pct ?? 0,
    knuckle: !!r.knuckle || /knuckle/i.test(r.component),
    color: r.color,
  }));
}

/* ---------- wire ---------- */

export interface WgWireRow {
  wire_serial_number: string;
  wire_grade?: string | null;       // 'D58 Super Duplex', 'GD31Mo', 'API 9A'
  wire_size?: string | null;        // '0.125', '0.108', '3/16'
  manufacturer?: string | null;
  rated_mbl_lb?: number | null;
}

/** Local `wire_specs` row: what WIREGUARD does not carry. */
export interface WireSpecRow {
  grade: string;
  size_in: number;
  weight_air_lb_kft?: number | null;
  weight_water_lb_kft?: number | null;
  stretch_ft_kft_klb?: number | null;
  max_tension_pct?: number | null;   // working limit as % of MBL (NESR practice), default 50
  mbl_lb?: number | null;            // fallback when the WIREGUARD row has none
  note?: string | null;
}

export function parseWireSize(size: string | null | undefined): number {
  if (!size) return NaN;
  const s = size.trim().replace(/["in]+$/i, '');
  if (/^\d+\s*\/\s*\d+$/.test(s)) { const [a, b] = s.split('/').map(Number); return a / b; }
  return Number(s);
}

export function wireFromHub(wg: WgWireRow, spec?: WireSpecRow | null): Wire & { assumptions: string[] } {
  const assumptions: string[] = [];
  const dia = spec?.size_in ?? parseWireSize(wg.wire_size);
  if (!(dia > 0)) throw new Error(`wire ${wg.wire_serial_number}: size unknown`);
  const d = steelWireDefaults(dia, wg.rated_mbl_lb ?? spec?.mbl_lb ?? undefined);
  const mbl = wg.rated_mbl_lb ?? spec?.mbl_lb;
  if (!mbl) throw new Error(`wire ${wg.wire_serial_number}: MBL unknown`);
  const breaking = lbToKg(mbl);
  const pct = spec?.max_tension_pct ?? 50;
  if (!spec?.max_tension_pct) assumptions.push(`max tension taken as ${pct} % of MBL`);
  const wAir = spec?.weight_air_lb_kft ? lbKftToKgKm(spec.weight_air_lb_kft) : (assumptions.push('weight from solid-steel area'), d.wAir);
  const wH2O = spec?.weight_water_lb_kft ? lbKftToKgKm(spec.weight_water_lb_kft) : wAir * (6850 / 7850);
  const stretch = spec?.stretch_ft_kft_klb ? stretchImpToSi(spec.stretch_ft_kft_klb) : (assumptions.push('stretch from E = 200 GPa'), d.stretch);
  return {
    name: `${wg.wire_serial_number} · ${wg.wire_grade ?? ''} ${wg.wire_size ?? ''}`.trim(),
    supplier: wg.manufacturer ?? undefined,
    dia, breaking, maxTension: breaking * pct / 100, wAir, wH2O, stretch,
    note: spec?.note ?? undefined, assumptions,
  };
}

/* ---------- well ---------- */

export interface HubWellRow {
  country: string;
  name: string;
  field?: string | null;
  depth_ref?: 'top' | 'bottom' | null;
  survey: { md_ft: number; inc_deg: number; azi_deg: number }[];
  geometry: { top_ft: number; desc: string; kind: GeometryItem['kind']; length_ft: number; id_in?: number | null }[];
  sections: { name: string; top_ft: number; bottom_ft: number; type: string; density_pcf?: number | null; flow_rih?: number | null; flow_pooh?: number | null }[];
}

export function wellFromHub(w: HubWellRow): Well {
  const survey: SurveyStation[] = w.survey.map((s) => ({ md: ftToM(s.md_ft), inc: s.inc_deg, azi: s.azi_deg })).sort((a, b) => a.md - b.md);
  if (!survey.length || survey[0].md > 0) survey.unshift({ md: 0, inc: 0, azi: 0 });
  const geometry: GeometryItem[] = w.geometry.map((g) => ({ top: ftToM(g.top_ft), desc: g.desc, kind: g.kind, len: ftToM(g.length_ft), id: g.id_in ?? 0 }));
  const sections: FluidSection[] = w.sections.map((s) => ({
    name: s.name, top: ftToM(s.top_ft), bottom: ftToM(s.bottom_ft), type: s.type,
    rho: s.density_pcf ? pcfToKgm3(s.density_pcf) : 0, flowRih: s.flow_rih ?? 0, flowPooh: s.flow_pooh ?? 0,
  }));
  return { loc: w.field ?? w.country, name: w.name, depthRef: w.depth_ref ?? 'bottom', survey, geometry, sections };
}

/** A well built from the job alone (no Well Data record yet): vertical to target depth, one casing, one fluid. */
export function wellFromJob(job: { country: string; well?: string | null; target_depth_ft?: number | null; max_inclination_deg?: number | null; target_casing_od?: string | null; fluid_type?: string | null; fluid_weight_pcf?: number | null; min_restriction_in?: number | null }): Well {
  const td = ftToM(job.target_depth_ft ?? 10000);
  const inc = job.max_inclination_deg ?? 0;
  const survey: SurveyStation[] = inc > 0
    ? [{ md: 0, inc: 0, azi: 0 }, { md: td * 0.3, inc: 0, azi: 0 }, { md: td * 0.6, inc, azi: 0 }, { md: td, inc, azi: 0 }]
    : [{ md: 0, inc: 0, azi: 0 }, { md: td, inc: 0, azi: 0 }];
  return {
    loc: job.country, name: job.well ?? 'well', depthRef: 'bottom', survey,
    geometry: [{ top: 0, desc: job.target_casing_od ? `${job.target_casing_od} casing` : 'casing', kind: 'Casing', len: td, id: job.min_restriction_in ?? 0 }],
    sections: [{ name: job.fluid_type ?? 'fluid', top: 0, bottom: td, type: job.fluid_type ?? 'water', rho: job.fluid_weight_pcf ? pcfToKgm3(job.fluid_weight_pcf) : 0 }],
  };
}

/* ---------- operation inputs ---------- */

export function operationInputsFromJob(job: { siwhp_psi?: number | null; ticket_no?: string | null; stuffing_box_type?: string | null }, wire: Wire, overrides: Partial<OperationInputs> = {}): OperationInputs {
  const whp = job.siwhp_psi ? whpForceKgf(job.siwhp_psi, wire.dia) : 0;
  return { ...defaultOperationInputs(), id: job.ticket_no ?? 'job', whpRih: whp, whpPooh: whp, ...overrides };
}
