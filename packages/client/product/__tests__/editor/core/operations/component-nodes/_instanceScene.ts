import { createInstanceNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

const BOX = { x: 0, y: 0, width: 240, height: 140, rotation: 0 } as const;

/**
 * Two instances of two DIFFERENT components, diverged in different ways, plus
 * a clean instance and a plain frame.
 *
 * Different components on purpose: a selection can mix them, and a property
 * descriptor from one names a definition the other has never heard of. A
 * fixture with one component would never exercise that.
 */
export async function sceneWithTwoInstances() {
  // The wiring `setValueSource.test.ts` uses: a fresh in-memory doc, registered as
  // the current one (the operations resolve it through `getCurrentDoc`), with the
  // scene store shim attached to its first page. `detach` must run in `afterEach`.
  const doc = await WorkspaceTesting.open({ workspaceId: `reset-${Math.random().toString(36).slice(2)}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detach = attachSceneGraph(graph);

  const makeComponent = (name: string) => {
    const set = createTestNode('frame', { componentSet: { defaultVariantId: 'v' } });
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentPropertyDefs', {
      definitions: [{ id: 'p-label', name: 'Label', type: 'text', defaultValue: '' }],
    });
    const variant = { ...createTestNode('frame', { transform: { ...BOX } }), name };
    graph.addNode(variant, set.id);
    return { setId: set.id, variantId: variant.id, name };
  };

  const makeInstance = (component: ReturnType<typeof makeComponent>) => {
    const node = {
      ...createInstanceNode({
        transform: { ...BOX, x: 400 },
        mainComponentId: component.setId,
        activeVariantId: component.variantId,
      }),
      name: component.name,
    };
    graph.addNode(node);
    return node.id;
  };

  const cardComponent = makeComponent('Card');
  const badgeComponent = makeComponent('Badge');

  // A: a property value. B: a size. Neither shares the other's divergence.
  const instanceA = makeInstance(cardComponent);
  graph.updateComponent(instanceA, 'componentProperties', { values: { 'p-label': 'Buy now' } });

  const instanceB = makeInstance(badgeComponent);
  graph.updateComponent(instanceB, 'transform', { width: 500 });

  const cleanInstance = makeInstance(cardComponent);

  const frame = createTestNode('frame', { transform: { ...BOX } });
  graph.addNode(frame);

  const cleanup = () => {
    detach();
    setCurrentDoc(null);
  };

  return { doc, graph, cleanup, instanceA, instanceB, cleanInstance, plainFrame: frame.id };
}
