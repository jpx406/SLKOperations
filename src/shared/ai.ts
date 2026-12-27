// AI Agent (Administrator Manual 6). Read-only tools over the app's own GET endpoints: each tool call goes
// through the same session and permission checks as the asker's browser, so the agent sees only what they can.
// Pure helpers here (settings, cost, tool paths, result shaping); the loop itself is in src/worker/ai.ts.

import { rowSummary, type Code } from './attendance';
import { kpis, groupBy, type StatJob } from './stats';
import { JOBS_LIMIT } from './types';

interface ModelPrice { inUsd: number; outUsd: number; cacheReadUsd: number }
// `long`: the price of a request whose whole prompt is over `over` tokens. `note`: what an admin must know before picking it.
export const AI_MODELS = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', inUsd: 4, outUsd: 20, cacheReadUsd: 0.2, note: 'Opus 5.6 works only if the Anthropic account keeps data for 30 days. With zero data retention, every request fails: pick Opus 5.5 there.' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', inUsd: 4, outUsd: 20, cacheReadUsd: 0.2 },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', inUsd: 2, outUsd: 10, cacheReadUsd: 0.1 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', inUsd: 2, outUsd: 10, cacheReadUsd: 0.1 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', inUsd: 0.1, outUsd: 0.5, cacheReadUsd: 0.01, long: { over: 100_000, inUsd: 0.5, outUsd: 2.5, cacheReadUsd: 0.05 } },
] as const;
export type AiModel = (typeof AI_MODELS)[number]['id'];
// a fallback can land on an older model; priced at the most expensive one we might meet so the budget never under-counts
const FALLBACK_PRICE = { inUsd: 5, outUsd: 25, cacheReadUsd: 0.5 };

export interface AiSettings { enabled: boolean; model: AiModel; monthly_budget_cents: number; messages_per_user_day: number }
export const AI_DEFAULTS: AiSettings = { enabled: false, model: 'claude-opus-5-5', monthly_budget_cents: 5000, messages_per_user_day: 30 };

export function parseSettings(rows: { key: string; value: string }[]): AiSettings {
  const s: AiSettings = { ...AI_DEFAULTS };
  for (const r of rows) {
    let v: unknown;
    try { v = JSON.parse(r.value); } catch { continue; }
    if (r.key === 'enabled' && typeof v === 'boolean') s.enabled = v;
    if (r.key === 'model' && AI_MODELS.some((m) => m.id === v)) s.model = v as AiModel;
    if (r.key === 'monthly_budget_cents' && Number.isInteger(v) && (v as number) >= 0) s.monthly_budget_cents = v as number;
    if (r.key === 'messages_per_user_day' && Number.isInteger(v) && (v as number) >= 0) s.messages_per_user_day = v as number;
  }
  return s;
}

export function checkSettings(body: Partial<AiSettings>): { error: string } | { settings: Partial<AiSettings> } {
  const out: Partial<AiSettings> = {};
  if (body.enabled !== undefined) { if (typeof body.enabled !== 'boolean') return { error: 'On/off must be true or false' }; out.enabled = body.enabled; }
  if (body.model !== undefined) { if (!AI_MODELS.some((m) => m.id === body.model)) return { error: 'Unknown model' }; out.model = body.model; }
  if (body.monthly_budget_cents !== undefined) {
    if (!Number.isInteger(body.monthly_budget_cents) || body.monthly_budget_cents < 0 || body.monthly_budget_cents > 10_000_000) return { error: 'The monthly budget must be between 0 and 100,000 USD' };
    out.monthly_budget_cents = body.monthly_budget_cents;
  }
  if (body.messages_per_user_day !== undefined) {
    if (!Number.isInteger(body.messages_per_user_day) || body.messages_per_user_day < 0 || body.messages_per_user_day > 1000) return { error: 'Messages per person per day must be between 0 and 1,000' };
    out.messages_per_user_day = body.messages_per_user_day;
  }
  return { settings: out };
}

interface UsageLike {
  input_tokens: number; output_tokens: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
  iterations?: { type: string; input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; model?: string | null }[] | null;
}

