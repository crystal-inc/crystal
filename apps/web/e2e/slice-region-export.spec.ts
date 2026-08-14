import { expect, type Page, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';

type PdfImageStream = Readonly<{
  bytes: Buffer;
  components: 1 | 3;
  height: number;
  objectId: number;
  width: number;
}>;

interface PdfObjectLocation {
  readonly generation: number;
  readonly objectId: number;
  readonly offset: number;
}

function readPdfLine(
  source: string,
  start: number,
): { readonly line: string; readonly next: number } | undefined {
  if (start < 0 || start >= source.length) return undefined;
  const cr = source.indexOf('\r', start);
  const lf = source.indexOf('\n', start);
  const end = cr < 0 ? lf : lf < 0 ? cr : Math.min(cr, lf);
  if (end < 0) return { line: source.slice(start), next: source.length };
  const next =
    source[end] === '\r' && source[end + 1] === '\n' ? end + 2 : end + 1;
  return { line: source.slice(start, end), next };
}

function objectLocationsFromXref(source: string): {
  readonly locations: PdfObjectLocation[];
  readonly xrefOffset: number;
} {
  const tailStart = Math.max(0, source.length - 4_096);
  const marker = source.slice(tailStart).lastIndexOf('startxref');
  if (marker < 0) return { locations: [], xrefOffset: source.length };
  let cursor = tailStart + marker + 'startxref'.length;
  while (source[cursor] === '\r' || source[cursor] === '\n') cursor += 1;
  const offsetLine = readPdfLine(source, cursor);
  const xrefOffset = Number(offsetLine?.line.trim());
  if (
    !Number.isSafeInteger(xrefOffset) ||
    xrefOffset < 0 ||
    xrefOffset >= source.length
  ) {
    return { locations: [], xrefOffset: source.length };
  }
  const first = readPdfLine(source, xrefOffset);
  if (first?.line.trim() !== 'xref') {
    return { locations: [], xrefOffset };
  }
  cursor = first.next;
  const locations: PdfObjectLocation[] = [];
  while (cursor < source.length) {
    const subsection = readPdfLine(source, cursor);
    if (!subsection) break;
    cursor = subsection.next;
    const header = subsection.line.trim();
    if (header === 'trailer') break;
    const range = /^(\d+)\s+(\d+)$/.exec(header);
    if (!range) break;
    const firstObjectId = Number(range[1]);
    const count = Number(range[2]);
    if (!Number.isSafeInteger(firstObjectId) || !Number.isSafeInteger(count)) {
      break;
    }
    for (let index = 0; index < count; index += 1) {
      const entry = readPdfLine(source, cursor);
      if (!entry) return { locations: [], xrefOffset };
      cursor = entry.next;
      const fields = /^(\d{10})\s+(\d{5})\s+([fn])\s*$/.exec(entry.line);
      if (!fields) return { locations: [], xrefOffset };
      if (fields[3] !== 'n') continue;
      const offset = Number(fields[1]);
      const generation = Number(fields[2]);
      if (
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        offset < xrefOffset &&
        Number.isSafeInteger(generation)
      ) {
        locations.push({
          generation,
          objectId: firstObjectId + index,
          offset,
        });
      }
    }
  }
  locations.sort((left, right) => left.offset - right.offset);
  return { locations, xrefOffset };
}

function objectKey(objectId: number, generation: number): string {
  return JSON.stringify([objectId, generation]);
}

function extractFlateImageStreams(pdf: Buffer): PdfImageStream[] {
  // latin1 is a byte-for-code-unit view, so every index remains an exact PDF
  // byte offset even when an image stream contains arbitrary binary data.
  const source = pdf.toString('latin1');
  const { locations, xrefOffset } = objectLocationsFromXref(source);
  const objects = locations.flatMap((location, index) => {
    const end = locations[index + 1]?.offset ?? xrefOffset;
    const sourceAtOffset = source.slice(location.offset, end);
    const header = /^(\d+)\s+(\d+)\s+obj\b/.exec(sourceAtOffset);
    if (
      Number(header?.[1]) !== location.objectId ||
      Number(header?.[2]) !== location.generation
    ) {
      return [];
    }
    return [
      { ...location, bodyStart: location.offset + header![0].length, end },
    ];
  });
  const indirectLengths = new Map<string, number>();
  for (const object of objects) {
    const body = source.slice(object.bodyStart, object.end);
    const scalar = /^\s*(\d+)\s+endobj\b/.exec(body);
    const value = Number(scalar?.[1]);
    if (Number.isSafeInteger(value) && value >= 0) {
      indirectLengths.set(objectKey(object.objectId, object.generation), value);
    }
  }

  const images: PdfImageStream[] = [];
  for (const object of objects) {
    const streamKeyword = source.indexOf('stream', object.bodyStart);
    if (streamKeyword < object.bodyStart || streamKeyword >= object.end)
      continue;

    const dictionary = source.slice(object.bodyStart, streamKeyword);
    if (!/\/Subtype\s*\/Image\b/.test(dictionary)) continue;
    if (
      !/\/Filter\s*(?:\/FlateDecode|\[[^\]]*\/FlateDecode)/.test(dictionary)
    ) {
      continue;
    }
    const width = Number(dictionary.match(/\/Width\s+(\d+)/)?.[1]);
    const height = Number(dictionary.match(/\/Height\s+(\d+)/)?.[1]);
    const colorSpace = dictionary.match(
      /\/ColorSpace\s*\/(DeviceRGB|DeviceGray)/,
    )?.[1];
    const lengthMatch = dictionary.match(/\/Length\s+(\d+)(?:\s+(\d+)\s+R)?/);
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      colorSpace === undefined ||
      lengthMatch === null
    ) {
      continue;
    }
    const length =
      lengthMatch[2] === undefined
        ? Number(lengthMatch[1])
        : indirectLengths.get(
            objectKey(Number(lengthMatch[1]), Number(lengthMatch[2])),
          );
    if (length === undefined || !Number.isSafeInteger(length) || length <= 0) {
      continue;
    }

    let streamStart = streamKeyword + 'stream'.length;
    if (source.startsWith('\r\n', streamStart)) streamStart += 2;
    else if (source[streamStart] === '\n' || source[streamStart] === '\r') {
      streamStart += 1;
    } else {
      continue;
    }
    const streamEnd = streamStart + length;
    if (streamEnd > object.end) continue;
    images.push({
      bytes: pdf.subarray(streamStart, streamEnd),
      components: colorSpace === 'DeviceRGB' ? 3 : 1,
      height,
      objectId: object.objectId,
      width,
    });
  }
  return images;
}

