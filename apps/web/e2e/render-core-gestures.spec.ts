/**
 * Headless Playwright gesture gate on the render-core editor (Task 9e.2b).
 *
 * Drives the REAL editor running on the forked Skia/Rust/WASM renderer
 * with real pointer/keyboard events and asserts each
 * committing gesture mutated the live `WorkspaceDoc`. A gesture that does NOT
 * mutate the doc is a real fork bug → the test FAILS (that's the point).
 *
 * Doc state is read through `window.__designerDebug` (dev-only, installed in
 * `useBootstrapWorkspace`). render-core is asserted loaded by watching for the
 * `render_core.js` WASM-glue fetch; failure to start the canonical renderer fails the suite.
 *
 * Coordinate model: the editor's side/top panels are `position: fixed` and
 * overlay the full-bleed canvas, so gestures must land in the central "safe
 * zone" that is the canvas itself (not a panel). We probe element-from-point
 * once per editor to find that zone, then anchor every gesture inside it.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Gitignored scratch dir for per-gesture screenshots (proof artifacts).
const SHOT_DIR = mkdtempSync(join(tmpdir(), 'rc-gesture-shots-'));

interface DebugNode {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  text?: string;
}

declare global {
  interface Window {
    __designerDebug?: {
      nodeCount: () => number;
      selectedIds: () => string[];
      nodes: () => DebugNode[];
      node: (id: string) => DebugNode | null;
      undoDepth: () => number;
      viewport: () => { x: number; y: number; scale: number };
      resetViewport: () => void;
      activeTool: () => { tool: string; subTool: string | undefined };
      insertImage: (
        src: string,
        box: { x: number; y: number; width: number; height: number },
      ) => Promise<string | null>;
      samplePixel: (
        x: number,
        y: number,
      ) => { r: number; g: number; b: number; a: number } | null;
      settleRender: () => boolean;
    };
  }
}

// A 4×4 solid-red (220,30,30) PNG data URL — distinct from both the light
// background (~0xf5f5f5) and the image placeholder (0xE8E8E8 / gray), so a
// sampled pixel proves the real bitmap painted (not a placeholder, not the bg).
const RED_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGO4IycHRwzEcQDTIxGBFNCZswAAAABJRU5ErkJggg==';

interface EditorHandle {
  /** Canvas top-left in viewport coords + size. */
  box: { x: number; y: number; width: number; height: number };
  /** Camera (pan + zoom) at probe time. */
  vp: { x: number; y: number; scale: number };
  /** Safe-zone center in viewport coords (clear of panels). */
  safe: { cx: number; cy: number };
}

/** Reach a fresh editor on render-core, confirm the WASM glue fetched, probe safe zone. */
async function openEditor(page: Page): Promise<EditorHandle> {
  // Catch the render-core glue fetch as proof the fork is the live backend.
  const renderCoreLoaded = page.waitForResponse(
    (r) => /render_core\.js(\?|$)/.test(r.url()),
    { timeout: 60_000 },
  );

  await page.goto('/drafts');
  await page.getByRole('button', { name: 'New file' }).click();
  await page.waitForURL(/\/editor\//, { timeout: 30_000 });

  await renderCoreLoaded; // blocker-1 LIVE confirmation: render-core is loaded.

  await page.waitForFunction(
    () => typeof window.__designerDebug !== 'undefined',
    null,
    {
      timeout: 30_000,
    },
  );

  // Deterministic camera so world↔screen is stable across the run.
  await page.evaluate(() => window.__designerDebug!.resetViewport());

  const canvas = page.locator('canvas').last();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no bounding box');

  // Probe the safe zone: canvas-local points where the canvas itself is the
  // top element (no panel overlay).
  const probe = await page.evaluate(() => {
    const c = document.querySelector('canvas')!;
    const r = c.getBoundingClientRect();
    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = 40; x < r.width - 40; x += 40) {
      for (let y = 40; y < r.height - 40; y += 40) {
        if (document.elementFromPoint(r.left + x, r.top + y) === c) {
          xs.push(x);
          ys.push(y);
        }
      }
    }
    if (xs.length === 0) return null;
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };
  });
  if (!probe)
    throw new Error('no clear canvas zone found (panels cover the canvas)');

  const vp = await page.evaluate(() => window.__designerDebug!.viewport());
  return {
    box,
    vp,
    safe: {
      cx: box.x + (probe.minX + probe.maxX) / 2,
      cy: box.y + (probe.minY + probe.maxY) / 2,
    },
  };
}

