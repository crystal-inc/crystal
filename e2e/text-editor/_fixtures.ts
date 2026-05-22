import { test as base, expect, type Page, type Locator } from '@playwright/test';

export interface TextNodeOptions {
  text: string;
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  width?: number;
  height?: number;
  maxLines?: number | null;
}

export interface TextEditorFixture {
  page: Page;
  /** Host div — the element with `transform: scale(...)`. */
  host: Locator;
  /** PM editable div inside host. */
  editable: Locator;
  /** Click on the host at local (host-relative) coords. */
  clickAt(x: number, y: number): Promise<void>;
  /** Double-click at local coords. */
  dblclickAt(x: number, y: number): Promise<void>;
  /** Triple-click at local coords. */
  tripleClickAt(x: number, y: number): Promise<void>;
  /** Drag-select from one local coord to another. */
  dragSelect(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void>;
  /** Press a key combo using Playwright's key syntax. */
  press(combo: string): Promise<void>;
  /** Type a string of characters. */
  type(text: string): Promise<void>;
  /** Read current PM selection range. */
  readSelection(): Promise<{ from: number; to: number }>;
  /** Read the current caret div's bounding rect, or null if none. */
  readCaretRect(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  /** Read all selection-band div rects. */
  readSelectionRects(): Promise<
    Array<{ x: number; y: number; width: number; height: number; isEmpty: boolean }>
  >;
  /** Set the canvas viewport scale (zoom). */
  setViewportScale(scale: number): Promise<void>;
  /** Apply bold across a PM range. */
  applyBoldRange(from: number, to: number): Promise<void>;
  /** Wrap the whole doc in a bullet list. */
  wrapInBulletList(): Promise<void>;
}

interface EditorFixtures {
  editor: (opts: TextNodeOptions) => Promise<TextEditorFixture>;
}

export const test = base.extend<EditorFixtures>({
  editor: async ({ page }, use) => {
    await use(async (opts) => {
      // Navigate directly to a deterministic workspace URL so we bypass the
      // workspace picker. The router parses `/editor/<id>` and PrimaryLayout
      // bootstraps the workspace on mount.
      const workspaceId = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      await page.goto(`/editor/${workspaceId}`);

      await page.waitForFunction(
        () => Boolean((window as unknown as { __glaze_e2e__?: unknown }).__glaze_e2e__),
        undefined,
        { timeout: 20_000 },
      );

      const nodeId = await page.evaluate(async (o) => {
        const api = (window as unknown as {
          __glaze_e2e__: { createTextNode: (opts: TextNodeOptions) => Promise<string> };
        }).__glaze_e2e__;
        return api.createTextNode(o);
      }, opts);
      if (!nodeId) throw new Error('createTextNode returned empty id');

      const host = page.locator('[data-glaze-text-editor-host="true"]').first();
      await host.waitFor({ timeout: 10_000 });
      const editable = host.locator('.ProseMirror');
      await editable.waitFor({ timeout: 10_000 });

      // Wait for the editor to have focus before returning. `editMode.ts`
      // defers `view.focus()` by TWO animation frames to let the auto-resize
      // tick + position effect settle, so a Playwright `keyboard.press` fired
      // immediately after `createTextNode` resolves can land on the wrong
      // target (the body) and never reach PM. Polling for `:focus` is the
      // most reliable signal.
      await page.waitForFunction(
        () => document.activeElement?.classList.contains('ProseMirror') ?? false,
        undefined,
        { timeout: 5_000 },
      );

      async function localToPage(x: number, y: number) {
        const box = await host.boundingBox();
        if (box === null) throw new Error('host has no bounding box');
        return { px: box.x + x, py: box.y + y };
      }

      return {
        page,
        host,
        editable,
        async clickAt(x, y) {
          const { px, py } = await localToPage(x, y);
          await page.mouse.click(px, py);
        },
        async dblclickAt(x, y) {
          const { px, py } = await localToPage(x, y);
          await page.mouse.dblclick(px, py);
        },
        async tripleClickAt(x, y) {
          const { px, py } = await localToPage(x, y);
          await page.mouse.click(px, py, { clickCount: 3 });
        },
        async dragSelect(from, to) {
          const a = await localToPage(from.x, from.y);
          const b = await localToPage(to.x, to.y);
          await page.mouse.move(a.px, a.py);
          await page.mouse.down();
          await page.mouse.move(b.px, b.py, { steps: 8 });
          await page.mouse.up();
        },
        async press(combo) {
          await page.keyboard.press(combo);
        },
        async type(text) {
          await page.keyboard.type(text);
        },
        async readSelection() {
          return page.evaluate(() => {
            const api = (window as unknown as {
              __glaze_e2e__: {
                getPMView: () => { state: { selection: { from: number; to: number } } } | null;
              };
            }).__glaze_e2e__;
            const view = api.getPMView();
            if (view === null) throw new Error('no PM view');
            return { from: view.state.selection.from, to: view.state.selection.to };
          });
        },
        async readCaretRect() {
          const caret = page.locator('.glaze-caret').first();
          if ((await caret.count()) === 0) return null;
          const box = await caret.boundingBox();
          return box
            ? { x: box.x, y: box.y, width: box.width, height: box.height }
            : null;
        },
        async setViewportScale(scale) {
          await page.evaluate((s) => {
            const api = (window as unknown as {
              __glaze_e2e__: { setViewportScale: (n: number) => void };
            }).__glaze_e2e__;
            api.setViewportScale(s);
          }, scale);
        },
        async applyBoldRange(from, to) {
          await page.evaluate(([f, t]) => {
            const api = (window as unknown as {
              __glaze_e2e__: { applyBoldRange: (f: number, t: number) => void };
            }).__glaze_e2e__;
            api.applyBoldRange(f, t);
          }, [from, to] as const);
        },
        async wrapInBulletList() {
          await page.evaluate(() => {
            const api = (window as unknown as {
              __glaze_e2e__: { wrapInBulletList: () => void };
            }).__glaze_e2e__;
            api.wrapInBulletList();
          });
        },
        async readSelectionRects() {
          const rects = page.locator('.glaze-text-selection');
          const count = await rects.count();
          const out: Array<{
            x: number;
            y: number;
            width: number;
            height: number;
            isEmpty: boolean;
          }> = [];
          for (let i = 0; i < count; i++) {
            const el = rects.nth(i);
            const box = await el.boundingBox();
            const isEmpty =
              (await el.getAttribute('data-glaze-empty-marker')) === 'true';
            if (box) {
              out.push({
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
                isEmpty,
              });
            }
          }
          return out;
        },
      };
    });
  },
});

export { expect };
