// The NESR Slickline Career Development Plan (CDP), from the two booklets (Rev 2.0, June 2021): "Operator Career
// Development Plan" (Operator Trainee to Operator Level IV) and "Field Specialist Career Development Plan" (Field
// Specialist Trainee to Field Specialist Level IV). 6z.76 replaces the wireline-based plan of 6z.34.
//
// Each track has four steps. The grade still sets the step number (G6 Step 1 to G9 Step 4); the person's CDP track
// picks the booklet. The rules below are pure: the Competency module passes in what the records say (certificates,
// proficiency levels, training passes, jobs, assessments, reviews) and gets back each requirement and whether it is
// met. Nothing here reads the browser or the Worker.

export type CdpTrack = 'OP' | 'FS';
export const CDP_TRACKS: { key: CdpTrack; label: string; short: string }[] = [
  { key: 'OP', label: 'Operator', short: 'Operator' },
  { key: 'FS', label: 'Field Specialist', short: 'Field Specialist' },
];
export const cdpTrackLabel = (t: string | null | undefined): string => CDP_TRACKS.find((x) => x.key === t)?.label ?? '';

/** The track a position points to when nobody has set one: Field Specialists and supervisors follow the Field
 *  Specialist booklet, everyone else the Operator booklet. */
export function cdpTrackForPosition(position: string | null | undefined): CdpTrack {
  const p = String(position ?? '').toLowerCase();
  return /field specialist|supervisor|\bfs\b|\bfsl\b|engineer/.test(p) ? 'FS' : 'OP';
}
/** The track that applies: the one set on the person, else the one their position points to. */
export function cdpTrackOf(track: string | null | undefined, position: string | null | undefined): CdpTrack {
  return track === 'OP' || track === 'FS' ? track : cdpTrackForPosition(position);
}

/** Appraisal ratings, best first (the owner confirmed A to E, 6z.76). */
export const CDP_RATINGS = ['A', 'B', 'C', 'D', 'E'] as const;
export function cdpRatingMeets(actual: string | null | undefined, min: string): boolean {
  const a = CDP_RATINGS.indexOf(String(actual ?? '') as (typeof CDP_RATINGS)[number]);
  const m = CDP_RATINGS.indexOf(min as (typeof CDP_RATINGS)[number]);
  return a >= 0 && m >= 0 && a <= m;
}

export const CDP_REVIEW_TYPES = ['Quarterly review', 'Self-evaluation', 'Year-end appraisal'] as const;
/** The booklet: management reviews every quarter. */
export const CDP_REVIEW_MONTHS = 3;

export interface CdpTraining { name: string; days: number; required?: boolean; linkedName?: string }
export interface CdpCert { name: string; required: boolean; linkedName?: string }
export interface CdpService { element: string; level: number; required: boolean; linkedName?: string }
/** A job count the booklet asks for. supervised: as second operator, assistant or observer; unsupervised: as lead
 *  operator. perService: the count applies to every target service, not in total. */
export interface CdpJobGate { key: string; label: string; target: number; mode: 'supervised' | 'unsupervised'; perService: boolean }
export type CdpPromoUnit = 'count' | '%' | 'days' | 'months' | 'rating' | 'table';
/** A line of the promotion table (Table 6). source says where its value comes from when it is not typed in. */
export interface CdpPromo {
  key: string; label: string; target: number | string; unit: CdpPromoUnit;
  source?: 'training' | 'certs' | 'services' | 'appraisal' | 'assessment:Technical Control' | 'assessment:Break Out';
}
export interface CdpStep {
  key: string; track: CdpTrack; num: 1 | 2 | 3 | 4; stage: 1 | 2;
  stepLabel: string; from: string; to: string; name: string;
  monthsFrom: number; monthsTo: number; totalDays: number | null;
  /** "In this level" from the booklet. */
  goals: string[];
  /** Table 1, the step summary: task and estimated days ("Open" when the booklet gives none). */
  summary: { task: string; days: number | 'Open' }[];
  inHouseTraining: CdpTraining[];
  certifications: CdpCert[];
  competency: CdpService[];
  jobs: CdpJobGate[];
  promotion: CdpPromo[];
}

/* Table 4, the certifications. The list is the same at every step; only what is required changes. */
const CERT_NAMES = ['Winch Operations', 'Depth Control', 'Pressure Operations', 'Well Control', 'Crane / Mechanical Lifting Certification', 'Lithium Battery', 'Explosives Operations', 'Radiation Operations', 'Pressure Operations High Pressure (15K)'] as const;
const certs = (required: string[]): CdpCert[] => CERT_NAMES.map((name) => ({ name, required: required.includes(name) }));
const CERTS_OP_EARLY = certs(['Pressure Operations', 'Crane / Mechanical Lifting Certification']);
const CERTS_OP2 = certs(['Pressure Operations', 'Crane / Mechanical Lifting Certification', 'Lithium Battery']);
const CERTS_FULL = certs(['Winch Operations', 'Depth Control', 'Pressure Operations', 'Well Control', 'Crane / Mechanical Lifting Certification', 'Lithium Battery']);

