import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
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
import { describe, expect, it, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import type { TransformComponent } from '@repo/engine/nodes';
import {
  concatAffine,
  computeCombinedBounds,
  getNodeWorldCorners,
  mapAffinePoint,
  transformAffine,
  type Bounds,
} from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import type { ComponentProps } from 'react';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { SizeInputs } from '@/features/editor/ui/properties/sections/SizeInputs';
import { renderWithDoc } from '../../../../_test-utils';
import {
  PANEL_HEIGHT_PER_ELEMENT,
  PANEL_ROTATION_PER_ELEMENT,
  PANEL_WIDTH_PER_ELEMENT,
  PANEL_X_PER_ELEMENT,
  PANEL_Y_PER_ELEMENT,
} from './__goldens__/panelTransformFields';

/** Position and size, which the panel now shows in two sections. */
function TransformAndSize(props: ComponentProps<typeof TransformInputs>) {
  return (
    <>
      <TransformInputs {...props} />
      <SizeInputs {...props} />
    </>
  );
}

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
): Promise<{
  doc: WorkspaceDoc;
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'];
}> {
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
    <PropertyPanelSelectionHarness
      ids={order ?? members.map((m) => m.id)}
      component={TransformAndSize}
    />,
  );
  return { doc: rendered.doc, user: rendered.user };
}

function transformOf(doc: WorkspaceDoc, id: string): TransformComponent {
  const node = doc.getPages()[0]!.sceneGraph.getNode(id);
  if (!node) throw new Error(`node ${id} is gone`);
  return node.components.transform;
}

function withPointerLockStubbed(
  fn: () => Promise<void>,
  grantLock = true,
): Promise<void> {
  const origRPL = (HTMLElement.prototype as { requestPointerLock?: () => void })
    .requestPointerLock;
  const origEPL = (Document.prototype as { exitPointerLock?: () => void })
    .exitPointerLock;
  (
    HTMLElement.prototype as { requestPointerLock?: () => void }
  ).requestPointerLock = function (this: HTMLElement) {
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      value: grantLock ? this : null,
    });
  };
  (Document.prototype as { exitPointerLock?: () => void }).exitPointerLock =
    () => {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        value: null,
      });
    };
  return fn().finally(() => {
    cleanup();
    (
      HTMLElement.prototype as { requestPointerLock?: () => void }
    ).requestPointerLock = origRPL;
    (Document.prototype as { exitPointerLock?: () => void }).exitPointerLock =
      origEPL;
  });
}

function scrubLabelFor(input: HTMLInputElement): HTMLElement {
  const associated = input.id
    ? document.querySelector(`label[for="${input.id}"]`)
    : null;
  let ancestor: HTMLElement | null = input.parentElement;
  let scrubber = associated;
  while (!(scrubber instanceof HTMLElement) && ancestor) {
    scrubber = ancestor.querySelector('.cursor-ew-resize');
    ancestor = ancestor.parentElement;
  }
  if (!(scrubber instanceof HTMLElement)) {
    throw new Error(
      `Missing scrub label for '${input.getAttribute('aria-label') ?? input.id}'`,
    );
  }
  return scrubber;
}

function cornersFromAffine(
  transform: TransformComponent,
  parent: TransformComponent,
) {
  const affine = concatAffine(
    transformAffine(parent),
    transformAffine(transform),
  );
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ].map((point) => mapAffinePoint(affine, point));
}

function expectCornersClose(
  actual: readonly { x: number; y: number }[],
  expected: readonly { x: number; y: number }[],
): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((point, index) => {
    expect(point.x).toBeCloseTo(expected[index]!.x, 8);
    expect(point.y).toBeCloseTo(expected[index]!.y, 8);
  });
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
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await user.clear(input);
  await user.type(input, String(value));
  await user.keyboard('{Enter}');
}

