import { expect, it, vi } from 'vitest';
import {
  componentLayerId,
  createInstanceLayerLookup,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { ComponentRegistry } from '../../src/indexes/ComponentRegistry';

function fixture() {
  const graph = createStandaloneSceneGraph();
  const components = new ComponentRegistry();
  graph.setHooks(components.createHooksForPage('page', () => graph));
  function family() {
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    return { componentSetId: set.id, variantId: variant.id };
  }
  function nest(
    parent: ReturnType<typeof family>,
    target: ReturnType<typeof family>,
    name: string,
    x = 0,
  ) {
    const node = createTestNode('frame', {
      instance: target,
      transform: { x },
      componentLayer: { id: componentLayerId(name) },
      children: { clipContent: true },
    });
    graph.addNode(node, parent.variantId);
    return node;
  }
  function lookup(root: ReturnType<typeof family>) {
    const instance = createTestNode('frame', { instance: root });
    graph.addNode(instance);
    return createInstanceLayerLookup({
      graph,
      components,
      pageId: 'page',
      instanceId: instance.id,
    });
  }
  return { graph, components, family, nest, lookup };
}

it.each([false, true])(
  'bounds missing-suffix lookup across repeated nested instances (cycle: %s)',
  (cycle) => {
    const { graph, components, family, nest, lookup } = fixture();
    const depth = 12;
    const root = family();
    let current = root;
    for (let i = 0; i < depth; i++) {
      const next = family();
      nest(current, next, 'part');
      nest(current, next, 'part');
      current = next;
    }
    const read = vi.spyOn(components, 'getVariantLayer');
    const path = Array.from({ length: depth }, () => componentLayerId('part'));
    if (cycle) {
      nest(current, root, 'part');
      path.push(componentLayerId('part'));
    }
    expect(
      lookup(root)([...path, componentLayerId('removed')]),
    ).toBeUndefined();
    // The index probes prefixes of each remaining suffix. Each variant occurs
    // twice physically and represents the same suffix below either instance.
    expect(read.mock.calls.length).toBeLessThanOrEqual(
      (path.length + 1) * (path.length + 2),
    );
    graph.destroy();
  },
);

it('retries a previously cyclic suffix through a different ancestor, with that occurrence’s transform and clips', () => {
  const { graph, family, nest, lookup } = fixture();
  const outer = family(),
    x = family(),
    y = family(),
    z = family();
  const good = nest(outer, y, 'shared', 200);
  const cyclic = nest(outer, x, 'shared', 20);
  nest(x, z, 'to-z');
  nest(y, z, 'to-z');
  nest(z, x, 'to-x');
  const leaf = createTestNode('rect', {
    componentLayer: { id: componentLayerId('leaf') },
  });
  graph.addNode(leaf, x.variantId);
  const result = lookup(outer)(
    ['shared', 'to-z', 'to-x', 'leaf'].map(componentLayerId),
  );
  expect(result?.sourceNode.id).toBe(leaf.id);
  expect(result?.worldAffine.tx).toBe(200);
  const clipIds = result?.clipChain.map((clip) => clip.node.id);
  expect(clipIds).toContain(good.id);
  expect(clipIds).not.toContain(cyclic.id);
  graph.removeNode(good.id);
  expect(
    lookup(outer)(['shared', 'to-z', 'to-x', 'leaf'].map(componentLayerId)),
  ).toBeUndefined();
  graph.destroy();
});

it('distinguishes alternate owners with different instance-swap properties', () => {
  const { graph, family, nest, lookup } = fixture();
  const outer = family();
  const middle = family();
  const empty = family();
  const painted = family();
  graph.updateComponent(middle.componentSetId, 'componentPropertyDefs', {
    definitions: [
      {
        id: 'icon',
        name: 'Icon',
        type: 'instanceSwap',
        defaultValue: empty.componentSetId,
      },
    ],
  });
  const good = nest(outer, middle, 'shared', 60);
  graph.updateComponent(good.id, 'componentProperties', {
    values: { icon: painted.componentSetId },
  });
  nest(outer, middle, 'shared', 10);
  const icon = nest(middle, empty, 'icon');
  graph.updateComponent(icon.id, 'componentPropertyRefs', {
    mainComponent: 'icon',
  });
  const leaf = createTestNode('rect', {
    componentLayer: { id: componentLayerId('leaf') },
  });
  graph.addNode(leaf, painted.variantId);
  const result = lookup(outer)(
    ['shared', 'icon', 'leaf'].map(componentLayerId),
  );
  expect(result?.sourceNode.id).toBe(leaf.id);
  expect(result?.worldAffine.tx).toBe(60);
  graph.destroy();
});
