/**
 * Invariant-based test suite for the product component-system operations.
 *
 * Tests in this file pin the RULES that must always hold about components,
 * variants, and instances: the shape of the graph after any legal sequence
 * of `createComponent / addVariant / createInstance / detachInstance`.
 *
 * Every test title reads as a rule ("I-CS2: instance.componentSetId targets
 * an existing componentSet"). Failure pinpoints the exact invariant that
 * broke, not a scenario that happens to exercise it.
 *
 * Operations under test live in
 *   `packages/client/product/src/features/editor/core/operations/component-nodes/`
 */

import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';

import type { SceneGraph } from '@repo/engine/scene';
import { hasComponent, type NodeId } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@repo/engine/scene';

import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstanceSync } from '@/features/editor/core/operations/component-nodes/createInstance';
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';

import {
  installFreshGraph,
  installFreshDoc,
  makeFrame,
  makeRect,
  resetSelection,
} from '../../../../../invariants/_appArbitraries';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function findComponentSet(graph: SceneGraph): string | undefined {
  for (const n of graph.getAllNodes().values()) {
    if (hasComponent(n, 'componentSet')) return n.id;
  }
  return undefined;
}

function findVariants(graph: SceneGraph, setId: string): string[] {
  const set = graph.getNode(setId);
  if (!set?.components.children) return [];
  return [...graph.getChildIds(setId)];
}

function findInstances(graph: SceneGraph): string[] {
  const ids: string[] = [];
  for (const n of graph.getAllNodes().values()) {
    if (hasComponent(n, 'instance')) ids.push(n.id);
  }
  return ids;
}

/**
 * Assert EVERY component-system invariant at once. Cheap to call after each
 * op in a property-based sequence.
 */
