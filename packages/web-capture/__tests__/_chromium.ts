import { chromium, type Browser, type Page } from 'playwright';

let browser: Browser | null = null;

export async function openPage(html: string): Promise<Page> {
  browser ??= await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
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
