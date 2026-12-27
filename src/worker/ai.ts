import Anthropic from '@anthropic-ai/sdk';
import { riyadhDay } from '../shared/dates';
import type { Context } from 'hono';
import { AI_MODELS, STARTER_PROMPTS, checkSettings, costMicroUsd, limitCheck, parseSettings, shapeResult, systemPrompt, toolPaths, toolsFor, trim, type AiSettings } from '../shared/ai';
import { assistantPrompt, helpFor } from '../shared/help';
import { roleLabel } from '../shared/roles';
import type { AppBindings, Env } from './env';
import { aiUsageRow, logRow } from './lib';
import { mayEdit as mayEditCompetency } from './competency';

// AI Agent (S35). Answers questions from the asker's own data: every tool is a GET through the app itself,
// with the asker's cookie and country switch, so permissions and countries apply exactly as in the browser.
// One ai_usage row per question; the monthly budget is shared with the help assistant.

const MAX_TURNS = 8;
const MAX_HISTORY = 20;

type Fetcher = (path: string) => Promise<Response>;

const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01T00:00:00Z`;
const dayStart = () => `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;

export async function loadSettings(env: Env): Promise<AiSettings> {
  const { results } = await env.DB.prepare('SELECT key, value FROM ai_settings').all<{ key: string; value: string }>();
  return parseSettings(results);
}

export async function spend(env: Env, username: string, feature: 'agent' | 'assistant' | 'document' = 'agent') {
  const [month, today] = await env.DB.batch([
    env.DB.prepare('SELECT coalesce(sum(cost_microusd), 0) AS micro FROM ai_usage WHERE occurred_at >= ?').bind(monthStart()),
    env.DB.prepare(`SELECT count(*) AS n FROM ai_usage WHERE feature = ? AND username = ? AND occurred_at >= ?`).bind(feature, username, dayStart()),
  ]);
  return { monthMicro: Number((month.results[0] as { micro: number }).micro), sentToday: Number((today.results[0] as { n: number }).n) };
}

export async function aiStatus(c: Context<AppBindings>) {
  const user = c.get('user');
  const s = await loadSettings(c.env);
  const u = await spend(c.env, user.username);
  return c.json({
    enabled: s.enabled, configured: !!c.env.ANTHROPIC_API_KEY, model: AI_MODELS.find((m) => m.id === s.model)?.label,
    sentToday: u.sentToday, dailyLimit: s.messages_per_user_day, blocked: limitCheck(s, u.monthMicro, u.sentToday),
    tools: toolsFor(user.menus).map((t) => t.name), starters: STARTER_PROMPTS,
  });
}

/** Turns the request body into a clean user/assistant history ending with the user's question. */
function readHistory(body: ChatIn) {
  const history = (body.messages ?? []).slice(-MAX_HISTORY)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: (m.content as string).slice(0, 8000) }));
  while (history.length && history[0].role !== 'user') history.shift();
  return history.length && history[history.length - 1].role === 'user' ? history : null;
}

export const client = (env: Env) => new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}) });
export const fallbackFor = (model: string) => (model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const });
export const serviceError = (e: unknown) => {
  if (!(e instanceof Anthropic.APIError)) return null;
  console.error('ai', e.status, e.message);
  return e.status === 429 || e.status === 529 ? 'The AI service is busy. Try again in a minute.' : 'The AI service returned an error. Try again, or tell an admin if it keeps happening.';
};

/** What one request to the app used, added up over its AI calls for the single usage row. */
class AiUse {
  micro = 0; inTok = 0; outTok = 0;
  constructor(private env: Env, private username: string, private feature: 'agent' | 'assistant' | 'document', private model: string) {}
  add(u: Anthropic.Beta.BetaUsage) {
    this.micro += costMicroUsd(u, this.model);
    this.inTok += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    this.outTok += u.output_tokens;
  }
  record() { return aiUsageRow(this.env, this.username, this.feature, this.model, this.inTok, this.outTok, this.micro).run(); }
}

const textOf = (content: Anthropic.Beta.BetaContentBlock[]) => content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text);

