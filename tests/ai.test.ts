import { describe, expect, it } from 'vitest';
import { AI_DEFAULTS, AI_TOOLS, checkSettings, costMicroUsd, limitCheck, parseSettings, shapeResult, systemPrompt, toolPaths, toolsFor, trim } from '../src/shared/ai';
import { answerSchema } from '../src/shared/docAnalysis';
import { digestSchema } from '../src/shared/docDigest';
import { TEMPLATE_SCHEMA, cleanTemplate, templateFromAi } from '../src/shared/forms';
import { lessonSchema } from '../src/shared/lessons';
import { askJson, runTool } from '../src/worker/ai';
import { readAllowed, ruleFor } from '../src/worker/permissions';

const view = { view: true, edit: false, delete: false };

describe('AI Agent settings and limits', () => {
  it('starts switched off and ignores bad stored values', () => {
    expect(parseSettings([])).toEqual(AI_DEFAULTS);
    expect(AI_DEFAULTS.enabled).toBe(false);
    const s = parseSettings([{ key: 'enabled', value: 'true' }, { key: 'model', value: '"gpt-4"' }, { key: 'monthly_budget_cents', value: '-5' }, { key: 'messages_per_user_day', value: '10' }]);
    expect(s).toEqual({ ...AI_DEFAULTS, enabled: true, messages_per_user_day: 10 });
  });
  it('validates what an admin saves', () => {
    expect(checkSettings({ model: 'claude-sonnet-5-5' })).toEqual({ settings: { model: 'claude-sonnet-5-5' } });
    expect(checkSettings({ model: 'other' as never })).toHaveProperty('error');
    expect(checkSettings({ monthly_budget_cents: 1.5 })).toHaveProperty('error');
    expect(checkSettings({ messages_per_user_day: 5000 })).toHaveProperty('error');
  });
  it('blocks when off, over the shared monthly budget, or over the daily count', () => {
    const on = { ...AI_DEFAULTS, enabled: true, monthly_budget_cents: 100, messages_per_user_day: 3 };
    expect(limitCheck(AI_DEFAULTS, 0, 0)).toMatch(/switched off/);
    expect(limitCheck(on, 1_000_000, 0)).toMatch(/budget/); // 100 cents = 1,000,000 micro-USD
    expect(limitCheck(on, 999_999, 3)).toMatch(/daily limit/);
    expect(limitCheck(on, 999_999, 2)).toBeNull();
  });
  it('prices tokens per model, and fallback attempts at their own model', () => {
    expect(costMicroUsd({ input_tokens: 1000, output_tokens: 100 }, 'claude-opus-5-5')).toBe(4000 + 2000);
    expect(costMicroUsd({ input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 1000 }, 'claude-haiku-5-5')).toBe(Math.ceil(100 + 50 + 10));
    const withFallback = { input_tokens: 0, output_tokens: 0, iterations: [
      { type: 'message', input_tokens: 1000, output_tokens: 0, model: null },
      { type: 'fallback_message', input_tokens: 1000, output_tokens: 100, model: 'claude-opus-4-8' },
    ] };
    expect(costMicroUsd(withFallback, 'claude-opus-5-5')).toBe(4000 + 5000 + 2500); // unknown models at the highest rate
    expect(costMicroUsd({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1000 }, 'claude-sonnet-5-5')).toBe(100);
    expect(costMicroUsd({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1000 }, 'claude-opus-5-6')).toBe(200);
    // Haiku costs more once the whole prompt, cached part included, passes 100,000 tokens
    expect(costMicroUsd({ input_tokens: 100_000, output_tokens: 1000 }, 'claude-haiku-5-5')).toBe(10_000 + 500);
    expect(costMicroUsd({ input_tokens: 1000, output_tokens: 1000, cache_read_input_tokens: 100_000 }, 'claude-haiku-5-5')).toBe(500 + 2500 + 5000);
  });
});

