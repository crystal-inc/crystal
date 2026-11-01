import JSZip from 'jszip';

const types = (extra: string) =>
  `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${extra}</Types>`;
const rels = (items: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
const office =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const rel = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${office}${type}" Target="${target}"/>`;
const override = (path: string, type: string) =>
  `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;

export async function documentFixture(
  format: 'docx' | 'xlsx' | 'pptx',
): Promise<Blob> {
  const zip = new JSZip();
  if (format === 'docx') {
    zip.file(
      '[Content_Types].xml',
      types(override('word/document.xml', 'wordprocessingml.document.main')),
    );
    zip.file(
      '_rels/.rels',
      rels(rel('rId1', 'officeDocument', 'word/document.xml')),
    );
    zip.file(
      'word/document.xml',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Preview document</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>',
    );
  } else if (format === 'xlsx') {
    zip.file(
      '[Content_Types].xml',
      types(
        override('xl/workbook.xml', 'spreadsheetml.sheet.main') +
          override('xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'),
      ),
    );
    zip.file(
      '_rels/.rels',
      rels(rel('rId1', 'officeDocument', 'xl/workbook.xml')),
    );
    zip.file(
      'xl/workbook.xml',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>',
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B2"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Revenue</t></is></c><c r="B1"><v>123</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Total</t></is></c><c r="B2"><v>456</v></c></row></sheetData></worksheet>',
    );
  } else {
    zip.file(
      '[Content_Types].xml',
      types(
        override('ppt/presentation.xml', 'presentationml.presentation.main') +
          override('ppt/slides/slide1.xml', 'presentationml.slide'),
      ),
    );
    zip.file(
      '_rels/.rels',
      rels(rel('rId1', 'officeDocument', 'ppt/presentation.xml')),
    );
    zip.file(
      'ppt/presentation.xml',
      '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    );
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      rels(rel('rId1', 'slide', 'slides/slide1.xml')),
    );
    zip.file(
      'ppt/slides/slide1.xml',
      '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="7315200" cy="1828800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>Preview presentation</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    );
  }
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })]);
}

/** A long read-only document exercises DOM-based pagination during outer zoom. */
export async function paginatedDocxFixture(): Promise<Blob> {
  const zip = await JSZip.loadAsync(
    await (await documentFixture('docx')).arrayBuffer(),
  );
  const xml = await zip.file('word/document.xml')!.async('string');
  const paragraphs = Array.from(
    { length: 60 },
    (_, index) =>
      `<w:p><w:r><w:t>Section ${index + 1}. ${'A document preview must keep the same line wrapping and page breaks while the viewing area is zoomed. '.repeat(4)}</w:t></w:r></w:p>`,
  ).join('');
  zip.file(
    'word/document.xml',
    xml.replace('<w:sectPr>', `${paragraphs}<w:sectPr>`),
  );
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })]);
}

export function pdfFixture(pages: readonly string[] = ['Preview PDF']): Blob {
  const fontId = 3 + pages.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${3 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    ...pages.flatMap((text, index) => {
      const stream = `BT /F1 24 Tf 20 100 Td (${text}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + index * 2} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let source = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(source.length);
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join(
      '',
    )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([source], { type: 'application/pdf' });
}
