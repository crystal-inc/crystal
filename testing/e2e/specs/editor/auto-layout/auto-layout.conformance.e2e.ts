import { expect } from '@wdio/globals';
import {
  AUTO_LAYOUT_FLOWS,
  type AutoLayoutFlow,
} from '../../../conformance/autoLayoutConformance.ts';
import {
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { Point } from '../../../harness/core/input/input.ts';
import { observedValue, waitUntilValue } from '../../../harness/core/wait.ts';
import {
  waitForSpacing,
  waitForUniformPadding,
  setUniformPadding,
} from '../../../harness/editor/autoLayoutPanel.ts';
import {
  beginResize,
  cancelSpacingKnobDrag,
  dragSpacingKnob,
  waitForNodeBounds,
} from '../../../harness/editor/autoLayoutCanvas.ts';
import { channelDistance } from '../../../harness/editor/visual/canvasPixels.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';
import { selectFramePreset } from '../../../harness/editor/creation.ts';
import {
  TOKENS_FIXTURE,
  applyTokenFromMenu,
  closeTokensPanel,
  openTokensPanel,
  openTokenForm,
  prepareTokensLibrary,
  saveTokenForm,
  waitForTokenBinding,
} from '../tokens/_tokensTestKit.ts';

const title = (id: AutoLayoutFlow['id']): string => {
  const entry = AUTO_LAYOUT_FLOWS.find((flow) => flow.id === id);
  if (!entry) throw new Error(`Missing Auto Layout flow ${id}`);
  return `${id}: ${entry.title}`;
};
const bounds = async (h: Harness, name: string) =>
  (await h.editor.node(name)).bounds();
const size = async (h: Harness, name: string) =>
  (await h.editor.node(name)).localSize();
const select = (h: Harness, path: readonly [string, ...string[]]) =>
  h.editor.selectLayerPath(path);
// The panel can reflect a commit before the canvas accessibility tree
// publishes the new selection and geometry, especially in an occluded window.
async function selectedName(h: Harness, previous?: string): Promise<string> {
  const [name] = await waitUntilValue(
    async () => observedValue(await h.editor.selectedNames()),
    (names) => names.length === 1 && names[0] !== previous,
    { description: 'one newly selected layer after wrapping or duplicating' },
  );
  if (!name) throw new Error('Expected one selected layer');
  return name;
}
async function waitForSize(
  h: Harness,
  name: string,
  expected: { width: number; height: number },
) {
  await waitUntilValue(
    async () => observedValue(await size(h, name)),
    (current) =>
      current.width === expected.width && current.height === expected.height,
    { description: `${name} to report ${expected.width} × ${expected.height}` },
  );
}
async function fitSelectedAt100(h: Harness): Promise<void> {
  // The zoom menu disappears while the inspector owns the right column.
  // Centre the pointer because the 100% shortcut uses it as the anchor.
  await h.editor.canvas.movePointerTo();
  await h.input.keyboard.press('Shift+2');
  await h.input.keyboard.press('Meta+0');
}
/** One executed observation may prove several requirements, without repeating UI reads. */
async function evidence(
  id: string,
  observe: () => void | Promise<void>,
): Promise<void> {
  if (!id) throw new Error('Missing release observation id');
  await observe();
}

describe('Auto Layout current-contract product conformance', () => {
  const h = createHarness();
  async function prepare(): Promise<void> {
    await h.app.prepareScenario('auto-layout-conformance');
    await h.editor.setPanels('open');
  }

  it(title('F1'), async () => {
    await prepare();
    await select(h, ['AL Plain Frame']);
    const before = await bounds(h, 'AL Plain Frame');
    await h.input.keyboard.press('Shift+a');
    await evidence('AL-CREATE-EMPTY', async () => {
      expect(await bounds(h, 'AL Plain Frame')).toEqual(before);
      await (await h.editor.property('Width sizing')).waitForValue('fixed');
      await (await h.editor.property('Height sizing')).waitForValue('fixed');
      await (await h.editor.property('Gap')).waitForValue('10');
      await waitForUniformPadding(h, '10');
      await (await h.editor.property('Clip content')).waitForValue('true');
      await (
        await h.editor.appearance('fill').item(1).control('color')
      ).waitForValue('#ffffff');
    });

    await select(h, ['AL Inferred Host']);
    const hostBefore = await bounds(h, 'AL Inferred Host');
    // The panel uses the same creation policy; do not replay the shortcut here.
    await (await h.editor.property('Horizontal layout')).click();
    await evidence('AL-CREATE-INFERRED', async () => {
      await waitForSize(h, 'AL Inferred Host', {
        width: 500,
        height: 300,
      });
      expect(await bounds(h, 'AL Inferred Host')).toMatchObject({
        x: hostBefore.x,
        y: hostBefore.y,
      });
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('99');
      await (
        await h.editor.property('Padding top and bottom')
      ).waitForValue('126');
      await (await h.editor.property('Width sizing')).waitForValue('fixed');
      await (await h.editor.property('Height sizing')).waitForValue('fixed');
    });
    await select(h, ['AL Inferred Host', 'AL Inferred Inner']);
    await evidence('AL-CREATE-NONRECURSIVE', async () => {
      await h.editor.waitForPosition({ x: 99, y: 126 });
      await waitForSize(h, 'AL Inferred Inner', {
        width: 100,
        height: 40,
      });
      await waitForAbsentByAccessibleName(h.target, h.automationProfile, 'Gap');
      await select(h, [
        'AL Inferred Host',
        'AL Inferred Inner',
        'AL Inferred Leaf',
      ]);
      await h.editor.waitForPosition({ x: 10, y: 10 });
    });

    await evidence('AL-CREATE-OPPOSITE-EDGES', async () => {
      const first = 'AL Contract Row 1';
      const last = 'AL Contract Row 3';
      await select(h, [last]);
      await h.editor.addLayerPathToSelection([first]);
      await h.editor.waitForSelectedNames([first, last]);
      await h.input.keyboard.press('Shift+a');
      const toolbar = await selectedName(h);
      await waitForSpacing(h, 'between');
      await (await h.editor.property('Width sizing')).waitForValue('fixed');
      await (await h.editor.property('Height sizing')).waitForValue('hug');
      await (await h.editor.property('Width')).setNumber(260);
      const origin = await waitForNodeBounds(h, toolbar, { width: 260 });
      await waitForNodeBounds(h, first, { x: origin.x });
      await waitForNodeBounds(h, last, { x: origin.x + 240 });
      await (await h.editor.property('Vertical layout')).click();
      await waitForSpacing(h, 'fixed');
      await (await h.editor.property('Gap')).waitForValue('120');
      await waitForSize(h, toolbar, { width: 260, height: 160 });
      await h.input.keyboard.press('Meta+z');
      await waitForSpacing(h, 'between');
      await waitForSize(h, toolbar, { width: 260, height: 20 });
    });

    await evidence('AL-CREATE-AFTER-CONTENT', async () => {
      for (const preset of [false, true]) {
        await h.app.prepareScenario('selection-transforms', {
          viewport: { x: -3500, y: 0, scale: 0.5 },
        });
        await h.editor.setPanels('open');
        await h.editor.selectTool('frame');
        if (preset) {
          await selectFramePreset(h.target, h.automationProfile, h.input, {
            name: 'Desktop',
            width: 1440,
            height: 900,
          });
        } else {
          await h.input.dragBoundsBy(
            { x: 469, y: 244, width: 2, height: 2 },
            { x: 720, y: 450 },
          );
        }
        const name = preset ? 'Desktop 1' : 'Frame 1';
        await h.editor.waitForSelectedNames([name]);
        const screen = await waitForNodeBounds(h, name, {
          width: 720,
          height: 450,
        });
        await h.input.keyboard.press('r');
        await h.input.dragBoundsBy(
          { x: screen.x + 55, y: screen.y + 55, width: 2, height: 2 },
          { x: 90, y: 60 },
        );
        await h.editor.waitForSelectedNames(['Rectangle 1']);
        const initial = await waitForNodeBounds(h, 'Rectangle 1', {
          width: 90,
          height: 60,
        });
        await select(h, [name]);
        await h.editor.waitForSelectedNames([name]);
        await h.input.keyboard.press('Shift+a');
        await (await h.editor.property('Width sizing')).waitForValue('fixed');
        await (await h.editor.property('Height sizing')).waitForValue('fixed');
        await waitForNodeBounds(h, 'Rectangle 1', initial);
        await select(h, [name, 'Rectangle 1']);
        await (await h.editor.property('Width')).setNumber(260);
        await waitForNodeBounds(h, 'Rectangle 1', { ...initial, width: 130 });
        await waitForNodeBounds(h, name, screen);
        await select(h, [name]);
        await (await h.editor.property('Height sizing')).chooseOption('Hug');
        await (await h.editor.property('Width sizing')).waitForValue('fixed');
        await waitForNodeBounds(h, name, {
          width: 720,
          height: initial.height + 2 * (initial.y - screen.y),
        });
      }
    });
    await evidence('AL-CREATE-SHORT-ROW', async () => {
      await h.app.prepareScenario('selection-transforms', {
        viewport: { x: -3500, y: 0, scale: 1 },
      });
      await h.editor.setPanels('open');
      await h.editor.selectTool('frame');
      await h.input.dragBoundsBy(
        { x: 579, y: 299, width: 2, height: 2 },
        { x: 228, y: 128 },
      );
      const frame = 'Frame 1';
      await h.editor.waitForSelectedNames([frame]);
      const origin = await waitForNodeBounds(h, frame, {
        width: 228,
        height: 128,
      });
      const positions = [
        [12, 16],
        [84, 16],
        [156, 16],
        [12, 72],
        [84, 72],
      ] as const;
      for (const [i, [x, y]] of positions.entries()) {
        await h.input.keyboard.press('r');
        await h.input.dragBoundsBy(
          { x: origin.x + x - 1, y: origin.y + y - 1, width: 2, height: 2 },
          { x: 60, y: 40 },
        );
        await h.editor.waitForSelectedNames([`Rectangle ${i + 1}`]);
      }
      await select(h, [frame]);
      await h.editor.waitForSelectedNames([frame]);
      await h.input.keyboard.press('Shift+a');
      await (await h.editor.property('Wrap')).waitForValue('true');
      await (await h.editor.property('Gap')).waitForValue('12');
      await (await h.editor.property('Row gap')).waitForValue('16');
      for (const [i, [x, y]] of positions.entries())
        await waitForNodeBounds(h, `Rectangle ${i + 1}`, {
          x: origin.x + x,
          y: origin.y + y,
        });
      await (await h.editor.property('Height')).setNumber(200);
      await (await h.editor.property('Center Center alignment')).click();
      await waitForNodeBounds(h, 'Rectangle 1', {
        x: origin.x + 12,
        y: origin.y + 52,
      });
      await waitForNodeBounds(h, 'Rectangle 4', {
        x: origin.x + 48,
        y: origin.y + 108,
      });
      await waitForNodeBounds(h, 'Rectangle 5', {
        x: origin.x + 120,
        y: origin.y + 108,
      });
    });
  });

  it(title('F2'), async () => {
    await prepare();
    await select(h, ['AL Loose One']);
    await h.input.keyboard.press('Shift+a');
    const single = await selectedName(h, 'AL Loose One');
    await evidence('AL-WRAP-SINGLE', async () => {
      expect(single).not.toBe('AL Loose One');
      await waitForSize(h, single, { width: 70, height: 50 });
      await (await h.editor.property('Width sizing')).waitForValue('hug');
      await (await h.editor.property('Height sizing')).waitForValue('hug');
      await waitForUniformPadding(h, '10');
      await (await h.editor.property('Clip content')).waitForValue('false');
      expect(await h.editor.appearance('fill').count()).toBe(0);
      await select(h, [single, 'AL Loose One']);
    });

    // Convert the middle subject first, then include that AL with two primitives.
    await select(h, ['AL Contract Row 2']);
    // The layer list updates before the canvas tree. An earlier wrapper can
    // still be its lone reported selection until this row is published.
    await h.editor.waitForSelectedNames(['AL Contract Row 2']);
    await h.input.keyboard.press('Shift+a');
    const middle = await selectedName(h, 'AL Contract Row 2');
    await (await h.editor.property('Gap')).setNumber(17);
    await select(h, ['AL Contract Row 1']);
    await h.editor.addLayerPathToSelection([middle]);
    await h.editor.addLayerPathToSelection(['AL Contract Row 3']);
    await h.editor.waitForSelectedNames([
      'AL Contract Row 1',
      middle,
      'AL Contract Row 3',
    ]);
    await h.input.keyboard.press('Shift+a');
    const multi = await selectedName(h);
    await evidence('AL-WRAP-AUTO', async () => {
      await waitForSpacing(h, 'fixed');
      await (await h.editor.property('Gap')).waitForValue('40');
      await (await h.editor.property('Width sizing')).waitForValue('hug');
      await (await h.editor.property('Height sizing')).waitForValue('hug');
      await waitForSize(h, multi, { width: 160, height: 40 });
      const items = await Promise.all(
        ['AL Contract Row 1', middle, 'AL Contract Row 3'].map((name) =>
          bounds(h, name),
        ),
      );
      expect(items[1]!.x - items[0]!.x).toBe(60);
      expect(items[2]!.x - items[1]!.x).toBe(80);
      expect(
        await h.editor.layerTreeOrder([
          [multi, 'AL Contract Row 1'],
          [multi, middle],
          [multi, 'AL Contract Row 3'],
        ]),
      ).toEqual(['AL Contract Row 3', middle, 'AL Contract Row 1']);
      await select(h, [multi, middle]);
      await (await h.editor.property('Gap')).waitForValue('17');
    });
    await select(h, [multi]);
    await h.editor.waitForSelectedNames([multi]);
    await h.input.keyboard.press('Shift+a');
    const outer = await selectedName(h, multi);
    await evidence('AL-WRAP-NEST', async () => {
      expect(outer).not.toBe(multi);
      await select(h, [outer, multi]);
      await waitForSpacing(h, 'fixed');
      await (await h.editor.property('Gap')).waitForValue('40');
      await waitForSize(h, multi, { width: 160, height: 40 });
    });

    await select(h, ['AL Scope A', 'AL Scope A Child 1']);
    await h.editor.addLayerPathToSelection([
      'AL Scope A',
      'AL Scope A Child 2',
    ]);
    await h.editor.addLayerPathToSelection(['AL Scope B', 'AL Scope B Child']);
    await h.editor.waitForSelectedNames([
      'AL Scope A Child 1',
      'AL Scope A Child 2',
      'AL Scope B Child',
    ]);
    await h.input.keyboard.press('Shift+a');
    const scoped = await waitUntilValue(
      async () => observedValue(await h.editor.selectedNames()),
      (names) => names.length === 2 && names.includes('AL Scope B Child'),
      { description: 'one wrapper and the existing frame in the second scope' },
    );
    const siblingWrapper = scoped.find((name) => name !== 'AL Scope B Child');
    if (!siblingWrapper) throw new Error('Missing scope-local wrapper');
    await evidence('AL-WRAP-SCOPES', async () => {
      expect(scoped).toHaveLength(2);
      expect(scoped).toContain('AL Scope B Child');
      await select(h, ['AL Scope A', siblingWrapper, 'AL Scope A Child 1']);
      await select(h, ['AL Scope A', siblingWrapper, 'AL Scope A Child 2']);
      await select(h, ['AL Scope B', 'AL Scope B Child']);
      await (await h.editor.property('Gap')).waitForValue('10');
      for (const parent of ['AL Scope A', 'AL Scope B']) {
        await select(h, [parent]);
        await waitForAbsentByAccessibleName(
          h.target,
          h.automationProfile,
          'Gap',
        );
      }
    });
    await evidence('AL-HISTORY-ATOMIC', async () => {
      await h.input.keyboard.press('Meta+z');
      await select(h, ['AL Scope A', 'AL Scope A Child 1']);
      await select(h, ['AL Scope A', 'AL Scope A Child 2']);
      await select(h, ['AL Scope B', 'AL Scope B Child']);
      await waitForAbsentByAccessibleName(h.target, h.automationProfile, 'Gap');
      await h.input.keyboard.press('Meta+Shift+z');
      await select(h, ['AL Scope A', siblingWrapper, 'AL Scope A Child 1']);
      await select(h, ['AL Scope B', 'AL Scope B Child']);
      await (await h.editor.property('Gap')).waitForValue('10');
    });
  });

  it(title('F3'), async () => {
    await prepare();
    await select(h, ['AL Horizontal']);
    await (await h.editor.property('Width sizing')).chooseOption('Hug');
    await (await h.editor.property('Width')).setNumber(250);
    await evidence('AL-SIZING-MANUAL', async () => {
      await (await h.editor.property('Width sizing')).waitForValue('fixed');
      await waitForSize(h, 'AL Horizontal', {
        width: 250,
        height: 80,
      });
    });
    // A child Fill on a Hug axis must resolve the dependency cycle at the parent.
    await (await h.editor.property('Width sizing')).chooseOption('Hug');
    await select(h, ['AL Horizontal', 'AL H B']);
    await (await h.editor.property('Width sizing')).chooseOption('Fill');
    await evidence('AL-SIZING-FILL', async () => {
      await (await h.editor.property('Width sizing')).waitForValue('fill');
      await select(h, ['AL Horizontal']);
      await (await h.editor.property('Width sizing')).waitForValue('fixed');
      await waitForSize(h, 'AL H B', { width: 60, height: 60 });
    });
    await select(h, ['AL Lifecycle', 'AL Lifecycle Child']);
    await (await h.editor.property('Opacity')).setNumber(0);
    await evidence('AL-PARTICIPATION-OPACITY', async () => {
      await (await h.editor.property('Opacity')).waitForValue('0');
      await waitForSize(h, 'AL Lifecycle', { width: 70, height: 50 });
    });
    await h.input.keyboard.press('Meta+Shift+h');
    await waitForUniqueByAccessibleName(
      h.target,
      h.automationProfile,
      'Show layer AL Lifecycle Child',
    );
    await evidence('AL-EMPTY-MEMORY', async () => {
      await waitForSize(h, 'AL Lifecycle', { width: 70, height: 50 });
    });
    await h.input.keyboard.press('Meta+Shift+h');
    await waitForUniqueByAccessibleName(
      h.target,
      h.automationProfile,
      'Hide layer AL Lifecycle Child',
    );
    await (await h.editor.property('Width')).setNumber(80);
    await evidence('AL-EMPTY-RESUME', async () => {
      await waitForSize(h, 'AL Lifecycle', { width: 100, height: 50 });
    });
    await select(h, ['AL Empty Insets']);
    await setUniformPadding(h, 100);
    await evidence('AL-EMPTY-INSETS', async () => {
      await waitForSize(h, 'AL Empty Insets', {
        width: 200,
        height: 200,
      });
    });
  });

  it(title('F4'), async () => {
    // Both subjects live at x=1200. Keep the right padding knob clear of
    // Properties at 100%, independent of the zoom shortcut's pointer anchor.
    await h.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: -660, y: 120, scale: 1 },
    });
    await h.editor.setPanels('open');
    const frame = 'AL Controls';
    await select(h, [frame]);
    await h.editor.waitForSelectedNames([frame]);
    const origin = await bounds(h, frame);
    await (await h.editor.property('Gap')).setNumber(20);
    await evidence('AL-PANEL-GAP', async () => {
      await (await h.editor.property('Gap')).waitForValue('20');
      await waitForNodeBounds(h, 'AL Control B', {
        x: origin.x + 70,
        y: origin.y + 10,
      });
    });
    await (await h.editor.property('Vertical layout')).click();
    await evidence('AL-PANEL-DIRECTION', async () => {
      await waitForNodeBounds(h, 'AL Control B', {
        x: origin.x + 10,
        y: origin.y + 70,
      });
    });
    await (await h.editor.property('Center Center alignment')).click();
    await evidence('AL-PANEL-ALIGN', async () => {
      await waitForNodeBounds(h, 'AL Control A', {
        x: origin.x + 130,
        y: origin.y + 70,
      });
      await waitForNodeBounds(h, 'AL Control C', {
        x: origin.x + 130,
        y: origin.y + 190,
      });
      await h.input.keyboard.press('ArrowRight');
      await waitForNodeBounds(h, 'AL Control A', {
        x: origin.x + 250,
        y: origin.y + 70,
      });
      await h.input.keyboard.press('a');
      await waitForNodeBounds(h, 'AL Control A', {
        x: origin.x + 10,
        y: origin.y + 70,
      });
      await h.input.keyboard.press('ArrowRight');
      await waitForNodeBounds(h, 'AL Control A', {
        x: origin.x + 130,
        y: origin.y + 70,
      });
    });
    // Approved UX: top/left always grow with +delta. Right/bottom grow
    // inward under Fixed (-delta), outward under Hug (+delta).
    // Keep all six examples: these are distinct direction contracts.
    await dragSpacingKnob(h, frame, 'top padding', { x: 0, y: 5 });
    await evidence('AL-PADDING-TOP', async () => {
      await (
        await h.editor.property('Padding top and bottom')
      ).waitForValue('15, 10');
    });
    await dragSpacingKnob(h, frame, 'left padding', { x: 5, y: 0 });
    await evidence('AL-PADDING-LEFT', async () => {
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('15, 10');
    });
    await evidence('AL-PADDING-RIGHT', async () => {
      await dragSpacingKnob(h, frame, 'right padding', { x: -15, y: 0 });
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('15, 25');
      await waitForSize(h, frame, { width: 300, height: 300 });
      await waitForNodeBounds(h, 'AL Control A', { x: origin.x + 125 });

      await (await h.editor.property('Width sizing')).chooseOption('Hug');
      await dragSpacingKnob(h, frame, 'right padding', { x: 10, y: 0 });
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('15, 35');
      await waitForSize(h, frame, { width: 90, height: 300 });
      await waitForNodeBounds(h, 'AL Control A', { x: origin.x + 15 });
    });
    await evidence('AL-PADDING-BOTTOM', async () => {
      await dragSpacingKnob(h, frame, 'bottom padding', { x: 0, y: -5 });
      await (
        await h.editor.property('Padding top and bottom')
      ).waitForValue('15');
      await waitForSize(h, frame, { width: 90, height: 300 });

      await (await h.editor.property('Height sizing')).chooseOption('Hug');
      await dragSpacingKnob(h, frame, 'bottom padding', { x: 0, y: 10 });
      await (
        await h.editor.property('Padding top and bottom')
      ).waitForValue('15, 25');
      await waitForSize(h, frame, { width: 90, height: 200 });
      await waitForNodeBounds(h, 'AL Control A', { y: origin.y + 15 });
    });
    await cancelSpacingKnobDrag(h, frame, 'gap 1', { x: 0, y: 12 });
    await evidence('AL-CANCEL-ESCAPE', async () => {
      await (await h.editor.property('Gap')).waitForValue('20');
      await waitForNodeBounds(h, 'AL Control C', { y: origin.y + 135 });
    });
    await dragSpacingKnob(h, frame, 'gap 1', { x: 0, y: 10 });
    await evidence('AL-CANCEL-NEXT-DRAG', async () => {
      expect((await size(h, frame)).height).toBe(220);
      await (await h.editor.property('Gap')).waitForValue('30');
      await waitForNodeBounds(h, 'AL Control A', { y: origin.y + 15 });
      await waitForNodeBounds(h, 'AL Control C', { y: origin.y + 155 });
    });
    await evidence('AL-WRAP-GAP-ALIGN', async () => {
      const a = 'AL Contract Row 1';
      const b = 'AL Contract Row 2';
      const c = 'AL Contract Row 3';
      await select(h, [c]);
      await h.editor.addLayerPathToSelection([a]);
      await h.editor.addLayerPathToSelection([b]);
      await h.editor.waitForSelectedNames([a, b, c]);
      await h.input.keyboard.press('Shift+a');
      const row = await selectedName(h);
      // Three 20px squares with 20px and 80px of air between them.
      await (await h.editor.property('Gap')).waitForValue('50');
      await waitForSize(h, row, { width: 160, height: 20 });
      const origin = await bounds(h, row);
      const at = (name: string, x: number, y: number) =>
        waitForNodeBounds(h, name, { x: origin.x + x, y: origin.y + y });
      await at(b, 70, 0);
      await (await h.editor.property('Wrap')).click();
      await (await h.editor.property('Row gap')).waitForValue('50');
      await at(c, 140, 0);
      await (await h.editor.property('Row gap')).setNumber(12);
      await (await h.editor.property('Width')).setNumber(120);
      await waitForSize(h, row, { width: 120, height: 52 });
      await at(c, 0, 32);
      await (await h.editor.property('Row gap mode')).chooseOption('Auto');
      await (await h.editor.property('Height sizing')).waitForValue('fixed');
      await (await h.editor.property('Height')).setNumber(140);
      await at(c, 0, 120);
      await (await h.editor.property('Row gap mode')).chooseOption('12');
      await (await h.editor.property('Center Center alignment')).click();
      await at(a, 15, 44);
      await at(b, 85, 44);
      await at(c, 50, 76);
      await h.input.keyboard.press('ArrowRight');
      await at(c, 100, 76);
      await h.input.keyboard.press('ArrowDown');
      await at(a, 30, 88);
      await at(c, 100, 120);
      await (await h.editor.property('Center Center alignment')).click();
      await h.input.keyboard.press('x');
      await waitForSpacing(h, 'between');
      await at(b, 50, 60);
      await h.input.keyboard.press('x');
      await waitForSpacing(h, 'fixed');
      await at(c, 50, 76);
      await (await h.editor.property('Gap')).setNumber(20);
      await at(c, 90, 60);
      await (await h.editor.property('Width')).setNumber(90);
      await at(a, 15, 44);
      await at(b, 55, 44);
      await at(c, 35, 76);
      await h.input.keyboard.press('Meta+z');
      await at(c, 90, 60);
      await (await h.editor.property('Row gap')).waitForValue('12');
      await (await h.editor.property('Width')).setNumber(90);
      await at(c, 35, 76);
      await (await h.editor.property('Wrap')).click();
      await waitForAbsentByAccessibleName(
        h.target,
        h.automationProfile,
        'Row gap',
      );
      await at(a, -5, 60);
      await at(c, 75, 60);
      await (await h.editor.property('Wrap')).click();
      await (await h.editor.property('Gap')).waitForValue('20');
      await (await h.editor.property('Row gap')).waitForValue('12');
      await at(c, 35, 76);
    });
  });

  it(title('F5'), async () => {
    await prepare();
    await select(h, ['AL Wrapped']);
    await fitSelectedAt100(h);
    const wrapped = await bounds(h, 'AL Wrapped');
    const resize = await beginResize(h, 'AL Wrapped', 'right', {
      x: -20,
      y: 0,
    });
    await resize.release();
    await evidence('AL-RESIZE-WRAP', async () => {
      await waitForSize(h, 'AL Wrapped', { width: 140, height: 160 });
      await waitForNodeBounds(h, 'AL W B', {
        x: wrapped.x + 10,
        y: wrapped.y + 80,
      });
      await waitForNodeBounds(h, 'AL W D', {
        x: wrapped.x + 10,
        y: wrapped.y + 220,
      });
    });
    await select(h, ['AL Text Parent', 'AL Text Auto Height']);
    await fitSelectedAt100(h);
    const parentBefore = await size(h, 'AL Text Parent');
    const siblingBefore = await bounds(h, 'AL Text Fixed');
    await (await h.editor.node('AL Text Auto Height')).doubleClick();
    await h.editor.text.waitForActive();
    await h.editor.text.selectAll();
    const text =
      'This longer paragraph wraps into several lines and makes its parent grow while moving the next sibling down.';
    await h.editor.text.type(text);
    await h.editor.text.waitForContent(text);
    await h.input.keyboard.press('Escape');
    await h.editor.text.waitForInactive();
    await evidence('AL-TEXT-REFLOW', async () => {
      await waitUntilValue(
        async () => observedValue(await size(h, 'AL Text Parent')),
        (current) => current.height > parentBefore.height,
        { description: 'text reflow to grow the Hug parent' },
      );
      expect((await bounds(h, 'AL Text Fixed')).y).toBeGreaterThan(
        siblingBefore.y,
      );
      expect((await size(h, 'AL Text Auto Height')).width).toBe(100);
    });
    await select(h, ['AL Nested Outer', 'AL Nested Inner', 'AL Nested A']);
    await (await h.editor.property('Width')).setNumber(80);
    await evidence('AL-NESTED-RETAIN', async () => {
      await select(h, ['AL Nested Outer', 'AL Nested Inner']);
      await (await h.editor.property('Width sizing')).waitForValue('hug');
      await (await h.editor.property('Height sizing')).waitForValue('hug');
      await (await h.editor.property('Gap')).waitForValue('10');
      await (await h.editor.property('Wrap')).waitForValue('true');
      expect((await size(h, 'AL Nested Inner')).width).toBe(210);
      expect((await size(h, 'AL Nested Outer')).width).toBe(230);
    });
  });

  it(title('F6'), async () => {
    await prepareTokensLibrary(h);
    await closeTokensPanel(h);
    await select(h, [TOKENS_FIXTURE.instanceA]);
    await h.editor.waitForSelectedNames([TOKENS_FIXTURE.instanceA]);
    const instanceBefore = await size(h, TOKENS_FIXTURE.instanceA);
    await h.input.keyboard.press('Shift+a');
    const wrapper = await selectedName(h, TOKENS_FIXTURE.instanceA);
    await evidence('AL-INSTANCE-WRAP', async () => {
      expect(wrapper).not.toBe(TOKENS_FIXTURE.instanceA);
      await select(h, [wrapper, TOKENS_FIXTURE.instanceA]);
      expect(await size(h, TOKENS_FIXTURE.instanceA)).toEqual(instanceBefore);
      expect(
        await (await h.editor.property('Instance options')).enabled(),
      ).toBe(true);
      expect(Number(await (await h.editor.property('Gap')).value())).toBe(10);
      await waitForUniformPadding(h, '10');
      expect(
        await (await h.editor.property('Horizontal layout')).enabled(),
      ).toBe(false);
    });
    // Edit the occurrence through the real panel; the other instance keeps its source values.
    await (await h.editor.property('Gap')).setNumber(17);
    await (await h.editor.property('Padding left and right')).setNumber(14);
    await select(h, [
      wrapper,
      TOKENS_FIXTURE.instanceA,
      TOKENS_FIXTURE.componentLayer,
    ]);
    await h.editor.waitForPosition({ x: 14, y: 10 });
    await select(h, [TOKENS_FIXTURE.instanceB]);
    await (await h.editor.property('Gap')).waitForValue('10');
    await waitForUniformPadding(h, '10');
    await select(h, [TOKENS_FIXTURE.autoFrame]);
    await openTokensPanel(h);
    await applyTokenFromMenu(h, 'spacing.lg', ['Gap']);
    const form = await openTokenForm(h, 'spacing.lg');
    await (await form.property('Value')).typeValue('44');
    await saveTokenForm(form);
    await closeTokensPanel(h);
    await evidence('AL-TOKEN-REFLOW', async () => {
      await waitForTokenBinding(h, 'Gap', 'spacing.lg');
      const a = await bounds(h, TOKENS_FIXTURE.autoItemA);
      await waitForNodeBounds(h, TOKENS_FIXTURE.autoItemB, { x: a.x + 104 });
    });
    await h.input.keyboard.press('Meta+d');
    const copy = await selectedName(h, TOKENS_FIXTURE.autoFrame);
    await (await h.editor.property('Padding left and right')).setNumber(30);
    await evidence('AL-DUPLICATE-ISOLATION', async () => {
      expect(copy).not.toBe(TOKENS_FIXTURE.autoFrame);
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('30');
      await select(h, [TOKENS_FIXTURE.autoFrame]);
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('20');
    });
    await h.app.session.reloadCurrentSession();
    await h.editor.setPanels('open');
    await evidence('AL-PERSISTENCE', async () => {
      await select(h, [copy]);
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('30');
      await select(h, [TOKENS_FIXTURE.autoFrame]);
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('20');
      await (await h.editor.property('Gap')).waitForValue('44');
      const a = await bounds(h, TOKENS_FIXTURE.autoItemA);
      expect((await bounds(h, TOKENS_FIXTURE.autoItemB)).x - a.x).toBe(104);
      await select(h, [wrapper, TOKENS_FIXTURE.instanceA]);
      expect(
        await (await h.editor.property('Instance options')).enabled(),
      ).toBe(true);
      await (await h.editor.property('Gap')).waitForValue('17');
      await (
        await h.editor.property('Padding left and right')
      ).waitForValue('14');
    });
  });

  it(title('F7'), async () => {
    // Keep both destinations, their growth samples and the free layer inside
    // the canvas at 1:1, independent of the previous zoom anchor.
    await h.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: -1700, y: -800, scale: 1 },
    });
    await h.editor.setPanels('open');
    const child = 'AL Drop Child';
    const a = await bounds(h, 'AL Drop A');
    const b = await bounds(h, 'AL Drop B');
    const loose = await bounds(h, child);
    await select(h, [child]);

    const canvas = h.editor.canvas;
    const childPaint = await canvas.rectPixel(loose);
    const markerBlue = { r: 13, g: 153, b: 255, a: 255 };
    const tolerance = 6;
    // Both growth samples are on flat paint. White frame fill differs from the
    // default light canvas by five channel values.
    const growthTolerance = 2;
    const dragTo = async (
      { x, y }: Point,
      arrival?: { frame: Point; marker: Point; normal: Point; growth: Point },
    ) => {
      const node = await h.editor.node(child);
      const start = await node.bounds();
      const destination = {
        x: x - start.width / 2,
        y: y - start.height / 2,
        width: start.width,
        height: start.height,
      };
      const background = await canvas.rectPixel(destination);
      const expectedCarry = arrival
        ? {
            r: Math.round((background.r + childPaint.r) / 2),
            g: Math.round((background.g + childPaint.g) / 2),
            b: Math.round((background.b + childPaint.b) / 2),
            a: 255,
          }
        : childPaint;
      expect(channelDistance(background, expectedCarry)).toBeGreaterThan(
        tolerance,
      );
      if (arrival)
        expect(channelDistance(childPaint, expectedCarry)).toBeGreaterThan(
          tolerance,
        );

      const growth = arrival && {
        rect: {
          x: arrival.growth.x - 1,
          y: arrival.growth.y - 1,
          width: 2,
          height: 2,
        },
        fill: await canvas.pointPixel(arrival.frame),
        before: await canvas.pointPixel(arrival.growth),
      };
      if (growth)
        expect(channelDistance(growth.before, growth.fill)).toBeGreaterThan(
          2 * growthTolerance,
        );

      const held = await node.beginDragBy({
        x: x - start.x - start.width / 2,
        y: y - start.y - start.height / 2,
      });
      try {
        await canvas.waitForRectPixel(destination, expectedCarry, {
          tolerance,
        });
        if (arrival && growth) {
          // Either side of the centre can carry the full 2 px stroke after
          // screen coordinates are quantized by the capture and readback paths.
          const { marker, normal } = arrival;
          const markerPixel = (offset: number) =>
            canvas.rectPixel(
              {
                x: marker.x + offset * normal.x,
                y: marker.y + offset * normal.y,
                width: 1,
                height: 1,
              },
              { x: 0, y: 0 },
            );
          await waitUntilValue(
            async () =>
              observedValue([await markerPixel(0), await markerPixel(-0.5)]),
            (pixels) =>
              pixels.some(
                (pixel) => channelDistance(pixel, markerBlue) <= tolerance,
              ),
            { description: 'the blue Auto Layout insertion line while held' },
          );
          expect(
            channelDistance(await canvas.rectPixel(growth.rect), growth.before),
          ).toBeLessThanOrEqual(growthTolerance);
        }
      } finally {
        await held.release();
      }
      if (growth)
        await canvas.waitForRectPixel(growth.rect, growth.fill, {
          tolerance: growthTolerance,
        });
    };

    // The carried body's centre is in the receiving frame's trailing padding,
    // five pixels past the insertion mark in each direction.
    await dragTo(
      { x: a.x + 95, y: a.y + 30 },
      {
        frame: { x: a.x + 5, y: a.y + 5 },
        marker: { x: a.x + 90, y: a.y + 30 },
        normal: { x: 1, y: 0 },
        growth: { x: a.x + 145, y: a.y + 55 },
      },
    );
    await evidence('AL-DRAG-INTO', async () => {
      await select(h, ['AL Drop A', child]);
      await waitForNodeBounds(h, child, {
        x: a.x + 100,
        y: a.y + 10,
        width: 40,
        height: 30,
      });
      await waitForSize(h, 'AL Drop A', { width: 150, height: 60 });
    });

    await dragTo(
      { x: b.x + 40, y: b.y + 65 },
      {
        frame: { x: b.x + 5, y: b.y + 5 },
        marker: { x: b.x + 40, y: b.y + 60 },
        normal: { x: 0, y: 1 },
        growth: { x: b.x + 75, y: b.y + 105 },
      },
    );
    await evidence('AL-DRAG-BETWEEN', async () => {
      await select(h, ['AL Drop Host', 'AL Drop B', child]);
      await waitForNodeBounds(h, child, { x: b.x + 10, y: b.y + 70 });
      await waitForSize(h, 'AL Drop A', { width: 100, height: 60 });
      await waitForSize(h, 'AL Drop B', { width: 80, height: 110 });
    });

    await dragTo({
      x: loose.x + loose.width / 2,
      y: loose.y + loose.height / 2,
    });
    await evidence('AL-DRAG-OUT', async () => {
      await select(h, [child]);
      await waitForNodeBounds(h, child, { x: loose.x, y: loose.y });
      await waitForSize(h, 'AL Drop B', { width: 80, height: 70 });
    });
  });
});