/* Table 5, the services. levels: the minimum proficiency for each of the 13, in order; req: which are required. */
const SERVICE_NAMES = ['Gauge cutter, blind box, Impression block', 'A PERFORATORS', 'PX & PXN Otis "PLUGS"', 'Downhole Memory Gauges', 'Hydrostatic Bailer', 'Sand bailer', 'Gas Lift', 'Open & Close Sliding Side Door', 'Jarring', 'Fishing Tools', 'Fishing Cable and Wire', 'Braided Line Operations', 'Wireline Services (2) - Xtrain'] as const;
const services = (levels: number[], req: boolean[]): CdpService[] => SERVICE_NAMES.map((element, i) => ({ element, level: levels[i]!, required: req[i]! }));
const all = (n: number) => Array<number>(13).fill(n);
const FIRST8 = [true, true, true, true, true, true, true, true, false, false, false, false, false];
const STEP3_REQ = [true, true, false, true, true, true, true, true, true, true, true, true, true];

/* Table 3, the in-house training modules. */
const TRAIN_FS1: CdpTraining[] = [
  { name: 'Orientation on the work location', days: 1 }, { name: 'HSE Minimum and Job related Training', days: 15 },
  { name: 'Slickline Operations and Basic Equipment', days: 4 }, { name: 'Pressure Operations WHE 10K', days: 4 },
  { name: 'Cranes and Mechanical Lifting Training', days: 2 }, { name: 'Winch Operation and Depth Control', days: 3 },
  { name: 'Data Quality and Delivery', days: 2 }, { name: 'Wire Management and Handling', days: 2 },
  { name: 'Downhole Memory Gauges', days: 3 }, { name: 'Tool string components', days: 2 },
  { name: 'Remedial tools & their function', days: 2 }, { name: 'Introduction to pulling tools', days: 2 },
  { name: 'Troubleshooting and Failure Investigation', days: 2 },
];
const TRAIN_OP1: CdpTraining[] = [
  { name: 'Orientation on the work location', days: 1 }, { name: 'HSE Minimum and Job related Training', days: 10 },
  { name: 'Slickline Operations and Basic Equipment', days: 4 }, { name: 'Pressure Operations WHE 10K', days: 4 },
  { name: 'Cranes and Mechanical Lifting Training', days: 2 }, { name: 'Winch Operation and Depth Control', days: 2 },
  { name: 'Wire Management and Handling', days: 2 }, { name: 'Tool string components', days: 2 },
  { name: 'Equipment Maintenance and Redressing', days: 4 },
];
const train2 = (advanced: boolean): CdpTraining[] => [
  { name: 'PCE maintenance & Certification', days: 3 }, { name: 'Slickline Operations - Calculations', days: 2 },
  { name: `Pulling tools, fishing necks, maintenance & function testing${advanced ? ' - Advanced' : ''}`, days: 2 },
  { name: `Jars and jarring procedures${advanced ? ' - Advanced' : ''}`, days: 2 },
  { name: 'Client completions & completion components', days: 1 }, { name: 'Flow control devices, SSDs, SSSVs', days: 2 },
  { name: 'Slickline equipment maintenance, work practices & requirements', days: 3 },
  { name: 'Fishing, tools, equipment, scenarios', days: 3 }, { name: 'Gas Lift', days: 2 },
];
const TRAIN_3: CdpTraining[] = [
  { name: 'Fishing: tools, equipment, scenarios', days: 3 }, { name: 'Braided Cable Operations', days: 4 },
  { name: 'Fishing wire & cable', days: 2 }, { name: 'Lost jar action', days: 1 },
  { name: 'Wireline Operations Cross Train', days: 5 }, { name: 'Wireline WHE Crosstrain', days: 3 },
  { name: 'Pressure Operations WHE 15K', days: 3, required: false },
];

/* Table 6, the promotion requirements. */
const P = {
  hseMeetings: (n: number): CdpPromo => ({ key: 'hseMeetings', label: 'Lead / present HSE meeting', target: n, unit: 'count' }),
  techPresentations: (n: number): CdpPromo => ({ key: 'techPresentations', label: 'Technical presentations', target: n, unit: 'count' }),
  hseTraining: { key: 'hseTrainingPct', label: 'HSE training (minimum / job related)', target: 100, unit: '%' } as CdpPromo,
  hseReports: { key: 'hseSqPct', label: 'HSE/SQ reports as per objectives', target: 100, unit: '%' } as CdpPromo,
  appraisal: (min: string): CdpPromo => ({ key: 'appraisal', label: `Employee appraisal (min rated ${min})`, target: min, unit: 'rating', source: 'appraisal' }),
  training: { key: 'inHouse', label: 'In-house training (Table 3)', target: 'Table 3', unit: 'table', source: 'training' } as CdpPromo,
  certs: { key: 'certs', label: 'Product line certifications (Table 4)', target: 'Table 4', unit: 'table', source: 'certs' } as CdpPromo,
  services: { key: 'competency', label: 'Competency (Table 5)', target: 'Table 5', unit: 'table', source: 'services' } as CdpPromo,
  breakOut: { key: 'breakOutForms', label: 'Break-outs passed, common location services', target: 4, unit: 'count', source: 'assessment:Break Out' } as CdpPromo,
  control: (label: string): CdpPromo => ({ key: 'technicalControl', label, target: 1, unit: 'count', source: 'assessment:Technical Control' }),
  locationProject: { key: 'locationProject', label: 'Location project', target: 1, unit: 'count' } as CdpPromo,
  letter: { key: 'managerLetter', label: 'Manager recommendation letter', target: 1, unit: 'count' } as CdpPromo,
};
const supervised = (n: number, perService: boolean): CdpJobGate => ({ key: perService ? 'jobsSupervisedPerService' : 'jobsSupervised', label: perService ? `At least ${n} jobs under supervision for each target service` : `At least ${n} jobs under supervision`, target: n, mode: 'supervised', perService });
/* Operator Step 2: the overview asks for 20 jobs in all, Table 2 for 20 per target service; the owner chose 20 in all (6z.77). */
const unsupervised = (n: number): CdpJobGate => ({ key: 'jobsUnsupervised', label: `At least ${n} jobs without supervision`, target: n, mode: 'unsupervised', perService: false });

