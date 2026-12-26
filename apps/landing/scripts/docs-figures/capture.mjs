/**
 * Captures the docs' figures from the real editor: it signs in to a running
 * Crystal, imports example.crystal.txt as a new file, then runs each figure
 * in figures.mjs (select a layer, open a menu…) and crops what it returns at
 * 2× into public/docs/figures/<id>.webp. Their sizes land in
 * src/content/docs/figures.json, which <Figure id> reads.
 *
 *   CRYSTAL_DOCS_EMAIL=… CRYSTAL_DOCS_PASSWORD=… \
 *     pnpm --filter landing docs:figures [--origin http://localhost:5173]
 *       [--file <editor URL of an earlier import>] [id…]
 *
 * Author-time only, like the scenes' capture: it needs a running editor and
 * an account on it, and nothing here runs when the site is served.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromStore } from '../../scenes/kit/store.mjs';
import { FIGURES } from './figures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const landing = resolve(here, '../..');
const root = resolve(landing, '../..');
const OUTPUT = join(landing, 'public/docs/figures');
const MANIFEST = join(landing, 'src/content/docs/figures.json');
const SCALE = 2;

const args = process.argv.slice(2);
const originAt = args.indexOf('--origin');
const ORIGIN = originAt >= 0 ? args[originAt + 1] : 'http://localhost:5173';
const fileAt = args.indexOf('--file');
// An editor URL of the example imported before, to capture without a new import.
const FILE = fileAt >= 0 ? args[fileAt + 1] : null;
const only = args.filter(
  (arg, index) =>
    !arg.startsWith('--') && !['--origin', '--file'].includes(args[index - 1]),
);
const EMAIL = process.env.CRYSTAL_DOCS_EMAIL;
const PASSWORD = process.env.CRYSTAL_DOCS_PASSWORD;
if (!EMAIL || !PASSWORD)
  throw new Error(
    'Set CRYSTAL_DOCS_EMAIL and CRYSTAL_DOCS_PASSWORD to an account on the editor at ' +
      ORIGIN,
  );

/** example.crystal.txt as a .crystal file, packed by the format's own code. */
async function packExample() {
  const { pack, parse } = await import(
    join(root, 'packages/crystal-format/src/index.ts')
  );
  const text = await readFile(join(here, 'example.crystal.txt'), 'utf8');
  const { diagnostics } = parse(text, { mode: 'strict' });
  if (diagnostics.length)
    throw new Error(
      `example.crystal.txt does not parse:\n${JSON.stringify(diagnostics, null, 2)}`,
    );
  // The file is named after what is imported, and its name shows in figures.
  const folder = join(tmpdir(), 'crystal-docs-figures');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'Example.crystal');
  await writeFile(file, pack({ text, images: new Map(), fonts: [] }));
  return file;
}

async function signIn(page) {
  await page.goto(ORIGIN);
  await page.getByPlaceholder('Email address').fill(EMAIL);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Import' }).first().waitFor();
}

async function importExample(page, file) {
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Import .crystal').first().click();
  await (await chooser).setFiles(file);
  await page.waitForURL(/\/editor\//);
  // A new file opens read only until the server grants its access; an
  // import that lands first fails, and its own Retry runs it again.
  const loaded = page.getByRole('tab', { name: 'Layout', exact: true });
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (
      await loaded.waitFor({ timeout: 10000 }).then(
        () => true,
        () => false,
      )
    )
      return;
    const retry = page.getByRole('button', { name: /retry/i });
    if (await retry.count()) await retry.first().click();
  }
  const shot = join(tmpdir(), 'crystal-docs-import-failed.png');
  await page.screenshot({ path: shot });
  throw new Error(`The example file did not import (see ${shot}).`);
}

