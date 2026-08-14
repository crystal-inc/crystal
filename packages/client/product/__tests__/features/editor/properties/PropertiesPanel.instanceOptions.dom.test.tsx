import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

async function renderPanelFor(selection: 'one' | 'two' | 'node' | 'mixed') {
  await renderWithDoc(<PrimaryPropertiesPanel />, {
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
        node: ['plain-node'],
        mixed: ['instance-a', 'plain-node'],
      }[selection];
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(ids)),
      });
    },
  });
}

describe('PropertiesPanel — instance options', () => {
  it.each(['one', 'two'] as const)(
    'shows one instance-options menu when %s selected nodes are instances',
    async (selection) => {
      await renderPanelFor(selection);

      expect(
        screen.getAllByRole('button', { name: 'Instance options' }),
      ).toHaveLength(1);
    },
  );

  it.each(['node', 'mixed'] as const)(
    'does not show instance options for a %s selection',
    async (selection) => {
      await renderPanelFor(selection);

      expect(
        screen.queryByRole('button', { name: 'Instance options' }),
      ).toBeNull();
    },
  );

  it('hides instance options after detaching every selected instance', async () => {
    await renderPanelFor('two');
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Instance options' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Detach instance' }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Instance options' }),
      ).toBeNull();
    });
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['instance-a', 'instance-b']);
  });
});
