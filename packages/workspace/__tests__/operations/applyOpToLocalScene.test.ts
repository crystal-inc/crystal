import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  buildTextDocFragment,
  createNode as createEngineNode,
  createInstanceNode,
  textFragmentToPmJson,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
  type TransformComponent,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createTokenId } from '@repo/engine/tokens';
import { applyOpToLocalScene } from '../../src/operations/applyOpToLocalScene';
import type { Operation } from '../../src/operations/types';

const TEST_TRANSFORM: TransformComponent = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

function createNode(
  type: NodeType,
  init?: Omit<Partial<CreateNodeInit>, 'transform'> & {
    transform?: Partial<TransformComponent>;
  },
) {
  return createEngineNode(type, {
    ...init,
    transform: { ...TEST_TRANSFORM, ...init?.transform },
  });
}

/** Name a freshly built node so a copy of it can be found by name. */
function named(node: BaseNode, name: string): BaseNode {
  node.name = name;
  return node;
}

/**
 * An outer ComponentSet whose variant holds BOTH an inner ComponentSet and an
 * instance of that inner set: the reference a copy of the outer set has to
 * follow into its own copies rather than leaving pointed at the original.
 */
function componentSetWithNestedInstance() {
  const graph = createStandaloneSceneGraph();

  const outerSet = named(
    createNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    }),
    'Outer set',
  );
  graph.addNode(outerSet);
  const outerVariant = named(
    createNode('frame', { componentVariant: { coordinates: {} } }),
    'Outer variant',
  );
  graph.addNode(outerVariant, outerSet.id);
  graph.updateComponent(outerSet.id, 'componentSet', {
    defaultVariantId: outerVariant.id,
  });

  const innerSet = named(
    createNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    }),
    'Inner set',
  );
  graph.addNode(innerSet, outerVariant.id);
  const innerVariant = named(
    createNode('frame', { componentVariant: { coordinates: {} } }),
    'Inner variant',
  );
  graph.addNode(innerVariant, innerSet.id);
  graph.updateComponent(innerSet.id, 'componentSet', {
    defaultVariantId: innerVariant.id,
  });

  const nested = named(
    createInstanceNode({
      transform: { ...TEST_TRANSFORM },
      componentSetId: innerSet.id,
      variantId: innerVariant.id,
    }),
    'Nested instance',
  );
  graph.addNode(nested, outerVariant.id);

  return {
    graph,
    outerSet: graph.getNode(outerSet.id)!,
    innerSet: graph.getNode(innerSet.id)!,
    nested: graph.getNode(nested.id)!,
  };
}

/** A root-level ComponentSet plus an instance of it living outside the set. */
function setWithExternalInstance() {
  const graph = createStandaloneSceneGraph();
  const set = named(
    createNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    }),
    'Set',
  );
  graph.addNode(set);
  const variant = named(
    createNode('frame', { componentVariant: { coordinates: {} } }),
    'Variant',
  );
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
  const instance = named(
    createInstanceNode({
      transform: { ...TEST_TRANSFORM, x: 250 },
      componentSetId: set.id,
      variantId: variant.id,
    }),
    'Instance',
  );
  graph.addNode(instance);
  return {
    graph,
    set: graph.getNode(set.id)!,
    instance: graph.getNode(instance.id)!,
  };
}

const throwingTransformCases = [
  [
    'throwing own getter',
    () => {
      const transform = { ...TEST_TRANSFORM };
      Object.defineProperty(transform, 'width', {
        enumerable: true,
        get: () => {
          throw new Error('cannot read width');
        },
      });
      return transform;
    },
  ],
  [
    'throwing descriptor trap',
    () =>
      new Proxy(
        { ...TEST_TRANSFORM },
        {
          getOwnPropertyDescriptor: () => {
            throw new Error('cannot inspect transform');
          },
        },
      ),
  ],
  [
    'throwing get trap',
    () =>
      new Proxy(
        { ...TEST_TRANSFORM },
        {
          get: () => {
            throw new Error('cannot read transform');
          },
        },
      ),
  ],
] as const;

const throwingNestedNodeCases = [
  [
    'throwing components.transform getter',
    () => {
      const components = {};
      Object.defineProperty(components, 'transform', {
        enumerable: true,
        get: () => {
          throw new Error('cannot read components.transform');
        },
      });
      return { type: 'rect', components };
    },
  ],
  [
    'throwing node descriptor trap',
    () =>
      new Proxy(
        {
          type: 'rect',
          components: { transform: TEST_TRANSFORM },
        },
        {
          getOwnPropertyDescriptor: () => {
            throw new Error('cannot inspect node');
          },
        },
      ),
  ],
  [
    'throwing node get trap',
    () =>
      new Proxy(
        {
          type: 'rect',
          components: { transform: TEST_TRANSFORM },
        },
        {
          get: () => {
            throw new Error('cannot read node');
          },
        },
      ),
  ],
  [
    'throwing components descriptor trap',
    () => ({
      type: 'rect',
      components: new Proxy(
        { transform: TEST_TRANSFORM },
        {
          getOwnPropertyDescriptor: () => {
            throw new Error('cannot inspect components');
          },
        },
      ),
    }),
  ],
  [
    'throwing components get trap',
    () => ({
      type: 'rect',
      components: new Proxy(
        { transform: TEST_TRANSFORM },
        {
          get: () => {
            throw new Error('cannot read components');
          },
        },
      ),
    }),
  ],
] as const;

