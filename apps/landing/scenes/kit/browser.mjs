/**
 * Drive built scene pages in a headless browser, for capture and the
 * determinism check. A page opened with `?capture` never plays by itself;
 * `seek` shows a moment once fonts, images and two frames have settled.
 */
import { fromStore } from './store.mjs';

export const DEFAULT_ORIGIN = 'http://localhost:3001';

export function launch() {
  return fromStore('playwright-core').chromium.launch();
}

/** Open public/scenes/<id>.html at `origin` with the given query string. */
export async function openScene(
  browser,
  {
    origin = DEFAULT_ORIGIN,
    id,
    query = 'capture',
    width = 1280,
    height = 780,
    scale = 1,
    reducedMotion = 'no-preference',
  },
) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: scale,
    reducedMotion,
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  const url = `${origin}/scenes/${id}.html${query ? `?${query}` : ''}`;
  const response = await page.goto(url).catch(() => null);
  if (!response?.ok())
    throw new Error(
      `Could not open ${url}. Is the landing dev server running (pnpm --filter landing dev)?`,
    );
  await page.waitForFunction(() => window.__scene);
  if (errors.length) throw errors[0];
  return page;
}

/** The scene's duration, still and labelled moments. */
export function sceneInfo(page) {
  return page.evaluate(() => {
    const { id, duration, still, labels } = window.__scene;
    return { id, duration, still, labels: { ...labels } };
  });
}

/** Show moment `t` and wait until it is fully drawn. */
export function seek(page, t) {
  return page.evaluate((t) => window.__scene.seek(t), t);
}

/** Wait until whatever the page shows now is fully drawn. */
export function settle(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images, (image) =>
        image.decode().catch(() => undefined),
      ),
    );
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
}

/** `--name value` flags after the positional arguments. */
export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) flags[arg.slice(2)] = argv[(index += 1)];
    else positional.push(arg);
  }
  return { positional, flags };
}
