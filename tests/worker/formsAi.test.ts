import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, rows, run, signIn, startApp, type TestApp } from './helpers';

// The AI routes that return a fixed shape, against a stand-in for the Claude API: forms assistant and exam import.
let t: TestApp;
let admin: string;
let server: Server;
const sent: Record<string, any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
let answer: unknown;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      sent.push(JSON.parse(body));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 100, output_tokens: 10 } }));
    });
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  t = await startApp();
  t = { ...t, env: { ...t.env, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } };
  admin = await signIn(t, 'admin1', { role: 'admin' });
  await run(t, `INSERT INTO ai_settings (key, value) VALUES ('enabled', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'`);
});
afterAll(async () => {
  expect(t.wgCalls).toEqual([]);
  await t.dispose();
  server.close();
});

describe('AI answers in a fixed shape', () => {
  it('drafts a form template without a forced tool, which the current models refuse', async () => {
    answer = {
      name: 'Rig-up checklist', kind: 'checklist', stage: 'execution', code: '', revision: '', sections: [{ key: 'A', title: 'Before rig up' }],
      questions: [{ id: '', section: 'A', text: 'Is the area barricaded?', required: true, options: [], risk_if: 'no', points: 0, guidance: '', applies_if: 'always' }],
      approval_levels: [], notes: [], summary: 'One question.',
    };
    const r = await call(t, 'POST', '/form-templates/ai', { cookie: admin, body: { lines: ['Rig-up checklist', 'Area barricaded?'] } });
    expect(r.status).toBe(200);
    expect(r.json.summary).toBe('One question.');
    expect(r.json.draft).toMatchObject({ name: 'Rig-up checklist', stage: 'execution', sections: { A: 'Before rig up' }, questions: [{ id: 'A1', text: 'Is the area barricaded?' }] });
    const req = sent.at(-1)!;
    expect(req.tool_choice).toBeUndefined();
    expect(req.tools).toBeUndefined();
    expect(req.output_config).toMatchObject({ effort: 'medium', format: { type: 'json_schema' } });
    expect(await rows(t, `SELECT feature, input_tokens FROM ai_usage`)).toEqual([{ feature: 'agent', input_tokens: 100 }]);
  });

  it('reads pasted exam questions', async () => {
    answer = { title: 'H2S', questions: [{ q: 'What is H2S?', opts: ['A gas', 'A tool'], correct: [0], multi: false, pts: 1 }] };
    const r = await call(t, 'POST', '/ai/exam-import', { cookie: admin, body: { text: '1. What is H2S? *A) A gas B) A tool' } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual(answer);
    expect(sent.at(-1)!.output_config.format.type).toBe('json_schema');
  });
});
