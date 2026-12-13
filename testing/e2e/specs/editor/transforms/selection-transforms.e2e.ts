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
