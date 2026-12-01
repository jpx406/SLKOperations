import { describe, expect, it } from 'vitest';
import { kindOfName, smallestBore, toTool, cleanRun, cleanSurvey, cleanWell, emptyRun, isBraided, missingInputs, parseSurvey, parseWireSize, predict, runFromJob, runSpecial, surveyColumns, toEngine, wireDefaults, type JobForRun, type RunData } from '../src/shared/runPredictor/runData';
import { diagramChecks } from '../src/shared/diagram';
import { diagramPdf } from '../src/shared/diagramPdf';
import { textWidth } from '../src/shared/pdf';
import { ALL_PARTS, DEFAULT_PARTS, REPORT_PARTS, emptyParts, readParts, type ReportPart } from '../src/shared/runPredictor/reportParts';
import { runPdf } from '../src/shared/runPredictor/runPdf';

/** A vertical 10,000 ft gas well, 0.125 in wire, 150 lb string, no pressure: everything can be worked out by hand. */
const base = (over: Partial<RunData> = {}): RunData => ({
  ...emptyRun(),
  well: { depth_ref: 'bottom', survey: [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 10000, inc_deg: 0, azi_deg: 0 }], geometry: [], fluids: [] },
  wire: { serial: 'W1', grade: 'GD31Mo', dia_in: 0.125, mbl_lb: 2700, limit_pct: 50, weight_lb_kft: 41.8, stretch_ft_kft_klb: 2.8, braided: false, water_lb_kft: null, max_temp_f: null, min_sheave_in: null },
  tools: [toTool({ name: 'Stem', length_ft: 10, od_in: 1.5, weight_lb: 150 })],
  op: { ...emptyRun().op, siwhp_psi: 0, sbf_rih_lb: 0, sbf_pooh_lb: 0 }, ...over,
});

describe('the answer', () => {
  it('in a vertical gas well is the string plus the wire, in the app’s units', () => {
    const k = predict(base()).kpis!;
    expect(k.td_pooh_lb).toBeCloseTo(150 + 418, 0);
    expect(k.td_rih_lb).toBeCloseTo(150 + 418, 0);
    expect(k.limit_lb).toBe(1350);
    expect(k.max_pooh_pct).toBeCloseTo((568 / 1350) * 100, 0);
    expect(predict(base()).warnings).toEqual([]);
  });
  it('takes the pressure on the wire area and the stuffing box off running in, the stuffing box on pulling out', () => {
    const k = predict(base({ op: { ...base().op, siwhp_psi: 2000, sbf_rih_lb: 40, sbf_pooh_lb: 50 } })).kpis!;
    const p = 2000 * Math.PI * 0.125 ** 2 / 4;
    expect(k.td_rih_lb).toBeCloseTo(568 - p - 40, 0);
    expect(k.td_pooh_lb).toBeCloseTo(568 - p + 50, 0);
    expect(k.surface_need_lb).toBeCloseTo(p + 40, 0);
  });
  it('says stop when the string cannot go in against the pressure (the package did not)', () => {
    const a = predict(base({ tools: [toTool({ name: 'Stem', length_ft: 5, od_in: 1.5, weight_lb: 30 })], op: { ...base().op, siwhp_psi: 5000, sbf_rih_lb: 44 } }));
    expect(a.kpis!.min_rih_lb).toBeLessThan(0);
    expect(a.warnings.some((w) => w.level === 'danger' && /Add stem weight/.test(w.text))).toBe(true);
    const sp = runSpecial(base({ op: { ...base().op, siwhp_psi: 5000, sbf_rih_lb: 44 } }), predict(base({ op: { ...base().op, siwhp_psi: 5000, sbf_rih_lb: 44 } })).result!);
    expect(sp.min_string_lb).toBeGreaterThan(100);
  });
  it('lightens the string and the wire in brine', () => {
    const w = base(); w.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: 'Brine', density_pcf: 70 }];
    const wire = 418 * (9990 / 10000) * (1 - 1121.3 / 7850), string = 150 - 70 * (Math.PI / 4) * (1.5 / 12) ** 2 * 10;
    expect(predict(w).kpis!.td_pooh_lb).toBeCloseTo(wire + string, -1);
  });
  it('warns over the working limit, near it, and when a tool does not pass', () => {
    expect(predict(base({ wire: { ...base().wire, mbl_lb: 1000 } })).warnings[0]).toMatchObject({ level: 'danger' });
    expect(predict(base({ wire: { ...base().wire, mbl_lb: 1300 } })).warnings[0]).toMatchObject({ level: 'warning' });
    const g = base(); g.well.geometry = [{ top_ft: 5000, length_ft: 10, desc: 'Nipple', id_in: 1.4 }];
    expect(predict(g).warnings.map((w) => w.text).join()).toMatch(/does not pass Nipple/);
    g.op.max_depth_ft = 4000;   // it never gets there
    expect(predict(g).warnings).toEqual([]);
  });
  it('carries the last direction on below the survey, and says so', () => {
    const a = predict(base({ op: { ...base().op, max_depth_ft: 12000 } }));
    expect(a.kpis!.max_depth_ft).toBe(12000);
    expect(a.notes.join()).toMatch(/survey ends at 10,000 ft/);
  });
});

