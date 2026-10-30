import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createNode as createEngineNode,
  createInstanceNode,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
  type TransformComponent,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { applyOpToLocalScene } from '../../src/operations/applyOpToLocalScene';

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
 * instance of that inner set — the reference a copy of the outer set has to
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

describe('applyOpToLocalScene', () => {
  describe('Group A — new ghost node insertions', () => {
    it('insertNode adds a ghost to LocalScene with parent id from the op', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      graph.addNode(parent);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertNode',
          input: {
            parentId: parent.id,
            node: { type: 'rect', components: { transform: TEST_TRANSFORM } },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(1);
      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('rect');
      expect(ghost.parentId).toBe(parent.id);
    });

    it('insertNode threads node.name onto the ghost so the preview label matches', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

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
        localScene.forOwner('test'),
        graph,
      );

      const ghost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(ghost.name).toBe('Hero');
    });

    it('insertNode places the ghost at the requested numeric index among real siblings', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      graph.addNode(parent);
      const a = createNode('rect');
      const b = createNode('rect');
      const c = createNode('rect');
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      graph.addNode(c, parent.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene(
        {
          kind: 'insertNode',
          input: {
            parentId: parent.id,
            node: { type: 'rect', components: { transform: TEST_TRANSFORM } },
            index: 1,
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const merged = localScene.getEffectiveChildEntries(parent.id);
      const ghostId = [...localScene.ghostIds()][0]!;
      const ghostPos = merged.findIndex((e) => e.id === ghostId);
      expect(ghostPos).toBe(1);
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

    it.each([
      ['missing geometry', { type: 'rect', components: {} }],
      [
        'non-finite geometry',
        {
          type: 'rect',
          components: {
            transform: {
              x: 0,
              y: 0,
              width: Number.POSITIVE_INFINITY,
              height: 100,
              rotation: 0,
            },
          },
        },
      ],
    ])(
      'insertNode skips a ghost with %s from an untyped operation',
      (_label, node) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNode',
          input: { parentId: null, node },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each(throwingTransformCases)(
      'insertNode skips a %s without throwing',
      (_label, makeTransform) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNode',
          input: {
            parentId: null,
            node: {
              type: 'rect',
              components: { transform: makeTransform() },
            },
          },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each(throwingNestedNodeCases)(
      'insertNode skips a %s without throwing',
      (_label, makeNode) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNode',
          input: { parentId: null, node: makeNode() },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it('addVariant clones the default variant of a ComponentSet and reparents the clone to the set', () => {
      const graph = createStandaloneSceneGraph();
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        name: 'Default',
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const setBase = createNode('frame');
      const set = {
        ...setBase,
        name: 'btn',
        components: {
          ...setBase.components,
          componentSet: { defaultVariantId: variant.id, variantAxes: [] },
        },
      };
      graph.addNode(set);
      // Move variant under set so addVariant can clone the subtree.
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene(
        { kind: 'addVariant', input: { setId: set.id } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBeGreaterThanOrEqual(1);
      const firstGhost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(firstGhost.parentId).toBe(set.id);
    });

    it('createInstance produces an instance ghost referencing the main component', () => {
      const graph = createStandaloneSceneGraph();
      const variantBase = createNode('frame', {
        transform: { x: 0, y: 0, width: 240, height: 72, rotation: 0 },
      });
      const variant = {
        ...variantBase,
        components: {
          ...variantBase.components,
          componentVariant: { coordinates: {} },
        },
      };
      graph.addNode(variant);
      const setBase = createNode('frame');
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
          input: { componentSetId: set.id, position: { x: 100, y: 50 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('frame');
      expect(ghost.components.instance).toBeTruthy();
      expect(ghost.components.instance?.componentSetId).toBe(set.id);
      // When variantId is omitted, the ghost resolves it from the set's
      // defaultVariantId — matches real createInstance semantics.
      expect(ghost.components.instance?.variantId).toBe(variant.id);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(50);
      expect(ghost.components.transform.width).toBe(240);
      expect(ghost.components.transform.height).toBe(72);
    });

    it('createInstance no-ops with a warning when the componentSet is missing', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyOpToLocalScene(
        {
          kind: 'createInstance',
          input: { componentSetId: 'missing', position: { x: 0, y: 0 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('createInstance no-ops with a warning when the active variant is missing', () => {
      const graph = createStandaloneSceneGraph();
      const setBase = createNode('frame');
      graph.addNode({
        ...setBase,
        components: {
          ...setBase.components,
          componentSet: {
            defaultVariantId: 'missing-variant',
            variantAxes: [],
          },
        },
      });
      const localScene = new LocalScene(graph);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyOpToLocalScene(
        {
          kind: 'createInstance',
          input: { componentSetId: setBase.id, position: { x: 0, y: 0 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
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
      // The ghost set's defaultVariantId points at the source — never at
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
      // ComponentSet + variant elsewhere — outside the drop target.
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
      // Drop at world point (150, 100) — inside `frame` (which is the only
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

  describe('Group B — structural reparent', () => {
    it('wrapInContainer creates a ghost frame and virtually reparents targets into it', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'wrapInContainer', input: { nodeIds: [a.id, b.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(1);
      const containerId = [...localScene.ghostIds()][0]!;
      expect(localScene.getNode(containerId)!.type).toBe('frame');
      expect(localScene.getEffectiveParentId(a.id)).toBe(containerId);
      expect(localScene.getEffectiveParentId(b.id)).toBe(containerId);
    });

    it('wrapInContainer with type "group" ghosts a GROUP container (Cmd+G preview path)', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'wrapInContainer',
          input: { nodeIds: [a.id, b.id], type: 'group' },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.size().ghosts).toBe(1);
      const containerId = [...localScene.ghostIds()][0]!;
      // The widened WrapInContainerInput.type flows through createNode(type)
      // generically — the ghost is a GROUP, not the default frame.
      expect(localScene.getNode(containerId)!.type).toBe('group');
      expect(localScene.getEffectiveParentId(a.id)).toBe(containerId);
      expect(localScene.getEffectiveParentId(b.id)).toBe(containerId);
    });

    it('moveNode reparents a real node onto a real parent (ghost claim)', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('frame');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'moveNode', input: { nodeId: a.id, newParentId: b.id } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isReparented(a.id)).toBe(true);
      expect(localScene.getEffectiveParentId(a.id)).toBe(b.id);
      // Real graph untouched.
      expect(graph.getNode(a.id)!.parentId).toBe(null);
    });

    it('moveNode reparents a real node onto the root (null parent)', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const child = createNode('rect');
      graph.addNode(parent);
      graph.addNode(child, parent.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'moveNode', input: { nodeId: child.id, newParentId: null } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.getEffectiveParentId(child.id)).toBe(null);
      expect(
        localScene.getEffectiveChildEntries(null).map((e) => e.id),
      ).toContain(child.id);
    });
  });

  describe('9a — updateComponent ghost (override)', () => {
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

    it('updateComponent no-ops on a missing node', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'updateComponent',
          input: { nodeId: 'missing', key: 'transform', patch: { x: 1 } },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9b — collection-item ghosts (override)', () => {
    const solidFill = (r: number) => ({
      paint: { type: 'solid' as const, color: { r, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    });

    it('insertCollectionItem appends to the effective fills array without touching the real node', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { fills: { fills: [solidFill(1)] } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertCollectionItem',
          input: { nodeId: rect.id, collection: 'fills', item: solidFill(0.5) },
        },
        localScene.forOwner('test'),
        graph,
      );

      const eff = localScene.getEffectiveNode(rect.id)!;
      expect(eff.components.fills?.fills).toHaveLength(2);
      // Real node untouched.
      expect(graph.getNode(rect.id)!.components.fills?.fills).toHaveLength(1);
    });

    it('insertCollectionItem honors the explicit index', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        fills: { fills: [solidFill(1), solidFill(0)] },
      });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertCollectionItem',
          input: {
            nodeId: rect.id,
            collection: 'fills',
            item: solidFill(0.25),
            index: 1,
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!
        .fills;
      expect(fills).toHaveLength(3);
      expect((fills[1]!.paint as { color: { r: number } }).color.r).toBe(0.25);
    });

    it('updateCollectionItem patches a single item by its id', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        fills: { fills: [solidFill(1), solidFill(0)] },
      });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'updateCollectionItem',
          input: {
            nodeId: rect.id,
            collection: 'fills',
            itemId: graph.getNode(rect.id)!.components.fills!.fills[0]!
              .referenceId!,
            patch: { opacity: 0.2 },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!
        .fills;
      expect(fills[0]!.opacity).toBe(0.2);
      expect(fills[1]!.opacity).toBe(1);
    });

    it('removeCollectionItem drops the item with that id', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        fills: { fills: [solidFill(1), solidFill(0)] },
      });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'removeCollectionItem',
          input: {
            nodeId: rect.id,
            collection: 'fills',
            itemId: graph.getNode(rect.id)!.components.fills!.fills[0]!
              .referenceId!,
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!
        .fills;
      expect(fills).toHaveLength(1);
      expect((fills[0]!.paint as { color: { r: number } }).color.r).toBe(0);
    });

    it('collection-item ops no-op on a missing node', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'insertCollectionItem',
          input: { nodeId: 'missing', collection: 'fills', item: solidFill(1) },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9d — removeNode ghost (hide)', () => {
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

    it('removeNode no-ops on missing ids', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'removeNode', input: { nodeIds: ['missing'] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9e — reorderChildren ghost (reorder)', () => {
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

    it('reorderChildren no-ops on an empty order', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'reorderChildren',
          input: { parentId: null, orderedChildIds: [] },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9f — auto-layout + token-binding ghosts', () => {
    it('applyAutoLayout overrides a host frame children.flexLayout', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'applyAutoLayout', input: { nodeIds: [frame.id] } },
        localScene.forOwner('test'),
        graph,
      );

      const eff = localScene.getEffectiveNode(frame.id)!;
      expect(eff.components.children?.flexLayout).toBeTruthy();
      expect(eff.components.children?.flexLayout?.mode).toBeTruthy();
      // Real node untouched.
      expect(
        graph.getNode(frame.id)!.components.children?.flexLayout ?? null,
      ).toBe(null);
    });

    it('applyAutoLayout merges a config override onto the default layout', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'applyAutoLayout',
          input: {
            nodeIds: [frame.id],
            config: { distribution: { mode: 'packed', gap: 24 } },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(
        localScene.getEffectiveNode(frame.id)!.components.children?.flexLayout
          ?.distribution.gap,
      ).toBe(24);
    });

    it('removeAutoLayout clears children.flexLayout to null on a host frame', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      });
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'removeAutoLayout', input: { nodeIds: [frame.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(
        localScene.getEffectiveNode(frame.id)!.components.children
          ?.flexLayout ?? null,
      ).toBe(null);
    });

    it('toggleAutoLayout adds layout when none, removes it when present', () => {
      const graph = createStandaloneSceneGraph();
      const bare = createNode('frame');
      const layouted = createNode('frame', {
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      });
      graph.addNode(bare);
      graph.addNode(layouted);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'toggleAutoLayout', input: { nodeIds: [bare.id] } },
        localScene.forOwner('test'),
        graph,
      );
      applyOpToLocalScene(
        { kind: 'toggleAutoLayout', input: { nodeIds: [layouted.id] } },
        localScene.forOwner('test'),
        graph,
      );

      expect(
        localScene.getEffectiveNode(bare.id)!.components.children?.flexLayout,
      ).toBeTruthy();
      expect(
        localScene.getEffectiveNode(layouted.id)!.components.children
          ?.flexLayout ?? null,
      ).toBe(null);
    });

    it('applyToken / clearTokenBinding are intentional no-ops (no store access, binding metadata is invisible)', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect');
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'applyToken',
          input: {
            nodeId: rect.id,
            tokenPath: 'color.primary',
            tokenSetId: 's1',
            target: { kind: 'fill', field: '0.color' },
          },
        },
        localScene.forOwner('test'),
        graph,
      );
      applyOpToLocalScene(
        {
          kind: 'clearTokenBinding',
          input: {
            nodeId: rect.id,
            target: { kind: 'fill', field: '0.color' },
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9g — setTextContent + convertNodeType ghosts', () => {
    it('setTextContent overrides the text component with a fresh fragment, leaving the real doc untouched', () => {
      const graph = createStandaloneSceneGraph();
      const text = createNode('text');
      graph.addNode(text);
      const realDoc = graph.getNode(text.id)!.components.text!.doc;
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'setTextContent',
          input: { nodeId: text.id, text: 'Hello ghost' },
        },
        localScene.forOwner('test'),
        graph,
      );

      const eff = localScene.getEffectiveNode(text.id)!;
      const ghostFragment = eff.components.text!.doc;
      // The override carries a NEW fragment, not the real node's one.
      expect(ghostFragment).not.toBe(realDoc);
      expect(ghostFragment.toString()).toContain('Hello ghost');
      // Real fragment is not mutated.
      expect(graph.getNode(text.id)!.components.text!.doc).toBe(realDoc);
    });

    it('setTextContent no-ops on a non-text node', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect');
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'setTextContent', input: { nodeId: rect.id, text: 'nope' } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });

    it('convertNodeType is an intentional no-op (type is not a component; patch cannot carry it)', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'convertNodeType',
          input: { nodeIds: [frame.id], targetType: 'section' },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9h — remaining ops', () => {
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

    it.each([
      ['worldX', Number.NaN],
      ['worldX', Number.POSITIVE_INFINITY],
      ['worldX', Number.NEGATIVE_INFINITY],
      ['worldX', '150'],
      ['worldX', null],
      ['worldY', Number.NaN],
      ['worldY', Number.POSITIVE_INFINITY],
      ['worldY', Number.NEGATIVE_INFINITY],
      ['worldY', '100'],
      ['worldY', false],
    ] as const)(
      'insertNodeAtPoint skips invalid %s (%s) without throwing',
      (field, value) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNodeAtPoint',
          input: {
            worldX: 150,
            worldY: 100,
            [field]: value,
            node: {
              type: 'rect',
              components: {
                transform: { width: 80, height: 40, rotation: 0 },
              },
            },
          },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each([
      ['missing geometry', { type: 'rect', components: {} }],
      [
        'non-finite geometry',
        {
          type: 'rect',
          components: {
            transform: {
              width: 80,
              height: Number.NaN,
              rotation: 0,
            },
          },
        },
      ],
    ])(
      'insertNodeAtPoint skips a ghost with %s from an untyped operation',
      (_label, node) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNodeAtPoint',
          input: { worldX: 20, worldY: 30, node },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each(throwingTransformCases)(
      'insertNodeAtPoint skips a %s without throwing',
      (_label, makeTransform) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNodeAtPoint',
          input: {
            worldX: 20,
            worldY: 30,
            node: {
              type: 'rect',
              components: { transform: makeTransform() },
            },
          },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each(throwingNestedNodeCases)(
      'insertNodeAtPoint skips a %s without throwing',
      (_label, makeNode) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const operation: unknown = {
          kind: 'insertNodeAtPoint',
          input: { worldX: 20, worldY: 30, node: makeNode() },
        };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

    it.each([
      ['throwing point descriptor trap', 'getOwnPropertyDescriptor'],
      ['throwing point get trap', 'get'],
    ] as const)(
      'insertNodeAtPoint skips a %s without throwing',
      (_label, trap) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const input = new Proxy(
          {
            worldX: 20,
            worldY: 30,
            node: {
              type: 'rect',
              components: {
                transform: { width: 80, height: 40, rotation: 0 },
              },
            },
          },
          {
            [trap]: () => {
              throw new Error('cannot inspect point');
            },
          },
        );
        const operation: unknown = { kind: 'insertNodeAtPoint', input };

        expect(() =>
          applyOpToLocalScene(
            operation as never,
            localScene.forOwner('test'),
            graph,
          ),
        ).not.toThrow();
        expect(localScene.size().ghosts).toBe(0);
      },
    );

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
      // carrying the variant's own world placement — so does the preview.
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

      const ghosts = [...localScene.ghostIds()].map(
        (id) => localScene.getNode(id)!,
      );
      expect(ghosts).toHaveLength(5);
      expect(ghosts.every((g) => g.components.appearance.opacity === 0.5)).toBe(
        true,
      );
      const copiedInner = ghosts.find((g) => g.components.componentSet && g.parentId !== null)!;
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

      const ghosts = [...localScene.ghostIds()].map(
        (id) => localScene.getNode(id)!,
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

    it('alignSelection overrides transforms to align the selection', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 50 },
      });
      const b = createNode('rect', {
        transform: { x: 200, y: 100, width: 100, height: 50 },
      });
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'alignSelection',
          input: { nodeIds: [a.id, b.id], axis: 'horizontal', anchor: 'start' },
        },
        localScene.forOwner('test'),
        graph,
      );

      // align-left → both share the min x (0).
      expect(localScene.getEffectiveNode(a.id)!.components.transform.x).toBe(0);
      expect(localScene.getEffectiveNode(b.id)!.components.transform.x).toBe(0);
    });

    it('distributeSelection overrides interior transforms for equal spacing', () => {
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
      graph.addNode(a);
      graph.addNode(b);
      graph.addNode(c);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'distributeSelection',
          input: { nodeIds: [a.id, b.id, c.id], axis: 'horizontal' },
        },
        localScene.forOwner('test'),
        graph,
      );

      // Interior node 'b' should be repositioned (a and c are endpoints).
      const bx = localScene.getEffectiveNode(b.id)!.components.transform.x;
      expect(bx).not.toBe(120);
    });

    it('moveSelection reparents every selected node onto the target parent', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      const target = createNode('frame');
      graph.addNode(a);
      graph.addNode(b);
      graph.addNode(target);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'moveSelection',
          input: {
            nodeIds: [a.id, b.id],
            anchorId: a.id,
            targetParentId: target.id,
            dropIndex: 0,
          },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.getEffectiveParentId(a.id)).toBe(target.id);
      expect(localScene.getEffectiveParentId(b.id)).toBe(target.id);
    });

    it('applyTextMark overrides the text component with a marked fragment, leaving the real doc untouched', () => {
      const graph = createStandaloneSceneGraph();
      const text = createNode('text');
      graph.addNode(text);
      const realDoc = graph.getNode(text.id)!.components.text!.doc;
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'applyTextMark',
          input: { nodeIds: [text.id], markName: 'fontWeight', value: 700 },
        },
        localScene.forOwner('test'),
        graph,
      );

      const ghostDoc = localScene.getEffectiveNode(text.id)!.components.text!
        .doc;
      expect(ghostDoc).not.toBe(realDoc);
      expect(graph.getNode(text.id)!.components.text!.doc).toBe(realDoc);
    });

    it('applyParagraphAttr overrides the text component without touching the real doc', () => {
      const graph = createStandaloneSceneGraph();
      const text = createNode('text');
      graph.addNode(text);
      const realDoc = graph.getNode(text.id)!.components.text!.doc;
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'applyParagraphAttr',
          input: { nodeIds: [text.id], attrName: 'textAlign', value: 'center' },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(
        localScene.getEffectiveNode(text.id)!.components.text!.doc,
      ).not.toBe(realDoc);
      expect(graph.getNode(text.id)!.components.text!.doc).toBe(realDoc);
    });

    it('applyListKind overrides the text component without touching the real doc', () => {
      const graph = createStandaloneSceneGraph();
      const text = createNode('text');
      graph.addNode(text);
      const realDoc = graph.getNode(text.id)!.components.text!.doc;
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'applyListKind',
          input: { nodeIds: [text.id], kind: 'bullet' },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(
        localScene.getEffectiveNode(text.id)!.components.text!.doc,
      ).not.toBe(realDoc);
      expect(graph.getNode(text.id)!.components.text!.doc).toBe(realDoc);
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

    it('renameSelection is an intentional no-op (name is not a component slot)', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      graph.addNode(a);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        {
          kind: 'renameSelection',
          input: { nodeIds: [a.id], pattern: 'Card' },
        },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });

    it('detachInstance is an intentional no-op (rendered appearance is unchanged by detach)', () => {
      const graph = createStandaloneSceneGraph();
      const inst = createNode('frame');
      graph.addNode(inst);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'detachInstance', input: { instanceId: inst.id } },
        localScene.forOwner('test'),
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('Group D — invisible lock ops', () => {
    it.each(['setEscapeLock', 'setEnterLock', 'clearLocks'] as const)(
      '%s does not mutate LocalScene',
      (kind) => {
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);
        const op =
          kind === 'clearLocks'
            ? { kind, input: { nodeId: 'n1' } }
            : { kind, input: { nodeId: 'n1', parentId: 'p1' } };

        applyOpToLocalScene(op as never, localScene.forOwner('test'), graph);

        expect(localScene.isEmpty()).toBe(true);
      },
    );
  });

  describe('Group F — token-authoring no-ops (TokenStore-only, no node visual)', () => {
    const cases = [
      {
        kind: 'createTokenSet',
        input: { set: { id: 's', name: 'X', tokens: {} } },
      },
      { kind: 'setToken', input: { setId: 's', path: 'a', token: {} } },
      { kind: 'removeToken', input: { setId: 's', path: 'a' } },
      {
        kind: 'renameToken',
        input: { setId: 's', oldPath: 'a', newPath: 'b' },
      },
      { kind: 'createThemeGroup', input: { collection: {} } },
      { kind: 'addTheme', input: { tokenTheme: {} } },
      {
        kind: 'setActiveTheme',
        input: { themeGroupId: 'c', themeId: 'm' },
      },
    ] as const;

    it.each(cases)(
      '$kind does not mutate LocalScene and does not warn',
      (op) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const graph = createStandaloneSceneGraph();
        const localScene = new LocalScene(graph);

        applyOpToLocalScene(op as never, localScene.forOwner('test'), graph);

        expect(localScene.isEmpty()).toBe(true);
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
      },
    );
  });
});