describe('AI Agent tools', () => {
  it('offers only the tools whose page the person can open', () => {
    expect(toolsFor({})).toEqual([]);
    expect(toolsFor({ failure_roster: view }).map((t) => t.name)).toEqual(['failure_roster']);
    expect(toolsFor({ sales_dashboard: view }).map((t) => t.name)).toEqual(['sales_revenue']);
    for (const t of AI_TOOLS) expect(t.input_schema.additionalProperties).toBe(false);
  });
  it('reads only GET paths covered by the same read rules, for the same menus', () => {
    const samples: Record<string, Record<string, unknown>> = {
      job_statistics: { from: '2026-01-01', unit: ['SL-40'] }, find_jobs: { q: 'W-1' }, get_job: { id: 'j1' }, failure_roster: { month: '2026-10' },
      eight_min_facts: {}, attendance_month: { month: '2026-10' }, reconciliation_findings: {}, sales_revenue: {},
      find_documents: { q: 'gauge' }, document_mindmap: { id: 'd1' },
    };
    for (const t of AI_TOOLS) {
      const r = toolPaths(t.name, samples[t.name]);
      if ('error' in r) throw new Error(r.error);
      for (const p of r.paths) {
        const path = `/api${p.split('?')[0]}`;
        expect(readAllowed(path, Object.fromEntries(t.menus.map((m) => [m, view])))).toBe(true);
        expect(readAllowed(path, {})).toBe(false);
      }
    }
  });
  it('finds published documents and answers from their mind map', () => {
    const lib = { docs: [
      { id: 'a', doc_no: 'SOP-GL-GE-001', title: 'Gauge run procedure', section: 'sop', country: 'Global', published_at: 'x', revision: 2, summary: 'Run a gauge cutter' },
      { id: 'b', doc_no: 'SOP-GL-GE-002', title: 'Gauge run draft', section: 'sop', country: 'Global', published_at: null },
      { id: 'c', doc_no: 'CP-BAH-001', title: 'Gauge run for Bapco', section: 'client', country: 'Bahrain', published_at: 'x' },
    ] };
    const found = shapeResult('find_documents', { q: 'gauge run', country: 'Saudi Arabia' }, [lib]) as { list: { id: string }[] };
    expect(found.list.map((d) => d.id)).toEqual(['a']);
    const map = { center: 'Gauge run', branches: [{ label: 'Limits', children: [{ label: 'Max 150 ft/min', children: [] }] }] };
    expect(shapeResult('document_mindmap', { id: 'a' }, [{ digest: { mindmap: map, slides: [] }, revision: 2 }, lib.docs[0]])).toMatchObject({ revision: 2, mindmap: map, document: { doc_no: 'SOP-GL-GE-001' } });
    expect(shapeResult('document_mindmap', { id: 'a' }, [{ digest: null }, lib.docs[0]])).toMatchObject({ mindmap: null });
    expect(toolPaths('document_mindmap', { id: '../admin' })).toHaveProperty('error');
  });
  it('refuses malformed input before reading anything', () => {
    expect(toolPaths('job_statistics', { from: 'last week' })).toEqual({ error: 'from must be YYYY-MM-DD' });
    expect(toolPaths('get_job', { id: '../admin/users' })).toHaveProperty('error');
    expect(toolPaths('attendance_month', {})).toHaveProperty('error');
    expect(toolPaths('delete_job', {})).toEqual({ error: 'Unknown tool delete_job' });
    expect(toolPaths('job_statistics', { unit: ['SL-40', 'SL-41'] })).toEqual({ paths: ['/stats?unit=SL-40&unit=SL-41'] });
  });
  it('summarises statistics with the shared KPI maths and a breakdown', () => {
    const job = (unit: string, npt: number, failure = 'no') => ({ id: unit + npt, unit_number: unit, start_date: '2026-10-02', npt_hours: npt, op_hours: 10, failure, services: [], domains: [], crew: [], runs_ok: 1, runs_failed: 0 });
    const out = shapeResult('job_statistics', { group_by: 'unit', measure: 'npt_hours' }, [{ rows: [job('SL-40', 2), job('SL-40', 3, 'yes'), job('SL-41', 1)] }]) as { jobs: number; totals: Record<string, number>; breakdown: Record<string, unknown>[] };
    expect(out.jobs).toBe(3);
    expect(out.totals.npt).toBe(6);
    expect(out.totals.failures).toBe(1);
    expect(out.breakdown[0]).toEqual({ unit: 'SL-40', npt_hours: 5, jobs: 2 });
  });
  it('runs a tool through the app, passing refusals back as errors', async () => {
    const seen: string[] = [];
    const ok = (body: unknown) => async (p: string) => { seen.push(p); return new Response(JSON.stringify(body), { status: 200 }); };
    expect(await runTool('find_jobs', { q: 'W' }, ['find_jobs'], ok([{ id: 'j1', ticket_no: 'T1', secret: 'x' }]))).toEqual({ result: { found: 1, jobs: [{ id: 'j1', ticket_no: 'T1' }] } });
    expect(seen).toEqual(['/jobs?q=W']);
    expect(await runTool('sales_revenue', {}, ['find_jobs'], ok([]))).toEqual({ error: 'This person’s access does not include that data' });
    const refused = async () => new Response(JSON.stringify({ error: 'Your access does not include this page' }), { status: 403 });
    expect(await runTool('get_job', { id: 'j1' }, ['get_job'], refused)).toEqual({ error: 'Your access does not include this page' });
  });
  it('says so when a list was cut, and cuts whole rows', () => {
    const v = { month: '2026-10', days: 31, people: Array.from({ length: 1000 }, (_, i) => ({ name: `Person ${i}`, field: i })) };
    const cut = trim(v, 5000) as typeof v & { truncated: string };
    expect(JSON.stringify(cut).length).toBeLessThanOrEqual(5000);
    expect(cut.month).toBe('2026-10');
    expect(cut.people[0]).toEqual({ name: 'Person 0', field: 0 });
    expect(cut.truncated).toContain(`first ${cut.people.length} of 1000 people`);
    expect(trim({ a: 1 })).toEqual({ a: 1 });
    const jobs = Array.from({ length: 500 }, (_, i) => ({ id: `j${i}` }));
    expect(shapeResult('find_jobs', {}, [jobs])).toMatchObject({ found: 500, found_note: expect.stringContaining('may be more') });
    expect(shapeResult('find_jobs', {}, [jobs.slice(1)])).not.toHaveProperty('found_note');
    const rows = Array.from({ length: 45 }, (_, i) => ({ id: `j${i}`, unit_number: `SL-${i}`, start_date: '2026-10-02', services: [], domains: [], crew: [] }));
    expect(shapeResult('job_statistics', { group_by: 'unit' }, [{ rows }])).toMatchObject({ breakdown_note: 'The first 40 of 45 groups.' });
  });
  it('no longer tells people to unlock revenue with a password (removed in 6m)', () => {
    expect(JSON.stringify(AI_TOOLS) + systemPrompt({ fullName: 'A', role: 'SDM', countries: ['Saudi Arabia'], today: '2026-12-27' })).not.toMatch(/unlock|password/i);
  });
  it('keeps the chat behind the ai_agent tab and the settings behind admin', () => {
    expect(ruleFor('POST', '/api/ai/chat')).toMatchObject({ menu: 'ai_agent', action: 'view' });
    expect(ruleFor('PUT', '/api/admin/ai')).toMatchObject({ menu: 'users', action: 'edit' });
    expect(readAllowed('/api/ai/status', { ai_agent: view })).toBe(true);
    expect(readAllowed('/api/ai/status', { jobs: view })).toBe(false);
  });
});