async function inflateImageInBrowser(page: Page, image: PdfImageStream) {
  return await page.evaluate(
    async ({ compressedBase64, components }) => {
      const binary = atob(compressedBase64);
      const compressed = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const inflated = new Uint8Array(
        await new Response(
          new Blob([compressed])
            .stream()
            .pipeThrough(new DecompressionStream('deflate')),
        ).arrayBuffer(),
      );
      let nonZeroBytes = 0;
      let colorfulPixels = 0;
      for (const value of inflated) {
        if (value !== 0) nonZeroBytes += 1;
      }
      if (components === 3) {
        for (let offset = 0; offset + 2 < inflated.length; offset += 3) {
          const red = inflated[offset] ?? 0;
          const green = inflated[offset + 1] ?? 0;
          const blue = inflated[offset + 2] ?? 0;
          if (Math.max(red, green, blue) - Math.min(red, green, blue) > 40) {
            colorfulPixels += 1;
          }
        }
      }
      return { byteLength: inflated.byteLength, colorfulPixels, nonZeroBytes };
    },
    {
      compressedBase64: image.bytes.toString('base64'),
      components: image.components,
    },
  );
}

function pdfWithFakeObjectTokensInsideStoredStream(): {
  imageBytes: Buffer;
  pdf: Buffer;
} {
  const fakeObject = Buffer.from(
    '\n7 0 obj\n<</Subtype /Image /Filter /FlateDecode /Width 1 /Height 1 /ColorSpace /DeviceGray /Length 1>>\nstream\nx\nendstream\nendobj\n',
    'latin1',
  );
  const imageBytes = deflateSync(fakeObject, { level: 0 });
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n', 'latin1')];
  const offsets = [0];
  const appendObject = (objectId: number, body: Buffer): void => {
    offsets[objectId] = Buffer.concat(chunks).byteLength;
    chunks.push(
      Buffer.from(`${objectId} 0 obj\n`, 'latin1'),
      body,
      Buffer.from('\nendobj\n', 'latin1'),
    );
  };
  appendObject(1, Buffer.from(String(imageBytes.byteLength), 'latin1'));
  appendObject(
    2,
    Buffer.concat([
      Buffer.from(
        '<</Subtype /Image /Filter /FlateDecode /Width 1 /Height 1 /ColorSpace /DeviceGray /Length 1 0 R>>\nstream\n',
        'latin1',
      ),
      imageBytes,
      Buffer.from('\nendstream', 'latin1'),
    ]),
  );
  appendObject(3, Buffer.from('<</Type /Catalog>>', 'latin1'));
  const xrefOffset = Buffer.concat(chunks).byteLength;
  chunks.push(
    Buffer.from(
      [
        'xref',
        '0 4',
        '0000000000 65535 f ',
        ...offsets
          .slice(1)
          .map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
        'trailer',
        '<</Size 4 /Root 3 0 R>>',
        'startxref',
        String(xrefOffset),
        '%%EOF',
        '',
      ].join('\n'),
      'latin1',
    ),
  );
  return { imageBytes, pdf: Buffer.concat(chunks) };
}

