import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { createNode } from '@repo/engine/nodes';

async function setup(type: 'line' | 'arrow' | 'rect') {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  const node = createNode(type);
  graph.addNode(node);
  rendered.rerender(
    <PropertyPanelSelectionHarness ids={[node.id]} component={StrokeInputs} />,
  );
  return { doc, user, graph, id: node.id };
}

describe('Stroke endpoint inputs', () => {
  it.each(['line', 'arrow'] as const)(
    'edits independent %s ends inside Stroke and supports undo',
    async (type) => {
      const { doc, user, graph, id } = await setup(type);
      expect(
        screen.getByRole('combobox', { name: 'Start point' }).textContent,
      ).toContain('Square');
      expect(
        screen.getByRole('combobox', { name: 'End point' }).textContent,
      ).toContain(type === 'arrow' ? 'Arrow' : 'Square');
      expect(screen.queryByText('Arrowheads')).toBeNull();
      doc.undo.stopCapturing();
      const baseline = doc.undo.undoStackLength;
      await user.click(screen.getByRole('combobox', { name: 'Start point' }));
      expect(screen.queryByRole('option', { name: 'None' })).toBeNull();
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
        expect(graph.getNode(id)!.components.endpoints?.start).toBe('none'),
      );
    },
  );

  it('hides endpoint controls for shapes which do not support them', async () => {
    await setup('rect');
    expect(screen.queryByRole('combobox', { name: 'Start point' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'End point' })).toBeNull();
  });
});