describe('TransformInputs — a multi-selection field writes per element', () => {
  afterEach(() => cleanup());

  it.each([false, true])(
    'resizes authored path geometry from W with ratio locked: %s',
    async (locked) => {
      const rendered = await renderWithDoc(<div />);
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      const path = createNode('path', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        path: {
          fillRule: 'evenodd',
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: { x: 25, y: 10 },
                  vertexType: 'straight',
                },
                {
                  x: 100,
                  y: 100,
                  handleIn: { x: -25, y: -10 },
                  handleOut: null,
                  vertexType: 'straight',
                },
              ],
            },
          ],
        },
      });
      graph.addNode(path);
      rendered.rerender(
        <PropertyPanelSelectionHarness
          ids={[path.id]}
          component={TransformAndSize}
        />,
      );
      if (locked)
        await rendered.user.click(
          screen.getByRole('button', { name: 'Lock aspect ratio' }),
        );
      await typeInto(rendered.user, 'W', 200);
      await awaitWorkspaceActionsIdle(rendered.doc);
      await waitFor(() => {
        const updated = graph.getNode(path.id)!;
        expect(updated.components.transform.width).toBe(200);
        expect(updated.components.transform.height).toBe(locked ? 200 : 100);
        expect(updated.components.path?.subPaths[0]?.vertices[1]).toMatchObject(
          { x: 200, y: locked ? 200 : 100 },
        );
        expect(
          updated.components.path?.subPaths[0]?.vertices[0]?.handleOut,
        ).toEqual({ x: 50, y: locked ? 20 : 10 });
      });
      act(() => rendered.doc.undo.undo());
      expect(graph.getNode(path.id)?.components.path).toEqual(
        path.components.path,
      );
      expect(graph.getNode(path.id)?.components.transform.width).toBe(100);
      act(() => rendered.doc.undo.redo());
      expect(
        graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1]?.x,
      ).toBe(200);
    },
  );

  it.each(['line', 'arrow'] as const)(
    'resizes actual %s points when W is typed for a mixed selection',
    async (type) => {
      const rendered = await renderWithDoc(<div />);
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      const node = createNode(type, {
        transform: { x: 0, y: 0, width: 100, height: 1, rotation: 0 },
        points: {
          points: [
            [0, 0.5],
            [100, 0.5],
          ],
        },
      });
      graph.addNode(node);
      const rect = createNode('rect', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(rect);
      rendered.rerender(
        <PropertyPanelSelectionHarness
          ids={[node.id, rect.id]}
          component={TransformAndSize}
        />,
      );
      await typeInto(rendered.user, 'W', 200);
      await awaitWorkspaceActionsIdle(rendered.doc);
      await waitFor(() =>
        expect(graph.getNode(node.id)?.components.points?.points).toEqual([
          [0, 0.5],
          [200, 0.5],
        ]),
      );
      act(() => rendered.doc.undo.undo());
      expect(graph.getNode(node.id)?.components.points?.points).toEqual([
        [0, 0.5],
        [100, 0.5],
      ]);
    },
  );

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

    // THE SELECTION BOX IS WHERE THE REJECTED ANSWER SHOWS. The replaced rule
    // read the typed number as the box's LEFT EDGE and moved every element by
    // that one delta, which keeps them 300 apart and leaves the box 400 wide.
    // Writing per element stacks them, so the box collapses onto one element.
    const first = transformOf(doc, golden.members[0].id);
    const second = transformOf(doc, golden.members[1].id);
    expect(
      Math.max(first.x + first.width, second.x + second.width) -
        Math.min(first.x, second.x),
    ).toBe(golden.selectionBoxWidth);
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

    // Same discriminator on the other axis: one shared delta leaves the two 300
    // apart and the box 400 tall; per element stacks them onto 100.
    const first = transformOf(doc, golden.members[0].id);
    const second = transformOf(doc, golden.members[1].id);
    expect(
      Math.max(first.y + first.height, second.y + second.height) -
        Math.min(first.y, second.y),
    ).toBe(golden.selectionBoxHeight);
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
    // THE SELECTION BOX IS WHERE THE REJECTED ANSWER SHOWS. The replaced rule
    // read the typed number as the BOX's width, so it would leave the box at the
    // typed 200 and shrink both elements to 50. Writing per element leaves the
    // origins alone, so the box grows to 500 and the gap SHRINKS to 100 — it is
    // not scaled, the box grew by the width difference alone.
    expect(second.x - (first.x + first.width)).toBe(golden.gapAfter);
    expect(second.x + second.width - first.x).toBe(golden.selectionBoxWidth);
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
    // typed number and halved both elements. Derived from the fixture rather
    // than taken on trust.
    const first = transformOf(doc, golden.members[0].id);
    const last = transformOf(doc, golden.members[1].id);
    const boxHeight =
      Math.max(first.y + first.height, last.y + last.height) -
      Math.min(first.y, last.y);
    expect(boxHeight).toBe(
      golden.members[1].y + golden.typedHeight - golden.members[0].y,
    );
    expect(boxHeight).not.toBe(golden.typedHeight);
  });
});

