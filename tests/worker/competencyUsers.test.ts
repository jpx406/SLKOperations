import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, rows, run, signIn, startApp, type TestApp } from './helpers';

// Deleting a Competency user (src/worker/competency.ts): admins only, and only with their own WIREGUARD password.
// The password check is a read-only sign-in call to WIREGUARD; the stub here answers 404, which counts as wrong.
let t: TestApp;
let admin: string;
let editor: string;

const profile = (username: string) => rows(t, 'SELECT username FROM competency_users WHERE username = ?', username);

beforeAll(async () => {
  t = await startApp();
  admin = await signIn(t, 'adm1', { role: 'admin' });
  // not an admin, but with the Users tab's edit right, which used to be enough to remove a Competency user
  editor = await signIn(t, 'sup1', { role: 'slickline_supervisor' });
  await run(t, `INSERT INTO tab_grants (id, username, menu_key, effect, can_edit) VALUES ('g1', 'sup1', 'users', 'grant', 1)`);
  await signIn(t, 'tech1', { role: 'slickline_supervisor', fullName: 'Tech One' });
  await run(t, `INSERT INTO competency_users (username, role, updated_by, updated_at) VALUES ('tech1', 'Viewer', 'adm1', '2026-11-28T00:00:00Z')`);
});
afterAll(async () => {
  // only the password check may reach WIREGUARD, and only as a sign-in
  expect(t.wgCalls.every((u) => u.endsWith('/auth/login'))).toBe(true);
  await t.dispose();
});

describe('deleting a Competency user', () => {
  it('is refused for someone who is not an admin, even with the Users edit right', async () => {
    const r = await call(t, 'DELETE', '/competency/users/tech1', { cookie: editor, body: { password: 'x' } });
    expect(r.status).toBe(403);
    expect(await profile('tech1')).toHaveLength(1);
    expect(t.wgCalls).toEqual([]);
  });

  it('asks the admin for their password', async () => {
    const r = await call(t, 'DELETE', '/competency/users/tech1', { cookie: admin });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/password/);
    expect(await profile('tech1')).toHaveLength(1);
  });

  it('says so when the person is not a Competency user', async () => {
    const r = await call(t, 'DELETE', '/competency/users/nobody', { cookie: admin, body: { password: 'x' } });
    expect(r.status).toBe(404);
  });

  it('keeps the user and logs the try when the password is wrong', async () => {
    const r = await call(t, 'DELETE', '/competency/users/tech1', { cookie: admin, body: { password: 'wrong' } });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('That password is not right');
    expect(await profile('tech1')).toHaveLength(1);
    expect(await rows(t, `SELECT id FROM audit_log WHERE action = 'delete_refused' AND entity_id = 'tech1'`)).toHaveLength(1);
  });
});

