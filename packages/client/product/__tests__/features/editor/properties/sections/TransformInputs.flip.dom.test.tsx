import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createNode, type TransformComponent } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { renderWithDoc } from '../../../../_test-utils';

interface Member {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly parentId?: string;
}

async function renderSelection(members: readonly Member[]) {
  const rendered = await renderWithDoc(<div />);
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  for (const parentId of new Set(
    members.flatMap(({ parentId }) => (parentId ? [parentId] : [])),
  )) {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 200, y: 300, width: 400, height: 300, rotation: 0 },
      }),
      id: parentId,
    });
  }
  for (const member of members) {
    graph.addNode(
      {
        ...createNode('rect', {
          transform: {
            x: member.x,
            y: member.y,
            width: member.width,
            height: member.height,
            rotation: 0,
          },
        }),
        id: member.id,
      },
      member.parentId,
    );
  }
  rendered.rerender(
    <PropertyPanelSelectionHarness
      ids={members.map(({ id }) => id)}
      component={TransformInputs}
    />,
  );
  return rendered;
}

function transformOf(doc: WorkspaceDoc, id: string): TransformComponent {
  const node = doc.getPages()[0]!.sceneGraph.getNode(id);
  if (!node) throw new Error(`Expected node '${id}'`);
  return node.components.transform;
}

describe('TransformInputs flip buttons', () => {
  afterEach(() => cleanup());

  it.each([
    ['Flip horizontal', 'horizontal', { a: 110, b: 10 }],
    ['Flip vertical', 'vertical', { a: 130, b: 20 }],
  ] as const)(
    '%s reflects a same-parent multi-selection around one wrapper in one notification/history entry',
    async (buttonName, axis, expectedOrigins) => {
      const { doc, user } = await renderSelection([
        { id: 'a', x: 10, y: 20, width: 20, height: 30 },
        { id: 'b', x: 90, y: 110, width: 40, height: 50 },
      ]);
      const graph = doc.getPages()[0]!.sceneGraph;
      doc.undo.stopCapturing();
      const historyBefore = doc.undo.undoStackLength;
      const before = new Map([
        ['a', { ...transformOf(doc, 'a') }],
        ['b', { ...transformOf(doc, 'b') }],
      ]);
      let notifications = 0;
      const unsubscribe = graph.subscribeAll(() => {
        notifications += 1;
      });

      await user.click(screen.getByRole('button', { name: buttonName }));
      await act(async () => awaitWorkspaceActionsIdle(doc));
      unsubscribe();

      const coordinate = axis === 'horizontal' ? 'x' : 'y';
      expect(transformOf(doc, 'a')[coordinate]).toBeCloseTo(
        expectedOrigins.a,
        8,
      );
      expect(transformOf(doc, 'b')[coordinate]).toBeCloseTo(
        expectedOrigins.b,
        8,
      );
      expect(notifications).toBe(1);
      expect(doc.undo.undoStackLength).toBe(historyBefore + 1);

      await act(async () => doc.undo.undoAsync());
      expect(transformOf(doc, 'a')).toEqual(before.get('a'));
      expect(transformOf(doc, 'b')).toEqual(before.get('b'));
      await act(async () => doc.undo.redoAsync());
      expect(transformOf(doc, 'a')[coordinate]).toBeCloseTo(
        expectedOrigins.a,
        8,
      );
      expect(transformOf(doc, 'b')[coordinate]).toBeCloseTo(
        expectedOrigins.b,
        8,
      );
    },
  );

  it('keeps a single selection on the existing per-element in-place path', async () => {
    const { doc, user } = await renderSelection([
      { id: 'only', x: 30, y: 40, width: 80, height: 50 },
    ]);
    const before = { ...transformOf(doc, 'only') };

    await user.click(screen.getByRole('button', { name: 'Flip horizontal' }));
    await act(async () => awaitWorkspaceActionsIdle(doc));

    const after = transformOf(doc, 'only');
    expect(after.x).toBe(before.x);
    expect(after.y).toBe(before.y);
    expect(after.flipHorizontal).toBe(true);
  });

  it('reflects members of separate parents around the shared frame in one atomic action', async () => {
    const { doc, user } = await renderSelection([
      { id: 'a', x: 10, y: 20, width: 20, height: 30, parentId: 'p1' },
      { id: 'b', x: 90, y: 110, width: 40, height: 50, parentId: 'p2' },
    ]);
    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const historyBefore = doc.undo.undoStackLength;
    const before = new Map([
      ['a', { ...transformOf(doc, 'a') }],
      ['b', { ...transformOf(doc, 'b') }],
    ]);
    let notifications = 0;
    const unsubscribe = graph.subscribeAll(() => {
      notifications += 1;
    });

    await user.click(screen.getByRole('button', { name: 'Flip vertical' }));
    await act(async () => awaitWorkspaceActionsIdle(doc));
    unsubscribe();

    // Both parents start at (200,300): the shared world Y hull is 320..460.
    const expectedY = { a: 130, b: 20 };
    for (const id of ['a', 'b'] as const) {
      expect(transformOf(doc, id).x).toBeCloseTo(before.get(id)!.x, 8);
      expect(transformOf(doc, id).y).toBeCloseTo(expectedY[id], 8);
      expect(transformOf(doc, id).flipHorizontal).toBe(true);
    }
    expect(notifications).toBe(1);
    expect(doc.undo.undoStackLength).toBe(historyBefore + 1);
    await act(async () => {
      doc.undo.undo();
    });
    for (const id of ['a', 'b'])
      expect(transformOf(doc, id)).toEqual(before.get(id));
    await act(async () => {
      doc.undo.redo();
    });
    for (const id of ['a', 'b'] as const) {
      expect(transformOf(doc, id).y).toBeCloseTo(expectedY[id], 8);
    }
  });

  it('rejects a reentrant click while the first awaited flip action is active', async () => {
    const { doc } = await renderSelection([
      { id: 'a', x: 10, y: 20, width: 20, height: 30 },
      { id: 'b', x: 90, y: 110, width: 40, height: 50 },
    ]);
    doc.undo.stopCapturing();
    const historyBefore = doc.undo.undoStackLength;
    const button = screen.getByRole('button', { name: 'Flip horizontal' });

    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => awaitWorkspaceActionsIdle(doc));

    expect(transformOf(doc, 'a').x).toBeCloseTo(110, 8);
    expect(transformOf(doc, 'b').x).toBeCloseTo(10, 8);
    expect(doc.undo.undoStackLength).toBe(historyBefore + 1);
  });
});
