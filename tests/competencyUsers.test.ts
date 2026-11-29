import { describe, expect, it } from 'vitest';
import { COMPETENCY_SHEET_HEADER, DEFAULT_COMPETENCY_ROLES, cdpStepForGrade, checkProfile, defaultProfile, gradeForCdpStep, planImport, profileRowsFromSheet, rolesFromDataset, sheetDate } from '../src/shared/competencyUsers';
import { workbook } from '../src/shared/xlsx';
import { sheetRows } from '../src/client/competency/sheet';
import { MENU_LABELS, NAV } from '../src/shared/menus';
import { readAllowed, ruleFor } from '../src/worker/permissions';
import { _slk } from '../src/client/competency/App.jsx';

// 6z.35: Competency users set in SLK Ops Users & Roles, and the new menus

describe('Competency profiles', () => {
  const roles = rolesFromDataset(null);
  it('takes a Competency role from the roles in use, and says whether it changes data', () => {
    expect(checkProfile({ role: 'Manager', grade: 9, position: 'Slickline Supervisor' }, roles)).toMatchObject({ value: { role: 'Manager', can_edit: 1, grade: 9, segment: 'SLK', status: 'Active' } });
    expect(checkProfile({ role: 'Viewer' }, roles)).toMatchObject({ value: { can_edit: 0, employee_id: null, grade: null } });
    expect(checkProfile({ role: 'Boss' }, roles)).toHaveProperty('error');
    expect(checkProfile({ role: 'Admin', grade: 15 }, roles)).toEqual({ error: 'The grade is 6 to 12' });
    expect(checkProfile({ role: 'Admin', position: 'Engineer 1' }, roles)).toEqual({ error: 'Pick a position from the list' });
    expect(checkProfile({ role: 'Admin', hire_date: '1/2/2020' }, roles)).toEqual({ error: 'The hire date must be a date' });
  });

  it('reads the roles from the Competency dataset, with the defaults when there is none', () => {
    expect(rolesFromDataset(null).map((r) => r.name)).toEqual(DEFAULT_COMPETENCY_ROLES.map((r) => r.name));
    expect(rolesFromDataset(JSON.stringify({ roleDefs: [{ name: 'Auditor', edit: false }, { name: 'Lead', edit: true }] }))).toEqual([{ name: 'Auditor', edit: false }, { name: 'Lead', edit: true }]);
    expect(rolesFromDataset('not json')).toHaveLength(6);
  });

  it('Users & Roles writes them; Competency and Users & Roles read them; anyone reads their own', () => {
    expect(ruleFor('PUT', '/api/competency/users/NESR-1')).toMatchObject({ menu: 'users', action: 'edit' });
    expect(ruleFor('DELETE', '/api/competency/users/NESR-1')).toMatchObject({ menu: 'users', action: 'edit' });
    expect(readAllowed('/api/competency/users', { competency: { view: true, edit: false, delete: false } })).toBe(true);
    expect(readAllowed('/api/competency/users', { users: { view: true, edit: true, delete: false } })).toBe(true);
    expect(readAllowed('/api/competency/users', { jobs: { view: true, edit: true, delete: false } })).toBe(false);
    expect(readAllowed('/api/competency/me', {})).toBe(true);
  });

  it('the profiles from Users & Roles win over the Competency register, and add who is missing', () => {
    const state = { employees: [{ id: 'NESR-1', name: 'One', role: 'Operator', grade: '', position: 'Operator', status: 'Active' }] };
    const people = [
      { username: 'NESR-1', employee_id: null, role: 'Admin', grade: 9, position: 'Slickline Supervisor', segment: 'SLK', location: 'DMM', hire_date: '2019-09-01', mentor: null, status: 'Active', name: 'One', email: null, country: 'Saudi Arabia' },
      { username: 'NESR-2', employee_id: 'EMP-2', role: 'Operator', grade: 7, position: 'Assistant Operator', segment: 'SLK', location: null, hire_date: null, mentor: 'NESR-1', status: 'Active', name: 'Two', email: 'two@x', country: 'Bahrain', step: 'Step 2 (AO > OP)' },
    ];
    const out = _slk.syncSlkPeople(state, people);
    expect(out.employees[0]).toMatchObject({ id: 'NESR-1', role: 'Admin', grade: 9, position: 'Slickline Supervisor', location: 'DMM', hire: '2019-09-01' });
    expect(out.employees[1]).toMatchObject({ id: 'EMP-2', name: 'Two', country: 'Bahrain', role: 'Operator', grade: 7, position: 'Assistant Operator', mentor: 'NESR-1', step: 'Step 2 (AO > OP)', email: 'two@x' });
    // nothing to change: the same object, so the module does not save again
    expect(_slk.syncSlkPeople(out, people)).toBe(out);
  });

  it('before the register is adopted a blank keeps the register value; after, Users & Roles owns every field (6z.75)', () => {
    const state = { employees: [{ id: 'NESR-1', name: 'One', role: 'Viewer', grade: 8, position: 'Slickline Operator', step: 'Step 3 (OP > SV)', stepStart: '2025-01-01', location: 'DMM', status: 'Active', cdp: { dept: 'SLK' } }] };
    const blank = [{ username: 'NESR-1', employee_id: null, role: 'Viewer', grade: null, position: null, segment: 'SLK', location: null, hire_date: null, mentor: null, status: 'Active', name: 'One', email: null, country: 'KSA', step: '', step_start: null, notes: null }];
    const before = _slk.syncSlkPeople(state, blank, false);
    expect(before.employees[0]).toMatchObject({ grade: 8, step: 'Step 3 (OP > SV)', stepStart: '2025-01-01', location: 'DMM' });
    const after = _slk.syncSlkPeople(state, blank, true);
    expect(after.employees[0]).toMatchObject({ grade: '', step: '', stepStart: '', location: '', position: '', name: 'One', cdp: { dept: 'SLK' } });
    const g9 = [{ ...blank[0], grade: 9, step: 'Step 4 (SV > SSV)', step_start: '2026-02-01' }];
    expect(_slk.syncSlkPeople(state, g9, true).employees[0]).toMatchObject({ grade: 9, step: 'Step 4 (SV > SSV)', stepStart: '2026-02-01' });
  });
});

