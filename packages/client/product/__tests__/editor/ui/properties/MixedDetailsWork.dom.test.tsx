import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { resolveTestSceneTarget } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '@test/_test-utils';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';

it('formats only the visible mixed field, and uses its current values', async () => {
  const nodes = Array.from({ length: 100 }, (_, index) =>
    createNode('rect', {
      transform: { x: index, y: index, width: 100, height: 100, rotation: 0 },
    }),
  );
  let detach = () => {};
  const mounted = await renderWithDoc(<div />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.batchUpdate(() => {
        for (const node of nodes) page.sceneGraph.addNode(node);
      });
      detach = attachSceneGraph(page.sceneGraph);
      useActivePageStore.setState({ activePageId: page.id });
    },
  });
  let reads = 0;
  const targets = nodes.map((node, index) => {
    const resolved = resolveTestSceneTarget(
      mounted.doc,
      nodeSceneTarget(node.id),
    );
    return {
      ...resolved,
      node: {
        ...resolved.node,
        get name() {
          reads++;
          return `Mixed node ${index}`;
        },
      },
    };
  });
  try {
    mounted.rerender(
      <TransformInputs selection={createPropertyPanelSelection(targets)} />,
    );
    expect(reads).toBe(0);
    expect(screen.queryByText('Mixed node 0')).toBeNull();
    await mounted.user.click(screen.getByLabelText('X'));
    expect(reads).toBeGreaterThanOrEqual(nodes.length);
    const row = (await screen.findByText('Mixed node 12')).closest('li');
    expect(row?.textContent).toBe('Mixed node 1212');
    const nextTargets = targets.map((target) => ({
      ...target,
      node: {
        ...target.node,
        components: {
          ...target.node.components,
          transform: {
            ...target.node.components.transform,
            x: target.node.components.transform.x + 100,
          },
        },
      },
    }));
    mounted.rerender(
      <TransformInputs selection={createPropertyPanelSelection(nextTargets)} />,
    );
    expect(screen.getByText('Mixed node 12').closest('li')?.textContent).toBe(
      'Mixed node 12112',
    );
  } finally {
    mounted.unmount();
    detach();
    useActivePageStore.setState({ activePageId: null });
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
    setCurrentDoc(null);
    await mounted.doc.destroy();
  }
});
