import { expect } from '@wdio/globals';

import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import type { E2EViewportPrecondition } from '../../../harness/core/lifecycle/scenario.ts';
import { waitForUniqueByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import {
  markCanvas,
  waitForCanvasChange,
  waitForCanvasRestored,
} from '../../../harness/editor/autoLayoutCanvas.ts';

const VIEWPORT = { x: 20, y: 20, scale: 0.6 } as const;
const MODIFIER_RESIZE_RECT = 'Modifier Resize Rect';
const RESIZE_DELTA = { x: 36, y: 24 } as const;
const RESIZE_STATES = {
  baseline: { x: 300, y: 120, width: 300, height: 80 },
  // Shift projects the 60×40 document-space drag onto the 300×80 diagonal.
  // Its factor is 1 + (300×60 + 80×40) / (300² + 80²), then the
  // editor's transform write policy rounds positions and extents to integers.
  shift: { x: 300, y: 120, width: 366, height: 98 },
  alt: { x: 240, y: 80, width: 420, height: 160 },
  shiftAlt: { x: 234, y: 102, width: 432, height: 115 },
} as const;

const FLIP_MEMBERS = [
  'Scoped Flip A Small',
  'Scoped Flip A Large',
  'Scoped Flip B Small',
  'Scoped Flip B Large',
] as const;
const FLIP_PARENT = {
  'Scoped Flip A Small': 'Scoped Flip Parent A',
  'Scoped Flip A Large': 'Scoped Flip Parent A',
  'Scoped Flip B Small': 'Scoped Flip Parent B',
  'Scoped Flip B Large': 'Scoped Flip Parent B',
} as const;
const FLIP_BASELINE = {
  'Scoped Flip A Small': { x: 10, y: 20 },
  'Scoped Flip A Large': { x: 90, y: 110 },
  'Scoped Flip B Small': { x: 20, y: 40 },
  'Scoped Flip B Large': { x: 120, y: 80 },
} as const;
// Shared world hull x=510..970. Reflect each member, then return to its parent.
const FLIP_HORIZONTAL = {
  'Scoped Flip A Small': { x: 450, y: 20 },
  'Scoped Flip A Large': { x: 350, y: 110 },
  'Scoped Flip B Small': { x: -170, y: 40 },
  'Scoped Flip B Large': { x: -290, y: 80 },
} as const;

type Point = Readonly<{ x: number; y: number }>;
type Bounds = Readonly<{ x: number; y: number; width: number; height: number }>;
type ResizeState = (typeof RESIZE_STATES)[keyof typeof RESIZE_STATES];
type FlipMember = (typeof FLIP_MEMBERS)[number];

async function prepare(
  harness: Harness,
  viewport: E2EViewportPrecondition = VIEWPORT,
): Promise<void> {
  await harness.app.prepareScenario('selection-transforms', { viewport });
  await harness.editor.setPanels('open');
  await harness.editor.waitForSelectedNames([]);
}

function center(bounds: Bounds): Point {
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
}

function union(bounds: readonly Rect[]): Rect {
  if (bounds.length === 0) throw new Error('Bounds union requires a member');
  const left = Math.min(...bounds.map((item) => item.x));
  const top = Math.min(...bounds.map((item) => item.y));
  const right = Math.max(...bounds.map((item) => item.x + item.width));
  const bottom = Math.max(...bounds.map((item) => item.y + item.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function expectPointClose(actual: Point, expected: Point): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(1);
}

async function waitForResizeState(
  harness: Harness,
  state: ResizeState,
): Promise<void> {
  await harness.editor.waitForPosition({ x: state.x, y: state.y });
  await (await harness.editor.property('Width')).waitForValue(`${state.width}`);
  await (
    await harness.editor.property('Height')
  ).waitForValue(`${state.height}`);
}

async function readFlipMemberBounds(
  harness: Harness,
  members: readonly FlipMember[],
): Promise<readonly Rect[]> {
  return Promise.all(
    members.map(async (member) => (await harness.editor.node(member)).bounds()),
  );
}

async function waitForLocalPositions(
  harness: Harness,
  expected: Readonly<Record<FlipMember, Point>>,
): Promise<void> {
  for (const member of FLIP_MEMBERS) {
    await harness.editor.selectLayerPath([FLIP_PARENT[member], member]);
    await harness.editor.waitForPosition(expected[member]);
  }
}

describe('editor selection transform contracts', () => {
  const harness = createHarness();

  it('measures a gap while hovering with Option, then clears the guide on key release', async () => {
    await harness.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: -450, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('open');
    await harness.editor.selectLayerPath(['AL Loose One']);
    const neighbor = await (await harness.editor.node('AL Loose Two')).bounds();
    const gap = await markCanvas(harness, {
      x: neighbor.x - 5,
      y: neighbor.y + neighbor.height / 2,
    });
    const hover = await harness.input.beginHover(neighbor, 'Alt');
    try {
      const guide = await waitForCanvasChange(harness, gap);
      expect(guide.r).toBeGreaterThan(guide.g);
    } finally {
      await hover.release();
    }
    await waitForCanvasRestored(harness, gap);
  });

  it('measures the nested leaf with Command-Option and the inner frame with Option at the same point', async () => {
    await harness.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: -800, y: 120, scale: 1 },
    });
    await harness.editor.setPanels('open');
    // The controls example overlaps the leaf at (1319, 161) in the shared
    // fixture. Remove it from this fresh test document before hit-testing.
    await harness.editor.selectLayerPath(['AL Controls']);
    await harness.editor.waitForSelectedNames(['AL Controls']);
    await harness.input.keyboard.press('Backspace');
    await harness.editor.canvas.waitForNodeCount('AL Controls', 0);
    await harness.editor.selectLayerPath(['AL Inferred Host']);
    await harness.editor.waitForSelectedNames(['AL Inferred Host']);
    const host = await (await harness.editor.node('AL Inferred Host')).bounds();
    const inner = await (
      await harness.editor.node('AL Inferred Inner')
    ).bounds();
    const leaf = await (await harness.editor.node('AL Inferred Leaf')).bounds();
    // Both guides cross the empty space on the left. Their midlines differ
    // by 5 px, so observing each line also checks which object was measured.
    const sample = (box: Rect) =>
      markCanvas(harness, {
        x: host.x + 25,
        y: box.y + box.height / 2,
      });
    const frameMark = await sample(inner);
    const leafMark = await sample(leaf);
    for (const [modifiers, expected, other] of [
      [[], frameMark, leafMark],
      [['Meta'], leafMark, frameMark],
    ] as const) {
      const hover = await harness.input.beginHover(leaf, 'Alt', ...modifiers);
      try {
        const guide = await waitForCanvasChange(harness, expected);
        expect(guide.r).toBeGreaterThan(guide.g);
        await waitForCanvasRestored(harness, other);
      } finally {
        await hover.release();
      }
      await waitForCanvasRestored(harness, expected);
    }
  });

  it('shows matching distance marks in both equal gaps during a drag', async () => {
    await harness.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: -450, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('open');
    await harness.editor.selectLayerPath(['AL Loose Two']);
    const layer = await harness.editor.node('AL Loose Two');
    const box = await layer.bounds();
    // At 100% the 10 px drag snaps to a 5 px displacement in this fixture.
    // Both dimensions run halfway down the overlap of the 30 px neighbours.
    const overlapMidpoint = Math.floor((box.height + 5) / 2);
    const marks = await Promise.all(
      [box.x - 6, box.x + box.width + 6].map((x) =>
        markCanvas(harness, { x, y: box.y + overlapMidpoint }),
      ),
    );
    const drag = await layer.beginDragBy({ x: 0, y: 10 });
    try {
      for (const mark of marks) {
        const guide = await waitForCanvasChange(harness, mark);
        expect(guide.r).toBeGreaterThan(guide.g);
        expect(guide.b).toBeGreaterThan(guide.g);
      }
    } finally {
      await drag.release();
    }
    for (const mark of marks) await waitForCanvasRestored(harness, mark);
  });

  it('shows a live edge guide, clears it on release and respects Control', async () => {
    await prepare(harness, { x: 0, y: 0, scale: 1 });
    await harness.editor.selectLayerPath([MODIFIER_RESIZE_RECT]);
    const target = await (
      await harness.editor.node('Scoped Flip Parent A')
    ).bounds();
    // Sample the empty span between the rectangle and the target, away
    // from either outline. The unassisted left edge misses by three pixels.
    const mark = await markCanvas(harness, { x: target.x, y: target.y - 70 });
    const delta = { x: 197, y: 0 };
    const rect = await harness.editor.node(MODIFIER_RESIZE_RECT);
    const drag = await rect.beginDragBy(delta);
    try {
      const guide = await waitForCanvasChange(harness, mark);
      expect(guide.r).toBeGreaterThan(guide.g);
    } finally {
      await drag.release();
    }
    await harness.editor.waitForPosition({ x: 500, y: 120 });
    await waitForCanvasRestored(harness, mark);
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.waitForPosition({ x: 300, y: 120 });
    await rect.dragBy(delta, { whileHolding: ['Control'] });
    await harness.editor.waitForPosition({ x: 497, y: 120 });
  });

  it('repeats the last translation and rotation when duplicating the selected copy', async () => {
    await prepare(harness, { x: 0, y: 0, scale: 1 });
    await harness.editor.selectLayerPath([MODIFIER_RESIZE_RECT]);
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectedNames([`${MODIFIER_RESIZE_RECT} 1`]);
    await harness.editor.waitForPosition({ x: 300, y: 120 });
    await harness.input.keyboard.press('Shift+ArrowRight');
    await harness.editor.waitForPosition({ x: 310, y: 120 });
    const rotation = await harness.editor.property('Rotation');
    await rotation.setNumber(15);
    await rotation.waitForValue('15');
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectedNames([`${MODIFIER_RESIZE_RECT} 2`]);
    await harness.editor.waitForPosition({ x: 320, y: 120 });
    await rotation.waitForValue('30');
  });

  it('retains the local position on paste into a frame and centres a copy that cannot fit', async () => {
    await prepare(harness, { x: 0, y: 0, scale: 1 });
    await harness.editor.selectLayerPath([
      'Scoped Flip Parent A',
      'Scoped Flip A Small',
    ]);
    await harness.input.keyboard.press('Meta+c');
    await harness.editor.selectLayerPath(['Scoped Flip Parent B']);
    await harness.input.keyboard.press('Meta+v');
    await harness.editor.waitForSelectedNames(['Scoped Flip A Small 1']);
    await harness.editor.waitForPosition({ x: 10, y: 20 });
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.canvas.waitForNodeCount('Scoped Flip A Small 1', 0);
    await harness.editor.selectLayerPath([MODIFIER_RESIZE_RECT]);
    await harness.input.keyboard.press('Meta+c');
    await harness.editor.selectLayerPath(['Scoped Flip Parent A']);
    await harness.input.keyboard.press('Meta+v');
    await harness.editor.waitForSelectedNames([`${MODIFIER_RESIZE_RECT} 1`]);
    await harness.editor.waitForPosition({ x: -60, y: 55 });
  });

  it('centres a multi-layer paste as a block in a smaller frame and undoes the entire paste once', async () => {
    await harness.app.prepareScenario('auto-layout-conformance', {
      viewport: { x: 0, y: 120, scale: 1 },
    });
    await harness.editor.setPanels('open');
    const sources = ['AL Loose One', 'AL Loose Two', 'AL Loose Three'] as const;
    await harness.editor.selectLayerPath([sources[2]]);
    await harness.editor.addLayerPathToSelection([sources[0]]);
    await harness.editor.addLayerPathToSelection([sources[1]]);
    await harness.editor.waitForSelectedNames(sources);
    await harness.input.keyboard.press('Meta+c');
    await harness.editor.selectLayerPath(['AL Plain Frame']);
    await harness.editor.waitForSelectedNames(['AL Plain Frame']);
    await harness.input.keyboard.press('Meta+v');
    const copies = sources.map((name) => `${name} 1`);
    await harness.editor.waitForSelectedNames(copies);
    // The 190 × 30 selection overflows a 150 × 100 frame by 20 on each side.
    for (const [index, copy] of copies.entries()) {
      await harness.editor.selectLayerPath(['AL Plain Frame', copy]);
      await harness.editor.waitForPosition({ x: -20 + index * 70, y: 35 });
    }
    await harness.input.keyboard.press('Meta+z');
    for (const copy of copies) {
      await harness.editor.canvas.waitForNodeCount(copy, 0);
    }
  });

  it('aligns a child to its frame from the keyboard and inspector, with separate undo steps', async () => {
    await prepare(harness);
    await harness.editor.selectLayerPath([
      'Scoped Flip Parent A',
      'Scoped Flip A Small',
    ]);
    await harness.editor.waitForPosition({ x: 10, y: 20 });
    await harness.input.keyboard.press('Alt+d');
    await harness.editor.waitForPosition({ x: 160, y: 20 });
    await (await harness.editor.property('Align center vertically')).click();
    await harness.editor.waitForPosition({ x: 160, y: 80 });
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.waitForPosition({ x: 160, y: 20 });
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.waitForPosition({ x: 10, y: 20 });
  });

  it('Shift-click aligns each sibling block to its own frame in one undo step', async () => {
    await prepare(harness);
    const [first, ...rest] = FLIP_MEMBERS;
    await harness.editor.selectLayerPath([FLIP_PARENT[first], first]);
    for (const member of rest) {
      await harness.editor.addLayerPathToSelection([
        FLIP_PARENT[member],
        member,
      ]);
    }
    await harness.editor.waitForSelectedNames(FLIP_MEMBERS);
    const right = await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Align right',
    );
    await harness.input.clickControl(right, { whileHolding: ['Shift'] });
    await waitForLocalPositions(harness, {
      'Scoped Flip A Small': { x: 60, y: 20 },
      'Scoped Flip A Large': { x: 140, y: 110 },
      'Scoped Flip B Small': { x: 70, y: 40 },
      'Scoped Flip B Large': { x: 170, y: 80 },
    });
    await harness.input.keyboard.press('Meta+z');
    await waitForLocalPositions(harness, FLIP_BASELINE);
  });

  it('updates the live Pen stroke, commits that colour and keeps Pencil independent', async () => {
    await prepare(harness, { x: -3500, y: 0, scale: 1 });
    const canvas = await harness.editor.canvas.bounds();
    const origin = {
      x: Math.round(canvas.x + canvas.width / 2),
      y: Math.round(canvas.y + canvas.height / 2),
    };
    const middle = { x: origin.x + 50, y: origin.y };
    const empty = await markCanvas(harness, middle);
    await harness.input.keyboard.press('p');
    const color = await harness.editor.property(
      'Hex color: Drawing stroke color',
    );
    await color.setValue('356AE6');
    await (await harness.editor.property('Drawing stroke width')).setNumber(6);
    await harness.editor.clickCanvas(origin);
    await harness.editor.clickCanvas({ x: origin.x + 100, y: origin.y });
    await harness.editor.clickCanvas({ x: origin.x + 100, y: origin.y - 80 });
    expect(await waitForCanvasChange(harness, empty)).toMatchObject({
      r: 53,
      g: 106,
      b: 230,
    });
    const first = await markCanvas(harness, middle);
    await color.setValue('7357EA');
    expect(await waitForCanvasChange(harness, first)).toMatchObject({
      r: 115,
      g: 87,
      b: 234,
    });
    await harness.editor.clickCanvas({ x: origin.x + 160, y: origin.y - 80 });
    await harness.input.keyboard.press('Enter');
    await harness.editor.waitForSelectedNames(['Path 1']);
    await (
      await harness.editor.property('Hex color: Stroke 1 color')
    ).waitForValue('#7357EA');
    await harness.input.keyboard.press('Shift+p');
    await (
      await harness.editor.property('Drawing stroke width')
    ).waitForValue('3');
  });

  it('modifier resize applies Shift, Alt, and Shift+Alt from one exact baseline with one-step undo/redo', async () => {
    await prepare(harness);
    await (await harness.editor.node(MODIFIER_RESIZE_RECT)).click();
    await harness.editor.waitForSelectedNames([MODIFIER_RESIZE_RECT]);
    await waitForResizeState(harness, RESIZE_STATES.baseline);

    for (const variant of [
      {
        keys: ['Shift'] as const,
        state: RESIZE_STATES.shift,
        anchor: 'opposite',
      },
      { keys: ['Alt'] as const, state: RESIZE_STATES.alt, anchor: 'centre' },
      {
        keys: ['Shift', 'Alt'] as const,
        state: RESIZE_STATES.shiftAlt,
        anchor: 'centre',
      },
    ] as const) {
      const anchorBefore =
        variant.anchor === 'opposite'
          ? center(
              await (
                await harness.editor.handle(
                  `${MODIFIER_RESIZE_RECT}: top left resize handle`,
                )
              ).bounds(),
            )
          : center(
              await (await harness.editor.node(MODIFIER_RESIZE_RECT)).bounds(),
            );

      await (
        await harness.editor.handle(
          `${MODIFIER_RESIZE_RECT}: bottom right resize handle`,
        )
      ).dragBy(RESIZE_DELTA, { whileHolding: variant.keys });
      await waitForResizeState(harness, variant.state);

      const anchorAfter =
        variant.anchor === 'opposite'
          ? center(
              await (
                await harness.editor.handle(
                  `${MODIFIER_RESIZE_RECT}: top left resize handle`,
                )
              ).bounds(),
            )
          : center(
              await (await harness.editor.node(MODIFIER_RESIZE_RECT)).bounds(),
            );
      expectPointClose(anchorAfter, anchorBefore);

      await harness.input.keyboard.press('Meta+z');
      await waitForResizeState(harness, RESIZE_STATES.baseline);
    }

    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForResizeState(harness, RESIZE_STATES.shiftAlt);
  });

  it('multi-parent selection exposes one shared box and flips around it with one-step undo/redo', async () => {
    await prepare(harness);
    // Canvas clicks stay within the entered branch. Choose exact descendants
    // across parents through Layers; this case owns the shared transform box.
    const [first, ...rest] = FLIP_MEMBERS;
    await harness.editor.selectLayerPath([FLIP_PARENT[first], first]);
    for (const member of rest) {
      await harness.editor.addLayerPathToSelection([
        FLIP_PARENT[member],
        member,
      ]);
    }
    await harness.editor.waitForSelectedNames(FLIP_MEMBERS);

    const expectedBox = union(
      await readFlipMemberBounds(harness, FLIP_MEMBERS),
    );
    const [topLeft, bottomRight] = await Promise.all([
      (
        await harness.editor.handle('Selection: top left resize handle')
      ).bounds(),
      (
        await harness.editor.handle('Selection: bottom right resize handle')
      ).bounds(),
    ]);
    expectPointClose(center(topLeft), { x: expectedBox.x, y: expectedBox.y });
    expectPointClose(center(bottomRight), {
      x: expectedBox.x + expectedBox.width,
      y: expectedBox.y + expectedBox.height,
    });

    await (await harness.editor.property('Flip horizontal')).click();
    await waitForLocalPositions(harness, FLIP_HORIZONTAL);

    await harness.input.keyboard.press('Meta+z');
    await waitForLocalPositions(harness, FLIP_BASELINE);

    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForLocalPositions(harness, FLIP_HORIZONTAL);
  });
});
