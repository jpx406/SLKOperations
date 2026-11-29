// The parts of the Run Predictor report that can be chosen. Apart from the PDF (runPdf.ts), which is for the server only:
// it holds the part pictures.
import type { RunData } from './runData';

export const NOT_VALIDATED = 'Planning aid. The calculation has been compared with one SmartOffice run only, not with field jobs. It does not replace the job program or the operator’s judgement.';

/** The parts of the report that can be chosen, in the order they print. */
export const REPORT_PARTS = [
  { key: 'special', group: 'Answer', label: 'Least string weight and weak point' },
  { key: 'tension_chart', group: 'Charts', label: 'Tension chart' },
  { key: 'head_chart', group: 'Charts', label: 'Cable head tension chart' },
  { key: 'stretch_chart', group: 'Charts', label: 'Stretch chart' },
  { key: 'path', group: 'Charts', label: 'Well path drawing' },
  { key: 'string_drawing', group: 'Charts', label: 'Tool string diagram (QAF14010 sheet)' },
  { key: 'operation', group: 'Inputs', label: 'Operation inputs' },
  { key: 'wire', group: 'Inputs', label: 'Wire' },
  { key: 'friction', group: 'Inputs', label: 'Friction' },
  { key: 'string', group: 'Inputs', label: 'Tool string data, with rollers' },
  { key: 'casing', group: 'Inputs', label: 'Casing and tubing' },
  { key: 'fluids', group: 'Inputs', label: 'Fluids' },
  { key: 'survey', group: 'Inputs', label: 'Well survey data' },
  { key: 'tension_data', group: 'Tables', label: 'Tension data' },
  { key: 'head_data', group: 'Tables', label: 'Cable head tension data' },
  { key: 'stretch_data', group: 'Tables', label: 'Stretch data' },
] as const;
export type ReportPart = (typeof REPORT_PARTS)[number]['key'];
export const ALL_PARTS: ReportPart[] = REPORT_PARTS.map((p) => p.key);
/** What is ticked the first time. */
export const DEFAULT_PARTS: ReportPart[] = ['tension_chart', 'operation', 'wire', 'friction', 'string_drawing', 'casing', 'fluids', 'tension_data'];
export const SUMMARY_PARTS: ReportPart[] = ['tension_chart', 'operation', 'wire', 'string_drawing'];
/** A remembered choice read back: known parts only, in order; null when there is none to use. */
export function readParts(v: unknown): ReportPart[] | null {
  if (!Array.isArray(v)) return null;
  return ALL_PARTS.filter((k) => v.includes(k));
}
/** The chosen parts this prediction has nothing to print for. */
export function emptyParts(d: RunData): ReportPart[] {
  return [...(d.well.geometry.length ? [] : ['casing' as const]), ...(d.well.fluids.length ? [] : ['fluids' as const])];
}
