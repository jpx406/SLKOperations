/**
 * Deployment Simulation — shared types.
 * Pure TypeScript, used by the Worker and the browser.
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
  visc?: number;          // Pa·s, its own (else the operation's)
  factor?: number;        // on the friction pressure of the flow, 1 when left out
  sg?: number;            // gas gravity: density worked out from pressure and temperature when op.gas is on
}

export interface Well {
  loc: string;
  name: string;
  depthRef: 'top' | 'bottom';            // which end of the tool string the depth refers to
  survey: SurveyStation[];               // sorted by md, first station md 0
  geometry: GeometryItem[];
  sections: FluidSection[];
  sectionsOut?: FluidSection[];          // pulling out, when not the same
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
  side?: number;          // kgf pushing it to the wall besides its weight
  color?: string;
}

/** The conditions from the row above down to this depth. */
export interface ProfileRow { dir: 1 | -1; to: number; speed: number; whp: number; rate: number; tractor: number }   // m, m/min, kgf, m3/min, kgf

export interface TensionLimits { muLow: number; muHigh: number; rhoLow: number; rhoHigh: number }  // percent

export interface OperationInputs {
  id: string;
  user?: string;
  comments?: string;
  speedRih: number; speedPooh: number;     // m/min
  whpRih: number; whpPooh: number;         // kgf — well head pressure acting on the wire area
  sbfRih: number; sbfPooh: number;         // kgf — stuffing box friction
  wpLow: number; wpHigh: number;           // kgf: weak point window
  wpWarm?: number;                         // share of the weak point lost per °F over 70 °F (temperatures below)
  surfF?: number | null; bottomF?: number | null;   // °F at surface and at the survey's last station
  rateRih?: number; ratePooh?: number;     // m3/min, + pumped down, − producing up
  visc?: number;                           // fluid viscosity, Pa·s
  tractor?: number;                        // kgf, pulls the string in
  sol?: number;                            // kgf, safe operating load at surface (0: not worked out)
  ecc?: number;                            // 0 in the middle of the bore, 1 against the wall
  rough?: number;                          // m, wire and pipe
  forceIn?: number; forceOut?: number;     // kgf on the end of the string, + down
  stretchEff?: boolean;                    // stretch by the effective tension, not the true one
  slack?: number;                          // kgf: at this tension the wire counts as slack
  wpFactor?: number;                       // share of the weak point that may be used
  topDepth?: number;                       // m: the answer starts here
  stepMax?: number;                        // m between depths, 25 when left out
  fine?: { from: number; to: number; step: number } | null;   // m
  sideFrom?: number; sideTo?: number;      // m: where the side force on a part acts
  gas?: boolean;
  profile?: ProfileRow[];                  // conditions that change with depth, in place of the figures above
  useWp: boolean;
  maxDepth: number;                        // m, 0 = well TD
  limits: TensionLimits;
  toolMargin?: number;                     // kgf, Special Calc minimum RIH cable-head margin (default 20)
}

export interface Friction {
  def: number;                    // running in: the tools, and the wire when it has none of its own
  wire?: number;
  out?: number; wireOut?: number; // pulling out (the same as in when left out)
  factor: number;                 // overwrite factor applied to everything
  sections?: { to: number; in: number; out: number }[];   // m: by depth, from the row above down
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
  tractor: number;    // minimum push force to run in, kgf to keep the wire tight (0 when the string runs on its own weight)
  head: number;       // cable-head depth, m
  minIn: number; minInAt: number;     // lowest tension anywhere on the wire, running in, kgf and m
  minOut: number; minOutAt: number;   // the same, pulling out
  slack: number;      // surface weight running in with no tension at the cable head, kgf
  whpIn: number; whpOut: number;      // pressure force at this depth, kgf
  solSw: number;      // surface weight at the safe operating load, kgf
  solHead: number | null;             // cable-head tension then (the pick-up), kgf
  wpLo: number; wpHi: number;         // weak point here, warm, kgf (0: none)
  sw70: number; swLo: number; swHi: number;   // surface weight pulling 70 % and all of the low, and the high weak point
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
  parts: { in: Forces; out: Forces };  // what makes up the tension at the last depth
  wire: WirePoint[];                   // along the wire with the string at the last depth, from surface down
}

export interface SpecialCalc {
  wpMin: number; wpMax: number; wpOk: boolean;
  minToolWeight: number | null; margin: number; W0: number;
}

/** Forces on the string (head) and along the wire, kgf: + down the hole. */
export interface Forces { weight: number; friction: number; fluid: number; tractor: number; end: number; wireWeight: number; wireFriction: number; wireFluid: number }
export interface WirePoint { md: number; tIn: number; tOut: number; nIn: number; nOut: number; pIn: number; pOut: number; vIn: number; vOut: number }   // m, kgf, kgf per m, Pa, m/s
