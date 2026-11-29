/**
 * Run Predictor — shared types.
 * Target path in the app: src/shared/runPredictor/types.ts (pure TypeScript, used by the Worker and the browser).
 * Engine units are SI-ish: metres, kilogram-force (kgf), degrees. Hub rows are imperial (ft, lb, in); see adapters.ts.
 */

export interface SurveyStation { md: number; inc: number; azi: number }           // m, deg, deg

export interface GeometryItem {
  top: number;            // m
  desc: string;           // '7"-29-L80', 'X-Over'
  kind: 'Casing' | 'Tubing' | 'Component';
  len: number;            // m
  id: number;             // inch, 0 when unknown (no clearance check)
}

export interface FluidSection {
  name: string;
  top: number;            // m
  bottom: number;         // m
  type: 'natural gas' | 'nitrogen' | 'water' | 'brine' | 'oil' | string;
  rho: number;            // kg/m3, 0 for gas at low pressure
  flowRih?: number;       // m3/h, recorded only (not modelled in v1)
  flowPooh?: number;
}

export interface Well {
  loc: string;
  name: string;
  depthRef: 'top' | 'bottom';            // which end of the tool string the depth refers to
  survey: SurveyStation[];               // sorted by md, first station md 0
  geometry: GeometryItem[];
  sections: FluidSection[];
}

export interface Wire {
  name: string;
  supplier?: string;
  dia: number;            // inch
  breaking: number;       // kgf
  maxTension: number;     // kgf (working limit, SmartOffice "Maximum Tension")
  wAir: number;           // kg per 1000 m
  wH2O: number;           // kg per 1000 m in fresh water
  stretch: number;        // m per 1000 m per 5000 N
  note?: string;
}

export interface Tool {
  name: string;
  len: number;            // m
  od: number;             // inch
  idd: number;            // inch
  wt: number;             // kg (air)
  rollers?: boolean;
  rollersPct?: number;    // % friction reduction when rollers are fitted
  knuckle?: boolean;
  color?: string;
}

export interface TensionLimits { muLow: number; muHigh: number; rhoLow: number; rhoHigh: number }  // percent

export interface OperationInputs {
  id: string;
  user?: string;
  comments?: string;
  fluidRih: number; fluidPooh: number;     // m3/h (recorded)
  gasRih: number; gasPooh: number;         // m3/h (recorded)
  speedRih: number; speedPooh: number;     // m/min (recorded)
  whpRih: number; whpPooh: number;         // kgf — well head pressure acting on the wire area
  sbfRih: number; sbfPooh: number;         // kgf — stuffing box friction
  wpLow: number; wpHigh: number;           // kgf — weak point window drawn on the chart
  useWp: boolean;
  maxDepth: number;                        // m, 0 = well TD
  limits: TensionLimits;
  toolMargin?: number;                     // kgf, Special Calc minimum RIH cable-head margin (default 20)
}

export interface Friction {
  def: number;                    // default coefficient
  wire?: number;                  // coefficient for the wire (defaults to def)
  factor: number;                 // overwrite factor applied to everything
  tool: Record<string, number>;   // per tool name
}

export interface RunPredictorInput {
  op: OperationInputs;
  well: Well;
  wire: Wire;
  tools: Tool[];                  // top → bottom
  friction: Friction;
}

export interface ResultRow {
  D: number;          // tool depth, m (per well.depthRef)
  rih: number;        // surface tension RIH, kgf
  pooh: number;       // surface tension POOH, kgf
  rihHead: number;    // cable-head tension RIH, kgf
  poohHead: number;   // cable-head tension POOH, kgf
  stRih: number;      // wire stretch RIH, m
  stPooh: number;     // wire stretch POOH, m
  tractor: number;    // minimum push force to run in, kgf (0 when the string runs under its own weight)
  head: number;       // cable-head depth, m
}

export interface LimitRow { D: number; rihLo: number; rihHi: number; poohLo: number; poohHi: number }

export interface RunPredictorResult {
  rows: ResultRow[];
  limits: LimitRow[] | null;
  maxD: number;
  compression: number | null;   // first depth where RIH cable-head tension <= 0
  maxPooh: number; maxPoohHead: number;
  minRih: number;  minRihHead: number;
  tdRih: number;   tdPooh: number;
  tvd: number[];   dls: number[];     // per survey station
}

export interface SpecialCalc {
  wpMin: number; wpMax: number; wpOk: boolean;
  minToolWeight: number | null; margin: number; W0: number;
}
