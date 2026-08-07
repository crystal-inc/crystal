/**
 * The Position/Layout fields write PER ELEMENT on a multi-selection.
 *
 * These drive the real `TransformInputs` section the way a user does — click the
 * field, type a number, press Enter — and assert what landed in the scene graph.
 * Every case asserts what the field DISPLAYED first, because the defect these
 * replace was a unit mismatch rather than an arithmetic slip: the width field
 * showed one element's width and wrote the SELECTION BOX's, so a user reading
 * `100` and typing `200` made both elements smaller.
 *
 * See `__goldens__/panelTransformFields.ts` for the measurements and for the
 * rejected answers each fixture is built to rule out.
 */
import React from 'react';
import { describe, expect, it, afterEach } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import type { TransformComponent } from '@repo/engine/nodes';
import { computeCombinedBounds, type Bounds } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { renderWithDoc } from '../../../../_test-utils';
import {
  PANEL_HEIGHT_PER_ELEMENT,
  PANEL_ROTATION_PER_ELEMENT,
  PANEL_WIDTH_PER_ELEMENT,
  PANEL_X_PER_ELEMENT,
  PANEL_Y_PER_ELEMENT,
} from './__goldens__/panelTransformFields';

interface Member {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
}

async function renderSelection(
  members: readonly Member[],
  order?: readonly string[],
): Promise<{ doc: WorkspaceDoc; user: Awaited<ReturnType<typeof renderWithDoc>>['user'] }> {
  const rendered = await renderWithDoc(<div />);
  const page = rendered.doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  for (const member of members) {
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: {
          x: member.x,
          y: member.y,
          width: member.width,
          height: member.height,
          rotation: member.rotation ?? 0,
        },
      }),
      id: member.id,
    });
  }
  rendered.rerender(
    <TransformInputs ids={order ?? members.map((m) => m.id)} />,
  );
  return { doc: rendered.doc, user: rendered.user };
}

function transformOf(doc: WorkspaceDoc, id: string): TransformComponent {
  const node = doc.getPages()[0]!.sceneGraph.getNode(id);
  if (!node) throw new Error(`node ${id} is gone`);
  return node.components.transform;
}

/**
 * Click a field, replace its contents, commit with Enter.
 *
 * The animation-frame wait is load-bearing, not padding. Entering edit mode
 * schedules `focus() + select()` on the next frame, and `userEvent` types a
 * whole number faster than that frame arrives — so a `select()` landing between
 * two keystrokes selects what has been typed so far and the NEXT character
 * replaces it, leaving a draft like `0` where `250` was asked for. A real user
 * cannot type inside one frame of their own click; the wait puts the test back
 * on the human side of that race instead of letting it decide the value.
 */
