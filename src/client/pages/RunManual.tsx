import { ArrowLeft, FileDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import manual from '../manuals/deployment-simulation.html?raw';
import { saveFile } from '../api';
import { Button, PageTitle } from '../components/ui';

const BASE = '/utilities/deployment-simulation';
const btnLink = 'inline-flex h-(--layout-control-sm) items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-semibold hover:bg-surface-3';

/**
 * The manual's page for the frame: the app's light or dark theme on it, and without its viewport line,
 * which on a phone would lay it out at the phone's width, wider than the frame.
 */
export function forApp(html: string, theme: string | undefined) {
  const page = html.replace(/<meta name="viewport"[^>]*>\n?/, '');
  return theme === 'dark' || theme === 'light' ? page.replace('<html lang="en">', `<html lang="en" data-theme="${theme}">`) : page;
}

/** The Deployment Simulation manual (6z.91): how to use it and every calculation, inside the app. */
export function RunManual() {
  const doc = useMemo(() => forApp(manual, document.documentElement.dataset.theme), []);
  return (
    <section aria-labelledby="rm-title">
      <PageTitle aside={<>
        <Link to={BASE} className={btnLink}><ArrowLeft aria-hidden className="size-4" />Simulations</Link>
        <Button size="sm" onClick={() => saveFile('deployment-simulation-manual.html', manual, 'text/html')}><FileDown aria-hidden className="size-3.5" />Save a copy</Button>
      </>}><span id="rm-title">Deployment Simulation manual</span></PageTitle>
      {/* the page is our own bundled file; the same origin lets a phone lay it out at the frame's width */}
      <iframe title="Deployment Simulation manual" srcDoc={doc} sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox"
        className="block h-[calc(100dvh-10rem)] min-h-[28rem] w-full rounded-lg border border-border" />
    </section>
  );
}

/** The Unit utilization manual (6z.94): every figure and counting rule of Equipment → Utilization, inside the app. */
export function UtilizationManual() {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => { void import('../manuals/unit-utilization.html?raw').then((m) => setHtml(m.default)); }, []);
  const doc = useMemo(() => (html ? forApp(html, document.documentElement.dataset.theme) : null), [html]);
  return (
    <section aria-labelledby="um-title">
      <PageTitle aside={<>
        <Link to="/quality/utilization" className={btnLink}><ArrowLeft aria-hidden className="size-4" />Utilization</Link>
        <Button size="sm" disabled={!html} onClick={() => html && saveFile('unit-utilization-manual.html', html, 'text/html')}><FileDown aria-hidden className="size-3.5" />Save a copy</Button>
      </>}><span id="um-title">Unit utilization manual</span></PageTitle>
      {doc && <iframe title="Unit utilization manual" srcDoc={doc} sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox"
        className="block h-[calc(100dvh-10rem)] min-h-[28rem] w-full rounded-lg border border-border" />}
    </section>
  );
}
