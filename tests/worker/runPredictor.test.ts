import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COUNTRY, call, rows, run, signIn, startApp, type TestApp } from './helpers';

let t: TestApp;
let sup: string, viewer: string, abroad: string, boss: string;
const survey = [{ md_ft: 0, inc_deg: 0, azi_deg: 0 }, { md_ft: 9000, inc_deg: 20, azi_deg: 10 }];
const well = { depth_ref: 'bottom', survey, geometry: [], fluids: [] };

beforeAll(async () => {
  t = await startApp();
  sup = await signIn(t, 'sup1', { role: 'slickline_supervisor', fullName: 'Sup One' });
  boss = await signIn(t, 'boss1', { role: 'admin' });
  viewer = await signIn(t, 'view1', { role: 'viewer' });
  abroad = await signIn(t, 'sup2', { role: 'slickline_supervisor', countries: ['Bahrain'] });
  await run(t, `INSERT INTO jobs (id, country, drss_no, ticket_no, well, field, siwhp_psi, target_depth_ft, wire_serial_number, min_restriction_in, created_by) VALUES ('j1', ?, 'DR-77', 'T-1', 'HWYH-1', 'HWYH', 800, 8500, 'W-9', 2.3, 'sup1')`, COUNTRY);
  await run(t, `INSERT INTO wg_wires (wire_serial_number, wire_grade, wire_size, status, rated_mbl_lb, country, wg_synced_at) VALUES ('W-9', 'GD31Mo', '0.125', 'Active', 2700, ?, '2026-11-29')`, COUNTRY);
  for (const n of [1, 2]) await run(t, `INSERT INTO job_diagrams (id, job_id, kind, run_no, items) VALUES (?, 'j1', 'toolstring', ?, ?)`, `d${n}`, n, JSON.stringify([{ part_id: null, kind: 'stem', name: `Stem run ${n}`, length_ft: 10, od_in: 1.5, weight_lb: 100 * n, fn_in: 1.375, top_conn: '15/16"-10', bottom_conn: '15/16"-10' }]));
});
afterAll(async () => { expect(t.wgCalls).toEqual([]); await t.dispose(); });

describe('a job’s survey on Preparation', () => {
  it('is kept under the job’s well, checked, and not overwritten by a stale copy', async () => {
    expect((await call(t, 'GET', '/run-predictor/job-well/j1', { cookie: sup })).json).toMatchObject({ name: 'HWYH-1', saved: null, canEdit: true });
    expect((await call(t, 'PUT', '/run-predictor/job-well/j1', { cookie: sup, body: { data: { survey: [{ md_ft: 'x' }] } } })).status).toBe(400);
    expect((await call(t, 'PUT', '/run-predictor/job-well/j1', { cookie: sup, body: { data: well } })).status).toBe(200);
    expect((await call(t, 'PUT', '/run-predictor/job-well/j1', { cookie: sup, body: { data: well } })).status).toBe(409);
    expect((await call(t, 'PUT', '/run-predictor/job-well/j1', { cookie: viewer, body: { data: well } })).status).toBe(403);
    expect((await call(t, 'GET', '/run-predictor/job-well/j1', { cookie: abroad })).status).toBe(404);
    expect(await rows(t, 'SELECT name, td_ft, max_inc, stations FROM well_data')).toEqual([{ name: 'HWYH-1', td_ft: 9000, max_inc: 20, stations: 2 }]);
  });
});

