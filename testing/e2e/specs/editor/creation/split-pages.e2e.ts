import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, expect } from '@wdio/globals';
import { createHarness } from '../../../harness/index.ts';
import {
  readNativeCanvasPng,
  readNativePresentation,
  readNativeOutputGeometry,
  readNativeWindowPng,
  readNativeFrameMetrics,
} from '../../../harness/core/native/observation.ts';
import {
  isCurrentScenePresented,
  isNewScenePresentedAfterReload,
} from '../../../harness/core/native/presentation.ts';
import { observedValue, waitUntilValue } from '../../../harness/core/wait.ts';
import {
  readCanvasPixel,
  channelDistance,
} from '../../../harness/editor/visual/canvasPixels.ts';
import { NATIVE_E2E_APP_EXECUTABLE_PATH } from '../../../config/nativeE2EArtifact.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import { skipPendingAccountOnboarding } from '../../../harness/core/lifecycle/onboarding.ts';
import {
  E2E_WORKSPACE_LAUNCHER_NAME,
  prepareScenarioLabel,
} from '../../../harness/core/lifecycle/scenario.ts';
import { createViewportAdapter } from '../../../harness/core/viewport.ts';
import { waitForCompletedCreation } from '../../../harness/editor/creation.ts';

const harness = createHarness();
const ownedSideViewIds = new Set<string>();
let ownedEditorPath: string | null = null;
const element = (selector: string) => browser.$(selector).getElement();
const elements = (selector: string) => browser.$$(selector).getElements();
function pageName(value: string | null): string {
  if (!value) throw new Error('Page needs an accessible name');
  return value;
}
async function panes() {
  return browser.execute(() => {
    const surface = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-work-surface-frame-surface]',
      ),
    ).find((frame) =>
      frame.querySelector('[role="toolbar"][aria-label="Editor tools"]'),
    );
    if (!surface) throw new Error('Shared editor work area unavailable');
    const workArea = surface.getBoundingClientRect();
    return Array.from(
      document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
    ).map((root) => {
      const rect = root.getBoundingClientRect();
      return {
        id: root.dataset.canvasView!,
        outputId: root.dataset.canvasOutput ?? root.dataset.canvasView!,
        nativeReady: root.dataset.canvasOutput !== undefined,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        workArea: {
          x: workArea.x,
          y: workArea.y,
          width: workArea.width,
          height: workArea.height,
        },
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        dpr: window.devicePixelRatio,
      };
    });
  });
}
async function presented(id = 'main-canvas') {
  return waitUntilValue(
    async () => observedValue(await readNativePresentation(id)),
    isCurrentScenePresented,
    { description: `native output ${id} current scene presentation` },
  );
}
async function assertGeometry(id: string) {
  await browser.waitUntil(
    async () =>
      (await panes()).find((pane) => pane.id === id)?.nativeReady === true,
    { timeoutMsg: `owned physical output for view ${id} to become available` },
  );
  const { dom, native } = await waitUntilValue(
    async () => {
      const current = await panes();
      const dom = current.find((pane) => pane.id === id)!;
      const native = await readNativeOutputGeometry(dom.outputId);
      const side = current.find((pane) => pane.id !== 'main-canvas');
      return observedValue({
        dom,
        native,
        openingSettled:
          !side ||
          Math.abs(
            side.x + side.width - (side.workArea.x + side.workArea.width),
          ) < 1,
      });
    },
    ({ dom, native, openingSettled }) =>
      openingSettled &&
      !native.hidden &&
      Math.abs(native.cssX - dom.x) < 1 &&
      Math.abs(native.cssY - dom.y) < 1 &&
      Math.abs(native.width - dom.width) < 1 &&
      Math.abs(native.height - dom.height) < 1 &&
      Math.abs(native.deviceWidth - Math.round(dom.width * dom.dpr)) <= 1 &&
      Math.abs(native.deviceHeight - Math.round(dom.height * dom.dpr)) <= 1,
    { description: `actual native ${id} current frame/drawable congruence` },
  );
  expect(native.dpr).toBe(dom.dpr);
  try {
    const presentation = await presented(dom.outputId);
    console.info(
      '[split-native-geometry]',
      JSON.stringify({ dom, native, presentation }),
    );
  } catch (error) {
    try {
      console.info(
        '[split-missing-full-receipt]',
        JSON.stringify({
          dom,
          native,
          presentation: await readNativePresentation(dom.outputId),
          metrics1: await readNativeFrameMetrics(dom.outputId),
          metrics2: await readNativeFrameMetrics(dom.outputId),
          limits:
            'Generation ACK is not display. Only Full frames receive current-scene display receipts; counters include Partial submits. ReadPresentationState re-arms dirty when background exists; metrics arm native GPU timing. No sampler/drain invoked in this diagnostic.',
        }),
      );
    } catch (diagnosticError) {
      console.info(
        '[split-presentation-diagnostic-error]',
        String(diagnosticError),
      );
    }
    throw error;
  }
  return dom;
}
async function originalPage() {
  const tabs = await elements('[role="tab"][data-page-tab-id]');
  return pageName(await tabs[0]!.getAttribute('title'));
}
async function addSidePage() {
  const original = await originalPage();
  await harness.input.clickControl(
    await element('button[aria-label="Add page"]'),
  );
  await browser.waitUntil(
    async () => (await elements('[role="tab"][data-page-tab-id]')).length === 2,
    { timeoutMsg: 'second Page created by public action' },
  );
  const name = pageName(
    await (
      await elements('[role="tab"][data-page-tab-id]')
    )[1]!.getAttribute('title'),
  );
  await harness.editor.selectPage(original);
  return name;
}
async function openBeside(name: string) {
  ownedEditorPath = await browser.execute(() => window.location.pathname);
  const tab = await element(`[role="tab"][title="${name}"]`);
  await harness.editor.contextMenu.openOn(tab);
  await harness.editor.contextMenu.select(['Open beside main']);
  await browser.waitUntil(async () => (await panes()).length === 2, {
    timeoutMsg: 'both production canvas views mounted',
  });
  const side = (await panes()).find((pane) => pane.id !== 'main-canvas')!;
  ownedSideViewIds.add(side.id);
  await assertGeometry('main-canvas');
  return await assertGeometry(side.id);
}
const SIDE_CLOSE_SELECTOR =
  '[role="tablist"][aria-label="Side views"] > div:has(> button[role="tab"][aria-selected="true"]) > button[title="Close view"]';