function readPreview(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  op: Operation,
) {
  const localScene = new LocalScene(graph);
  applyOpToLocalScene(op, localScene.forOwner('test'), graph);
  return localScene;
}

function expectRejectedPreview(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  input: unknown,
  label: string,
) {
  const localScene = new LocalScene(graph);
  expect(
    () =>
      applyOpToLocalScene(
        input as Operation,
        localScene.forOwner('test'),
        graph,
      ),
    label,
  ).not.toThrow();
  expect(localScene.isEmpty(), label).toBe(true);
}

describe('applyOpToLocalScene', () => {
  it('rejects malformed or unreadable nodes in direct and point ghost insertion', () => {
    const graph = createStandaloneSceneGraph();
    const cases = [
      ['missing geometry', () => ({ type: 'rect', components: {} })],
      [
        'non-finite direct geometry',
        () => ({
          type: 'rect',
          components: { transform: { ...TEST_TRANSFORM, width: Infinity } },
        }),
      ],
      [
        'non-finite point geometry',
        () => ({
          type: 'rect',
          components: { transform: { width: 80, height: NaN, rotation: 0 } },
        }),
      ],
      ...throwingTransformCases.map(
        ([label, makeTransform]) =>
          [
            label,
            () => ({
              type: 'rect',
              components: { transform: makeTransform() },
            }),
          ] as const,
      ),
      ...throwingNestedNodeCases,
    ] as const;
    for (const [label, makeNode] of cases) {
      expectRejectedPreview(
        graph,
        {
          kind: 'insertNode',
          input: { parentId: null, node: makeNode() },
        },
        label + ' at root',
      );
      expectRejectedPreview(
        graph,
        {
          kind: 'insertNodeAtPoint',
          input: { worldX: 20, worldY: 30, node: makeNode() },
        },
        label + ' at a world point',
      );
    }
    expect(graph.getRootIds()).toEqual([]);
  });
  describe('Group A: new ghost node insertions', () => {
    it('inserts a named root ghost and places a ghost among real siblings', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const first = createNode('rect');
      const last = createNode('rect');
      graph.addNode(parent);
      graph.addNode(first, parent.id);
      graph.addNode(last, parent.id);
      const localScene = new LocalScene(graph);
      const preview = localScene.forOwner('test');

      applyOpToLocalScene(
        {
          kind: 'insertNode',
          input: {
            parentId: null,
            node: {
              type: 'rect',
              name: 'Hero',
              components: { transform: TEST_TRANSFORM },
            },
          },
        },
        preview,
        graph,
      );

      expect(localScene.size().ghosts).toBe(1);
      const [rootGhostId] = localScene.ghostIds();
      const rootGhost = localScene.getNode(rootGhostId!)!;
      expect(rootGhost.name).toBe('Hero');
      expect(rootGhost.parentId).toBeNull();
      expect(
        localScene.getEffectiveChildEntries(null).map((entry) => entry.id),
      ).toContain(rootGhostId);

      applyOpToLocalScene(
        {
          kind: 'insertNode',
          input: {
            parentId: parent.id,
            node: { type: 'rect', components: { transform: TEST_TRANSFORM } },
            index: 1,
          },
        },
        preview,
        graph,
      );

      const siblingIds = localScene
        .getEffectiveChildEntries(parent.id)
        .map((entry) => entry.id);
      const ghostId = siblingIds[1]!;
      expect(localScene.size().ghosts).toBe(2);
      expect(siblingIds).toEqual([first.id, ghostId, last.id]);
      expect([...localScene.ghostIds()]).toContain(ghostId);
      expect(localScene.getNode(ghostId!)).toMatchObject({
        type: 'rect',
        parentId: parent.id,
      });
    });

    it('insertNode still places the ghost even when the real parent is missing', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertNode',
          input: {
            parentId: 'missing',
            node: { type: 'rect', components: { transform: TEST_TRANSFORM } },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      expect(localScene.getNode(ghostId)!.parentId).toBe('missing');
    });

    it('previews a cloned Variant and a default Instance from the same ComponentSet', () => {
      const graph = createStandaloneSceneGraph();
      const variant = createNode('frame', {
        transform: { x: 0, y: 0, width: 240, height: 72, rotation: 0 },
        componentVariant: { coordinates: {} },
      });
      const set = createNode('frame', {
        componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      });
      graph.addNode(variant);
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const variantPreview = readPreview(graph, {
        kind: 'addVariant',
        input: { setId: set.id },
      });
      expect(variantPreview.size().ghosts).toBeGreaterThanOrEqual(1);
      const [copiedId] = variantPreview.ghostIds();
      const copy = variantPreview.getNode(copiedId!)!;
      expect(copy.parentId).toBe(set.id);
      expect(copy.id).not.toBe(variant.id);
      expect(copy.components.componentVariant).toBeDefined();

      const instancePreview = readPreview(graph, {
        kind: 'createInstance',
        input: { componentSetId: set.id, position: { x: 100, y: 50 } },
      });
      const [instanceId] = instancePreview.ghostIds();
      const instance = instancePreview.getNode(instanceId!)!;
      expect(instance.type).toBe('frame');
      expect(instance.components.instance).toMatchObject({
        componentSetId: set.id,
        variantId: variant.id,
      });
      expect(instance.components.transform).toMatchObject({
        x: 100,
        y: 50,
        width: 240,
        height: 72,
      });
      expect(graph.getChildIds(set.id)).toEqual([variant.id]);
      expect(graph.getNode(copy.id)).toBeUndefined();
      expect(graph.getNode(instance.id)).toBeUndefined();
    });

    it('does not ghost an instance when its set or its default variant is missing', () => {
      const graph = createStandaloneSceneGraph();
      const incomplete = createNode('frame', {
        componentSet: { defaultVariantId: 'missing-variant', variantAxes: [] },
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(
          readPreview(graph, {
            kind: 'createInstance',
            input: { componentSetId: 'missing', position: { x: 0, y: 0 } },
          }).size().ghosts,
        ).toBe(0);
        expect(warn).toHaveBeenLastCalledWith(
          '[applyOpToLocalScene] createInstance: componentSet not found',
          'missing',
        );
        warn.mockClear();

        graph.addNode(incomplete);
        expect(
          readPreview(graph, {
            kind: 'createInstance',
            input: { componentSetId: incomplete.id, position: { x: 0, y: 0 } },
          }).size().ghosts,
        ).toBe(0);
        expect(warn).toHaveBeenLastCalledWith(
          '[applyOpToLocalScene] createInstance: variant not found',
          'missing-variant',
        );
      } finally {
        warn.mockRestore();
      }
    });

    it('createComponent builds a ghost componentSet and virtually reparents source nodes into it', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      graph.addNode(a);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'createComponent', input: { nodeIds: [a.id] } },
        localScene.forOwner('test'),
        graph,
      );

      const setGhostId = [...localScene.ghostIds()].find(
        (id) => localScene.getNode(id)?.components.componentSet,
      );
      expect(setGhostId).toBeTruthy();
      // The ghost set's defaultVariantId points at the source, never at
      // the set's own id (the bug the createInstance fix called out).
      const setGhost = localScene.getNode(setGhostId!)!;
      expect(setGhost.components.componentSet?.defaultVariantId).toBe(a.id);
      // 'a' is virtually reparented into the ghost set.
      expect(localScene.isReparented(a.id)).toBe(true);
      expect(localScene.getEffectiveParentId(a.id)).toBe(setGhostId);
    });

    it('createComponent no-ops with a warning on empty nodeIds (no valid default variant)', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyOpToLocalScene(
        { kind: 'createComponent', input: { nodeIds: [] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('createInstance world-drop: instance parented into the frame containing the world point, with local coords', () => {
      const graph = createStandaloneSceneGraph();
      // Real frame at world (50, 50) → (250, 250).
      const frame = createNode('frame', {
        transform: { x: 50, y: 50, width: 200, height: 200 },
      });
      graph.addNode(frame);
      // ComponentSet + variant elsewhere: outside the drop target.
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const setBase = createNode('frame', {
        transform: { x: 500, y: 500, width: 100, height: 100 },
      });
      const set = {
        ...setBase,
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId: variant.id, variantAxes: [] },
        },
      };
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      // Drop at world point (150, 100): inside `frame` (which is the only
      // non-componentSet/non-component candidate). Local coords should be
      // (100, 50) after subtracting frame's world offset.
      applyOpToLocalScene(
        {
          kind: 'createInstance',
          input: { componentSetId: set.id, position: { x: 150, y: 100 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.parentId).toBe(frame.id);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(50);
    });

    it('createInstance nested-component drop matches commit by choosing root world coordinates', () => {
      const graph = createStandaloneSceneGraph();
      const componentBase = createNode('frame', {
        transform: { x: 50, y: 50, width: 200, height: 200 },
      });
      const component = {
        ...componentBase,
        components: {
          ...componentBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(component);
      const nestedFrame = createNode('frame', {
        transform: { x: 20, y: 20, width: 100, height: 100 },
      });
      graph.addNode(nestedFrame, component.id);

      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const setBase = createNode('frame', {
        transform: { x: 500, y: 500, width: 100, height: 100 },
      });
      const set = {
        ...setBase,
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId: variant.id, variantAxes: [] },
        },
      };
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene(
        {
          kind: 'createInstance',
          input: { componentSetId: set.id, position: { x: 100, y: 100 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(ghost.parentId).toBe(null);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(100);
    });

    it('createInstance rejects a drop frame reparented under a staged component', () => {
      const graph = createStandaloneSceneGraph();
      const target = createNode('frame', {
        transform: { x: 50, y: 50, width: 200, height: 200 },
      });
      graph.addNode(target);
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const setBase = createNode('frame', {
        transform: { x: 500, y: 500, width: 100, height: 100 },
      });
      const set = {
        ...setBase,
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId: variant.id, variantAxes: [] },
        },
      };
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      const owner = localScene.forOwner('test');
      const stagedBase = createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      owner.addGhost(
        {
          ...stagedBase,
          components: {
            ...stagedBase.components,
            componentVariant: { coordinates: {} },
          },
        },
        null,
      );
      owner.reparent(target.id, stagedBase.id);

      applyOpToLocalScene(
        {
          kind: 'createInstance',
          input: { componentSetId: set.id, position: { x: 100, y: 100 } },
        },
        owner,
        graph,
      );

      const instanceGhost = [...localScene.ghostIds()]
        .map((id) => localScene.getNode(id)!)
        .find((node) => node.components.instance);
      expect(instanceGhost?.parentId).toBe(null);
      expect(instanceGhost?.components.transform.x).toBe(100);
      expect(instanceGhost?.components.transform.y).toBe(100);
    });
  });

  describe('Group B: structural reparent', () => {
    it('wraps the same roots in either a default Frame or an explicit Group preview', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      const nodeIds = [a.id, b.id];
      for (const type of ['frame', 'group'] as const) {
        const localScene = readPreview(graph, {
          kind: 'wrapInContainer',
          input: type === 'frame' ? { nodeIds } : { nodeIds, type },
        });
        expect(localScene.size().ghosts, type).toBe(1);
        const [containerId] = localScene.ghostIds();
        expect(localScene.getNode(containerId!)!.type, type).toBe(type);
        expect(localScene.getEffectiveParentId(a.id), type).toBe(containerId);
        expect(localScene.getEffectiveParentId(b.id), type).toBe(containerId);
        expect(graph.getRootIds()).toEqual(nodeIds);
      }
    });

    it('moves a root into a Frame and a different authored child out to root', () => {
      const graph = createStandaloneSceneGraph();
      const root = createNode('rect');
      const frame = createNode('frame');
      const child = createNode('rect');
      graph.addNode(root);
      graph.addNode(frame);
      graph.addNode(child, frame.id);

      const inside = readPreview(graph, {
        kind: 'moveNode',
        input: { nodeId: root.id, newParentId: frame.id },
      });
      expect(inside.isReparented(root.id)).toBe(true);
      expect(inside.getEffectiveParentId(root.id)).toBe(frame.id);
      expect(graph.getNode(root.id)!.parentId).toBeNull();

      const outside = readPreview(graph, {
        kind: 'moveNode',
        input: { nodeId: child.id, newParentId: null },
      });
      expect(outside.getEffectiveParentId(child.id)).toBeNull();
      expect(
        outside.getEffectiveChildEntries(null).map((entry) => entry.id),
      ).toContain(child.id);
      expect(graph.getNode(child.id)!.parentId).toBe(frame.id);
    });
  });

  describe('9a: updateComponent ghost (override)', () => {
    it('updateComponent overrides the named component so the effective node reads the patch', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50 },
      });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'updateComponent',
          input: { nodeId: rect.id, key: 'transform', patch: { x: 100 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isOverridden(rect.id)).toBe(true);
      const eff = localScene.getEffectiveNode(rect.id)!;
      expect(eff.components.transform.x).toBe(100);
      // Untouched fields survive the merge.
      expect(eff.components.transform.y).toBe(10);
      // Real node is never mutated.
      expect(graph.getNode(rect.id)!.components.transform.x).toBe(10);
    });
  });

  describe('9b: collection-item ghosts (override)', () => {
    const solidFill = (r: number) => ({
      paint: { type: 'solid' as const, color: { r, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    });

    it('previews append, indexed insert, update, and removal against unchanged authored fills', () => {
      const graph = createStandaloneSceneGraph();
      const single = createNode('rect', { fills: { fills: [solidFill(1)] } });
      const pair = createNode('rect', {
        fills: { fills: [solidFill(1), solidFill(0)] },
      });
      graph.addNode(single);
      graph.addNode(pair);
      const itemId = graph.getNode(pair.id)!.components.fills!.fills[0]!
        .referenceId!;
      expect(itemId).toBeTruthy();
      const base = (nodeId: string) => ({
        nodeId,
        collection: 'fills' as const,
      });
      const fills = (nodeId: string, operation: Operation) =>
        readPreview(graph, operation).getEffectiveNode(nodeId)!.components
          .fills!.fills;

      const appended = fills(single.id, {
        kind: 'insertCollectionItem',
        input: { ...base(single.id), item: solidFill(0.5) },
      });
      expect(appended.map(({ paint }) => paint)).toEqual([
        solidFill(1).paint,
        solidFill(0.5).paint,
      ]);

      const indexed = fills(pair.id, {
        kind: 'insertCollectionItem',
        input: { ...base(pair.id), item: solidFill(0.25), index: 1 },
      });
      expect(indexed.map(({ paint }) => paint)).toEqual([
        solidFill(1).paint,
        solidFill(0.25).paint,
        solidFill(0).paint,
      ]);

      const updated = fills(pair.id, {
        kind: 'updateCollectionItem',
        input: { ...base(pair.id), itemId, patch: { opacity: 0.2 } },
      });
      expect(updated.map(({ opacity }) => opacity)).toEqual([0.2, 1]);

      const removed = fills(pair.id, {
        kind: 'removeCollectionItem',
        input: { ...base(pair.id), itemId },
      });
      expect(removed.map(({ paint }) => paint)).toEqual([solidFill(0).paint]);
      expect(graph.getNode(single.id)!.components.fills?.fills).toMatchObject([
        solidFill(1),
      ]);
      expect(graph.getNode(pair.id)!.components.fills?.fills).toMatchObject([
        solidFill(1),
        solidFill(0),
      ]);
    });

    it('leaves a fresh overlay empty for a missing node or an empty reorder', () => {
      const graph = createStandaloneSceneGraph();
      const operations = [
        {
          kind: 'updateComponent',
          input: { nodeId: 'missing', key: 'transform', patch: { x: 1 } },
        },
        {
          kind: 'insertCollectionItem',
          input: { nodeId: 'missing', collection: 'fills', item: solidFill(1) },
        },
        { kind: 'removeNode', input: { nodeIds: ['missing'] } },
        {
          kind: 'reorderChildren',
          input: { parentId: null, orderedChildIds: [] },
        },
      ] satisfies Operation[];
      for (const op of operations) {
        expect(readPreview(graph, op).isEmpty(), op.kind).toBe(true);
      }
    });
  });

  describe('9d: removeNode ghost (hide)', () => {
    it('removeNode hides each real id from the effective view', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(parent);
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'removeNode', input: { nodeIds: [a.id, b.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isHidden(a.id)).toBe(true);
      expect(localScene.isHidden(b.id)).toBe(true);
      expect(localScene.getEffectiveNode(a.id)).toBeUndefined();
      const childIds = localScene
        .getEffectiveChildEntries(parent.id)
        .map((e) => e.id);
      expect(childIds).not.toContain(a.id);
      expect(childIds).not.toContain(b.id);
      // Real graph untouched.
      expect(graph.getNode(a.id)).toBeTruthy();
    });
  });

  describe('9e: reorderChildren ghost (reorder)', () => {
    it('reorderChildren sorts the merged children to the requested order', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const a = createNode('rect');
      const b = createNode('rect');
      const c = createNode('rect');
      graph.addNode(parent);
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      graph.addNode(c, parent.id);
      const localScene = new LocalScene(graph);

      // Reverse the order.
      applyOpToLocalScene(
        {
          kind: 'reorderChildren',
          input: { parentId: parent.id, orderedChildIds: [c.id, b.id, a.id] },
        },
        localScene.forOwner('test'),
        graph,
      );

      const merged = localScene
        .getEffectiveChildEntries(parent.id)
        .map((e) => e.id);
      expect(merged).toEqual([c.id, b.id, a.id]);
      // Real graph order is untouched.
      expect(graph.getChildIds(parent.id)).toEqual([a.id, b.id, c.id]);
    });
  });

  it('previews default, customized, cleared, and toggled layout without editing authored layout', () => {
    const graph = createStandaloneSceneGraph();
    const bare = createNode('frame');
    const layouted = createNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(bare);
    graph.addNode(layouted);
    const layout = (scene: LocalScene, id: string) =>
      scene.getEffectiveNode(id)!.components.children?.flexLayout ?? null;

    const applied = readPreview(graph, {
      kind: 'applyAutoLayout',
      input: { nodeIds: [bare.id] },
    });
    expect(layout(applied, bare.id)?.mode).toBe(DEFAULT_FLEX_LAYOUT.mode);

    const customized = readPreview(graph, {
      kind: 'applyAutoLayout',
      input: {
        nodeIds: [bare.id],
        config: { distribution: { mode: 'packed', gap: 24 } },
      },
    });
    expect(layout(customized, bare.id)?.distribution.gap).toBe(24);

    const removed = readPreview(graph, {
      kind: 'removeAutoLayout',
      input: { nodeIds: [layouted.id] },
    });
    expect(layout(removed, layouted.id)).toBeNull();

    const toggled = readPreview(graph, {
      kind: 'toggleAutoLayout',
      input: { nodeIds: [bare.id] },
    });
    applyOpToLocalScene(
      { kind: 'toggleAutoLayout', input: { nodeIds: [layouted.id] } },
      toggled.forOwner('test'),
      graph,
    );
    expect(layout(toggled, bare.id)?.mode).toBe(DEFAULT_FLEX_LAYOUT.mode);
    expect(layout(toggled, layouted.id)).toBeNull();
    expect(
      graph.getNode(bare.id)!.components.children?.flexLayout ?? null,
    ).toBeNull();
    expect(
      graph.getNode(layouted.id)!.components.children?.flexLayout,
    ).toMatchObject(DEFAULT_FLEX_LAYOUT);
  });

  it('previews real content and formatting against the same unchanged text body', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect');
    const text = createNode('text');
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Original', marks: [] }] },
    ]);
    graph.addNode(text);
    graph.addNode(rect);
    const realDoc = graph.getNode(text.id)!.components.text!.doc;
    const before = textFragmentToPmJson(realDoc);

    const cases = [
      [
        {
          kind: 'setTextContent',
          input: { nodeId: text.id, text: 'Hello ghost' },
        },
        { content: [{ content: [{ text: 'Hello ghost' }] }] },
      ],
      [
        {
          kind: 'applyTextMark',
          input: { nodeIds: [text.id], markName: 'fontWeight', value: 700 },
        },
        {
          content: [
            {
              content: [
                {
                  marks: [
                    expect.objectContaining({
                      type: 'fontWeight',
                      attrs: expect.objectContaining({ value: 700 }),
                    }),
                  ],
                },
              ],
            },
          ],
        },
      ],
      [
        {
          kind: 'applyParagraphAttr',
          input: { nodeIds: [text.id], attrName: 'textAlign', value: 'center' },
        },
        { content: [{ attrs: { textAlign: 'center' } }] },
      ],
      [
        {
          kind: 'applyListKind',
          input: { nodeIds: [text.id], kind: 'bullet' },
        },
        {
          content: [{ type: 'bullet_list', content: [{ type: 'list_item' }] }],
        },
      ],
    ] satisfies [Operation, unknown][];
    for (const [op, expected] of cases) {
      const output = readPreview(graph, op).getEffectiveNode(text.id)!
        .components.text!.doc;
      expect(output, op.kind).not.toBe(realDoc);
      expect(textFragmentToPmJson(output), op.kind).toMatchObject(expected);
      expect(graph.getNode(text.id)!.components.text!.doc, op.kind).toBe(
        realDoc,
      );
      expect(textFragmentToPmJson(realDoc), op.kind).toEqual(before);
    }
    expect(
      readPreview(graph, {
        kind: 'setTextContent',
        input: { nodeId: rect.id, text: 'nope' },
      }).isEmpty(),
    ).toBe(true);
  });

  describe('9h: remaining ops', () => {
    it('insertNodeAtPoint preview matches commit parent-local math for a valid point', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        transform: { x: 100, y: 50, width: 500, height: 500 },
      });
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertNodeAtPoint',
          input: {
            worldX: 200,
            worldY: 150,
            node: {
              type: 'rect',
              components: {
                transform: {
                  width: 80,
                  height: 40,
                  rotation: 15,
                  flipHorizontal: true,
                },
              },
            },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('rect');
      expect(ghost.parentId).toBe(frame.id);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(100);
      expect(ghost.components.transform.width).toBe(80);
      expect(ghost.components.transform.height).toBe(40);
      expect(ghost.components.transform.rotation).toBe(15);
      expect(ghost.components.transform.flipHorizontal).toBe(true);
    });

    it('rejects malformed or unreadable world coordinates before adding a ghost', () => {
      const graph = createStandaloneSceneGraph();
      const origin = {
        worldX: 150,
        worldY: 100,
        node: {
          type: 'rect',
          components: { transform: { width: 80, height: 40, rotation: 0 } },
        },
      };
      const invalid = [
        ['worldX', NaN],
        ['worldX', Infinity],
        ['worldX', -Infinity],
        ['worldX', '150'],
        ['worldX', null],
        ['worldY', NaN],
        ['worldY', Infinity],
        ['worldY', -Infinity],
        ['worldY', '100'],
        ['worldY', false],
      ] as const;
      for (const [field, value] of invalid) {
        expectRejectedPreview(
          graph,
          {
            kind: 'insertNodeAtPoint',
            input: { ...origin, [field]: value },
          },
          `${field}: ${String(value)} (${typeof value})`,
        );
      }
      for (const trap of ['getOwnPropertyDescriptor', 'get'] as const) {
        const input = new Proxy(
          { ...origin, worldX: 20, worldY: 30 },
          {
            [trap]: () => {
              throw new Error('cannot inspect point');
            },
          },
        );
        expectRejectedPreview(
          graph,
          { kind: 'insertNodeAtPoint', input },
          trap,
        );
      }
    });

    it('createPresetFrame ghosts a frame at the resolved drop point with preset dimensions', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'createPresetFrame',
          input: {
            preset: { name: 'iPhone', width: 393, height: 852 },
            position: { x: 10, y: 20 },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(ghost.type).toBe('frame');
      // Matches the real createPresetFrame naming: `<preset.name> <N>`.
      expect(ghost.name).toBe('iPhone 1');
      expect(ghost.parentId).toBe(null);
      expect(ghost.components.transform.width).toBe(393);
      expect(ghost.components.transform.height).toBe(852);
      expect(ghost.components.transform.x).toBe(10);
      expect(ghost.components.transform.y).toBe(20);
    });

    it('unwrapContainer hides the container and reparents its children to the grandparent', () => {
      const graph = createStandaloneSceneGraph();
      const grandparent = createNode('frame');
      const container = createNode('frame');
      const child = createNode('rect');
      graph.addNode(grandparent);
      graph.addNode(container, grandparent.id);
      graph.addNode(child, container.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'unwrapContainer', input: { nodeIds: [container.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isHidden(container.id)).toBe(true);
      expect(localScene.getEffectiveParentId(child.id)).toBe(grandparent.id);
    });

    it('[AL-PROBE-050/054] duplicateNodes preserves current Flex sizing and Token sources', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal' as const,
        sizing: { horizontal: 'hug' as const, vertical: 'fixed' as const },
      };
      const frame = createNode('frame', {
        children: {
          flexLayout: layout,
        },
        valueSources: {
          sources: {
            'layout:gap': { source: '{layout.gap}' },
            'transform:width': { source: '{layout.width}' },
          },
        },
      });
      graph.addNode(parent);
      graph.addNode(frame, parent.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'duplicateNodes', input: { nodeIds: [frame.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBeGreaterThanOrEqual(1);
      const ghost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(ghost.type).toBe('frame');
      expect(ghost.parentId).toBe(parent.id);
      expect(ghost.id).not.toBe(frame.id);
      expect(ghost.components.children).toMatchObject(
        frame.components.children!,
      );
      expect(ghost.components.valueSources).toEqual(
        frame.components.valueSources,
      );
    });

    it('duplicateNodes previews a direct variant as an instance ghost', () => {
      const graph = createStandaloneSceneGraph();
      const set = createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200 },
        componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
      });
      graph.addNode(set);
      const variant = createNode('frame', {
        transform: { x: 30, y: 40 },
        componentVariant: { coordinates: {} },
      });
      graph.addNode(variant, set.id);
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
      });
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'duplicateNodes', input: { nodeIds: [variant.id] } },
        localScene.forOwner('test'),
        graph,
      );

      const ghostIds = [...localScene.ghostIds()];
      expect(ghostIds).toHaveLength(1);
      const ghost = localScene.getNode(ghostIds[0]!)!;
      // The committed op makes an INSTANCE placed as a sibling of the set,
      // carrying the variant's own world placement, so does the preview.
      expect(ghost.components.instance).toMatchObject({
        componentSetId: set.id,
        variantId: variant.id,
      });
      expect(ghost.parentId).toBe(null);
      expect(ghost.components.transform).toMatchObject({ x: 30, y: 40 });
      expect(ghost.components.appearance.opacity).toBe(0.5);
      expect(graph.getAllNodes().size).toBe(2);
    });

    it('duplicateNodes previews a whole ComponentSet as its complete remapped forest', () => {
      const { graph, outerSet, innerSet, nested } =
        componentSetWithNestedInstance();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'duplicateNodes', input: { nodeIds: [outerSet.id] } },
        localScene.forOwner('test'),
        graph,
      );

      const ghosts = [...localScene.ghostIds()].map((id) =>
        localScene.getNode(id)!,
      );
      expect(ghosts).toHaveLength(5);
      expect(ghosts.every((g) => g.components.appearance.opacity === 0.5)).toBe(
        true,
      );
      const copiedInner = ghosts.find(
        (g) => g.components.componentSet && g.parentId !== null,
      )!;
      const copiedNested = ghosts.find((g) => g.components.instance)!;
      expect(copiedInner.id).not.toBe(innerSet.id);
      expect(copiedNested.components.instance?.componentSetId).toBe(
        copiedInner.id,
      );
      // The document is never mutated by a preview.
      expect(graph.getAllNodes().size).toBe(5);
      expect(
        graph.getNode(nested.id)!.components.instance!.componentSetId,
      ).toBe(innerSet.id);
    });

    it('duplicateNodes repoints a previewed instance at the previewed ComponentSet', () => {
      const { graph, set, instance } = setWithExternalInstance();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'duplicateNodes', input: { nodeIds: [set.id, instance.id] } },
        localScene.forOwner('test'),
        graph,
      );

      const ghosts = [...localScene.ghostIds()].map((id) =>
        localScene.getNode(id)!,
      );
      const copiedSet = ghosts.find((g) => g.components.componentSet)!;
      const copiedInstance = ghosts.find((g) => g.components.instance)!;
      expect(copiedSet.id).not.toBe(set.id);
      expect(copiedInstance.components.instance?.componentSetId).toBe(
        copiedSet.id,
      );
    });

    it('duplicateNodes previews nothing when one source is missing', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect');
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'duplicateNodes', input: { nodeIds: [rect.id, 'gone'] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });

    it('previews alignment to a parent as one translation without moving the original siblings', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame', {
        transform: { width: 200, height: 100 },
      });
      graph.addNode(parent);
      const siblings = [20, 70].map((x) => {
        const child = createNode('rect', {
          transform: { x, width: 30, height: 20 },
        });
        graph.addNode(child, parent.id);
        return child.id;
      });
      const preview = readPreview(graph, {
        kind: 'alignSelection',
        input: {
          nodeIds: siblings,
          axis: 'horizontal',
          anchor: 'end',
          target: 'parent',
        },
      });
      expect(
        siblings.map(
          (id) => preview.getEffectiveNode(id)!.components.transform.x,
        ),
      ).toEqual([120, 170]);
      expect(
        siblings.map((id) => graph.getNode(id)!.components.transform.x),
      ).toEqual([20, 70]);
    });

    it('aligns, distributes, and reparents authored selections only within independent previews', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 50 },
      });
      const b = createNode('rect', {
        transform: { x: 120, y: 0, width: 100, height: 50 },
      });
      const c = createNode('rect', {
        transform: { x: 400, y: 0, width: 100, height: 50 },
      });
      const displaced = createNode('rect', {
        transform: { x: 200, y: 100, width: 100, height: 50 },
      });
      const target = createNode('frame');
      for (const node of [a, b, c, displaced, target]) graph.addNode(node);
      const x = (preview: LocalScene, id: string) =>
        preview.getEffectiveNode(id)!.components.transform.x;

      const aligned = readPreview(graph, {
        kind: 'alignSelection',
        input: {
          nodeIds: [a.id, displaced.id],
          axis: 'horizontal',
          anchor: 'start',
        },
      });
      expect(x(aligned, a.id)).toBe(0);
      expect(x(aligned, displaced.id)).toBe(0);

      const distributed = readPreview(graph, {
        kind: 'distributeSelection',
        input: { nodeIds: [a.id, b.id, c.id], axis: 'horizontal' },
      });
      expect([
        x(distributed, a.id),
        x(distributed, b.id),
        x(distributed, c.id),
      ]).toEqual([0, 200, 400]);

      const moved = readPreview(graph, {
        kind: 'moveSelection',
        input: {
          nodeIds: [a.id, b.id],
          anchorId: a.id,
          targetParentId: target.id,
          dropIndex: 0,
        },
      });
      expect(moved.getEffectiveParentId(a.id)).toBe(target.id);
      expect(moved.getEffectiveParentId(b.id)).toBe(target.id);
      expect(graph.getRootIds()).toEqual([
        a.id,
        b.id,
        c.id,
        displaced.id,
        target.id,
      ]);
      expect(graph.getNode(displaced.id)!.components.transform.x).toBe(200);
      expect(graph.getNode(b.id)!.components.transform.x).toBe(120);
    });

    it('wrapVariantInComponentSet ghosts a componentSet wrapping the variant', () => {
      const graph = createStandaloneSceneGraph();
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'wrapVariantInComponentSet', input: { variantId: variant.id } },
        localScene.forOwner('test'),
        graph,
      );

      const setGhostId = [...localScene.ghostIds()].find(
        (id) => localScene.getNode(id)?.components.componentSet,
      );
      expect(setGhostId).toBeTruthy();
      expect(localScene.getEffectiveParentId(variant.id)).toBe(setGhostId);
    });
  });

  it('leaves the live preview empty for operations with no canvas preview', () => {
    const { graph, set, instance } = setWithExternalInstance();
    const frame = createNode('frame');
    const rect = createNode('rect');
    graph.addNode(frame);
    graph.addNode(rect, frame.id);
    const initialName = graph.getNode(rect.id)?.name;
    const localScene = new LocalScene(graph);
    const preview = localScene.forOwner('test');
    const target = { kind: 'fill', field: '0.color' } as const;
    const operations: Operation[] = [
      {
        kind: 'convertNodeType',
        input: { nodeIds: [frame.id], targetType: 'section' },
      },
      {
        kind: 'renameSelection',
        input: { nodeIds: [rect.id], pattern: 'Card' },
      },
      { kind: 'detachInstance', input: { instanceId: instance.id } },
      {
        kind: 'applyToken',
        input: {
          nodeId: rect.id,
          tokenPath: 'color.primary',
          tokenSetId: 's1',
          target,
        },
      },
      { kind: 'clearTokenBinding', input: { nodeId: rect.id, target } },
      { kind: 'setEscapeLock', input: { nodeId: rect.id, parentId: frame.id } },
      { kind: 'setEnterLock', input: { nodeId: rect.id, parentId: frame.id } },
      { kind: 'clearLocks', input: { nodeId: rect.id } },
    ];

    for (const operation of operations) {
      applyOpToLocalScene(operation, preview, graph);
      expect(localScene.isEmpty(), operation.kind).toBe(true);
    }

    expect(graph.getNode(frame.id)?.type).toBe('frame');
    expect(graph.getNode(rect.id)?.name).toBe(initialName);
    expect(
      graph.getNode(instance.id)?.components.instance?.componentSetId,
    ).toBe(set.id);
  });

  it('does not add scene changes or warn for Token authoring', () => {
    const graph = createStandaloneSceneGraph();
    const localScene = new LocalScene(graph);
    const preview = localScene.forOwner('test');
    const tokenId = createTokenId();
    const token = {
      name: 'Accent',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    } as const;
    const operations: Operation[] = [
      {
        kind: 'createTokenSet',
        input: { set: { id: 's', name: 'Core', tokens: {} } },
      },
      { kind: 'setToken', input: { setId: 's', tokenId, path: 'a', token } },
      { kind: 'removeToken', input: { tokenId } },
      { kind: 'renameToken', input: { tokenId, oldPath: 'a', newPath: 'b' } },
      {
        kind: 'createThemeGroup',
        input: { themeGroup: { id: 'g', name: 'Colors', themeIds: [] } },
      },
      {
        kind: 'addTheme',
        input: {
          theme: {
            id: 'm',
            name: 'Dark',
            groupId: 'g',
            sets: [{ setId: 's', status: 'enabled' }],
          },
        },
      },
      { kind: 'setActiveTheme', input: { themeGroupId: 'g', themeId: 'm' } },
    ];

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const operation of operations) {
        applyOpToLocalScene(operation, preview, graph);
        expect(localScene.isEmpty(), operation.kind).toBe(true);
        expect(warn, operation.kind).not.toHaveBeenCalled();
      }
    } finally {
      warn.mockRestore();
    }
  });
});