describe('predictions', () => {
  let id = '';
  const get = async () => (await call(t, 'GET', `/run-predictor/${id}`, { cookie: sup })).json as unknown as { data: { facts: Record<string, string>; tools: { weight_lb: number }[]; wire: Record<string, unknown>; op: Record<string, unknown>; job_id: string }; saved: { kpis: { max_pooh_lb: number } } | null; updated_at: string };
  it('finds the job by its DRSS and takes everything from it, the string of the run asked for', async () => {
    const hits = (await call(t, 'GET', '/run-predictor/jobs?q=DR-77', { cookie: sup })).json as unknown as { id: string }[];
    expect(hits.map((h) => h.id)).toEqual(['j1']);
    expect((await call(t, 'GET', '/run-predictor/jobs?q=%25', { cookie: sup })).json).toEqual([]);
    expect((await call(t, 'GET', '/run-predictor/from-job/j1', { cookie: sup })).json).toMatchObject({ runs: [1, 2] });
    const r = await call(t, 'POST', '/run-predictor', { cookie: sup, body: { job_id: 'j1', run: 2 } });
    expect(r.status).toBe(201); id = r.json.id as string;
    const p = await get();
    expect(p.data).toMatchObject({ job_id: 'j1', facts: { drss_no: 'DR-77', well: 'HWYH-1', prepared_by: 'Sup One' }, wire: { serial: 'W-9', dia_in: 0.125, mbl_lb: 2700 }, op: { siwhp_psi: 800, max_depth_ft: 8500 } });
    expect(p.data.tools).toMatchObject([{ name: 'Stem run 2', weight_lb: 200, kind: 'stem', fn_in: 1.375, top_conn: '15/16"-10' }]);
    expect(p.saved!.kpis.max_pooh_lb).toBeGreaterThan(300);
  });
  it('works the answer out on the server, whatever the browser sends', async () => {
    const p = await get(), first = p.saved!.kpis.max_pooh_lb;
    const data = { ...p.data, tools: [{ ...p.data.tools[0], weight_lb: 400 }], job_id: 'someone-elses', result: { kpis: { max_pooh_lb: 1 } } };
    expect((await call(t, 'PUT', `/run-predictor/${id}`, { cookie: sup, body: { data, updated_at: p.updated_at } })).status).toBe(200);
    const q = await get();
    expect(q.saved!.kpis.max_pooh_lb).toBeGreaterThan(first + 150);
    expect(q.data.job_id).toBe('j1');
    expect((await call(t, 'PUT', `/run-predictor/${id}`, { cookie: sup, body: { data, updated_at: p.updated_at } })).status).toBe(409);
  });
  it('keeps no answer for an incomplete prediction, and no winch file from it', async () => {
    const e = (await call(t, 'POST', '/run-predictor', { cookie: sup, body: { name: 'Empty' } })).json.id as string;
    expect((await call(t, 'GET', `/run-predictor/${e}`, { cookie: sup })).json.saved).toBeNull();
    expect((await call(t, 'POST', `/run-predictor/${e}/exported`, { cookie: sup, body: {} })).status).toBe(409);
    expect((await call(t, 'POST', `/run-predictor/${id}/exported`, { cookie: sup, body: {} })).status).toBe(200);
    expect(JSON.stringify(await rows(t, `SELECT summary FROM audit_log WHERE entity_type = 'run_prediction' AND action = 'export'`))).toContain('.rpr file made');
  });
  it('make their report on the server from what is saved, for anyone who sees them', async () => {
    const r = await call(t, 'POST', `/run-predictor/${id}/report`, { cookie: viewer, body: { parts: ['string_drawing', 'special', 'nonsense'] } });
    expect(r.status).toBe(200);
    expect(String(r.json).startsWith('%PDF')).toBe(true);
    expect(String(r.json)).toContain('SLICKLINE STRING DIAGRAM'); expect(String(r.json)).toContain('Stem run 2'); expect(String(r.json)).toContain('Least string to run in'); expect(String(r.json)).not.toContain('Wire tension at surface');
    expect((await call(t, 'POST', `/run-predictor/${id}/report`, { cookie: abroad, body: {} })).status).toBe(404);
  });
  it('are kept to the country, and to the Utilities rights', async () => {
    expect((await call(t, 'GET', `/run-predictor/${id}`, { cookie: abroad })).status).toBe(404);
    expect((await call(t, 'POST', '/run-predictor', { cookie: abroad, body: { job_id: 'j1' } })).status).toBe(404);
    expect((await call(t, 'POST', '/run-predictor', { cookie: viewer, body: {} })).status).toBe(403);
    expect((await call(t, 'DELETE', `/run-predictor/${id}`, { cookie: viewer })).status).toBe(403);
    expect((await call(t, 'GET', '/run-predictor', {})).status).toBe(401);
  });
  it('outlive the well and the job', async () => {
    const w = ((await call(t, 'GET', '/run-predictor/wells', { cookie: sup })).json as unknown as { wells: { id: string }[] }).wells[0];
    expect((await call(t, 'DELETE', `/run-predictor/wells/${w.id}`, { cookie: sup })).status).toBe(200);
    expect((await get()).saved).not.toBeNull();
    expect((await call(t, 'POST', `/run-predictor/${id}/duplicate`, { cookie: sup, body: {} })).status).toBe(201);
    expect((await call(t, 'DELETE', `/run-predictor/${id}`, { cookie: sup })).status).toBe(200);
  });
});