const nodeCount = (page: Page) =>
  page.evaluate(() => window.__designerDebug!.nodeCount());
const selectedIds = (page: Page) =>
  page.evaluate(() => window.__designerDebug!.selectedIds());
const nodes = (page: Page) =>
  page.evaluate(() => window.__designerDebug!.nodes());
const undoDepth = (page: Page) =>
  page.evaluate(() => window.__designerDebug!.undoDepth());

/** Press a single-key tool shortcut (rect=r, move=v, text=t, pen=p). */
async function selectTool(page: Page, key: string) {
  await page.locator('body').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press(key);
}

/**
 * Draw a rect by dragging the rect tool around the safe-zone center.
 * Returns the created node's flat projection.
 */
async function drawRectAtSafe(
  page: Page,
  ed: EditorHandle,
): Promise<DebugNode> {
  await selectTool(page, 'r');
  const { cx, cy } = ed.safe;
  await page.mouse.move(cx - 80, cy - 60);
  await page.mouse.down();
  await page.mouse.move(cx - 20, cy - 10, { steps: 4 });
  await page.mouse.move(cx + 80, cy + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => nodeCount(page)).toBeGreaterThan(0);
  const rect = (await nodes(page)).find((n) => n.type === 'rect');
  if (!rect) throw new Error('rect not created');
  return rect;
}