/** Cost in micro-USD. Dollars per million tokens equal micro-dollars per token, so prices multiply straight in. */
export function costMicroUsd(usage: UsageLike, model: string): number {
  const price = (m: string | null | undefined, prompt: number): ModelPrice => {
    const x = AI_MODELS.find((y) => y.id === m);
    return x ? ('long' in x && prompt > x.long.over ? x.long : x) : FALLBACK_PRICE;
  };
  const one = (u: Omit<UsageLike, 'iterations'>, m: string | null | undefined) => {
    const p = price(m, u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0));
    return u.input_tokens * p.inUsd + (u.cache_creation_input_tokens ?? 0) * p.inUsd * 1.25 + (u.cache_read_input_tokens ?? 0) * p.cacheReadUsd + u.output_tokens * p.outUsd;
  };
  const it = usage.iterations?.filter((i) => i.type === 'message' || i.type === 'fallback_message');
  if (it?.length && it.some((i) => i.type === 'fallback_message')) {
    return Math.ceil(it.reduce((a, i) => a + one({ input_tokens: i.input_tokens ?? 0, output_tokens: i.output_tokens ?? 0, cache_read_input_tokens: i.cache_read_input_tokens, cache_creation_input_tokens: i.cache_creation_input_tokens }, i.model ?? model), 0));
  }
  return Math.ceil(one(usage, model));
}

/** Whether another message may go out: the shared monthly budget (help assistant + agent) and the person's daily count. */
export function limitCheck(s: AiSettings, spentMonthMicro: number, sentToday: number): string | null {
  if (!s.enabled) return 'The AI Agent is switched off. An admin can switch it on under Administration → AI Agent.';
  if (spentMonthMicro >= s.monthly_budget_cents * 10_000) return 'This month’s AI budget is used up. It resets on the 1st (UTC), or an admin can raise it.';
  if (sentToday >= s.messages_per_user_day) return `You’ve sent ${sentToday} messages today, the daily limit. It resets at midnight UTC.`;
  return null;
}

// ---- tools ----------------------------------------------------------------------------------------

const FILTER_PROPS = {
  from: { type: 'string', description: 'First start date, YYYY-MM-DD' },
  to: { type: 'string', description: 'Last start date, YYYY-MM-DD' },
  unit: { type: 'array', items: { type: 'string' }, description: 'Unit numbers, e.g. SL-40' },
  sdm: { type: 'array', items: { type: 'string' }, description: 'SDM usernames' },
  service: { type: 'array', items: { type: 'string' }, description: 'Service (job type) names' },
  domain: { type: 'array', items: { type: 'string' }, description: 'Service domains' },
  account: { type: 'array', items: { type: 'string' }, description: 'Accounts (job location)' },
  area: { type: 'array', items: { type: 'string' }, description: 'Areas (field)' },
  conveyance: { type: 'array', items: { type: 'string' }, description: 'Conveyance names as the app shows them; use group_by conveyance to see them' },
} as const;

export interface AiToolDef {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  /** The menu a person needs for this tool; the endpoint checks it again. */
  menus: string[];
}

