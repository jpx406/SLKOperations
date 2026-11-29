import { describe, expect, it } from 'vitest';
import {
  CDP_BOOKLET, cdpAddMonths, cdpFindStep, cdpMonthsBetween, cdpRatingMeets, cdpSeedSteps, cdpStatus, cdpStepNum, cdpTrackForPosition, cdpTrackOf, cdpVerdict,
  type CdpInputs, type CdpStep,
} from '../src/shared/cdpBooklet';

const step = (key: string): CdpStep => CDP_BOOKLET.find((s) => s.key === key)!;

/** A person with nothing recorded, on the given step since stepStart. */
const base = (key: string, over: Partial<CdpInputs> = {}): CdpInputs => ({
  step: step(key), stepStart: '2025-01-01', today: '2026-11-29', progress: null,
  cert: () => ({ met: false, detail: 'Not done' }), level: () => 0, trainingPass: () => '', jobs: [], assessments: [], reviews: [], ...over,
});

describe('booklet data', () => {
  it('has four steps on each track, in order, with the booklet timings', () => {
    for (const t of ['OP', 'FS'] as const) expect(CDP_BOOKLET.filter((s) => s.track === t).map((s) => s.num)).toEqual([1, 2, 3, 4]);
    expect(CDP_BOOKLET.filter((s) => s.track === 'OP').map((s) => s.monthsTo)).toEqual([18, 36, 54, 72]);
    expect(CDP_BOOKLET.filter((s) => s.track === 'FS').map((s) => s.monthsTo)).toEqual([12, 30, 48, 72]);
  });
  it('keeps the tables as printed', () => {
    expect(step('OP1').competency.every((c) => c.level === 1)).toBe(true);
    expect(step('OP1').certifications.filter((c) => c.required).map((c) => c.name)).toEqual(['Pressure Operations', 'Crane / Mechanical Lifting Certification']);
    expect(step('OP2').certifications.find((c) => c.name === 'Lithium Battery')!.required).toBe(true);
    expect(step('FS1').certifications.filter((c) => c.required)).toHaveLength(6);
    expect(step('FS2').competency.map((c) => c.level)).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2]);
    expect(step('FS3').competency.find((c) => c.element.startsWith('PX'))).toMatchObject({ level: 2, required: false });
    expect(step('OP3').inHouseTraining.find((t) => t.name === 'Pressure Operations WHE 15K')!.required).toBe(false);
    expect(step('FS4').promotion.find((p) => p.key === 'appraisal')!.target).toBe('B');
    expect(step('FS4').promotion.find((p) => p.key === 'supervisoryDays')!.target).toBe(360);
    expect(step('FS1').promotion.find((p) => p.key === 'hseMeetings')!.target).toBe(12);
    expect(step('FS3').promotion.find((p) => p.key === 'techPresentations')!.target).toBe(4);
  });
  it('uses one key per promotion line within a step', () => {
    for (const s of CDP_BOOKLET) expect(new Set(s.promotion.map((p) => p.key)).size).toBe(s.promotion.length);
  });
});