describe('AI Agent loop', () => {
  // a fake D1 that serves ai_settings and the usage counts, and records the ai_usage insert
  function fakeEnv(settings: Record<string, unknown>) {
    const inserts: unknown[][] = [];
    const stmt = (sql: string) => {
      let args: unknown[] = [];
      const s = {
        bind: (...a: unknown[]) => { args = a; return s; },
        all: async () => ({ results: sql.includes('FROM ai_settings') ? Object.entries(settings).map(([key, v]) => ({ key, value: JSON.stringify(v) })) : sql.includes('sum(cost_microusd)') ? [{ micro: 0 }] : [{ n: 0 }] }),
        run: async () => { if (sql.startsWith('INSERT INTO ai_usage')) inserts.push(args); return {}; },
      };
      return s;
    };
    const DB = { prepare: stmt, batch: async (list: { all: () => Promise<unknown> }[]) => Promise.all(list.map((x) => x.all())) };
    return { env: { DB, ANTHROPIC_API_KEY: 'test-key' }, inserts };
  }
  const ctx = (env: unknown, body: unknown, menus: Record<string, typeof view>) => ({
    env, get: () => ({ username: 'NESR-1', fullName: 'Test Person', role: 'operations_manager', countries: ['Saudi Arabia'], menus }),
    req: { json: async () => body }, json: (b: unknown, status = 200) => ({ b, status }),
  });

  it('calls a tool, feeds the result back, and records one usage row for the question', async () => {
    const { env, inserts } = fakeEnv({ enabled: true, model: 'claude-opus-5-5' });
    const sent: { tools?: { name: string }[]; messages: unknown[]; fallbacks?: string }[] = [];
    const replies = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_jobs', input: { q: 'W-1' } }], usage: { input_tokens: 1000, output_tokens: 50 } },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'One job: **T1**.' }], usage: { input_tokens: 1200, output_tokens: 20 } },
    ];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      const r = replies.shift()!;
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_sequence: null, ...r }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const reads: string[] = [];
    try {
      const { aiChat } = await import('../src/worker/ai');
      const out = await aiChat(ctx(env, { messages: [{ role: 'user', content: 'Find W-1' }] }, { jobs: view, ai_agent: view }) as never,
        async (p) => { reads.push(p); return new Response(JSON.stringify([{ id: 'j1', ticket_no: 'T1' }])); }) as unknown as { b: { reply: string; tools: unknown[] }; status: number };
      expect(out.status).toBe(200);
      expect(out.b.reply).toBe('One job: **T1**.');
      expect(out.b.tools).toEqual([{ name: 'find_jobs', input: { q: 'W-1' }, ok: true }]);
    } finally { globalThis.fetch = realFetch; }
    expect(reads).toEqual(['/jobs?q=W-1']);
    expect(sent[0].tools?.map((t) => t.name)).toEqual(['find_jobs', 'get_job']); // only the tools this person's tabs allow
    expect(sent[0].fallbacks).toBe('default');
    expect(JSON.stringify(sent[1].messages)).toContain('"tool_use_id":"t1"');
    expect(inserts).toHaveLength(1);
    expect(inserts[0].slice(2)).toEqual(['agent', 'claude-opus-5-5', 2200, 70, 2200 * 4 + 70 * 20]);
  });

  it('answers from what it has on the last turn, instead of stopping without an answer', async () => {
    const { env, inserts } = fakeEnv({ enabled: true });
    const sent: { tool_choice?: { type: string }; cache_control?: unknown }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
      const b = JSON.parse(init.body);
      sent.push(b);
      const r = b.tool_choice?.type === 'none' ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'So far: T1.' }] }
        : { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `a${sent.length}`, name: 'find_jobs', input: { q: 'A' } }, { type: 'tool_use', id: `b${sent.length}`, name: 'find_jobs', input: { q: 'B' } }] };
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 }, ...r }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const { aiChat } = await import('../src/worker/ai');
      const out = await aiChat(ctx(env, { messages: [{ role: 'user', content: 'Find it' }] }, { jobs: view }) as never, async () => new Response('[]')) as unknown as { b: { reply: string; note: string; tools: { input: { q: string } }[] } };
      expect(out.b.reply).toBe('So far: T1.');
      expect(out.b.note).toContain('limit of lookups');
      expect(out.b.tools.slice(0, 2).map((x) => x.input.q)).toEqual(['A', 'B']);
    } finally { globalThis.fetch = realFetch; }
    expect(sent).toHaveLength(8);
    expect(sent.filter((x) => x.tool_choice)).toHaveLength(1);
    expect(sent[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(inserts).toHaveLength(1);
  });

  it('refuses before calling the model when the agent is off', async () => {
    const { env } = fakeEnv({ enabled: false });
    const { aiChat } = await import('../src/worker/ai');
    const out = await aiChat(ctx(env, { messages: [{ role: 'user', content: 'hi' }] }, { ai_agent: view }) as never, async () => new Response('{}')) as unknown as { status: number };
    expect(out.status).toBe(429);
  });
});