export const AI_TOOLS: AiToolDef[] = [
  {
    name: 'job_statistics',
    description: 'Totals for jobs that started in a period (canceled left out): job count, operating and NPT hours, failures, run efficiency, and a breakdown by one dimension. Use for "how many", "how much NPT", "which unit/SDM/service" questions.',
    input_schema: { type: 'object', properties: { ...FILTER_PROPS, group_by: { type: 'string', enum: ['month', 'unit', 'sdm', 'service', 'domain', 'account', 'area', 'conveyance', 'status'], description: 'Breakdown dimension' }, measure: { type: 'string', enum: ['jobs', 'op_hours', 'npt_hours', 'failures'], description: 'What the breakdown sums; default jobs' } }, additionalProperties: false },
    menus: ['statistics', 'npt_analysis', 'utilization', 'competency'],
  },
  {
    name: 'find_jobs',
    description: 'Search jobs by ticket, well, rig, SDM or unit (newest first, at most 40). Returns id, ticket, status, dates, unit, well, SDM. For counts and totals use job_statistics instead, which is not cut.',
    input_schema: { type: 'object', properties: { q: { type: 'string', description: 'Text to look for' }, status: { type: 'string', enum: ['planned', 'ongoing', 'completed', 'canceled', 'all'] } }, additionalProperties: false },
    menus: ['jobs', 'schedule'],
  },
  {
    name: 'get_job',
    description: 'Everything recorded on one job: dates, unit, well data, services, toolstring, NPT, failure and closure fields. Use it after find_jobs when the question is about one job; the id comes from there, not the ticket number.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    menus: ['jobs', 'schedule'],
  },
  {
    name: 'failure_roster',
    description: 'The Incidents Dashboard: failure entries (newest first, at most 60) with category, severity, action status and what happened, a monthly summary, and the jobs with NPT but no Q-Incident report or missing from the roster. Use it for "what failed", "how severe" and "which actions are open"; for failure counts by unit or service use job_statistics.',
    input_schema: { type: 'object', properties: { severity: { type: 'string', enum: ['minor', 'moderate', 'major', 'catastrophic'] }, month: { type: 'string', description: 'YYYY-MM' } }, additionalProperties: false },
    menus: ['failure_roster'],
  },
  {
    name: 'eight_min_facts',
    description: 'Q-Incident reports, also called 8 Min. Facts: the first report written after NPT or an incident. Newest first, at most 60: log number, title, well, ticket, total NPT, severity, and whether it is saved or already sent. Use it to find a report or see which are not sent.',
    input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['saved', 'sent'] }, q: { type: 'string', description: 'Log number, title, well or ticket' } }, additionalProperties: false },
    menus: ['eight_min_facts'],
  },
  {
    name: 'attendance_month',
    description: 'Attendance for one calendar month: per person, days in the field, on leave and unmarked, and whether the month is approved. Call it once per month when the question covers several.',
    input_schema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' } }, required: ['month'], additionalProperties: false },
    menus: ['attendance'],
  },
  {
    name: 'reconciliation_findings',
    description: 'Differences found between SLK jobs and the runs logged in WIREGUARD (runs with no job, jobs with no run, dates or units that do not match), at most 60. Open ones unless status says otherwise.',
    input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'explained', 'resolved'] } }, additionalProperties: false },
    menus: ['reconciliation'],
  },
  {
    name: 'sales_revenue',
    description: 'Revenue entered on jobs, totalled by account and by month, and completed jobs still missing revenue. Amounts are in the currency returned.',
    input_schema: { type: 'object', properties: { ...FILTER_PROPS }, additionalProperties: false },
    menus: ['sales_dashboard'],
  },
  {
    name: 'find_documents',
    description: 'Search the Knowledge Hub (published SOPs, work instructions, forms, client procedures, lessons learnt) by words in the title, number, summary, client or company. Returns id, number, title, section, country, revision, summary. Use before document_mindmap.',
    input_schema: { type: 'object', properties: { q: { type: 'string', description: 'Words to look for, e.g. "gauge run" or "Aramco permit"' }, section: { type: 'string', enum: ['lesson', 'sop', 'swi', 'form', 'client'] }, country: { type: 'string', description: 'A country; Global documents are always included' } }, additionalProperties: false },
    menus: ['knowledge_hub'],
  },
  {
    name: 'document_mindmap',
    description: 'The mind map of one published document (from find_documents): every step, limit, value, hazard and responsibility in a compact tree. Answer procedure questions from it instead of the full document.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    menus: ['knowledge_hub'],
  },
];

export const toolsFor = (menus: Record<string, { view: boolean }>) => AI_TOOLS.filter((t) => t.menus.some((m) => menus[m]?.view));

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function filterQuery(input: Record<string, unknown>): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of ['unit', 'sdm', 'service', 'domain', 'account', 'area', 'conveyance']) {
    const v = input[k];
    if (Array.isArray(v)) for (const x of v.slice(0, 50)) if (typeof x === 'string' && x.trim()) q.append(k, x.trim().slice(0, 80));
  }
  return q;
}

