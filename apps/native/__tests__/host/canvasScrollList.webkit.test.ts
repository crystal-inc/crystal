import { resolve } from 'node:path';
import { webkit, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

/**
 * The product's list on a pan-zoom canvas in WebKit, the engine it is built around. The product's
 * own browser tests run in Chromium, which scrolls differently for a key press.
 */
const APP = resolve(__dirname, '../..');
const ENTRY = resolve(
  APP,
  '../../packages/client/product/__tests__/shared/pan-zoom/_canvasListPage.ts',
);

type Changes = { __removeRow(): void; __toggleError(): void };
type Fixture = Changes & { __setRows(count: number): void };

let browser: Browser;
let page: Page;

beforeAll(async () => {
  const [{ output }] = (await build({
    configFile: resolve(APP, 'vite.config.ts'),
    root: APP,
    logLevel: 'silent',
    build: {
      write: false,
      rollupOptions: { input: ENTRY, output: { codeSplitting: false } },
    },
  }).then((built) => [built].flat())) as [Rolldown.RolldownOutput];
  browser = await webkit.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 740 } });
  for (const file of output)
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(file.source) });
  for (const file of output)
    if (file.type === 'chunk')
      await page.addScriptTag({ type: 'module', content: file.code });
  await list().waitFor();
}, 180_000);
afterAll(() => browser?.close());

const list = () => page.getByRole('group', { name: 'Apps' });

