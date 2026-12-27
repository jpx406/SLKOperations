import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addJob, call, racing, rows, run, signIn, startApp, type TestApp } from './helpers';

// Diagram review (src/worker/diagrams.ts): what the SDM approves is what was on the screen.
let t: TestApp;
let admin: string, sdm: string;

beforeAll(async () => {
  t = await startApp();
  admin = await signIn(t, 'admin1', { role: 'admin' });
  sdm = await signIn(t, 'sdm1', { role: 'sdm' });
});
afterAll(async () => {
  expect(t.wgCalls).toEqual([]);
  await t.dispose();
});

async function diagram(ticket: string) {
  const job = await addJob(t, { ticket_no: ticket, sdm_username: 'sdm1' });
  const parts = await call(t, 'GET', '/diagrams/parts', { cookie: admin });
  const part = (parts.json as { id: string; family: string }[]).find((p) => p.family === 'toolstring' || p.family === 'string') ?? parts.json[0];
  await run(t, `INSERT INTO job_diagrams (id, job_id, kind, run_no, items, updated_by, updated_at) VALUES (?, ?, 'toolstring', 1, ?, 'admin1', '2026-12-01T00:00:00Z')`,
    crypto.randomUUID(), job, JSON.stringify([{ ...part, part_id: part.id }]));
  return job;
}
const state = (job: string) => rows<{ status: string; reviewed_by: string | null }>(t, 'SELECT status, reviewed_by FROM job_diagrams WHERE job_id = ?', job);
const approvals = (job: string) => rows(t, `SELECT id FROM audit_log WHERE entity_id = ? AND action = 'approve'`, job);

describe('diagram review', () => {
  it('approves the diagram and files its PDF', async () => {
    const job = await diagram('D-1');
    const r = await call(t, 'POST', `/diagrams/${job}/toolstring/1/review`, { cookie: sdm });
    expect(r.status).toBe(200);
    expect(r.json.pdf).toMatch(/approved\.pdf$/);
    expect(await state(job)).toEqual([{ status: 'reviewed', reviewed_by: 'sdm1' }]);
    expect(await approvals(job)).toHaveLength(1);
  });

  it('refuses when the diagram changed after it was read, and files nothing', async () => {
    const job = await diagram('D-2');
    const late = racing(t, /SET status = 'reviewed'/, () => run(t, `UPDATE job_diagrams SET items = '[]' WHERE job_id = ?`, job));
    const r = await call(late, 'POST', `/diagrams/${job}/toolstring/1/review`, { cookie: sdm });
    expect(r.status).toBe(409);
    expect(await state(job)).toEqual([{ status: 'draft', reviewed_by: null }]);
    expect(await approvals(job)).toEqual([]);
    expect(await rows(t, 'SELECT id FROM attachments WHERE entity_id = ?', job)).toEqual([]);
  });
});
