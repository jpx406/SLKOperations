import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// D1 traps recorded in WIREGUARD's handover note: a semicolon inside a SQL comment splits the statement,
// window functions and long UNION ALL chains are refused. Checked here so they never reach a deploy.
const files = ['replica/migrations/0001_init.sql', 'replica/migrations/0002_seed.sql', 'replica/migrations/0003_attendance_codes.sql', 'replica/migrations/0004_wg_raw_rows.sql', 'replica/migrations/0005_signatures.sql', 'replica/migrations/0006_jra_form_details.sql', 'replica/migrations/0007_attachments.sql', 'replica/migrations/0008_unit_event_detail.sql', 'replica/migrations/0009_passkeys_wg_users.sql', 'replica/migrations/0010_attendance_sheets.sql', 'replica/migrations/0011_attendance_role_sheets.sql', 'replica/migrations/0012_roles_and_approval_rules.sql', 'replica/migrations/0013_attendance_categories.sql', 'replica/migrations/0014_accounts_crew_forms.sql', 'replica/migrations/0015_job_package.sql', 'replica/migrations/0016_audit_trail.sql', 'replica/migrations/0017_sales_sheets.sql', 'replica/migrations/0018_company_km_manhours.sql', 'replica/migrations/0019_rig_up_diagrams.sql', 'replica/migrations/0020_diagram_samples.sql', 'replica/migrations/0021_diagram_rev2.sql', 'replica/migrations/0022_knowledge_sections.sql', 'replica/migrations/0023_knowledge_control.sql', 'replica/migrations/0024_knowledge_forms_swi.sql', 'replica/migrations/0025_knowledge_digests.sql', 'replica/migrations/0026_knowledge_company_copies.sql', 'replica/migrations/0027_module_access.sql', 'replica/migrations/0028_competency_storage.sql', 'replica/migrations/0029_competency_users.sql', 'replica/migrations/0030_user_modules.sql', 'replica/migrations/0031_career_development.sql', 'replica/migrations/0032_winch_checks.sql', 'replica/migrations/0033_utilities.sql', 'replica/migrations/0034_well_depths.sql', 'replica/migrations/0035_job_logs.sql', 'replica/migrations/0036_equipment_and_log_options.sql', 'replica/migrations/0037_job_risk_profile.sql', 'replica/migrations/0038_opportunities.sql', 'replica/migrations/0039_lessons.sql', 'replica/migrations/0040_lesson_templates.sql', 'replica/migrations/0041_audit_fixes.sql', 'replica/migrations/0042_competency_people.sql', 'replica/migrations/0043_cdp_track.sql', 'replica/migrations/0044_cdp_records.sql', 'replica/migrations/0045_run_predictor.sql', 'replica/migrations/0046_run_defaults.sql', 'replica/migrations/0047_run_learned.sql'];

describe('migrations stay inside D1 limits', () => {
  for (const f of files) {
    const sql = readFileSync(f, 'utf8');
    it(`${f}: no semicolon inside a comment`, () => {
      const bad = sql.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => /--[^\n]*;/.test(l)).map(([n]) => n);
      expect(bad).toEqual([]);
    });
    it(`${f}: no window functions`, () => {
      expect(/\bOVER\s*\(/i.test(sql)).toBe(false);
    });
    it(`${f}: at most one UNION ALL per statement`, () => {
      for (const stmt of sql.split(';')) expect((stmt.match(/UNION ALL/gi) ?? []).length).toBeLessThanOrEqual(1);
    });
  }
});
