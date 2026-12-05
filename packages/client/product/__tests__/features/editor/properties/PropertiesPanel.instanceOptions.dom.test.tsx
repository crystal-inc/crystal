import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createInstanceNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { renderWithDoc } from '../../../_test-utils';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

function renderPanelFor(selection: 'one' | 'two') {
  return renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      const component = {
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'componentVariant',
        name: 'Component',
      };
      graph.addNode(component);
      graph.addNode(
        {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id: 'variant',
          name: 'Default',
        },
        component.id,
      );
      for (const [id, x] of [
        ['instance-a', 0],
        ['instance-b', 200],
      ] as const) {
        graph.addNode({
          ...createInstanceNode({
            transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
            componentSetId: component.id,
            variantId: 'variant',
          }),
          id,
          name: 'Component',
        });
      }
      graph.addNode({ ...createTestNode('frame'), id: 'plain-node' });
      attachSceneGraph(graph);
      const ids = {
        one: ['instance-a'],
        two: ['instance-a', 'instance-b'],
      }[selection];
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(ids)),
      });
    },
  });
}

describe('PropertiesPanel — instance options', () => {
  it('shows instance options only when the selection contains instances alone', async () => {
    await renderPanelFor('one');
    const options = { name: 'Instance options' };
    expect(screen.getAllByRole('button', options)).toHaveLength(1);

    const selectFixtureNodes = (ids: readonly string[]) => {
      act(() => {
        useSelectionStore.setState({
          selection: createSceneSelection(nodeSceneTargets(ids)),
        });
      });
      const { settledSelection } = useSelectionStore.getState();
      expect([...sceneSelectionNodeIds(settledSelection)]).toEqual(ids);
    };

    selectFixtureNodes(['plain-node']);
    expect(screen.queryByRole('button', options)).toBeNull();

    selectFixtureNodes(['instance-a']);
    expect(screen.getAllByRole('button', options)).toHaveLength(1);

    selectFixtureNodes(['instance-a', 'plain-node']);
    expect(screen.queryByRole('button', options)).toBeNull();
  });

  it('hides instance options after detaching every selected instance', async () => {
    const { doc, user } = await renderPanelFor('two');
    const options = screen.getAllByRole('button', { name: 'Instance options' });
    expect(options).toHaveLength(1);
    await user.click(options[0]!);
    await user.click(
      await screen.findByRole('menuitem', { name: 'Detach instance' }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Instance options' }),
      ).toBeNull();
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const id of ['instance-a', 'instance-b']) {
      const detached = graph.getNode(id);
      expect(detached).toBeDefined();
      expect(detached?.components.instance).toBeUndefined();
    }
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['instance-a', 'instance-b']);
  });
});