describe('TransformInputs — parent-local affine scrub contract', () => {
  afterEach(() => {
    presenceProvider.setLocalPresence(null);
    setCurrentLocalScene(null);
    cleanup();
  });

  it('previews a held unlocked drag and commits only on release outside the input', async () => {
    await withPointerLockStubbed(async () => {
      const rendered = await renderWithDoc(<div />);
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      graph.addNode({
        ...createNode('rect', {
          transform: { x: 10, y: 20, width: 100, height: 70, rotation: 0 },
        }),
        id: 'held-drag',
      });
      attachSceneGraph(graph);
      const localScene = new LocalScene(graph);
      setCurrentLocalScene(localScene);
      rendered.doc.undo.stopCapturing();
      const undoBefore = rendered.doc.undo.undoStackLength;
      rendered.rerender(
        <PropertyPanelSelectionHarness
          ids={['held-drag']}
          component={TransformAndSize}
        />,
      );

      const input = screen.getByLabelText('W') as HTMLInputElement;
      await rendered.user.pointer({
        target: scrubLabelFor(input),
        keys: '[MouseLeft>]',
        coords: { clientX: 100 },
      });
      await rendered.user.pointer({
        target: document.body,
        coords: { clientX: 104 },
      });
      expect(input.value).toBe('104');
      expect(
        localScene.getEffectiveNode('held-drag')?.components.transform.width,
      ).toBe(104);
      expect(graph.getNode('held-drag')?.components.transform.width).toBe(100);
      await rendered.user.pointer({
        target: document.body,
        coords: { clientX: 102 },
      });
      expect(input.value).toBe('102');
      expect(
        localScene.getEffectiveNode('held-drag')?.components.transform.width,
      ).toBe(102);

      await rendered.user.pointer('[/MouseLeft]');
      await awaitWorkspaceActionsIdle(rendered.doc);
      expect(graph.getNode('held-drag')?.components.transform.width).toBe(102);
      expect(rendered.doc.undo.undoStackLength).toBe(undoBefore + 1);
      await rendered.user.pointer({
        target: document.body,
        coords: { clientX: 120 },
      });
      expect(input.value).toBe('102');
      expect(
        localScene.getEffectiveNode('held-drag')?.components.transform.width,
      ).toBe(102);
      expect(rendered.doc.undo.undoStackLength).toBe(undoBefore + 1);
    }, false);
  });

  it('previews and commits five independent affine-parent field scrubs in one panel', async () => {
    const cases = [
      // A bindable field's label slot is its Token binding button, so its input
      // is named by the field (`Width`), not by the label glyph (`W`).
      { label: 'X', name: 'X', movementX: 17 },
      { label: 'Y', name: 'Y', movementX: -13 },
      { label: 'W', name: 'Width', movementX: 29 },
      { label: 'H', name: 'Height', movementX: 23 },
      { label: 'Rotation', name: 'Rotation', movementX: 19 },
    ] as const;
    await withPointerLockStubbed(async () => {
      const rendered = await renderWithDoc(<div />);
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      const parentTransform = {
        x: 240,
        y: -75,
        width: 400,
        height: 300,
        rotation: 31,
        skew: -18,
        flipHorizontal: true,
      };
      const childTransform = {
        x: 43,
        y: -22,
        width: 137,
        height: 68,
        rotation: 47,
        skew: 13,
        flipHorizontal: true,
      };
      graph.addNode({
        ...createNode('frame', { transform: parentTransform }),
        id: 'affine-parent',
      });
      for (const { label } of cases) {
        graph.addNode(
          {
            ...createNode('rect', { transform: childTransform }),
            id: `affine-child-${label}`,
          },
          'affine-parent',
        );
      }
      attachSceneGraph(graph);
      const localScene = new LocalScene(graph);
      setCurrentLocalScene(localScene);
      for (const { label, name, movementX } of cases) {
        const id = `affine-child-${label}`;
        rendered.doc.undo.stopCapturing();
        const undoBefore = rendered.doc.undo.undoStackLength;
        rendered.rerender(
          <PropertyPanelSelectionHarness
            ids={[id]}
            component={TransformAndSize}
          />,
        );

        expect(graph.getNode(id)?.parentId).toBe('affine-parent');
        expect(localScene.getEffectiveNode(id)?.components.transform).toEqual(
          childTransform,
        );
        const input = screen.getByLabelText(name) as HTMLInputElement;
        fireEvent.pointerDown(scrubLabelFor(input));
        act(() => {
          window.dispatchEvent(new MouseEvent('mousemove', { movementX }));
        });

        const effectiveLocal =
          localScene.getEffectiveNode(id)?.components.transform;
        expect(effectiveLocal).toBeDefined();
        const field =
          label === 'W'
            ? 'width'
            : label === 'H'
              ? 'height'
              : (label.toLowerCase() as 'x' | 'y' | 'rotation');
        const expectedLocal = {
          ...childTransform,
          [field]: childTransform[field] + movementX,
        };
        expect(effectiveLocal).toEqual(expectedLocal);
        expect(graph.getNode(id)?.components.transform).toEqual(
          childTransform,
        );

        act(() => window.dispatchEvent(new MouseEvent('mouseup')));
        await awaitWorkspaceActionsIdle(rendered.doc);

        const committed = graph.getNode(id)!.components.transform;
        expect(committed).toEqual(effectiveLocal);
        expectCornersClose(
          getNodeWorldCorners(graph, id) ?? [],
          cornersFromAffine(expectedLocal, parentTransform),
        );
        expect(rendered.doc.undo.undoStackLength).toBe(undoBefore + 1);
        await waitFor(() =>
          expect(presenceProvider.getLocalPresence()).toBeNull(),
        );
      }
    });
  });

  it('bound width previews and cancels both patches, then commits them in one undo item', async () => {
    await withPointerLockStubbed(async () => {
      const rendered = await renderWithDoc(<div />);
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      graph.addNode({
        ...createNode('frame', {
          transform: {
            x: 240,
            y: -75,
            width: 400,
            height: 300,
            rotation: 31,
            skew: -18,
            flipHorizontal: true,
          },
        }),
        id: 'affine-parent',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: 43,
              y: -22,
              width: 137,
              height: 68,
              rotation: 47,
              skew: 13,
              flipHorizontal: true,
            },
          }),
          id: 'affine-child',
        },
        'affine-parent',
      );
      graph.updateComponent('affine-child', 'valueSources', {
        sources: { 'transform:width': { source: '1rem' } },
      });
      attachSceneGraph(graph);
      const localScene = new LocalScene(graph);
      setCurrentLocalScene(localScene);
      rendered.doc.undo.stopCapturing();
      const before = graph.getNode('affine-child')!;
      const undoBefore = rendered.doc.undo.undoStackLength;
      rendered.rerender(
        <PropertyPanelSelectionHarness
          ids={['affine-child']}
          component={TransformAndSize}
        />,
      );

      const input = screen.getByLabelText('Width') as HTMLInputElement;
      fireEvent.pointerDown(scrubLabelFor(input));
      act(() =>
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 12 })),
      );
      expect(
        localScene.getEffectiveNode('affine-child')?.components.transform.width,
      ).toBe(149);
      expect(
        localScene.getEffectiveNode('affine-child')?.components.valueSources
          ?.sources['transform:width'],
      ).toBeUndefined();
      expect(
        graph.getNode('affine-child')?.components.valueSources?.sources[
          'transform:width'
        ]?.source,
      ).toBe('1rem');

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });

      expect(graph.getNode('affine-child')?.components.transform).toEqual(
        before.components.transform,
      );
      expect(
        graph.getNode('affine-child')?.components.valueSources?.sources[
          'transform:width'
        ]?.source,
      ).toBe('1rem');
      expect(rendered.doc.undo.undoStackLength).toBe(undoBefore);
      expect(presenceProvider.getLocalPresence()).toBeNull();

      fireEvent.pointerDown(scrubLabelFor(input));
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX: 12 }));
        window.dispatchEvent(new MouseEvent('mouseup'));
      });
      await awaitWorkspaceActionsIdle(rendered.doc);
      await waitFor(() =>
        expect(presenceProvider.getLocalPresence()).toBeNull(),
      );
      expect(graph.getNode('affine-child')?.components.transform.width).toBe(
        149,
      );
      expect(
        graph.getNode('affine-child')?.components.valueSources?.sources[
          'transform:width'
        ],
      ).toBeUndefined();
      expect(rendered.doc.undo.undoStackLength).toBe(undoBefore + 1);

      act(() => rendered.doc.undo.undo());
      expect(graph.getNode('affine-child')?.components.transform.width).toBe(
        137,
      );
      expect(
        graph.getNode('affine-child')?.components.valueSources?.sources[
          'transform:width'
        ]?.source,
      ).toBe('1rem');
    });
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
