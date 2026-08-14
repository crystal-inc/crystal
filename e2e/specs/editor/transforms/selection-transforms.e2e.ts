import { expect } from '@wdio/globals';

import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';
import type { Rect } from '../../../harness/core/input/input.ts';

const VIEWPORT = { x: 20, y: 20, scale: 0.6 } as const;
const MODIFIER_RESIZE_RECT = 'Modifier Resize Rect';
const RESIZE_DELTA = { x: 36, y: 24 } as const;
const RESIZE_STATES = {
  baseline: { x: 300, y: 120, width: 300, height: 80 },
  shift: { x: 300, y: 120, width: 450, height: 120 },
  alt: { x: 240, y: 80, width: 420, height: 160 },
  shiftAlt: { x: 150, y: 80, width: 600, height: 160 },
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
const FLIP_HORIZONTAL = {
  'Scoped Flip A Small': { x: 110, y: 20 },
  'Scoped Flip A Large': { x: 10, y: 110 },
  'Scoped Flip B Small': { x: 140, y: 40 },
  'Scoped Flip B Large': { x: 20, y: 80 },
} as const;

type Point = Readonly<{ x: number; y: number }>;
type Bounds = Readonly<{ x: number; y: number; width: number; height: number }>;
type ResizeState = (typeof RESIZE_STATES)[keyof typeof RESIZE_STATES];
type FlipMember = (typeof FLIP_MEMBERS)[number];

async function prepare(harness: Harness): Promise<void> {
  await harness.app.prepareScenario('selection-transforms', {
    viewport: VIEWPORT,
  });
  await harness.editor.setPanels('open');
  await harness.editor.waitForSelectedNames([]);
}

async function select(
  harness: Harness,
  names: readonly string[],
): Promise<void> {
  const [first, ...rest] = names;
  if (first === undefined) {
    throw new Error('Selection requires a public node name');
  }
  await (await harness.editor.node(first)).click();
  await harness.editor.waitForSelectedNames([first]);
  for (const name of rest) {
    await (await harness.editor.node(name)).click({ whileHolding: ['Shift'] });
    await harness.editor.waitForSelectedNames(
      names.slice(0, names.indexOf(name) + 1),
    );
  }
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
    await select(harness, [MODIFIER_RESIZE_RECT]);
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
                  `${MODIFIER_RESIZE_RECT} — top left resize handle`,
                )
              ).bounds(),
            )
          : center(
              await (await harness.editor.node(MODIFIER_RESIZE_RECT)).bounds(),
            );

      await (
        await harness.editor.handle(
          `${MODIFIER_RESIZE_RECT} — bottom right resize handle`,
        )
      ).dragBy(RESIZE_DELTA, { whileHolding: variant.keys });
      await waitForResizeState(harness, variant.state);

      const anchorAfter =
        variant.anchor === 'opposite'
          ? center(
              await (
                await harness.editor.handle(
                  `${MODIFIER_RESIZE_RECT} — top left resize handle`,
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

  it('multi-parent selection exposes two boxes and horizontal flip commits once per scope with undo/redo', async () => {
    await prepare(harness);
    await select(harness, FLIP_MEMBERS);

    const expectedBoxes = [
      union(await readFlipMemberBounds(harness, FLIP_MEMBERS.slice(0, 2))),
      union(await readFlipMemberBounds(harness, FLIP_MEMBERS.slice(2))),
    ].sort((left, right) => left.x - right.x);
    const actualBoxes = await Promise.all(
      [1, 2].map(async (selection) => {
        const [topLeft, bottomRight] = await Promise.all([
          (
            await harness.editor.handle(
              `Selection ${selection} — top left resize handle`,
            )
          ).bounds(),
          (
            await harness.editor.handle(
              `Selection ${selection} — bottom right resize handle`,
            )
          ).bounds(),
        ]);
        return { topLeft: center(topLeft), bottomRight: center(bottomRight) };
      }),
    );
    actualBoxes.sort((left, right) => left.topLeft.x - right.topLeft.x);

    for (const [index, expected] of expectedBoxes.entries()) {
      const actual = actualBoxes[index];
      if (actual === undefined) throw new Error('Missing public selection box');
      expectPointClose(actual.topLeft, { x: expected.x, y: expected.y });
      expectPointClose(actual.bottomRight, {
        x: expected.x + expected.width,
        y: expected.y + expected.height,
      });
    }

    await (await harness.editor.property('Flip horizontal')).click();
    await waitForLocalPositions(harness, FLIP_HORIZONTAL);

    await harness.input.keyboard.press('Meta+z');
    await waitForLocalPositions(harness, FLIP_BASELINE);

    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForLocalPositions(harness, FLIP_HORIZONTAL);
  });
});