async function typeInto(
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'],
  label: string,
  value: number,
): Promise<void> {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  await user.click(input);
  await act(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await user.clear(input);
  await user.type(input, String(value));
  await user.keyboard('{Enter}');
}

describe('TransformInputs — a multi-selection field writes per element', () => {
  afterEach(() => cleanup());

  it('X gives EVERY element the typed coordinate, stacking them on it', async () => {
    const golden = PANEL_X_PER_ELEMENT;
    const { doc, user } = await renderSelection(golden.members);

    // The two disagree, so the field reads MIXED — which is the ONLY state in
    // which "one absolute value for all" and "one delta for all" differ.
    const field = screen.getByLabelText('X') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('Mixed');

    await typeInto(user, 'X', golden.typedX);

    await waitFor(() =>
      expect(transformOf(doc, golden.expected[0].id).x).toBe(
        golden.expected[0].x,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.x).toBe(want.x);
      // The other axis is untouched: this is a write to ONE field, not a move.
      expect(got.y).toBe(want.y);
    }

    // The elements now coincide, so the selection box is one element wide.
    const first = transformOf(doc, golden.members[0].id);
    const second = transformOf(doc, golden.members[1].id);
    expect(
      Math.max(first.x + first.width, second.x + second.width) -
        Math.min(first.x, second.x),
    ).toBe(golden.selectionBoxWidth);

    // NAME THE REJECTED ANSWER. The replaced rule read the typed number as the
    // selection BOX's left edge and gave every element the same delta.
    for (const rejected of golden.rejectedSelectionBoxTranslate) {
      expect(transformOf(doc, rejected.id).x).toBe(
        golden.expected.find((e) => e.id === rejected.id)!.x,
      );
    }
    // …and the fixture can only rule that out because the two elements start at
    // DIFFERENT x. Assert the rejection is a different ANSWER, not merely a
    // different sentence — on `a` the two rules agree, and a fixture where they
    // agreed everywhere would pass under either implementation.
    expect(
      golden.rejectedSelectionBoxTranslate.some(
        (rejected) =>
          rejected.x !==
          golden.expected.find((e) => e.id === rejected.id)!.x,
      ),
    ).toBe(true);
  });

  it('Y gives EVERY element the typed coordinate, stacking them on it', async () => {
    const golden = PANEL_Y_PER_ELEMENT;
    const { doc, user } = await renderSelection(golden.members);

    const field = screen.getByLabelText('Y') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('Mixed');

    await typeInto(user, 'Y', golden.typedY);

    await waitFor(() =>
      expect(transformOf(doc, golden.expected[0].id).y).toBe(
        golden.expected[0].y,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.y).toBe(want.y);
      expect(got.x).toBe(want.x);
    }

    const first = transformOf(doc, golden.members[0].id);
    const second = transformOf(doc, golden.members[1].id);
    expect(
      Math.max(first.y + first.height, second.y + second.height) -
        Math.min(first.y, second.y),
    ).toBe(golden.selectionBoxHeight);

    for (const rejected of golden.rejectedSelectionBoxTranslate) {
      expect(transformOf(doc, rejected.id).y).toBe(
        golden.expected.find((e) => e.id === rejected.id)!.y,
      );
    }
    expect(
      golden.rejectedSelectionBoxTranslate.some(
        (rejected) =>
          rejected.y !==
          golden.expected.find((e) => e.id === rejected.id)!.y,
      ),
    ).toBe(true);
  });

  it('R gives EVERY element the typed angle and moves none of them', async () => {
    const golden = PANEL_ROTATION_PER_ELEMENT;
    const { doc, user } = await renderSelection(golden.members);
    // Captured BEFORE the write, because it is the box the replaced rule turned
    // about and the write changes it. `computeCombinedBounds` is the same helper
    // that rule read, and it survives this change.
    const pivot = centreOf(
      computeCombinedBounds(
        doc.getPages()[0]!.sceneGraph,
        new Set(golden.members.map((m) => m.id)),
      ),
    );

    // The two elements disagree, so the field reads MIXED — which is the state
    // in which "one absolute value for all" and "one delta for all" differ.
    const field = screen.getByLabelText('Rotation') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('Mixed');

    await typeInto(user, 'Rotation', golden.typedRotation);

    await waitFor(() =>
      expect(transformOf(doc, golden.members[0].id).rotation).toBe(
        golden.typedRotation,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.rotation).toBe(want.rotation);
      expect(got.x).toBe(want.x);
      expect(got.y).toBe(want.y);
    }

    // NAME THE REJECTED ANSWER. The replaced rule turned the selection as one
    // rigid body about the centre of its box, by the delta needed to bring the
    // FIRST element to the typed value. Derived here from the fixture rather
    // than taken on trust, so the case cannot pass because the two answers
    // happen to coincide.
    const deltaDeg = golden.typedRotation - golden.rejectedRigidBase;
    expect(Math.abs(deltaDeg)).toBeGreaterThan(1);
    for (const member of golden.members) {
      const rigid = rotateCentreAbout(member, pivot, deltaDeg);
      const actual = transformOf(doc, member.id);
      const actualCentre = {
        x: actual.x + actual.width / 2,
        y: actual.y + actual.height / 2,
      };
      expect(
        Math.hypot(rigid.x - actualCentre.x, rigid.y - actualCentre.y),
      ).toBeGreaterThan(1);
    }
    // …and the ANGLES are the sharper half of the same point, needing no pivot
    // at all: one shared delta cannot bring 10° and 80° to a single value, so
    // the element that did NOT set the base lands somewhere else entirely.
    expect(golden.members[1].rotation + deltaDeg).not.toBeCloseTo(
      transformOf(doc, golden.members[1].id).rotation,
      6,
    );
  });

  it('R does not depend on the order the elements were selected', async () => {
    const golden = PANEL_ROTATION_PER_ELEMENT;
    const reversed = [...golden.members].map((m) => m.id).reverse();
    const { doc, user } = await renderSelection(golden.members, reversed);

    await typeInto(user, 'Rotation', golden.typedRotation);

    // The replaced rule took its base angle from whichever element came first,
    // so reversing the click order changed the whole answer.
    await waitFor(() =>
      expect(transformOf(doc, golden.members[1].id).rotation).toBe(
        golden.typedRotation,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.rotation).toBe(want.rotation);
      expect(got.x).toBe(want.x);
      expect(got.y).toBe(want.y);
    }
  });

  it('W gives EVERY element the typed width and leaves the gap alone', async () => {
    const golden = PANEL_WIDTH_PER_ELEMENT;
    const { doc, user } = await renderSelection(golden.members);

    // The unit the field SHOWS. It is one element's width, not the 400-wide
    // selection box — which is exactly why writing the box was a defect.
    const field = screen.getByLabelText('W') as HTMLInputElement;
    expect(field.value).toBe(String(golden.displayedWidth));

    await typeInto(user, 'W', golden.typedWidth);

    await waitFor(() =>
      expect(transformOf(doc, golden.expected[0].id).width).toBe(
        golden.expected[0].width,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.width).toBe(want.width);
      expect(got.x).toBe(want.x);
    }

    const first = transformOf(doc, golden.members[0].id);
    const second = transformOf(doc, golden.members[1].id);
    expect(second.x - (first.x + first.width)).toBe(golden.gapAfter);
    expect(second.x + second.width - first.x).toBe(golden.selectionBoxWidth);

    // NAME THE REJECTED ANSWER — and note WHERE it is ruled out. Every element's
    // width is pinned above, so a `.not.toBe(50)` here could never fail; what
    // separates the two rules is the assertion that already ran, on the
    // SELECTION BOX. The replaced rule read the typed number as the box's width,
    // so it would leave the box at the typed 200 rather than growing it to 500.
    // This guards that the fixture actually distinguishes them.
    for (const rejected of golden.rejectedSelectionBoxScale) {
      const want = golden.expected.find((e) => e.id === rejected.id)!;
      expect(rejected.width).not.toBe(want.width);
    }
    expect(golden.selectionBoxWidth).not.toBe(golden.typedWidth);
  });

  it('H gives EVERY element the typed height and leaves the gap alone', async () => {
    const golden = PANEL_HEIGHT_PER_ELEMENT;
    const { doc, user } = await renderSelection(golden.members);

    const field = screen.getByLabelText('H') as HTMLInputElement;
    expect(field.value).toBe(String(golden.members[0].height));

    await typeInto(user, 'H', golden.typedHeight);

    await waitFor(() =>
      expect(transformOf(doc, golden.expected[0].id).height).toBe(
        golden.expected[0].height,
      ),
    );
    for (const want of golden.expected) {
      const got = transformOf(doc, want.id);
      expect(got.height).toBe(want.height);
      expect(got.y).toBe(want.y);
    }

    // The SELECTION BOX is what separates the two rules, exactly as for W:
    // writing per element leaves the origins alone, so the box grows to the far
    // element's new bottom edge, while the replaced rule scaled the box TO the
    // typed number. Derived from the fixture rather than taken on trust.
    const first = transformOf(doc, golden.members[0].id);
    const last = transformOf(doc, golden.members[1].id);
    const boxHeight =
      Math.max(first.y + first.height, last.y + last.height) -
      Math.min(first.y, last.y);
    expect(boxHeight).toBe(
      golden.members[1].y + golden.typedHeight - golden.members[0].y,
    );
    expect(boxHeight).not.toBe(golden.typedHeight);

    // Every element's height is pinned above, so asserting the rejected heights
    // are absent could never fail. Guard instead that the fixture DISTINGUISHES
    // the rules — that the rejected answer is a different answer.
    for (const rejected of golden.rejectedSelectionBoxScale) {
      const want = golden.expected.find((e) => e.id === rejected.id)!;
      expect(rejected.height).not.toBe(want.height);
    }
  });
});

function centreOf(bounds: Bounds): { x: number; y: number } {
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
}

/** Where a rigid rotation about `pivot` would put this member's centre. */
function rotateCentreAbout(
  member: Member,
  pivot: { x: number; y: number },
  deltaDeg: number,
): { x: number; y: number } {
  const rad = (deltaDeg * Math.PI) / 180;
  const dx = member.x + member.width / 2 - pivot.x;
  const dy = member.y + member.height / 2 - pivot.y;
  return {
    x: pivot.x + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: pivot.y + dx * Math.sin(rad) + dy * Math.cos(rad),
  };
}
