import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

// Download stamping, after Document Control: every page of a downloaded PDF gets a footer, on a strip added below
// the page so the document's own footer stays readable, naming the document,
// its revision, who downloaded it and when, and a copy number that is also written to the audit log, so a printed
// copy can be traced back to the download. A PDF that can't be opened (damaged, or locked with a password) is
// served as it is and the log says it was not stamped.

export function copyId(): string {
  return `COPY-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function stampText(p: { docNo: string; revision: number; by: string; date: string; copy: string; status: string }): string {
  const state = p.status === 'approved' ? 'Controlled copy' : `${p.status.toUpperCase()}, not approved`;
  return `${p.docNo} Rev ${p.revision}  ·  ${state}, uncontrolled when printed  ·  Downloaded ${p.date} by ${p.by}  ·  ${p.copy}`;
}

/** WinAnsi only: anything Helvetica can't draw becomes '?'. */
const ansi = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/·/g, '·').replace(/[^\x20-\x7e -ÿ]/g, '?');

/** Height of the strip added below each page for the footer, in points (about 6 mm). */
export const STRIP = 16;

export async function stampPdf(bytes: Uint8Array, text: string, draft: boolean): Promise<Uint8Array | null> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    return null;
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const line = ansi(text);
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const { width, height } = page.getSize();
    const label = `${line}  ·  Page ${i + 1} of ${pages.length}`;
    // The footer goes on a strip added below the page, so it never covers the document's own footer. The strip is on
    // the side that shows at the bottom when the page is turned (/Rotate), with the text the right way up.
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const crop = page.getCropBox(), media = page.getMediaBox();
    const across = rot === 90 || rot === 270 ? crop.height : crop.width;
    let size = 7;
    while (size > 4.5 && font.widthOfTextAtSize(label, size) > across - 40) size -= 0.5;
    const grow = (b: { x: number; y: number; width: number; height: number }) =>
      rot === 90 ? { ...b, width: b.width + STRIP }
        : rot === 180 ? { ...b, height: b.height + STRIP }
          : rot === 270 ? { ...b, x: b.x - STRIP, width: b.width + STRIP }
            : { ...b, y: b.y - STRIP, height: b.height + STRIP };
    const c = grow(crop), m = grow(media);
    // the media box must still hold the crop box
    const mx = Math.min(m.x, c.x), my = Math.min(m.y, c.y);
    page.setMediaBox(mx, my, Math.max(m.x + m.width, c.x + c.width) - mx, Math.max(m.y + m.height, c.y + c.height) - my);
    page.setCropBox(c.x, c.y, c.width, c.height);
    const strip = rot === 90 ? { x: crop.x + crop.width, y: crop.y, width: STRIP, height: crop.height }
      : rot === 180 ? { x: crop.x, y: crop.y + crop.height, width: crop.width, height: STRIP }
        : rot === 270 ? { x: crop.x - STRIP, y: crop.y, width: STRIP, height: crop.height }
          : { x: crop.x, y: crop.y - STRIP, width: crop.width, height: STRIP };
    const at = rot === 90 ? { x: crop.x + crop.width + STRIP - 5.5, y: crop.y + 20 }
      : rot === 180 ? { x: crop.x + crop.width - 20, y: crop.y + crop.height + STRIP - 5.5 }
        : rot === 270 ? { x: crop.x - STRIP + 5.5, y: crop.y + crop.height - 20 }
          : { x: crop.x + 20, y: crop.y - STRIP + 5.5 };
    page.drawRectangle({ ...strip, color: rgb(1, 1, 1) });
    page.drawText(label, { ...at, size, font, color: rgb(0.3, 0.3, 0.3), rotate: degrees(rot) });
    if (draft) {
      // a document that is not approved yet carries a diagonal mark across each page
      const mark = 'NOT APPROVED';
      const s = Math.min(width, height) / 9;
      page.drawText(mark, { x: media.x + width / 2 - bold.widthOfTextAtSize(mark, s) / 2.8, y: media.y + height / 2 - s, size: s, font: bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.18, rotate: degrees(35) });
    }
  });
  return doc.save({ useObjectStreams: false });
}
