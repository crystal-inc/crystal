import { expect } from '@wdio/globals';

import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';
import type { Rect } from '../../../harness/core/input/input.ts';

const VIEWPORT = { x: 20, y: 20, scale: 0.6 } as const;
const MODIFIER_VIEWPORT = { x: -40, y: 20, scale: 0.3 } as const;
const SINGLE_FLIP_VIEWPORT = { x: -120, y: -450, scale: 0.3 } as const;
const WIDE = 'Asymmetric Sibling Wide';
const ROTATED_GROUP = 'Rotated Asymmetric Pair';
const MODIFIER_A = 'Two Scope Modifier Member A';
const MODIFIER_B = 'Two Scope Modifier Member B';
const FLIP_SMALL = 'Scoped Flip Small';
const FLIP_LARGE = 'Scoped Flip Large';
const SINGLE_FLIP_FRAME = 'Single Flip Frame';
const SINGLE_FLIP_MARKER = 'Single Flip Marker';
const SINGLE_FLIP_H_WORLD_DELTA = {
  x: 61.8091003101676,
  y: 0,
} as const;

async function prepare(
  harness: Harness,
  viewport: Readonly<{ x: number; y: number; scale: number }> = VIEWPORT,
): Promise<void> {
  await harness.app.prepareScenario('selection-transforms', {
    viewport,
  });
  await harness.editor.setPanels('open');
  await harness.editor.waitForSelectedNames([]);
}

async function select(
  harness: Harness,
  names: readonly string[],
): Promise<void> {
  const [first, ...rest] = names;
  if (first === undefined)
    throw new Error('Selection requires a public node name');
  await (await harness.editor.node(first)).click();
  await harness.editor.waitForSelectedNames([first]);
  for (const name of rest) {
    await (await harness.editor.node(name)).click({ whileHolding: ['Shift'] });
    await harness.editor.waitForSelectedNames(
      names.slice(0, names.indexOf(name) + 1),
    );
  }
}