export const CDP_BOOKLET: CdpStep[] = [
  {
    key: 'OP1', track: 'OP', num: 1, stage: 1, stepLabel: 'Step 1', from: 'Operator Trainee', to: 'Operator Level I', name: 'Operator Trainee → Operator Level I',
    monthsFrom: 0, monthsTo: 18, totalDays: 540,
    goals: ['Be familiar with the oilfield and the service line you are assigned to.', 'Complete the QHSE training for newcomers.', 'Be familiar with auxiliary equipment, tools, pressure containing equipment and the services commonly done in the location.', 'Complete the in-house training modules and the required certifications.', 'Complete the online self training modules and pass the Level I qualification online exam.'],
    summary: [{ task: 'Operator Self Training Program (STP)', days: 'Open' }, { task: 'Orientation on the work location', days: 1 }, { task: 'HSE minimum and job related training', days: 10 }, { task: 'Segment specific in-house training', days: 20 }, { task: 'Preventive maintenance tools (redressing)', days: 60 }, { task: 'Pressure control maintenance exposure', days: 30 }, { task: 'Mechanic maintenance exposure', days: 30 }, { task: 'Field operations and equipment handling under supervision / self training', days: 388 }, { task: 'Active HSE / quality / operations meeting attendance', days: 'Open' }, { task: 'Technical controls and qualification exam', days: 7 }],
    inHouseTraining: TRAIN_OP1, certifications: CERTS_OP_EARLY, competency: services(all(1), FIRST8),
    jobs: [supervised(6, false)],
    promotion: [P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.control('Step 1 technical control'), P.letter],
  },
  {
    key: 'OP2', track: 'OP', num: 2, stage: 1, stepLabel: 'Step 2', from: 'Operator Level I', to: 'Operator Level II', name: 'Operator Level I → Operator Level II',
    monthsFrom: 18, monthsTo: 36, totalDays: 540,
    goals: ['Complete the in-house training modules and the required certifications.', 'Complete the Self Training Program (STP).', 'Perform operations without supervision for a minimum of 20 jobs.'],
    summary: [{ task: 'Self Training Program (STP)', days: 'Open' }, { task: 'Segment specific in-house training', days: 20 }, { task: 'Active QHSE / operations meeting attendance', days: 'Open' }, { task: 'Field operations and equipment handling without supervision; location and segment processes', days: 387 }, { task: 'Location project and presentation', days: 30 }, { task: 'Location and technical controls', days: 7 }],
    inHouseTraining: train2(false), certifications: CERTS_OP2, competency: services(all(2), FIRST8),
    jobs: [unsupervised(20)],
    promotion: [P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.locationProject, P.control('Technical control and qualification exam'), P.letter],
  },
  {
    key: 'OP3', track: 'OP', num: 3, stage: 1, stepLabel: 'Step 3', from: 'Operator Level II', to: 'Operator Level III', name: 'Operator Level II → Operator Level III',
    monthsFrom: 36, monthsTo: 54, totalDays: 540,
    goals: ['Complete the in-house training modules and the required certifications.', 'Complete the Self Training Program (STP).', 'Master all segment equipment, operations and maintenance.', 'Perform operations without any supervision and prepare a full mobilization with minimum supervision.'],
    summary: [{ task: 'Self Training Program (STP)', days: 'Open' }, { task: 'Segment specific in-house training', days: 18 }, { task: 'Active QHSE / operations meeting attendance', days: 'Open' }, { task: 'Field operations and equipment handling without supervision; location and segment processes', days: 470 }, { task: 'Cross-train to perform at least 3 core services (Wireline)', days: 'Open' }, { task: 'Location project and presentation', days: 45 }, { task: 'Technical and location controls', days: 7 }],
    inHouseTraining: TRAIN_3, certifications: CERTS_FULL, competency: services([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2], STEP3_REQ),
    jobs: [],
    promotion: [P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.locationProject, P.control('Technical and location controls'), P.letter],
  },
  {
    key: 'OP4', track: 'OP', num: 4, stage: 2, stepLabel: 'Step 4', from: 'Operator Level III', to: 'Operator Level IV (FSL I)', name: 'Operator Level III → Operator Level IV (FSL I)',
    monthsFrom: 54, monthsTo: 72, totalDays: 540,
    goals: ['Complete the in-house training modules.', 'Complete the Self Training Program (STP).', 'Act as lead operator for a minimum of 6 months.', 'Operate downhole tools and do full maintenance of tools and surface equipment.', 'Conduct QHSE presentations and promote safe working practices.', 'Complete and present a project assigned by line management.'],
    summary: [{ task: 'Field Specialist Self Training Program (STP)', days: 'Open' }, { task: 'Segment specific in-house training', days: 20 }, { task: 'Electronic lab exposure', days: 7 }, { task: 'Field operations and equipment as supervisor, under supervision', days: 30 }, { task: 'Job design, preparation and execution under supervision; competency levels and certifications as supervisor', days: 459 }, { task: 'Active HSE / operations meeting attendance', days: 'Open' }, { task: 'HSE and technical presentations', days: 12 }, { task: 'Break-out and technical controls', days: 12 }],
    inHouseTraining: TRAIN_FS1, certifications: CERTS_FULL, competency: services(all(2), FIRST8),
    jobs: [supervised(10, true)],
    promotion: [P.hseMeetings(12), P.techPresentations(12), P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.breakOut, P.control('Step technical control'),
      { key: 'leadOperatorMonths', label: 'Lead operator role', target: 6, unit: 'months' }, P.letter],
  },
  {
    key: 'FS1', track: 'FS', num: 1, stage: 1, stepLabel: 'Step 1', from: 'Field Specialist Trainee', to: 'Field Specialist Level I', name: 'Field Specialist Trainee → Field Specialist Level I',
    monthsFrom: 0, monthsTo: 12, totalDays: 360,
    goals: ['Be familiar with the oilfield and the service line you are assigned to.', 'Complete the QHSE training for newcomers and take an active part in reporting, meetings and improvement initiatives.', 'Be familiar with product line services, equipment, operations and crew management.', 'By the end of the step, perform product line services as a stand-alone Field Specialist.', 'Complete the promotion requirements in Table 6.'],
    summary: [{ task: 'Field Specialist Self Training Program (STP)', days: 'Open' }, { task: 'Orientation on the work location', days: 1 }, { task: 'HSE minimum and job related training', days: 15 }, { task: 'Segment specific in-house training', days: 26 }, { task: 'Electronic lab exposure', days: 7 }, { task: 'Preventive maintenance lab exposure', days: 7 }, { task: 'Pressure control maintenance exposure', days: 7 }, { task: 'Mechanic maintenance exposure', days: 7 }, { task: 'Field operation and equipment under supervision', days: 30 }, { task: 'Job design, preparation and execution under supervision; competency levels and certifications', days: 246 }, { task: 'Active HSE / operations meeting attendance', days: 'Open' }, { task: 'HSE and technical presentations', days: 12 }, { task: 'Break-out and technical controls', days: 12 }],
    inHouseTraining: TRAIN_FS1, certifications: CERTS_FULL, competency: services(all(2), FIRST8),
    jobs: [supervised(6, false), supervised(10, true)],
    promotion: [P.hseMeetings(12), P.techPresentations(12), P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.breakOut, P.control('Step 1 technical control'), P.letter],
  },
  {
    key: 'FS2', track: 'FS', num: 2, stage: 1, stepLabel: 'Step 2', from: 'Field Specialist Level I', to: 'Field Specialist Level II', name: 'Field Specialist Level I → Field Specialist Level II',
    monthsFrom: 12, monthsTo: 30, totalDays: 540,
    goals: ['Perform operations as a stand-alone Field Specialist.', 'Take an active part in reporting, meetings and improvement initiatives, and lead crews to work safely.', 'Master the product line core services and the new target services.', 'Be familiar with all location processes: HSE, quality, finance, management, human resources and others.', 'Complete the promotion requirements in Table 6.'],
    summary: [{ task: 'Field Specialist Self Training Program (STP)', days: 'Open' }, { task: 'Segment specific in-house training', days: 22 }, { task: 'Active QHSE / operations meeting attendance', days: 'Open' }, { task: 'HSE and technical presentations', days: 6 }, { task: 'Job design, preparation and execution; competency levels and certifications', days: 477 }, { task: 'Location project and presentation', days: 30 }, { task: 'Location and technical controls', days: 5 }],
    inHouseTraining: train2(true), certifications: CERTS_FULL, competency: services([3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2], FIRST8),
    jobs: [supervised(10, true)],
    promotion: [P.hseMeetings(6), P.techPresentations(6), P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.locationProject, P.control('Step 2 technical and location controls'), P.letter],
  },
  {
    key: 'FS3', track: 'FS', num: 3, stage: 1, stepLabel: 'Step 3', from: 'Field Specialist Level II', to: 'Field Specialist Level III', name: 'Field Specialist Level II → Field Specialist Level III',
    monthsFrom: 30, monthsTo: 48, totalDays: 540,
    goals: ['Design, prepare and execute complex operations as a stand-alone Field Specialist.', 'Show QHSE commitment and leadership, and mentor peers and crews.', 'Master the product line core services and the new target services.', 'Mentor and support line management on all location processes.', 'Complete the promotion requirements in Table 6.'],
    summary: [{ task: 'Field Specialist Self Training Program (STP)', days: 'Open' }, { task: 'Segment specific in-house training', days: 20 }, { task: 'Active QHSE / operations meeting attendance', days: 'Open' }, { task: 'HSE and technical presentations', days: 4 }, { task: 'Job design, preparation and execution; advanced perforating conveyance', days: 466 }, { task: 'Cross-train to perform at least 3 core services (Wireline)', days: 'Open' }, { task: 'Location project and presentation', days: 45 }, { task: 'Location technical controls', days: 5 }],
    inHouseTraining: TRAIN_3, certifications: CERTS_FULL, competency: services([3, 3, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2], STEP3_REQ),
    jobs: [supervised(10, true)],
    promotion: [P.hseMeetings(4), P.techPresentations(4), P.hseTraining, P.hseReports, P.appraisal('C'), P.training, P.certs, P.services, P.locationProject, P.control('Step 3 technical and location controls'), P.letter],
  },
  {
    key: 'FS4', track: 'FS', num: 4, stage: 2, stepLabel: 'Step 4', from: 'Field Specialist Level III', to: 'Field Specialist Level IV', name: 'Field Specialist Level III → Field Specialist Level IV',
    monthsFrom: 48, monthsTo: 72, totalDays: null,
    goals: ['Hold a supervisory role for a minimum of 12 months.', 'Take part in preparing the financial section of a tender, including the profit and loss statement.', 'Gain client exposure by providing technical and sales services.', 'Prepare a location project for an operational district.', 'Prepare the technical and commercial sections of tenders for the service line.'],
    summary: [{ task: 'Self Training Program: management, finance and supervisory skills', days: 'Open' }, { task: 'Supervisory role', days: 360 }, { task: 'Client handling and sales role', days: 150 }, { task: 'Financial section of a tender', days: 'Open' }, { task: 'HSE and quality commitment and leadership', days: 'Open' }, { task: 'Country project and presentation', days: 55 }, { task: 'Technical and location controls', days: 5 }],
    inHouseTraining: [], certifications: [], competency: [], jobs: [],
    promotion: [P.hseTraining, P.hseReports, P.appraisal('B'),
      { key: 'tenderParticipation', label: 'Tender participation (finance)', target: 1, unit: 'count' },
      { key: 'clientSupportDays', label: 'Client support role', target: 150, unit: 'days' },
      { key: 'supervisoryDays', label: 'Supervisory role', target: 360, unit: 'days' },
      { key: 'countryProject', label: 'Country project', target: 1, unit: 'count' },
      P.control('Step 4 technical and country controls'), P.letter],
  },
];

