import type { MenuRight, Role } from '../shared/types';
import type { Env } from './env';
import { WG_RIGHT, applyModules, parseUserModules } from '../shared/modules';

export const MENU_KEYS = [
  'schedule', 'jobs', 'job_log', 'pre_job_notes', 'database', 'failure_roster', 'eight_min_facts', 'quick_plan',
  'reconciliation', 'statistics', 'npt_analysis', 'utilization', 'competency', 'attendance',
  'inventory_explosive', 'inventory_hardware', 'inventory_mcr', 'wires', 'knowledge_hub', 'users', 'audit', 'ai_assistant',
  'bonus', 'sales_dashboard', 'headcount_roster', 'ai_agent',
  'job_design', 'job_preparation', 'job_execution', 'job_closure', 'form_templates', 'companies',
  // the module right (6z.33): the whole SLK Operations Hub, which includes the Knowledge Hub and Competency
  'slk_ops',
  // Career Development (6z.40): the Career Development Plan, out of Competency, on the same data and users
  'career_development',
  // Utilities (6z.47): the rig up, tool string and winch tools used on their own, without a job
  'utilities',
  // Job Risk Profile (6z.54): the Risk Tool and Crew Check out of Competency, under Operations
  'job_risk_profile',
] as const;
const STAGE_KEYS = ['job_design', 'job_preparation', 'job_execution', 'job_closure'];

export async function loadMenus(env: Env, role: Role, username: string): Promise<Record<string, MenuRight>> {
  const menus: Record<string, MenuRight> = {};
  // admins keep every right: removals never apply to them
  if (role === 'admin') {
    for (const k of MENU_KEYS) menus[k] = { view: true, edit: true, delete: true };
    menus[WG_RIGHT] = { view: true, edit: false, delete: false };
    return menus;
  }
  const [perms, grants, contact, mine] = await env.DB.batch([
    env.DB.prepare('SELECT menu_key, can_view, can_edit, can_delete FROM role_permissions WHERE role = ?').bind(role),
    env.DB.prepare('SELECT menu_key, effect, can_edit FROM tab_grants WHERE username = ?').bind(username),
    env.DB.prepare('SELECT 1 FROM employees WHERE wg_username = ? AND is_slk_contact = 1 AND active = 1 LIMIT 1').bind(username),
    env.DB.prepare('SELECT modules FROM user_roles WHERE username = ?').bind(username),
  ]);
  // without the SLK Operations Hub right only the Knowledge Hub and Competency stay open (6z.33)
  return applyModules(effectiveMenus(
    perms.results as { menu_key: string; can_view: number; can_edit: number; can_delete: number }[],
    grants.results as { menu_key: string; effect: 'grant' | 'deny'; can_edit: number }[],
    contact.results.length > 0,
  ), parseUserModules((mine.results[0] as { modules?: string | null } | undefined)?.modules ?? null));
}

/**
 * Role rights + per-person grants − per-person removals (Admin Manual 5.1).
 * Being on the active SLK Contacts list opens Pre-Job Notes (Admin Manual 8.2). A removal wins over both.
 */
export function effectiveMenus(
  perms: { menu_key: string; can_view: number; can_edit: number; can_delete: number }[],
  grants: { menu_key: string; effect: 'grant' | 'deny'; can_edit: number }[],
  isContact: boolean,
): Record<string, MenuRight> {
  const menus: Record<string, MenuRight> = {};
  for (const r of perms) menus[r.menu_key] = { view: !!r.can_view, edit: !!r.can_edit, delete: !!r.can_delete };
  if (isContact) menus.pre_job_notes = { view: true, edit: true, delete: menus.pre_job_notes?.delete ?? false };
  for (const g of grants.filter((x) => x.effect === 'grant')) {
    const cur = menus[g.menu_key] ?? { view: false, edit: false, delete: false };
    menus[g.menu_key] = { view: true, edit: cur.edit || !!g.can_edit, delete: cur.delete };
  }
  for (const g of grants.filter((x) => x.effect === 'deny')) delete menus[g.menu_key];
  // a role nobody has set the job stages for yet (one added later) follows its Jobs right
  if (menus.jobs) for (const k of STAGE_KEYS) if (!perms.some((r) => r.menu_key === k) && !grants.some((g) => g.menu_key === k)) menus[k] = { view: menus.jobs.view, edit: menus.jobs.edit, delete: false };
  return menus;
}

