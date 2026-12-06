import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
});

async function renderPositionPanel() {
  return renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.addNode({
        ...createNode('frame', {
          transform: {
            x: 272,
            y: 151,
            width: 100,
            height: 80,
            rotation: 0,
          },
        }),
        id: 'node',
      });
      attachSceneGraph(page.sceneGraph);
      useSelectionStore.getState().setSelection([nodeSceneTarget('node')]);
    },
  });
}

describe('selected node position in the inspector', () => {
  it('shows the transform fields in order and writes only the committed coordinate change', async () => {
    const { doc, user } = await renderPositionPanel();

    expect((screen.getByLabelText('X') as HTMLInputElement).value).toBe('272');
    expect((screen.getByLabelText('Y') as HTMLInputElement).value).toBe('151');

    const x = screen.getByLabelText('X') as HTMLInputElement;
    const y = screen.getByLabelText('Y');
    expect(screen.getAllByLabelText('X')).toHaveLength(1);
    expect(screen.getAllByLabelText('Y')).toHaveLength(1);
    expect(x.closest('[data-transform-section]')).not.toBeNull();
    const inOrder = [
      x,
      y,
      screen.getByLabelText('Rotation'),
      screen.getByLabelText('Width'),
      screen.getByLabelText('Height'),
      screen.getByRole('button', { name: 'Vertical layout' }),
    ];
    for (let i = 1; i < inOrder.length; i++) {
      expect(
        inOrder[i - 1]!.compareDocumentPosition(inOrder[i]!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    const undoDepth = doc.undo.undoStackLength;
    await user.click(x);
    await user.tab();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    expect(x.value).toBe('272');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoDepth);

    await user.click(x);
    await act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await user.clear(x);
    await user.type(x, '300');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform.x,
      ).toBe(300),
    );
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform.y,
    ).toBe(151);
  });

  it('discards invalid X on Enter and invalid Y on Tab without errors or source writes', async () => {
    const { doc, user } = await renderPositionPanel();
    const undoDepth = doc.undo.undoStackLength;
    for (const { label, field, commit, previous } of [
      { label: 'X', field: 'x', commit: 'Enter', previous: 272 },
      { label: 'Y', field: 'y', commit: 'Tab', previous: 151 },
    ] as const) {
      const input = screen.getByLabelText(label) as HTMLInputElement;

      await user.click(input);
      await user.clear(input);
      await user.type(input, 'abc');
      if (commit === 'Enter') await user.keyboard('{Enter}');
      else await user.tab();
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));

      expect(input.value).toBe(String(previous));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(doc.undo.undoStackLength).toBe(undoDepth);
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform[
          field
        ],
      ).toBe(previous);
      expect(
        doc.valueSourceIndex.getSource({
          pageId: doc.getPages()[0]!.id,
          sceneTarget: { kind: 'node', nodeId: 'node' },
          bindingTarget: { kind: 'transform', field },
        }),
      ).toBeUndefined();
    }
  });

  it('keeps a valid X expression and its resolved position', async () => {
    const { doc, user } = await renderPositionPanel();
    const x = screen.getByLabelText('X') as HTMLInputElement;

    await user.click(x);
    await user.clear(x);
    await user.type(x, '272+1');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('node')?.components.transform.x,
      ).toBe(273),
    );
    expect(
      doc.valueSourceIndex.getSource({
        pageId: doc.getPages()[0]!.id,
        sceneTarget: { kind: 'node', nodeId: 'node' },
        bindingTarget: { kind: 'transform', field: 'x' },
      })?.source,
    ).toBe('272+1');
  });
});
