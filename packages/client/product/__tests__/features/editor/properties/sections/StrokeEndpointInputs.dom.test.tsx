import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { createNode } from '@repo/engine/nodes';

async function setup() {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  function select(type: 'line' | 'arrow' | 'rect') {
    const node = createNode(type);
    graph.addNode(node);
    rendered.rerender(
      <PropertyPanelSelectionHarness
        key={node.id}
        ids={[node.id]}
        component={StrokeInputs}
      />,
    );
    return node.id;
  }
  return { doc, user, graph, select };
}

describe('Stroke endpoint inputs', () => {
  it.each(['line', 'arrow'] as const)(
    'edits and swaps independent %s ends inside Stroke with separate undo entries',
    async (type) => {
      const { doc, user, graph, select } = await setup();
      const id = select(type);
      expect(
        screen.getByRole('combobox', { name: 'Start point' }).textContent,
      ).toContain('Square');
      expect(
        screen.getByRole('combobox', { name: 'End point' }).textContent,
      ).toContain(type === 'arrow' ? 'Arrow' : 'Square');
      expect(screen.queryByText('Arrowheads')).toBeNull();
      expect(screen.queryByText('Start point')).toBeNull();
      expect(screen.queryByText('End point')).toBeNull();
      doc.undo.stopCapturing();
      const baseline = doc.undo.undoStackLength;
      await user.click(screen.getByRole('combobox', { name: 'Start point' }));
      expect(
        screen.getAllByRole('option').map((option) => option.textContent),
      ).toEqual(['Square', 'Round', 'Arrow']);
      const divider = screen.getByRole('separator');
      expect(
        divider.compareDocumentPosition(
          screen.getByRole('option', { name: 'Arrow' }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await user.click(screen.getByRole('option', { name: 'Round' }));
      await waitFor(() =>
        expect(graph.getNode(id)!.components.endpoints).toEqual({
          start: 'round',
          end: type === 'arrow' ? 'arrow' : 'none',
        }),
      );
      expect(doc.undo.undoStackLength).toBe(baseline + 1);
      doc.undo.undo();
      await waitFor(() =>
        expect(graph.getNode(id)!.components.endpoints).toEqual({
          start: 'none',
          end: type === 'arrow' ? 'arrow' : 'none',
        }),
      );
      expect(doc.undo.undoStackLength).toBe(baseline);

      const swapId = select(type);
      if (type === 'line') {
        expect(
          screen.queryByRole('button', { name: 'Swap endpoints' }),
        ).toBeNull();
        await user.click(screen.getByRole('combobox', { name: 'End point' }));
        await user.click(screen.getByRole('option', { name: 'Arrow' }));
      }
      doc.undo.stopCapturing();
      const beforeSwap = doc.undo.undoStackLength;
      await user.click(screen.getByRole('button', { name: 'Swap endpoints' }));
      await waitFor(() =>
        expect(graph.getNode(swapId)!.components.endpoints).toEqual({
          start: 'arrow',
          end: 'none',
        }),
      );
      expect(doc.undo.undoStackLength).toBe(beforeSwap + 1);
      doc.undo.undo();
      await waitFor(() =>
        expect(graph.getNode(swapId)!.components.endpoints).toEqual({
          start: 'none',
          end: 'arrow',
        }),
      );
      await user.click(screen.getByRole('combobox', { name: 'Start point' }));
      await user.click(screen.getByRole('option', { name: 'Arrow' }));
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Swap endpoints' }),
        ).toBeNull(),
      );

      // A selected shape with no endpoint component still exposes neither control.
      if (type === 'line') {
        select('rect');
        expect(
          screen.queryByRole('combobox', { name: 'Start point' }),
        ).toBeNull();
        expect(
          screen.queryByRole('combobox', { name: 'End point' }),
        ).toBeNull();
      }
    },
  );
});