describe('what stops a simulation', () => {
  it('never counts a missing weight as zero', () => {
    const d = base({ tools: [toTool({ name: 'Jar', length_ft: 5, od_in: 1.5, weight_lb: null })] });
    expect(missingInputs(d).join()).toMatch(/weight of Jar/);
    expect(predict(d).result).toBeNull();
  });
  it('asks for the weight of braided line rather than taking solid steel', () => {
    const d = base({ wire: { ...base().wire, dia_in: 0.21875, braided: true, weight_lb_kft: null, stretch_ft_kft_klb: null } });
    expect(wireDefaults(d.wire).weight_lb_kft).toBeNull();
    expect(missingInputs(d)).toHaveLength(2);
    expect(['7/32', '3/16', '0.219'].map(isBraided)).toEqual([true, true, true]);
    expect(['0.108', '0.125', '0.160'].map(isBraided)).toEqual([false, false, false]);
  });
  it('asks for the pressure, the wire and the survey', () => {
    expect(missingInputs(emptyRun()).join()).toMatch(/survey.*size.*MBL.*string.*SIWHP/);
  });
  it('reads wire sizes', () => {
    expect([parseWireSize('0.125'), parseWireSize('3/16'), parseWireSize('0.108"'), parseWireSize(' 0.140 in'), parseWireSize('x'), parseWireSize(null)]).toEqual([0.125, 0.1875, 0.108, 0.14, null, null]);
    expect(wireDefaults(base().wire).weight_lb_kft).toBeCloseTo(41.8, 0);
  });
});

describe('surveys', () => {
  it('reads CSV with other columns, metres and a units row', () => {
    const r = parseSurvey('Well X survey\nStation,MD,TVD,Incl,Azimuth\n,m,m,deg,deg\n1,0,0,0,0\n2,304.8,304,10,350\n', 'm');
    expect(r).toMatchObject({ columns: 'MD, Incl, Azimuth', unitHint: 'm' });
    expect((r as { survey: unknown[] }).survey).toEqual([{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 1000, inc_deg: 10, azi_deg: 350 }]);
  });
  it('reads pasted numbers and LAS, leaving out null values', () => {
    expect((parseSurvey('0 0 0\n1000 5 20\n2000 6 -10', 'ft') as { survey: { azi_deg: number }[] }).survey[2].azi_deg).toBe(350);
    const las = '~Version\nVERS. 2.0:\n~Curve\nDEPT.FT : depth\nGR.API : gamma\nDEVI.DEG : inc\nHAZI.DEG : azi\n~A DEPT GR DEVI HAZI\n100 40 1 10\n200 41 -999.25 -999.25\n300 42 2 12\n';
    const r = parseSurvey(las, 'ft');
    expect(r).toMatchObject({ columns: 'DEPT, DEVI, HAZI', unitHint: 'ft' });
    expect((r as { survey: { md_ft: number }[] }).survey.map((x) => x.md_ft)).toEqual([0, 100, 300]);
  });
  it('refuses what is not a survey', () => {
    expect(parseSurvey('hello', 'ft')).toHaveProperty('error');
    expect(cleanSurvey([{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 100, inc_deg: 200, azi_deg: 0 }])).toHaveProperty('error');
    expect(cleanSurvey([{ md_ft: 100, inc_deg: 1, azi_deg: 0 }, { md_ft: 100, inc_deg: 2, azi_deg: 0 }])).toHaveProperty('error');
    expect(cleanWell({ survey: [], fluids: [{ top_ft: 0, bottom_ft: 100, density_pcf: 60 }, { top_ft: 50, bottom_ft: 200, density_pcf: 60 }] })).toHaveProperty('error');
  });
  it('works out TVD by minimum curvature', () => {
    const c = surveyColumns([{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 1000, inc_deg: 90, azi_deg: 0 }]);
    expect(c.tvd[1]).toBeCloseTo(1000 * 2 / Math.PI, 0);
    expect(c.dls[1]).toBeCloseTo(9, 5);
  });
});

