import { webkit, type Browser, type Page } from 'playwright';

let browser: Browser | null = null;

/** A WebKit page, the engine the native app's capture session runs. */
export async function newWebKitPage(
  viewport: { width: number; height: number } = { width: 800, height: 600 },
): Promise<Page> {
  browser ??= await webkit.launch();
  return browser.newPage({ viewport });
}

export async function openWebKitPage(html: string): Promise<Page> {
  const page = await newWebKitPage();
  await page.setContent(html);
  return page;
}

export async function closeWebKit(): Promise<void> {
  await browser?.close();
  browser = null;
}