/* Where each booklet item points in the Competency catalog when nobody has linked it yet. An item whose catalog
   entry is missing is added under the booklet's own name (the owner's choice, 6z.76). */
export const CDP_DEFAULT_LINKS: { certs: Record<string, string>; services: Record<string, string>; training: Record<string, string> } = {
  certs: {
    'Pressure Operations': 'Pressure Control 10K Certification',
    'Crane / Mechanical Lifting Certification': 'Crane Operations / Mechanical Lifting Certification',
    'Explosives Operations': 'Explosives Certification',
    'Radiation Operations': 'Radiation Certification',
    'Pressure Operations High Pressure (15K)': 'Pressure Control 15K Certification',
  },
  services: {
    'Gauge cutter, blind box, Impression block': 'Gauge Cutter',
    'A PERFORATORS': 'Tubing Punch / Perforators',
    'PX & PXN Otis "PLUGS"': 'PX / PXN Plugs',
    'Downhole Memory Gauges': 'Memory Gauges',
    'Sand bailer': 'Sand Bailer',
    'Gas Lift': 'Gas Lift Valves',
    'Open & Close Sliding Side Door': 'Sliding Side Door (Otis & Baker)',
    'Jarring': 'Jarring Operations',
    'Fishing Tools': 'Fishing Tools',
    'Braided Line Operations': 'Braided Line Conveyance',
  },
  training: {
    'Pressure Operations WHE 10K': 'PCE 10K Training Course',
    'Pressure Operations WHE 15K': 'PCE 15K Training Course',
    'Cranes and Mechanical Lifting Training': 'Crane Operations Training Course',
    'Troubleshooting and Failure Investigation': 'Troubleshooting and Failure Investigation',
  },
};
/** The catalog group a booklet service is added to when it is missing. */
export const CDP_NEW_SERVICE_UNIT: Record<string, string> = { 'Hydrostatic Bailer': 'Well Access', 'Fishing Cable and Wire': 'Conveyance' };