/** Zooms about a client point, as a pinch does, on a page first kept busy for `busy` ms. */
const zoomTo = (scale: number, clientY = 370, busy = 0) =>
  page.evaluate(
    async ([to, y, busyFor]) => {
      const until = performance.now() + busyFor;
      while (performance.now() < until);
      const sheet = document.querySelector<HTMLElement>('[data-canvas-sheet]')!;
      const from = Number(sheet.style.getPropertyValue('--canvas-scale'));
      document.querySelector('[data-canvas]')!.dispatchEvent(
        new WheelEvent('wheel', {
          ctrlKey: true,
          deltaY: -Math.log(to / from) / 0.002,
          clientX: 600,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    },
    [scale, clientY, busy] as const,
  );
const scrollTo = (top: number) =>
  list().evaluate(async (element, to) => {
    element.scrollTop = to;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  }, top);
const scrolledTo = () => list().evaluate((element) => element.scrollTop);

type Change = 'toggle' | keyof Changes;

/**
 * Presses Page Down on the first row and makes `change` while the list is on its way. Every offset
 * it was at, up to where it came to rest.
 *
 * WebKit itself ends a scroll on its way, also that of a plain list, when a change holds the page
 * for about a tenth of a second, as it does on a busy machine. Such a run says nothing about our
 * list, so it is made again.
 */
async function pageDown(change?: Change) {
  for (let run = 1; ; run++) {
    const { offsets, held } = await pressPageDown(change);
    if (held < 50 || run === 5) return offsets;
  }
}

/** One run of it, and for how many ms the change held the page. */
async function pressPageDown(change?: Change) {
  await scrollTo(0);
  await list().getByRole('checkbox').first().focus();
  const run = list().evaluate(
    (element, name) =>
      new Promise<{ offsets: number[]; held: number }>((done) => {
        const seen = [0];
        let still = 0;
        let changedAt: number | undefined;
        let held: number | undefined;
        const look = () => {
          const now = element.scrollTop;
          still = now > 0 && now === seen.at(-1) ? still + 1 : 0;
          seen.push(now);
          if (changedAt !== undefined) held ??= performance.now() - changedAt;
          else if (now > 20) {
            changedAt = performance.now();
            if (name === 'toggle')
              (document.activeElement as HTMLElement).click();
            else if (name) (globalThis as unknown as Changes)[name]();
          }
          if (still < 15 && seen.length < 600) requestAnimationFrame(look);
          else done({ offsets: seen, held: held ?? 0 });
        };
        requestAnimationFrame(look);
      }),
    change,
  );
  await page.keyboard.press('PageDown');
  return run;
}

for (const scale of [0.73, 1, 1.52])
  it(`scrolls on to where Page Down takes it when the step changes on the way, at ${scale}`, async () => {
    await zoomTo(scale);
    const end = (await pageDown()).at(-1);
    expect(end).toBeGreaterThan(100);
    // A check mark in a row, an error line that comes and goes, and a row that goes.
    for (const change of [
      'toggle',
      '__toggleError',
      '__toggleError',
      '__removeRow',
    ] as const) {
      const offsets = await pageDown(change);
      expect(offsets.at(-1), change).toBe(end);
      expect(offsets, change).toEqual([...offsets].sort((a, b) => a - b));
    }
  });

/** Waits for the list to come to rest and says where the page has it. */
const atRest = () =>
  list().evaluate(
    (element) =>
      new Promise<number>((done) => {
        let last = -1;
        let still = 0;
        const look = () => {
          still = element.scrollTop === last ? still + 1 : 0;
          last = element.scrollTop;
          if (still < 12) requestAnimationFrame(look);
          else done(last);
        };
        requestAnimationFrame(look);
      }),
  );

it('has the list where it is drawn after a zoom on its way, so that a click meets the row it aims at', async () => {
  await page.mouse.move(600, 370);
  const leaps: number[] = [];
  for (let turn = 0; turn < 8; turn++) {
    await zoomTo(1);
    await scrollTo(0);
    await list().getByRole('checkbox').first().focus();
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(10 * turn);
    // WebKit scrolls on while the page is busy, so the page is behind it then.
    await zoomTo(1.27, 370, 50);
    const before = await atRest();
    // WebKit answers the wheel from where it draws the list: had the page it elsewhere, it leaps.
    await page.mouse.wheel(0, 1);
    await expect.poll(scrolledTo).not.toBe(before);
    leaps.push((await scrolledTo()) - before);
  }
  expect(leaps).toEqual(leaps.map(() => 1));
});

it('loses no wheel movement to changes on the way', async () => {
  await zoomTo(1.52);
  await scrollTo(0);
  await page.mouse.move(600, 370);
  for (let turn = 0; turn < 10; turn++) {
    await page.mouse.wheel(0, 30);
    await page.evaluate(() =>
      (globalThis as unknown as Changes).__toggleError(),
    );
  }
  await expect.poll(scrolledTo).toBe(300);
});

it('keeps what is under the pointer there through a pinch', async () => {
  await zoomTo(1);
  await scrollTo(333);
  const row = async () =>
    (await list().getByRole('checkbox', { name: 'App 9' }).boundingBox())!;
  const before = await row();
  const pointer = Math.round(before.y) + 15;
  const into = (pointer - before.y) / before.height;
  for (const scale of [1.14, 1.3, 2.2, 3.1, 1.7, 0.9, 0.6, 0.77, 1]) {
    await zoomTo(scale, pointer);
    const { y, height } = await row();
    // Half a px is the scroll offset's own rounding.
    expect(Math.abs(y + height * into - pointer), `at ${scale}`).toBeLessThan(
      0.52,
    );
  }
  expect(await scrolledTo()).toBe(333);
});

it('lays the rows out beside the scroll bar, at any zoom as at 100%', async () => {
  for (const scale of [1, 0.55, 1.52, 0.73, 3]) {
    await zoomTo(scale);
    // Measured again at this zoom.
    await page.evaluate(() =>
      (globalThis as unknown as Changes).__toggleError(),
    );
    await zoomTo(scale);
    const row = await list().getByRole('checkbox').first().boundingBox();
    expect(row!.width / scale, `at ${scale}`).toBeCloseTo(360 - 8, 1);
  }
});

it('shows no scroll bar, down or across, while every row fits', async () => {
  await zoomTo(1);
  await page.evaluate(() => (globalThis as unknown as Fixture).__setRows(3));
  for (const scale of [1, 0.55, 0.73, 1.52, 3]) {
    await zoomTo(scale);
    const bars = await list().evaluate((element) => [
      element.offsetWidth - element.clientWidth,
      element.offsetHeight - element.clientHeight,
    ]);
    expect(bars, `at ${scale}`).toEqual([0, 0]);
  }
});

for (const [room, scrolls] of [
  [175.6, false],
  [175.4, true],
] as const)
  it(`${scrolls ? 'scrolls' : 'does not scroll'} four rows of 176 px in ${room} px, whatever the zoom rounds them to`, async () => {
    await zoomTo(1);
    await page.evaluate((px) => {
      document.documentElement.style.setProperty('--room', `${px}px`);
      (globalThis as unknown as Fixture).__setRows(4);
      // What changes a list's room in the app is the window.
      dispatchEvent(new Event('resize'));
    }, room);
    for (const scale of [1, 0.55, 0.73, 1.52, 3.17]) {
      await zoomTo(scale);
      const [bar, row] = await list().evaluate((element) => [
        element.offsetWidth - element.clientWidth,
        element.querySelector('button')!.getBoundingClientRect().width,
      ]);
      expect(bar! > 0, `scroll bar at ${scale}`).toBe(scrolls);
      expect(row! / scale, `row at ${scale}`).toBeCloseTo(
        scrolls ? 352 : 360,
        1,
      );
    }
    if (scrolls) return;
    // The wheel is the canvas's then.
    const canvasY = () =>
      page.evaluate(() =>
        document
          .querySelector<HTMLElement>('[data-canvas-sheet]')!
          .style.getPropertyValue('--canvas-y'),
      );
    const before = await canvasY();
    await page.mouse.move(600, 370);
    await page.mouse.wheel(0, 1);
    await expect.poll(canvasY).not.toBe(before);
    expect(await scrolledTo()).toBe(0);
  });
