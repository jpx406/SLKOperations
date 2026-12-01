// The parts of Deployment Simulation report that can be chosen. Apart from the PDF (runPdf.ts), which is for the server only:
// it holds the part pictures.
import type { RunData } from './runData';

export const NOT_VALIDATED = 'Planning aid. The calculation has been compared with four Cerberus reports and one SmartOffice run, not with field jobs. It does not replace the job program or the operator’s judgement.';

/** The parts of the report that can be chosen, in the order they print. */
export const REPORT_PARTS = [
  { key: 'reach', group: 'Results', label: 'Reaching depth' },
  { key: 'depth', group: 'Results', label: 'Working at depth' },
  { key: 'tools', group: 'Results', label: 'Tools and wire' },
  { key: 'special', group: 'Results', label: 'Least string weight and weak point window' },
  { key: 'string_drawing', group: 'Results', label: 'Tool string diagram (QAF14010 sheet)' },
  { key: 'weak', group: 'Results', label: 'Contingencies: pulling the weak point' },
  { key: 'jars', group: 'Results', label: 'Jar activation' },
  { key: 'limits', group: 'Results', label: 'Deepest point, weak point, speed, pump rate, curves' },
  { key: 'read', group: 'Results', label: 'A weight read at surface' },
  { key: 'tension_chart', group: 'Graphs', label: 'Surface weight, with the limits' },
  { key: 'head_chart', group: 'Graphs', label: 'Cable head tension' },
  { key: 'stretch_chart', group: 'Graphs', label: 'Stretch and tractor pull' },
  { key: 'pressure_chart', group: 'Graphs', label: 'Pressure and side force' },
  { key: 'force_chart', group: 'Graphs', label: 'Tension along the wire' },
  { key: 'flow_chart', group: 'Graphs', label: 'Fluid speed' },
  { key: 'overpull_chart', group: 'Graphs', label: 'Lowest tension and overpull' },
  { key: 'path', group: 'Graphs', label: 'Well path drawing' },
  { key: 'sens', group: 'Graphs', label: 'Sensitivity' },
  { key: 'field', group: 'Graphs', label: 'Weights of real runs' },
  { key: 'notes', group: 'Winch', label: 'Winch operator’s notes' },
  { key: 'operation', group: 'Input data', label: 'Operation' },
  { key: 'options', group: 'Input data', label: 'Limits and how it is worked out' },
  { key: 'wire', group: 'Input data', label: 'Wire' },
  { key: 'friction', group: 'Input data', label: 'Friction' },
  { key: 'string', group: 'Input data', label: 'Tool string table, with rollers' },
  { key: 'casing', group: 'Input data', label: 'Casing and tubing' },
  { key: 'fluids', group: 'Input data', label: 'Well fluid' },
  { key: 'conditions', group: 'Input data', label: 'Temperature and conditions by depth' },
  { key: 'survey', group: 'Input data', label: 'Survey data' },
  { key: 'tension_data', group: 'Tables', label: 'Tension data' },
  { key: 'head_data', group: 'Tables', label: 'Cable head tension data' },
  { key: 'stretch_data', group: 'Tables', label: 'Stretch data' },
] as const;
export type ReportPart = (typeof REPORT_PARTS)[number]['key'];
export const ALL_PARTS: ReportPart[] = REPORT_PARTS.map((p) => p.key);
/** What is ticked the first time: the report without the long tables. */
export const DEFAULT_PARTS: ReportPart[] = ALL_PARTS.filter((k) => !['special', 'path', 'survey', 'tension_data', 'head_data', 'stretch_data'].includes(k));
export const SUMMARY_PARTS: ReportPart[] = ['reach', 'string_drawing', 'notes', 'operation'];
/** A remembered choice read back: known parts only, in order; null when there is none to use. */
export function readParts(v: unknown): ReportPart[] | null {
  if (!Array.isArray(v)) return null;
  return ALL_PARTS.filter((k) => v.includes(k));
}
/** The chosen parts this simulation has nothing to print for. */
export function emptyParts(d: RunData): ReportPart[] {
  const o = d.op, out: ReportPart[] = [];
  if (!d.well.geometry.length) out.push('casing');
  if (!d.well.fluids.length) out.push('fluids');
  if (!o.profile.length && (o.temp_surface_f === null || o.temp_bottom_f === null)) out.push('conditions');
  if (!d.tools.some((t) => t.jar_low_lb)) out.push('jars');
  if (o.read_lb === null) out.push('read');
  if (!d.sens) out.push('sens');
  if (!d.real?.length) out.push('field');
  return out;
}