// 6z.75: one list of people for Competency and Career Development, kept in Users & Roles.
describe('everyone in Competency, the grade sets the CDP path', () => {
  const list = async () => (await call(t, 'GET', '/competency/users', { cookie: admin })).json as {
    profiles: { username: string; role: string; grade: number | null; step: string; saved: boolean; step_start: string | null; status: string }[]; leftOut: { username: string }[]; adopted: boolean };

  it('lists every active user, with Viewer and no path until details are saved; inactive users without details are not listed', async () => {
    await signIn(t, 'new1', { role: 'slickline_supervisor', fullName: 'New One' });
    await signIn(t, 'gone1', { role: 'slickline_supervisor', fullName: 'Gone One', active: false });
    const l = await list();
    expect(l.profiles.find((p) => p.username === 'new1')).toMatchObject({ role: 'Viewer', grade: null, step: '', saved: false, status: 'Active' });
    expect(l.profiles.some((p) => p.username === 'gone1')).toBe(false);
    expect(l.adopted).toBe(false);
  });

  it('saves the grade and CDP step start; the grade gives the step', async () => {
    const r = await call(t, 'PUT', '/competency/users/new1', { cookie: admin, body: { role: 'Viewer', grade: 7, step_start: '2026-03-01', notes: 'Fast learner' } });
    expect(r.status).toBe(200);
    expect((await list()).profiles.find((p) => p.username === 'new1')).toMatchObject({ grade: 7, step: 'Step 2 (AO > OP)', step_start: '2026-03-01', saved: true });
    await call(t, 'PUT', '/competency/users/new1', { cookie: admin, body: { role: 'Viewer', grade: 11 } });
    expect((await list()).profiles.find((p) => p.username === 'new1')!.step).toBe('Management Development');
  });

  it('saves the CDP track; blank follows the position; anything else is refused', async () => {
    const put = (body: Record<string, unknown>) => call(t, 'PUT', '/competency/users/new1', { cookie: admin, body: { role: 'Viewer', grade: 7, ...body } });
    const track = async () => ((await list()).profiles.find((p) => p.username === 'new1') as unknown as { cdp_track: string | null; track: string });
    expect((await put({ position: 'Field Specialist' })).status).toBe(200);
    expect(await track()).toMatchObject({ cdp_track: null, track: 'FS' });
    expect((await put({ position: 'Field Specialist', cdp_track: 'OP' })).status).toBe(200);
    expect(await track()).toMatchObject({ cdp_track: 'OP', track: 'OP' });
    expect((await put({ cdp_track: 'XX' })).status).toBe(400);
    expect((await put({ grade: 11, step_start: '2026-03-01' })).status).toBe(200);
  });

  it('someone deleted from Competency leaves the list until saved again', async () => {
    await run(t, `INSERT INTO competency_users (username, left_out, updated_by, updated_at) VALUES ('sup1', 1, 'adm1', '2026-11-28T00:00:00Z')`);
    let l = await list();
    expect(l.profiles.some((p) => p.username === 'sup1')).toBe(false);
    expect(l.leftOut.map((u) => u.username)).toContain('sup1');
    expect((await call(t, 'GET', '/competency/me', { cookie: editor })).json.profile).toBeNull();
    await call(t, 'PUT', '/competency/users/sup1', { cookie: admin, body: { role: 'Viewer' } });
    l = await list();
    expect(l.profiles.some((p) => p.username === 'sup1')).toBe(true);
    expect(l.leftOut.some((u) => u.username === 'sup1')).toBe(false);
  });

  it('brings in the register details once: only blanks, never the role, a grade from the CDP step', async () => {
    await signIn(t, 'reg1', { role: 'slickline_supervisor', fullName: 'Reg One' });
    const dataset = { employees: [
      { id: 'reg1', name: 'Reg One', role: 'Super Admin', grade: '', step: 'Step 3 (OP > SV)', stepStart: '2025-06-01', position: 'Slickline Operator', location: 'DMM', hire: '2020-01-01', status: 'Active' },
      { id: 'new1', name: 'New One', grade: 8, step: 'Step 3 (OP > SV)', position: 'Assistant Operator' },
      { id: 'X-9', name: 'Only In Register', grade: 6 },
    ], assessments: [{ empId: 'X-9', element: 'PCE', result: 'Pass' }] };
    await run(t, `INSERT INTO competency_kv (key, owner, value, size_bytes, updated_by) VALUES ('nesr_wl_competency_team_v1', '', ?, 1, 'adm1')`, JSON.stringify(dataset));

    expect((await call(t, 'POST', '/competency/users/adopt', { cookie: editor, body: {} })).status).toBe(403);
    const dry = await call(t, 'POST', '/competency/users/adopt', { cookie: admin, body: {} });
    expect(dry.status).toBe(200);
    expect(dry.json.gradeFromStep).toEqual([{ username: 'reg1', name: 'Reg One', grade: 8, step: 'Step 3 (OP > SV)' }]);
    // new1 already has G11 here: it keeps it, and its step differs from the register's
    expect(dry.json.differs.map((d: { username: string }) => d.username)).toEqual(['new1']);
    expect((await list()).profiles.find((p) => p.username === 'reg1')!.saved).toBe(false);

    const done = await call(t, 'POST', '/competency/users/adopt', { cookie: admin, body: { apply: true } });
    expect(done.json.applied).toBe(true);
    const l = await list();
    expect(l.adopted).toBe(true);
    expect(l.profiles.find((p) => p.username === 'reg1')).toMatchObject({ role: 'Viewer', grade: 8, step: 'Step 3 (OP > SV)', step_start: '2025-06-01' });
    expect(l.profiles.find((p) => p.username === 'new1')!.grade).toBe(11);

    const un = await call(t, 'GET', '/competency/users/unlinked', { cookie: admin });
    expect(un.json.unlinked).toEqual([{ id: 'X-9', name: 'Only In Register', position: '', grade: 6, status: '', leftOut: false, crew: null, records: 1 }]);
  });
});
