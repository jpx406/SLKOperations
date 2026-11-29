// CDP records on the server (6z.77): who may read them, and what a change or a review may hold. Pure.
import { CDP_RATINGS, CDP_REVIEW_TYPES } from './cdpBooklet';

/** The Competency roles that see everyone's CDP file and enter what promotion depends on, with SLK Ops admins. A fixed
 *  list: the role definitions sit in the shared dataset, which many people can edit. */
export const CDP_APPROVER_ROLES: readonly string[] = ['Super Admin', 'Admin', 'Manager'];

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const PARTS = ['values', 'inHouseDone', 'targets', 'exemptions'] as const;
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
export const isEmpId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/.test(v);

/** A change to someone's CDP record, as a JSON merge patch: null removes a key. */
export function checkCdpPatch(b: unknown, by: string): { error: string } | { patch: Record<string, Json> } {
  if (!isObj(b)) return { error: 'Nothing to change' };
  const patch: Record<string, Json> = {};
  for (const part of PARTS) {
    const src = b[part];
    if (src === undefined) continue;
    if (!isObj(src) || Object.keys(src).length > 50) return { error: 'The change could not be read' };
    const out: Json = {};
    for (const [k, v] of Object.entries(src)) {
      if (!k || k.length > 140 || k === '__proto__') return { error: 'The change could not be read' };
      if (v === null) { out[k] = null; continue; }
      if (part === 'values') {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000) return { error: 'A promotion value is a number from 0' };
        out[k] = v;
      } else if (part === 'exemptions') {
        const e = isObj(v) ? { by: text(v.by, 80), date: text(v.date, 10), reason: text(v.reason, 300), enteredBy: by } : null;
        if (!e || !e.by || !e.reason || !isDay(e.date)) return { error: 'An exemption needs who approved it, the date and the reason' };
        out[k] = e;
      } else {
        if (v !== true) return { error: 'The change could not be read' };
        out[k] = true;
      }
    }
    if (Object.keys(out).length) patch[part] = out;
  }
  return Object.keys(patch).length ? { patch } : { error: 'Nothing to change' };
}

export interface CdpReviewInput { empId: string; date: string; type: string; reviewer: string | null; rating: string | null; strengths: string | null; gaps: string | null; actions: string | null }
/** A review as entered. Without the approve right a person only adds a self-evaluation, of themself; nobody reviews
 *  themself any other way. */
export function checkCdpReview(b: unknown, me: { approve: boolean; ownId: string; name: string; today: string }): { error: string; status?: 403 } | { review: CdpReviewInput } {
  if (!isObj(b)) return { error: 'Nothing to save' };
  const type = text(b.type, 30), date = text(b.date, 10), rating = text(b.rating, 1), empId = text(b.empId, 40);
  if (!(CDP_REVIEW_TYPES as readonly string[]).includes(type)) return { error: 'Pick the type of review' };
  if (!isEmpId(empId)) return { error: 'Pick the employee' };
  const own = empId.toLowerCase() === me.ownId.toLowerCase();
  if (!me.approve && (!own || type !== 'Self-evaluation')) return { error: 'You can add your own self-evaluation only', status: 403 };
  if (own && type !== 'Self-evaluation') return { error: 'Someone else has to review you. You can add a self-evaluation', status: 403 };
  if (!own && type === 'Self-evaluation') return { error: 'A self-evaluation is entered by the person themself', status: 403 };
  if (!isDay(date)) return { error: 'Set the review date' };
  if (date > me.today) return { error: 'The review date is in the future' };
  if (rating && !(CDP_RATINGS as readonly string[]).includes(rating)) return { error: 'The rating is A to E' };
  if (type === 'Year-end appraisal' && !rating) return { error: 'A year-end appraisal needs a rating' };
  const reviewer = own ? me.name : text(b.reviewer, 80);
  return { review: { empId, date, type, reviewer: reviewer || null, rating: rating || null, strengths: text(b.strengths, 1000) || null, gaps: text(b.gaps, 1000) || null, actions: text(b.actions, 1000) || null } };
}