/** The booklet's own data with the default links filled in where the catalog has the entry. exists(kind, name) says
 *  whether the catalog has it. Items with no catalog entry keep no link and are listed in missing, for the caller to add. */
export function cdpSeedSteps(exists: (kind: 'cert' | 'service' | 'training', name: string) => boolean): { steps: CdpStep[]; missing: { certs: string[]; services: string[]; training: string[] } } {
  const missing = { certs: new Set<string>(), services: new Set<string>(), training: new Set<string>() };
  const pick = (kind: 'cert' | 'service' | 'training', name: string, map: Record<string, string>, miss: Set<string>) => {
    const preferred = map[name];
    if (preferred && exists(kind, preferred)) return preferred === name ? undefined : preferred;
    if (exists(kind, name)) return undefined;
    miss.add(name);
    return undefined;
  };
  const steps = CDP_BOOKLET.map((st) => ({
    ...st,
    goals: [...st.goals], summary: st.summary.map((x) => ({ ...x })), jobs: st.jobs.map((x) => ({ ...x })), promotion: st.promotion.map((x) => ({ ...x })),
    inHouseTraining: st.inHouseTraining.map((t) => ({ ...t, linkedName: pick('training', t.name, CDP_DEFAULT_LINKS.training, missing.training) })),
    certifications: st.certifications.map((c) => ({ ...c, linkedName: pick('cert', c.name, CDP_DEFAULT_LINKS.certs, missing.certs) })),
    competency: st.competency.map((c) => ({ ...c, linkedName: pick('service', c.element, CDP_DEFAULT_LINKS.services, missing.services) })),
  }));
  for (const st of steps) for (const k of ['inHouseTraining', 'certifications', 'competency'] as const) for (const item of st[k] as { linkedName?: string }[]) if (item.linkedName === undefined) delete item.linkedName;
  return { steps, missing: { certs: [...missing.certs], services: [...missing.services], training: [...missing.training] } };
}

