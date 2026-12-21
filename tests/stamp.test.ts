import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { STRIP, stampPdf, stampText } from '../src/worker/stamp';

/** An A4 page whose own footer sits on the bottom edge, as the SOPs' green footer does. */
async function sop(rotate = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawRectangle({ x: 0, y: 0, width: 595, height: 50 });
  page.drawText('Doc No: NESR-8000-SOP-02', { x: 20, y: 5, size: 9, font });
  if (rotate) page.setRotation(degrees(rotate));
  return doc.save();
}
const text = stampText({ docNo: 'NESR-8000-SOP-02', revision: 4, by: 'Test User (NESR-90003)', date: '2026-12-21', copy: 'COPY-TEST0001', status: 'approved' });

describe('download stamp', () => {
  it('adds a strip below the page instead of covering its footer', async () => {
    const out = await PDFDocument.load((await stampPdf(await sop(), text, false))!);
    const page = out.getPage(0);
    expect(page.getMediaBox()).toEqual({ x: 0, y: -STRIP, width: 595, height: 842 + STRIP });
    expect(page.getCropBox()).toEqual({ x: 0, y: -STRIP, width: 595, height: 842 + STRIP });
  });

  it('puts the strip on the side that shows at the bottom of a turned page', async () => {
    const r90 = (await PDFDocument.load((await stampPdf(await sop(90), text, false))!)).getPage(0);
    expect(r90.getCropBox()).toEqual({ x: 0, y: 0, width: 595 + STRIP, height: 842 });
    const r270 = (await PDFDocument.load((await stampPdf(await sop(270), text, true))!)).getPage(0);
    expect(r270.getCropBox()).toEqual({ x: -STRIP, y: 0, width: 595 + STRIP, height: 842 });
    const r180 = (await PDFDocument.load((await stampPdf(await sop(180), text, false))!)).getPage(0);
    expect(r180.getCropBox()).toEqual({ x: 0, y: 0, width: 595, height: 842 + STRIP });
  });

  it('serves a damaged PDF as it is', async () => {
    expect(await stampPdf(new Uint8Array([1, 2, 3]), text, false)).toBeNull();
  });
});