function center(bounds: Rect) {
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

async function nodeBounds(
  harness: Harness,
  names: readonly string[],
): Promise<readonly Rect[]> {
  return Promise.all(
    names.map(async (name) => (await harness.editor.node(name)).bounds()),
  );
}

function expectPointClose(
  actual: Readonly<{ x: number; y: number }>,
  expected: Readonly<{ x: number; y: number }>,
  tolerance: number,
): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

describe('editor selection transform contracts', () => {
  const harness = createHarness();

  it('TRN-SCALE-001 — diagonal modifier scale uses the strongest axis', async () => {
    // The exact renderer regression rejects the historical weighted-factor
    // mutant; this public panel oracle distinguishes the same 379×101 output.
    await prepare(harness);
    await select(harness, [WIDE]);
    const fixedBefore = center(
      await (
        await harness.editor.handle(`${WIDE} — top left resize handle`)
      ).bounds(),
    );

    await (
      await harness.editor.handle(`${WIDE} — bottom right resize handle`)
    ).dragBy({ x: 36, y: 24 }, { whileHolding: ['Control'] });

    await (await harness.editor.property('W')).waitForValue('450');
    await (await harness.editor.property('H')).waitForValue('120');
    await harness.editor.waitForPosition({ x: 40, y: 40 });
    const fixedAfter = center(
      await (
        await harness.editor.handle(`${WIDE} — top left resize handle`)
      ).bounds(),
    );
    expectPointClose(fixedAfter, fixedBefore, 1);
  });

  it('TRN-SCALE-002 — rotated group scale keeps its published opposite handle fixed', async () => {
    // The lower-level controlled mutant substitutes the visible-child AABB and
    // moves this handle by >7 screen pixels; the public oracle allows one.
    await prepare(harness);
    // Frames are label-only on the canvas, so select this published frame name
    // through the public layers surface used by the existing E2E harness.
    await harness.editor.selectLayerPath([ROTATED_GROUP]);
    await harness.editor.waitForSelectedNames([ROTATED_GROUP]);
    const fixedBefore = center(
      await (
        await harness.editor.handle(`${ROTATED_GROUP} — top left resize handle`)
      ).bounds(),
    );

    await (
      await harness.editor.handle(
        `${ROTATED_GROUP} — bottom right resize handle`,
      )
    ).dragBy({ x: 30, y: 112 }, { whileHolding: ['Control'] });

    await (await harness.editor.property('W')).waitForValue('532');
    await (await harness.editor.property('H')).waitForValue('420');
    const fixedAfter = center(
      await (
        await harness.editor.handle(`${ROTATED_GROUP} — top left resize handle`)
      ).bounds(),
    );
    expectPointClose(fixedAfter, fixedBefore, 1);
  });

  for (const variant of [
    {
      label: 'Shift keeps the opposite anchor and couples the axes',
      keys: ['Shift'] as const,
      centreFixed: false,
      uniform: true,
    },
    {
      label: 'Alt resizes freely from the centre',
      keys: ['Alt'] as const,
      centreFixed: true,
      uniform: false,
    },
    {
      label: 'Shift+Alt couples the axes from the centre',
      keys: ['Shift', 'Alt'] as const,
      centreFixed: true,
      uniform: true,
    },
  ]) {
    it(`TRN-RESIZE-001 — ${variant.label}`, async () => {
      // The owner-approved controlled mutations independently reject forced
      // opposite anchoring, forced free coupling, and first-scope-only updates.
      await prepare(harness, MODIFIER_VIEWPORT);
      const names = [MODIFIER_A, MODIFIER_B] as const;
      await select(harness, names);
      const beforeMembers = await nodeBounds(harness, names);
      const before = union(beforeMembers);
      const fixedBefore = center(
        await (
          await harness.editor.handle('Selection 1 — top left resize handle')
        ).bounds(),
      );

      await (
        await harness.editor.handle('Selection 1 — bottom right resize handle')
      ).dragBy({ x: 30, y: 18 }, { whileHolding: variant.keys });

      const afterMembers = await nodeBounds(harness, names);
      const after = union(afterMembers);
      expect(after.width).toBeGreaterThan(before.width);
      expect(after.height).toBeGreaterThan(before.height);
      for (const [index, memberAfter] of afterMembers.entries()) {
        const memberBefore = beforeMembers[index];
        if (memberBefore === undefined)
          throw new Error('Missing member bounds');
        expect(memberAfter.width).toBeGreaterThan(memberBefore.width);
        expect(memberAfter.height).toBeGreaterThan(memberBefore.height);
        const couplingDifference = Math.abs(
          memberAfter.width / memberBefore.width -
            memberAfter.height / memberBefore.height,
        );
        if (variant.uniform) {
          expect(couplingDifference).toBeLessThanOrEqual(0.02);
        } else {
          expect(couplingDifference).toBeGreaterThan(0.02);
        }
        if (variant.centreFixed) {
          expectPointClose(center(memberAfter), center(memberBefore), 1);
        }
      }
      if (variant.centreFixed) {
        expectPointClose(center(after), center(before), 1);
      } else {
        const fixedAfter = center(
          await (
            await harness.editor.handle('Selection 1 — top left resize handle')
          ).bounds(),
        );
        expectPointClose(fixedAfter, fixedBefore, 1);
      }
    });
  }

  for (const flip of [
    {
      label: 'horizontal',
      action: 'Flip horizontal',
      expectedSmall: { x: 510, y: 560 },
      expectedLarge: { x: 410, y: 650 },
    },
    {
      label: 'vertical',
      action: 'Flip vertical',
      expectedSmall: { x: 410, y: 670 },
      expectedLarge: { x: 490, y: 560 },
    },
  ] as const) {
    it(`TRN-FLIP-002B — panel ${flip.label} flip reflects a multi-selection wrapper`, async () => {
      // The TransformInputs controlled test kills the per-node-in-place mutant
      // with the same public 10/90 → 110/10 and 20/110 → 130/20 geometry.
      await prepare(harness);
      await select(harness, [FLIP_SMALL, FLIP_LARGE]);
      await (await harness.editor.property(flip.action)).click();

      await select(harness, [FLIP_SMALL]);
      await harness.editor.waitForPosition(flip.expectedSmall);
      await select(harness, [FLIP_LARGE]);
      await harness.editor.waitForPosition(flip.expectedLarge);
    });
  }

  it('TRN-FLIP-002B — the panel flip keeps a single selection in place', async () => {
    // Task 5's owner-approved asymmetric marker separates the inspector's
    // per-element world-H result from both a no-op and local-frame reflection.
    await prepare(harness, SINGLE_FLIP_VIEWPORT);
    await harness.editor.selectLayerPath([SINGLE_FLIP_FRAME]);
    await harness.editor.waitForSelectedNames([SINGLE_FLIP_FRAME]);
    const before = await harness.editor.position();
    const markerBefore = center(
      await (await harness.editor.node(SINGLE_FLIP_MARKER)).bounds(),
    );

    await (await harness.editor.property('Flip horizontal')).click();

    await harness.editor.waitForPosition(before);
    const markerAfter = center(
      await (await harness.editor.node(SINGLE_FLIP_MARKER)).bounds(),
    );
    expectPointClose(
      markerAfter,
      {
        x:
          markerBefore.x +
          SINGLE_FLIP_H_WORLD_DELTA.x * SINGLE_FLIP_VIEWPORT.scale,
        y:
          markerBefore.y +
          SINGLE_FLIP_H_WORLD_DELTA.y * SINGLE_FLIP_VIEWPORT.scale,
      },
      1,
    );
  });
});