describe('the grade sets the CDP path (6z.75)', () => {
  it('G6 to G9 are steps 1 to 4, G10 and above Management Development, no grade no path', () => {
    expect([6, 7, 8, 9, 10, 12].map(cdpStepForGrade)).toEqual(['Step 1 (T > AO)', 'Step 2 (AO > OP)', 'Step 3 (OP > SV)', 'Step 4 (SV > SSV)', 'Management Development', 'Management Development']);
    expect(cdpStepForGrade(null)).toBe('');
    expect(gradeForCdpStep('Step 2 (AO > OP)')).toBe(7);
    expect(gradeForCdpStep('Management Development')).toBe(10);
    expect(gradeForCdpStep('')).toBeNull();
  });

  it('keeps the CDP step start and notes, and checks the date', () => {
    const roles = rolesFromDataset(null);
    expect(checkProfile({ role: 'Viewer', step_start: '2026-01-05', notes: ' New hire ' }, roles)).toMatchObject({ value: { step_start: '2026-01-05', notes: 'New hire' } });
    expect(checkProfile({ role: 'Viewer', step_start: 'soon' }, roles)).toEqual({ error: 'The CDP step start must be a date' });
    expect(defaultProfile('NESR-9', false)).toMatchObject({ role: 'Viewer', can_edit: 0, status: 'Inactive', grade: null });
  });
});

describe('menus (6z.35)', () => {
  it('Knowledge Hub then Competency under Service Quality, Attendance in Bonus, the inventories and wires in Equipment', () => {
    // 6z.40: Career Development, its own menu below Competency
    // 6z.43: Q-Incidents and the Incidents Dashboard under Service Quality, the Assets Inventory in Maintenance
    // 6z.44: the SLK Activity Dashboard first, Equipment after Service Quality, the Assets Inventory inside Equipment
    expect(NAV.map((g) => g.label)).toEqual(['SLK Activity Dashboard', 'Operation', 'Service Quality', 'Utilities', 'Equipment', 'Knowledge Hub', 'Competency', 'Career Development', 'Bonus', 'Administration']);
    expect(NAV.find((g) => g.label === 'Operation')!.pages.map((p) => p.label)).toEqual(['Schedule', 'Jobs', 'Job List', 'Job Risk Profile', 'Pre-Job Notes', 'Opportunities']);
    expect(NAV.find((g) => g.label === 'Service Quality')!.pages.map((p) => p.label)).toEqual(['Statistics', 'NPT Analysis', 'Q-Incidents', 'Incidents Dashboard']);
    expect(NAV.find((g) => g.label === 'Career Development')!.pages[0]).toMatchObject({ key: 'career_development', path: '/career' });
    expect(NAV.find((g) => g.label === 'Bonus')!.pages.map((p) => p.label)).toEqual(['Bonus Report', 'Bonus Analysis', 'Bonus Rules', 'Attendance']);
    expect(NAV.find((g) => g.label === 'Equipment')!.pages.map((p) => p.label)).toEqual(['Utilization', 'Wire KPIs', 'Hardware', 'Assets Inventory', 'Wires', 'Reconciliation']);
    // out of the menu but still named in Users & Roles
    expect(NAV.flatMap((g) => g.pages).some((p) => p.key === 'inventory_explosive' || p.key === 'inventory_mcr')).toBe(false);
    expect(MENU_LABELS.inventory_explosive).toBe('Explosive inventory');
    expect(MENU_LABELS.statistics).toBe('Statistics');
    expect(NAV.find((g) => g.label === 'Competency')!.pages[0].path).toBe('/competency');
    expect(NAV.find((g) => g.label === 'Service Quality')!.pages.some((p) => p.key === 'competency')).toBe(false);
  });
});

