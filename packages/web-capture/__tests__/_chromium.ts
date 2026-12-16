import { chromium, type Browser, type Page } from 'playwright';

let browser: Browser | null = null;

export async function newPage(
  viewport: { width: number; height: number } = { width: 800, height: 600 },
): Promise<Page> {
  // Unhinted glyph advances, as WebKit lays text out: on Linux, Chromium
  // otherwise wraps lines at different words than WebKit does.
  browser ??= await chromium.launch({ args: ['--font-render-hinting=none'] });
  return browser.newPage({ viewport });
}

export async function openPage(html: string): Promise<Page> {
  const page = await newPage();
  await page.setContent(html);
  return page;
}

export async function closeBrowser(): Promise<void> {
  await browser?.close();
  browser = null;
}

/** Same serialization as the server's evaluateCaptureScript (keepNames shim). */
export function evaluateClosure<A, R>(page: Page, fn: (a: A) => R, arg: A) {
  return page.evaluate<Awaited<R>>(
    `((__name) => (${fn.toString()}))((t) => t)(${JSON.stringify(arg)})`,
  );
}
