import { uniformValue } from '@repo/shared';
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import { buildNodeYMap } from '../../src/scene/nodeWrites';
import { textBodyStoreFor } from '../../src/scene/textBodyStore';
import { TEXT_BODY } from '../../src/scene/keys';
import { SceneSchemaError } from '../../src/scene/errors';

import type { BaseNode } from '@repo/engine/nodes';
import { textSchema } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { canonicalLinearSegment } from '@repo/engine/geometry';
import { createNode } from '../../src/nodes/factory';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  CONSTRAINTS_HORIZONTAL,
  CONSTRAINTS_PRESENT,
  CORNER_RADIUS,
  INSTANCE_OVERRIDE_ENTRY_PREFIX,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_HEIGHT,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';
import { indexAfter } from '../../src/crdt/FractionalIndex';
import { instanceOverrideKey } from '../../src/scene/instanceOverrideStorage';

const ROOT_NAME_ENTRY = `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${instanceOverrideKey(
  [],
  { kind: 'node-field', field: 'name' },
)}`;

const ORIGIN = Symbol('test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function makeFrame(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false, flexLayout: undefined },
    },
  };
}

describe('SceneGraph MVP', () => {
  it('reads live authored instance names without rebuilding node components or changing raw metadata', () => {
    const { ydoc, yNodes, graph } = freshGraph();
    const instance = {
      ...createNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: { kind: 'node-field', field: 'name' },
              value: { kind: 'value', value: 'Hero 9' },
            },
          ],
        },
      }),
      name: 'Card 2',
    };
    graph.addNode(instance);
    graph.addNode({ ...createNode('rect'), name: 'Ordinary 7' });
    graph.addNode({
      ...createNode('frame', {
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: { kind: 'node-field', field: 'name' },
              value: { kind: 'value', value: 'Not an instance' },
            },
          ],
        },
      }),
      name: 'Bare 4',
    });
    for (const method of ['getNode', 'getNodeLive', 'getAllNodes'] as const) {
      vi.spyOn(graph, method).mockImplementation(() => {
        throw new Error('Name iteration must not rebuild nodes');
      });
    }
    expect([...graph.getNodeNames()]).toEqual([
      'Hero 9',
      'Ordinary 7',
      'Bare 4',
    ]);
    ydoc.transact(() => {
      yNodes.get(instance.id)!.set(ROOT_NAME_ENTRY, {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Hero 12' },
      });
      expect([...graph.getNodeNames()]).toEqual([
        'Hero 12',
        'Ordinary 7',
        'Bare 4',
      ]);
      expect(yNodes.get(instance.id)!.get(SYS_NAME)).toBe('Card 2');
    });
    ydoc.transact(() => {
      yNodes.get(instance.id)!.delete(ROOT_NAME_ENTRY);
      expect([...graph.getNodeNames()]).toEqual([
        'Card 2',
        'Ordinary 7',
        'Bare 4',
      ]);
    });
  });

  it('retains old sibling order while publishing only the changed hierarchy', () => {
    const { graph, ydoc } = freshGraph();
    graph.addNode(makeFrame('frame'));
    graph.addNode(makeRect('first'), 'frame');
    graph.addNode(makeRect('second'), 'frame');
    const before = graph.captureSettledChildOrder()!;
    expect(before.get('frame')).toEqual(['first', 'second']);
    graph.updateComponent('first', 'transform', { width: 85 });
    expect(graph.captureSettledChildOrder()).toBe(before);
    graph.batchUpdate(() => {
      graph.reorderChildren('frame', ['second', 'first']);
      expect(graph.captureSettledChildOrder()).toBeUndefined();
    });
    const reordered = graph.captureSettledChildOrder()!;
    expect(reordered.get('frame')).toEqual(['second', 'first']);
    expect(reordered.get(null)).toBe(before.get(null));
    graph.removeNode('frame');
    expect(graph.captureSettledChildOrder()!.has('frame')).toBe(false);
    graph.destroy();
    ydoc.destroy();
    expect(before.get('frame')).toEqual(['first', 'second']);
    expect(reordered.get('frame')).toEqual(['second', 'first']);
  });

  describe('addNode / getNode', () => {
    it('stores and retrieves a node via shadow', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      const node = graph.getNode('a');
      expect(node?.id).toBe('a');
      expect(node?.type).toBe('rect');
      expect(node?.components.transform).toEqual({
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        rotation: 0,
      });
    });

    it('can preserve a click-created fractional position while rounding its size', () => {
      const { graph } = freshGraph();
      const node = makeRect('a');
      node.components.transform = {
        ...node.components.transform,
        x: 10.25,
        y: 20.75,
        width: 100.4,
        height: 50.6,
      };

      graph.addNode(node, null, undefined, {
        preserveFractionalPosition: true,
      });

      expect(graph.getNode('a')?.components.transform).toEqual({
        x: 10.25,
        y: 20.75,
        width: 100,
        height: 51,
        rotation: 0,
      });
    });

    it('rounds fractional position and size for an ordinary add', () => {
      const { graph } = freshGraph();
      const node = makeRect('a');
      node.components.transform = {
        ...node.components.transform,
        x: 10.25,
        y: 20.75,
        width: 100.4,
        height: 50.6,
      };

      graph.addNode(node);

      expect(graph.getNode('a')?.components.transform).toEqual({
        x: 10,
        y: 21,
        width: 100,
        height: 51,
        rotation: 0,
      });
    });

    it('preserves exact line transforms by node-type policy', () => {
      const { graph } = freshGraph();
      const geometry = canonicalLinearSegment(
        { x: 10.25, y: 20.75 },
        { x: 100.65, y: 66.2 },
      );
      const node = createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      });

      expect(node.components.transform).toEqual(geometry.transform);
      graph.addNode(node);

      expect(graph.getNode(node.id)?.components.transform).toEqual(
        geometry.transform,
      );
    });

    it('throws in dev on duplicate ids', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      expect(() => graph.addNode(makeRect('a'))).toThrow(/already exists/);
      expect(graph.getAllNodes().size).toBe(1);
    });

    it('reads authoritative node and hierarchy state inside an outer transaction', () => {
      const { ydoc, graph } = freshGraph();
      graph.addNode(makeFrame('existing-root'));

      ydoc.transact(() => {
        graph.addNode(makeFrame('new-root'));
        graph.addNode(makeRect('new-child'), 'new-root');
        graph.updateComponent('new-child', 'transform', { x: 42 });

        expect(graph.getNode('new-root')?.id).toBe('new-root');
        expect(graph.getNode('new-child')?.components.transform.x).toBe(42);
        expect([...graph.getAllNodes().keys()]).toEqual([
          'existing-root',
          'new-root',
          'new-child',
        ]);
        expect(graph.getRootIds()).toEqual(['existing-root', 'new-root']);
        expect(graph.getChildIds('new-root')).toEqual(['new-child']);
        expect(graph.getChildIdsLive('new-root')).toEqual(['new-child']);
        expect(graph.getChildEntries('new-root')).toEqual([
          { id: 'new-child', index: expect.any(String) },
        ]);
        expect(graph.getChildren('new-root').map((node) => node.id)).toEqual([
          'new-child',
        ]);
        expect(graph.getParent('new-child')?.id).toBe('new-root');
        expect(graph.getAncestors('new-child').map((node) => node.id)).toEqual([
          'new-root',
        ]);
        expect(graph.getDescendants('new-root').map((node) => node.id)).toEqual(
          ['new-child'],
        );
      });
    });
  });

  describe('updateComponent — transform', () => {
    it('updates a partial and reflects in shadow', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.updateComponent('a', 'transform', { x: 42 });
      expect(graph.getNode('a')?.components.transform.x).toBe(42);
      // Untouched fields preserved
      expect(graph.getNode('a')?.components.transform.width).toBe(100);
    });

    it('structural sharing — appearance reference preserved when transform changes', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      const first = graph.getNode('a')!;
      graph.updateComponent('a', 'transform', { x: 42 });
      const second = graph.getNode('a')!;
      expect(Object.is(first, second)).toBe(false);
      expect(
        Object.is(first.components.appearance, second.components.appearance),
      ).toBe(true);
    });

    it('rounds ordinary updates', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));

      graph.updateComponent('a', 'transform', {
        x: 10.25,
        y: 20.75,
        width: 100.4,
        height: 50.6,
      });
      expect(graph.getNode('a')?.components.transform).toMatchObject({
        x: 10,
        y: 21,
        width: 100,
        height: 51,
      });
    });

    it('preserves exact line transform updates by node-type policy', () => {
      const { graph } = freshGraph();
      const line = createNode('line', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(line);
      graph.updateComponent(line.id, 'transform', {
        x: 11.25,
        y: 21.75,
        width: 100.4,
        height: 1.25,
        rotation: 26.56505117707799,
        flipHorizontal: true,
      });
      const transform = graph.getNode(line.id)!.components.transform;
      expect(transform).toMatchObject({
        x: 11.25,
        y: 21.75,
        width: 100.4,
        height: 1.25,
        flipHorizontal: true,
      });
      expect(transform.rotation).toBeCloseTo(26.56505117707799, 12);
    });
  });

  describe('removeNode', () => {
    it('removes a node and clears from shadow', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.removeNode('a');
      expect(graph.getNode('a')).toBeUndefined();
    });

    it('removes descendants recursively', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('parent'));
      graph.addNode(makeRect('child'), 'parent');
      graph.addNode(makeRect('grandchild'), 'child');
      graph.removeNode('parent');
      expect(graph.getNode('parent')).toBeUndefined();
      expect(graph.getNode('child')).toBeUndefined();
      expect(graph.getNode('grandchild')).toBeUndefined();
    });

    it('removes each subtree when one write removes several, after moving another', () => {
      const { graph } = freshGraph();
      for (const id of ['a', 'b', 'c']) graph.addNode(makeRect(id));
      graph.addNode(makeRect('a1'), 'a');
      graph.addNode(makeRect('b1'), 'b');
      graph.addNode(makeRect('b2'), 'b1');
      graph.addNode(makeRect('c1'), 'c');
      graph.batchUpdate(() => {
        // The hierarchy changed in this write before each removal.
        graph.moveNode('c1', 'a');
        graph.removeNode('a');
        graph.addNode(makeRect('b3'), 'b1');
        graph.removeNode('b');
      });
      expect([...graph.getAllNodes().keys()].sort()).toEqual(['c']);
    });
  });

  describe('hierarchy', () => {
    it('getRootIds returns root-level nodes', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      expect(graph.getRootIds()).toEqual(expect.arrayContaining(['a', 'b']));
    });

    it('getChildren returns ordered children', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('parent'));
      graph.addNode(makeRect('c1'), 'parent');
      graph.addNode(makeRect('c2'), 'parent');
      const kids = graph.getChildren('parent').map((n) => n.id);
      expect(kids).toEqual(['c1', 'c2']);
    });

    it('getParent walks the parent-link', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('p'));
      graph.addNode(makeRect('c'), 'p');
      expect(graph.getParent('c')?.id).toBe('p');
      expect(graph.getParent('p')).toBeNull();
    });
  });

  describe('moveNode', () => {
    it('reparents a node', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      graph.addNode(makeRect('c'), 'a');
      graph.moveNode('c', 'b');
      expect(graph.getParent('c')?.id).toBe('b');
      expect(graph.getChildren('a')).toHaveLength(0);
      expect(graph.getChildren('b').map((n) => n.id)).toEqual(['c']);
    });

    it('reports the previous and current parent to lifecycle indexes', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('a'));
      graph.addNode(makeFrame('b'));
      graph.addNode(makeRect('c'), 'a');
      const moves: Array<readonly [string, string | null, string | null]> = [];
      graph.setHooks({
        onNodeReparented: (id, previousParentId, parentId) => {
          moves.push([id, previousParentId, parentId]);
        },
      });

      graph.moveNode('c', 'b');

      expect(moves).toEqual([['c', 'a', 'b']]);
    });

    it('preserves caller-provided order when several moves into a freshly added parent run inside one batchUpdate', () => {
      // Regression: `byParent` shadow + `sortedChildrenCache` are only
      // rebuilt at observer time, so within a single transaction
      // `computeIndexAt` used to see stale (empty) siblings for each
      // consecutive moveNode and assign colliding sys:index values — the
      // final child order was effectively random. The canonical caller is
      // `wrapInContainer`, which depends on the order of its input ids.
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      graph.addNode(makeRect('c'));

      graph.batchUpdate(() => {
        graph.addNode(makeFrame('wrapper'));
        graph.moveNode('b', 'wrapper');
        graph.moveNode('c', 'wrapper');
        graph.moveNode('a', 'wrapper');
      });

      expect(graph.getChildIds('wrapper')).toEqual(['b', 'c', 'a']);
    });

    it('preserves order across consecutive moves wrapped by an external ydoc.transact (no batchUpdate)', () => {
      // Same stale-shadow problem also fires when callers open an outer
      // transaction outside SceneGraph (e.g. `doc.atomic`) and do
      // multiple graph writes inside without calling `graph.batchUpdate`.
      // `runNested` detects the active transaction via `ydoc._transaction`
      // and switches `computeIndexAt` to its live-yNodes scan.
      const { ydoc, graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      graph.addNode(makeRect('c'));
      graph.addNode(makeFrame('wrapper'));

      ydoc.transact(() => {
        graph.moveNode('b', 'wrapper');
        graph.moveNode('c', 'wrapper');
        graph.moveNode('a', 'wrapper');
      });

      expect(graph.getChildIds('wrapper')).toEqual(['b', 'c', 'a']);
    });
  });

  describe('getChildIds reflects the authoritative parent-link index', () => {
    // Hierarchy is stored only via `sys:parentId + sys:index` on each child.
    // `graph.getChildIds(parentId)` sorts the live `byParent` index; every
    // structural mutation must keep that index consistent.
    it('populates children on initial add under a frame', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('f'));
      graph.addNode(makeRect('a'), 'f');
      graph.addNode(makeRect('b'), 'f');
      expect([...graph.getChildIds('f')]).toEqual(['a', 'b']);
    });

    it('updates the source frame on reparent (child removed from old parent)', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('src'));
      graph.addNode(makeFrame('dst'));
      graph.addNode(makeRect('a'), 'src');
      graph.moveNode('a', 'dst');
      expect([...graph.getChildIds('src')]).toEqual([]);
      expect([...graph.getChildIds('dst')]).toEqual(['a']);
    });

    it('removes ids when a child is deleted', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('f'));
      graph.addNode(makeRect('a'), 'f');
      graph.addNode(makeRect('b'), 'f');
      graph.removeNode('a');
      expect([...graph.getChildIds('f')]).toEqual(['b']);
    });
  });

  describe('version counters', () => {
    it('getVersion bumps once per batched transaction', () => {
      const { graph } = freshGraph();
      const before = graph.getVersion();
      graph.addNode(makeRect('a'));
      expect(graph.getVersion()).toBeGreaterThan(before);
    });

    it('getStructuralVersion bumps on add/remove/reparent', () => {
      const { graph } = freshGraph();
      const initial = graph.getStructuralVersion();
      graph.addNode(makeRect('a'));
      const afterAdd = graph.getStructuralVersion();
      expect(afterAdd).toBeGreaterThan(initial);

      graph.updateComponent('a', 'transform', { x: 1 });
      expect(graph.getStructuralVersion()).toBe(afterAdd);

      graph.removeNode('a');
      expect(graph.getStructuralVersion()).toBeGreaterThan(afterAdd);
    });
  });

  describe('getRecentNodeChanges', () => {
    it('subscribeAll callback receives the batch-local dirty ids', () => {
      const { graph } = freshGraph();
      let dirtyAtCallback: ReadonlySet<string> | undefined;
      graph.subscribeAll((dirty) => {
        dirtyAtCallback = new Set(dirty);
      });
      graph.addNode(makeRect('a'));
      expect([...(dirtyAtCallback ?? [])]).toContain('a');
    });

    it('ids survive the observer fan-out so a polling consumer can read them', () => {
      // The renderer's DirtyTracker polls getRecentNodeChanges() on the
      // next rAF tick — AFTER the observer has fired. The set must still
      // carry the ids added during the batch; otherwise the renderer never
      // notices a new node and no shape is created.
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      const seen = new Set(graph.getRecentNodeChanges().keys());
      expect(seen.has('a')).toBe(true);
      expect(seen.has('b')).toBe(true);
    });
  });

  describe('subscribeNode', () => {
    it('fires on the specific node change', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      const cb = vi.fn();
      graph.subscribeNode('a', cb);
      graph.updateComponent('a', 'transform', { x: 5 });
      expect(cb).toHaveBeenCalled();
    });

    it('node subscriber sees fresh getChildIds for the affected parent', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('parent'));
      graph.addNode(makeRect('child1'), 'parent');
      let observedChildren: readonly string[] | undefined;
      graph.subscribeNode('child2', () => {
        observedChildren = graph.getChildIds('parent');
      });
      graph.addNode(makeRect('child2'), 'parent');
      expect(observedChildren).toEqual(['child1', 'child2']);
    });
  });

  describe('subscribeStructure', () => {
    it('fires with added ids on addNode', () => {
      const { graph } = freshGraph();
      const cb = vi.fn();
      graph.subscribeStructure(cb);
      graph.addNode(makeRect('a'));
      expect(cb).toHaveBeenCalledWith({ added: ['a'], removed: [] });
    });
  });

  describe('subscribeAll', () => {
    it('classifies only pure transform batches as transform-only', () => {
      const { graph } = freshGraph();
      const batches: boolean[] = [];
      graph.subscribeAll((_dirty, info) => batches.push(info.transformOnly));

      graph.addNode(makeRect('a'));
      graph.updateComponent('a', 'transform', { x: 5 });
      graph.updateNode('a', { name: 'Renamed' });
      graph.updateComponent('a', 'appearance', { opacity: 0.5 });
      graph.batchUpdate(() => {
        graph.updateComponent('a', 'transform', { x: 6 });
        graph.updateComponent('a', 'appearance', { opacity: 0.6 });
      });
      graph.removeNode('a');

      expect(batches).toEqual([false, true, false, false, false, false]);
    });

    it('fires once per observer batch with all dirty ids', () => {
      const { graph } = freshGraph();
      const cb = vi.fn();
      graph.subscribeAll(cb);
      graph.batchUpdate(() => {
        graph.addNode(makeRect('a'));
        graph.addNode(makeRect('b'));
      });
      expect(cb).toHaveBeenCalledTimes(1);
      const [dirty] = cb.mock.calls[0]!;
      expect([...(dirty as Set<string>)]).toEqual(
        expect.arrayContaining(['a', 'b']),
      );
    });
  });

  describe('optional components', () => {
    it('cornerRadius write + clear', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.updateComponent('a', 'cornerRadius', {
        cornerRadius: uniformValue(8),
      });
      expect(graph.getNode('a')?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(8),
      );
      graph.removeComponent('a', 'cornerRadius');
      expect(graph.getNode('a')?.components.cornerRadius).toBeUndefined();
    });

    it('layoutChild partial updates preserve sibling fields', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          layoutChild: {
            sizing: { horizontal: 'fill', vertical: 'hug' },
            participation: 'flow',
            bounds: { horizontal: {}, vertical: {} },
          },
        },
      });

      graph.updateComponent('a', 'layoutChild', { participation: 'absolute' });

      expect(graph.getNode('a')?.components.layoutChild).toEqual({
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'absolute',
        bounds: { horizontal: {}, vertical: {} },
      });
    });

    it('constraints — addNode carries it, updateComponent patches, removeComponent clears', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          constraints: { horizontal: 'stretch', vertical: 'scale' },
        },
      });
      expect(graph.getNode('a')?.components.constraints).toEqual({
        horizontal: 'stretch',
        vertical: 'scale',
      });

      graph.updateComponent('a', 'constraints', {
        horizontal: 'center',
        vertical: 'max',
      });
      expect(graph.getNode('a')?.components.constraints).toEqual({
        horizontal: 'center',
        vertical: 'max',
      });

      graph.removeComponent('a', 'constraints');
      expect(graph.getNode('a')?.components.constraints).toBeUndefined();
    });

    it('constraints — structural sharing: an unrelated edit keeps the same reference', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          constraints: { horizontal: 'max', vertical: 'min' },
        },
      });
      const first = graph.getNode('a')!;
      graph.updateComponent('a', 'transform', { x: 42 });
      const second = graph.getNode('a')!;
      expect(Object.is(first, second)).toBe(false);
      expect(
        Object.is(first.components.constraints, second.components.constraints),
      ).toBe(true);
    });

    it('constraints — fails closed when the first write omits an axis', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));

      expect(() =>
        graph.updateComponent('a', 'constraints', { horizontal: 'center' }),
      ).toThrow(SceneSchemaError);
      expect(graph.getNode('a')?.components.constraints).toBeUndefined();
    });

    it('constraints — rejects an invalid initial record before changing Yjs state', () => {
      const { ydoc, yNodes, graph } = freshGraph();
      const beforeStateVector = Y.encodeStateVector(ydoc);
      const malformed = {
        ...makeRect('bad'),
        components: {
          ...makeRect('bad').components,
          constraints: { horizontal: 'invalid', vertical: 'center' },
        },
      } as unknown as BaseNode;

      expect(() => graph.addNode(malformed)).toThrow(SceneSchemaError);
      expect(yNodes.has('bad')).toBe(false);
      expect(Y.encodeStateVector(ydoc)).toEqual(beforeStateVector);
    });

    it('constraints — rejects a malformed canonical record during shadow rebuild', () => {
      const ydoc = new Y.Doc();
      const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
      const yNode = new Y.Map<unknown>();
      yNodes.set('a', yNode);
      yNode.set(SYS_ID, 'a');
      yNode.set(SYS_TYPE, 'rect');
      yNode.set(CONSTRAINTS_PRESENT, true);
      yNode.set(CONSTRAINTS_HORIZONTAL, 'center');

      expect(() => rebuildShadow(yNode)).toThrow(SceneSchemaError);
    });

    it('layoutGrids — addNode carries it, updateComponent patches, removeComponent clears', () => {
      const { graph } = freshGraph();
      const columns = {
        pattern: 'columns' as const,
        visible: true,
        color: { r: 1, g: 0, b: 0, a: 0.1 },
        count: 12,
        size: 80,
        gutter: 20,
        margin: 16,
        alignment: 'stretch' as const,
      };
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          layoutGrids: { grids: [columns] },
        },
      });
      expect(graph.getNode('a')?.components.layoutGrids).toEqual({
        grids: [columns],
      });

      const rows = { ...columns, pattern: 'rows' as const };
      graph.updateComponent('a', 'layoutGrids', { grids: [columns, rows] });
      expect(graph.getNode('a')?.components.layoutGrids?.grids).toHaveLength(2);
      expect(
        graph.getNode('a')?.components.layoutGrids?.grids[1]?.pattern,
      ).toBe('rows');

      graph.removeComponent('a', 'layoutGrids');
      expect(graph.getNode('a')?.components.layoutGrids).toBeUndefined();
    });

    it('layoutGrids — structural sharing: an unrelated edit keeps the same reference', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          layoutGrids: {
            grids: [
              {
                pattern: 'grid',
                visible: true,
                color: { r: 0, g: 0, b: 0, a: 1 },
                count: 0,
                size: 24,
                gutter: 0,
                margin: 0,
                alignment: 'stretch',
              },
            ],
          },
        },
      });
      const first = graph.getNode('a')!;
      graph.updateComponent('a', 'transform', { x: 42 });
      const second = graph.getNode('a')!;
      expect(Object.is(first, second)).toBe(false);
      expect(
        Object.is(first.components.layoutGrids, second.components.layoutGrids),
      ).toBe(true);
    });

    it('text doc is stored as Y.XmlFragment under the hood', () => {
      const { graph, ydoc } = freshGraph();
      // Seed a Y.XmlFragment with a known paragraph so we can assert the
      // round-trip survives the SceneGraph write.
      const tempDoc = new Y.Doc();
      const sourceFragment = tempDoc.get('src', Y.XmlFragment);
      const pmJson = textSchema.nodes
        .doc!.create(null, [
          textSchema.nodes.paragraph!.create(
            null,
            textSchema.text('Hello world'),
          ),
        ])
        .toJSON();
      prosemirrorJSONToYXmlFragment(textSchema, pmJson, sourceFragment);

      graph.addNode({
        ...makeRect('t'),
        type: 'text',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: {
            autoResize: 'auto-both',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: sourceFragment,
          },
        },
      });

      const text = graph.getNode('t')?.components.text;
      expect(text).toBeDefined();
      // The stored doc must be a Y.XmlFragment (not a plain object).
      expect(text!.doc).toBeInstanceOf(Y.XmlFragment);
      // Verify text content survives the round-trip through SceneGraph.
      const roundTripped = yXmlFragmentToProsemirrorJSON(text!.doc);
      const paragraph = roundTripped.content?.[0];
      expect(paragraph?.type).toBe('paragraph');
      const textRun = paragraph?.content?.[0];
      expect(textRun?.text).toBe('Hello world');
      expect(text!.autoResize).toBe('auto-both');
      // New container fields round-trip with the defaults set in the fixture.
      expect(text!.textTruncation).toBe('none');
      expect(text!.maxLines).toBeNull();
      expect(text!.leadingTrim).toBe('none');
      expect(text!.hangingPunctuation).toBe(false);
      expect(text!.hangingList).toBe(false);
      // The body lives in its own document, carried by the workspace Y.Doc.
      expect(text!.doc.doc).not.toBe(ydoc);
      expect(text!.doc.doc).toBe(
        textBodyStoreFor(ydoc).bodyDoc(
          ydoc.getMap<Y.Map<unknown>>('nodes').get('t')!.get(TEXT_BODY) as never,
        ),
      );
    });

    it('writeText persists every container-level field round-trip', () => {
      const { graph } = freshGraph();
      const tempDoc = new Y.Doc();
      const sourceFragment = tempDoc.get('src', Y.XmlFragment);
      prosemirrorJSONToYXmlFragment(
        textSchema,
        textSchema.nodes
          .doc!.create(null, [textSchema.nodes.paragraph!.create(null)])
          .toJSON(),
        sourceFragment,
      );

      graph.addNode({
        id: 't-full',
        type: 'text',
        name: 'Text',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: {
            autoResize: 'fixed',
            verticalAlign: 'middle',
            textTruncation: 'ending',
            maxLines: 3,
            leadingTrim: 'cap-height',
            hangingPunctuation: true,
            hangingList: true,
            doc: sourceFragment,
          },
        },
      });

      const text = graph.getNode('t-full')!.components.text!;
      expect(text.autoResize).toBe('fixed');
      expect(text.verticalAlign).toBe('middle');
      expect(text.textTruncation).toBe('ending');
      expect(text.maxLines).toBe(3);
      expect(text.leadingTrim).toBe('cap-height');
      expect(text.hangingPunctuation).toBe(true);
      expect(text.hangingList).toBe(true);
    });

    it('updateComponent("text", { ... }) partial-updates the new container fields', () => {
      const { graph } = freshGraph();
      const tempDoc = new Y.Doc();
      const sourceFragment = tempDoc.get('src', Y.XmlFragment);
      prosemirrorJSONToYXmlFragment(
        textSchema,
        textSchema.nodes
          .doc!.create(null, [textSchema.nodes.paragraph!.create(null)])
          .toJSON(),
        sourceFragment,
      );
      graph.addNode({
        id: 't-partial',
        type: 'text',
        name: 'Text',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: {
            autoResize: 'auto-both',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: sourceFragment,
          },
        },
      });

      graph.updateComponent('t-partial', 'text', {
        textTruncation: 'ending',
        maxLines: 2,
      });
      let t = graph.getNode('t-partial')!.components.text!;
      expect(t.textTruncation).toBe('ending');
      expect(t.maxLines).toBe(2);
      // Untouched fields stay put.
      expect(t.leadingTrim).toBe('none');
      expect(t.hangingPunctuation).toBe(false);

      graph.updateComponent('t-partial', 'text', {
        leadingTrim: 'cap-height',
        hangingList: true,
      });
      t = graph.getNode('t-partial')!.components.text!;
      expect(t.leadingTrim).toBe('cap-height');
      expect(t.hangingList).toBe(true);
      expect(t.textTruncation).toBe('ending');
    });

    it('addNode for a text node does not log Yjs "Invalid access" warnings', () => {
      const { graph } = freshGraph();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const tempDoc = new Y.Doc();
      const sourceFragment = tempDoc.get('src', Y.XmlFragment);
      const pmJson = textSchema.nodes
        .doc!.create(null, [textSchema.nodes.paragraph!.create(null)])
        .toJSON();
      prosemirrorJSONToYXmlFragment(textSchema, pmJson, sourceFragment);

      graph.addNode({
        id: 't',
        type: 'text',
        name: 'Text',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: {
            autoResize: 'auto-both',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: sourceFragment,
          },
        },
      });

      const yjsWarnings = warnSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === 'string' &&
          args[0].includes('Invalid access: Add Yjs type to a document'),
      );
      expect(yjsWarnings).toEqual([]);
      warnSpy.mockRestore();
    });

    it('image, endpoints, points, path round-trip', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('n'),
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          image: { src: 'data:png', fit: 'fill' },
          endpoints: { start: 'none', end: 'arrow' },
          points: {
            points: [
              [0, 0],
              [10, 10],
            ],
          },
          path: { subPaths: [], fillRule: 'nonzero' },
        },
      });
      const n = graph.getNode('n')!;
      expect(n.components.image?.src).toBe('data:png');
      expect(n.components.endpoints?.end).toBe('arrow');
      expect(n.components.points?.points).toEqual([
        [0, 0],
        [10, 10],
      ]);
      expect(n.components.path?.fillRule).toBe('nonzero');
    });

    it('exportSettings round-trip', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('n'),
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          exportSettings: {
            settings: [
              { format: 'png', scale: 2, suffix: '@2x' },
              { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
            ],
          },
        },
      });
      const n = graph.getNode('n')!;
      expect(n.components.exportSettings?.settings).toEqual([
        { format: 'png', scale: 2, suffix: '@2x' },
        { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
      ]);
    });

    it('exportSettings can be updated and removed', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('n'),
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          exportSettings: {
            settings: [{ format: 'png', scale: 1, suffix: '' }],
          },
        },
      });
      graph.updateComponent('n', 'exportSettings', {
        settings: [{ format: 'jpg', scale: 3, suffix: '@3x' }],
      });
      expect(graph.getNode('n')!.components.exportSettings?.settings).toEqual([
        { format: 'jpg', scale: 3, suffix: '@3x' },
      ]);
      graph.removeComponent('n', 'exportSettings');
      expect(graph.getNode('n')!.components.exportSettings).toBeUndefined();
    });

    it('image adjustments / cropTransform / tileScale round-trip through Yjs', () => {
      const { graph } = freshGraph();
      const adjustments = {
        exposure: 0.3,
        contrast: -0.2,
        saturation: 0.1,
        temperature: 0.5,
        tint: -0.4,
        highlights: 0.6,
        shadows: -0.7,
      };
      graph.addNode({
        ...makeRect('img'),
        type: 'image',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          image: {
            src: 'data:png',
            fit: 'crop',
            adjustments,
            cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
            tileScale: 2,
          },
        },
      });
      const n = graph.getNode('img')!;
      expect(n.components.image?.fit).toBe('crop');
      expect(n.components.image?.adjustments).toEqual(adjustments);
      expect(n.components.image?.cropTransform).toEqual([
        0.5, 0, 0.25, 0, 0.5, 0.1,
      ]);
      expect(n.components.image?.tileScale).toBe(2);
    });

    it('image partial update writes the new tone/crop/tile fields', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('img'),
        type: 'image',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          image: { src: 'data:png', fit: 'cover' },
        },
      });
      graph.updateComponent('img', 'image', {
        fit: 'tile',
        tileScale: 0.5,
        adjustments: {
          exposure: 0.1,
          contrast: 0,
          saturation: 0,
          temperature: 0,
          tint: 0,
          highlights: 0,
          shadows: 0,
        },
      });
      const n = graph.getNode('img')!;
      expect(n.components.image?.fit).toBe('tile');
      expect(n.components.image?.tileScale).toBe(0.5);
      expect(n.components.image?.adjustments?.exposure).toBe(0.1);
      // src preserved by the partial write.
      expect(n.components.image?.src).toBe('data:png');
    });

    it('image partial UNSETS a sub-field on explicit undefined, preserves siblings on a single-field write', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('img'),
        type: 'image',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          image: {
            src: 'data:png',
            fit: 'cover',
            adjustments: {
              exposure: 0.2,
              contrast: 0,
              saturation: 0,
              temperature: 0,
              tint: 0,
              highlights: 0,
              shadows: 0,
            },
            cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
            tileScale: 2,
          },
        },
      });

      // A single-field partial ({ fit }) must NOT wipe the unrelated sub-fields.
      graph.updateComponent('img', 'image', { fit: 'fill' });
      const afterFit = graph.getNode('img')!;
      expect(afterFit.components.image?.fit).toBe('fill');
      expect(afterFit.components.image?.adjustments?.exposure).toBe(0.2);
      expect(afterFit.components.image?.cropTransform).toEqual([
        0.5, 0, 0.25, 0, 0.5, 0.1,
      ]);
      expect(afterFit.components.image?.tileScale).toBe(2);

      // An explicit `undefined` CLEARS just that field, leaving the others intact.
      graph.updateComponent('img', 'image', { adjustments: undefined });
      const afterClear = graph.getNode('img')!;
      expect(afterClear.components.image?.adjustments).toBeUndefined();
      expect(afterClear.components.image?.cropTransform).toEqual([
        0.5, 0, 0.25, 0, 0.5, 0.1,
      ]);
      expect(afterClear.components.image?.tileScale).toBe(2);
    });
  });

  describe('same-transaction recreation', () => {
    it('fires onNodeRemoved before onNodeAdded so index hooks stay consistent', () => {
      // Regression: BindingIndex tracks paths in onNodeAdded and untracks in
      // onNodeRemoved. If add fires first, a recreated node ends up net-
      // untracked. Assert the relative ordering so index hooks diff cleanly.
      const { ydoc, yNodes, graph } = freshGraph();
      graph.addNode(makeRect('r'));
      const calls: string[] = [];
      graph.setHooks({
        onNodeAdded: (n) => calls.push(`add:${n.id}`),
        onNodeRemoved: (id) => calls.push(`remove:${id}`),
      });
      ydoc.transact(() => {
        yNodes.delete('r');
        const fresh = new Y.Map<unknown>();
        fresh.set(SYS_ID, 'r');
        fresh.set(SYS_TYPE, 'rect');
        fresh.set(SYS_NAME, 'Rect');
        fresh.set(SYS_PARENT_ID, null);
        fresh.set(SYS_INDEX, indexAfter(null));
        fresh.set(TRANSFORM_X, 0);
        fresh.set(TRANSFORM_Y, 0);
        fresh.set(TRANSFORM_WIDTH, 100);
        fresh.set(TRANSFORM_HEIGHT, 50);
        fresh.set(TRANSFORM_BASIS, { rotation: 0, skew: 0 });
        fresh.set(APPEARANCE_OPACITY, 1);
        fresh.set(APPEARANCE_VISIBLE, true);
        fresh.set(APPEARANCE_LOCKED, false);
        fresh.set(APPEARANCE_BLEND_MODE, 'normal');
        yNodes.set('r', fresh);
      });
      expect(calls).toEqual(['remove:r', 'add:r']);
    });

    it('publishes every removal before additions in a mixed recreation batch', () => {
      const { graph } = freshGraph();
      for (const id of ['a', 'b', 'removed']) graph.addNode(makeRect(id));
      const calls: string[] = [];
      graph.setHooks({
        onNodeAdded: (node) => calls.push(`add:${node.id}`),
        onNodeRemoved: (id) => calls.push(`remove:${id}`),
      });
      graph.batchUpdate(() => {
        graph.removeNode('a');
        graph.addNode(makeRect('a'));
        graph.removeNode('b');
        graph.addNode(makeRect('b'));
        graph.removeNode('removed');
        graph.addNode(makeRect('new'));
      });
      expect(calls).toEqual([
        'remove:a',
        'remove:b',
        'remove:removed',
        'add:a',
        'add:b',
        'add:new',
      ]);
    });

    it('rebuilds node fully when remove+add happen in one transaction', () => {
      const { ydoc, yNodes, graph } = freshGraph();
      graph.addNode({
        ...makeRect('r'),
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          cornerRadius: { cornerRadius: uniformValue(4) },
        },
      });
      expect(graph.getNode('r')?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(4),
      );

      // Simulate tombstone-then-recreate in one txn (e.g. remote merge).
      ydoc.transact(() => {
        yNodes.delete('r');
        const fresh = new Y.Map<unknown>();
        fresh.set(SYS_ID, 'r');
        fresh.set(SYS_TYPE, 'rect');
        fresh.set(SYS_NAME, 'Rect');
        fresh.set(SYS_PARENT_ID, null);
        fresh.set(SYS_INDEX, indexAfter(null));
        fresh.set(TRANSFORM_X, 9);
        fresh.set(TRANSFORM_Y, 9);
        fresh.set(TRANSFORM_WIDTH, 200);
        fresh.set(TRANSFORM_HEIGHT, 100);
        fresh.set(TRANSFORM_BASIS, { rotation: 0, skew: 0 });
        fresh.set(APPEARANCE_OPACITY, 1);
        fresh.set(APPEARANCE_VISIBLE, true);
        fresh.set(APPEARANCE_LOCKED, false);
        fresh.set(APPEARANCE_BLEND_MODE, 'normal');
        fresh.set(CORNER_RADIUS, uniformValue(16));
        yNodes.set('r', fresh);
      });

      const node = graph.getNode('r');
      expect(node).toBeDefined();
      expect(node?.components.transform.width).toBe(200);
      expect(node?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(16),
      );
    });
  });

  describe('removeComponent guards', () => {
    it('throws in dev when removing children component while descendants exist', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('frame'),
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          children: { clipContent: false },
        },
      });
      graph.addNode(makeRect('child'), 'frame');
      expect(() => graph.removeComponent('frame', 'children')).toThrow(
        /still has 1 child/,
      );
    });

    it('allows removing children component when no descendants exist', () => {
      const { graph } = freshGraph();
      graph.addNode({
        ...makeRect('frame'),
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          children: { clipContent: false },
        },
      });
      expect(() => graph.removeComponent('frame', 'children')).not.toThrow();
    });
  });

  describe('re-entrancy guard', () => {
    it('logs (not throws) when a hook synchronously mutates the graph; addNode still succeeds', () => {
      const { graph } = freshGraph();
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      graph.setHooks({
        onNodeAdded: () => {
          graph.updateComponent('a', 'transform', { x: 1 }); // illegal
        },
      });
      expect(() => graph.addNode(makeRect('a'))).not.toThrow();
      expect(graph.getNode('a')).toBeDefined();
      expect(errSpy).toHaveBeenCalled();
      errSpy.mockRestore();
    });
  });

  describe('getChildEntries', () => {
    it('returns id + fractional index for each child, sorted by index', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(parent);
      const childA = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const childB = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const childC = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(childA, parent.id);
      graph.addNode(childB, parent.id);
      graph.addNode(childC, parent.id);

      const entries = graph.getChildEntries(parent.id);

      expect(entries).toHaveLength(3);
      expect(entries.map((e) => e.id)).toEqual([
        childA.id,
        childB.id,
        childC.id,
      ]);
      expect(
        entries.every((e) => typeof e.index === 'string' && e.index.length > 0),
      ).toBe(true);
      expect(entries[0]!.index < entries[1]!.index).toBe(true);
      expect(entries[1]!.index < entries[2]!.index).toBe(true);
    });

    it('returns empty array for a node with no children', () => {
      const graph = createStandaloneSceneGraph();
      const leaf = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(leaf);
      expect(graph.getChildEntries(leaf.id)).toEqual([]);
    });

    it('returns root entries when parentId is null', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(a);
      graph.addNode(b);
      const entries = graph.getChildEntries(null);
      expect(entries.map((e) => e.id)).toEqual([a.id, b.id]);
    });
  });
});

