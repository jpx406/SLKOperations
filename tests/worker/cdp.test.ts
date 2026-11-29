import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, rows, run, signIn, startApp, type TestApp } from './helpers';

// CDP records and reviews (src/worker/cdp.ts): the server decides who reads an appraisal.
let t: TestApp;
let admin: string, manager: string, op: string, other: string;
type Reply = { approve: boolean; ownId: string; progress: { empId: string; values?: Record<string, number>; targets?: Record<string, boolean>; exemptions?: Record<string, unknown> }[]; reviews: { id: string; empId: string; type: string; rating: string | null }[] };
const get = async (cookie: string) => (await call(t, 'GET', '/competency/cdp', { cookie })).json as unknown as Reply;
const put = (cookie: string, empId: string, body: unknown) => call(t, 'PUT', `/competency/cdp/records/${empId}`, { cookie, body: body as Record<string, unknown> });
const review = (cookie: string, body: unknown) => call(t, 'POST', '/competency/cdp/reviews', { cookie, body: body as Record<string, unknown> });

beforeAll(async () => {
  t = await startApp();
  admin = await signIn(t, 'adm1', { role: 'admin' });
  manager = await signIn(t, 'man1', { role: 'slickline_supervisor' });
  op = await signIn(t, 'op1', { role: 'slickline_supervisor', fullName: 'Op One' });
  other = await signIn(t, 'op2', { role: 'slickline_supervisor' });
  const at = '2026-11-29T00:00:00Z';
  let n = 0;
  for (const u of ['man1', 'op1', 'op2']) await run(t, `INSERT INTO tab_grants (id, username, menu_key, effect, can_edit) VALUES (?, ?, 'career_development', 'grant', 1)`, `g${++n}`, u);
  await run(t, `INSERT INTO competency_users (username, role, can_edit, updated_by, updated_at) VALUES ('man1', 'Manager', 1, 'adm1', ?)`, at);
  // the Operator role edits Competency data, which must not open anyone's appraisals
  await run(t, `INSERT INTO competency_users (username, role, can_edit, employee_id, updated_by, updated_at) VALUES ('op1', 'Operator', 1, 'EMP-1', 'adm1', ?)`, at);
});
afterAll(async () => { expect(t.wgCalls).toEqual([]); await t.dispose(); });

describe('CDP records', () => {
  it('are changed by approvers only, and never their own unless an admin', async () => {
    expect((await put(op, 'EMP-1', { values: { 'OP1|hseMeetings': 3 } })).status).toBe(403);
    expect((await put(other, 'EMP-1', { values: { a: 1 } })).status).toBe(403);
    expect((await put(manager, 'man1', { values: { a: 1 } })).status).toBe(403);
    expect((await put(manager, 'EMP-1', { values: { 'OP1|hseMeetings': 3 }, targets: { 'OP1|svc:Jarring': true } })).status).toBe(200);
    expect((await put(admin, 'adm1', { values: { a: 1 } })).status).toBe(200);
  });
  it('merge: another line stays, null removes one', async () => {
    expect((await put(admin, 'emp-1', { values: { 'OP1|techPresentations': 2, 'OP1|hseMeetings': null } })).status).toBe(200);
    const mine = (await get(manager)).progress.find((p) => p.empId === 'EMP-1')!;
    expect(mine.values).toEqual({ 'OP1|techPresentations': 2 });
    expect(mine.targets).toEqual({ 'OP1|svc:Jarring': true });
  });
  it('refuse what is not a number, and an exemption without its reason', async () => {
    expect((await put(admin, 'EMP-1', { values: { a: 'x' } })).status).toBe(400);
    expect((await put(admin, 'EMP-1', { values: { a: -1 } })).status).toBe(400);
    expect((await put(admin, 'EMP-1', { exemptions: { a: { by: 'Boss', date: '2026-01-01', reason: '' } } })).status).toBe(400);
    expect((await put(admin, 'EMP-1', {})).status).toBe(400);
  });
});

describe('CDP reviews', () => {
  const r = (over = {}) => ({ empId: 'EMP-1', date: '2026-01-10', type: 'Year-end appraisal', rating: 'B', gaps: 'Fishing', ...over });
  it('a manager reviews others; a person only adds their own self-evaluation', async () => {
    expect((await review(manager, r())).status).toBe(201);
    expect((await review(manager, r({ empId: 'man1' }))).status).toBe(403);
    expect((await review(op, r())).status).toBe(403);
    expect((await review(op, r({ type: 'Self-evaluation', empId: 'op2' }))).status).toBe(403);
    expect((await review(manager, r({ type: 'Self-evaluation' }))).status).toBe(403);
    expect((await review(op, r({ type: 'Self-evaluation', rating: '', reviewer: 'Somebody else' }))).status).toBe(201);
    expect(await rows(t, `SELECT reviewer FROM cdp_reviews WHERE type = 'Self-evaluation'`)).toEqual([{ reviewer: 'Op One' }]);
  });
  it('refuses a missing rating, an unknown rating and a future date', async () => {
    expect((await review(manager, r({ rating: '' }))).status).toBe(400);
    expect((await review(manager, r({ rating: 'F' }))).status).toBe(400);
    expect((await review(manager, r({ date: '2999-01-01' }))).status).toBe(400);
  });
  it('the server sends a person their own only, and an approver everyone', async () => {
    const own = await get(op);
    expect(own).toMatchObject({ approve: false, ownId: 'EMP-1' });
    expect(own.reviews).toHaveLength(2);
    expect(own.progress.map((p) => p.empId)).toEqual(['EMP-1']);
    const none = await get(other);
    expect([none.approve, none.progress.length, none.reviews.length]).toEqual([false, 0, 0]);
    expect((await get(manager)).approve).toBe(true);
    expect((await get(manager)).reviews).toHaveLength(2);
    expect((await call(t, 'GET', '/competency/cdp', {})).status).toBe(401);
  });
  it('someone deleted from Competency gets nothing', async () => {
    await run(t, 'UPDATE competency_users SET left_out = 1 WHERE username = ?', 'op1');
    expect(await get(op)).toMatchObject({ approve: false, progress: [], reviews: [] });
    expect((await review(op, r({ type: 'Self-evaluation' }))).status).toBe(403);
    await run(t, 'UPDATE competency_users SET left_out = 0 WHERE username = ?', 'op1');
  });
  it('only approvers delete, and Change history holds no rating or comment', async () => {
    const id = (await get(manager)).reviews.find((x) => x.rating === 'B')!.id;
    expect((await call(t, 'DELETE', `/competency/cdp/reviews/${id}`, { cookie: op })).status).toBe(403);
    expect((await call(t, 'DELETE', `/competency/cdp/reviews/${id}`, { cookie: manager })).status).toBe(200);
    expect((await call(t, 'DELETE', `/competency/cdp/reviews/${id}`, { cookie: manager })).status).toBe(404);
    const log = JSON.stringify(await rows(t, `SELECT summary FROM audit_log WHERE entity_type = 'competency_cdp'`));
    expect(log).toContain('year-end appraisal of 2026-01-10 added');
    expect(log).not.toMatch(/Fishing|rating/i);
  });
});
