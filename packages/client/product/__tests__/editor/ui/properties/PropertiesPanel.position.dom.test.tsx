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
  it('shows position and rotation at the top, then the Layout section with size and the auto layout mode', async () => {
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

  it('does not write or show an error when an unchanged coordinate loses focus', async () => {
    const { doc, user } = await renderPositionPanel();
    const undoDepth = doc.undo.undoStackLength;
    const x = screen.getByLabelText('X') as HTMLInputElement;

    await user.click(x);
    await user.tab();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));

    expect(x.value).toBe('272');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoDepth);
  });

  it.each([
    { label: 'X', field: 'x', commit: 'Enter', previous: 272 },
    { label: 'Y', field: 'y', commit: 'Tab', previous: 151 },
  ] as const)(
    'discards invalid $label on $commit without an error or source write',
    async ({ label, field, commit, previous }) => {
      const { doc, user } = await renderPositionPanel();
      const undoDepth = doc.undo.undoStackLength;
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
    },
  );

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