test('PDF image discovery follows xref entries instead of object-shaped stream bytes', () => {
  const { imageBytes, pdf } = pdfWithFakeObjectTokensInsideStoredStream();

  const images = extractFlateImageStreams(pdf);

  expect(images.map(({ objectId }) => objectId)).toEqual([2]);
  expect(images[0]?.bytes.equals(imageBytes)).toBe(true);
});

test('Slice PDF with an overlapping effect exports and leaves the renderer usable', async ({
  page,
}) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));

  const renderCoreLoaded = page.waitForResponse(
    (response) => /render_core\.js(\?|$)/.test(response.url()),
    { timeout: 60_000 },
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Open E2E workspace' }).click();
  await page.waitForURL(/\/editor\//, { timeout: 30_000 });
  await renderCoreLoaded;

  await page
    .getByRole('button', { name: 'Prepare E2E scenario: slice-region-export' })
    .click();
  const sliceLayer = page
    .getByRole('tree', { name: 'Layer tree' })
    .getByRole('treeitem', { name: 'Slice PDF Crop' });
  await sliceLayer.waitFor({ state: 'visible' });
  await sliceLayer.click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();

  const downloadPromise = page.waitForEvent('download');
  await page.getByTitle('Export', { exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Slice PDF Crop.pdf');
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const pdf = Buffer.concat(chunks);
  expect(pdf.byteLength).toBeGreaterThan(100);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.subarray(-6).toString()).toContain('%%EOF');

  const imageStreams = extractFlateImageStreams(pdf).filter(
    (image) => image.width * image.height > 16_384,
  );
  expect(imageStreams.length).toBeGreaterThanOrEqual(2);
  const decoded = await Promise.all(
    imageStreams.map(async (image) => ({
      image,
      stats: await inflateImageInBrowser(page, image),
    })),
  );
  for (const { image, stats } of decoded) {
    expect(stats.byteLength).toBe(
      image.width * image.height * image.components,
    );
  }
  expect(
    decoded.some(
      ({ image, stats }) =>
        image.components === 3 && stats.colorfulPixels > 1_000,
    ),
  ).toBe(true);
  expect(
    decoded.some(
      ({ image, stats }) =>
        image.components === 1 && stats.nonZeroBytes > 1_000,
    ),
  ).toBe(true);

  // Sensitivity guard: the same browser decoder must reject a damaged Adler-32
  // checksum. Otherwise this test could accept the corrupt Emscripten stream it
  // exists to catch.
  const corruptionTarget = imageStreams[0];
  expect(corruptionTarget).toBeDefined();
  const corruptedBytes = Buffer.from(corruptionTarget!.bytes);
  corruptedBytes[corruptedBytes.length - 1] ^= 0xff;
  await expect(
    inflateImageInBrowser(page, {
      ...corruptionTarget!,
      bytes: corruptedBytes,
    }),
  ).rejects.toThrow();

  await expect(page.getByLabel('Canvas renderer: WASM')).toBeAttached();
  await expect
    .poll(() =>
      page.evaluate(() => window.__designerDebug?.settleRender() ?? false),
    )
    .toBe(true);
  expect(
    await page.evaluate(() => window.__designerDebug?.samplePixel(120, 120)),
  ).not.toBeNull();
  expect(pageErrors).toEqual([]);
});