// Each test opens its OWN fresh editor (own workspace, own render-core engine), so
// they're independent — NOT `mode: 'serial'`. Serial mode halts every later test in
// the file on a single flake AND skips them on retry; with independent tests + the
// config's `retries`, a rare headless-swiftshader timing flake re-runs only that
// one test instead of cascading. `workers: 1` still runs them sequentially.
test.describe('render-core editor — committing gestures', () => {
  test('create: rect tool drag adds a node', async ({ page }) => {
    const ed = await openEditor(page);
    const before = await nodeCount(page);
    const rect = await drawRectAtSafe(page, ed);
    await expect.poll(() => nodeCount(page)).toBe(before + 1);
    expect(rect.type).toBe('rect');
    expect(rect.width).toBeGreaterThan(0);
    await page.screenshot({ path: join(SHOT_DIR, 'create.png') });
  });

  test('select: click selects the rect', async ({ page }) => {
    const ed = await openEditor(page);
    const rect = await drawRectAtSafe(page, ed);

    await selectTool(page, 'v');
    await page.mouse.click(ed.safe.cx, ed.safe.cy);
    await expect.poll(() => selectedIds(page)).toContain(rect.id);
    await page.screenshot({ path: join(SHOT_DIR, 'select.png') });
  });

  test('marquee: drag over empty→node selects it', async ({ page }) => {
    const ed = await openEditor(page);
    const rect = await drawRectAtSafe(page, ed);

    await selectTool(page, 'v');
    // Start above-left of the rect (empty), sweep a box that contains it.
    const sx = ed.safe.cx - 140;
    const sy = ed.safe.cy - 120;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(ed.safe.cx, ed.safe.cy, { steps: 4 });
    await page.mouse.move(ed.safe.cx + 140, ed.safe.cy + 120, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => selectedIds(page)).toContain(rect.id);
    await page.screenshot({ path: join(SHOT_DIR, 'marquee.png') });
  });

  test('drag/move: dragging the rect changes x/y + one undo entry', async ({
    page,
  }) => {
    const ed = await openEditor(page);
    const rect = await drawRectAtSafe(page, ed);
    const startX = rect.x;
    const startY = rect.y;
    const undoBefore = await undoDepth(page);

    await selectTool(page, 'v');
    await page.mouse.move(ed.safe.cx, ed.safe.cy);
    await page.mouse.down();
    await page.mouse.move(ed.safe.cx + 60, ed.safe.cy + 40, { steps: 6 });
    await page.mouse.move(ed.safe.cx + 110, ed.safe.cy + 80, { steps: 6 });
    await page.mouse.up();

    await expect
      .poll(async () => {
        const r = (await nodes(page)).find((n) => n.id === rect.id);
        return !!r && (r.x !== startX || r.y !== startY);
      })
      .toBe(true);
    // Exactly one new undo entry (commit-once on pointerup).
    expect(await undoDepth(page)).toBe(undoBefore + 1);
    await page.screenshot({ path: join(SHOT_DIR, 'drag.png') });
  });

  test('resize: dragging a corner handle changes width/height', async ({
    page,
  }) => {
    const ed = await openEditor(page);
    const rect = await drawRectAtSafe(page, ed);
    const w0 = rect.width;
    const h0 = rect.height;

    await selectTool(page, 'v');
    await page.mouse.click(ed.safe.cx, ed.safe.cy);
    await expect.poll(() => selectedIds(page)).toContain(rect.id);

    // The rect's bottom-right corner in screen coords (selection handle sits there).
    const cornerSx = ed.box.x + ed.vp.x + (rect.x + rect.width) * ed.vp.scale;
    const cornerSy = ed.box.y + ed.vp.y + (rect.y + rect.height) * ed.vp.scale;
    await page.mouse.move(cornerSx, cornerSy);
    await page.mouse.down();
    await page.mouse.move(cornerSx + 60, cornerSy + 50, { steps: 6 });
    await page.mouse.move(cornerSx + 110, cornerSy + 90, { steps: 6 });
    await page.mouse.up();

    await expect
      .poll(async () => {
        const r = (await nodes(page)).find((n) => n.id === rect.id);
        return !!r && (r.width !== w0 || r.height !== h0);
      })
      .toBe(true);
    await page.screenshot({ path: join(SHOT_DIR, 'resize.png') });
  });

  test('rotate: dragging the rotation handle changes rotation', async ({
    page,
  }) => {
    const ed = await openEditor(page);
    const rect = await drawRectAtSafe(page, ed);
    const r0 = rect.rotation;

    await selectTool(page, 'v');
    await page.mouse.click(ed.safe.cx, ed.safe.cy);
    await expect.poll(() => selectedIds(page)).toContain(rect.id);

    // The rotation hot-zone is the band just OUTSIDE a corner (radius
    // [handle/2, handle/2 + SELECTION_ROTATE_ZONE=20] ≈ [4, 24] px) gated on the
    // corner's outward cone. Grab ~11px diagonally beyond the top-right corner
    // (dist ≈ 16 px → inside the band, along the +x/-y outward vector), then
    // swing it for a clear rotation.
    const trSx = ed.box.x + ed.vp.x + (rect.x + rect.width) * ed.vp.scale;
    const trSy = ed.box.y + ed.vp.y + rect.y * ed.vp.scale;
    await page.mouse.move(trSx + 11, trSy - 11);
    await page.mouse.down();
    await page.mouse.move(trSx + 60, trSy + 30, { steps: 8 });
    await page.mouse.move(trSx + 70, trSy + 130, { steps: 10 });
    await page.mouse.up();

    await expect
      .poll(async () => {
        const r = (await nodes(page)).find((n) => n.id === rect.id);
        return !!r && r.rotation !== r0;
      })
      .toBe(true);
    await page.screenshot({ path: join(SHOT_DIR, 'rotate.png') });
  });

  test('text: create a text node and type into it', async ({ page }) => {
    const ed = await openEditor(page);
    const before = await nodeCount(page);

    await selectTool(page, 't');
    await page.mouse.click(ed.safe.cx, ed.safe.cy);
    await expect.poll(() => nodeCount(page)).toBe(before + 1);

    await page.keyboard.type('hello rc', { delay: 40 });
    await page.keyboard.press('Escape');

    await expect
      .poll(async () => {
        const t = (await nodes(page)).find((n) => n.type === 'text');
        return t?.text ?? '';
      })
      .toContain('hello');
    await page.screenshot({ path: join(SHOT_DIR, 'text.png') });
  });

  test('image: an inserted image node paints its real bitmap (not a placeholder)', async ({
    page,
  }) => {
    const ed = await openEditor(page);
    const dpr = await page.evaluate(() => window.devicePixelRatio || 1);

    // Place the image at a world box whose CENTER maps to the safe-zone center
    // (vp reset → scale 1, pan 0, so screen = canvas-origin + world). The safe
    // zone is clear of panels, so the sampled pixel is render-core content.
    const worldCx = (ed.safe.cx - ed.box.x - ed.vp.x) / ed.vp.scale;
    const worldCy = (ed.safe.cy - ed.box.y - ed.vp.y) / ed.vp.scale;
    const W = 120;
    const H = 120;
    const box = { x: worldCx - W / 2, y: worldCy - H / 2, width: W, height: H };

    const before = await nodeCount(page);
    const id = await page.evaluate(
      ([src, b]) =>
        window.__designerDebug!.insertImage(
          src as string,
          b as { x: number; y: number; width: number; height: number },
        ),
      [RED_PNG, box] as const,
    );
    expect(id).toBeTruthy();
    await expect.poll(() => nodeCount(page)).toBe(before + 1);

    // The asset bytes decode + upload + paint asynchronously. Poll the center
    // device pixel until it reads the red bitmap (it starts as a placeholder).
    const devX = Math.round((ed.safe.cx - ed.box.x) * dpr);
    const devY = Math.round((ed.safe.cy - ed.box.y) * dpr);

    await expect
      .poll(
        async () => {
          const px = await page.evaluate(
            ([x, y]) => {
              // Force a fresh painted frame (the GL surface doesn't preserve the
              // drawing buffer), THEN read the pixel off the Skia surface.
              window.__designerDebug!.settleRender();
              return window.__designerDebug!.samplePixel(
                x as number,
                y as number,
              );
            },
            [devX, devY] as const,
          );
          if (!px) return 'no-sample';
          // Red bitmap: r dominant, distinctly NOT the light bg (~245) and NOT
          // the gray placeholder (~232 on every channel).
          const isReddish = px.r > 120 && px.g < 120 && px.b < 120;
          const isBackground = px.r > 200 && px.g > 200 && px.b > 200;
          return isReddish && !isBackground
            ? 'red'
            : `other:${px.r},${px.g},${px.b}`;
        },
        { timeout: 15_000 },
      )
      .toBe('red');

    await page.screenshot({ path: join(SHOT_DIR, 'image.png') });
  });

  test('pen: pen tool clicks create a path node', async ({ page }) => {
    const ed = await openEditor(page);
    const before = await nodeCount(page);

    await selectTool(page, 'p');
    for (const [dx, dy] of [
      [-80, -60],
      [80, -40],
      [120, 80],
    ] as const) {
      await page.mouse.click(ed.safe.cx + dx, ed.safe.cy + dy);
    }
    await page.keyboard.press('Escape');

    await expect.poll(() => nodeCount(page)).toBeGreaterThan(before);
    const all = await nodes(page);
    expect(all.some((n) => n.type === 'path')).toBe(true);
    await page.screenshot({ path: join(SHOT_DIR, 'pen.png') });
  });
});