function assertComponentSystemInvariants(graph: SceneGraph): void {
  for (const node of graph.getAllNodes().values()) {
    const isVariant = hasComponent(node, 'componentVariant');
    const isSet = hasComponent(node, 'componentSet');
    const isInstance = hasComponent(node, 'instance');
    expect(
      !(isVariant && isSet),
      `component node '${node.id}' cannot be both a set and a variant`,
    ).toBe(true);

    // I-CS1: every variant lives inside a componentSet.
    if (isVariant) {
      expect(
        node.parentId,
        `I-CS1: variant '${node.id}' has no parent: variants must live inside a componentSet`,
      ).not.toBeNull();
      const parent = graph.getNode(node.parentId!);
      expect(
        parent && hasComponent(parent, 'componentSet'),
        `I-CS1: variant '${node.id}' parent '${node.parentId}' is not a componentSet`,
      ).toBe(true);
    }

    // I-CS2: instance.componentSetId points at an existing componentSet.
    if (isInstance) {
      const main = node.components.instance!.componentSetId;
      const mainNode = graph.getNode(main);
      expect(
        mainNode,
        `I-CS2: instance '${node.id}' points at missing componentSetId '${main}'`,
      ).toBeDefined();
      expect(
        hasComponent(mainNode!, 'componentSet'),
        `I-CS2: instance '${node.id}' componentSetId '${main}' is not a componentSet`,
      ).toBe(true);

      // I-CS3: instance.variantId is one of the set's children.
      const active = node.components.instance!.variantId;
      const variants = findVariants(graph, main);
      expect(
        variants.includes(active),
        `I-CS3: instance '${node.id}' variantId '${active}' is not in set '${main}' variants [${variants.join(', ')}]`,
      ).toBe(true);
    }

    // I-CS5: componentSet children are all explicit variants.
    if (isSet && hasComponent(node, 'children')) {
      for (const cid of graph.getChildIds(node.id)) {
        const c = graph.getNode(cid);
        expect(
          c && hasComponent(c, 'componentVariant'),
          `I-CS5: componentSet '${node.id}' child '${cid}' is not a variant`,
        ).toBe(true);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Explicit invariants
// ---------------------------------------------------------------------------

describe('Component-system invariants (I-CS*)', () => {
  let graph: SceneGraph;

  beforeEach(async () => {
    const fresh = await installFreshDoc();
    graph = fresh.graph;
    resetSelection();
  });

  it('I-CS1 + I-CS5: createComponent from a single frame produces a variant inside a componentSet', async () => {
    graph.addNode(makeFrame('f'));
    useSelectionStore.getState().select(nodeSceneTarget('f'));

    await createComponent({ nodeIds: ['f'] as NodeId[] });

    const setId = findComponentSet(graph);
    expect(
      setId,
      'I-CS5: createComponent must produce a componentSet',
    ).toBeDefined();
    const variants = findVariants(graph, setId!);
    expect(variants.length).toBe(1);
    const variant = graph.getNode(variants[0]!)!;
    expect(hasComponent(variant, 'componentVariant')).toBe(true);
    expect(hasComponent(variant, 'componentSet')).toBe(false);
    assertComponentSystemInvariants(graph);
  });

  it('I-CS1: createComponent from a primitive wraps it in a frame that becomes the variant', async () => {
    graph.addNode(makeRect('r'));
    useSelectionStore.getState().select(nodeSceneTarget('r'));

    await createComponent({ nodeIds: ['r'] as NodeId[] });

    const setId = findComponentSet(graph);
    expect(setId).toBeDefined();
    const variants = findVariants(graph, setId!);
    expect(variants.length).toBe(1);
    // The rect is not itself the variant. It's inside a wrapper frame.
    const rect = graph.getNode('r')!;
    expect(
      rect.parentId,
      'rect should live under the variant wrapper',
    ).not.toBeNull();
    const wrapper = graph.getNode(rect.parentId!)!;
    expect(hasComponent(wrapper, 'componentVariant')).toBe(true);
    assertComponentSystemInvariants(graph);
  });

  it('I-CS2 + I-CS3: createInstance produces a node whose instance points at the set + a valid variant', () => {
    // Build a set manually: explicit set -> explicit variant.
    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'children', { clipContent: false });
    graph.addNode(makeFrame('var1'), 'set');
    graph.updateComponent('var1', 'transform', { width: 240, height: 72 });
    graph.updateComponent('var1', 'componentVariant', { coordinates: {} });
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'var1',
      variantAxes: [],
    });

    const result = createInstanceSync({
      componentSetId: 'set',
      position: { x: 500, y: 500 },
    });
    expect(result.ok).toBe(true);
    const instId = result.data?.instanceId;
    expect(instId).toBeDefined();

    const inst = graph.getNode(instId!)!;
    expect(hasComponent(inst, 'instance')).toBe(true);
    expect(inst.components.instance!.componentSetId).toBe('set');
    expect(inst.components.instance!.variantId).toBe('var1');
    expect(inst.components.transform.width).toBe(240);
    expect(inst.components.transform.height).toBe(72);
    expect(inst.components.fills).toBeUndefined();
    expect(inst.components.strokes).toBeUndefined();
    expect(inst.components.effects).toBeUndefined();
    assertComponentSystemInvariants(graph);
  });

  it('I-CS3: createInstance(setId, pos, variantId) honours the explicit variant', () => {
    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'children', { clipContent: false });
    graph.addNode(makeFrame('var1'), 'set');
    graph.updateComponent('var1', 'componentVariant', { coordinates: {} });
    graph.addNode(makeFrame('var2'), 'set');
    graph.updateComponent('var2', 'componentVariant', { coordinates: {} });
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'var1',
      variantAxes: [],
    });

    const result = createInstanceSync({
      componentSetId: 'set',
      position: { x: 0, y: 0 },
      variantId: 'var2',
    });
    expect(result.ok).toBe(true);
    const inst = graph.getNode(result.data!.instanceId)!;
    expect(inst.components.instance!.variantId).toBe('var2');
    assertComponentSystemInvariants(graph);
  });

  it('createInstance drop on a frame inside another component lands in that frame', () => {
    graph.addNode(makeFrame('outer-set'));
    graph.addNode(makeFrame('componentVariant'), 'outer-set');
    graph.updateComponent('componentVariant', 'transform', {
      x: 50,
      y: 50,
      width: 200,
      height: 200,
    });
    graph.updateComponent('componentVariant', 'componentVariant', {
      coordinates: {},
    });
    graph.updateComponent('outer-set', 'componentSet', {
      defaultVariantId: 'componentVariant',
      variantAxes: [],
    });
    graph.addNode(makeFrame('nested'), 'componentVariant');
    graph.updateComponent('nested', 'transform', {
      x: 20,
      y: 20,
      width: 100,
      height: 100,
    });

    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'transform', { x: 500, y: 500 });
    graph.addNode(makeFrame('variant'), 'set');
    graph.updateComponent('variant', 'componentVariant', { coordinates: {} });
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'variant',
      variantAxes: [],
    });

    const result = createInstanceSync({
      componentSetId: 'set',
      position: { x: 100, y: 100 },
    });

    expect(result.ok).toBe(true);
    const instance = graph.getNode(result.data!.instanceId)!;
    expect(instance.parentId).toBe('nested');
    expect(instance.components.transform.x).toBe(30);
    expect(instance.components.transform.y).toBe(30);
    assertComponentSystemInvariants(graph);
  });

  it('I-CS5: addVariant appends a variant that lives under the componentSet', async () => {
    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'children', { clipContent: false });
    graph.addNode(makeFrame('var1'), 'set');
    graph.updateComponent('var1', 'componentVariant', { coordinates: {} });
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'var1',
      variantAxes: [],
    });

    const variantCountBefore = findVariants(graph, 'set').length;
    await addVariant({ setId: 'set' as NodeId });
    const variantCountAfter = findVariants(graph, 'set').length;

    expect(variantCountAfter).toBe(variantCountBefore + 1);
    assertComponentSystemInvariants(graph);
  });

  it('I-CS6: detachInstance drops the instance flag and clones variant children onto the node', async () => {
    // Set with a variant containing a rect child.
    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'children', { clipContent: false });
    graph.addNode(makeFrame('var1'), 'set');
    graph.updateComponent('var1', 'children', { clipContent: false });
    graph.updateComponent('var1', 'componentVariant', { coordinates: {} });
    graph.addNode(makeRect('r1'), 'var1');
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'var1',
      variantAxes: [],
    });

    const instResult = createInstanceSync({
      componentSetId: 'set',
      position: { x: 100, y: 100 },
    });
    expect(instResult.ok).toBe(true);
    const instId = instResult.data!.instanceId;
    expect(hasComponent(graph.getNode(instId)!, 'instance')).toBe(true);

    await detachInstance({ instanceId: instId });

    const detached = graph.getNode(instId)!;
    expect(
      hasComponent(detached, 'instance'),
      'I-CS6: detach must drop the instance flag',
    ).toBe(false);
    expect(hasComponent(detached, 'children')).toBe(true);
    // One child cloned from the variant's rect.
    expect(graph.getChildIds(detached.id).length).toBe(1);
    // The variant let its content overflow; the detached frame must too, rather
    // than adopting a clipping default the component never had.
    expect(detached.components.children?.clipContent).toBe(false);
    assertComponentSystemInvariants(graph);
  });

  it('I-CS7: detachInstance keeps the appearance the node was displaying', async () => {
    // An inheriting instance owns no fills. It shows the variant's. Dropping
    // the link without taking them over turns a component into an empty frame
    // in front of the user, with no undo-free way back.
    graph.addNode(makeFrame('set2'));
    graph.addNode(makeFrame('var2'), 'set2');
    graph.updateComponent('var2', 'componentVariant', { coordinates: {} });
    graph.insertCollectionItem('var2', 'fills', {
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    });
    graph.updateComponent('var2', 'cornerRadius', {
      cornerRadius: uniformValue(12),
    });
    graph.updateComponent('set2', 'componentSet', {
      defaultVariantId: 'var2',
      variantAxes: [],
    });

    const instResult = createInstanceSync({
      componentSetId: 'set2',
      position: { x: 300, y: 300 },
    });
    expect(instResult.ok).toBe(true);
    const instId = instResult.data!.instanceId;
    expect(graph.getNode(instId)!.components.fills).toBeUndefined();

    await detachInstance({ instanceId: instId });

    const detached = graph.getNode(instId)!;
    expect(detached.components.fills?.fills).toHaveLength(1);
    expect(detached.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );
    assertComponentSystemInvariants(graph);
  });
});

