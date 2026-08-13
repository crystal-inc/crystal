import { expect, test } from '@playwright/test';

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
  await expect(sliceLayer).toBeVisible();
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
