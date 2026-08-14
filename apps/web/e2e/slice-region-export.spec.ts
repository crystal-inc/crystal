import { expect, type Page, test } from '@playwright/test';

type PdfImageStream = Readonly<{
  bytes: Buffer;
  components: 1 | 3;
  height: number;
  objectId: number;
  width: number;
}>;

function extractFlateImageStreams(pdf: Buffer): PdfImageStream[] {
  // latin1 is a byte-for-code-unit view, so every index remains an exact PDF
  // byte offset even when an image stream contains arbitrary binary data.
  const source = pdf.toString('latin1');
  const indirectLengths = new Map<number, number>();
  for (const match of source.matchAll(
    /(?:^|[\r\n])(\d+)\s+\d+\s+obj\s+(\d+)\s+endobj/g,
  )) {
    indirectLengths.set(Number(match[1]), Number(match[2]));
  }

  const headers = [...source.matchAll(/(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/g)];
  const images: PdfImageStream[] = [];
  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index];
    if (header?.index === undefined) continue;
    const objectStart = header.index + header[0].length;
    const nextObject = headers[index + 1]?.index ?? source.length;
    const streamKeyword = source.indexOf('stream', objectStart);
    if (streamKeyword < objectStart || streamKeyword >= nextObject) continue;

    const dictionary = source.slice(objectStart, streamKeyword);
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
        : indirectLengths.get(Number(lengthMatch[1]));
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
    if (streamEnd > pdf.byteLength) continue;
    images.push({
      bytes: pdf.subarray(streamStart, streamEnd),
      components: colorSpace === 'DeviceRGB' ? 3 : 1,
      height,
      objectId: Number(header[1]),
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