describe('from a job', () => {
  const job: JobForRun = { id: 'j', drss_no: 'D-1', ticket_no: 'T', well: 'W', field: 'F', rig: 'R', unit_number: 'U', start_date: '2026-11-29', client: 'C', siwhp_psi: 500, target_depth_ft: 9000, max_inclination_deg: 30, max_deviation_depth_ft: 6000, min_restriction_in: 2.1, min_restriction_depth_ft: 8000, fluid_type: 'Brine', fluid_weight_pcf: 68 };
  const o = { saved: null, wire: { serial: 'S', grade: 'G', size: '0.125', mbl_lb: 2700 }, tools: base().tools, run_no: 2, prepared_by: 'Me' };
  it('takes the wire, pressure, depth, string, fluid and restriction, and says the path is rough without a survey', () => {
    const d = runFromJob(job, o);
    expect(d).toMatchObject({ job_id: 'j', run_no: 2, wire: { dia_in: 0.125, mbl_lb: 2700, limit_pct: 50 }, op: { siwhp_psi: 500, max_depth_ft: 9000 } });
    expect(d.well.geometry[0]).toMatchObject({ id_in: 2.1, top_ft: 8000 });
    expect(predict(d).notes.join()).toMatch(/rough path/);
  });
  it('uses the well’s own survey when there is one, as a copy', () => {
    const saved = { id: 'w', well: base().well }, d = runFromJob(job, { ...o, saved });
    expect(d).toMatchObject({ well_id: 'w', well_source: '' });
    d.well.survey[1].inc_deg = 50;
    expect(saved.well.survey[1].inc_deg).toBe(0);
    expect(d.well.fluids[0].density_pcf).toBe(68);
  });
  it('gives no invented depth', () => { expect(missingInputs(runFromJob({ ...job, target_depth_ft: null }, o)).join()).toMatch(/survey/); });
});

