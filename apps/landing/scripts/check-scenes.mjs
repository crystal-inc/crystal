/**
 * Prove every built scene is deterministic: each labelled moment (+300 ms)
 * must look the same in two fresh page loads and after seeking backwards
 * from the end, and the reduced-motion page must equal the scene's still.
 *
 * "The same" allows each colour channel to differ by RASTER_TOLERANCE.
 * Chromium rasterizes an element whose text has changed several times on
 * screen slightly differently (measured: one anti-aliased corner pixel of the
 * agent turn's clock chip, 250 vs 249, with identical DOM, layout and
 * animation times); a real difference in scene state moves far more.
 *
 * Past that, a moment still counts as the same up to REPAINT_TOLERANCE when
 * the page's state is identical too (every element's attributes and text,
 * every animation's time): an anti-aliased edge that moved on screen before
 * the moment repaints a little differently (measured: the hero's read-scan
 * line, 3 of 255). A different state, or more than that, always fails —
 * a layer composited differently after a fade differed by 84.
 *
 *   pnpm --filter landing scenes:check [--origin http://localhost:3001]
 *
 * Exits non-zero naming the scene and moment that differ.
 */
import { readdirSync } from 'node:fs';
import { fromStore } from '../scenes/kit/store.mjs';
import {
  DEFAULT_ORIGIN,
  launch,
  openScene,
  parseArgs,
  sceneInfo,
  seek,
  settle,
} from '../scenes/kit/browser.mjs';
import { paths } from '../scenes/kit/build.mjs';

/** Largest per-channel difference that still counts as the same pixel. */
const RASTER_TOLERANCE = 2;
/** Largest difference accepted when the page's state is exactly the same. */
const REPAINT_TOLERANCE = 8;
const sharp = fromStore('sharp');

/** The largest per-channel difference between two screenshots of one size. */
async function largestDifference(a, b) {
  const [x, y] = await Promise.all(
    [a, b].map((png) => sharp(png).raw().toBuffer()),
  );
  let largest = 0;
  for (let index = 0; index < x.length; index += 1)
    largest = Math.max(largest, Math.abs(x[index] - y[index]));
  return largest;
}

const { flags } = parseArgs(process.argv.slice(2));
const origin = flags.origin ?? DEFAULT_ORIGIN;
const ids = readdirSync(paths.output)
  .filter((name) => name.endsWith('.html'))
  .map((name) => name.slice(0, -'.html'.length));

/**
 * What the page is at this moment, independent of how it got there: every
 * element with its attributes (sorted) and own text, and every animation's
 * time and state.
 */
function pageState(page) {
  return page.evaluate(() =>
    JSON.stringify({
      elements: Array.from(document.body.querySelectorAll('*'), (element) =>
        element.tagName === 'SCRIPT'
          ? 'SCRIPT'
          : [
              element.tagName,
              ...element
                .getAttributeNames()
                .sort()
                .map((name) => `${name}=${element.getAttribute(name)}`),
              element.childElementCount ? '' : element.textContent,
            ].join(' '),
      ),
      animations: document
        .getAnimations()
        .map((animation) => [animation.currentTime, animation.playState]),
    }),
  );
}

async function shots(browser, id, moments) {
  const page = await openScene(browser, { origin, id });
  const result = new Map();
  for (const t of moments) {
    await seek(page, t);
    result.set(t, {
      png: await page.screenshot(),
      state: await pageState(page),
    });
  }
  await page.close();
  return result;
}

const failures = [];
const browser = await launch();
try {
  for (const id of ids) {
    const probe = await openScene(browser, { origin, id });
    const { duration, still, labels } = await sceneInfo(probe);
    await probe.close();
    const moments = [
      ...new Set(
        Object.values(labels).map((t) => Math.min(t + 300, duration - 1)),
      ),
    ].sort((a, b) => a - b);

    const first = await shots(browser, id, moments);
    const second = await shots(browser, id, moments);
    const backwards = await shots(browser, id, [
      duration - 1,
      ...[...moments].reverse(),
    ]);
    const differing = new Set();
    for (const t of moments) {
      const runs = {
        'second load': second.get(t),
        'seeking backwards': backwards.get(t),
      };
      for (const [run, shot] of Object.entries(runs)) {
        const reference = first.get(t);
        const difference = await largestDifference(reference.png, shot.png);
        const repaint =
          difference <= REPAINT_TOLERANCE && reference.state === shot.state;
        if (difference > RASTER_TOLERANCE && !repaint) {
          differing.add(t);
          failures.push(
            `${id} at ${t} ms differs on the ${run} (by up to ${difference} of 255)`,
          );
        }
      }
    }

    const reduced = await openScene(browser, {
      origin,
      id,
      query: '',
      reducedMotion: 'reduce',
    });
    await settle(reduced);
    const fixed = await openScene(browser, { origin, id, query: `t=${still}` });
    await settle(fixed);
    const stillOk =
      (await largestDifference(
        await reduced.screenshot(),
        await fixed.screenshot(),
      )) <= RASTER_TOLERANCE;
    if (!stillOk)
      failures.push(
        `${id}: the reduced-motion page differs from its still (${still} ms)`,
      );
    await Promise.all([reduced.close(), fixed.close()]);

    console.log(
      `${id}: ${moments.length - differing.size} of ${moments.length} moments deterministic, still ${stillOk ? 'OK' : 'differs'}`,
    );
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
