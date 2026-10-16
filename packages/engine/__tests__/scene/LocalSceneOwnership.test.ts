import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';
import { LocalScene } from '../../src/scene/LocalScene';

describe('LocalScene ownership', () => {
  it('declines a replaced effective parent reader without invoking its getter', () => {
    const graph = createStandaloneSceneGraph();
    const scene = new LocalScene(graph);
    let reads = 0;
    try {
      expect(LocalScene.readNativeEmptyBase(scene, graph)).toBe(true);
      Object.defineProperty(scene, 'getEffectiveParentId', {
        get() {
          reads++;
          throw new Error('unexpected parent reader lookup');
        },
      });
      expect(LocalScene.readNativeEmptyBase(scene, graph)).toBe(false);
      expect(reads).toBe(0);
    } finally {
      scene.clearAll();
      graph.destroy();
    }
  });

  it('isolates every projection kind and lets an owner clear only itself', () => {
    const graph = createStandaloneSceneGraph();
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(frame);

    const scene = new LocalScene(graph);
    const ownerA = scene.forOwner(Symbol('a'));
    const ownerB = scene.forOwner(Symbol('b'));
    const ghostA = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ghostB = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });

    ownerA.batch(() => {
      ownerA.addGhost(ghostA, null, 'a');
      ownerA.overrideNode(first.id, { transform: { x: 10 } });
      ownerA.reparent(second.id, frame.id);
      ownerA.setHidden(frame.id, true);
    });
    ownerB.batch(() => {
      ownerB.addGhost(ghostB, null, 'b');
      ownerB.overrideNode(first.id, { transform: { y: 20 } });
      ownerB.reorder(second.id, 'z');
    });

    expect(
      scene.getEffectiveNode(first.id)?.components.transform,
    ).toMatchObject({ x: 10, y: 20 });
    expect(
      scene.getEffectiveNodeExcluding(first.id, ownerA.owner)?.components
        .transform.x,
    ).toBe(0);
    expect(
      scene.getEffectiveNodeExcluding(first.id, ownerB.owner)?.components
        .transform.y,
    ).toBe(0);
    expect(scene.getEffectiveNode(frame.id)).toBeUndefined();
    expect(
      scene.getEffectiveNodeExcluding(frame.id, ownerA.owner),
    ).toBeDefined();

    ownerA.clear();
    expect(
      scene.getEffectiveNode(first.id)?.components.transform,
    ).toMatchObject({ x: 0, y: 20 });
    expect(scene.getEffectiveNode(ghostA.id)).toBeUndefined();
    expect(scene.getEffectiveNode(ghostB.id)).toBeDefined();
    expect(scene.getEffectiveParent(second.id)).toBeNull();
  });

  it('emits one revisioned owner change for a batch and root release', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const ownerId = Symbol('projection');
    const owner = scene.forOwner(ownerId);
    const listener = vi.fn();
    scene.subscribe(listener);

    owner.batch(() => {
      owner.overrideNode(node.id, { transform: { x: 5 } });
      owner.setHidden(node.id, true);
    });

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenLastCalledWith({
      revision: 1,
      owner: ownerId,
      kind: 'batch',
      affectedIds: [node.id],
    });

    scene.releaseOwner(ownerId);
    expect(listener).toHaveBeenLastCalledWith({
      revision: 2,
      owner: ownerId,
      kind: 'release',
      affectedIds: [node.id],
    });
  });

  it('invalidates an owned capability after root release', () => {
    const scene = new LocalScene(createStandaloneSceneGraph());
    const ownerId = Symbol('released');
    const owner = scene.forOwner(ownerId);
    scene.releaseOwner(ownerId);

    expect(() =>
      owner.addGhost(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        null,
      ),
    ).toThrowError(/released/i);
  });

  it('allows cleanup after an owned capability was already released', () => {
    const scene = new LocalScene(createStandaloneSceneGraph());
    const ownerId = Symbol('released');
    const owner = scene.forOwner(ownerId);

    owner.clear();

    expect(() => owner.clear()).not.toThrow();

    const replacement = scene.forOwner(ownerId);
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    replacement.addGhost(ghost, null);
    owner.clear();

    expect(scene.getEffectiveNode(ghost.id)).toBeDefined();
  });
});