it('reads strings kept before they were diagram rows', () => {
  expect(toTool({ name: '1 7/8" Hydraulic Jar', length_ft: 4.6, weight_lb: 34, od_in: 1.875 })).toMatchObject({ kind: 'jar_hyd', part_id: null, weight_lb: 34, rollers_pct: 0 });
  expect(toTool({ component: 'Rope socket' })).toMatchObject({ name: 'Rope socket', kind: 'rope_socket' });
  expect(toTool({ name: 'Bailer', kind: 'lubricator' }).kind).toBe('bailer');   // a pressure control type is not a tool
  expect(['Spang Jars', '2" GS Pulling Tool', 'Roller stem', 'Crossover', 'Thing'].map(kindOfName)).toEqual(['jar_mech', 'pulling_tool', 'roller_stem', 'tool_crossover', 'service_tool']);
  const d = base(); d.well.geometry = [{ top_ft: 0, length_ft: 10, desc: 'a', id_in: 3 }, { top_ft: 9000, length_ft: 10, desc: 'b', id_in: 2 }];
  expect(smallestBore(d)).toBe(2); d.op.max_depth_ft = 5000; expect(smallestBore(d)).toBe(3);
});
it('reads saved data back as it was, and cuts what is out of range', () => {
  const r = cleanRun(JSON.parse(JSON.stringify(base())));
  expect((r as { data: RunData }).data).toEqual(base());
  expect((cleanRun({ ...base(), wire: { ...base().wire, limit_pct: 400 } }) as { data: RunData }).data.wire.limit_pct).toBe(90);
  expect(toEngine(base()).wire.maxTension).toBeCloseTo(1350 * 0.45359237, 3);
});
describe('the parts of the report', () => {
  const full = base(); full.well.geometry = [{ top_ft: 0, length_ft: 9000, desc: '7 in casing', id_in: 6.1 }]; full.well.fluids = [{ top_ft: 0, bottom_ft: 10000, name: 'Brine', density_pcf: 70 }];
  full.op.siwhp_psi = 15000; full.op.temp_surface_f = 80; full.op.temp_bottom_f = 220; full.op.wp_low_lb = 800; full.op.wp_high_lb = 1000; full.op.read_lb = 700; full.sens = { a: 'friction_in', av: [0.2, 0.3], b: null, bv: [] }; full.real = [{ name: 'f', points: [{ ft: 500, lb: 100, dir: 'in' }] }]; full.tools = [toTool({ name: 'Stem', length_ft: 5, od_in: 1.5, weight_lb: 60 }), toTool({ name: 'Jar', kind: 'jar_hyd', length_ft: 4, od_in: 1.5, weight_lb: 20, jar_low_lb: 300, jar_high_lb: 500 })];
  const a = predict(full), special = { min_string_lb: 222, string_lb: 60, wp_min_lb: 100, wp_max_lb: 900, wp_ok: true };
  const pdf = (parts: ReportPart[]) => new TextDecoder('latin1').decode(runPdf({ name: 'T', data: full, answer: a, special, saved: 'now', savedAt: '2026-11-29T10:00:00Z', by: 'Me', parts }));
  const title: Record<ReportPart, string> = { jars: '(Jar activation:', limits: '(Speed and pump rate', read: 'lb read at', sens: '(Sensitivity)', field: '(Weights of real runs)', options: '(Limits and how', reach: '(Reaching depth)', depth: '(Working at depth)', tools: '(The string weighs', special: 'Least string to run in', string_drawing: 'SLICKLINE STRING DIAGRAM', weak: '(Contingencies)', tension_chart: '(At the slack limit)', head_chart: '(Cable head tension) Tj', stretch_chart: '(Stretch \\(ft\\)) Tj', pressure_chart: '(Pressure along the wire', force_chart: '(Tension along the wire', flow_chart: '(Fluid speed', overpull_chart: '(Lowest tension on the wire)', path: '(Well path) Tj',
    notes: "(Winch operator's notes)", operation: '(Operation) Tj', wire: 'Breaking strength \\(MBL\\)', friction: '(Friction and band)', string: '(Tool string, top to bottom)', casing: '(Casing and tubing)', fluids: '(Well fluid)', conditions: '(Temperature) Tj', survey: '(Survey data)', tension_data: '(Tension at surface \\(lb\\)) Tj', head_data: '(Tension at the cable head \\(lb\\)) Tj', stretch_data: '(Wire stretch \\(ft\\)) Tj' };
  it('prints each one only when it is chosen', () => {
    for (const { key } of REPORT_PARTS) {
      expect(pdf([key]), key).toContain(title[key]);
      expect(pdf(ALL_PARTS.filter((x) => x !== key)), key).not.toContain(title[key]);
    }
  });
  it('always has the cover, with every stop, the logo and the notice, with nothing chosen', () => {
    expect(a.warnings.some((w) => w.level === 'danger')).toBe(true);
    for (const s of [pdf([]), pdf(ALL_PARTS)]) { expect(s).toContain('STOP: '); expect(s).toContain('Highest pull'); expect(s).toContain('(TOOL DEPLOYMENT SIMULATION)'); expect(s).toContain('Stop: with these inputs'); for (const c of a.status!.checks) if (c.level === 'red') expect(s).toContain(`(${c.code} `); expect(s.split('/Im1 Do').length).toBeGreaterThan(1); expect(s).toContain('Planning aid'); expect(s).toContain('Assumed: '); expect(s).not.toMatch(/NaN|undefined|Infinity/); }
  });
  it('remembers a choice, leaving out what it does not know', () => {
    expect(readParts(['survey', 'nonsense', 'special'])).toEqual(['special', 'survey']);
    expect(readParts([])).toEqual([]);
    expect(readParts(null)).toBeNull();
    expect(DEFAULT_PARTS.every((x) => ALL_PARTS.includes(x))).toBe(true);
    expect([emptyParts(full), emptyParts(base())]).toEqual([[], ['casing', 'fluids', 'conditions', 'jars', 'read', 'sens', 'field']]);
  });
  it('keeps every value inside its column, however long', () => {
    const d = base(); d.facts = { ...d.facts, well: 'W'.repeat(80), rig: 'RIG NAME THAT GOES ON AND ON '.repeat(3) }; d.tools = [{ ...d.tools[0], name: 'M'.repeat(80) }];
    const s = new TextDecoder('latin1').decode(runPdf({ name: 'T', data: d, answer: predict(d), special, saved: '', savedAt: '2026-11-29T10:00:00Z', by: '', parts: ['special', 'operation', 'wire', 'friction', 'string'] }));
    const rowsAt = new Map<string, [number, number][]>();
    s.split('\nstream\n').slice(1).forEach((page, pi) => { for (const m of page.matchAll(/\/(F[12]) (\S+) Tf (\S+) (\S+) Td \((.*)\) Tj/g)) { const t = m[5].replace(/\\\d{3}/g, 'n').replace(/\\(.)/g, '$1'), k = `${pi}:${m[4]}`; rowsAt.set(k, [...(rowsAt.get(k) ?? []), [Number(m[3]), Number(m[3]) + textWidth(t, Number(m[2]), m[1] === 'F2')]]); } });
    for (const r of rowsAt.values()) { r.sort((a, b) => a[0] - b[0]); for (let i = 1; i < r.length; i++) expect(r[i - 1][1]).toBeLessThan(r[i][0]); }
    expect(rowsAt.size).toBeGreaterThan(20);
  });
  it('prints the tool string as the Tool String Diagram does, on one page of its own', () => {
    const rows = [toTool({ name: 'Rope socket', length_ft: 0.9, od_in: 1.5, weight_lb: 8 }), toTool({ name: 'Stem 5 ft', kind: 'stem', length_ft: 5, od_in: 1.5, weight_lb: 47, top_conn: '15/16"-10', bottom_conn: '15/16"-10', fn_in: 1.375 })];
    const d = { ...full, tools: rows, run_no: 2 }, s = new TextDecoder('latin1').decode(runPdf({ name: 'T', data: d, answer: predict(d), special: null, saved: '', savedAt: '2026-11-29T10:00:00Z', by: '', parts: ['string_drawing'] }));
    const alone = new TextDecoder('latin1').decode(diagramPdf({ style: 'sheet', kind: 'toolstring', run_no: 2, rev: 0, status: 'draft', rows, checks: diagramChecks('toolstring', null, [rows], { mpwhp_psi: 15000, h2s_ppm: null, min_id_in: 6.1, wire_in: 0.125 }), job: { client: '', well: null, field: null, rig: null, unit_number: null, date: null, ticket_no: null, drss_no: null }, facts: { siwhp_psi: 15000, h2s_ppm: null, min_restriction_in: 6.1, wire_in: 0.125, md_ft: 10000, tvd_ft: null }, prepared: null, verified: null, reviewed: null }));
    const draw = (x: string) => { const pages = x.split('\nstream\n').slice(1).map((q) => q.split('\nendstream')[0]).filter((q) => q.includes('SLICKLINE STRING DIAGRAM')); expect(pages).toHaveLength(1); return pages[0].split('\n').filter((l) => !/Page \d|QAF14010 Rev 2 |Deployment Simulation/.test(l)).join('\n').replace(/\(Deployment Simulation[^]*$/, ''); };
    expect(draw(s)).toContain('RUN 2');
    // line for line the same sheet, but for the footer
    const cut = (x: string) => draw(x).split('\n').filter((l) => !/ 24\.00 Td| 24 Td| 34 m/.test(l));
    expect(cut(s)).toEqual(cut(alone));
  });
  it('repeats the headings of a long table on each page', () => {
    const long = base(); long.well.survey = Array.from({ length: 200 }, (_, i) => ({ md_ft: i * 50, inc_deg: 0, azi_deg: 0 }));
    const s = new TextDecoder('latin1').decode(runPdf({ name: 'T', data: long, answer: predict(long), special: null, saved: '', savedAt: '2026-11-29T10:00:00Z', by: '', parts: ['survey'] }));
    expect(s.split('(Azimuth)').length - 1).toBe(s.split('/Type /Page ').length - 2);   // all but the cover
  });
});

it('makes the PDF', () => {
  const d = base(), bytes = runPdf({ name: 'Test', data: d, answer: predict(d), special: null, saved: 'now', savedAt: '2026-11-29T10:00:00Z', by: 'Me' }), s = new TextDecoder('latin1').decode(bytes);
  expect(s.startsWith('%PDF')).toBe(true);
  expect(s).toContain('NESR Operation Hub - Tool Deployment Simulation, engine'); expect(s).toContain('Planning aid'); expect(s).not.toMatch(/NESR Slickline|SLK Operations Hub|[Pp]rediction/);
  expect(s).not.toMatch(/NaN|undefined/);
});

describe('the checks and the winch notes', () => {
  const of = (d: RunData) => predict(d), code = (d: RunData, c: string) => of(d).status!.checks.find((x) => x.code === c)!;
  it('are green on an easy run and red when it can’t be done', () => {
    expect(of(base()).status!.checks.filter((c) => c.level === 'red')).toEqual([]);
    const no = base({ op: { ...base().op, siwhp_psi: 15000 } });
    expect(of(no).status).toMatchObject({ overall: 'red' }); expect(code(no, 'T2').level).toBe('red'); expect(code(no, 'B1').level).toBe('red');
  });
  it('say what is not worked out rather than guess', () => {
    expect([code(base(), 'WP1').level, code(base(), 'MD2').level, code(base(), 'T7').level]).toEqual(['na', 'na', 'na']);
    expect(code(base(), 'F1').text[0]).toMatch(/needs the fluid/);
  });
  it('work out the overpull by hand: the safe operating load less the wire, less the string', () => {
    const d = base(), w = of(d).winch, last = w[w.length - 1];
    expect(w.map((r) => r.depth).slice(0, 3)).toEqual([10, 500, 1000]); expect(last.depth).toBe(10000);
    expect(last.sol).toBeCloseTo(1350, 3); expect(last.pick!).toBeCloseTo(1350 - 41.8 * 9.99, 0);
    expect(code(d, 'MD1').text[0]).toMatch(/782 lb/);
    expect(last.sw70).toBeNull();
  });
  it('compare the pull on the weak point with the breaking strength', () => {
    const d = base({ op: { ...base().op, wp_low_lb: 2000, wp_high_lb: 2600 } });
    expect(code(d, 'WP2').level).toBe('red'); expect(code(d, 'WP2').text[0]).toMatch(/111\.\d %/);
  });
  it('read back a simulation kept before, with one friction for both ways', () => {
    const old = JSON.parse(JSON.stringify(base())); old.friction = { wire: 0.2, tools: 0.15, factor: 1 }; for (const key of ['speed_rih_fpm', 'profile', 'visc_cp', 'temp_surface_f']) delete old.op[key];
    const d = (cleanRun(old) as { data: RunData }).data;
    expect(d.friction).toEqual({ wire: 0.2, wire_out: 0.2, tools: 0.15, tools_out: 0.15, factor: 1 }); expect(d.op).toMatchObject({ speed_rih_fpm: 100, profile: [], visc_cp: 1, temp_surface_f: null });
  });
  it('keep the conditions by depth in order, and say so in the report', () => {
    const row = { speed_fpm: 200, whp_psi: 900, rate_bpm: 2, tractor_lb: 0 }, d = (cleanRun({ ...base(), op: { ...base().op, profile: [{ ...row, dir: 'out', to_ft: 9000 }, { ...row, dir: 'in', to_ft: 10000 }, { ...row, dir: 'in', to_ft: 4000 }, { dir: 'in' }] } }) as { data: RunData }).data;
    expect(d.op.profile.map((r) => [r.dir, r.to_ft])).toEqual([['in', 4000], ['in', 10000], ['out', 9000]]);
    const s = new TextDecoder('latin1').decode(runPdf({ name: 'T', data: d, answer: predict(d), special: null, saved: '', savedAt: '2026-11-29T10:00:00Z', by: '', parts: ['operation', 'conditions'] }));
    expect(s).toContain('Changes with depth'); expect(s).toContain('(Conditions on the way in)');
  });
});