function boxUnion(...boxes) {
  const present = boxes.filter(Boolean);
  const x = Math.min(...present.map((box) => box.x));
  const y = Math.min(...present.map((box) => box.y));
  const right = Math.max(...present.map((box) => box.x + box.width));
  const bottom = Math.max(...present.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
}

function grow(box, by) {
  const [top, right, bottom, left] =
    typeof by === 'number' ? [by, by, by, by] : by;
  return {
    x: box.x - left,
    y: box.y - top,
    width: box.width + left + right,
    height: box.height + top + bottom,
  };
}

/**
 * An open file as every figure starts from: no tour, and the Projects sidebar
 * folded away.
 */
async function prepareEditor(page) {
  await page
    .getByRole('tab', { name: 'Layout', exact: true })
    .waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);
  const tour = page.getByRole('button', { name: 'Skip tour' });
  if (await tour.count()) await tour.first().click();
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  if (await collapse.count()) await collapse.first().click();
  await page.waitForTimeout(800);
}

/** The canvas between the Layers card and the inspector, in CSS pixels. */
const CANVAS = { x: 300, y: 48, width: 840, height: 760 };

/** What a figure's `run` is given: the page and the editor's moves. */
function helpers(page, sharp) {
  const box = async (locator) => {
    const found = await locator.first().boundingBox();
    if (!found) throw new Error(`Nothing to crop for ${locator}`);
    return found;
  };
  const self = {
    page,
    union: boxUnion,
    grow,
    box,
    /** Open or close the Layers card. */
    async layers(open) {
      const heading = page.getByRole('button', { name: 'Layers', exact: true });
      if ((await heading.getAttribute('aria-expanded')) === String(open))
        return;
      await heading.click();
      await page.waitForTimeout(500);
    },
    /** Open a page by its tab, at 100% with nothing selected. */
    async onPage(name) {
      // A column left open by an earlier figure narrows the canvas.
      const close = page.getByRole('button', {
        name: /^Close (Tokens|Components)$/,
      });
      if (await close.count()) await close.first().click();
      await page.getByRole('tab', { name, exact: true }).click();
      await page.waitForTimeout(800);
      await self.layers(true);
      await page.keyboard.press('Escape');
      await page.mouse.click(700, 760);
      await page.keyboard.press('Meta+0');
      await page.waitForTimeout(800);
    },
    /** Select a layer by its id in example.crystal.txt, opening its parents. */
    async select(id, parents = []) {
      for (const parent of parents) {
        const row = page.locator(
          `[data-layer-id="${parent}"] > [role="treeitem"]`,
        );
        if ((await row.getAttribute('aria-expanded')) !== 'true') {
          await row.focus();
          await page.keyboard.press('ArrowRight');
          await page.waitForTimeout(250);
        }
      }
      await page.locator(`[data-layer-id="${id}"] > [role="treeitem"]`).click();
      await page.waitForTimeout(600);
    },
    /** Open the Tokens or Components column from the title bar; its top `height`. */
    async column(name, height) {
      await page.getByRole('button', { name, exact: true }).first().click();
      await page.waitForTimeout(1000);
      const column = await box(page.locator(`section[aria-label="${name}"]`));
      return { ...column, height: Math.min(height, column.height) };
    },
    /** The inspector's card, opened up to everything it holds. */
    async inspector() {
      const more = page.getByRole('button', { name: 'Show all properties' });
      if (await more.count()) {
        await more.click();
        await page.waitForTimeout(400);
      }
      return page.locator('[data-properties-panel]');
    },
    /** The top of the inspector, `height` CSS pixels of it. */
    async panel(height) {
      const panel = await box(await self.inspector());
      return { ...panel, height: Math.min(height, panel.height) };
    },
    /** A property section of the inspector, by its title. */
    async section(title) {
      const panel = await self.inspector();
      return panel
        .locator('div:has(> [data-section-body])')
        .filter({
          has: page.locator('button > span', {
            hasText: new RegExp(`^${title}$`),
          }),
        })
        .last();
    },
    /** A section's box, with the card's own margin around it. */
    async sectionBox(title) {
      return grow(await box(await self.section(title)), [6, 0, 6, 0]);
    },
    /**
     * The selection's box on the canvas, in CSS pixels: the extent of the
     * selection outline in a capture of the canvas area (the panels
     * and the page tabs left out). The outline is drawn on the canvas, not
     * in the DOM, so it is found where a reader sees it.
     */
    async selection(area = CANVAS) {
      const png = await page.screenshot({ clip: area });
      const { data, info } = await sharp(png)
        .raw()
        .toBuffer({ resolveWithObject: true });
      const rows = new Array(info.height).fill(0);
      const columns = new Array(info.width).fill(0);
      const near = (value, target) => Math.abs(value - target) < 16;
      for (let y = 0; y < info.height; y += 1)
        for (let x = 0; x < info.width; x += 1) {
          const i = (y * info.width + x) * info.channels;
          const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
          // The selection colour (`--selection`), or a component's purple.
          const accent = near(r, 0x13) && near(g, 0x36) && near(b, 0xc4);
          const component = near(r, 0x97) && near(g, 0x47) && near(b, 0xff);
          if (accent || component) {
            rows[y] += 1;
            columns[x] += 1;
          }
        }
      // An edge runs the selection's length; its name and size, in the same
      // colour, do not.
      const extent = (counts) => {
        const least = Math.max(...counts) / 3;
        if (least === 0) throw new Error('No selection outline on the canvas.');
        return [
          counts.findIndex((count) => count > least),
          counts.findLastIndex((count) => count > least),
        ];
      };
      const [top, bottom] = extent(rows);
      const [left, right] = extent(columns);
      const scale = info.width / area.width;
      return {
        x: area.x + left / scale,
        y: area.y + top / scale,
        width: (right - left + 1) / scale,
        height: (bottom - top + 1) / scale,
      };
    },
    /** Scroll the canvas by (dx, dy) CSS pixels. */
    async pan(dx, dy) {
      await page.mouse.move(700, 450);
      await page.mouse.wheel(dx, dy);
      // Off the canvas, so no hover overlay lands in a figure by accident.
      await page.mouse.move(1430, 890);
      await page.waitForTimeout(500);
    },
    /** Scroll the selection to the middle of the canvas area, and box it. */
    async centred() {
      const area = CANVAS;
      // Twice: a selection partly under a panel measures short the first time.
      for (let pass = 0; pass < 2; pass += 1) {
        const box = await self.selection();
        await self.pan(
          box.x + box.width / 2 - (area.x + area.width / 2),
          box.y + box.height / 2 - (area.y + area.height / 2),
        );
      }
      return self.selection();
    },
    /** Scroll to empty canvas, far from the example's frames. */
    async emptyCanvas() {
      await self.pan(0, -2400);
    },
  };
  return self;
}