describe('tracks and steps', () => {
  it('picks the track from the position unless one is set', () => {
    expect(cdpTrackForPosition('Field Specialist')).toBe('FS');
    expect(cdpTrackForPosition('Slickline Supervisor')).toBe('FS');
    expect(cdpTrackForPosition('Slickline Operator')).toBe('OP');
    expect(cdpTrackForPosition('Trainee')).toBe('OP');
    expect(cdpTrackForPosition(null)).toBe('OP');
    expect(cdpTrackOf('OP', 'Field Specialist')).toBe('OP');
    expect(cdpTrackOf('', 'Field Specialist')).toBe('FS');
  });
  it('reads the step number from the register label', () => {
    expect(cdpStepNum('Step 2 (AO > OP)')).toBe(2);
    expect(cdpStepNum('Management Development')).toBeNull();
    expect(cdpFindStep(CDP_BOOKLET, 'FS', 3)!.key).toBe('FS3');
    expect(cdpFindStep(CDP_BOOKLET, 'OP', null)).toBeNull();
  });
  it('rates A best and E worst', () => {
    expect(cdpRatingMeets('B', 'C')).toBe(true);
    expect(cdpRatingMeets('C', 'C')).toBe(true);
    expect(cdpRatingMeets('D', 'C')).toBe(false);
    expect(cdpRatingMeets('E', 'B')).toBe(false);
    expect(cdpRatingMeets('', 'C')).toBe(false);
  });
  it('counts months without time zones', () => {
    expect(cdpAddMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(cdpAddMonths('2025-05-01', 18)).toBe('2026-11-01');
    expect(cdpMonthsBetween('2025-05-15', '2026-11-14')).toBe(17);
    expect(cdpMonthsBetween('2025-05-15', '2026-11-15')).toBe(18);
  });
});

describe('seeding the catalog links', () => {
  it('links what the catalog has and lists the rest as missing', () => {
    const catalog = new Set(['cert:Pressure Control 10K Certification', 'service:Gauge Cutter', 'service:Sand Bailer', 'training:PCE 10K Training Course']);
    const { steps, missing } = cdpSeedSteps((kind, name) => catalog.has(`${kind}:${name}`));
    const op1 = steps.find((s) => s.key === 'OP1')!;
    expect(op1.certifications.find((c) => c.name === 'Pressure Operations')!.linkedName).toBe('Pressure Control 10K Certification');
    expect(op1.competency[0]!.linkedName).toBe('Gauge Cutter');
    expect(op1.inHouseTraining.find((t) => t.name === 'Pressure Operations WHE 10K')!.linkedName).toBe('PCE 10K Training Course');
    expect(missing.certs).toContain('Winch Operations');
    expect(missing.certs).toContain('Explosives Operations');
    expect(missing.services).toContain('Hydrostatic Bailer');
    expect(missing.services).not.toContain('Sand bailer');
    expect(missing.training).toContain('Orientation on the work location');
    // the booklet data itself is not changed
    expect(CDP_BOOKLET[0]!.competency[0]!.linkedName).toBeUndefined();
  });
});

describe('a person\'s status', () => {
  it('starts with nothing met and time not served', () => {
    const s = cdpStatus(base('FS1', { stepStart: '2026-06-01' }));
    expect(s.requirementsMet).toBe(false);
    expect(s.timeServed).toBe(false);
    expect(s.monthsIn).toBe(5);
    expect(s.dueDate).toBe('2027-06-01');
    expect(cdpVerdict(s)).toBe('In progress');
    expect(s.gaps.length).toBe(s.total);
    expect(s.gaps.join(' ')).not.toMatch(/jobs under supervision/);
  });

  it('reads certificates, levels and training passes from the records', () => {
    const s = cdpStatus(base('OP1', {
      cert: (n) => (n === 'Crane / Mechanical Lifting Certification' ? { met: true, detail: 'Valid' } : n === 'Pressure Operations' ? { met: false, detail: 'Expired' } : n === 'Lithium Battery' ? null : { met: false, detail: 'Not done' }),
      level: (n) => (n === 'Gauge cutter, blind box, Impression block' ? 1 : n === 'Jarring' ? undefined : 0),
      trainingPass: (n) => (n === 'Orientation on the work location' ? '2025-02-01' : n === 'Gas Lift' ? undefined : ''),
    }));
    expect(s.certs.find((c) => c.name.startsWith('Crane'))).toMatchObject({ met: true, detail: 'Valid' });
    expect(s.certs.find((c) => c.name === 'Pressure Operations')).toMatchObject({ met: false, detail: 'Expired' });
    expect(s.certs.find((c) => c.name === 'Lithium Battery')).toMatchObject({ linked: false });
    expect(s.services[0]).toMatchObject({ met: true, reached: 1, detail: 'Level 1 of 1' });
    expect(s.services.find((c) => c.name === 'Jarring')).toMatchObject({ linked: false, reached: null });
    expect(s.training[0]).toMatchObject({ met: true, detail: 'Passed 2025-02-01' });
  });

  it('counts approved jobs since the step started, by role and service', () => {
    const jobs = [
      { job: 'J1', date: '2025-03-01', element: 'Gauge cutter, blind box, Impression block', role: 'Assist', validation: 'Approved' },
      { job: 'J1', date: '2025-03-01', element: 'Sand bailer', role: 'Assist', validation: 'Approved' },
      { job: 'J2', date: '2025-04-01', element: 'Sand bailer', role: 'Second Operator', validation: 'Approved' },
      { job: 'J3', date: '2025-05-01', element: 'Sand bailer', role: 'Assist', validation: 'Pending' },
      { job: 'J4', date: '2024-05-01', element: 'Sand bailer', role: 'Assist', validation: 'Approved' },
      { job: 'J5', date: '2025-06-01', element: 'Sand bailer', role: 'Lead Operator', validation: 'Approved' },
    ];
    const s = cdpStatus(base('FS1', { jobs }));
    expect(s.jobs.find((g) => !g.perService)).toMatchObject({ value: 2, met: false, detail: '2 of 6 jobs' });
    expect(s.services.find((c) => c.name === 'Sand bailer')!.jobs).toEqual({ supervised: 2, unsupervised: 1 });
    expect(s.jobs.find((g) => g.perService)).toMatchObject({ value: 0, detail: '0 of 8 target services' });
  });

  it('takes the appraisal from the latest year-end review and the controls from assessments', () => {
    const s = cdpStatus(base('OP2', {
      reviews: [
        { id: 'a', empId: 'x', date: '2025-12-20', type: 'Year-end appraisal', rating: 'D' },
        { id: 'b', empId: 'x', date: '2026-01-10', type: 'Quarterly review', rating: 'A' },
        { id: 'c', empId: 'x', date: '2026-02-01', type: 'Year-end appraisal', rating: 'B' },
      ],
      assessments: [{ date: '2026-03-01', type: 'Technical Control', result: 'Pass' }, { date: '2024-03-01', type: 'Technical Control', result: 'Pass' }],
    }));
    expect(s.appraisal).toEqual({ rating: 'B', date: '2026-02-01' });
    expect(s.promotion.find((p) => p.key === 'appraisal')!.met).toBe(true);
    expect(s.promotion.find((p) => p.key === 'technicalControl')).toMatchObject({ value: 1, met: true, auto: true });
    expect(s.promotion.find((p) => p.key === 'locationProject')).toMatchObject({ value: null, met: false, detail: 'Not entered' });
  });

  it('ignores an appraisal from the step before', () => {
    const s = cdpStatus(base('OP1', { reviews: [{ id: 'a', empId: 'x', date: '2024-12-31', type: 'Year-end appraisal', rating: 'A' }] }));
    expect(s.appraisal).toBeNull();
  });

  it('asks for break-outs on four different services, and 6 months as lead operator at Operator Step 4', () => {
    const p = (els: string[]) => cdpStatus(base('OP4', { assessments: els.map((element) => ({ date: '2025-06-01', type: 'Break Out', result: 'Pass', element })) })).promotion.find((x) => x.key === 'breakOutForms')!;
    expect(p(['A', 'A', 'B', 'C'])).toMatchObject({ value: 3, met: false });
    expect(p(['A', 'B', 'C', 'D'])).toMatchObject({ value: 4, met: true });
    expect(step('OP4').promotion.find((x) => x.key === 'leadOperatorMonths')!.target).toBe(6);
    expect(step('FS1').promotion.some((x) => x.key === 'leadOperatorMonths')).toBe(false);
  });

  it('counts 20 jobs in all without supervision at Operator Step 2, for information', () => {
    const jobs = Array.from({ length: 20 }, (_, i) => ({ job: `J${i}`, date: '2025-06-01', element: i % 2 ? 'A' : 'B', role: 'Lead Operator', validation: 'Approved' }));
    const s = cdpStatus(base('OP2', { jobs }));
    expect(s.jobs).toMatchObject([{ value: 20, met: true }]);
    expect([s.done, s.total]).toEqual([cdpStatus(base('OP2')).done, cdpStatus(base('OP2')).total]);
  });

  it('makes optional items required as targets and lets an exemption meet a service', () => {
    const s = cdpStatus(base('OP1', {
      progress: { empId: 'x', targets: { 'OP1|cert:Well Control': true, 'OP1|svc:Jarring': true, 'OP2|svc:Fishing Tools': true }, exemptions: { 'OP1|svc:Gas Lift': { by: 'Ops Manager', date: '2026-01-01', reason: 'Rare' } } },
    }));
    expect(s.certs.find((c) => c.name === 'Well Control')).toMatchObject({ required: true, target: true });
    expect(s.services.find((c) => c.name === 'Jarring')).toMatchObject({ required: true, target: true });
    expect(s.services.find((c) => c.name === 'Fishing Tools')).toMatchObject({ required: false, target: false });
    expect(s.services.find((c) => c.name === 'Gas Lift')).toMatchObject({ met: true, detail: 'Exempted by Ops Manager' });
  });

  it('is ready only when every requirement is met and the time is served', () => {
    const s0 = base('FS4', { stepStart: '2025-06-01' });
    const values = Object.fromEntries(Object.entries({ hseTrainingPct: 100, hseSqPct: 100, tenderParticipation: 1, clientSupportDays: 150, supervisoryDays: 360, countryProject: 1, technicalControl: 1, managerLetter: 1 }).map(([k, v]) => [`FS4|${k}`, v]));
    // the same values typed in at another step do not count here
    expect(cdpStatus({ ...s0, progress: { empId: 'x', values: { 'FS3|managerLetter': 1 } } }).promotion.find((p) => p.key === 'managerLetter')!.met).toBe(false);
    const reviews = [{ id: 'r', empId: 'x', date: '2026-10-01', type: 'Year-end appraisal', rating: 'B' }];
    const notYet = cdpStatus({ ...s0, progress: { empId: 'x', values }, reviews });
    expect(notYet.requirementsMet).toBe(true);
    expect(notYet.timeServed).toBe(false);
    expect(cdpVerdict(notYet)).toBe('Requirements met');
    const ready = cdpStatus({ ...s0, stepStart: '2024-11-01', progress: { empId: 'x', values }, reviews });
    expect(ready.ready).toBe(true);
    expect(ready.pct).toBe(100);
    const lowRating = cdpStatus({ ...s0, stepStart: '2024-11-01', progress: { empId: 'x', values }, reviews: [{ ...reviews[0]!, rating: 'C' }] });
    expect(lowRating.ready).toBe(false);
  });

  it('flags a quarterly review that is overdue', () => {
    const none = cdpStatus(base('OP1', { stepStart: '2026-01-01' }));
    expect(none.nextReview).toBe('2026-04-01');
    expect(none.reviewOverdue).toBe(true);
    const recent = cdpStatus(base('OP1', { reviews: [{ id: 'q', empId: 'x', date: '2026-10-15', type: 'Quarterly review' }, { id: 's', empId: 'x', date: '2026-11-20', type: 'Self-evaluation' }] }));
    expect(recent.lastReview!.id).toBe('q');
    expect(recent.nextReview).toBe('2027-01-15');
    expect(recent.reviewOverdue).toBe(false);
  });
});
