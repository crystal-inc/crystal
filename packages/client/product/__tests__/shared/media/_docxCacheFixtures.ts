import JSZip from 'jszip';
import { documentFixture } from './documentFixtures';

export async function docxWithEmbeddedFont(
  font: Uint8Array,
  source?: ArrayBuffer,
): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(
    Array.from(
      new Uint8Array(
        source ?? (await (await documentFixture('docx')).arrayBuffer()),
      ),
    ),
  );
  const contentTypes = await zip.file('[Content_Types].xml')!.async('string');
  zip.file(
    '[Content_Types].xml',
    contentTypes.replace(
      '</Types>',
      '<Default Extension="ttf" ContentType="application/x-font-ttf"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/></Types>',
    ),
  );
  const documentXml = await zip.file('word/document.xml')!.async('string');
  zip.file(
    'word/document.xml',
    documentXml.replace(
      '<w:r>',
      '<w:r><w:rPr><w:rFonts w:ascii="PreviewEmbedded" w:hAnsi="PreviewEmbedded"/></w:rPr>',
    ),
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="fontTable" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/></Relationships>',
  );
  zip.file(
    'word/fontTable.xml',
    '<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:font w:name="PreviewEmbedded"><w:embedRegular r:id="font1"/></w:font></w:fonts>',
  );
  zip.file(
    'word/_rels/fontTable.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="font1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/preview.ttf"/></Relationships>',
  );
  zip.file('word/fonts/preview.ttf', font);
  return zip.generateAsync({ type: 'arraybuffer' });
}
