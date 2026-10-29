import type {} from '@vitest/browser/providers/playwright';
import type { BrowserCommand } from 'vitest/node';
import type { Page, Route } from 'playwright';

const guards = new WeakMap<
  Page,
  { handler: (route: Route) => Promise<void>; externalOrigins: string[] }
>();

/** Keep the local test server available while denying all external PDF assets/services. */
export const previewNetworkCommands = {
  blockPreviewExternalRequests: async ({ page }) => {
    const externalOrigins: string[] = [];
    const handler = async (route: Route) => {
      const url = new URL(route.request().url());
      if (
        url.protocol === 'blob:' ||
        url.protocol === 'data:' ||
        url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '[::1]'
      ) {
        await route.continue();
      } else {
        externalOrigins.push(url.origin);
        await route.abort('internetdisconnected');
      }
    };
    guards.set(page, { handler, externalOrigins });
    await page.route('**/*', handler);
  },
  selectPreviewPdfText: async ({ page, iframe }) => {
    const bounds = await iframe
      .getByRole('region', { name: 'PDF page 1', exact: true })
      .boundingBox();
    if (!bounds) throw new Error('PDF page is not visible');
    await page.mouse.dblclick(
      bounds.x + (bounds.width * 55) / 300,
      bounds.y + (bounds.height * 75) / 180,
    );
  },
  selectPreviewSpreadsheetCell: async ({ page, iframe }) => {
    const grid = iframe.getByRole('grid', { name: 'Budget worksheet grid' });
    const bounds = await grid.boundingBox();
    if (!bounds) throw new Error('Spreadsheet grid is not visible');
    const width = await grid.evaluate((element) => {
      if (!(element instanceof HTMLElement))
        throw new Error('Expected an HTML worksheet grid');
      return element.offsetWidth;
    });
    const scale = bounds.width / width;
    // B2: 40px row header, 60px columns; 24px column header, 21px rows.
    await page.mouse.click(bounds.x + 130 * scale, bounds.y + 56 * scale);
  },
  scrollPreview: async ({ page, iframe }) => {
    await iframe.getByRole('group', { name: 'Document viewport' }).hover();
    await page.mouse.wheel(0, 80);
  },
  previewWorkerCount: async ({ page }) => page.workers().length,
  restorePreviewNetwork: async ({ page }) => {
    const guard = guards.get(page);
    if (!guard) return [];
    await page.unroute('**/*', guard.handler);
    guards.delete(page);
    return guard.externalOrigins;
  },
} satisfies Record<string, BrowserCommand<[]>>;
