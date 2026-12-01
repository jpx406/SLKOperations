import { Hono } from 'hono';
import { canEditStage } from '../shared/stages';
import { copyName } from '../shared/utilities';
import { ENGINE_VERSION, applyDefaults, cleanRun, cleanWell, emptyRun, pickDefaults, predict, runFromJob, runSpecial, surveyTotals, toTool, type JobForRun, type WellData } from '../shared/runPredictor/runData';
import { DEFAULT_PARTS, readParts } from '../shared/runPredictor/reportParts';
import { runPdf } from '../shared/runPredictor/runPdf';
import { cleanLearned, lineOf, type LearnedRow } from '../shared/runPredictor/learned';
import { applyZcz, type ZczPart } from '../shared/runPredictor/zcz';
import { riyadhStamp } from '../shared/dates';
import type { AppBindings, AuthedUser, Env } from './env';
import { getJob } from './jobs';
import { logRow } from './lib';

// Utilities, Deployment Simulation and Well Data (6z.78), mounted at /run-predictor. Everything is kept to the person's countries.
// A simulation is worked out again here when it is saved, so the figures kept are the server's. A well's survey can also be
// added from the job's Preparation, with the Preparation right.

export const runPredictor = new Hono<AppBindings>();

const now = () => new Date().toISOString();
const MAX_BYTES = 600_000;
const audit = (env: Env, u: AuthedUser, action: string, entity: string, id: string, summary: string) => logRow(env, u.username, action, entity, id, summary);
const scope = (u: AuthedUser) => JSON.stringify(u.countries);
const text = (v: unknown, n = 120) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
const parse = <T>(s: string | null): T | null => { try { return s ? (JSON.parse(s) as T) : null; } catch { return null; } };
const readBody = async (c: { req: { text(): Promise<string> } }): Promise<Record<string, unknown> | null> => {
  const t = await c.req.text();
  if (t.length > MAX_BYTES) return null;
  const o = parse<Record<string, unknown>>(t);
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
};
const mayDelete = (u: AuthedUser, by: string) => u.role === 'admin' || !!u.menus.utilities?.delete || by === u.username;
const newCountry = (u: AuthedUser, h: string | undefined) => (h && u.countries.includes(h) ? h : u.countries[0]);

// ---- wells --------------------------------------------------------------------------------------------------------

interface WellRow { id: string; country: string; name: string; field: string | null; data: string; created_by: string; updated_at: string; updated_by: string }
const wellOf = (r: WellRow) => ({ id: r.id, country: r.country, name: r.name, field: r.field, updated_at: r.updated_at, well: parse<WellData>(r.data)! });
const findWell = (env: Env, u: AuthedUser, id: string) => env.DB.prepare('SELECT * FROM well_data WHERE id = ? AND country IN (SELECT value FROM json_each(?))').bind(id, scope(u)).first<WellRow>();
const wellByName = (env: Env, country: string, name: string) => env.DB.prepare('SELECT * FROM well_data WHERE country = ? AND name = ?').bind(country, name).first<WellRow>();
async function saveWell(env: Env, u: AuthedUser, o: { country: string; name: string; field: string | null; data: unknown }) {
  const w = cleanWell(o.data);
  if ('error' in w) return w;
  const t = surveyTotals(w.well.survey), at = now(), id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO well_data (id, country, name, field, data, td_ft, max_inc, max_dls, stations, created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (country, name) DO UPDATE SET field = coalesce(excluded.field, well_data.field), data = excluded.data, td_ft = excluded.td_ft, max_inc = excluded.max_inc, max_dls = excluded.max_dls,
        stations = excluded.stations, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(id, o.country, o.name, o.field, JSON.stringify(w.well), t.td_ft, t.max_inc, t.max_dls, w.well.survey.length, u.username, u.username, at),
    audit(env, u, 'edit', 'well_data', o.name, `Well ${o.name}: ${w.well.survey.length} survey stations${t.td_ft ? ` to ${Math.round(t.td_ft)} ft` : ''}`),
  ]);
  return { row: (await wellByName(env, o.country, o.name))! };
}