describe('SceneGraph.replaceCollectionItems', () => {
  it('atomically replaces the complete collection and supports clearing it', () => {
    const { graph } = freshGraph();
    const node = makeRect('replace-fills');
    node.components.fills = {
      fills: [
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    };
    graph.addNode(node);
    const blue = {
      paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 1, a: 1 } },
      opacity: 0.5,
      visible: true,
    };

    graph.replaceCollectionItems('replace-fills', 'fills', [blue]);
    expect(graph.getNode('replace-fills')?.components.fills?.fills).toMatchObject([
      blue,
    ]);

    graph.replaceCollectionItems('replace-fills', 'fills', []);
    expect(graph.getNode('replace-fills')?.components.fills?.fills).toEqual([]);
  });
});

describe('computeIndexAt inside an outer transaction (bulk-insert scaling)', () => {
  it('checks shared ancestors once when publishing many moves into a nested frame', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    const ids = Array.from({ length: 32 }, (_, i) => `move-${i}`);
    graph.batchUpdate(() => {
      graph.addNode(makeFrame('outer'));
      graph.addNode(makeFrame('inner'), 'outer');
      for (const id of ids) graph.addNode(makeRect(id));
    });
    const read = vi.spyOn(yNodes.get('outer')!, 'get');
    ydoc.transact(() => {
      for (const id of ids) yNodes.get(id)!.set(SYS_PARENT_ID, 'inner');
    });
    const parentReads = read.mock.calls.filter(([key]) => key === SYS_PARENT_ID).length;
    read.mockRestore();
    expect(graph.getChildIds('inner')).toEqual(ids);
    expect(parentReads).toBeLessThanOrEqual(1);
  });

  it('publishes an inserted subtree without reading unrelated parent links', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('existing'));
    const existing = yNodes.get('existing')!;
    const read = vi.spyOn(existing, 'get');
    graph.batchUpdate(() => {
      graph.addNode(makeFrame('new-root'));
      graph.addNode(makeRect('new-child'), 'new-root');
    });
    const parentReads = read.mock.calls.filter(([key]) => key === SYS_PARENT_ID).length;
    read.mockRestore();
    expect(graph.getChildIds('new-root')).toEqual(['new-child']);
    expect(parentReads).toBe(0);
  });

  it('projects a cycle wholly inside an inserted subtree', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    ydoc.transact(() => {
      for (const [id, parent] of [['c', 'b'], ['a', 'c'], ['b', 'a']] as const) {
        yNodes.set(id, buildNodeYMap(makeFrame(id), parent, indexAfter(null)));
      }
    });
    expect(graph.getNode('a')?.parentId).toBeNull();
    expect(graph.getNode('b')?.parentId).toBe('a');
    expect(graph.getNode('c')?.parentId).toBe('b');
  });

  it('roots a child when its newly added parent cannot be decoded', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    ydoc.transact(() => {
      const parent = new Y.Map<unknown>();
      yNodes.set('malformed', parent);
      parent.set(SYS_PARENT_ID, null);
      yNodes.set('child', buildNodeYMap(makeRect('child'), 'malformed', indexAfter(null)));
    });
    expect(graph.getNode('child')?.parentId).toBeNull();
    expect(graph.getNode('malformed')).toBeFalsy();
  });

  it('seeds sibling groups once when a batch adds children under many new parents', () => {
    const { graph, yNodes } = freshGraph();
    const scans = vi.spyOn(yNodes, Symbol.iterator);
    let scansDuringInsert = 0;
    graph.batchUpdate(() => {
      for (let index = 0; index < 40; index++) {
        const parent = `parent-${index}`;
        graph.addNode(makeFrame(parent));
        graph.addNode(makeRect(`${parent}-a`), parent);
        graph.addNode(makeRect(`${parent}-b`), parent);
      }
      scansDuringInsert = scans.mock.calls.length;
    });
    scans.mockRestore();
    expect(graph.getChildIds('parent-39')).toEqual([
      'parent-39-a',
      'parent-39-b',
    ]);
    // The batch's first allocation precedes any hierarchy write, so each
    // group is seeded from the committed index as it is touched: no scan.
    expect(scansDuringInsert).toBe(0);
  });

  it('does not rescan the scene for each reordered parent in one batch', () => {
    const { graph, yNodes } = freshGraph();
    graph.batchUpdate(() => {
      for (let index = 0; index < 40; index++) {
        graph.addNode(makeFrame(`parent-${index}`));
        graph.addNode(makeRect(`a-${index}`), `parent-${index}`);
        graph.addNode(makeRect(`b-${index}`), `parent-${index}`);
      }
    });
    const scan = vi.spyOn(yNodes, Symbol.iterator);
    let scansDuringBatch = 0;
    graph.batchUpdate(() => {
      graph.addNode(makeRect('seed'));
      for (let index = 0; index < 40; index++) {
        graph.reorderChildren(`parent-${index}`, [`b-${index}`, `a-${index}`]);
        graph.addNode(makeRect(`c-${index}`), `parent-${index}`, 1);
      }
      scansDuringBatch = scan.mock.calls.length;
    });
    scan.mockRestore();
    expect(graph.getChildIds('parent-39')).toEqual(['b-39', 'c-39', 'a-39']);
    // Seeded per touched parent from the committed index: no scan at all.
    expect(scansDuringBatch).toBe(0);
  });

  it('keeps newly introduced parents, reorder invalidation and later transactions in sync', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('existing'));
    graph.addNode(makeRect('a'), 'existing');
    graph.addNode(makeRect('b'), 'existing');
    graph.batchUpdate(() => {
      graph.addNode(makeFrame('new'));
      graph.moveNode('a', 'new');
      graph.addNode(makeRect('c'), 'existing');
      graph.reorderChildren('existing', ['c', 'b']);
      graph.addNode(makeRect('d'), 'existing', 1);
      graph.addNode(makeRect('e'), 'new');
    });
    expect(graph.getChildIds('existing')).toEqual(['c', 'd', 'b']);
    expect(graph.getChildIds('new')).toEqual(['a', 'e']);
    graph.batchUpdate(() => {
      graph.removeNode('d');
      graph.addNode(makeRect('f'), 'existing', 1);
    });
    expect(graph.getChildIds('existing')).toEqual(['c', 'f', 'b']);
  });

  it('appends fresh siblings without searching the previously appended group', () => {
    const { graph } = freshGraph();
    const searches = vi.spyOn(Array.prototype, 'findIndex');
    let siblingSearches: number;
    try {
      graph.batchUpdate(() => {
        for (let i = 0; i < 128; i++) graph.addNode(makeRect(`append-${i}`));
      });
      siblingSearches = searches.mock.contexts.filter(
        group => Array.isArray(group) && group[0]?.sysIndex !== undefined,
      ).length;
    } finally {
      searches.mockRestore();
    }
    expect(siblingSearches).toBe(0);
    expect(graph.getRootIds()).toHaveLength(128);
  });

  it('bulk append inside batchUpdate stays near-linear (10k roots well under the quadratic wall)', () => {
    // The nested-transaction path used to re-scan ALL of yNodes and re-sort the
    // siblings on EVERY addNode — O(n²·log n) for a batched bulk insert. A 10k
    // append then took >10s (and the flat-100k bench scene never finished);
    // with the per-transaction sibling cache it is a sub-second O(n·log n).
    // Generous 3s gate: an order-of-magnitude below the quadratic wall, an
    // order above a slow-CI linear run.
    const graph = createStandaloneSceneGraph();
    const t0 = performance.now();
    graph.batchUpdate(() => {
      for (let i = 0; i < 10_000; i++) {
        graph.addNode(
          createNode('rect', {
            transform: { x: i, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          null,
        );
      }
    });
    const elapsed = performance.now() - t0;
    expect(graph.getRootIds().length).toBe(10_000);
    expect(elapsed).toBeLessThan(3_000);
  });

  it('interleaved positional inserts, moves and removes inside one batch order like the unbatched ops', () => {
    // The per-transaction sibling cache must reproduce EXACTLY what the live
    // yNodes scan produced: positional inserts against mid-batch state, a move
    // into the same batch-built parent, and a removal that later positional
    // inserts must not count.
    const run = (batched: boolean) => {
      const g = createStandaloneSceneGraph();
      const node = (id: string) =>
        ({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id,
        }) as BaseNode;
      const body = () => {
        g.addNode(node('a'), null);
        g.addNode(node('b'), null);
        g.addNode(node('c'), null, 1); // between a and b
        g.addNode(node('d'), null, 0); // at the front
        g.removeNode('b');
        g.addNode(node('e'), null, 2); // positional AFTER the removal
        g.moveNode('a', null, 0); // reposition within the same parent
      };
      if (batched) g.batchUpdate(body);
      else body();
      return [...g.getRootIds()];
    };
    expect(run(true)).toEqual(run(false));
  });
});