const SIDE_CARD_SELECTOR =
  '[role="tablist"][aria-label="Side views"] button[role="tab"]';
async function closeSelectedSideCard() {
  const viewId = (await panes()).find((pane) => pane.id !== 'main-canvas')!.id;
  if (!ownedSideViewIds.has(viewId))
    throw new Error('Split test must close only its own Side view');
  const before = (await elements(SIDE_CARD_SELECTOR)).length;
  const tabBounds = await browser.execute((selector: string) => {
    const tab = document.querySelector<HTMLElement>(
      `${selector}[aria-selected="true"]`,
    );
    if (!tab) throw new Error('The Side card to close must be selected');
    const rect = tab.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, SIDE_CARD_SELECTOR);
  await harness.input.movePointerTo(tabBounds);
  const close = await element(SIDE_CLOSE_SELECTOR);
  await close.waitForDisplayed();
  await harness.input.clickControl(close);
  await browser.waitUntil(
    async () => (await elements(SIDE_CARD_SELECTOR)).length === before - 1,
    {
      timeoutMsg:
        'the selected Side view card closes through its own public control',
    },
  );
  ownedSideViewIds.delete(viewId);
}
async function closeSide() {
  await closeSelectedSideCard();
  await browser.waitUntil(
    async () =>
      (await panes()).length === 1 &&
      (await readNativeOutputGeometry()).liveAdditionalOutputs === 0,
    { timeoutMsg: 'side output and view resources released' },
  );
  await assertGeometry('main-canvas');
}
async function nodeRect(id: string, name = 'Rectangle 1'): Promise<Rect> {
  await browser.waitUntil(async () =>
    browser.execute(
      (id: string, name: string) =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-canvas-view]'))
          .find((root) => root.dataset.canvasView === id)
          ?.querySelector(`[role="treeitem"][aria-label="${name}"]`) != null,
      id,
      name,
    ),
  );
  return browser.execute(
    (id: string, name: string) => {
      const root = Array.from(
        document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
      ).find((root) => root.dataset.canvasView === id)!;
      const rect = root
        .querySelector(`[role="treeitem"][aria-label="${name}"]`)!
        .getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    },
    id,
    name,
  );
}
async function firstNodeRect(viewId: string): Promise<Rect> {
  return browser.execute((id: string) => {
    const root = Array.from(
      document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
    ).find((root) => root.dataset.canvasView === id)!;
    const rect = root
      .querySelector('[role="treeitem"]')!
      .getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, viewId);
}
async function draw(rect: Rect, offsetX = 100, offsetY = 130) {
  await harness.editor.setPanels('closed');
  await harness.editor.selectTool('rectangle');
  await harness.input.dragBounds({
    bounds: { x: rect.x + offsetX, y: rect.y + offsetY, width: 80, height: 60 },
    from: { x: 0, y: 0 },
    to: { x: 1, y: 1 },
  });
  // Selection can reveal the persisted inspector after the empty-state setup.
  // Keep the split canvas camera/input precondition free of floating chrome.
  await harness.editor.setPanels('closed');
}
function footprint() {
  const processes = execFileSync('/bin/ps', ['-axo', 'pid=,rss=,command='], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.includes(NATIVE_E2E_APP_EXECUTABLE_PATH));
  if (processes.length !== 1)
    throw new Error(
      `Expected one owned native app process, found ${processes.length}`,
    );
  const fields = processes[0]!.trim().split(/\s+/);
  return { pid: Number(fields[0]), rssKiB: Number(fields[1]) };
}

describe('same-workspace split Pages', () => {
  before(async () => {
    // The existing native pointer gate completes the same optional fixture
    // onboarding questions through public controls before preparing its scene.
    await browser.waitUntil(
      async () =>
        browser.execute(
          (labels: string[]) => {
            const mounted = new Set(
              Array.from(document.querySelectorAll('button')).flatMap(
                (button) => [
                  button.getAttribute('aria-label'),
                  button.textContent?.trim(),
                ],
              ),
            );
            return (
              document.querySelector(
                'form[aria-label="Account onboarding"]',
              ) !== null || labels.some((label) => mounted.has(label))
            );
          },
          [E2E_WORKSPACE_LAUNCHER_NAME, prepareScenarioLabel('empty')],
        ),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg:
          'fixture onboarding or existing scenario controls to materialize',
      },
    );
    if (
      await browser.execute(
        () =>
          document.querySelector('form[aria-label="Account onboarding"]') !==
          null,
      )
    )
      await skipPendingAccountOnboarding(
        harness.target,
        harness.automationProfile,
        harness.input,
      );
  });
  afterEach(async () => {
    try {
      if (ownedSideViewIds.size === 0) return;
      if (
        (await browser.execute(() => window.location.pathname)) !==
        ownedEditorPath
      ) {
        const link = await element(`a[href="${ownedEditorPath}"]`);
        await link.waitForDisplayed();
        await harness.input.clickControl(link);
      }
      const restore = await element('button[aria-label="Restore split"]');
      if (await restore.isExisting()) await harness.input.clickControl(restore);
      await browser.waitUntil(
        async () => (await elements(SIDE_CARD_SELECTOR)).length > 0,
        { timeoutMsg: 'owned Side cards are materialized for public cleanup' },
      );
      while (ownedSideViewIds.size > 0) {
        if (!(await element(SIDE_CLOSE_SELECTOR)).isExisting())
          await harness.input.clickControl(
            (await elements(SIDE_CARD_SELECTOR))[0]!,
          );
        if ((await elements(SIDE_CARD_SELECTOR)).length === 1)
          await closeSide();
        else await closeSelectedSideCard();
      }
    } finally {
      ownedSideViewIds.clear();
      ownedEditorPath = null;
    }
  });
  it('uses real native output geometry/pixels/input, independent cameras and selections, shared creation and safe side text', async () => {
    await harness.app.prepareScenario('empty', {
      viewport: { x: 0, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('closed');
    const viewport = createViewportAdapter(harness.target);
    const originalSize = await viewport.size();
    await assertGeometry('main-canvas');
    await viewport.withSize(
      {
        width: originalSize.innerWidth + 60,
        height: originalSize.innerHeight + 40,
      },
      async () => {
        await assertGeometry('main-canvas');
      },
    );
    await assertGeometry('main-canvas');
    const mainPageName = await originalPage();
    const name = await addSidePage();
    const sidePageId = await (
      await element(`[role="tab"][data-page-tab-id][title="${name}"]`)
    ).getAttribute('data-page-tab-id');
    if (!sidePageId)
      throw new Error('The Side Page must have an observable identity');
    const side = await openBeside(name);
    await viewport.withSize(
      {
        width: originalSize.innerWidth + 60,
        height: originalSize.innerHeight + 40,
      },
      async () => {
        await assertGeometry('main-canvas');
        await assertGeometry(side.id);
      },
    );
    await assertGeometry('main-canvas');
    await assertGeometry(side.id);
    const main = (await panes()).find((pane) => pane.id === 'main-canvas')!;
    expect(
      (await elements('[role="toolbar"][aria-label="Editor tools"]')).length,
    ).toBe(1);
    const visible = await harness.editor.canvas.bounds();
    const toolbar = await browser.execute(() => {
      const rect = document
        .querySelector('[role="toolbar"][aria-label="Editor tools"]')!
        .getBoundingClientRect();
      return { x: rect.x, width: rect.width };
    });
    expect(
      Math.abs(
        toolbar.x + toolbar.width / 2 - (visible.x + side.x + side.width) / 2,
      ),
    ).toBeLessThan(1);
    console.info(
      '[split-workarea-observation]',
      JSON.stringify({
        main,
        side,
        visible,
        toolbar,
        reported: await browser.execute(
          () =>
            document.querySelector<HTMLInputElement>(
              '[aria-label="E2E canvas visible rect"]',
            )!.value,
        ),
      }),
    );
    // Side occupies one third of the shell opening; native output widths are
    // verified above independently from the DOM and actual Metal pixels below.
    expect(Math.abs(side.width * 3 - visible.width * 1.5)).toBeLessThanOrEqual(
      3,
    );
    await draw(side);
    await presented(side.outputId);
    const sideNode = await nodeRect(side.id);
    const sidePng = await readNativeCanvasPng(side.outputId);
    const fill = readCanvasPixel(sidePng, {
      x: (sideNode.x + sideNode.width / 2 - side.x) / side.width,
      y: (sideNode.y + sideNode.height / 2 - side.y) / side.height,
    });
    const background = readCanvasPixel(sidePng, { x: 0.02, y: 0.02 });
    expect(channelDistance(fill, background)).toBeGreaterThan(5);
    await draw(main, 320, 220);
    await presented();
    const mainBefore = await nodeRect(main.id);
    const sideBefore = await nodeRect(side.id);
    await harness.input.wheel(side, {
      deltaX: 60,
      deltaY: 45,
      at: { x: 0.4, y: 0.4 },
    });
    await browser.waitUntil(
      async () => (await nodeRect(side.id)).x !== sideBefore.x,
    );
    expect(await nodeRect(main.id)).toEqual(mainBefore);
    const pannedNode = await nodeRect(side.id);
    await waitUntilValue(
      async () =>
        observedValue(
          readCanvasPixel(await readNativeCanvasPng(side.outputId), {
            x: (pannedNode.x + pannedNode.width / 2 - side.x) / side.width,
            y: (pannedNode.y + pannedNode.height / 2 - side.y) / side.height,
          }),
        ),
      (pixel) => channelDistance(pixel, fill) <= 5,
      {
        description:
          'side input reaches correct native pixels at new camera location',
      },
    );
    const sidePanned = await nodeRect(side.id);
    await harness.input.wheel(side, {
      deltaY: -80,
      whileHolding: ['Control'],
      at: { x: 0.4, y: 0.4 },
    });
    await browser.waitUntil(
      async () =>
        Math.abs((await nodeRect(side.id)).width - sidePanned.width) > 1,
    );
    expect(await nodeRect(main.id)).toEqual(mainBefore);
    await harness.input.clickBounds({
      x: mainBefore.x + 10,
      y: mainBefore.y + 10,
      width: 1,
      height: 1,
    });
    expect(
      await (
        await element(
          `[data-canvas-view="${main.id}"] [role="treeitem"][aria-label="Rectangle 1"]`,
        )
      ).getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      await (
        await element(
          `[data-canvas-view="${side.id}"] [role="treeitem"][aria-label="Rectangle 1"]`,
        )
      ).getAttribute('aria-selected'),
    ).toBe('true');
    await harness.editor.selectTool('text');
    await harness.input.clickBounds(side, { at: { x: 0.22, y: 0.55 } });
    await harness.editor.text.waitForActive();
    const textBounds = await browser.execute(() => {
      const rect = document
        .querySelector('[contenteditable="true"]')!
        .getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    expect(textBounds.x).toBeGreaterThanOrEqual(side.x);
    expect(textBounds.x).toBeLessThan(side.x + side.width);
    expect(textBounds.y).toBeGreaterThanOrEqual(side.y);
    await harness.editor.text.type('Reference only');
    await harness.editor.text.waitForContent('Reference only');
    const sideTextId = await browser.execute((viewId: string) => {
      const editing = document.querySelector(
        `[data-canvas-view="${viewId}"] [role="treeitem"][aria-description="Editing"]`,
      );
      if (!editing)
        throw new Error('The authored Side text must be observable');
      return editing.getAttribute('data-node-id');
    }, side.id);
    expect(sideTextId).toBeTruthy();
    await harness.input.clickControl(
      await element('button[aria-label="Add page"]'),
    );
    await browser.waitUntil(
      async () =>
        (await elements('[role="tab"][data-page-tab-id]')).length === 3,
    );
    // Add page intentionally activates Main; the Side text remains authored.
    await harness.editor.text.waitForInactive();
    await harness.input.clickControl(
      await element(
        '[role="toolbar"][aria-label="Editor tools"] button[aria-label="Move"]',
      ),
    );
    const committedTextBounds = await waitUntilValue(
      async () =>
        observedValue(
          await browser.execute(
            (viewId: string, textId: string | null) => {
              const text = document.querySelector(
                `[data-canvas-view="${viewId}"] [role="treeitem"][data-node-id="${textId}"]`,
              );
              if (!text)
                throw new Error(
                  'The committed Side text must remain observable',
                );
              const rect = text.getBoundingClientRect();
              return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
              };
            },
            side.id,
            sideTextId,
          ),
        ),
      (rect) => rect.width > 0 && rect.height > 0,
      { description: 'committed Side text has its rendered hit area' },
    );
    await harness.input.doubleClick(committedTextBounds);
    await harness.editor.text.waitForActive();
    await harness.editor.text.waitForContent('Reference only');
    await harness.input.keyboard.press('Meta+ArrowRight');
    await harness.editor.text.type(' continued');
    await harness.editor.text.waitForContent('Reference only continued');
    await harness.editor.selectPage(mainPageName);
    // Native tab activation may focus the tab; Side's authored editor survives.
    await harness.editor.text.waitForContent('Reference only continued');
    await harness.input.clickBounds(committedTextBounds);
    await harness.editor.text.waitForActive();
    expect(await nodeRect(main.id)).toEqual(mainBefore);
    expect(
      await (
        await element('[contenteditable="true"]')
      ).getAttribute('aria-label'),
    ).toBe('Text editor');
    await harness.input.clickBounds({
      x: mainBefore.x + 10,
      y: mainBefore.y + 10,
      width: 1,
      height: 1,
    });
    await harness.editor.text.waitForInactive();
    await presented(side.outputId);
    const mainPng = await readNativeCanvasPng(main.id);
    expect(
      channelDistance(
        readCanvasPixel(mainPng, {
          x: (mainBefore.x + mainBefore.width / 2) / main.width,
          y: (mainBefore.y + mainBefore.height / 2) / main.height,
        }),
        readCanvasPixel(mainPng, { x: 0.02, y: 0.02 }),
      ),
    ).toBeGreaterThan(5);
    await harness.editor.selectTool('rectangle');
    await harness.input.dragBounds({
      bounds: {
        x: side.x - 45,
        y: side.y + side.height * 0.65,
        width: 60,
        height: 70,
      },
      from: { x: 1, y: 0 },
      to: { x: 0, y: 1 },
    });
    await waitForCompletedCreation(side.id);
    const edgeNode = await browser.execute((viewId: string) => {
      const root = Array.from(
        document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
      ).find((root) => root.dataset.canvasView === viewId)!;
      const node = root.querySelector(
        '[role="treeitem"][aria-selected="true"]',
      )!;
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, side.id);
    expect(edgeNode.x).toBeLessThan(side.x);
    expect(edgeNode.x + edgeNode.width).toBeGreaterThan(side.x);
    await presented(side.outputId);
    const windowPng = await readNativeWindowPng();
    for (const sample of [
      { id: main.id, pane: main, node: mainBefore },
      { id: side.id, pane: side, node: edgeNode },
    ]) {
      const geometry = await readNativeOutputGeometry(sample.pane.outputId);
      const left = Math.max(sample.node.x, sample.pane.x);
      const right = Math.min(
        sample.node.x + sample.node.width,
        sample.pane.x + sample.pane.width,
      );
      const top = Math.max(sample.node.y, sample.pane.y);
      const bottom = Math.min(
        sample.node.y + sample.node.height,
        sample.pane.y + sample.pane.height,
      );
      expect(right).toBeGreaterThan(left);
      expect(bottom).toBeGreaterThan(top);
      const local = {
        x: (left + right) / 2 - sample.pane.x,
        y: (top + bottom) / 2 - sample.pane.y,
      };
      const composed = readCanvasPixel(windowPng, {
        x: (geometry.windowX + local.x) / geometry.windowWidth,
        y: (geometry.windowTopY + local.y) / geometry.windowHeight,
      });
      const localPng = await readNativeCanvasPng(sample.pane.outputId);
      const rendered = readCanvasPixel(localPng, {
        x: local.x / sample.pane.width,
        y: local.y / sample.pane.height,
      });
      expect(channelDistance(composed, rendered)).toBeLessThanOrEqual(5);
      console.info(
        '[split-compositor-pixel]',
        JSON.stringify({
          outputId: sample.id,
          local,
          geometry,
          composed,
          rendered,
        }),
      );
    }
    const edgeY = edgeNode.y + edgeNode.height / 2;
    const sideGeometry = await readNativeOutputGeometry(side.outputId);
    const mainGeometry = await readNativeOutputGeometry(main.outputId);
    expect(sideGeometry.masksToBounds).toBe(true);
    const sideImage = await readNativeCanvasPng(side.outputId);
    const mainImage = await readNativeCanvasPng(main.outputId);
    const inside = readCanvasPixel(windowPng, {
      x: (sideGeometry.windowX + 6) / sideGeometry.windowWidth,
      y: (sideGeometry.windowTopY + edgeY - side.y) / sideGeometry.windowHeight,
    });
    const insideExpected = readCanvasPixel(sideImage, {
      x: 6 / side.width,
      y: (edgeY - side.y) / side.height,
    });
    const outside = readCanvasPixel(windowPng, {
      x: (sideGeometry.windowX - 6) / sideGeometry.windowWidth,
      y: (sideGeometry.windowTopY + edgeY - side.y) / sideGeometry.windowHeight,
    });
    const outsideExpected = readCanvasPixel(mainImage, {
      x: (side.x - 6 - main.x) / main.width,
      y: (edgeY - main.y) / main.height,
    });
    expect(channelDistance(inside, insideExpected)).toBeLessThanOrEqual(5);
    expect(channelDistance(outside, outsideExpected)).toBeLessThanOrEqual(5);
    expect(channelDistance(inside, outside)).toBeGreaterThan(5);
    console.info(
      '[split-native-clipping]',
      JSON.stringify({
        edgeNode,
        sideGeometry,
        mainGeometry,
        inside,
        insideExpected,
        outside,
        outsideExpected,
      }),
    );
    const evidenceDirectory = process.env.CRYSTAL_E2E_NATIVE_EVIDENCE_DIR;
    if (evidenceDirectory) {
      mkdirSync(evidenceDirectory, { recursive: true });
      writeFileSync(join(evidenceDirectory, 'split-compositor.png'), windowPng);
    }
    await closeSide();
    // The additional Page can share its default title; reopen the exact authored Page.
    await harness.input.clickControl(
      await element(`[role="tab"][data-page-tab-id="${sidePageId}"]`),
    );
    await browser.waitUntil(
      async () =>
        (await elements('[data-canvas-view="main-canvas"] [role="treeitem"]'))
          .length >= 2,
      { timeoutMsg: 'closed side Page still contains authored shape and text' },
    );
    await presented();
  });

  it('restores native split cards, partition and independent cameras through current-session reload and Dashboard return', async () => {
    // The existing E2E WebView is incognito. This proves an in-place reload;
    // production process restart requires the persistent profile and remains deferred.
    await harness.app.prepareScenario('empty', {
      viewport: { x: 0, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('closed');
    const editorPath = await browser.execute(() => window.location.pathname);
    const name = await addSidePage();
    let side = await openBeside(name);
    let main = (await panes()).find((pane) => pane.id === 'main-canvas')!;
    await draw(main, 280, 220);
    await draw(side);
    await presented(main.outputId);
    await presented(side.outputId);
    const separator = await element(
      '[role="separator"][aria-label="Resize side canvas"]',
    );
    await harness.input.clickControl(separator);
    await harness.input.keyboard.press('ArrowLeft');
    main = await assertGeometry(main.id);
    side = await assertGeometry(side.id);
    main = (await panes()).find((pane) => pane.id === main.id)!;
    const partition = await separator.getAttribute('aria-valuenow');
    const beforePan = await nodeRect(side.id);
    await harness.input.wheel(side, {
      deltaX: 40,
      deltaY: 30,
      at: { x: 0.4, y: 0.4 },
    });
    await browser.waitUntil(
      async () => (await nodeRect(side.id)).x !== beforePan.x,
    );
    const mainCameraBounds = await nodeRect(main.id);
    const sideCameraBounds = await nodeRect(side.id);
    const sideFill = readCanvasPixel(await readNativeCanvasPng(side.outputId), {
      x:
        (sideCameraBounds.x + sideCameraBounds.width / 2 - side.x) / side.width,
      y:
        (sideCameraBounds.y + sideCameraBounds.height / 2 - side.y) /
        side.height,
    });
    await harness.input.clickControl(
      await element('button[aria-label="Maximize side view"]'),
    );
    await browser.waitUntil(async () =>
      (await element('button[aria-label="Restore split"]')).isDisplayed(),
    );
    await harness.app.session.reloadCurrentSession();
    await browser.waitUntil(
      async () =>
        (await element('button[aria-label="Restore split"]')).isDisplayed(),
      {
        timeoutMsg:
          'saved Side maximize and active card restored after the real current-session reload',
      },
    );
    expect((await panes()).find((pane) => pane.id !== main.id)!.id).toBe(
      side.id,
    );
    await harness.input.clickControl(
      await element('button[aria-label="Restore split"]'),
    );
    await browser.waitUntil(async () =>
      (
        await element('[role="separator"][aria-label="Resize side canvas"]')
      ).isDisplayed(),
    );
    expect(
      await (
        await element('[role="separator"][aria-label="Resize side canvas"]')
      ).getAttribute('aria-valuenow'),
    ).toBe(partition);
    main = await assertGeometry(main.id);
    side = await assertGeometry(side.id);
    await presented(main.outputId);
    await presented(side.outputId);
    expect(await nodeRect(main.id)).toEqual(mainCameraBounds);
    expect(await nodeRect(side.id)).toEqual(sideCameraBounds);
    const restoredFill = readCanvasPixel(
      await readNativeCanvasPng(side.outputId),
      {
        x:
          (sideCameraBounds.x + sideCameraBounds.width / 2 - side.x) /
          side.width,
        y:
          (sideCameraBounds.y + sideCameraBounds.height / 2 - side.y) /
          side.height,
      },
    );
    expect(channelDistance(restoredFill, sideFill)).toBeLessThanOrEqual(5);
    await harness.input.clickControl(
      await element('button[aria-label="Go to dashboard"]'),
    );
    const returnLinkSelector = `a[href="${editorPath}"]`;
    await browser.waitUntil(
      async () => (await element(returnLinkSelector)).isDisplayed(),
      {
        timeoutMsg:
          'the current canonical workspace is available on the actual Dashboard',
      },
    );
    await harness.input.clickControl(await element(returnLinkSelector));
    await browser.waitUntil(async () => (await panes()).length === 2, {
      timeoutMsg:
        'retained Side card returns with the Main document after Dashboard navigation',
    });
    expect((await panes()).find((pane) => pane.id !== main.id)!.id).toBe(
      side.id,
    );
    main = await assertGeometry(main.id);
    side = await assertGeometry(side.id);
    expect(await nodeRect(main.id)).toEqual(mainCameraBounds);
    expect(await nodeRect(side.id)).toEqual(sideCameraBounds);
    // A fresh edit must land on the restored current Page, rather than resurrect a stored scene.
    await draw(side, 180, 240);
    await browser.waitUntil(async () =>
      browser.execute((viewId: string) => {
        const root = Array.from(
          document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
        ).find((value) => value.dataset.canvasView === viewId)!;
        return root.querySelectorAll('[role="treeitem"]').length === 2;
      }, side.id),
    );
    expect(
      await browser.execute(
        () =>
          document
            .querySelector('[data-canvas-view="main-canvas"]')!
            .querySelectorAll('[role="treeitem"]').length,
      ),
    ).toBe(1);
    await presented(side.outputId);
  });

  it('records matched actual native hosting/resource lifecycle controls for one versus two copies of the text scene', async () => {
    await harness.app.prepareScenario('text-properties', {
      viewport: { x: 0, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('closed');
    const original = await originalPage();
    const beforeTabs = await elements('[role="tab"][data-page-tab-id]');
    const beforeIds = await Promise.all(
      Array.from(beforeTabs, (tab) => tab.getAttribute('data-page-tab-id')),
    );
    await harness.editor.contextMenu.openOn(
      await element(`[role="tab"][title="${original}"]`),
    );
    await harness.editor.contextMenu.select(['Duplicate']);
    await browser.waitUntil(
      async () =>
        (await elements('[role="tab"][data-page-tab-id]')).length ===
        beforeIds.length + 1,
    );
    const afterTabs = await elements('[role="tab"][data-page-tab-id]');
    const newTabs = (
      await Promise.all(
        Array.from(afterTabs, async (tab) => ({
          tab,
          id: await tab.getAttribute('data-page-tab-id'),
        })),
      )
    ).filter(({ id }) => !beforeIds.includes(id));
    expect(newTabs).toHaveLength(1);
    const duplicate = pageName(await newTabs[0]!.tab.getAttribute('title'));
    await harness.editor.selectPage(original);
    await presented();
    const controls: unknown[] = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      const controlPane = (await panes())[0]!;
      const controlBefore = await presented();
      const controlCameraBefore = await firstNodeRect(controlPane.id);
      const controlStart = performance.now();
      await harness.input.wheel(controlPane, {
        deltaX: 40,
        deltaY: 30,
        at: { x: 0.4, y: 0.4 },
      });
      const controlPresentation = await waitUntilValue(
        async () => observedValue(await readNativePresentation()),
        (state) => isNewScenePresentedAfterReload(controlBefore, state),
        { description: 'the measured single-view input generation to present' },
      );
      const controlCameraAfter = await firstNodeRect(controlPane.id);
      expect(controlCameraAfter.x).not.toBe(controlCameraBefore.x);
      expect(controlCameraAfter.y).not.toBe(controlCameraBefore.y);
      controls.push({
        cycle,
        mode: 'single',
        cameraBefore: controlCameraBefore,
        cameraAfter: controlCameraAfter,
        elapsedInputAndObservationMs: performance.now() - controlStart,
        footprint: footprint(),
        geometry: await readNativeOutputGeometry(),
        presentation: controlPresentation,
      });
      const openStart = performance.now();
      const side = await openBeside(duplicate);
      controls.push({
        cycle,
        mode: 'split-open',
        elapsedOpenAndObservationMs: performance.now() - openStart,
        footprint: footprint(),
        geometry: await readNativeOutputGeometry(side.outputId),
        presentation: await presented(side.outputId),
      });
      const inputBefore = await presented(side.outputId);
      const sideCameraBefore = await firstNodeRect(side.id);
      const inputStart = performance.now();
      await harness.input.wheel(side, {
        deltaX: 40,
        deltaY: 30,
        at: { x: 0.4, y: 0.4 },
      });
      const presentation = await waitUntilValue(
        async () => observedValue(await readNativePresentation(side.outputId)),
        (state) => isNewScenePresentedAfterReload(inputBefore, state),
        { description: 'the measured side input generation to present' },
      );
      const sideCameraAfter = await firstNodeRect(side.id);
      expect(sideCameraAfter.x).not.toBe(sideCameraBefore.x);
      expect(sideCameraAfter.y).not.toBe(sideCameraBefore.y);
      controls.push({
        cycle,
        mode: 'split-active',
        cameraBefore: sideCameraBefore,
        cameraAfter: sideCameraAfter,
        elapsedInputAndObservationMs: performance.now() - inputStart,
        footprint: footprint(),
        presentation,
      });
      const closeStart = performance.now();
      await closeSide();
      controls.push({
        cycle,
        mode: 'single-restored',
        elapsedCloseAndObservationMs: performance.now() - closeStart,
        footprint: footprint(),
        geometry: await readNativeOutputGeometry(),
        presentation: await presented(),
      });
    }
    console.info(
      '[split-native-matched-controls]',
      JSON.stringify({
        profile: harness.automationProfile.id,
        controls,
        limits:
          'Elapsed observations include harness input/IPC/polling. RSS is process resident memory, including unified-memory mappings; it does not establish GPU reclaim. Sparse typography fixture and 3 cycles are bounded evidence, not final memory/cadence/latency policy.',
      }),
    );
  });
});