describe('a Cerberus file', () => {
  it('makes a prediction in the person’s country, checked again on the server', async () => {
    const imported = { name: 'Z', facts: { well: 'ZW-1', drss_no: 'not taken' }, well, op: { siwhp_psi: 700, profile: [] }, fluids_out: null, job_id: 'j1' };
    const r = await call(t, 'POST', '/run-predictor', { cookie: sup, body: { name: 'Z', imported, file: 'a.zcz' } }); expect(r.status).toBe(201);
    const p = (await call(t, 'GET', `/run-predictor/${r.json.id as string}`, { cookie: sup })).json as unknown as { job_id: string | null; country: string; data: { facts: Record<string, string>; op: { siwhp_psi: number; ecc: number }; well_source: string } };
    expect(p).toMatchObject({ job_id: null, country: COUNTRY, data: { facts: { well: 'ZW-1', drss_no: '', prepared_by: 'Sup One' }, op: { siwhp_psi: 700, ecc: 0.75 }, well_source: 'Well, survey and casing from a.zcz' } });
    expect((await call(t, 'POST', '/run-predictor', { cookie: sup, body: { imported: { op: {}, well: { survey: [{ md_ft: 'x' }] } } } })).status).toBe(400);
    expect((await call(t, 'POST', '/run-predictor', { cookie: sup, body: { imported: { well: 5, tools: 'x', op: 'y', wire: 3 } } })).status).toBe(201);
    expect((await call(t, 'POST', '/run-predictor', { cookie: viewer, body: { imported } })).status).toBe(403);
    expect(JSON.stringify(await rows(t, `SELECT summary FROM audit_log WHERE entity_type = 'run_prediction'`))).toContain('from the file a.zcz');
  });
});

describe('defaults', () => {
  type Data = { op: { sbf_rih_lb: number; ecc: number; siwhp_psi: number | null }; friction: { wire: number } };
  const put = (cookie: string, data: unknown, country: string = COUNTRY) => call(t, 'PUT', '/run-predictor/defaults', { cookie, body: { country, data } });
  const read = async (id: string) => ((await call(t, 'GET', `/run-predictor/${id}`, { cookie: sup })).json as unknown as { data: Data; updated_at: string });
  const make = async (body: object = { name: 'D' }) => { const id = (await call(t, 'POST', '/run-predictor', { cookie: sup, body })).json.id as string; return { id, ...(await read(id)) }; };
  it('of the country are set by an admin only, and new predictions start with them', async () => {
    expect((await make()).data.op.sbf_rih_lb).toBe(44);
    expect((await put(sup, { op: { sbf_rih_lb: 60 } })).status).toBe(403); expect((await put(viewer, {})).status).toBe(403);
    expect((await put(boss, { op: { sbf_rih_lb: 60, siwhp_psi: 9999, ecc: 5 }, friction: { wire: 0.2 } })).status).toBe(200);
    expect((await put(boss, {}, 'Nowhere')).status).toBe(400);
    expect((await make()).data).toMatchObject({ op: { sbf_rih_lb: 60, siwhp_psi: null, ecc: 1 }, friction: { wire: 0.2 } });
    expect((await call(t, 'GET', '/run-predictor/defaults', { cookie: sup })).json).toMatchObject({ defaults: { op: { sbf_rih_lb: 60 } }, country: COUNTRY, canSet: false });
    expect((await call(t, 'GET', `/run-predictor/defaults?country=${COUNTRY}`, { cookie: abroad })).json).toMatchObject({ defaults: null });
  });
  it('changed on a job stay with that job, and with no other', async () => {
    await run(t, `INSERT INTO jobs (id, country, drss_no, well, created_by) VALUES ('j-d1', ?, 'j-d1', 'HWYH-1', 'sup1')`, COUNTRY);
    await run(t, `INSERT INTO jobs (id, country, drss_no, well, created_by) VALUES ('j-d2', ?, 'j-d2', 'HWYH-1', 'sup1')`, COUNTRY);
    const one = await make({ job_id: 'j-d1' }); expect(one.data).toMatchObject({ op: { sbf_rih_lb: 60 }, friction: { wire: 0.2 } });
    await call(t, 'PUT', `/run-predictor/${one.id}`, { cookie: sup, body: { data: { ...one.data, op: { ...one.data.op, sbf_rih_lb: 85 }, friction: { ...one.data.friction, wire: 0.33 } } } });
    expect((await make({ job_id: 'j-d1' })).data).toMatchObject({ op: { sbf_rih_lb: 85 }, friction: { wire: 0.33 } });      // the same job
    expect((await make({ job_id: 'j-d2' })).data).toMatchObject({ op: { sbf_rih_lb: 60 }, friction: { wire: 0.2 } });       // another job
    expect((await make()).data).toMatchObject({ op: { sbf_rih_lb: 60 } });
  });
  it('new defaults change no prediction already made, and go back to the app’s own when removed', async () => {
    const kept = await make();
    await put(boss, { op: { sbf_rih_lb: 70 } }); expect((await read(kept.id)).data.op.sbf_rih_lb).toBe(60);
    await run(t, `INSERT INTO run_defaults (id, data, updated_by) VALUES ('user:sup1', '{"op":{"sbf_rih_lb":99}}', 'sup1')`);   // a person's own from 6z.82: not used any more
    expect((await make()).data.op.sbf_rih_lb).toBe(70);
    expect((await put(boss, null)).status).toBe(200); expect((await make()).data.op.sbf_rih_lb).toBe(44);
    expect(JSON.stringify(await rows(t, `SELECT summary FROM audit_log WHERE entity_type = 'run_defaults'`))).toContain(`the defaults of ${COUNTRY} saved`);
  });
});