/** The step number (1 to 4) of a register step label such as "Step 2 (AO > OP)"; null for none or past Step 4. */
export function cdpStepNum(stepLabel: string | null | undefined): 1 | 2 | 3 | 4 | null {
  const m = /^Step ([1-4])\b/.exec(String(stepLabel ?? ''));
  return m ? (Number(m[1]) as 1 | 2 | 3 | 4) : null;
}
export function cdpFindStep(steps: CdpStep[], track: CdpTrack, num: number | null): CdpStep | null {
  return num ? steps.find((s) => s.track === track && s.num === num) ?? null : null;
}

/* ---------------------------------------------------------------- dates (YYYY-MM-DD, no time zone) */
const iso = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
export function cdpAddMonths(d: string, months: number): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return t.toISOString().slice(0, 10);
}
export function cdpMonthsBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number) as [number, number, number];
  const [by, bm, bd] = b.split('-').map(Number) as [number, number, number];
  let m = (by - ay) * 12 + (bm - am);
  if (bd < ad) m -= 1;
  return Math.max(0, m);
}

/* ---------------------------------------------------------------- per-person data */
export interface CdpReview {
  id: string; empId: string; date: string; type: (typeof CDP_REVIEW_TYPES)[number] | string;
  reviewer?: string; rating?: string; strengths?: string; gaps?: string; actions?: string; by?: string;
}
/** A person's CDP record: typed-in promotion values, ticks for in-house modules done outside the training records,
 *  optional items made required for their location (targets), and service exemptions approved by the Operations
 *  Manager. Keys of values, targets and exemptions start with the
 *  step ("OP1|hseMeetings", "FS2|svc:Jarring"); modules done by hand are keyed by module, whatever the step. */
export interface CdpProgressRow {
  empId: string;
  values?: Record<string, number | string | boolean | ''>;
  inHouseDone?: Record<string, boolean>;
  targets?: Record<string, boolean>;
  exemptions?: Record<string, CdpExemption>;
  notes?: string;
}
export interface CdpExemption { by: string; date: string; reason: string; enteredBy?: string }
export interface CdpJobRecord { job?: string; date?: string; element?: string; role?: string; validation?: string }
export interface CdpAssessmentRecord { date?: string; type?: string; result?: string; element?: string }

export interface CdpInputs {
  step: CdpStep;
  stepStart: string | null;
  today: string;
  progress: CdpProgressRow | null;
  /** Catalog lookups. cert: null when the catalog has no such certification, else whether it is valid now (a
   *  certificate expiring soon still counts) and a few words on its state. */
  cert: (name: string) => { met: boolean; detail: string } | null;
  /** The proficiency level reached in an element; undefined when the catalog has no such element. */
  level: (name: string) => number | undefined;
  /** A training course: undefined when the catalog has no such course, else the date of the last pass ('' when none). */
  trainingPass: (name: string) => string | undefined;
  jobs: CdpJobRecord[];
  assessments: CdpAssessmentRecord[];
  reviews: CdpReview[];
}

