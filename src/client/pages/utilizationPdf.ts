import { utilBand } from '../../shared/stats';
import { utilMonthLabel, type FleetUtil } from '../../shared/utilization';

// The Unit utilization report as a PDF (A4 landscape): the six figures, the unit × month heatmap with its day
// totals, and how the numbers are worked out. pdf-lib is loaded only when a report is made.

const clean = (s: unknown) => String(s ?? '').replace(/−/g, '-').replace(/÷/g, '/').replace(/—/g, '-').split('').filter((c) => c.charCodeAt(0) < 256).join('');
const pad = (n: number) => String(n).padStart(2, '0');

export async function buildUtilizationPdf(fleet: FleetUtil, scope: string, made: Date): Promise<Uint8Array<ArrayBuffer>> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle('Unit utilization'); doc.setCreator('SLK Operations Hub');
  const W = 841.89, H = 595.28, M = 30;
  const ink = rgb(0.1, 0.12, 0.15), muted = rgb(0.42, 0.46, 0.51), line = rgb(0.84, 0.86, 0.88), band = rgb(0.22, 0.34, 0.14), white = rgb(1, 1, 1);
  const FILL = { high: rgb(0.78, 0.92, 0.8), mid: rgb(1, 0.93, 0.7), low: rgb(1, 0.83, 0.66), idle: rgb(0.98, 0.78, 0.78), none: rgb(0.95, 0.95, 0.96) };
  const green = rgb(0.13, 0.55, 0.27), amber = rgb(0.8, 0.55, 0.05), red = rgb(0.78, 0.16, 0.16);
  const stamp = `${made.getFullYear()}-${pad(made.getMonth() + 1)}-${pad(made.getDate())} ${pad(made.getHours())}:${pad(made.getMinutes())}`;
  let logo: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
  try { logo = await doc.embedPng(await (await fetch('/brand/nesr-white-320.png')).arrayBuffer()); } catch { /* no logo: the band still prints */ }

  let page = doc.addPage([W, H]);
  let y = 0;
  type F = typeof font;
  const text = (s: unknown, x: number, yy: number, o: { size?: number; f?: F; color?: ReturnType<typeof rgb>; align?: 'left' | 'right' | 'center'; w?: number } = {}) => {
    const size = o.size ?? 8, f = o.f ?? font, t = clean(s), tw = f.widthOfTextAtSize(t, size);
    const dx = o.align === 'right' ? (o.w ?? 0) - tw : o.align === 'center' ? ((o.w ?? 0) - tw) / 2 : 0;
    page.drawText(t, { x: x + dx, y: yy, size, font: f, color: o.color ?? ink });
  };
  const head = () => {
    page.drawRectangle({ x: 0, y: H - 46, width: W, height: 46, color: band });
    if (logo) { const h = 20, w = (logo.width / logo.height) * h; page.drawImage(logo, { x: W - M - w, y: H - 33, width: w, height: h }); }
    text('Unit utilization', M, H - 24, { size: 15, f: bold, color: white });
    text(`NESR Slickline | SLK Operations Hub | ${scope} | made ${stamp}`, M, H - 38, { size: 8, color: white });
    y = H - 64;
  };
  head();

  // the six figures
  const t = fleet.totals;
  const tiles: [string, string, string][] = [
    ['Fleet utilization', t.pct == null ? '-' : `${t.pct}%`, 'all units and months'],
    ['Avg (per unit-month)', t.avgCell == null ? '-' : `${t.avgCell}%`, 'average of the cells'],
    ['Jobs (units)', String(t.jobs), 'jobs with a unit only'],
    ['Op. hours', `${t.opHours.toLocaleString('en-US')} h`, 'total unit hours'],
    ['Best unit', t.best?.unit ?? '-', t.best ? `${t.best.pct}% avg` : ''],
    ['Lowest unit', t.lowest?.unit ?? '-', t.lowest ? `${t.lowest.pct}% avg` : ''],
  ];
  const tw = (W - 2 * M - 5 * 8) / 6;
  tiles.forEach(([l, v, n], i) => {
    const x = M + i * (tw + 8);
    page.drawRectangle({ x, y: y - 44, width: tw, height: 44, borderColor: line, borderWidth: 0.8 });
    text(l.toUpperCase(), x + 7, y - 12, { size: 6.5, color: muted, f: bold });
    text(v, x + 7, y - 29, { size: 14, f: bold });
    text(n, x + 7, y - 39, { size: 6.5, color: muted });
  });
  y -= 60;

  // the heatmap, twelve months to a block so long periods wrap
  const PER = 12, unitW = 62, tailW = [34, 46, 112], rowH = 15;
  for (let b = 0; b < Math.max(1, Math.ceil(fleet.months.length / PER)); b++) {
    const idx = fleet.months.map((_, i) => i).slice(b * PER, (b + 1) * PER);
    const last = b === Math.ceil(fleet.months.length / PER) - 1 || !fleet.months.length;
    const colW = (W - 2 * M - unitW - (last ? tailW[0] + tailW[1] + tailW[2] : 0)) / Math.max(idx.length, last ? 1 : PER);
    const header = () => {
      text('UNIT', M + 3, y - 10, { size: 6.5, f: bold, color: muted });
      idx.forEach((mi, k) => text(utilMonthLabel(fleet.months[mi]).toUpperCase(), M + unitW + k * colW, y - 10, { size: 6.5, f: bold, color: muted, align: 'center', w: colW }));
      if (last) {
        let x = M + unitW + idx.length * colW;
        text('JOBS', x, y - 10, { size: 6.5, f: bold, color: muted, align: 'right', w: tailW[0] - 4 }); x += tailW[0];
        text('AVG UTIL %', x, y - 10, { size: 6.5, f: bold, color: muted, align: 'right', w: tailW[1] - 4 }); x += tailW[1];
        text('WORKING / FIELD SB / SHOP SB', x + 6, y - 10, { size: 6.5, f: bold, color: muted });
      }
      y -= 14;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: line });
    };
    const room = (need: number) => { if (y - need < M + 14) { page = doc.addPage([W, H]); head(); header(); } };
    if (y - 14 - rowH * 3 < M + 14) { page = doc.addPage([W, H]); head(); }
    header();
    for (const r of fleet.rows) {
      room(rowH);
      text(r.unit, M + 3, y - 10.5, { size: 8, f: bold });
      idx.forEach((mi, k) => {
        const c = r.cells[mi];
        page.drawRectangle({ x: M + unitW + k * colW + 1, y: y - rowH + 1.5, width: colW - 2, height: rowH - 3, color: FILL[utilBand(c.pct)] });
        text(c.pct == null ? '-' : `${c.pct}%`, M + unitW + k * colW, y - 10.5, { size: 7.5, align: 'center', w: colW, color: c.pct == null ? muted : ink });
      });
      if (last) {
        let x = M + unitW + idx.length * colW;
        text(r.jobs, x, y - 10.5, { size: 8, align: 'right', w: tailW[0] - 4 }); x += tailW[0];
        text(r.pct == null ? '-' : `${r.pct}%`, x, y - 10.5, { size: 8, f: bold, align: 'right', w: tailW[1] - 4 }); x += tailW[1] + 6;
        text(`${r.working}d / ${r.fieldStandby}d / ${r.shopStandby}d`, x, y - 8.5, { size: 7 });
        const bw = tailW[2] - 12;
        let bx = x;
        for (const [n, col] of [[r.working, green], [r.fieldStandby, amber], [r.shopStandby, red]] as const) {
          const w = r.available ? (n / r.available) * bw : 0;
          if (w > 0) page.drawRectangle({ x: bx, y: y - 13, width: w, height: 2, color: col });
          bx += w;
        }
      }
      y -= rowH;
    }
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: line });
    const foot = (label: string, vals: (string | number)[], end: string, color = ink, f: F = font) => {
      room(12);
      text(label, M + 3, y - 9, { size: 7.5, f: bold });
      idx.forEach((mi, k) => text(vals[mi], M + unitW + k * colW, y - 9, { size: 7.5, align: 'center', w: colW, color, f }));
      if (last) text(end, M + unitW + idx.length * colW + 6, y - 9, { size: 7.5, f: bold });
      y -= 12;
    };
    const mt = fleet.monthTotals;
    foot('Average', mt.map((m) => (m.pct == null ? '-' : `${m.pct}%`)), `${t.pct ?? '-'}% fleet`, ink, bold);
    foot('Total jobs', mt.map((m) => m.jobs), `${t.jobs} total`);
    foot('Working days', mt.map((m) => (m.working ? `${m.working}d` : '-')), `${t.working}d total`, green);
    foot('Standby, field', mt.map((m) => (m.fieldStandby ? `${m.fieldStandby}d` : '-')), `${t.fieldStandby}d total`, amber);
    foot('Standby, shop', mt.map((m) => (m.shopStandby ? `${m.shopStandby}d` : '-')), `${t.shopStandby}d total`, red);
    y -= 10;
  }

  // how it is worked out
  const notes = [
    'Working (W): one day before arrival on site (or the job start) to two days after the job end. Overlapping jobs count a day once.',
    'Standby on field (F): Backup on location days that are not working days. Standby in shop (S): every other available day.',
    'Not available: maintenance, loan, transferred and junk days, and the months before a unit\'s first activity, are left out.',
    'Utilization % = (W + F) / (W + F + S). A job is counted once, in the month of its end date. Canceled jobs are not counted.',
    'Colours: 75% and over green, 50 to 75% yellow, 25 to 49% orange, under 25% red.',
    ...(fleet.notStarted.length ? [`Left out, with no job and no status event yet: ${fleet.notStarted.join(', ')}.`] : []),
  ];
  if (y - 14 - notes.length * 10 < M + 14) { page = doc.addPage([W, H]); head(); }
  text('HOW THESE NUMBERS ARE CALCULATED', M, y - 8, { size: 7, f: bold, color: muted });
  y -= 12;
  for (const n of notes) { text(n, M, y - 8, { size: 7.5, color: muted }); y -= 10; }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    text(`SLK Operations Hub | Unit utilization | ${stamp}`, M, 16, { size: 7, color: muted });
    text(`Page ${i + 1} of ${pages.length}`, W - M - 80, 16, { size: 7, color: muted, align: 'right', w: 80 });
  });
  const bytes = await doc.save();
  return new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}
