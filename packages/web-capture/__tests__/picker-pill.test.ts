import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, openPage } from './_chromium';

// The action pill sits in a CLOSED shadow root, so only a real pointer (and the
// DevTools protocol, which pierces closed roots) can reach it. These tests run
// the bundle itself, built from the sources, in Chromium.
let bundle = '';
beforeAll(() => {
  const out = mkdtempSync(join(tmpdir(), 'web-capture-pill-'));
  execFileSync(
    'pnpm',
    [
      'exec',
      'vite',
      'build',
      '--config',
      'vite.bundle.config.ts',
      '--outDir',
      out,
    ],
    { cwd: join(__dirname, '..'), stdio: 'pipe' },
  );
  bundle = readFileSync(join(out, 'webCapture.js'), 'utf8');
}, 60_000);
afterAll(() => closeBrowser());

const HTML = `<!doctype html><body style="margin:0">
  <section id="target" style="position:absolute;left:120px;top:80px;width:240px;height:120px;background:#eee">Card</section>
</body>`;

async function boot({ fakeClock = false } = {}): Promise<{
  page: Page;
  cdp: CDPSession;
}> {
  const page = await openPage(HTML);
  if (fakeClock) await page.clock.install();
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__messages = [];
    w.__pageClicks = 0;
    document.addEventListener('click', () => {
      (w.__pageClicks as number)++;
    });
    w.webkit = {
      messageHandlers: {
        crystalCapture: {
          postMessage(message: unknown) {
            (w.__messages as unknown[]).push(
              JSON.parse(JSON.stringify(message)),
            );
            return Promise.resolve(null);
          },
        },
      },
    };
  });
  await page.addScriptTag({ content: bundle });
  return { page, cdp: await page.context().newCDPSession(page) };
}

const messages = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __messages: Record<string, unknown>[] })
        .__messages,
  );
const pageClicks = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __pageClicks: number }).__pageClicks,
  );

interface DomNode {
  nodeId: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
}

/** A pill button by its text or aria-label, found through closed shadow roots. */
async function pillButton(
  cdp: CDPSession,
  name: string,
): Promise<number | null> {
  const { root } = (await cdp.send('DOM.getDocument', {
    depth: -1,
    pierce: true,
  })) as {
    root: DomNode;
  };
  const visit = (node: DomNode): number | null => {
    if (node.nodeName === 'BUTTON') {
      const attrs = node.attributes ?? [];
      const label = attrs[attrs.indexOf('aria-label') + 1];
      const text = (node.children ?? []).map((c) => c.nodeValue ?? '').join('');
      if ((attrs.includes('aria-label') && label === name) || text === name)
        return node.nodeId;
    }
    for (const child of [
      ...(node.shadowRoots ?? []),
      ...(node.children ?? []),
    ]) {
      const found = visit(child);
      if (found !== null) return found;
    }
    return null;
  };
  return visit(root);
}

async function centerOf(cdp: CDPSession, nodeId: number) {
  const { model } = (await cdp.send('DOM.getBoxModel', { nodeId })) as {
    model: { border: number[] };
  };
  const [x1, y1, , , x3, y3] = model.border as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 };
}

async function realClick(page: Page, cdp: CDPSession, name: string) {
  const id = await pillButton(cdp, name);
  expect(id, `pill button ${name}`).not.toBeNull();
  const { x, y } = await centerOf(cdp, id!);
  await page.mouse.click(x, y);
}

const setBusy = (page: Page, on: boolean) =>
  page.evaluate(
    (value) =>
      (
        window as unknown as {
          __crystalWebCapture: { setBusy(on: boolean): void };
        }
      ).__crystalWebCapture.setBusy(value),
    on,
  );
const actionsOf = async (page: Page) =>
  (await messages(page)).filter((m) => m.type === 'action');

async function pick(page: Page) {
  await page.evaluate(() =>
    (
      window as unknown as {
        __crystalWebCapture: { setPicking(on: boolean): void };
      }
    ).__crystalWebCapture.setPicking(true),
  );
  await page.mouse.click(200, 120);
}

