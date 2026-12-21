import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { zip } from '../../src/shared/xlsx';
import { DEFAULT_COPY_SETTINGS } from '../../src/shared/companyCopy';
import { call, rows, run, signIn, startApp, type TestApp } from './helpers';

// Company copies made again from the same NESR revision (6z.96): only with an admin's approval. An editor asks with a
// reason, an admin approves (the copy is made again) or refuses; an admin may also do it at once with a reason.
let t: TestApp;
let editor: string, admin: string;
const DOC = 'nesr-sop-11';

const te = new TextEncoder();
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const p = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
const sect = '<w:sectPr><w:headerReference w:type="default" r:id="rId8"/></w:sectPr>';
const docx = (body: string, header: string) => zip(Object.entries({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  'word/_rels/document.xml.rels': '<Relationships><Relationship Id="rId8" Type="x/header" Target="header1.xml"/></Relationships>',
  'word/document.xml': `<w:document ${W}><w:body>${body}${sect}</w:body></w:document>`,
  'word/header1.xml': `<w:hdr ${W}>${header}</w:hdr>`,
}).map(([name, v]) => ({ name, data: te.encode(v) })));

beforeAll(async () => {
  t = await startApp();
  admin = await signIn(t, 'admin1', { role: 'admin', fullName: 'Al Admin' });
  editor = await signIn(t, 'ed1', { role: 'sdm', fullName: 'Eve Editor' });
  await run(t, `INSERT OR REPLACE INTO role_permissions (role, menu_key, can_view, can_edit, can_delete) VALUES ('sdm', 'knowledge_hub', 1, 1, 0)`);
  // a published global NESR SOP at Rev 2 with its Word file, and the SAPESCO template
  await run(t, `INSERT INTO knowledge_docs (id, section, country, company, title, doc_no, revision, published_at, published_on) VALUES (?, 'sop', 'Global', 'NESR', 'Contingency Plan', 'NESR-8000-SOP-11', 2, '2026-12-01T00:00:00Z', '2026-12-01')`, DOC);
  await run(t, `INSERT INTO knowledge_revisions (id, doc_id, revision, status, revision_date) VALUES ('r2', ?, 2, 'approved', '2026-12-01')`, DOC);
  await t.env.FILES.put('k/nesr.docx', docx(p('Follow NESR rules.'), p('Contingency Plan')));
  await run(t, `INSERT INTO knowledge_files (id, doc_id, kind, revision, file_name, content_type, size_bytes, sha256, r2_key, uploaded_by) VALUES ('f1', ?, 'source', 2, 'NESR-8000-SOP-11.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 1, 'x', 'k/nesr.docx', 'admin1')`, DOC);
  await t.env.FILES.put('k/sap.docx', docx(p('Anything'), p('SAPESCO header')));
  const copies = structuredClone(DEFAULT_COPY_SETTINGS);
  copies.companies.SAPESCO.template = { key: 'k/sap.docx', file_name: 'sap.docx', uploaded_at: '2026-12-01', uploaded_by: 'admin1' };
  await run(t, `INSERT INTO knowledge_settings (key, value) VALUES ('copies', ?)`, JSON.stringify(copies));
});
afterAll(async () => {
  expect(t.wgCalls).toEqual([]);
  await t.dispose();
});

const copyOf = async () => (await rows<{ id: string; revision: number; copy_of_revision: number }>(t, `SELECT id, revision, copy_of_revision FROM knowledge_docs WHERE copy_of = ? AND company = 'SAPESCO'`, DOC))[0];
const sources = async (id: string) => rows<{ revision: number; superseded: number }>(t, `SELECT revision, superseded_at IS NOT NULL AS superseded FROM knowledge_files WHERE doc_id = ? AND kind = 'source' ORDER BY uploaded_at, superseded_at IS NULL`, id);

