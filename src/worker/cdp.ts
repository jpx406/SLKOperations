import { Hono } from 'hono';
import type { AppBindings, AuthedUser, Env } from './env';
import { logRow } from './lib';
import { CDP_APPROVER_ROLES, checkCdpPatch, checkCdpReview, isEmpId } from '../shared/cdpRecords';
import { riyadhDay } from '../shared/dates';

// CDP records and reviews (6z.77), mounted at /competency/cdp. They hold appraisals, so they are not in the shared
// Competency dataset: a person gets their own, an approver (SLK Ops admin, or Competency role Super Admin, Admin or
// Manager) everyone's. Change history names what changed, never a rating or a comment.
export const cdp = new Hono<AppBindings>();

const now = () => new Date().toISOString();
const audit = (env: Env, user: AuthedUser, action: string, id: string, summary: string) => logRow(env, user.username, action, 'competency_cdp', id, summary);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Who the caller is here; null when they were deleted from Competency or can open neither module. */
async function caller(env: Env, user: AuthedUser): Promise<{ approve: boolean; ownId: string } | null> {
  if (!user.menus.competency?.view && !user.menus.career_development?.view) return null;
  const row = await env.DB.prepare('SELECT role, employee_id, left_out FROM competency_users WHERE username = ?').bind(user.username).first<{ role: string | null; employee_id: string | null; left_out: number }>();
  const admin = user.role === 'admin';
  if (row?.left_out && !admin) return null;
  return { approve: admin || CDP_APPROVER_ROLES.includes(row?.role ?? ''), ownId: row?.employee_id || user.username };
}

cdp.get('/', async (c) => {
  const me = await caller(c.env, c.get('user'));
  // someone deleted from Competency still opens the page, with nothing in it
  if (!me) return c.json({ approve: false, ownId: '', progress: [], reviews: [] });
  const read = (sql: string, order = '') => (me.approve ? c.env.DB.prepare(sql + order) : c.env.DB.prepare(`${sql} WHERE emp_id = ?${order}`).bind(me.ownId));
  const [rec, rev] = await Promise.all([
    read('SELECT emp_id, data FROM cdp_records').all<{ emp_id: string; data: string }>(),
    read('SELECT id, emp_id AS empId, review_date AS date, type, reviewer, rating, strengths, gaps, actions, created_by AS "by" FROM cdp_reviews', ' ORDER BY review_date').all(),
  ]);
  return c.json({ approve: me.approve, ownId: me.ownId, progress: rec.results.map((r) => ({ ...(JSON.parse(r.data) as object), empId: r.emp_id })), reviews: rev.results });
});

/** Change part of someone's record: a merge patch, so two people editing different lines do not undo each other. */
cdp.put('/records/:empId', async (c) => {
  const user = c.get('user');
  const me = await caller(c.env, user);
  if (!me?.approve) return c.json({ error: 'Only a Competency manager or admin can change CDP records' }, 403);
  const empId = c.req.param('empId');
  if (!isEmpId(empId)) return c.json({ error: 'No such employee' }, 400);
  if (user.role !== 'admin' && same(empId, me.ownId)) return c.json({ error: 'Someone else has to change your own CDP record' }, 403);
  const r = checkCdpPatch(await c.req.json().catch(() => null), user.username);
  if ('error' in r) return c.json({ error: r.error }, 400);
  const json = JSON.stringify(r.patch), at = now();
  const what = Object.entries(r.patch).map(([part, ch]) => `${part}: ${Object.keys(ch).join(', ')}`).join('; ');
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO cdp_records (emp_id, data, updated_by, updated_at) VALUES (?, json_patch('{}', ?), ?, ?)
      ON CONFLICT (emp_id) DO UPDATE SET data = json_patch(cdp_records.data, ?), updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(empId, json, user.username, at, json),
    audit(c.env, user, 'edit', empId, `CDP record changed (${what})`),
  ]);
  return c.json({ ok: true });
});

cdp.post('/reviews', async (c) => {
  const user = c.get('user');
  const me = await caller(c.env, user);
  if (!me) return c.json({ error: 'You are not in Competency' }, 403);
  const r = checkCdpReview(await c.req.json().catch(() => null), { ...me, name: user.fullName, today: riyadhDay() });
  if ('error' in r) return c.json({ error: r.error }, r.status ?? 400);
  const v = r.review, id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO cdp_reviews (id, emp_id, review_date, type, reviewer, rating, strengths, gaps, actions, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, v.empId, v.date, v.type, v.reviewer, v.rating, v.strengths, v.gaps, v.actions, user.username, now()),
    audit(c.env, user, 'create', v.empId, `CDP ${v.type.toLowerCase()} of ${v.date} added`),
  ]);
  return c.json({ id }, 201);
});

cdp.delete('/reviews/:id', async (c) => {
  const user = c.get('user');
  const me = await caller(c.env, user);
  if (!me?.approve) return c.json({ error: 'Only a Competency manager or admin can delete a review' }, 403);
  const row = await c.env.DB.prepare('SELECT emp_id, review_date, type FROM cdp_reviews WHERE id = ?').bind(c.req.param('id')).first<{ emp_id: string; review_date: string; type: string }>();
  if (!row) return c.json({ error: 'No such review' }, 404);
  if (user.role !== 'admin' && same(row.emp_id, me.ownId)) return c.json({ error: 'Someone else has to delete a review of you' }, 403);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM cdp_reviews WHERE id = ?').bind(c.req.param('id')),
    audit(c.env, user, 'delete', row.emp_id, `CDP ${row.type.toLowerCase()} of ${row.review_date} deleted`),
  ]);
  return c.json({ ok: true });
});