describe('answers in a fixed shape', () => {
  const inserts: unknown[][] = [];
  const env = { ANTHROPIC_API_KEY: 'k', DB: { prepare: () => ({ bind: (...a: unknown[]) => ({ run: async () => { inserts.push(a); return {}; } }) }) } } as never;
  const ask = async (replies: { stop_reason: string; text?: string }[]) => {
    inserts.length = 0;
    const sent: Record<string, unknown>[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      const r = replies.shift()!;
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_sequence: null, stop_reason: r.stop_reason, content: r.text === undefined ? [] : [{ type: 'text', text: r.text }], usage: { input_tokens: 100, output_tokens: 10 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try { return { sent, out: await askJson(env, 'NESR-1', { feature: 'document', model: 'claude-opus-5-6', effort: 'low', maxTokens: 1000, schema: { type: 'object' }, content: 'x' }) }; } finally { globalThis.fetch = realFetch; }
  };
  it('asks once more when the model stops without matching the shape, and counts both', async () => {
    const { sent, out } = await ask([{ stop_reason: 'schema_enforcement_failed', text: '{"a":' }, { stop_reason: 'end_turn', text: '{"a":1}' }]);
    expect(out).toEqual({ ok: true, data: { a: 1 } });
    expect(sent).toHaveLength(2);
    expect(sent[0].tool_choice).toBeUndefined();
    expect(sent[0].output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: { type: 'object' } } });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].slice(1)).toEqual(['NESR-1', 'document', 'claude-opus-5-6', 200, 20, 200 * 4 + 20 * 20]);
    const twice = await ask([{ stop_reason: 'schema_enforcement_failed' }, { stop_reason: 'schema_enforcement_failed' }]);
    expect(twice.out).toEqual({ ok: false, why: 'unreadable' });
  });
  it('never reads a refused or cut answer as a finished one', async () => {
    expect((await ask([{ stop_reason: 'refusal', text: '{"a":1}' }])).out).toEqual({ ok: false, why: 'refusal' });
    expect((await ask([{ stop_reason: 'max_tokens', text: '{"a":1}' }])).out).toEqual({ ok: false, why: 'max_tokens' });
    expect((await ask([{ stop_reason: 'end_turn', text: 'sorry' }])).out).toEqual({ ok: false, why: 'unreadable' });
  });
  it('uses only shapes the API accepts: closed objects with every key required', () => {
    const check = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(check);
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false);
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
      Object.values(o).forEach(check);
    };
    [TEMPLATE_SCHEMA, digestSchema(), lessonSchema(), answerSchema(['Saudi Arabia'])].forEach(check);
  });
  it('keeps what the assistant can’t write when it edits a JRA', () => {
    const q = (id: string, points: number) => ({ id, section: 'A', text: `Question ${id}`, risk_if: 'no', points, required: true, scores: { yes: 0, no: points, na: 1 }, requirement: { when: ['no'], text: 'MOC' }, approver: { when: ['no'], text: 'QHSE' } });
    const draft = { name: 'JRA', title: 'Job Risk Assessment', kind: 'jra', stage: 'preparation', code: 'F-1', revision: '4', sections: { A: 'Well' }, questions: [q('A1', 3), q('A2', 3)], approval_levels: [{ min: 0, label: 'SDM' }], exemption_points: 5, source_file: 'jra.xlsx' };
    const ai = (id: string, points: number, text: string) => ({ id, section: 'A', text, required: true, options: [], risk_if: 'no', points, guidance: '', applies_if: 'always' });
    const raw = { name: 'JRA', kind: 'jra', stage: 'preparation', code: '', revision: '', sections: [{ key: 'A', title: 'Well' }], questions: [ai('A1', 3, 'Reworded'), ai('A2', 9, 'Question A2'), ai('', 2, 'New one')], approval_levels: draft.approval_levels, notes: [], summary: 'x' };
    const r = cleanTemplate(templateFromAi(raw, draft));
    if ('error' in r) throw new Error(r.error);
    expect(r.template).toMatchObject({ title: 'Job Risk Assessment', code: 'F-1', revision: '4', exemption_points: 5, source_file: 'jra.xlsx', sections: { A: 'Well' } });
    expect(r.template.questions[0]).toMatchObject({ id: 'A1', text: 'Reworded', scores: { na: 1 }, requirement: { text: 'MOC' }, approver: { text: 'QHSE' } });
    expect(r.template.questions[1].points).toBe(9); // the new points count, not the old per-answer ones
    expect(r.template.questions[1].scores).toBeUndefined();
    expect(r.template.questions[2]).toMatchObject({ id: 'A3', text: 'New one' });
  });
});