describe('picker action pill (real pointer)', () => {
  it('a real click on Insert or Copy posts the action; page bubbling listeners never see it', async () => {
    const { page, cdp } = await boot();
    await pick(page);
    expect((await messages(page)).at(-1)).toMatchObject({
      type: 'selection',
      selection: { tag: 'section' },
    });
    const clicksBefore = await pageClicks(page);
    await realClick(page, cdp, 'Insert');
    // What the editor does around the operation that press starts.
    await setBusy(page, true);
    await setBusy(page, false);
    await realClick(page, cdp, 'Copy');
    const actions = (await messages(page)).filter((m) => m.type === 'action');
    expect(actions).toEqual([
      { type: 'action', action: 'insert' },
      { type: 'action', action: 'copy' },
    ]);
    expect(await pageClicks(page)).toBe(clicksBefore);
    // A click on the pill is not a page pick: the selection is still the section.
    expect(
      (await messages(page)).filter((m) => m.type === 'selection'),
    ).toHaveLength(1);
    await page.close();
  });

  it('ignores a scripted (untrusted) click on the pill', async () => {
    const { page, cdp } = await boot();
    await pick(page);
    const id = await pillButton(cdp, 'Insert');
    const { object } = (await cdp.send('DOM.resolveNode', { nodeId: id! })) as {
      object: { objectId: string };
    };
    await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: 'function () { this.click(); }',
    });
    expect((await messages(page)).filter((m) => m.type === 'action')).toEqual(
      [],
    );
    await page.close();
  });

  it('works after picking is turned off, and ✕ clears the selection', async () => {
    const { page, cdp } = await boot();
    await pick(page);
    await page.evaluate(() =>
      (
        window as unknown as {
          __crystalWebCapture: { setPicking(on: boolean): void };
        }
      ).__crystalWebCapture.setPicking(false),
    );
    await realClick(page, cdp, 'Copy');
    expect((await messages(page)).at(-1)).toEqual({
      type: 'action',
      action: 'copy',
    });
    await realClick(page, cdp, 'Clear selection');
    expect((await messages(page)).at(-1)).toEqual({
      type: 'selection',
      selection: null,
    });
    expect(await pillButton(cdp, 'Insert')).toBeNull();
    await page.close();
  });

  it('posts nothing while the editor marks the picker busy, and resumes after', async () => {
    const { page, cdp } = await boot();
    await pick(page);
    await setBusy(page, true);
    await realClick(page, cdp, 'Insert');
    await realClick(page, cdp, 'Copy');
    expect((await messages(page)).filter((m) => m.type === 'action')).toEqual(
      [],
    );
    await setBusy(page, false);
    await realClick(page, cdp, 'Copy');
    expect((await messages(page)).filter((m) => m.type === 'action')).toEqual([
      { type: 'action', action: 'copy' },
    ]);
    await page.close();
  });

  // Trusted presses exist only in a real browser, so this runs here rather than
  // in jsdom; Playwright's clock stands in for fake timers.
  it('a posted action holds the pill until the editor answers, or for 3 s at most', async () => {
    const { page, cdp } = await boot({ fakeClock: true });
    await pick(page);
    // Two rapid presses before the editor's setBusy(true) can arrive: one action.
    await realClick(page, cdp, 'Copy');
    await realClick(page, cdp, 'Insert');
    expect(await actionsOf(page)).toEqual([{ type: 'action', action: 'copy' }]);
    // The editor answers: busy for its operation, released on setBusy(false),
    // however long that took.
    await setBusy(page, true);
    await page.clock.runFor(10_000);
    await realClick(page, cdp, 'Insert');
    expect(await actionsOf(page)).toHaveLength(1);
    await setBusy(page, false);
    await realClick(page, cdp, 'Insert');
    expect((await actionsOf(page)).at(-1)).toEqual({
      type: 'action',
      action: 'insert',
    });
    // The editor never answers that one: the hold falls away after 3 s.
    await page.clock.runFor(2_900);
    await realClick(page, cdp, 'Copy');
    expect(await actionsOf(page)).toHaveLength(2);
    await page.clock.runFor(200);
    await realClick(page, cdp, 'Copy');
    expect((await actionsOf(page)).at(-1)).toEqual({
      type: 'action',
      action: 'copy',
    });
    expect(await actionsOf(page)).toHaveLength(3);
    await page.close();
  });
});