export type JsonAnswer = { ok: true; data: unknown } | { ok: false; why: 'refusal' | 'max_tokens' | 'unreadable' } | { ok: false; why: 'service'; message: string };

/**
 * One question answered as JSON in a fixed shape (structured outputs), with its cost in the usage log. Every object in
 * the schema needs `additionalProperties: false` and all its keys required; "" or [] stand for "nothing".
 * The 5.6 models can stop without matching the shape: that answer is thrown away and asked for once more.
 */
export async function askJson(env: Env, username: string, q: {
  feature: 'agent' | 'document'; model: string; effort: 'low' | 'medium'; maxTokens: number;
  schema: Record<string, unknown>; system?: string; content: string | Anthropic.Beta.BetaContentBlockParam[];
}): Promise<JsonAnswer> {
  const use = new AiUse(env, username, q.feature, q.model);
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await client(env).beta.messages.create({
        model: q.model, max_tokens: q.maxTokens, ...(q.system ? { system: q.system } : {}),
        output_config: { effort: q.effort, format: { type: 'json_schema', schema: q.schema } },
        messages: [{ role: 'user', content: q.content }], ...fallbackFor(q.model),
      });
      use.add(res.usage);
      const stop = res.stop_reason as string | null; // the SDK's list doesn't have schema_enforcement_failed yet
      if (stop === 'schema_enforcement_failed') continue;
      if (stop === 'refusal') return { ok: false, why: 'refusal' };
      if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') return { ok: false, why: 'max_tokens' };
      try { return { ok: true, data: JSON.parse(textOf(res.content).at(-1) ?? '') }; } catch { return { ok: false, why: 'unreadable' }; }
    }
    return { ok: false, why: 'unreadable' };
  } catch (e) {
    const message = serviceError(e);
    if (!message) throw e;
    return { ok: false, why: 'service', message };
  } finally {
    await use.record();
  }
}

/** Help assistant (S23): answers how-to questions from the in-app guide. No tools, no data. */
export async function assistantChat(c: Context<AppBindings>) {
  const user = c.get('user');
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: 'The help assistant isn’t set up yet: the Anthropic API key is missing on the server.' }, 503);
  const s = await loadSettings(c.env);
  const u = await spend(c.env, user.username, 'assistant');
  const blocked = limitCheck(s, u.monthMicro, u.sentToday);
  if (blocked) return c.json({ error: blocked.replace('The AI Agent is switched off', 'The help assistant is switched off') }, 429);
  const history = readHistory(await c.req.json<ChatIn>().catch(() => ({} as ChatIn)));
  if (!history) return c.json({ error: 'Ask a question' }, 400);
  const use = new AiUse(c.env, user.username, 'assistant', s.model);
  let reply = '', note: string | null = null;
  try {
    const res = await client(c.env).beta.messages.create({
      model: s.model, max_tokens: 4000, output_config: { effort: 'low' },
      // the guide is long and the same for everyone with the same tabs: cached, so follow-up questions read it at the low price
      system: [{ type: 'text', text: assistantPrompt(helpFor(user.menus, user.role === 'admin')), cache_control: { type: 'ephemeral' } }],
      messages: history, ...fallbackFor(s.model),
    });
    use.add(res.usage);
    reply = textOf(res.content).join('\n').trim();
    if (res.stop_reason === 'refusal') note = 'The assistant declined to answer this. Try asking it another way.';
    if (res.stop_reason === 'max_tokens') note = 'The answer was cut short.';
  } catch (e) {
    const msg = serviceError(e);
    if (!msg) throw e;
    return c.json({ error: msg }, 502);
  } finally {
    await use.record();
  }
  return c.json({ reply, note, sentToday: u.sentToday + 1, dailyLimit: s.messages_per_user_day });
}

interface ChatIn { messages?: { role?: string; content?: unknown }[] }

const EXAM_PROMPT = `You turn exam content pasted from Microsoft Forms, or any quiz text, into questions for the Competency system.

- title: the exam's title if the text has one, else "".
- q: the question without its leading number ("1.", "1)", "1 ").
- opts: the options in order, without their letter and punctuation (A), B., c) and so on).
- correct: the positions of the correct options, counted from 0. An asterisk anywhere on an option's line marks it correct; leave the asterisk out of the option's text. Without asterisks, use other clear marks (a checkmark, "Correct answer:", "(correct)"). If nothing is marked, leave it empty: the person sets it by hand, so don't answer the question yourself.
- multi: true when more than one option is correct, or the question says to select all that apply.
- pts: the points the text gives, else 1.`;

