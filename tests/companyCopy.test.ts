import { describe, expect, it } from 'vitest';
import { DEFAULT_COPY_SETTINGS, TALL_PICTURE, applyEdits, checkConversion, checkCopySettings, copyNumber, copyState, makeCompanyCopy, mayHaveCopies, printedFields } from '../src/shared/companyCopy';
import { zip } from '../src/shared/xlsx';
import { unzip } from '../src/shared/xlsxRead';
import { readAllowed, ruleFor } from '../src/worker/permissions';

const te = new TextEncoder(), td = new TextDecoder();
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const p = (...runs: string[]) => `<w:p>${runs.map((t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`).join('')}</w:p>`;
const pkg = (parts: Record<string, string | Uint8Array>) => zip(Object.entries(parts).map(([name, v]) => ({ name, data: typeof v === 'string' ? te.encode(v) : v })));
const types = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
const docRels = '<Relationships><Relationship Id="rId8" Type="x/header" Target="header1.xml"/><Relationship Id="rId9" Type="x/footer" Target="footer1.xml"/></Relationships>';
const sect = '<w:sectPr><w:headerReference w:type="default" r:id="rId8"/><w:footerReference w:type="default" r:id="rId9"/></w:sectPr>';

/** A small NESR SOP: cover table, body text, header and footer, in the NESR green. */
const nesrDocx = () => pkg({
  '[Content_Types].xml': types,
  'word/_rels/document.xml.rels': docRels,
  'word/document.xml': `<w:document ${W}><w:body>
    <w:tbl><w:tr><w:tc><w:tcPr><w:shd w:fill="024800"/></w:tcPr>${p('Document No:')}${p('NES', 'R-8000-SOP-', '11')}</w:tc>
    <w:tc>${p('Prepared By:')}${p('Juan Lopez (Service Delivery Manager)')}${p('Reviewed By:')}${p('Mustapha Aloui (Slickline Regional Manager)')}${p('Corporate Approval:')}${p('Hamza Qarooni (Corporate Quality)')}</w:tc></w:tr></w:tbl>
    ${p('The Job Design approved by Client and ', 'NESR', ' must assess the needs.')}
    ${p('Follow NESR-8000-SOP-04 for winch control and National Energy Services Reunited Corp. rules.')}
    ${p('Pressure test as per Aramco procedure.')}${sect}</w:body></w:document>`,
  'word/header1.xml': `<w:hdr ${W}>${p('Open and Close Otis SSD')}${p('Standard Operation Procedure (SOP)')}</w:hdr>`,
  'word/footer1.xml': `<w:ftr ${W}>${p('Doc No: NESR-8000-SOP-11')}${p('Revision:  01   Date:  30', 'th', ' December 2022')}</w:ftr>`,
});

/** A SAPESCO SOP used as the template: its own header with a logo, and its footer with its own number and date. */
const logo = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const sapTemplate = () => pkg({
  '[Content_Types].xml': types,
  'word/_rels/document.xml.rels': docRels,
  'word/document.xml': `<w:document ${W}><w:body>${p('Anything')}${sect}</w:body></w:document>`,
  'word/header1.xml': `<w:hdr ${W}><w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>${p('Gauge Cutter Runs')}${p('Standard Operation Procedure (SOP)')}</w:hdr>`,
  'word/_rels/header1.xml.rels': '<Relationships><Relationship Id="rId1" Type="x/image" Target="media/image1.png"/></Relationships>',
  'word/media/image1.png': logo,
  'word/footer1.xml': `<w:ftr ${W}><w:tbl><w:tr><w:tc><w:shd w:fill="EE0000"/>${p('Doc No: ', 'SA', 'P-8000-SOP-', '07')}${p('Revision:  0', '2  Date:  ', '30', 'th', ' December, 2025')}</w:tc></w:tr></w:tbl></w:ftr>`,
});

const text = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
const sap = { ...DEFAULT_COPY_SETTINGS.companies.SAPESCO, approvers: { prepared: 'Juan Lopez (Service Quality Manager)', reviewed: 'Chems Eddine Kiaza (Operations Manager)', segment: '', corporate: '' } };

describe('company copies of global NESR SOPs (6z.21)', () => {
  it('numbers copies after the NESR number', () => {
    expect(copyNumber('NESR-8000-SOP-11', 'SAP')).toBe('SAP-8000-SOP-11');
    expect(copyNumber('SOP-GL-NESR-004', 'GES')).toBe('SOP-GL-GES-004');
    expect(copyNumber('QAF14010', 'SAP')).toBe('SAP-QAF14010');
    expect(copyNumber(null, 'SAP')).toBeNull();
  });

  it('only global NESR SOPs and SWIs have copies', () => {
    expect(mayHaveCopies({ section: 'sop', country: 'Global', company: 'NESR' })).toBe(true);
    expect(mayHaveCopies({ section: 'swi', country: 'Global', company: 'NESR' })).toBe(true);
    expect(mayHaveCopies({ section: 'sop', country: 'Oman', company: 'NESR' })).toBe(false);
    expect(mayHaveCopies({ section: 'sop', country: 'Global', company: 'SAPESCO' })).toBe(false);
    expect(mayHaveCopies({ section: 'form', country: 'Global', company: 'NESR' })).toBe(false);
    expect(mayHaveCopies({ section: 'sop', country: 'Global', company: 'NESR', copy_of: 'x' })).toBe(false);
  });

  it('edits only the runs a change covers', () => {
    expect(applyEdits(['NES', 'R-8000'], [{ start: 0, end: 4, to: 'SAP' }])).toEqual(['SAP', '-8000']);
    expect(applyEdits(['Date: 30', 'th', ' December, 2025'], [{ start: 19, end: 25, to: ' 2022' }])).toEqual(['Date: 30', 'th', ' December 2022']);
    expect(applyEdits(['abc'], [{ start: 3, end: 3, to: 'd' }])).toEqual(['abcd']);
  });

  it('reads the number, revision and date a footer prints', () => {
    const f = `<w:ftr ${W}>${p('Doc No: NESR-8000-SOP-11')}${p('Revision:  01   Date:  30', 'th', ' December 2022')}</w:ftr>`;
    expect(printedFields([f])).toEqual({ docNo: 'NESR-8000-SOP-11', revision: '01', date: '30th December 2022' });
  });

  it('checks the settings an admin saves', () => {
    const ok = checkCopySettings({ nesrColours: ['#024800'], companies: { SAPESCO: { ...sap, colour: '#ee0000', words: [{ from: 'Aramco', to: 'Client' }, { from: '', to: 'x' }] } } });
    expect('value' in ok && ok.value.companies.SAPESCO.colour).toBe('EE0000');
    expect('value' in ok && ok.value.companies.SAPESCO.words).toEqual([{ from: 'Aramco', to: 'Client' }]);
    expect('value' in ok && ok.value.companies['Gulf Energy'].prefix).toBe('GES');
    expect(checkCopySettings({ companies: { SAPESCO: { ...sap, colour: 'red' } } })).toEqual({ error: 'SAPESCO: the colour is a six-digit hex code, like EE0000' });
    expect(checkCopySettings({ companies: { SAPESCO: { ...sap, prefix: '1-2' } } })).toHaveProperty('error');
  });

  it('makes the SAPESCO Word file from the NESR one and the SAPESCO template', async () => {
    const r = await makeCompanyCopy(nesrDocx(), sapTemplate(), { t: sap, nesrColours: ['024800'], copyNo: 'SAP-8000-SOP-11' });
    const out = await unzip(r.bytes, true);
    const doc = td.decode(out.get('word/document.xml'));
    const body = text(doc);
    expect(body).toContain('SAP-8000-SOP-11');
    expect(body).toContain('approved by Client and SAPESCO must');
    expect(body).toContain('Follow SAP-8000-SOP-04 for winch control and Sahara Petroleum Services rules.');
    expect(body).toContain('Juan Lopez (Service Quality Manager)');
    expect(body).toContain('Chems Eddine Kiaza (Operations Manager)');
    expect(body).toContain('Hamza Qarooni (Corporate Quality)'); // no corporate approver set: kept
    expect(body).toContain('as per Aramco procedure'); // client names stay
    expect(doc).toContain('w:fill="EE0000"');
    expect(doc).not.toContain('024800');
    // header and footer come from the template, with this document's title, number, revision and date
    const head = td.decode(out.get('word/header1.xml'));
    expect(text(head)).toContain('Open and Close Otis SSD');
    expect(text(head)).not.toContain('Gauge Cutter Runs');
    expect(head).toContain('r:embed="rId1"');
    expect(td.decode(out.get('word/_rels/header1.xml.rels'))).toContain('Target="media/brand_sap_image1.png"');
    expect(out.get('word/media/brand_sap_image1.png')).toEqual(logo);
    expect(td.decode(out.get('[Content_Types].xml'))).toContain('Extension="png"');
    const foot = td.decode(out.get('word/footer1.xml'));
    expect(text(foot)).toBe('Doc No: SAP-8000-SOP-11Revision:  01  Date:  30th December 2022');
    expect(foot).toContain('>th</w:t>'); // the raised "th" keeps its own run
    expect(r.leftovers).toEqual([]);
    expect(r.usedTemplate).toEqual(['header:default', 'footer:default']);
    expect(r.changes.map((c) => c.label)).toEqual(expect.arrayContaining(['NESR → SAPESCO', 'NESR numbers → SAP', 'Cover: Prepared By', 'Logo, header and footer from the template']));
  });

  it('lists what still says NESR and refuses files that are not Word', async () => {
    const t = { ...sap, name: 'NESR Partner' };
    const r = await makeCompanyCopy(nesrDocx(), sapTemplate(), { t, nesrColours: ['024800'], copyNo: 'SAP-8000-SOP-11' });
    expect(r.leftovers.some((s) => s.includes('NESR Partner'))).toBe(true);
    await expect(makeCompanyCopy(new Uint8Array([1, 2, 3]), sapTemplate(), { t: sap, nesrColours: [], copyNo: null })).rejects.toThrow('not a Word file');
  });

  it('says where a copy stands against its NESR source', () => {
    const src = { revision: 2, published_at: '2026-11-01' };
    expect(copyState({ revision: 1, open: { status: 'draft' } }, src)).toBe('draft');
    expect(copyState({ revision: 1, open: { status: 'review' } }, src)).toBe('review');
    expect(copyState({ revision: 1, published_at: null }, src)).toBe('draft');
    expect(copyState({ revision: 1, copy_of_revision: 1, published_at: 'x' }, src)).toBe('behind');
    expect(copyState({ revision: 2, copy_of_revision: 2, published_at: 'x' }, src)).toBe('current');
    expect(copyState({ revision: 1, copy_of_revision: 1, published_at: 'x' }, { revision: 2, published_at: null })).toBe('current');
  });

  it('lets editors make copies and admins set templates', () => {
    expect(ruleFor('POST', '/api/knowledge/d1/copies')).toMatchObject({ menu: 'knowledge_hub', action: 'edit' });
    expect(ruleFor('PUT', '/api/knowledge/settings/copies')).toMatchObject({ menu: 'knowledge_hub' });
    expect(ruleFor('POST', '/api/knowledge/settings/copies/SAPESCO/template')).toMatchObject({ menu: 'knowledge_hub' });
    // making a copy again (6z.96): editors ask, admins decide (checked in the route)
    expect(ruleFor('POST', '/api/knowledge/d1/copies/requests')).toMatchObject({ menu: 'knowledge_hub', action: 'edit' });
    expect(ruleFor('POST', '/api/knowledge/copy-requests/r1/approve')).toMatchObject({ menu: 'knowledge_hub', action: 'view' });
    expect(ruleFor('POST', '/api/knowledge/copy-requests/r1/refuse')).toMatchObject({ menu: 'knowledge_hub', action: 'view' });
    expect(readAllowed('/api/knowledge/copy-requests', { knowledge_hub: { view: true, edit: false, delete: false } })).toBe(true);
    expect(readAllowed('/api/knowledge/settings/copies/SAPESCO/template', { knowledge_hub: { view: true, edit: false, delete: false } })).toBe(true);
  });
});

describe('company copies keep titles, the table of contents and pictures', () => {
  const nesrLogo = new Uint8Array([137, 80, 78, 71, 9, 9, 9]);
  const flowchart = new Uint8Array([255, 216, 255, 1, 2, 3]);
  const pic = (id: string, descr = '') => `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture" descr="${descr}"/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Picture"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  const h = (style: string, ...runs: string[]) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs.map((t) => `<w:r><w:t>${t}</w:t></w:r>`).join('')}</w:p>`;
  const toc = (anchor: string, text: string, page: string) => `<w:p><w:pPr><w:pStyle w:val="TOC2"/></w:pPr><w:hyperlink w:anchor="${anchor}"><w:r><w:t>${text}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:instrText> PAGEREF ${anchor} \h </w:instrText></w:r><w:r><w:t>${page}</w:t></w:r></w:hyperlink></w:p>`;
  const styles = `<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/></w:style></w:styles>`;
  /** An SOP like NESR-8000-SOP-02: a table of contents, titles, and in 5.6 a flowchart (VML) that nearly fills the page. */
  const flow = '<w:p><w:r><w:pict><v:shape id="_x0000_i1031" type="#_x0000_t75" style="width:450pt;height:619.5pt"><v:imagedata r:id="rId20" o:title="SLk-contingencies"/></v:shape></w:pict></w:r></w:p>';
  const sop = () => pkg({
    '[Content_Types].xml': types,
    'word/_rels/document.xml.rels': '<Relationships><Relationship Id="rId8" Type="x/header" Target="header1.xml"/><Relationship Id="rId9" Type="x/footer" Target="footer1.xml"/>'
      + '<Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image5.jpeg"/>'
      + '<Relationship Id="rId21" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image6.png"/>'
      + '<Relationship Id="rId22" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image7.png"/></Relationships>',
    'word/document.xml': `<w:document ${W}><w:body>
      <w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \o "1-3" \h </w:instrText></w:r></w:p>
      ${toc('_Toc1', '5.5. Stuck tool string NESR', '21')}${toc('_Toc2', '5.6. Chasing wire out of the hole (no tool string attached)', '22')}
      <w:bookmarkStart w:id="1" w:name="_Toc1"/>${h('Heading2', 'Stuck tool string ', 'NESR')}<w:bookmarkEnd w:id="1"/>
      <w:bookmarkStart w:id="2" w:name="_Toc2"/>${h('Heading2', 'Chasing wire out of the hole (no tool string attached)')}<w:bookmarkEnd w:id="2"/>
      <w:p/>${flow}<w:p>${pic('rId21')}${pic('rId22', 'NESR logo')}</w:p>
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1267" w:header="0" w:footer="720"/><w:headerReference w:type="default" r:id="rId8"/><w:footerReference w:type="default" r:id="rId9"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': styles,
    'word/settings.xml': `<w:settings ${W}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:compat/><w:rsids/></w:settings>`,
    'word/media/image5.jpeg': flowchart,
    'word/media/image6.png': nesrLogo,
    'word/media/image7.png': new Uint8Array([137, 80, 78, 71, 7, 7]),
    'word/header1.xml': `<w:hdr ${W}>${p('Slickline Operations Contingency Plan')}</w:hdr>`,
    'word/footer1.xml': `<w:ftr ${W}><w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>${p('Doc No: NESR-8000-SOP-02')}</w:ftr>`,
    'word/_rels/footer1.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>',
    'word/media/image1.png': nesrLogo,
  });

  it('keeps the flowchart and the NESR logo, fits the flowchart under its title, and keeps the table of contents', async () => {
    const r = await makeCompanyCopy(sop(), sapTemplate(), { t: sap, nesrColours: ['024800'], copyNo: 'SAP-8000-SOP-02' });
    expect(r.problems).toEqual([]);
    const out = await unzip(r.bytes, true);
    const rels = td.decode(out.get('word/_rels/document.xml.rels'));
    // pictures, the NESR logo among them, stay as they are (the owner keeps the logo on flowcharts for now)
    expect(rels).toContain('Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image5.jpeg"');
    expect(rels).toContain('Target="media/image6.png"');
    expect(rels).toContain('Target="media/image7.png"');
    expect(out.get('word/media/image5.jpeg')).toEqual(flowchart);
    const doc = td.decode(out.get('word/document.xml'));
    // the flowchart is 90% of the text area high now (648 pt between the margins), same shape
    const limit = 648 * TALL_PICTURE;
    expect(doc).toContain(`style="width:${Math.round(450 * (limit / 619.5) * 100) / 100}pt;height:${Math.round(limit * 100) / 100}pt"`);
    expect(r.changes.find((c) => c.label === 'Pictures made smaller to fit the page under their title')?.n).toBe(1);
    // its title, and the empty paragraph after it, keep with the flowchart
    expect(doc).toContain('<w:pPr><w:pStyle w:val="Heading2"/><w:keepNext/></w:pPr><w:r><w:t>Chasing wire');
    expect(doc).toContain('<w:p><w:pPr><w:keepNext/></w:pPr></w:p>');
    expect(text(doc)).toContain('5.5. Stuck tool string SAPESCO');
    expect(text(doc)).toContain('Stuck tool string SAPESCO');
    // Word updates the table of contents on opening; the setting sits where Word's schema puts it
    expect(td.decode(out.get('word/settings.xml'))).toContain('<w:defaultTabStop w:val="720"/><w:updateFields w:val="true"/><w:compat/>');
  });

  it('finds lost titles, broken table of contents lines and pictures without a file', async () => {
    const before = await unzip(sop(), true);
    const after = new Map(before);
    let doc = td.decode(before.get('word/document.xml'));
    doc = doc.replace('<w:t>Chasing wire out of the hole (no tool string attached)</w:t>', '').replace('w:name="_Toc1"', 'w:name="_TocX"');
    after.set('word/document.xml', te.encode(doc));
    after.delete('word/media/image5.jpeg');
    const problems = checkConversion(before, after);
    expect(problems).toEqual(expect.arrayContaining([
      'Section titles with no text: “Chasing wire out of the hole (no tool string attached)”',
      'Table of contents lines with no matching title: “5.6. Chasing wire out of the hole (no tool string attache…”',
      '1 table of contents lines point to a title that is gone',
      '1 pictures have no picture file (media/image5.jpeg): they would print blank',
    ]));
    expect(checkConversion(before, before)).toEqual([]);
  });

  it('copies a template logo given as a full path', async () => {
    const tpl = await unzip(sapTemplate(), true);
    tpl.set('word/_rels/header1.xml.rels', te.encode('<Relationships><Relationship Id="rId1" Type="x/image" Target="/word/media/image1.png"/></Relationships>'));
    const r = await makeCompanyCopy(nesrDocx(), zip([...tpl].map(([name, data]) => ({ name, data }))), { t: sap, nesrColours: ['024800'], copyNo: 'SAP-8000-SOP-11' });
    const out = await unzip(r.bytes, true);
    expect(td.decode(out.get('word/_rels/header1.xml.rels'))).toContain('Target="media/brand_sap_image1.png"');
  });
});