describe('Competency users from Excel (6z.36)', () => {
  const roles = rolesFromDataset(null);
  it('reads dates as Excel numbers or typed', () => {
    expect(sheetDate(43709)).toBe('2019-09-01');
    expect(sheetDate('2019-09-01')).toBe('2019-09-01');
    expect(sheetDate('1/9/2019')).toBe('2019-09-01');
    expect(sheetDate('')).toBe('');
  });

  it('reads a downloaded file back, columns by name, grade as G9 or 9', async () => {
    const bytes = workbook('Competency users', [...COMPETENCY_SHEET_HEADER], [
      ['NESR-1', 'One', 'Admin', '', 'Slickline Supervisor', 'G9', 'Step 4 (SV > SSV)', 'Field Specialist', '2025-02-01', 'SLK', 'DMM', 43709, '', 'Active', 'Assessor'],
      ['NESR-2', 'Two', 'Operator', 'EMP-2', 'Assistant Operator', 7, '', '', '', 'SLK', '', '', 'NESR-1', '', ''],
      [null, null, null, null, null, null, null, null, null, null, null, null, null, null],
    ]);
    const r = profileRowsFromSheet(await sheetRows(bytes));
    if ('error' in r) throw new Error(r.error);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ row: 2, id: 'NESR-1', values: { role: 'Admin', grade: 9, position: 'Slickline Supervisor', location: 'DMM', hire_date: '2019-09-01', status: 'Active', step_start: '2025-02-01', cdp_track: 'Field Specialist', notes: 'Assessor' } });
    expect(r.rows[1]).toMatchObject({ row: 3, id: 'NESR-2', values: { employee_id: 'EMP-2', grade: 7, mentor: 'NESR-1', status: 'Active' } });
    expect(profileRowsFromSheet([['Name', 'Role']])).toHaveProperty('error');
  });

  it('keeps the saved CDP track, step start and notes when the file has no such column', () => {
    const r = profileRowsFromSheet([['Employee ID', 'Competency role'], ['NESR-1', 'Operator']]);
    if ('error' in r) throw new Error(r.error);
    const saved = [{ username: 'NESR-1', employee_id: null, cdp_track: 'FS', step_start: '2025-02-01', notes: 'Kept' }];
    expect(planImport(r.rows, ['NESR-1'], saved, roles).update[0]!.value).toMatchObject({ cdp_track: 'FS', step_start: '2025-02-01', notes: 'Kept' });
    const cleared = profileRowsFromSheet([['Employee ID', 'Competency role', 'CDP track'], ['NESR-1', 'Operator', '']]);
    if ('error' in cleared) throw new Error(cleared.error);
    expect(planImport(cleared.rows, ['NESR-1'], saved, roles).update[0]!.value.cdp_track).toBeNull();
  });

  it('updates who is set up, adds the rest, never twice for one Employee ID', () => {
    const row = (n: number, id: string, role = 'Operator', extra = {}) => ({ row: n, id, values: { role, status: 'Active', segment: 'SLK', ...extra } });
    const plan = planImport([
      row(2, 'NESR-1', 'Admin'),           // set up already: update
      row(3, 'nesr-2'),                    // a SLK Ops user, any case: add
      row(4, 'NESR-2', 'Manager'),         // the same Employee ID again: left out
      row(5, 'EMP-3'),                     // matches someone's employee record: update that person
      row(6, 'NESR-9'),                    // not a SLK Ops user
      row(7, 'NESR-4', 'Boss'),            // a role that does not exist
      row(8, ''),                          // no ID
    ], ['NESR-1', 'NESR-2', 'NESR-3', 'NESR-4'], [{ username: 'NESR-1', employee_id: null }, { username: 'NESR-3', employee_id: 'EMP-3' }], roles);
    expect(plan.update.map((u) => [u.row, u.username, u.value.role])).toEqual([[2, 'NESR-1', 'Admin'], [5, 'NESR-3', 'Operator']]);
    expect(plan.add.map((u) => [u.row, u.username])).toEqual([[3, 'NESR-2']]);
    expect(plan.skip.map((x) => [x.row, x.reason.split(':')[0]])).toEqual([
      [4, 'Same Employee ID as an earlier row'], [6, 'Not a SLK Ops user'], [7, 'Pick one of the Competency roles'], [8, 'No Employee ID'],
    ]);
  });
});