/** The GET path(s) a tool reads. Returns an error for input the tool can't use. */
export function toolPaths(name: string, input: Record<string, unknown>): { paths: string[] } | { error: string } {
  switch (name) {
    case 'job_statistics': case 'sales_revenue': {
      const q = filterQuery(input);
      for (const k of ['from', 'to']) { const v = str(input[k]); if (v) { if (!DATE.test(v)) return { error: `${k} must be YYYY-MM-DD` }; q.set(k, v); } }
      return { paths: [`${name === 'job_statistics' ? '/stats' : '/sales/jobs'}?${q}`] };
    }
    case 'find_jobs': {
      const q = new URLSearchParams();
      if (str(input.q)) q.set('q', str(input.q));
      if (str(input.status)) q.set('status', str(input.status));
      return { paths: [`/jobs?${q}`] };
    }
    case 'get_job': {
      const id = str(input.id);
      if (!/^[\w-]{1,64}$/.test(id)) return { error: 'Give a job id from find_jobs' };
      return { paths: [`/jobs/${id}`] };
    }
    case 'failure_roster': {
      const q = new URLSearchParams();
      if (str(input.severity)) q.set('severity', str(input.severity));
      if (str(input.month)) { if (!MONTH.test(str(input.month))) return { error: 'month must be YYYY-MM' }; q.set('occurred', str(input.month)); }
      return { paths: [`/failure-roster?${q}`, `/failure-roster/summary?${q}`] };
    }
    case 'eight_min_facts': {
      const q = new URLSearchParams();
      if (str(input.status)) q.set('status', str(input.status));
      if (str(input.q)) q.set('q', str(input.q));
      return { paths: [`/emf?${q}`] };
    }
    case 'attendance_month': {
      const m = str(input.month);
      if (!MONTH.test(m)) return { error: 'month must be YYYY-MM' };
      return { paths: [`/attendance?month=${m}`] };
    }
    case 'reconciliation_findings':
      return { paths: [`/recon/findings?status=${['explained', 'resolved'].includes(str(input.status)) ? str(input.status) : 'open'}`] };
    case 'find_documents':
      return { paths: ['/knowledge'] };
    case 'document_mindmap': {
      const id = str(input.id);
      if (!/^[\w-]{1,64}$/.test(id)) return { error: 'Give a document id from find_documents' };
      return { paths: [`/knowledge/${id}/digest`, `/knowledge/${id}`] };
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

type Rec = Record<string, unknown>;
const pick = (r: Rec, keys: string[]) => Object.fromEntries(keys.filter((k) => r[k] !== null && r[k] !== undefined && r[k] !== '').map((k) => [k, r[k]]));
const round = (n: number) => Math.round(n * 10) / 10;

/** Turns endpoint JSON into a compact result for the model; big lists are summarised or cut. */
export function shapeResult(name: string, input: Record<string, unknown>, bodies: unknown[]): unknown {
  const [a, b] = bodies;
  switch (name) {
    case 'job_statistics': {
      const rows = ((a as { rows?: StatJob[] })?.rows ?? []);
      const measure = str(input.measure) || 'jobs';
      const value = (j: StatJob) => (measure === 'op_hours' ? Number(j.op_hours ?? 0) : measure === 'npt_hours' ? Number(j.npt_hours ?? 0) : measure === 'failures' ? (j.failure === 'yes' ? 1 : 0) : 1);
      const dim = str(input.group_by);
      const key = (j: StatJob): (string | null)[] => {
        const r = j as unknown as Rec;
        if (dim === 'month') return [typeof r.start_date === 'string' ? r.start_date.slice(0, 7) : null];
        if (dim === 'service') return (r.services as string[]) ?? [];
        if (dim === 'domain') return (r.domains as string[]) ?? [];
        const col = { unit: 'unit_number', sdm: 'sdm', account: 'location', area: 'field', conveyance: 'conveyance', status: 'status' }[dim];
        return col ? [(r[col] as string) ?? null] : [];
      };
      const k = kpis(rows) as unknown as Rec;
      const breakdown = () => {
        const groups = groupBy(rows, key, value);
        return { breakdown: groups.slice(0, 40).map((g) => ({ [dim]: g.label, [measure]: round(g.value), jobs: g.ids.length })), ...(groups.length > 40 ? { breakdown_note: `The first 40 of ${groups.length} groups.` } : {}) };
      };
      return {
        jobs: rows.length,
        totals: Object.fromEntries(Object.entries(k).map(([x, v]) => [x, typeof v === 'number' ? round(v) : v])),
        ...(dim ? { ...breakdown() } : {}),
      };
    }
    case 'find_jobs': {
      const list = (a as Rec[]) ?? [];
      return { found: list.length, ...(list.length >= JOBS_LIMIT ? { found_note: `The list stops at ${JOBS_LIMIT}; there may be more. Use job_statistics for a count.` } : {}), jobs: list.slice(0, 40).map((j) => pick(j, ['id', 'ticket_no', 'status', 'start_date', 'end_date', 'unit_number', 'well', 'rig', 'location', 'field', 'sdm_username', 'npt_hours', 'failure'])) };
    }
    case 'failure_roster': {
      const list = (a as Rec[]) ?? [];
      return { entries: list.length, latest: list.slice(0, 60).map((r) => pick(r, ['occurred_on', 'ticket_no', 'unit_number', 'well', 'category', 'severity', 'action_status', 'npt_hours', 'what_happened', 'log_no'])), summary: b };
    }
    case 'eight_min_facts': {
      const list = (a as Rec[]) ?? [];
      return { reports: list.length, latest: list.slice(0, 60).map((r) => pick(r, ['log_no', 'title', 'well', 'ticket_no', 'status', 'total_npt', 'severity', 'incidents', 'last_saved_at', 'sent_at'])) };
    }
    case 'attendance_month': {
      const body = (a ?? {}) as { days?: string[]; people?: Rec[]; entries?: { employee_id: string; day: string; code: Code }[]; approvals?: { employee_id: string }[] };
      const days = body.days ?? [];
      const codes = new Map<string, Code>((body.entries ?? []).map((e) => [`${e.employee_id}|${e.day}`, e.code]));
      const approved = new Set((body.approvals ?? []).map((x) => x.employee_id));
      return {
        month: str(input.month), days: days.length,
        people: (body.people ?? []).map((p) => ({ name: p.full_name, title: p.title, group: p.group_name, approved: approved.has(String(p.id)), ...rowSummary(days.map((d) => codes.get(`${p.id}|${d}`))) })),
      };
    }
    case 'reconciliation_findings': {
      const list = (a as Rec[]) ?? [];
      return { findings: list.length, latest: list.slice(0, 60).map((r) => pick(r, ['check_code', 'severity', 'status', 'ticket_no', 'unit_number', 'start_date', 'well', 'sdm_username', 'detail', 'explanation', 'wg_run_ids'])) };
    }
    case 'sales_revenue': {
      const list = (a as Rec[]) ?? [];
      const withRev = list.filter((j) => j.revenue_cents != null);
      const sum = (key: (j: Rec) => string) => {
        const m = new Map<string, number>();
        for (const j of withRev) m.set(key(j), (m.get(key(j)) ?? 0) + Number(j.revenue_cents) / 100);
        return Object.fromEntries([...m.entries()].sort().map(([k, v]) => [k, Math.round(v)]));
      };
      return {
        jobs: list.length, with_revenue: withRev.length, currency: withRev[0]?.revenue_currency ?? null,
        total: Math.round(withRev.reduce((x, j) => x + Number(j.revenue_cents) / 100, 0)),
        by_account: sum((j) => String(j.location ?? 'No account')), by_month: sum((j) => String(j.start_date ?? 'no date').slice(0, 7)),
        completed_missing_revenue: list.filter((j) => j.status === 'completed' && j.revenue_cents == null).slice(0, 30).map((j) => pick(j, ['ticket_no', 'start_date', 'location', 'well'])),
      };
    }
    case 'find_documents': {
      // published documents only, matched on every word of the query
      const docs = (((a as { docs?: Rec[] })?.docs) ?? []).filter((d) => d.published_at && !d.retired_at);
      const words = str(input.q).toLowerCase().split(/\s+/).filter(Boolean);
      const text = (d: Rec) => [d.title, d.doc_no, d.summary, d.key_action, d.category, d.client, d.company, d.country, ...((d.failure_types as string[]) ?? [])].filter(Boolean).join(' ').toLowerCase();
      const hits = docs.filter((d) => (!str(input.section) || d.section === str(input.section)) && (!str(input.country) || d.country === str(input.country) || d.country === 'Global')
        && words.every((w) => text(d).includes(w)));
      return { documents: hits.length, list: hits.slice(0, 25).map((d) => pick(d, ['id', 'doc_no', 'title', 'section', 'country', 'company', 'client', 'revision', 'summary'])) };
    }
    case 'document_mindmap': {
      const dg = (a as { digest?: { mindmap?: unknown; slides?: unknown } | null; revision?: number; reason?: string }) ?? {};
      const d = (b as Rec) ?? {};
      const doc = pick(d, ['doc_no', 'title', 'section', 'country', 'company', 'client', 'revision', 'summary', 'key_action']);
      return dg.digest?.mindmap
        ? { document: doc, revision: dg.revision, mindmap: dg.digest.mindmap, note: 'Summary made from the document. kind "limit" is a value that must be respected, kind "stop" a condition that stops the job, kind "value" a setting or size to use; state limits and stop conditions exactly. Cite the document number and revision, and send the person to Read for the exact wording.' }
        : { document: doc, mindmap: null, note: dg.reason ?? 'No mind map yet. Answer from the summary only, and suggest opening the document\'s Mind map once so it is made.' };
    }
    default:
      return a;
  }
}

/** Keeps a tool result under a size the model reads comfortably: whole rows are left off the longest list, and it says so. */
export function trim(v: unknown, max = 30_000): unknown {
  const s = JSON.stringify(v);
  if (s === undefined || s.length <= max) return v;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const longest = Object.entries(v).filter((e): e is [string, unknown[]] => Array.isArray(e[1])).map(([k, rows]) => ({ k, rows, size: JSON.stringify(rows).length })).sort((x, y) => y.size - x.size)[0];
    if (longest) {
      let room = max - (s.length - longest.size) - 200;
      const kept: unknown[] = [];
      for (const r of longest.rows) { room -= JSON.stringify(r).length + 1; if (room < 0) break; kept.push(r); }
      if (kept.length) return { ...v, [longest.k]: kept, truncated: `Only the first ${kept.length} of ${longest.rows.length} ${longest.k} are here. Ask for less (a shorter period, a filter) to see the rest.` };
    }
  }
  return { truncated: true, note: `Only the first ${max} characters are shown; ask a narrower question for the rest.`, partial: s.slice(0, max) };
}

export const STARTER_PROMPTS = [
  'How many jobs did we run last month, and how much NPT did they have?',
  'Which units had the most NPT hours this year?',
  'List the major or catastrophic failures this year and what happened.',
  'Which completed jobs are still missing revenue?',
  'Who was unmarked on attendance this month?',
  'Are there open reconciliation findings I should look at?',
];

export function systemPrompt(p: { fullName: string; role: string; countries: string[]; today: string }) {
  return `You are the AI Agent in SLK Operations Hub, NESR's slickline operations app. You answer questions about jobs, NPT, failures, attendance, reconciliation, revenue and the procedures and lessons in the Knowledge Hub for ${p.fullName} (${p.role}), whose data covers ${p.countries.join(', ') || 'no countries'}. Today is ${p.today} (Riyadh).

Answer only from what the tools return. The tools read the same pages this person can open, with their permissions; if a tool says access is refused, say so plainly and do not guess the figures. If a result says it was cut, narrow the question and call the tool again, or say what is left out. If the tools can't answer the question, say what is missing. You can't change anything in the app; if asked to, say where in SLK Operations Hub the person can do it themselves.

Keep answers short and concrete: lead with the number or the answer, then a few lines of support. Use tables (Markdown) for lists of more than three items. Give dates as 12 Oct 2026. Name the period and filters you used. For a question about how a job is done, a limit, a client requirement or a past lesson, use find_documents then document_mindmap, answer from the mind map, and name the document (number, title, revision).`;
}