// Every write route and the right it needs. A write with no rule is refused (deny by default),
// the same central-table approach as WIREGUARD's SOX Phase 1 WRITE_RULES.
export const WRITE_RULES: { method: string; re: RegExp; menu: string; action: keyof MenuRight }[] = [
  { method: 'POST', re: /^\/api\/jobs$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/companies$/, menu: 'companies', action: 'edit' },
  { method: 'PUT', re: /^\/api\/companies\/[^/]+$/, menu: 'companies', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/companies\/[^/]+$/, menu: 'companies', action: 'delete' },
  // Sales sheets: typing and locking need edit on the Sales Dashboard (unlocking is checked for Admin in the handler)
  { method: 'PUT', re: /^\/api\/sales\/(activity\/[^/]+|formats|daily\/[^/]+(\/[^/]+)?)$/, menu: 'sales_dashboard', action: 'edit' },
  { method: 'POST', re: /^\/api\/sales\/(activity|daily\/[^/]+)\/(lock|unlock)$/, menu: 'sales_dashboard', action: 'edit' },
  { method: 'PUT', re: /^\/api\/account-colors\/[^/]+$/, menu: 'database', action: 'edit' },
  { method: 'POST', re: /^\/api\/form-templates(\/(read|ai))?$/, menu: 'form_templates', action: 'edit' },
  { method: 'PUT', re: /^\/api\/form-templates\/[^/]+$/, menu: 'form_templates', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/form-templates\/[^/]+$/, menu: 'form_templates', action: 'delete' },
  { method: 'PUT', re: /^\/api\/job-forms\/[^/]+\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/job-forms\/[^/]+\/[^/]+\/files\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/job-forms\/[^/]+\/[^/]+\/files\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/jobs\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'PUT', re: /^\/api\/jobs\/[^/]+\/(services|third-parties)$/, menu: 'jobs', action: 'edit' },
  { method: 'PUT', re: /^\/api\/jobs\/[^/]+\/(headcount|crew)$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/jobs\/[^/]+\/crew\/[^/]+\/(remove|replace|restore)$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/jobs\/[^/]+\/events$/, menu: 'jobs', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/jobs\/[^/]+\/events\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/jobs\/[^/]+\/move$/, menu: 'schedule', action: 'edit' },
  { method: 'POST', re: /^\/api\/unit-events$/, menu: 'schedule', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/unit-events\/[^/]+$/, menu: 'schedule', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/unit-events\/[^/]+$/, menu: 'schedule', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/jobs\/[^/]+$/, menu: 'jobs', action: 'delete' },
  { method: 'POST', re: /^\/api\/wg\/sync$/, menu: 'schedule', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/users$/, menu: 'users', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/admin\/users\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/users\/[^/]+\/delete$/, menu: 'users', action: 'delete' },
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/modules$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/reconcile\/fix$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/grants$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/role-permissions$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/import\/(dry-run|apply)$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/ai$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/attendance-categories$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/attendance-sheets$/, menu: 'users', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/admin\/attendance-sheets\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/admin\/attendance-sheets\/[^/]+$/, menu: 'users', action: 'delete' },
  // Users & Roles → Roles and → Approvals
  { method: 'POST', re: /^\/api\/admin\/roles$/, menu: 'users', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/admin\/roles\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/admin\/roles\/[^/]+$/, menu: 'users', action: 'delete' },
  { method: 'PUT', re: /^\/api\/admin\/rules$/, menu: 'users', action: 'edit' },
  // the winch guidelines (6z.42): admins only, checked again in the route
  { method: 'PUT', re: /^\/api\/winch\/guide$/, menu: 'users', action: 'edit' },
  // the winch check kept with the job (6z.43)
  { method: 'PUT', re: /^\/api\/winch\/state\/[^/]+$/, menu: 'jobs', action: 'edit' },
  // the Job log form (6z.51): saving also needs the Execution stage, checked in the route
  { method: 'PUT', re: /^\/api\/joblog\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/joblog\/[^/]+\/sent$/, menu: 'jobs', action: 'view' },
  // the job log's pick lists (6z.53); removing an entry is a PATCH that switches it off
  { method: 'POST', re: /^\/api\/log-options$/, menu: 'jobs', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/log-options\/[^/]+$/, menu: 'jobs', action: 'edit' },
  // Utilities projects (6z.47): deleting a project is checked in the route (whoever made it, the delete right or an admin)
  { method: 'POST', re: /^\/api\/utilities(\/[^/]+\/(duplicate|files|pdf))?$/, menu: 'utilities', action: 'edit' },
  { method: 'PUT', re: /^\/api\/utilities\/[^/]+(\/state)?$/, menu: 'utilities', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/utilities\/[^/]+(\/files\/[^/]+)?$/, menu: 'utilities', action: 'edit' },
  // Deployment Simulation and Well Data (6z.78): deleting is checked in the route; a job's well needs the Preparation right there
  { method: 'POST', re: /^\/api\/run-predictor(\/wells|\/learned|\/[^/]+\/(duplicate|exported))?$/, menu: 'utilities', action: 'edit' },
  // the report is a read that is sent as a POST: the parts are in the body
  { method: 'POST', re: /^\/api\/run-predictor\/[^/]+\/report$/, menu: 'utilities', action: 'view' },
  { method: 'PUT', re: /^\/api\/run-predictor\/job-well\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'PUT', re: /^\/api\/run-predictor\/(wells\/)?[^/]+$/, menu: 'utilities', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/run-predictor\/((wells|learned)\/)?[^/]+$/, menu: 'utilities', action: 'edit' },
  // lessons and best practices (6z.57): who starts, edits, reviews and approves is checked in the route (Knowledge Hub
  // approvers and admins start them; the chosen reviewer and approver act on them), so the menu's view right is enough
  { method: 'POST', re: /^\/api\/lessons(\/[^/]+(\/(pictures|analyse|arrange|template|submit|review|approve|send-back|revise))?)?$/, menu: 'utilities', action: 'view' },
  { method: 'PUT', re: /^\/api\/lessons\/[^/]+$/, menu: 'utilities', action: 'view' },
  // the company templates (6z.61): admins only, checked in the route
  { method: 'POST', re: /^\/api\/lessons\/company-templates\/[^/]+\/[^/]+(\/from-nesr)?$/, menu: 'utilities', action: 'view' },
  { method: 'DELETE', re: /^\/api\/lessons\/company-templates\/[^/]+\/[^/]+$/, menu: 'utilities', action: 'view' },
  { method: 'DELETE', re: /^\/api\/lessons\/[^/]+(\/pictures\/[^/]+|\/template)?$/, menu: 'utilities', action: 'view' },
  { method: 'DELETE', re: /^\/api\/admin\/rules\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/attendance$/, menu: 'users', action: 'edit' },
  // Users & Roles: someone's Face ID devices, their Face ID switch, and the WIREGUARD user import
  { method: 'DELETE', re: /^\/api\/admin\/access\/passkeys\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'PUT', re: /^\/api\/admin\/access\/passkey-allowed$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/admin\/access\/wg-import$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/attachments\/job\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/attachments\/job\/[^/]+\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/attachments\/knowledge\/[^/]+$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/attachments\/knowledge\/[^/]+\/[^/]+$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'POST', re: /^\/api\/attachments\/opportunity\/[^/]+$/, menu: 'quick_plan', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/attachments\/opportunity\/[^/]+\/[^/]+$/, menu: 'quick_plan', action: 'edit' },
  { method: 'POST', re: /^\/api\/quick-plan$/, menu: 'quick_plan', action: 'edit' },
  { method: 'PUT', re: /^\/api\/quick-plan\/[^/]+$/, menu: 'quick_plan', action: 'edit' },
  { method: 'POST', re: /^\/api\/quick-plan\/[^/]+\/(move|promote)$/, menu: 'quick_plan', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/quick-plan\/[^/]+$/, menu: 'quick_plan', action: 'edit' },
  { method: 'POST', re: /^\/api\/knowledge$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'PUT', re: /^\/api\/knowledge\/[^/]+$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/lesson-of-week$/, menu: 'knowledge_hub', action: 'edit' },
  // document control (6z.14): editors prepare revisions and files; reviewers, approvers and admins are checked in the
  // route, so their steps (and retiring, settings, manuals) only need the tab
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/(files|revisions)$/, menu: 'knowledge_hub', action: 'edit' },
  // Add document reads the file with AI first (6z.15)
  { method: 'POST', re: /^\/api\/knowledge\/analyse$/, menu: 'knowledge_hub', action: 'edit' },
  // slides and mind map of a published document: any reader may make the first one (6z.16)
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/digest$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'PUT', re: /^\/api\/knowledge\/[^/]+\/revisions\/\d+$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/revisions\/\d+\/(submit|discard)$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/revisions\/\d+\/(review|approve|send-back)$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/(retire|restore)$/, menu: 'knowledge_hub', action: 'view' },
  // the Competency module's storage (6z.34): personal keys for anyone with the tab, shared keys checked for edit in the route
  // Competency users are set in Users & Roles (6z.35)
  { method: 'PUT', re: /^\/api\/competency\/users\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/competency\/users\/[^/]+$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/competency\/users\/import$/, menu: 'users', action: 'edit' },
  { method: 'POST', re: /^\/api\/competency\/users\/adopt$/, menu: 'users', action: 'edit' },
  // deleting a draft that was never published (6z.29): admins, approvers, editors or the delete right, checked in the route
  { method: 'DELETE', re: /^\/api\/knowledge\/[^/]+$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'PUT', re: /^\/api\/knowledge\/(settings|people\/[^/]+)$/, menu: 'knowledge_hub', action: 'view' },
  // company copies (6z.21): editors make them; the routes keep the templates to admins
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/copies$/, menu: 'knowledge_hub', action: 'edit' },
  // making a copy again from the same NESR revision (6z.96): editors ask, the route keeps approving to admins
  { method: 'POST', re: /^\/api\/knowledge\/[^/]+\/copies\/requests$/, menu: 'knowledge_hub', action: 'edit' },
  { method: 'POST', re: /^\/api\/knowledge\/copy-requests\/[^/]+\/(approve|refuse)$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'PUT', re: /^\/api\/knowledge\/settings\/copies$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'POST', re: /^\/api\/knowledge\/settings\/copies\/[^/]+\/template$/, menu: 'knowledge_hub', action: 'view' },
  { method: 'POST', re: /^\/api\/knowledge\/manuals\/(folders|folders\/[^/]+\/(files|remove)|files\/[^/]+\/remove)$/, menu: 'knowledge_hub', action: 'view' },
  // asking the agent only reads; its tools go through READ_RULES with the asker's own session
  { method: 'POST', re: /^\/api\/ai\/chat$/, menu: 'ai_agent', action: 'view' },
  { method: 'POST', re: /^\/api\/ai\/assistant$/, menu: 'ai_assistant', action: 'view' },  { method: 'POST', re: /^\/api\/database\/(pce|grease-panels|lists|parts|equipment|equipment-types)$/, menu: 'database', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/database\/(pce|grease-panels|lists|parts|equipment|equipment-types)\/[^/]+$/, menu: 'database', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/database\/(pce|grease-panels|parts)\/[^/]+$/, menu: 'database', action: 'delete' },
  // rig up and tool string diagrams (Preparation); who may edit or review is checked in the route
  { method: 'PUT', re: /^\/api\/diagrams\/[^/]+\/(rigup|toolstring)\/\d+$/, menu: 'jobs', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/diagrams\/[^/]+\/toolstring\/\d+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/diagrams\/samples$/, menu: 'jobs', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/diagrams\/samples\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/diagrams\/[^/]+\/(rigup|toolstring)\/\d+\/(pdf|send|verify|review|reopen)$/, menu: 'jobs', action: 'edit' },
  { method: 'PUT', re: /^\/api\/database\/service-profiles$/, menu: 'database', action: 'edit' },
  { method: 'POST', re: /^\/api\/emf$/, menu: 'eight_min_facts', action: 'edit' },
  { method: 'PUT', re: /^\/api\/emf\/[^/]+$/, menu: 'eight_min_facts', action: 'edit' },
  { method: 'POST', re: /^\/api\/emf\/[^/]+\/sent$/, menu: 'eight_min_facts', action: 'edit' },
  { method: 'POST', re: /^\/api\/failure-roster$/, menu: 'failure_roster', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/failure-roster\/[^/]+$/, menu: 'failure_roster', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/failure-roster\/[^/]+$/, menu: 'failure_roster', action: 'delete' },
  { method: 'POST', re: /^\/api\/attendance\/(holidays|notify)$/, menu: 'attendance', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/attendance\/holidays\/[^/]+$/, menu: 'attendance', action: 'edit' },
  { method: 'PUT', re: /^\/api\/attendance\/categories$/, menu: 'attendance', action: 'edit' },
  ...(['explosive', 'hardware', 'mcr'] as const).flatMap((inv) => [
    { method: 'POST', re: new RegExp(`^/api/inventory/${inv}/(items|movements)$`), menu: `inventory_${inv}`, action: 'edit' as const },
    { method: 'PATCH', re: new RegExp(`^/api/inventory/${inv}/items/[^/]+$`), menu: `inventory_${inv}`, action: 'edit' as const },
    { method: 'POST', re: new RegExp(`^/api/inventory/${inv}/movements/[^/]+/undo$`), menu: `inventory_${inv}`, action: 'edit' as const },
  ]),
  { method: 'POST', re: /^\/api\/pre-job-notes$/, menu: 'pre_job_notes', action: 'edit' },
  { method: 'PUT', re: /^\/api\/pre-job-notes\/[^/]+$/, menu: 'pre_job_notes', action: 'edit' },
  { method: 'POST', re: /^\/api\/pre-job-notes\/[^/]+\/sent$/, menu: 'pre_job_notes', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/pre-job-notes\/[^/]+$/, menu: 'pre_job_notes', action: 'delete' },
  { method: 'PUT', re: /^\/api\/jra\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/jra\/[^/]+\/(send|decide|pdf)$/, menu: 'jobs', action: 'edit' },
  { method: 'PUT', re: /^\/api\/bonus\/(rules|splits)$/, menu: 'bonus', action: 'edit' },
  { method: 'POST', re: /^\/api\/bonus\/statements$/, menu: 'bonus', action: 'edit' },
  { method: 'PUT', re: /^\/api\/bonus\/jobs\/[^/]+$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/bonus\/jobs\/[^/]+\/(approve|reopen)$/, menu: 'jobs', action: 'edit' },
  { method: 'POST', re: /^\/api\/recon\/run$/, menu: 'reconciliation', action: 'edit' },
  { method: 'PATCH', re: /^\/api\/recon\/findings\/[^/]+$/, menu: 'reconciliation', action: 'edit' },
  { method: 'POST', re: /^\/api\/recon\/links$/, menu: 'reconciliation', action: 'edit' },
  { method: 'DELETE', re: /^\/api\/recon\/links\/[^/]+$/, menu: 'reconciliation', action: 'edit' },
];