describe('Well Data', () => {
  it('has one record a well, whatever the capitals', async () => {
    const r = await call(t, 'POST', '/run-predictor/wells', { cookie: sup, body: { name: 'ABQ-1', data: well } });
    expect(r.status).toBe(201);
    expect((await call(t, 'POST', '/run-predictor/wells', { cookie: sup, body: { name: 'abq-1', data: well } })).status).toBe(409);
    expect((await call(t, 'GET', `/run-predictor/wells/${r.json.id}`, { cookie: abroad })).status).toBe(404);
    expect((await call(t, 'PUT', `/run-predictor/wells/${r.json.id}`, { cookie: viewer, body: { data: well } })).status).toBe(403);
  });
});

describe('learned from real runs', () => {
  const body = (data: unknown) => ({ name: 'L', data });
  const value = { scale: 0.88, zero: -20, sbf: 70, in: null, out: 0.21, drag: null };
  it('are kept from a saved prediction with runs, once, for its country, and deleted by whoever kept them or an admin', async () => {
    const id = ((await call(t, 'POST', '/run-predictor', { cookie: sup, body: { name: 'L' } })).json as { id: string }).id;
    const keep = (cookie: string, runs: unknown = [value]) => call(t, 'POST', '/run-predictor/learned', { cookie, body: { run_id: id, runs } });
    expect((await keep(sup)).status).toBe(409); // not saved with runs yet
    const d = ((await call(t, 'GET', `/run-predictor/${id}`, { cookie: sup })).json as { data: Record<string, Record<string, unknown>> }).data;
    const real = [{ name: 'run 1', points: [{ ft: 1000, lb: 300, dir: 'in', fpm: 200, bpm: 2, psi: 900 }] }];
    expect((await call(t, 'PUT', `/run-predictor/${id}`, { cookie: sup, body: body({ ...d, real }) })).status).toBe(200);
    expect((await keep(sup)).status).toBe(400);   // no line, unit or field yet
    expect((await call(t, 'PUT', `/run-predictor/${id}`, { cookie: sup, body: body({ ...d, real, facts: { ...d.facts, field: 'F1', well: 'W1' }, wire: { ...d.wire, dia_in: 0.125 } }) })).status).toBe(200);
    expect((await keep(viewer)).status).toBe(403); expect((await keep(abroad)).status).toBe(404); expect((await keep(sup, [{ out: 9 }])).status).toBe(400); expect((await keep(sup, [value, value])).status).toBe(400);
    expect((await keep(sup)).json).toMatchObject({ runs: 1 }); expect((await keep(sup, [{ ...value, out: 0.3 }])).status).toBe(200);
    const list = async (cookie: string) => ((await call(t, 'GET', '/run-predictor/learned', { cookie })).json as { rows: { id: string; line: string; field: string; runs: unknown[]; canDelete: boolean }[] }).rows;
    const mine = await list(sup); expect(mine).toHaveLength(1); expect(mine[0]).toMatchObject({ line: 'Wire 0.125 in', field: 'F1', runs: [{ ...value, out: 0.3 }], canDelete: true, run_id: id }); expect(await list(abroad)).toEqual([]);
    expect((await call(t, 'DELETE', `/run-predictor/learned/${mine[0].id}`, { cookie: abroad })).status).toBe(404);
    // the values stay when the prediction goes
    expect((await call(t, 'DELETE', `/run-predictor/${id}`, { cookie: sup })).status).toBe(200); expect((await list(sup))[0]).toMatchObject({ run_id: null });
    expect((await call(t, 'DELETE', `/run-predictor/learned/${mine[0].id}`, { cookie: boss })).status).toBe(200); expect(await list(sup)).toEqual([]);
    expect(JSON.stringify(await rows(t, `SELECT summary FROM audit_log WHERE entity_type = 'run_learned'`))).toContain('1 real run');
  });
});