runPredictor.get('/wells', async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(`SELECT w.id, w.country, w.name, w.field, w.td_ft, w.max_inc, w.max_dls, w.stations, w.updated_at, w.created_by, coalesce(p.full_name, w.updated_by) AS updated_by_name
    FROM well_data w LEFT JOIN user_roles p ON p.username = w.updated_by WHERE w.country IN (SELECT value FROM json_each(?)) ORDER BY w.name`).bind(scope(u)).all<{ created_by: string }>();
  return c.json({ wells: results.map((r) => ({ ...r, canDelete: mayDelete(u, r.created_by) })), canEdit: !!u.menus.utilities?.edit });
});
runPredictor.get('/wells/:id', async (c) => {
  const u = c.get('user'), r = await findWell(c.env, u, c.req.param('id'));
  return r ? c.json({ ...wellOf(r), canEdit: !!u.menus.utilities?.edit, canDelete: mayDelete(u, r.created_by) }) : c.json({ error: 'Well not found' }, 404);
});
runPredictor.post('/wells', async (c) => {
  const u = c.get('user'), b = await readBody(c);
  if (!b) return c.json({ error: 'The well data is too large' }, 413);
  const name = text(b.name, 60), country = newCountry(u, c.req.header('X-SLK-Country'));
  if (!name) return c.json({ error: 'Give the well its name' }, 400);
  if (!country) return c.json({ error: 'Your account has no country' }, 403);
  if (await wellByName(c.env, country, name)) return c.json({ error: `${name} is already in Well Data` }, 409);
  const r = await saveWell(c.env, u, { country, name, field: text(b.field, 60) || null, data: b.data ?? {} });
  return 'error' in r ? c.json({ error: r.error }, 400) : c.json({ id: r.row.id }, 201);
});
runPredictor.put('/wells/:id', async (c) => {
  const u = c.get('user'), w = await findWell(c.env, u, c.req.param('id'));
  if (!w) return c.json({ error: 'Well not found' }, 404);
  const b = await readBody(c);
  if (!b) return c.json({ error: 'The well data is too large' }, 413);
  if (b.updated_at !== undefined && b.updated_at !== w.updated_at) return c.json({ error: 'Someone else changed this well. Reload it, then make your change again' }, 409);
  const r = await saveWell(c.env, u, { country: w.country, name: w.name, field: text(b.field, 60) || null, data: b.data });
  return 'error' in r ? c.json({ error: r.error }, 400) : c.json({ ok: true, updated_at: r.row.updated_at });
});
runPredictor.delete('/wells/:id', async (c) => {
  const u = c.get('user'), w = await findWell(c.env, u, c.req.param('id'));
  if (!w) return c.json({ error: 'Well not found' }, 404);
  if (!mayDelete(u, w.created_by)) return c.json({ error: 'Only whoever added the well, or an admin, can delete it' }, 403);
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM well_data WHERE id = ?').bind(w.id), audit(c.env, u, 'delete', 'well_data', w.name, `Well ${w.name} deleted from Well Data`)]);
  return c.json({ ok: true });
});

// ---- a job's well, on Preparation -----------------------------------------------------------------------------------

runPredictor.get('/job-well/:jobId', async (c) => {
  const u = c.get('user'), job = await getJob(c.env, u, c.req.param('jobId'));
  if (!job) return c.json({ error: 'Job not found' }, 404);
  const r = job.well ? await wellByName(c.env, job.country, job.well.trim()) : null;
  return c.json({ name: job.well, saved: r ? wellOf(r) : null, canEdit: canEditStage(u.menus, 'preparation') });
});
runPredictor.put('/job-well/:jobId', async (c) => {
  const u = c.get('user'), job = await getJob(c.env, u, c.req.param('jobId'));
  if (!job) return c.json({ error: 'Job not found' }, 404);
  if (!canEditStage(u.menus, 'preparation')) return c.json({ error: 'Your role cannot change Preparation' }, 403);
  const name = text(job.well, 60);
  if (!name) return c.json({ error: 'Fill in the well on Design first' }, 409);
  const b = await readBody(c);
  if (!b) return c.json({ error: 'The survey is too large' }, 413);
  const cur = await wellByName(c.env, job.country, name);
  if (cur && b.updated_at !== cur.updated_at) return c.json({ error: 'Someone else changed this well. Reload it, then make your change again' }, 409);
  const r = await saveWell(c.env, u, { country: job.country, name, field: job.field ?? null, data: b.data });
  return 'error' in r ? c.json({ error: r.error }, 400) : c.json({ ok: true, updated_at: r.row.updated_at });
});

// ---- starting from a job --------------------------------------------------------------------------------------------

