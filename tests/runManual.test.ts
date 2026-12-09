import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOT_VALIDATED } from '../src/shared/runPredictor/reportParts';

const manual = readFileSync('src/client/manuals/deployment-simulation.html', 'utf8');
const status = readFileSync('src/shared/runPredictor/runStatus.ts', 'utf8');

/** The codes the manual names, with ranges such as T1–T3 read out. */
function manualCodes() {
  const found = new Set<string>();
  for (const m of manual.matchAll(/\b([A-Z]{1,2})(\d+)(?:–\1?(\d+))?\b/g)) {
    const from = Number(m[2]), to = m[3] ? Number(m[3]) : from;
    for (let i = from; i <= to; i++) found.add(`${m[1]}${i}`);
  }
  return found;
}

describe('the Deployment Simulation manual (6z.91)', () => {
  it('explains every check code the app gives', () => {
    const codes = new Set([...status.matchAll(/'([A-Z]{1,2}\d{1,2})'/g)].map((m) => m[1]!));
    expect(codes.size).toBeGreaterThan(15);
    const named = manualCodes();
    expect([...codes].filter((c) => !named.has(c))).toEqual([]);
  });
  it('carries the planning aid words and the right name', () => {
    expect(manual).toContain('Calculation performed and correlated to standard models');
    expect(NOT_VALIDATED).toContain('correlated to standard models');
    expect(manual).not.toMatch(/Run Predictor|[Pp]rediction|four Cerberus reports/);
  });
  it('moves its section links itself, since a plain #link in the app frame would load another page (6z.92)', () => {
    const links = [...manual.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(10);
    expect(links.filter((id) => !manual.includes(`id="${id}"`))).toEqual([]);
    expect(manual).toMatch(/closest\('a\[href\^="#"\]'\)[\s\S]*preventDefault\(\)[\s\S]*window\.scrollTo/);
  });
  it('is one page with its own title, with the worked example readings', () => {
    expect(manual.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(manual).toContain('<title>Deployment Simulation Manual</title>');
    expect(manual).toContain('<html lang="en">');   // RunManual puts the theme here
    expect(manual).toMatch(/<b>198 lb<\/b>[\s\S]*<b>454 lb<\/b>/);
  });
});