export type CdpItemKind = 'train' | 'cert' | 'svc';
export interface CdpItem {
  kind: CdpItemKind; name: string; catalogName: string; linked: boolean;
  /** Required by the booklet, or made required for this person (target). */
  required: boolean; target: boolean; exempt: CdpExemption | null;
  met: boolean; detail: string;
  days?: number; level?: number; reached?: number | null; jobs?: { supervised: number; unsupervised: number };
}
export interface CdpGate { key: string; label: string; target: number; perService: boolean; value: number; met: boolean; detail: string }
export interface CdpPromoStatus extends CdpPromo { value: number | string | null; met: boolean; detail: string; auto: boolean }
export interface CdpStatus {
  step: CdpStep; monthsIn: number | null; monthsNeeded: number; timeServed: boolean; dueDate: string | null;
  training: CdpItem[]; certs: CdpItem[]; services: CdpItem[]; jobs: CdpGate[]; promotion: CdpPromoStatus[];
  done: number; total: number; pct: number; requirementsMet: boolean; ready: boolean;
  appraisal: { rating: string; date: string } | null;
  lastReview: CdpReview | null; nextReview: string; reviewOverdue: boolean;
  gaps: string[];
}

export const SUPERVISED_ROLES = ['Second Operator', 'Assist', 'Observer'];
export const UNSUPERVISED_ROLES = ['Lead Operator'];

/** How a step's own value, target or exemption is keyed in a person's record. */
export const cdpStepValueKey = (stepKey: string, key: string) => `${stepKey}|${key}`;