describe('making a company copy again needs an admin', () => {
  it('lets an editor make the first copy, then refuses making it again from the same revision', async () => {
    const first = await call(t, 'POST', `/knowledge/${DOC}/copies`, { cookie: editor, body: { companies: ['SAPESCO'] } });
    expect(first.status).toBe(201);
    expect(first.json.made[0]).toMatchObject({ company: 'SAPESCO', doc_no: 'SAP-8000-SOP-11', revision: 2 });

    const again = await call(t, 'POST', `/knowledge/${DOC}/copies`, { cookie: editor, body: { companies: ['SAPESCO'], remakeReason: 'an editor’s reason is not enough' } });
    expect(again.status).toBe(200);
    expect(again.json.made).toEqual([]);
    expect(again.json.skipped).toEqual([{ company: 'SAPESCO', reason: 'The SAPESCO copy was already made from Rev 2. An admin has to approve making it again.', request: true }]);
    expect(await sources((await copyOf()).id)).toHaveLength(1);
  });

  it('an editor asks with a reason; an admin approves and the draft copy is made again in place', async () => {
    expect((await call(t, 'POST', `/knowledge/${DOC}/copies/requests`, { cookie: editor, body: { companies: ['SAPESCO'], reason: '' } })).status).toBe(400);
    const asked = await call(t, 'POST', `/knowledge/${DOC}/copies/requests`, { cookie: editor, body: { companies: ['SAPESCO'], reason: 'The 5.6 flowchart is on its own page' } });
    expect(asked.status).toBe(201);
    const id = asked.json.requests[0].id;
    expect((await call(t, 'POST', `/knowledge/${DOC}/copies/requests`, { cookie: editor, body: { companies: ['SAPESCO'], reason: 'Asking twice' } })).status).toBe(409);

    const mine = await call(t, 'GET', '/knowledge/copy-requests', { cookie: editor });
    expect(mine.json).toMatchObject({ mayDecide: false, requests: [{ id, status: 'pending', company: 'SAPESCO', revision: 2, by: 'ed1' }] });
    expect((await call(t, 'GET', '/knowledge', { cookie: admin })).json.queueCount).toBeGreaterThanOrEqual(1);
    expect((await call(t, 'POST', `/knowledge/copy-requests/${id}/approve`, { cookie: editor })).status).toBe(403);

    const ok = await call(t, 'POST', `/knowledge/copy-requests/${id}/approve`, { cookie: admin });
    expect(ok.status).toBe(201);
    expect(ok.json.made[0]).toMatchObject({ company: 'SAPESCO', revision: 2 });
    const c = await copyOf();
    expect(await sources(c.id)).toEqual([{ revision: 2, superseded: 1 }, { revision: 2, superseded: 0 }]);
    expect((await call(t, 'GET', '/knowledge/copy-requests', { cookie: admin })).json.requests[0]).toMatchObject({ id, status: 'approved', decided_by: 'admin1' });
    expect((await call(t, 'POST', `/knowledge/copy-requests/${id}/approve`, { cookie: admin })).status).toBe(409);
    const log = await rows<{ summary: string }>(t, `SELECT summary FROM audit_log WHERE entity_id = ? ORDER BY rowid DESC LIMIT 1`, c.id);
    expect(log[0].summary).toContain('made again (approved by admin1, asked by ed1: The 5.6 flowchart is on its own page)');
  });

  it('a published copy made again gets a new draft revision; a refused request makes nothing', async () => {
    const c = await copyOf();
    await run(t, `UPDATE knowledge_revisions SET status = 'approved' WHERE doc_id = ? AND revision = 2`, c.id);
    await run(t, `UPDATE knowledge_docs SET published_at = '2026-12-10T00:00:00Z' WHERE id = ?`, c.id);

    const no = await call(t, 'POST', `/knowledge/${DOC}/copies/requests`, { cookie: editor, body: { companies: ['SAPESCO'], reason: 'Please make it again' } });
    const refused = await call(t, 'POST', `/knowledge/copy-requests/${no.json.requests[0].id}/refuse`, { cookie: admin, body: { note: 'Fix it in Word instead' } });
    expect(refused.status).toBe(200);
    expect((await call(t, 'GET', '/knowledge/copy-requests', { cookie: editor })).json.requests[0]).toMatchObject({ status: 'refused', note: 'Fix it in Word instead' });
    expect((await copyOf()).revision).toBe(2);

    // an admin does it at once, with a reason
    expect((await call(t, 'POST', `/knowledge/${DOC}/copies`, { cookie: admin, body: { companies: ['SAPESCO'] } })).json.skipped[0].request).toBe(true);
    const made = await call(t, 'POST', `/knowledge/${DOC}/copies`, { cookie: admin, body: { companies: ['SAPESCO'], remakeReason: 'Header changed' } });
    expect(made.status).toBe(201);
    expect(made.json.made[0]).toMatchObject({ revision: 3 });
    const revs = await rows<{ revision: number; status: string; change_note: string }>(t, `SELECT revision, status, change_note FROM knowledge_revisions WHERE doc_id = ? ORDER BY revision`, c.id);
    expect(revs.map((r) => [r.revision, r.status])).toEqual([[2, 'approved'], [3, 'draft']]);
    expect(revs[1].change_note).toBe('SAPESCO copy of NESR-8000-SOP-11 Rev 2 made again: Header changed');
  });
});