async function main() {
  const playwright = fromStore('playwright-core');
  const sharp = fromStore('sharp');
  const browser = await playwright.chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: SCALE,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await signIn(page);
  if (FILE) await page.goto(FILE);
  else await importExample(page, await packExample());
  await prepareEditor(page);
  const editor = page.url();
  console.log(`editor  ${editor}`);

  await mkdir(OUTPUT, { recursive: true });
  const manifest = JSON.parse(
    await readFile(MANIFEST, 'utf8').catch(() => '{}'),
  );
  const tools = helpers(page, sharp);
  const chosen = FIGURES.filter(
    (figure) => only.length === 0 || only.includes(figure.id),
  );
  const failed = [];
  for (const figure of chosen) {
    if (page.url() !== editor) {
      await page.goto(editor);
      await prepareEditor(page);
    }
    await page.keyboard.press('Escape');
    try {
      const clip = await figure.run(tools);
      const rounded = {
        x: Math.round(clip.x),
        y: Math.round(clip.y),
        width: Math.round(clip.width),
        height: Math.round(clip.height),
      };
      const png = await page.screenshot({ clip: rounded });
      await sharp(png)
        .webp({ quality: 90 })
        .toFile(join(OUTPUT, `${figure.id}.webp`));
      manifest[figure.id] = { width: rounded.width, height: rounded.height };
      console.log(`${figure.id}  ${rounded.width}×${rounded.height}`);
    } catch (error) {
      // Keep going: one figure's editor change must not cost the others.
      const shot = join(tmpdir(), `crystal-docs-${figure.id}-failed.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      failed.push(figure.id);
      console.error(
        `${figure.id}  FAILED: ${error.message.split('\n')[0]} (${shot})`,
      );
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }

  const sorted = Object.fromEntries(
    Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeFile(MANIFEST, `${JSON.stringify(sorted, null, 2)}\n`);
  await browser.close();
  if (failed.length) {
    console.error(`${failed.length} figure(s) failed: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
}

await main();