/** Jobs to link, by DRSS, ticket or well. */
runPredictor.get('/jobs', async (c) => {
  const u = c.get('user');
  if (!u.menus.jobs?.view) return c.json([]);
  const q = text(c.req.query('q'), 60).replace(/[\\%_]/g, (x) => `\\${x}`);
  const { results } = await c.env.DB.prepare(`SELECT id, drss_no, ticket_no, well, rig, start_date, status FROM jobs
    WHERE deleted_at IS NULL AND country IN (SELECT value FROM json_each(?1)) AND status <> 'canceled'
      AND (?2 = '' OR drss_no LIKE ?3 ESCAPE '\\' OR ticket_no LIKE ?3 ESCAPE '\\' OR well LIKE ?3 ESCAPE '\\')
    ORDER BY (drss_no = ?2) DESC, start_date DESC LIMIT 30`).bind(scope(u), q, `%${q}%`).all();
  return c.json(results);
});

/** Everything a simulation takes from a job: well and survey, wire, pressure, depth, and the string of one run. */
async function fromJob(env: Env, u: AuthedUser, jobId: string, run: number | null) {
  const job = u.menus.jobs?.view ? await getJob(env, u, jobId) : null;
  if (!job) return null;
  const [saved, wire, strings] = await Promise.all([
    job.well ? wellByName(env, job.country, job.well.trim()) : null,
    job.wire_serial_number ? env.DB.prepare('SELECT wire_serial_number AS serial, wire_grade AS grade, wire_size AS size, rated_mbl_lb AS mbl_lb FROM wg_wires WHERE wire_serial_number = ?').bind(job.wire_serial_number).first<{ serial: string; grade: string | null; size: string | null; mbl_lb: number | null }>() : null,
    env.DB.prepare(`SELECT run_no, items FROM job_diagrams WHERE job_id = ? AND kind = 'toolstring' AND items <> '[]' ORDER BY run_no`).bind(jobId).all<{ run_no: number; items: string }>(),
  ]);
  const runs = strings.results.map((s) => s.run_no), pick = strings.results.find((s) => s.run_no === run) ?? strings.results[0];
  const tools = (pick ? parse<unknown[]>(pick.items) ?? [] : ((job.toolstring ?? []) as unknown[])).map(toTool);
  const j = job as unknown as JobForRun;
  const data = runFromJob({ ...j, client: job.location ?? null, max_deviation_depth_ft: job.max_deviation_depth_ft ?? null, min_restriction_depth_ft: job.min_restriction_depth_ft ?? null },
    { saved: saved ? wellOf(saved) : null, wire, tools, run_no: pick?.run_no ?? null, prepared_by: u.fullName });
  return { job, data, runs };
}
runPredictor.get('/from-job/:jobId', async (c) => {
  const r = await fromJob(c.env, c.get('user'), c.req.param('jobId'), Number(c.req.query('run')) || null);
  return r ? c.json({ data: r.data, runs: r.runs }) : c.json({ error: 'Job not found' }, 404);
});

