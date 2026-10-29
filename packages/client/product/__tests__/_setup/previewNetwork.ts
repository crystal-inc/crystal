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
  previewWorkerCount: async ({ page }) => page.workers().length,
  restorePreviewNetwork: async ({ page }) => {
    const guard = guards.get(page);
    if (!guard) return [];
    await page.unroute('**/*', guard.handler);
    guards.delete(page);
    return guard.externalOrigins;
  },
} satisfies Record<string, BrowserCommand<[]>>;