const EXAM_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'questions'],
  properties: {
    title: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['q', 'opts', 'correct', 'multi', 'pts'],
        properties: { q: { type: 'string' }, opts: { type: 'array', items: { type: 'string' } }, correct: { type: 'array', items: { type: 'integer' } }, multi: { type: 'boolean' }, pts: { type: 'number' } },
      },
    },
  },
};

/** Competency exam import: pasted quiz text in, questions out. Uses the app's key, budget and usage log. */
export async function examImport(c: Context<AppBindings>) {
  const user = c.get('user');
  if (!(await mayEditCompetency(c.env, user))) return c.json({ error: 'Your role can read Competency but not change it' }, 403);
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: 'AI import isn’t set up yet: the Anthropic API key is missing on the server. Use the simple format instead.' }, 503);
  const s = await loadSettings(c.env);
  const u = await spend(c.env, user.username, 'document');
  const blocked = limitCheck(s, u.monthMicro, u.sentToday);
  if (blocked) return c.json({ error: blocked }, 429);
  const { text } = await c.req.json<{ text?: unknown }>().catch(() => ({} as { text?: unknown }));
  if (typeof text !== 'string' || !text.trim()) return c.json({ error: 'Paste the exam questions first' }, 400);
  if (text.length > 60_000) return c.json({ error: 'That is too long to import at once. Split it into parts.' }, 413);
  const r = await askJson(c.env, user.username, { feature: 'document', model: s.model, effort: 'low', maxTokens: 16000, schema: EXAM_SCHEMA, system: EXAM_PROMPT, content: text });
  if (!r.ok) {
    return c.json({ error: r.why === 'service' ? r.message : r.why === 'max_tokens' ? 'That exam is too long to read at once. Split it into parts.' : r.why === 'refusal' ? 'The AI declined to read that text. Use the simple format instead.' : 'Could not read questions from that text. Try the simple format.' }, r.why === 'service' ? 502 : 422);
  }
  const out = (r.data ?? {}) as { title?: unknown; questions?: unknown };
  return c.json({ title: typeof out.title === 'string' ? out.title : '', questions: Array.isArray(out.questions) ? out.questions : [] });
}

export async function aiChat(c: Context<AppBindings>, self: Fetcher) {
  const user = c.get('user');
  if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: 'The AI Agent isn’t set up yet: the Anthropic API key is missing on the server.' }, 503);
  const s = await loadSettings(c.env);
  const u = await spend(c.env, user.username);
  const blocked = limitCheck(s, u.monthMicro, u.sentToday);
  if (blocked) return c.json({ error: blocked }, 429);

  const body = await c.req.json<ChatIn>().catch(() => ({} as ChatIn));
  const history = readHistory(body);
  if (!history) return c.json({ error: 'Ask a question' }, 400);

  const allowed = toolsFor(user.menus);
  const tools: Anthropic.Beta.BetaTool[] = allowed.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  const system = systemPrompt({
    fullName: user.fullName, role: roleLabel(user.role), countries: user.countries, today: riyadhDay(),
  });
  const api = client(c.env);
  const messages: Anthropic.Beta.BetaMessageParam[] = history;
  const used: { name: string; input: unknown; ok: boolean }[] = [];
  const use = new AiUse(c.env, user.username, 'agent', s.model);
  let reply = '';
  let note: string | null = null;

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const last = turn === MAX_TURNS - 1;
      const res = await api.beta.messages.create({
        model: s.model,
        max_tokens: 8000,
        system,
        tools,
        messages,
        output_config: { effort: 'medium' },
        // each turn repeats everything before it: cached, it costs a fraction from the second turn on
        cache_control: { type: 'ephemeral' },
        // the last turn has to answer from what was already looked up
        ...(last && tools.length ? { tool_choice: { type: 'none' as const } } : {}),
        // a declined request is retried server-side on Anthropic's recommended model; Haiku has no fallback
        ...fallbackFor(s.model),
      });
      use.add(res.usage);
      const text = textOf(res.content).join('\n').trim();

      if (res.stop_reason === 'refusal') { reply = text; note = 'The model declined to answer this. Try asking it another way.'; break; }
      if (res.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: res.content }); continue; }
      if (res.stop_reason !== 'tool_use') {
        reply = text;
        if (res.stop_reason === 'max_tokens') note = 'The answer was cut short. Ask a narrower question for the rest.';
        else if (last) note = 'The agent reached its limit of lookups for one question. If something is missing, ask a narrower question.';
        break;
      }

      messages.push({ role: 'assistant', content: res.content });
      // lookups asked for together only read, so they run together
      const results = await Promise.all(res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use').map(async (b) => {
        const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>;
        const out = await runTool(b.name, input, allowed.map((t) => t.name), self);
        return { b, input, out };
      }));
      used.push(...results.map(({ b, input, out }) => ({ name: b.name, input, ok: !out.error })));
      messages.push({ role: 'user', content: results.map(({ b, out }): Anthropic.Beta.BetaToolResultBlockParam => (
        { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out.error ? { error: out.error } : out.result), ...(out.error ? { is_error: true } : {}) })) });
    }
  } catch (e) {
    await use.record();
    const msg = serviceError(e);
    if (!msg) throw e;
    return c.json({ error: msg }, 502);
  }
  await use.record();
  return c.json({ reply: reply || (note ? '' : 'No answer came back.'), note, tools: used, sentToday: u.sentToday + 1, dailyLimit: s.messages_per_user_day });
}

