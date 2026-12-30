import { assignNumberedNodeNames } from '../../src/operations/assignNumberedNodeNames';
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

  it('says that its version has not counted what an open write changed', () => {
    const { graph, ydoc } = freshGraph();
    graph.addNode(makeRect('rect'));
    const x = () => graph.getNode('rect')?.components.transform.x;
    const before = { version: graph.getVersion(), x: x() };
    const announced: boolean[] = [];
    graph.subscribeAll(() => announced.push(graph.readsMatchVersion()));
    expect(graph.readsMatchVersion()).toBe(true);
    graph.batchUpdate(() => {
      graph.updateComponent('rect', 'transform', { x: 72 });
      // The write is read, though no version tells it apart yet.
      expect(x()).not.toBe(before.x);
      expect(graph.getVersion()).toBe(before.version);
      expect(graph.readsMatchVersion()).toBe(false);
    });
    expect(announced).toEqual([true]);
    expect(graph.readsMatchVersion()).toBe(true);
    expect(graph.getVersion()).not.toBe(before.version);
    graph.destroy();
    ydoc.destroy();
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
    it('publishes partial transforms with shared appearance and rejects a duplicate without changing the shadow', () => {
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

      const onNodeChange = vi.fn();
      graph.subscribeNode('a', onNodeChange);
      graph.updateComponent('a', 'transform', { x: 42 });
      const updated = graph.getNode('a');
      expect(updated).not.toBe(node);
      expect(updated?.components.transform).toEqual({
        x: 42,
        y: 0,
        width: 100,
        height: 50,
        rotation: 0,
      });
      expect(updated?.components.appearance).toBe(node?.components.appearance);
      expect(onNodeChange).toHaveBeenCalledTimes(1);

      const duplicate = makeRect('a');
      duplicate.name = 'Replacement';
      expect(() => graph.addNode(duplicate)).toThrow(/already exists/);
      expect(graph.getAllNodes().size).toBe(1);
      expect(graph.getNode('a')).toBe(updated);
      expect(onNodeChange).toHaveBeenCalledTimes(1);
    });

    it('rounds ordinary writes and preserves only an opt-in fractional click position', () => {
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

      graph.addNode({
        ...makeRect('ordinary'),
        components: {
          ...node.components,
          transform: {
            x: 10.25,
            y: 20.75,
            width: 100.4,
            height: 50.6,
            rotation: 0,
          },
        },
      });
      expect(graph.getNode('ordinary')?.components.transform).toEqual({
        x: 10,
        y: 21,
        width: 100,
        height: 51,
        rotation: 0,
      });

      graph.updateComponent('ordinary', 'transform', {
        x: 21.25,
        y: -8.75,
        width: 103.6,
        height: 48.4,
      });
      expect(graph.getNode('ordinary')?.components.transform).toEqual({
        x: 21,
        y: -9,
        width: 104,
        height: 48,
        rotation: 0,
      });
      expect(graph.getNode('a')?.components.transform.x).toBe(10.25);
    });

    it('preserves exact line transforms on both initial insertion and later updates', () => {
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

      graph.updateComponent(node.id, 'transform', {
        x: 11.25,
        y: 21.75,
        width: 100.4,
        height: 1.25,
        rotation: 26.56505117707799,
        flipHorizontal: true,
      });
      const transform = graph.getNode(node.id)!.components.transform;
      expect(transform).toMatchObject({
        x: 11.25,
        y: 21.75,
        width: 100.4,
        height: 1.25,
        flipHorizontal: true,
      });
      expect(transform.rotation).toBeCloseTo(26.56505117707799, 12);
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

  it('shares stable empty child reads across missing nodes and deleted subtrees', () => {
    const { graph } = freshGraph();
    const ids = graph.getChildIds('absent');
    const entries = graph.getChildEntries('absent');
    for (let i = 0; i < 10; i++) {
      const parent = `frame-${i}`;
      const leaf = `rect-${i}`;
      graph.addNode(makeFrame(parent));
      expect(graph.getChildIds(parent)).toBe(ids);
      graph.addNode(makeRect(leaf), parent);
      expect(graph.getChildIds(parent)).toEqual([leaf]);
      expect(graph.getChildEntries(parent)[0]?.id).toBe(leaf);
      expect(graph.getChildIds(leaf)).toBe(ids);
      expect(graph.getChildEntries(leaf)).toBe(entries);
      graph.removeNode(parent);
      expect(graph.getChildIds(parent)).toBe(ids);
      expect(graph.getChildEntries(parent)).toBe(entries);
      expect(graph.getChildIds(leaf)).toBe(ids);
    }
    expect(graph.getChildIds(null)).toEqual([]);
  });

  describe('removeNode', () => {
    it('removes descendants through ordinary removal and through a batch that changes the hierarchy', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('parent'));
      graph.addNode(makeRect('child'), 'parent');
      graph.addNode(makeRect('grandchild'), 'child');
      graph.removeNode('parent');
      expect(graph.getNode('parent')).toBeUndefined();
      expect(graph.getNode('child')).toBeUndefined();
      expect(graph.getNode('grandchild')).toBeUndefined();
      expect(graph.getRootIds()).toEqual([]);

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
    it('projects ordinary nested entries, reparenting, and leaf removal', () => {
      const { graph } = freshGraph();
      graph.addNode(makeRect('a'));
      graph.addNode(makeRect('b'));
      graph.addNode(makeRect('c1'), 'a');
      graph.addNode(makeRect('c2'), 'a');
      expect(graph.getRootIds()).toEqual(['a', 'b']);
      expect(graph.getChildren('a').map((node) => node.id)).toEqual([
        'c1',
        'c2',
      ]);
      expect(graph.getParent('a')).toBeNull();
      expect(graph.getParent('c1')?.id).toBe('a');

      graph.moveNode('c1', 'b');
      expect(graph.getChildren('a').map((node) => node.id)).toEqual(['c2']);
      expect(graph.getChildren('b').map((node) => node.id)).toEqual(['c1']);
      expect(graph.getParent('c1')?.id).toBe('b');

      graph.moveNode('c2', 'b');
      expect(graph.getChildren('a')).toHaveLength(0);
      expect(graph.getChildren('b').map((node) => node.id)).toEqual([
        'c1',
        'c2',
      ]);
      graph.removeNode('a');
      expect(graph.getNode('a')).toBeUndefined();
      expect(graph.getRootIds()).toEqual(['b']);
    });
  });

  describe('moveNode', () => {
    it('publishes sorted frame-child indexes through add, removal and reparenting', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('b'));
      graph.addNode(makeFrame('a'));
      graph.addNode(makeRect('c'), 'a');
      graph.addNode(makeRect('e'), 'a');
      graph.addNode(makeRect('d'), 'a');
      expect(graph.getChildIds('a')).toEqual(['c', 'e', 'd']);
      expect(graph.getChildEntries(null).map(({ id }) => id)).toEqual([
        'b',
        'a',
      ]);
      expect(graph.getChildEntries('c')).toEqual([]);
      const entries = graph.getChildEntries('a');
      expect(entries.map(({ id }) => id)).toEqual(['c', 'e', 'd']);
      expect(
        entries.every(
          ({ index }) => typeof index === 'string' && index.length > 0,
        ),
      ).toBe(true);
      expect(entries[0]!.index < entries[1]!.index).toBe(true);
      expect(entries[1]!.index < entries[2]!.index).toBe(true);

      graph.removeNode('e');
      expect(graph.getChildIds('a')).toEqual(['c', 'd']);
      const moves: Array<readonly [string, string | null, string | null]> = [];
      graph.setHooks({
        onNodeReparented: (id, previousParentId, parentId) => {
          moves.push([id, previousParentId, parentId]);
        },
      });

      graph.moveNode('c', 'b');

      expect(moves).toEqual([['c', 'a', 'b']]);
      expect(graph.getChildIds('a')).toEqual(['d']);
      expect(graph.getChildIds('b')).toEqual(['c']);
      graph.moveNode('d', 'b');
      expect(graph.getChildIds('a')).toEqual([]);
      expect(graph.getChildIds('b')).toEqual(['c', 'd']);
    });

    it('preserves caller-provided order when several moves into a freshly added parent run inside one batchUpdate', () => {
      // Regression: `byParent` shadow + `sortedChildrenCache` are only
      // rebuilt at observer time, so within a single transaction
      // `computeIndexAt` used to see stale (empty) siblings for each
      // consecutive moveNode and assign colliding sys:index values; the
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

  describe('version counters', () => {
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
    it('publishes structure and batch-local dirty ids, then retains them for polling', () => {
      // The renderer's DirtyTracker polls getRecentNodeChanges() on the
      // next rAF tick: AFTER the observer has fired. The set must still
      // carry the ids added during the batch; otherwise the renderer never
      // notices a new node and no shape is created.
      const { graph } = freshGraph();
      const onStructure = vi.fn();
      graph.subscribeStructure(onStructure);
      const dirtyBatches: ReadonlySet<string>[] = [];
      graph.subscribeAll((dirty) => dirtyBatches.push(new Set(dirty)));
      const before = graph.getVersion();
      graph.addNode(makeRect('a'));
      expect(graph.getVersion()).toBeGreaterThan(before);
      expect(onStructure).toHaveBeenCalledWith({ added: ['a'], removed: [] });
      expect(dirtyBatches).toEqual([new Set(['a'])]);
      graph.addNode(makeRect('b'));
      const seen = new Set(graph.getRecentNodeChanges().keys());
      expect(seen.has('a')).toBe(true);
      expect(seen.has('b')).toBe(true);
    });
  });

  describe('subscribeNode', () => {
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

  describe('subscribeAll', () => {
    it('publishes a mixed edit once with all dirty nodes and only marks pure transforms as transform-only', () => {
      const { graph } = freshGraph();
      const batches: { dirty: string[]; transformOnly: boolean }[] = [];
      graph.subscribeAll((dirty, info) => {
        batches.push({
          dirty: [...dirty].sort(),
          transformOnly: info.transformOnly,
        });
      });

      graph.addNode(makeRect('a'));
      graph.updateComponent('a', 'transform', { x: 5 });
      graph.updateNode('a', { name: 'Renamed' });
      graph.updateComponent('a', 'appearance', { opacity: 0.5 });
      graph.batchUpdate(() => {
        graph.updateComponent('a', 'transform', { x: 6 });
        graph.updateComponent('a', 'appearance', { opacity: 0.6 });
      });
      graph.removeNode('a');

      expect(batches.map(({ transformOnly }) => transformOnly)).toEqual([
        false,
        true,
        false,
        false,
        false,
        false,
      ]);
      const before = batches.length;
      graph.batchUpdate(() => {
        graph.addNode(makeRect('b'));
        graph.addNode(makeRect('c'));
      });
      expect(batches.slice(before)).toEqual([
        { dirty: expect.arrayContaining(['b', 'c']), transformOnly: false },
      ]);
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

    it('validates constraint writes before publication and shares unchanged constraints', () => {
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

      graph.addNode(makeRect('no-constraints'));
      const beforePartialWrite = Y.encodeStateVector(ydoc);
      expect(() =>
        graph.updateComponent('no-constraints', 'constraints', {
          horizontal: 'center',
        }),
      ).toThrow(SceneSchemaError);
      expect(
        graph.getNode('no-constraints')?.components.constraints,
      ).toBeUndefined();
      expect(Y.encodeStateVector(ydoc)).toEqual(beforePartialWrite);

      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          constraints: { horizontal: 'stretch', vertical: 'scale' },
        },
      });
      const first = graph.getNode('a')!;
      const constraints = first.components.constraints;
      expect(constraints).toEqual({ horizontal: 'stretch', vertical: 'scale' });
      graph.updateComponent('a', 'transform', { x: 42 });
      const moved = graph.getNode('a')!;
      expect(moved).not.toBe(first);
      expect(moved.components.transform.x).toBe(42);
      expect(moved.components.constraints).toBe(constraints);

      graph.updateComponent('a', 'constraints', {
        horizontal: 'center',
        vertical: 'max',
      });
      expect(graph.getNode('a')?.components.constraints).toEqual({
        horizontal: 'center',
        vertical: 'max',
      });
      expect(constraints).toEqual({ horizontal: 'stretch', vertical: 'scale' });
      graph.removeComponent('a', 'constraints');
      expect(graph.getNode('a')?.components.constraints).toBeUndefined();
    });

    it('constraints: rejects a malformed canonical record during shadow rebuild', () => {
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

    it('adds and edits row, column and square grids and shares them on an unrelated move', () => {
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
      const square = {
        pattern: 'grid' as const,
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 1 },
        count: 0,
        size: 24,
        gutter: 0,
        margin: 0,
        alignment: 'stretch' as const,
      };
      graph.addNode({
        ...makeRect('a'),
        components: {
          ...makeRect('a').components,
          layoutGrids: { grids: [columns, square] },
        },
      });
      expect(graph.getNode('a')?.components.layoutGrids).toEqual({
        grids: [columns, square],
      });

      const rows = { ...columns, pattern: 'rows' as const, size: 72 };
      graph.updateComponent('a', 'layoutGrids', {
        grids: [columns, rows, square],
      });
      const first = graph.getNode('a')!;
      expect(first.components.layoutGrids?.grids).toEqual([
        columns,
        rows,
        square,
      ]);
      graph.updateComponent('a', 'transform', { x: 42 });
      const moved = graph.getNode('a')!;
      expect(moved).not.toBe(first);
      expect(moved.components.transform.x).toBe(42);
      expect(moved.components.layoutGrids).toBe(first.components.layoutGrids);

      graph.removeComponent('a', 'layoutGrids');
      expect(graph.getNode('a')?.components.layoutGrids).toBeUndefined();
    });

    it('keeps Yjs text bodies and initial and partial container metadata separate', () => {
      const { graph, ydoc, yNodes } = freshGraph();
      const tempDoc = new Y.Doc();
      const populated = tempDoc.get('populated', Y.XmlFragment);
      const empty = tempDoc.get('empty', Y.XmlFragment);
      const paragraph = textSchema.nodes.paragraph!;
      const doc = textSchema.nodes.doc!;
      prosemirrorJSONToYXmlFragment(
        textSchema,
        doc
          .create(null, [
            paragraph.create(null, textSchema.text('Hello world')),
          ])
          .toJSON(),
        populated,
      );
      prosemirrorJSONToYXmlFragment(
        textSchema,
        doc.create(null, [paragraph.create(null)]).toJSON(),
        empty,
      );
      const defaults = {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
      } as const;
      const options = {
        autoResize: 'fixed',
        verticalAlign: 'middle',
        textTruncation: 'ending',
        maxLines: 3,
        leadingTrim: 'cap-height',
        hangingPunctuation: true,
        hangingList: true,
      } as const;
      const addText = (
        id: string,
        text: NonNullable<BaseNode['components']['text']>,
      ) => {
        const node = makeRect(id);
        graph.addNode({
          ...node,
          type: 'text',
          components: { ...node.components, text },
        });
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        addText('text', { ...defaults, doc: populated });
        addText('text-full', { ...options, doc: empty });
        expect(
          warn.mock.calls.filter(
            ([message]) =>
              typeof message === 'string' &&
              message.includes('Invalid access: Add Yjs type to a document'),
          ),
        ).toEqual([]);
      } finally {
        warn.mockRestore();
      }
      const text = graph.getNode('text')!.components.text!;
      expect(text).toMatchObject(defaults);
      expect(text.doc).toBeInstanceOf(Y.XmlFragment);
      expect(text.doc.doc).not.toBe(ydoc);
      expect(text.doc.doc).toBe(
        textBodyStoreFor(ydoc).bodyDoc(
          yNodes.get('text')!.get(TEXT_BODY) as never,
        ),
      );
      const storedParagraph = yXmlFragmentToProsemirrorJSON(text.doc)
        .content?.[0];
      expect(storedParagraph?.type).toBe('paragraph');
      expect(storedParagraph?.content?.[0]?.text).toBe('Hello world');
      const fullText = graph.getNode('text-full')!.components.text!;
      expect(fullText).toMatchObject(options);
      expect(fullText.doc.doc).not.toBe(text.doc.doc);
      graph.updateComponent('text', 'text', {
        textTruncation: 'ending',
        maxLines: 2,
      });
      const truncated = graph.getNode('text')!.components.text!;
      expect(truncated).toMatchObject({
        ...defaults,
        textTruncation: 'ending',
        maxLines: 2,
      });
      expect(truncated.doc).toBe(text.doc);
      graph.updateComponent('text', 'text', {
        leadingTrim: 'cap-height',
        hangingList: true,
      });
      const updated = graph.getNode('text')!.components.text!;
      expect(updated).toMatchObject({
        ...defaults,
        textTruncation: 'ending',
        maxLines: 2,
        leadingTrim: 'cap-height',
        hangingList: true,
      });
      expect(updated.doc).toBe(text.doc);
      expect(graph.getNode('text-full')!.components.text).toMatchObject(
        options,
      );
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

    it('adds, replaces and removes export settings in the shadow', () => {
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

      graph.updateComponent('n', 'exportSettings', {
        settings: [{ format: 'jpg', scale: 3, suffix: '@3x' }],
      });
      expect(graph.getNode('n')!.components.exportSettings?.settings).toEqual([
        { format: 'jpg', scale: 3, suffix: '@3x' },
      ]);
      graph.removeComponent('n', 'exportSettings');
      expect(graph.getNode('n')!.components.exportSettings).toBeUndefined();
    });

    it('round-trips imaging metadata and preserves separate fields while patching or clearing it', () => {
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
      const cropTransform = [0.5, 0, 0.25, 0, 0.5, 0.1] as const;
      const node = makeRect('img');
      graph.addNode({
        ...node,
        type: 'image',
        components: {
          ...node.components,
          image: {
            src: 'data:png',
            fit: 'crop',
            adjustments,
            cropTransform,
            tileScale: 2,
            scaling: 'pixelated',
          },
        },
      });
      const image = () => graph.getNode('img')!.components.image;
      expect(image()).toMatchObject({
        fit: 'crop',
        adjustments,
        cropTransform,
        tileScale: 2,
        scaling: 'pixelated',
      });
      graph.updateComponent('img', 'image', { fit: 'fill' });
      expect(image()).toMatchObject({
        src: 'data:png',
        fit: 'fill',
        adjustments,
        cropTransform,
        tileScale: 2,
        scaling: 'pixelated',
      });
      graph.updateComponent('img', 'image', { adjustments: undefined });
      expect(image()?.adjustments).toBeUndefined();
      expect(image()).toMatchObject({
        src: 'data:png',
        fit: 'fill',
        cropTransform,
        tileScale: 2,
        scaling: 'pixelated',
      });

      graph.updateComponent('img', 'image', { scaling: undefined });
      expect(image()).not.toHaveProperty('scaling');

      const newAdjustments = {
        exposure: 0.1,
        contrast: 0,
        saturation: 0,
        temperature: 0,
        tint: 0,
        highlights: 0,
        shadows: 0,
      };
      const empty = makeRect('empty-image');
      graph.addNode({
        ...empty,
        type: 'image',
        components: {
          ...empty.components,
          image: { src: 'data:png', fit: 'cover' },
        },
      });
      graph.updateComponent(empty.id, 'image', {
        fit: 'tile',
        tileScale: 0.5,
        adjustments: newAdjustments,
      });
      expect(graph.getNode(empty.id)?.components.image).toMatchObject({
        src: 'data:png',
        fit: 'tile',
        tileScale: 0.5,
        adjustments: newAdjustments,
      });
    });
  });

  describe('same-transaction recreation', () => {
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

    it('notifies removal before addition and rebuilds the shadow on remote same-ID replacement', () => {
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

      const calls: string[] = [];
      graph.setHooks({
        onNodeAdded: (node) => calls.push(`add:${node.id}`),
        onNodeRemoved: (id) => calls.push(`remove:${id}`),
      });
      // A raw remote replacement must untrack the old bindings even if the new map has identical values.
      ydoc.transact(() => {
        const sameValues = yNodes.get('r')!.clone();
        yNodes.delete('r');
        yNodes.set('r', sameValues);
      });
      expect(calls).toEqual(['remove:r', 'add:r']);
      const unchanged = graph.getNode('r');
      expect(unchanged?.components.transform.width).toBe(100);
      expect(unchanged?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(4),
      );
      calls.length = 0;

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

      expect(calls).toEqual(['remove:r', 'add:r']);
      const node = graph.getNode('r');
      expect(node).toBeDefined();
      expect(node?.components.transform.width).toBe(200);
      expect(node?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(16),
      );
    });
  });

  describe('removeComponent guards', () => {
    it('removes a container component only after its descendants are gone', () => {
      const { graph } = freshGraph();
      graph.addNode(makeFrame('frame'));
      graph.addNode(makeRect('child'), 'frame');
      expect(() => graph.removeComponent('frame', 'children')).toThrow(
        /still has 1 child/,
      );
      expect(graph.getNode('frame')?.components.children).toBeDefined();
      expect(graph.getChildIds('frame')).toEqual(['child']);

      graph.removeNode('child');
      expect(graph.getChildIds('frame')).toEqual([]);
      graph.removeComponent('frame', 'children');
      expect(graph.getNode('frame')?.components.children).toBeUndefined();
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
    expect(
      graph.getNode('replace-fills')?.components.fills?.fills,
    ).toMatchObject([blue]);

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
    const parentReads = read.mock.calls.filter(
      ([key]) => key === SYS_PARENT_ID,
    ).length;
    read.mockRestore();
    expect(graph.getChildIds('inner')).toEqual(ids);
    expect(parentReads).toBeLessThanOrEqual(1);
  });

  it('keeps name counts across rename, removal and unpublished changes without scanning other records', () => {
    const { graph, yNodes, ydoc } = freshGraph();
    const next = () => {
      const n = { ...makeRect('copy'), name: 'Tile' };
      assignNumberedNodeNames(graph, [n]);
      return n.name;
    };
    for (const [id, name] of [
      ['a', 'Tile 4'],
      ['b', 'Tile 7'],
      ['c', 'Tile 7'],
      ['x', 'Other'],
    ] as const)
      graph.addNode({ ...makeRect(id), name });
    const read = vi.spyOn(yNodes.get('x')!, 'get');
    expect(next()).toBe('Tile 8');
    graph.removeNode('b');
    expect(next()).toBe('Tile 8');
    yNodes.get('c')!.set(SYS_NAME, 'Another 2');
    expect(next()).toBe('Tile 5');
    expect(read.mock.calls.filter(([key]) => key === SYS_NAME)).toHaveLength(0);
    read.mockRestore();
    ydoc.transact(() => {
      yNodes.get('a')!.set(SYS_NAME, 'Tile 9');
      expect(next()).toBe('Tile 10');
    });
    expect(next()).toBe('Tile 10');
    graph.destroy();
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
    const parentReads = read.mock.calls.filter(
      ([key]) => key === SYS_PARENT_ID,
    ).length;
    read.mockRestore();
    expect(graph.getChildIds('new-root')).toEqual(['new-child']);
    expect(parentReads).toBe(0);
  });

  it('wraps and unwraps existing layers without reading unrelated links', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('untouched'));
    graph.addNode(makeRect('a'));
    graph.addNode(makeRect('b'));
    const read = vi.spyOn(yNodes.get('untouched')!, 'get');
    graph.batchUpdate(() => {
      graph.addNode(makeFrame('wrapper'));
      graph.moveNode('b', 'wrapper');
      graph.moveNode('a', 'wrapper');
    });
    expect(graph.getChildIds('wrapper')).toEqual(['b', 'a']);
    graph.batchUpdate(() => {
      graph.moveNode('b', null);
      graph.moveNode('a', null);
      graph.removeNodeOnly('wrapper');
    });
    expect(graph.getNode('b')?.parentId).toBeNull();
    expect(
      read.mock.calls.filter(([key]) => key === SYS_PARENT_ID),
    ).toHaveLength(0);
    read.mockRestore();
  });

  it('cuts a cycle through both an inserted wrapper and an unchanged link', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    graph.addNode(makeFrame('b'));
    graph.addNode(makeFrame('c'), 'b');
    ydoc.transact(() => {
      yNodes.set('a', buildNodeYMap(makeFrame('a'), 'c', indexAfter(null)));
      yNodes.get('b')!.set(SYS_PARENT_ID, 'a');
    });
    expect(graph.getNode('a')?.parentId).toBeNull();
    expect(graph.getNode('b')?.parentId).toBe('a');
    expect(graph.getNode('c')?.parentId).toBe('b');
  });

  it('projects a cycle wholly inside an inserted subtree', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    ydoc.transact(() => {
      for (const [id, parent] of [
        ['c', 'b'],
        ['a', 'c'],
        ['b', 'a'],
      ] as const) {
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
      yNodes.set(
        'child',
        buildNodeYMap(makeRect('child'), 'malformed', indexAfter(null)),
      );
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

  it('appends roots in order without rescanning the scene or searching and sorting the growing sibling group', () => {
    const { graph, yNodes } = freshGraph();
    const ids = Array.from({ length: 128 }, (_, index) => `append-${index}`);
    const scans = vi.spyOn(yNodes, Symbol.iterator);
    const searches = vi.spyOn(Array.prototype, 'findIndex');
    const sorts = vi.spyOn(Array.prototype, 'sort');
    const isAppendedSiblingGroup = (group: unknown) =>
      Array.isArray(group) &&
      typeof group[0]?.id === 'string' &&
      group[0].id.startsWith('append-') &&
      typeof group[0].index === 'string';
    let work = { sceneScans: 0, siblingSearches: 0, siblingSorts: 0 };
    try {
      graph.batchUpdate(() => {
        for (const id of ids) graph.addNode(makeRect(id));
        work = {
          sceneScans: scans.mock.calls.length,
          siblingSearches: searches.mock.contexts.filter(isAppendedSiblingGroup)
            .length,
          siblingSorts: sorts.mock.contexts.filter(isAppendedSiblingGroup)
            .length,
        };
      });
    } finally {
      sorts.mockRestore();
      searches.mockRestore();
      scans.mockRestore();
    }
    expect(work).toEqual({
      sceneScans: 0,
      siblingSearches: 0,
      siblingSorts: 0,
    });
    expect(graph.getRootIds()).toEqual(ids);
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