runPredictor.get('/wires', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT wire_serial_number AS serial, wire_grade AS grade, wire_size AS size, rated_mbl_lb AS mbl_lb, drum_no, country FROM wg_wires
    WHERE wg_active = 1 AND lower(coalesce(status, 'active')) NOT IN ('retired', 'inactive') AND (country IS NULL OR country IN (SELECT value FROM json_each(?))) ORDER BY wire_serial_number LIMIT 500`).bind(scope(c.get('user'))).all();
  return c.json(results);
});

// ---- defaults ---------------------------------------------------------------------------------------------------------
// What a job's first simulation starts with: the country's defaults, set by an admin, else the app's own (6z.83). What is
// changed after that stays with the job: its next simulation starts from its last one, and no other job is touched.

const countryDefaults = async (env: Env, country: string) => parse<Record<string, unknown>>((await env.DB.prepare('SELECT data FROM run_defaults WHERE id = ?').bind(`country:${country}`).first<{ data: string }>())?.data ?? null);
/** The settings of the job's last simulation, when it has one. */
const jobSettings = async (env: Env, jobId: string) => {
  const r = await env.DB.prepare('SELECT data FROM run_predictions WHERE job_id = ? ORDER BY updated_at DESC LIMIT 1').bind(jobId).first<{ data: string }>(), c = r ? cleanRun(parse(r.data)) : null;
  return c && 'data' in c ? pickDefaults(c.data) : null;
};
runPredictor.get('/defaults', async (c) => {
  const u = c.get('user'), country = newCountry(u, c.req.query('country') ?? c.req.header('X-SLK-Country'));
  return c.json({ defaults: country ? await countryDefaults(c.env, country) : null, country: country ?? null, canSet: u.role === 'admin' });
});
runPredictor.put('/defaults', async (c) => {
  const u = c.get('user'), b = await readBody(c), country = text(b?.country, 60);
  if (u.role !== 'admin') return c.json({ error: 'Only an admin can set the defaults of a country' }, 403);
  if (!b || !u.countries.includes(country)) return c.json({ error: 'Choose the country' }, 400);
  const id = `country:${country}`;
  if (b.data === null) {
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM run_defaults WHERE id = ?').bind(id), audit(c.env, u, 'delete', 'run_defaults', id, `Deployment Simulation: the defaults of ${country} removed`)]);
    return c.json({ ok: true });
  }
  // read through a simulation, so only known figures in range are kept
  const d = pickDefaults(applyDefaults(emptyRun(), b.data));
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO run_defaults (id, data, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at').bind(id, JSON.stringify(d), u.username, now()),
    audit(c.env, u, 'edit', 'run_defaults', id, `Deployment Simulation: the defaults of ${country} saved (friction ${d.friction.wire} in, ${d.friction.wire_out} out)`),
  ]);
  return c.json({ ok: true });
});

// ---- learned from real runs (6z.85) -----------------------------------------------------------------------------------

runPredictor.get('/learned', async (c) => {
  const u = c.get('user'), country = newCountry(u, c.req.query('country') ?? c.req.header('X-SLK-Country'));
  if (!country) return c.json({ rows: [] });
  const { results } = await c.env.DB.prepare(`SELECT l.id, l.run_id, l.name, l.well, l.line, l.unit, l.field, l.runs, l.updated_at, l.created_by, coalesce(p.full_name, l.updated_by) AS updated_by_name
    FROM run_learned l LEFT JOIN user_roles p ON p.username = l.updated_by WHERE l.country = ? ORDER BY l.updated_at DESC LIMIT 500`).bind(country).all<Record<string, string>>();
  return c.json({ rows: results.map(({ created_by, runs, ...r }) => ({ ...r, runs: cleanLearned(parse(runs)), canDelete: mayDelete(u, created_by) })) as unknown as LearnedRow[] });
});
/** Keeps what the runs of a saved simulation gave: { run_id, runs }. Keeping again replaces it. */
runPredictor.post('/learned', async (c) => {
  const u = c.get('user'), b = await readBody(c), r = await findRun(c.env, u, text(b?.run_id, 60));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  const runs = cleanLearned(b?.runs), clean = cleanRun(parse(r.data));
  if ('error' in clean || !clean.data.real?.length) return c.json({ error: 'Save the simulation with its real runs first' }, 409);
  if (!runs.length) return c.json({ error: 'No run gave a value to keep' }, 400);
  if (runs.length > clean.data.real.length) return c.json({ error: 'There are more values than runs. Reload the page' }, 400);
  const d = clean.data, line = lineOf(d.wire);
  if (!line || !(d.facts.field.trim() || d.facts.unit_number.trim())) return c.json({ error: 'Fill in the line, and the field or the unit, first' }, 400);
  const at = now();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO run_learned (id, country, run_id, name, well, line, unit, field, runs, created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (run_id) WHERE run_id IS NOT NULL DO UPDATE SET name = excluded.name, well = excluded.well, line = excluded.line, unit = excluded.unit, field = excluded.field, runs = excluded.runs, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(crypto.randomUUID(), r.country, r.id, r.name, d.facts.well, line, d.facts.unit_number, d.facts.field, JSON.stringify(runs), u.username, u.username, at),
    audit(c.env, u, 'edit', 'run_learned', r.id, `Deployment Simulation: values from ${runs.length} real run${runs.length === 1 ? '' : 's'} of “${r.name}” kept (${line}${d.facts.field ? `, ${d.facts.field}` : ''})`),
  ]);
  return c.json({ ok: true, runs: runs.length });
});
runPredictor.delete('/learned/:id', async (c) => {
  const u = c.get('user'), r = await c.env.DB.prepare('SELECT id, name, created_by FROM run_learned WHERE id = ? AND country IN (SELECT value FROM json_each(?))').bind(c.req.param('id'), scope(u)).first<{ id: string; name: string; created_by: string }>();
  if (!r) return c.json({ error: 'Not found' }, 404);
  if (!mayDelete(u, r.created_by)) return c.json({ error: 'Only whoever kept the values, or an admin, can delete them' }, 403);
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM run_learned WHERE id = ?').bind(r.id), audit(c.env, u, 'delete', 'run_learned', r.id, `Deployment Simulation: values from the real runs of “${r.name}” deleted`)]);
  return c.json({ ok: true });
});

// ---- simulations ----------------------------------------------------------------------------------------------------

interface RunRow { id: string; country: string; name: string; job_id: string | null; data: string; result: string | null; engine_version: string | null; created_by: string; created_at: string; updated_by: string; updated_at: string }
const findRun = (env: Env, u: AuthedUser, id: string) => env.DB.prepare('SELECT * FROM run_predictions WHERE id = ? AND country IN (SELECT value FROM json_each(?))').bind(id, scope(u)).first<RunRow>();

runPredictor.get('/', async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(`SELECT r.id, r.name, r.country, r.job_id, r.created_by, r.updated_at, coalesce(p.full_name, r.updated_by) AS updated_by_name,
      json_extract(r.data, '$.facts.well') AS well, json_extract(r.data, '$.facts.drss_no') AS drss_no,
      json_extract(r.result, '$.kpis.max_pooh_lb') AS max_pooh_lb, json_extract(r.result, '$.kpis.max_pooh_pct') AS max_pooh_pct,
      (SELECT count(*) FROM json_each(r.result, '$.warnings') w WHERE json_extract(w.value, '$.level') = 'danger') AS dangers
    FROM run_predictions r LEFT JOIN user_roles p ON p.username = r.updated_by WHERE r.country IN (SELECT value FROM json_each(?)) ORDER BY r.updated_at DESC LIMIT 300`).bind(scope(u)).all<{ created_by: string }>();
  return c.json({ runs: results.map((r) => ({ ...r, canDelete: mayDelete(u, r.created_by) })), canEdit: !!u.menus.utilities?.edit });
});

/** Starts a simulation, empty, from a job ({ job_id, run }) or from a .zcz file read in the page ({ imported, file }). */
runPredictor.post('/', async (c) => {
  const u = c.get('user'), b = await readBody(c);
  if (!b) return c.json({ error: 'The simulation is too large' }, 413);
  let data = { ...emptyRun(), facts: { ...emptyRun().facts, prepared_by: u.fullName } }, country = newCountry(u, c.req.header('X-SLK-Country'));
  if (b.job_id) {
    const r = await fromJob(c.env, u, text(b.job_id, 60), Number(b.run) || null);
    if (!r) return c.json({ error: 'Job not found' }, 404);
    data = r.data; country = r.job.country;
  }
  if (!country) return c.json({ error: 'Your account has no country' }, 403);
  const start = (data.job_id ? await jobSettings(c.env, data.job_id) : null) ?? (await countryDefaults(c.env, country));
  if (start) data = applyDefaults(data, start);
  const file = text(b.file);
  if (b.imported && typeof b.imported === 'object' && !Array.isArray(b.imported)) {
    const clean = cleanRun({ ...applyZcz(data, b.imported as ZczPart, file || 'a .zcz file'), job_id: data.job_id });
    if ('error' in clean) return c.json({ error: clean.error }, 400);
    data = clean.data;
  }
  const id = crypto.randomUUID(), name = text(b.name) || [data.facts.well || 'Deployment Simulation', data.facts.drss_no, data.run_no ? `Run ${data.run_no}` : ''].filter(Boolean).join(' ') || 'Deployment Simulation';
  const a = predict(data);
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO run_predictions (id, country, name, job_id, data, result, engine_version, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, country, name, data.job_id, JSON.stringify(data), a.kpis ? JSON.stringify({ kpis: a.kpis, warnings: a.warnings, notes: a.notes }) : null, a.kpis ? ENGINE_VERSION : null, u.username, u.username),
    audit(c.env, u, 'create', 'run_prediction', id, `Deployment Simulation “${name}”${data.facts.drss_no ? ` from DRSS ${data.facts.drss_no}` : ''}${b.imported ? ` from the file ${file}` : ''}`),
  ]);
  return c.json({ id }, 201);
});

runPredictor.get('/:id', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  const clean = cleanRun(parse(r.data));
  if ('error' in clean) return c.json({ error: 'This simulation could not be read' }, 500);
  return c.json({ id: r.id, name: r.name, country: r.country, job_id: r.job_id, data: clean.data, saved: parse(r.result), engine_version: r.engine_version, updated_at: r.updated_at, canEdit: !!u.menus.utilities?.edit, canDelete: mayDelete(u, r.created_by) });
});

runPredictor.put('/:id', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  const b = await readBody(c);
  if (!b) return c.json({ error: 'The simulation is too large' }, 413);
  const name = b.name === undefined ? r.name : text(b.name);
  if (!name) return c.json({ error: 'Give the simulation a name' }, 400);
  if (b.updated_at !== undefined && b.updated_at !== r.updated_at) return c.json({ error: 'Someone else saved this simulation. Reload it, then make your change again' }, 409);
  const clean = cleanRun(b.data === undefined ? parse(r.data) : b.data);
  if ('error' in clean) return c.json({ error: clean.error }, 400);
  // the job link is set when the simulation starts, not by the browser
  const data = { ...clean.data, job_id: r.job_id }, a = predict(data), at = now();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE run_predictions SET name = ?, data = ?, result = ?, engine_version = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .bind(name, JSON.stringify(data), a.kpis ? JSON.stringify({ kpis: a.kpis, warnings: a.warnings, notes: a.notes }) : null, a.kpis ? ENGINE_VERSION : null, u.username, at, r.id),
    audit(c.env, u, 'edit', 'run_prediction', r.id, `Deployment Simulation “${name}”${a.kpis ? `: ${Math.round(a.kpis.max_pooh_lb)} lb pulling out, ${Math.round(a.kpis.max_pooh_pct)} % of the working limit` : ', not complete'}`),
  ]);
  return c.json({ ok: true, name, updated_at: at });
});

runPredictor.post('/:id/duplicate', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  const { results } = await c.env.DB.prepare('SELECT name FROM run_predictions WHERE country = ?').bind(r.country).all<{ name: string }>();
  const id = crypto.randomUUID(), name = copyName(r.name, results.map((x) => x.name));
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO run_predictions (id, country, name, job_id, data, result, engine_version, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, r.country, name, r.job_id, r.data, r.result, r.engine_version, u.username, u.username),
    audit(c.env, u, 'duplicate', 'run_prediction', id, `Deployment Simulation “${name}” from “${r.name}”`),
  ]);
  return c.json({ id }, 201);
});

/** The report of the saved simulation as a PDF, with the parts asked for: { parts }. */
runPredictor.post('/:id/report', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  const b = await readBody(c), parts = readParts(b?.parts) ?? DEFAULT_PARTS, clean = cleanRun(parse(r.data));
  if ('error' in clean) return c.json({ error: 'This simulation could not be read' }, 500);
  const answer = predict(clean.data);
  if (!answer.result) return c.json({ error: `The simulation is not complete. Still needed: ${answer.missing.join('; ')}` }, 409);
  const bytes = runPdf({ name: r.name, data: clean.data, answer, special: parts.includes('special') ? runSpecial(clean.data, answer.result) : null, saved: riyadhStamp(r.updated_at), savedAt: r.updated_at, by: clean.data.facts.prepared_by || u.fullName, parts });
  return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="deployment-simulation.pdf"', 'Cache-Control': 'private, no-store' } });
});

/** Notes that a winch file, or a .zcz ({ kind: 'zcz' }), was made from the saved simulation (the file is written in the page). */
runPredictor.post('/:id/exported', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  if (!r.result) return c.json({ error: 'The simulation is not complete' }, 409);
  const kind = (await readBody(c))?.kind === 'zcz' ? '.zcz' : '.rpr';
  await audit(c.env, u, 'export', 'run_prediction', r.id, `${kind} file made from deployment simulation “${r.name}” as saved ${r.updated_at}`).run();
  return c.json({ ok: true });
});

runPredictor.delete('/:id', async (c) => {
  const u = c.get('user'), r = await findRun(c.env, u, c.req.param('id'));
  if (!r) return c.json({ error: 'Simulation not found' }, 404);
  if (!mayDelete(u, r.created_by)) return c.json({ error: 'Only whoever made the simulation, or an admin, can delete it' }, 403);
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM run_predictions WHERE id = ?').bind(r.id), audit(c.env, u, 'delete', 'run_prediction', r.id, `Deployment Simulation “${r.name}” deleted`)]);
  return c.json({ ok: true });
});