// Every read route and the tabs that open it (any one is enough). A read with no rule is refused,
// so removing a tab from someone really closes its data, not just its menu entry.
export const READ_RULES: { re: RegExp; menus: string[] | 'any' }[] = [
  { re: /^\/api\/(me|session|config|lookups|sdms|wg\/status|passkeys|roles|rules)$/, menus: 'any' },
  // 6z.39: whether the person's own WIREGUARD account is on, before the WIREGUARD tile opens it
  { re: /^\/api\/wg\/account$/, menus: ['wireguard'] },
  { re: /^\/api\/schedule$/, menus: ['schedule'] },
  { re: /^\/api\/audit$/, menus: ['audit'] },
  { re: /^\/api\/companies$/, menus: ['companies'] },
  { re: /^\/api\/account-colors$/, menus: ['schedule', 'jobs', 'job_log'] },
  { re: /^\/api\/form-templates(\/[^/]+)?$/, menus: ['form_templates'] },
  { re: /^\/api\/job-forms\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/jobs(\/[^/]+)?$/, menus: ['jobs', 'schedule'] },
  { re: /^\/api\/jobs\/[^/]+\/(crew|wire-options|events|third-parties)$/, menus: ['jobs'] },
  // the winch guidelines and the job's line, for the winch data on the Closure tab (6z.42)
  // the guidelines are reference values from SOP-04: anyone signed in reads them (6z.44)
  { re: /^\/api\/winch\/guide(\/version)?$/, menus: 'any' },
  { re: /^\/api\/winch\/line\/[^/]+$/, menus: ['jobs', 'schedule'] },
  { re: /^\/api\/winch\/state\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/joblog\/[^/]+(\/versions)?$/, menus: ['jobs'] },
  { re: /^\/api\/utilities(\/[^/]+(\/(state|files(\/[^/]+)?))?)?$/, menus: ['utilities'] },
  { re: /^\/api\/run-predictor\/job-well\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/run-predictor(\/(wells|from-job)\/[^/]+|\/[^/]+)?$/, menus: ['utilities'] },
  { re: /^\/api\/lessons\/company-templates(\/[^/]+\/[^/]+\/(file|style))?$/, menus: ['utilities'] },
  { re: /^\/api\/lessons(\/(templates|logo)\/[^/]+\/[^/]+|\/[^/]+(\/(pictures\/[^/]+|source|pdf|pptx|logo))?)?$/, menus: ['utilities', 'knowledge_hub'] },
  { re: /^\/api\/employees$/, menus: ['jobs', 'attendance', 'headcount_roster'] },
  { re: /^\/api\/recon\//, menus: ['reconciliation'] },
  { re: /^\/api\/database$/, menus: ['database'] },
  { re: /^\/api\/diagrams\/parts$/, menus: ['jobs', 'database', 'utilities'] },
  { re: /^\/api\/diagrams\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/job-log(\/options)?$/, menus: ['job_log'] },
  // only the values that occur in the caller's own jobs, for the filter dropdowns
  { re: /^\/api\/filter-options$/, menus: 'any' },
  { re: /^\/api\/emf(\/[^/]+(\/versions\/\d+)?)?$/, menus: ['eight_min_facts'] },
  { re: /^\/api\/failure-roster(\/summary)?$/, menus: ['failure_roster'] },
  { re: /^\/api\/stats$/, menus: ['statistics', 'npt_analysis', 'utilization', 'competency'] },
  { re: /^\/api\/stats\/people$/, menus: ['utilization', 'competency'] },
  { re: /^\/api\/attendance(\/categories)?$/, menus: ['attendance'] },
  { re: /^\/api\/pre-job-notes(\/(contacts|by-job\/[^/]+|[^/]+(\/versions\/\d+)?))?$/, menus: ['pre_job_notes'] },
  { re: /^\/api\/jra\/[^/]+(\/approvers)?$/, menus: ['jobs'] },
  { re: /^\/api\/wires\/data$/, menus: ['wires', 'statistics'] },
  { re: /^\/api\/bonus\/(rules|lines|revenue)$/, menus: ['bonus'] },
  { re: /^\/api\/bonus\/jobs\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/sales\/(jobs|activity|daily)$/, menus: ['sales_dashboard'] },
  // each inventory opens only with its own tab, so explosives stay apart from slickline hardware
  { re: /^\/api\/inventory\/explosive(\/(movements|reconciliation))?$/, menus: ['inventory_explosive'] },
  { re: /^\/api\/inventory\/hardware(\/(movements|reconciliation))?$/, menus: ['inventory_hardware'] },
  { re: /^\/api\/inventory\/mcr(\/(movements|reconciliation))?$/, menus: ['inventory_mcr'] },
  { re: /^\/api\/admin\//, menus: ['users'] },
  { re: /^\/api\/ai\/status$/, menus: ['ai_agent'] },
  { re: /^\/api\/knowledge(\/[^/]+(\/(files|revisions|digest)(\/[^/]+)?)?)?$/, menus: ['knowledge_hub'] },
  { re: /^\/api\/knowledge\/manuals\/files\/[^/]+$/, menus: ['knowledge_hub'] },
  { re: /^\/api\/knowledge\/settings\/copies\/[^/]+\/template$/, menus: ['knowledge_hub'] },
  { re: /^\/api\/quick-plan$/, menus: ['quick_plan'] },
  { re: /^\/api\/competency\/(kv|kv-list)$/, menus: ['competency', 'career_development'] },
  { re: /^\/api\/competency\/cdp$/, menus: ['competency', 'career_development'] },
  { re: /^\/api\/competency\/slk-seed$/, menus: ['competency', 'career_development', 'job_risk_profile'] },
  { re: /^\/api\/competency\/risk-data$/, menus: ['competency', 'job_risk_profile'] },
  { re: /^\/api\/competency\/users\/unlinked$/, menus: ['users'] },
  { re: /^\/api\/competency\/users$/, menus: ['users', 'competency', 'career_development', 'job_risk_profile'] },
  // a person's own Competency profile, shown in the Knowledge Hub header too
  { re: /^\/api\/competency\/me$/, menus: 'any' },
  { re: /^\/api\/attachments\/job\/[^/]+(\/[^/]+)?$/, menus: ['jobs'] },
  { re: /^\/api\/attachments\/knowledge\/[^/]+(\/[^/]+)?$/, menus: ['knowledge_hub'] },
  { re: /^\/api\/attachments\/opportunity\/[^/]+(\/[^/]+)?$/, menus: ['quick_plan'] },
  { re: /^\/api\/signatures\/(jra|bonus)\/[^/]+$/, menus: ['jobs'] },
  { re: /^\/api\/signatures\/attendance\/[^/]+$/, menus: ['attendance'] },
];

export function readAllowed(path: string, menus: Record<string, MenuRight>): boolean {
  const rule = READ_RULES.find((r) => r.re.test(path));
  if (!rule) return false;
  return rule.menus === 'any' || rule.menus.some((m) => menus[m]?.view);
}

// Writes that only need a session (or not even that).
export const OPEN_WRITES: { method: string; re: RegExp }[] = [
  // the Competency data store serves Competency and Career Development (6z.40): the route checks either right
  { method: 'PUT', re: /^\/api\/competency\/kv$/ },
  { method: 'DELETE', re: /^\/api\/competency\/kv$/ },
  // CDP records and reviews (6z.77): the route checks the approve right, or that a self-evaluation is the person's own
  { method: 'PUT', re: /^\/api\/competency\/cdp\/records\/[^/]+$/ },
  { method: 'POST', re: /^\/api\/competency\/cdp\/reviews$/ },
  { method: 'DELETE', re: /^\/api\/competency\/cdp\/reviews\/[^/]+$/ },
  // Competency exam import: the route checks the Competency edit right (menus or Competency's own user list)
  { method: 'POST', re: /^\/api\/ai\/exam-import$/ },
  { method: 'POST', re: /^\/api\/auth\/login$/ },
  { method: 'POST', re: /^\/api\/auth\/logout$/ },
  // attendance saves and approvals follow the sheet rules row by row (shared/attendanceSheets.ts): a manager who
  // only views the tab still fills their own management row, so the check lives in the handler
  { method: 'PUT', re: /^\/api\/attendance$/ },
  { method: 'POST', re: /^\/api\/attendance\/(approve|review)$/ },
  // everyone manages the Face ID devices on their own account
  { method: 'POST', re: /^\/api\/passkeys\/(register-options|register)$/ },
  { method: 'DELETE', re: /^\/api\/passkeys\/[^/]+$/ },
];

export function ruleFor(method: string, path: string) {
  return WRITE_RULES.find((r) => r.method === method && r.re.test(path));
}

export function isOpenWrite(method: string, path: string) {
  return OPEN_WRITES.some((r) => r.method === method && r.re.test(path));
}