/** Everything one person's step asks for, what the records say, and whether they can be put forward for promotion. */
export function cdpStatus(x: CdpInputs): CdpStatus {
  const { step, progress } = x;
  // values, targets and exemptions belong to a step: the ones of the step before do not count in the next
  const key = (k: string) => cdpStepValueKey(step.key, k);
  const targets = progress?.targets ?? {};
  const exemptions = progress?.exemptions ?? {};
  const since = x.stepStart ?? '0000-00-00';
  const jobsNow = x.jobs.filter((j) => j.validation === 'Approved' && (iso(j.date) ?? '') >= since);
  const jobCount = (catalogName: string | null, roles: string[]) => {
    const ids = new Set<string>();
    jobsNow.forEach((j, i) => { if ((catalogName === null || j.element === catalogName) && roles.includes(String(j.role ?? ''))) ids.add(j.job || `#${i}`); });
    return ids.size;
  };

  const training: CdpItem[] = step.inHouseTraining.map((t) => {
    const catalogName = t.linkedName || t.name;
    const pass = x.trainingPass(catalogName);
    const ticked = !!progress?.inHouseDone?.[t.name];
    const target = !!targets[key(`train:${t.name}`)];
    const met = !!pass || ticked;
    return { kind: 'train', name: t.name, catalogName, linked: pass !== undefined, required: t.required !== false || target, target, exempt: null, met, days: t.days,
      detail: pass ? `Passed ${pass}` : ticked ? 'Marked done' : pass === undefined ? 'Not in the training catalog' : 'No pass recorded' };
  });
  const certs: CdpItem[] = step.certifications.map((c) => {
    const catalogName = c.linkedName || c.name;
    const st = x.cert(catalogName);
    const target = !!targets[key(`cert:${c.name}`)];
    return { kind: 'cert', name: c.name, catalogName, linked: st !== null, required: c.required || target, target, exempt: null,
      met: !!st?.met, detail: st ? st.detail : 'Not in the certification catalog' };
  });
  const services: CdpItem[] = step.competency.map((s) => {
    const catalogName = s.linkedName || s.element;
    const reached = x.level(catalogName);
    const target = !!targets[key(`svc:${s.element}`)];
    const exempt = exemptions[key(`svc:${s.element}`)] ?? null;
    const jobs = { supervised: jobCount(catalogName, SUPERVISED_ROLES), unsupervised: jobCount(catalogName, UNSUPERVISED_ROLES) };
    const linked = reached !== undefined;
    const met = !!exempt || (linked && (reached ?? 0) >= s.level);
    return { kind: 'svc', name: s.element, catalogName, linked, required: s.required || target, target, exempt, level: s.level, reached: linked ? reached ?? 0 : null, jobs,
      met, detail: exempt ? `Exempted by ${exempt.by}` : !linked ? 'Not in the element catalog' : `Level ${reached ?? 0} of ${s.level}` };
  });

  const targetServices = services.filter((s) => s.required && !s.exempt);
  const jobs: CdpGate[] = step.jobs.map((g) => {
    const roles = g.mode === 'supervised' ? SUPERVISED_ROLES : UNSUPERVISED_ROLES;
    if (!g.perService) {
      const value = jobCount(null, roles);
      return { key: g.key, label: g.label, target: g.target, perService: false, value, met: value >= g.target, detail: `${value} of ${g.target} jobs` };
    }
    const reached = targetServices.filter((s) => (g.mode === 'supervised' ? s.jobs!.supervised : s.jobs!.unsupervised) >= g.target).length;
    return { key: g.key, label: g.label, target: g.target, perService: true, value: reached, met: targetServices.length > 0 && reached === targetServices.length,
      detail: `${reached} of ${targetServices.length} target services` };
  });

  const inStep = (d: unknown) => (iso(d) ?? '') >= since;
  const reviewsAsc = [...x.reviews].filter((r) => iso(r.date)).sort((a, b) => a.date.localeCompare(b.date));
  const yearEnd = [...reviewsAsc].reverse().find((r) => r.type === 'Year-end appraisal' && r.rating && inStep(r.date));
  const appraisal = yearEnd ? { rating: String(yearEnd.rating), date: yearEnd.date } : null;
  const reqOf = (items: CdpItem[]) => items.filter((i) => i.required);
  const tableStatus = (items: CdpItem[]) => { const r = reqOf(items); const m = r.filter((i) => i.met).length; return { value: `${m} of ${r.length}`, met: m === r.length }; };
  const values = progress?.values ?? {};
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : parseFloat(String(v ?? '')) || 0);
  const passed = (type: string) => x.assessments.filter((a) => a.type === type && a.result === 'Pass' && inStep(a.date));
  // break-outs are counted once per service
  const passedSince = (type: string) => (type === 'Break Out' ? new Set(passed(type).map((a) => a.element || '')).size : passed(type).length);

  const promotion: CdpPromoStatus[] = step.promotion.map((p) => {
    if (p.source === 'training' || p.source === 'certs' || p.source === 'services') {
      const t = tableStatus(p.source === 'training' ? training : p.source === 'certs' ? certs : services);
      return { ...p, value: t.value, met: t.met, detail: t.value, auto: true };
    }
    if (p.source === 'appraisal') {
      const met = !!appraisal && cdpRatingMeets(appraisal.rating, String(p.target));
      return { ...p, value: appraisal?.rating ?? null, met, detail: appraisal ? `${appraisal.rating} (year-end appraisal ${appraisal.date})` : 'No year-end appraisal in this step yet', auto: true };
    }
    if (p.source === 'assessment:Technical Control' || p.source === 'assessment:Break Out') {
      const fromRecords = passedSince(p.source.slice('assessment:'.length));
      const typed = num(values[key(p.key)]);
      const value = Math.max(fromRecords, typed);
      return { ...p, value, met: value >= Number(p.target), detail: fromRecords ? `${fromRecords} passed in assessments` : typed ? 'Entered by hand' : 'Not done', auto: fromRecords > 0 };
    }
    const raw = values[key(p.key)];
    const value = raw === '' || raw === undefined ? null : num(raw);
    return { ...p, value, met: (value ?? 0) >= Number(p.target), detail: value === null ? 'Not entered' : p.unit === '%' ? `${value}%` : p.unit === 'days' || p.unit === 'months' ? `${value} ${p.unit}` : String(value), auto: false };
  });

  const needs = [...reqOf(training), ...reqOf(certs), ...reqOf(services)];
  // job counts are shown for information: promotion follows Table 6 (the owner's choice, 6z.77)
  const checks = [...needs.map((i) => i.met), ...promotion.filter((p) => p.unit !== 'table').map((p) => p.met)];
  const done = checks.filter(Boolean).length;
  const total = checks.length;
  const requirementsMet = done === total;
  const monthsNeeded = step.monthsTo - step.monthsFrom;
  const monthsIn = x.stepStart ? cdpMonthsBetween(x.stepStart, x.today) : null;
  const timeServed = monthsIn !== null && monthsIn >= monthsNeeded;
  const dueDate = x.stepStart ? cdpAddMonths(x.stepStart, monthsNeeded) : null;

  const managerReviews = reviewsAsc.filter((r) => r.type !== 'Self-evaluation');
  const lastReview = managerReviews[managerReviews.length - 1] ?? null;
  const nextReview = lastReview ? cdpAddMonths(lastReview.date, CDP_REVIEW_MONTHS) : x.stepStart ? cdpAddMonths(x.stepStart, CDP_REVIEW_MONTHS) : x.today;
  const reviewOverdue = nextReview < x.today;

  const gaps = [
    ...needs.filter((i) => !i.met).map((i) => `${i.kind === 'train' ? 'Training' : i.kind === 'cert' ? 'Certification' : 'Service'}: ${i.name} (${i.detail})`),
    ...promotion.filter((p) => p.unit !== 'table' && !p.met).map((p) => `${p.label} (${p.detail})`),
  ];
  return { step, monthsIn, monthsNeeded, timeServed, dueDate, training, certs, services, jobs, promotion, done, total, pct: total ? Math.round((done / total) * 100) : 0,
    requirementsMet, ready: requirementsMet && timeServed, appraisal, lastReview, nextReview, reviewOverdue, gaps };
}

/** What a promotion line asks for, in a few characters. */
export const cdpTargetLabel = (p: Pick<CdpPromo, 'target' | 'unit'>): string =>
  p.unit === '%' ? `${p.target}%` : p.unit === 'rating' ? `Min ${p.target}` : p.unit === 'days' || p.unit === 'months' ? `${p.target} ${p.unit}` : String(p.target);

/** One word for where someone stands. */
export function cdpVerdict(s: Pick<CdpStatus, 'requirementsMet' | 'timeServed' | 'ready'>): 'Ready for promotion' | 'Requirements met' | 'Time served' | 'In progress' {
  return s.ready ? 'Ready for promotion' : s.requirementsMet ? 'Requirements met' : s.timeServed ? 'Time served' : 'In progress';
}