it('preserves owner precedence and excludes only the addressed owner', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect');
  graph.addNode(node);
  const scene = new LocalScene(graph);
  const first = scene.forOwner(Symbol('first'));
  const second = scene.forOwner(Symbol('second'));
  first.overrideNode(node.id, { transform: { x: 10 } });
  second.overrideNode(node.id, { transform: { x: 20 } });

  expect(scene.getEffectiveNode(node.id)?.components.transform.x).toBe(20);
  expect(
    scene.getEffectiveNodeExcluding(node.id, first.owner)?.components.transform
      .x,
  ).toBe(20);
  expect(
    scene.getEffectiveNodeExcluding(node.id, second.owner)?.components.transform
      .x,
  ).toBe(10);
  second.clear();
  expect(scene.getEffectiveNode(node.id)?.components.transform.x).toBe(10);
});

it('snapshots deduplicated IDs before later owner mutations', () => {
  const graph = createStandaloneSceneGraph();
  const firstNode = createNode('rect');
  const secondNode = createNode('rect');
  graph.addNode(firstNode);
  graph.addNode(secondNode);
  const scene = new LocalScene(graph);
  const first = scene.forOwner(Symbol('first'));
  const second = scene.forOwner(Symbol('second'));
  first.overrideNode(firstNode.id, { transform: { x: 10 } });
  second.overrideNode(firstNode.id, { transform: { y: 20 } });
  second.overrideNode(secondNode.id, { transform: { x: 30 } });
  const idsBeforeClear = scene.overriddenIds();

  first.clear();
  second.clear();
  expect([...idsBeforeClear]).toEqual([firstNode.id, secondNode.id]);
  expect([...scene.overriddenIds()]).toEqual([]);
});

it('keeps indexed children current through nested scopes and pending owner batches', () => {
  const graph = createStandaloneSceneGraph();
  const left = createNode('frame');
  const right = createNode('frame');
  graph.addNode(left);
  graph.addNode(right);
  const scene = new LocalScene(graph);
  const owner = scene.forOwner('preview');
  const ghost = createNode('rect');
  owner.addGhost(ghost, left.id);
  const children = (parent: string) =>
    scene.getEffectiveChildEntries(parent).map((entry) => entry.id);
  try {
    LocalScene.withIndexedChildren(scene, () => {
      expect(children(left.id)).toEqual([ghost.id]);
      owner.batch(() => {
        LocalScene.withIndexedChildren(scene, () => {
          owner.reparent(ghost.id, right.id);
          expect(children(right.id)).toEqual([ghost.id]);
        });
        expect(children(left.id)).toEqual([]);
        expect(children(right.id)).toEqual([ghost.id]);
        owner.remove(ghost.id);
        expect(children(right.id)).toEqual([]);
      });
    });
    owner.addGhost(ghost, left.id);
    expect(children(left.id)).toEqual([ghost.id]);
  } finally {
    scene.clearAll();
    graph.destroy();
  }
});

it('includes an inserted ghost during a reentrant id read that interrupts publication', () => {
  const graph = createStandaloneSceneGraph();
  const scene = new LocalScene(graph);
  const owner = scene.forOwner('preview');
  const seed = createNode('rect');
  seed.id = 'seed';
  owner.addGhost(seed, null, 'a1');
  const ghost = createNode('rect');
  const failure = new Error('interrupted ghost publication');
  const children = () =>
    scene
      .getEffectiveChildEntries(null)
      .map((entry) => entry.id)
      .sort();
  let duringInsertion: string[] = [];
  Object.defineProperty(ghost, 'id', {
    enumerable: true,
    get() {
      if (scene.getNode('added') !== undefined) {
        duringInsertion = children();
        throw failure;
      }
      return 'added';
    },
  });
  try {
    expect(() =>
      LocalScene.withIndexedChildren(scene, () => {
        expect(children()).toEqual(['seed']);
        owner.addGhost(ghost, null, 'a0');
      }),
    ).toThrow(failure);
    expect(duringInsertion).toEqual(['added', 'seed']);
    expect(children()).toEqual(['added', 'seed']);
  } finally {
    scene.clearAll();
    graph.destroy();
  }
});
