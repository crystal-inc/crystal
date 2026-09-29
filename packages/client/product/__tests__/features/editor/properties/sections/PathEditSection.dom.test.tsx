import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  setCurrentLocalScene(null);
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('Path edit inspector', () => {
  it('keeps common properties beside contour controls and writes one contour edit', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createNode('path', {
            transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
            path: {
              fillRule: 'nonzero',
              subPaths: [
                {
                  closed: true,
                  vertices: [
                    {
                      x: 0,
                      y: 0,
                      handleIn: null,
                      handleOut: null,
                      vertexType: 'straight',
                    },
                    {
                      x: 100,
                      y: 0,
                      handleIn: null,
                      handleOut: null,
                      vertexType: 'straight',
                    },
                  ],
                },
              ],
            },
          }),
          id: 'editable-path',
        });
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget('editable-path')]);
        useSelectionStore.getState().setEditingPathId('editable-path');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    expect(screen.getByRole('button', { name: 'Add fill' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Appearance' })).toBeDefined();
    const fillCount =
      graph.getNode('editable-path')!.components.fills!.fills.length;
    await rendered.user.click(screen.getByRole('button', { name: 'Add fill' }));
    expect(
      graph.getNode('editable-path')!.components.fills!.fills,
    ).toHaveLength(fillCount + 1);
    expect(screen.getByRole('button', { name: 'Open path' })).toBeDefined();
    await rendered.user.click(
      screen.getByRole('button', { name: 'Open path' }),
    );
    await waitFor(() => {
      expect(
        graph.getNode('editable-path')!.components.path!.subPaths[0]!.closed,
      ).toBe(false);
      expect(screen.getByRole('button', { name: 'Close path' })).toBeDefined();
    });

    graph.addNode({ ...createNode('rect'), id: 'other-shape' });
    useSelectionStore.getState().select(nodeSceneTarget('other-shape'));
    await waitFor(() => {
      expect(useSelectionStore.getState().editingPathId).toBeNull();
      expect(screen.queryByRole('button', { name: 'Close path' })).toBeNull();
    });
  });
});