// ---------------------------------------------------------------------------
// Property-based suites
// ---------------------------------------------------------------------------

describe('Property: component-system invariants hold after random op sequences', () => {
  type CsOp =
    | { kind: 'addVariant' }
    | { kind: 'createInstance'; x: number; y: number }
    | { kind: 'detachInstance'; instanceHint: number };

  const arbCsOp: fc.Arbitrary<CsOp> = fc.oneof(
    fc.record({ kind: fc.constant('addVariant' as const) }),
    fc.record({
      kind: fc.constant('createInstance' as const),
      x: fc.integer({ min: 0, max: 2000 }),
      y: fc.integer({ min: 0, max: 2000 }),
    }),
    fc.record({
      kind: fc.constant('detachInstance' as const),
      instanceHint: fc.integer({ min: 0, max: 20 }),
    }),
  );

  it('addVariant + createInstance + detachInstance preserves I-CS1..I-CS6 at every step', async () => {
    // `addVariant` / `detachInstance` are async: each commits one labeled action
    // through `WorkspaceActionRunner`, which serves exactly one action at a time
    // (it rejects a second, overlapping one). So the sequence must AWAIT each op
    // against a real workspace doc: an async property with `installFreshDoc`.
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbCsOp, { minLength: 1, maxLength: 10 }),
        async (ops) => {
          const { graph } = await installFreshDoc();
          resetSelection();

          // Seed: a single componentSet with one variant + rect child.
          graph.addNode(makeFrame('set'));
          graph.updateComponent('set', 'children', { clipContent: false });
          graph.addNode(makeFrame('var1'), 'set');
          graph.updateComponent('var1', 'componentVariant', {
            coordinates: {},
          });
          graph.addNode(makeRect('r1'), 'var1');
          graph.updateComponent('set', 'componentSet', {
            defaultVariantId: 'var1',
            variantAxes: [],
          });

          for (const op of ops) {
            switch (op.kind) {
              case 'addVariant':
                await addVariant({ setId: 'set' as NodeId });
                break;
              case 'createInstance':
                createInstanceSync({
                  componentSetId: 'set',
                  position: { x: op.x, y: op.y },
                });
                break;
              case 'detachInstance': {
                const instances = findInstances(graph);
                if (instances.length === 0) break;
                const id = instances[op.instanceHint % instances.length]!;
                await detachInstance({ instanceId: id as NodeId });
                break;
              }
            }
          }
          assertComponentSystemInvariants(graph);
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('Property: every instance created in a random scene points at a valid set + variant', () => {
  it('createInstance(setId, pos) always produces a valid instance', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        (variantCount, x, y) => {
          const graph = installFreshGraph();
          resetSelection();

          // Seed a set with `variantCount` variants.
          graph.addNode(makeFrame('set'));
          graph.updateComponent('set', 'children', { clipContent: false });
          const variantIds: string[] = [];
          for (let i = 0; i < variantCount; i++) {
            const vid = `var-${i}`;
            graph.addNode(makeFrame(vid), 'set');
            graph.updateComponent(vid, 'componentVariant', { coordinates: {} });
            variantIds.push(vid);
          }
          graph.updateComponent('set', 'componentSet', {
            defaultVariantId: variantIds[0]!,
            variantAxes: [],
          });

          for (const vid of variantIds) {
            const result = createInstanceSync({
              componentSetId: 'set',
              position: { x, y },
              variantId: vid as NodeId,
            });
            expect(result.ok).toBe(true);
            assertComponentSystemInvariants(graph);
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});

// ---------------------------------------------------------------------------
// Regression-labeled tests
// ---------------------------------------------------------------------------

describe('Regression tests', () => {
  beforeEach(async () => {
    await installFreshDoc();
    resetSelection();
  });

  it('regression: createComponent on a frame never orphans the resulting variant', async () => {
    const { graph } = await installFreshDoc();
    resetSelection();
    graph.addNode(makeFrame('f'));
    useSelectionStore.getState().select(nodeSceneTarget('f'));

    await createComponent({ nodeIds: ['f'] as NodeId[] });

    for (const node of graph.getAllNodes().values()) {
      const isVariant = hasComponent(node, 'componentVariant');
      if (!isVariant) continue;
      expect(node.parentId, 'variant orphaned').not.toBeNull();
      const parent = graph.getNode(node.parentId!);
      expect(parent && hasComponent(parent, 'componentSet')).toBe(true);
    }
  });

  it("regression: detachInstance of a fresh instance produces a frame with the variant's children", async () => {
    const { graph } = await installFreshDoc();
    resetSelection();
    graph.addNode(makeFrame('set'));
    graph.updateComponent('set', 'children', { clipContent: false });
    graph.addNode(makeFrame('var1'), 'set');
    graph.updateComponent('var1', 'componentVariant', { coordinates: {} });
    graph.addNode(makeRect('r1'), 'var1');
    graph.updateComponent('set', 'componentSet', {
      defaultVariantId: 'var1',
      variantAxes: [],
    });

    const instResult = createInstanceSync({
      componentSetId: 'set',
      position: { x: 0, y: 0 },
    });
    expect(instResult.ok).toBe(true);
    const instId = instResult.data!.instanceId;
    await detachInstance({ instanceId: instId });

    const detached = graph.getNode(instId)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(graph.getChildIds(detached.id).length).toBe(1);
  });
});