describe('help guide and assistant', () => {
  it('shows only the sections for the reader’s tabs, and admin help to admins', async () => {
    const { helpFor, HELP_SECTIONS } = await import('../src/shared/help');
    const crew = helpFor({ schedule: view, jobs: view, knowledge_hub: view, ai_assistant: view }, false).map((s) => s.id);
    expect(crew).toEqual(['start', 'schedule', 'jobs', 'knowledge', 'ai']);
    expect(helpFor({ users: view }, false).map((s) => s.id)).not.toContain('admin');
    expect(helpFor({ users: view }, true).map((s) => s.id)).toContain('admin');
    expect(new Set(HELP_SECTIONS.map((s) => s.id)).size).toBe(HELP_SECTIONS.length);
  });
  it('asks the model with the guide only: no tools, low effort, logged as the assistant', async () => {
    const inserts: unknown[][] = [];
    const stmt = (sql: string) => {
      let args: unknown[] = [];
      const s = { bind: (...a: unknown[]) => { args = a; return s; }, all: async () => ({ results: sql.includes('FROM ai_settings') ? [{ key: 'enabled', value: 'true' }] : sql.includes('sum(') ? [{ micro: 0 }] : [{ n: 0 }] }), run: async () => { inserts.push(args); return {}; } };
      return s;
    };
    const env = { DB: { prepare: stmt, batch: async (l: { all: () => Promise<unknown> }[]) => Promise.all(l.map((x) => x.all())) }, ANTHROPIC_API_KEY: 'k' };
    const c = { env, get: () => ({ username: 'NESR-2', fullName: 'Crew', role: 'crew', countries: ['Saudi Arabia'], menus: { jobs: view, ai_assistant: view } }), req: { json: async () => ({ messages: [{ role: 'user', content: 'How do I add crew?' }] }) }, json: (b: unknown, status = 200) => ({ b, status }) };
    let body: Record<string, unknown> = {};
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => {
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: 'Open Preparation.' }], usage: { input_tokens: 3000, output_tokens: 30 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const { assistantChat } = await import('../src/worker/ai');
      const out = await assistantChat(c as never) as unknown as { b: { reply: string }; status: number };
      expect(out.b.reply).toBe('Open Preparation.');
    } finally { globalThis.fetch = realFetch; }
    expect(body.tools).toBeUndefined();
    expect(body.output_config).toEqual({ effort: 'low' });
    const system = body.system as { text: string; cache_control?: unknown }[];
    expect(system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(system[0].text).toContain('## Jobs: stages, fields and locks');
    expect(system[0].text).not.toContain('## Administration');
    expect(inserts.at(-1)?.slice(2)).toEqual(['assistant', 'claude-opus-5-5', 3000, 30, 3000 * 4 + 30 * 20]);
    const { ruleFor } = await import('../src/worker/permissions');
    expect(ruleFor('POST', '/api/ai/assistant')).toMatchObject({ menu: 'ai_assistant', action: 'view' });
  });
});
