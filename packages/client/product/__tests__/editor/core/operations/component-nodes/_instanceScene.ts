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
 *
 * The two property definitions therefore have DISTINCT ids and the SAME display
 * name. That pairing is the whole point: it is what a merged menu row looks like
 * (one line reading "Label", standing for two definitions), and it is the only
 * shape in which "matched by def id" and "matched by kind" give different
 * answers. Both instances carry a value under their own def, so a matcher that
 * ignored `defId` would clear one it was never asked to.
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

  // Named the way the product names a component: `createComponent` puts the
  // component's name on the SET and calls its first variant 'Default', and
  // `createInstance` names a new instance after the SET. Giving the instance the
  // VARIANT's name instead would make every instance here look untouched to a
  // comparison against either node, and hide which one is actually read.
  const makeComponent = (name: string, propertyId: string) => {
    const set = { ...createTestNode('frame', { componentSet: { defaultVariantId: 'v' } }), name };
    graph.addNode(set);
    // Same display name across components, different id — see the note above.
    graph.updateComponent(set.id, 'componentPropertyDefs', {
      definitions: [{ id: propertyId, name: 'Label', type: 'text', defaultValue: '' }],
    });
    const variant = { ...createTestNode('frame', { transform: { ...BOX } }), name: 'Default' };
    graph.addNode(variant, set.id);
    return { setId: set.id, variantId: variant.id, name, propertyId };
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

  const cardComponent = makeComponent('Card', 'card-label');
  const badgeComponent = makeComponent('Badge', 'badge-label');

  // A: a property value under Card's def.
  const instanceA = makeInstance(cardComponent);
  graph.updateComponent(instanceA, 'componentProperties', {
    values: { [cardComponent.propertyId]: 'Buy now' },
  });

  // B: a size, which A does not have, AND a property value under a def id A's
  // component has never heard of. The size gives the two instances divergences
  // of different KINDS; the property gives them one of the same kind under a
  // different id, which is the case a kind-only matcher would get wrong.
  const instanceB = makeInstance(badgeComponent);
  graph.updateComponent(instanceB, 'transform', { width: 500 });
  graph.updateComponent(instanceB, 'componentProperties', {
    values: { [badgeComponent.propertyId]: 'Sale' },
  });

  const cleanInstance = makeInstance(cardComponent);

  const frame = createTestNode('frame', { transform: { ...BOX } });
  graph.addNode(frame);

  const cleanup = () => {
    detach();
    setCurrentDoc(null);
  };

  return {
    doc,
    graph,
    cleanup,
    instanceA,
    instanceB,
    cleanInstance,
    plainFrame: frame.id,
    cardPropertyId: cardComponent.propertyId,
    badgePropertyId: badgeComponent.propertyId,
  };
}