/** Runs one tool through the app's own endpoints. A refused or failed read comes back as an error the model reports. */
export async function runTool(name: string, input: Record<string, unknown>, allowed: string[], self: Fetcher): Promise<{ result?: unknown; error?: string }> {
  if (!allowed.includes(name)) return { error: 'This person’s access does not include that data' };
  const p = toolPaths(name, input);
  if ('error' in p) return { error: p.error };
  const bodies: unknown[] = [];
  for (const path of p.paths) {
    const res = await self(path);
    const body = await res.json().catch(() => null) as { error?: string } | null;
    if (!res.ok) {
      return { error: body?.error ?? `The page refused the request (${res.status})` };
    }
    bodies.push(body);
  }
  return { result: trim(shapeResult(name, input, bodies)) };
}

// ---- admin settings ----

export async function aiAdminGet(c: Context<AppBindings>) {
  const s = await loadSettings(c.env);
  const [month, people] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT feature, count(*) AS messages, coalesce(sum(cost_microusd), 0) AS micro FROM ai_usage WHERE occurred_at >= ? GROUP BY feature').bind(monthStart()),
    c.env.DB.prepare(
      `SELECT a.username, coalesce(r.full_name, a.username) AS full_name, count(*) AS messages, coalesce(sum(a.cost_microusd), 0) AS micro, max(a.occurred_at) AS last_at
       FROM ai_usage a LEFT JOIN user_roles r ON r.username = a.username WHERE a.occurred_at >= ? GROUP BY a.username ORDER BY micro DESC LIMIT 200`,
    ).bind(monthStart()),
  ]);
  return c.json({ settings: s, models: AI_MODELS, configured: !!c.env.ANTHROPIC_API_KEY, month: month.results, people: people.results });
}

export async function aiAdminPut(c: Context<AppBindings>) {
  const user = c.get('user');
  const r = checkSettings(await c.req.json().catch(() => ({})));
  if ('error' in r) return c.json({ error: r.error }, 400);
  const entries = Object.entries(r.settings);
  if (!entries.length) return c.json({ error: 'Nothing to change' }, 400);
  await c.env.DB.batch([
    ...entries.map(([k, v]) => c.env.DB.prepare(
      `INSERT INTO ai_settings (key, value, updated_by) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    ).bind(k, JSON.stringify(v), user.username)),
    logRow(c.env, user.username, 'update', 'ai_settings', 'ai', `AI Agent settings: ${entries.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')}`),
  ]);
  return c.json({ settings: await loadSettings(c.env) });
}
