import { beforeEach, describe, expect, it, vi } from 'vitest';
import { uniformValue } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createFrameLockStore } from '@/features/editor/core/stores/frameLock';
import {
  setEscapeLock,
  setEnterLock,
  tryReleaseFrameLock,
  tryReleaseFrameLocks,
} from '@/features/editor/core/operations/locks';

function setup(rotation = 0) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation },
    }),
    id: 'frame',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 40, y: 40, width: 20, height: 20, rotation: 0 },
    }),
    id: 'inside',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 500, y: 500, width: 200, height: 200, rotation: 0 },
    }),
    id: 'outside',
  });
  return { graph, store: createFrameLockStore() };
}

let fixture: ReturnType<typeof setup>;
beforeEach(() => {
  fixture = setup();
});

describe('Layers parenting locks', () => {
  it.each(['inside', 'outside'])(
    'sets both lock directions regardless of %s node overlap',
    async (nodeId) => {
      const { graph, store } = fixture;
      expect(
        await setEscapeLock(
          { nodeId, parentId: 'frame' },
          graph,
          store.getState(),
        ),
      ).toEqual({ ok: true });
      expect(store.getState().isEscapeLocked(nodeId, 'frame')).toBe(true);
      expect(
        await setEnterLock(
          { nodeId, parentId: 'frame' },
          graph,
          store.getState(),
        ),
      ).toEqual({ ok: true });
      expect(store.getState().isEnterLocked(nodeId, 'frame')).toBe(true);
    },
  );

  it('keeps an escape lock while the cursor is inside, even for an outside node', async () => {
    const { graph, store } = fixture;
    await setEscapeLock(
      { nodeId: 'outside', parentId: 'frame' },
      graph,
      store.getState(),
    );
    tryReleaseFrameLock('outside', store.getState(), graph, { x: 50, y: 50 });
    expect(store.getState().isEscapeLocked('outside', 'frame')).toBe(true);
    tryReleaseFrameLock('outside', store.getState(), graph, { x: 101, y: 50 });
    expect(store.getState().isEscapeLocked('outside', 'frame')).toBe(false);
  });

  it('keeps an enter lock while the cursor is outside, even for an inside node', async () => {
    const { graph, store } = fixture;
    await setEnterLock(
      { nodeId: 'inside', parentId: 'frame' },
      graph,
      store.getState(),
    );
    tryReleaseFrameLock('inside', store.getState(), graph, { x: -1, y: 50 });
    expect(store.getState().isEnterLocked('inside', 'frame')).toBe(true);
    tryReleaseFrameLock('inside', store.getState(), graph, { x: 50, y: 50 });
    expect(store.getState().isEnterLocked('inside', 'frame')).toBe(false);
  });

  it.each(['escape', 'enter'] as const)(
    'terminal cleanup preserves an existing %s lock without a cursor',
    async (kind) => {
      const { graph, store } = fixture;
      const operation = kind === 'escape' ? setEscapeLock : setEnterLock;
      const nodeId = kind === 'escape' ? 'outside' : 'inside';
      await operation({ nodeId, parentId: 'frame' }, graph, store.getState());
      tryReleaseFrameLock(nodeId, store.getState(), graph);
      expect(store.getState().isLocked(nodeId, 'frame', kind)).toBe(true);
    },
  );

  it.each(['escape', 'enter'] as const)(
    'treats the frame boundary as inside for an %s lock',
    async (kind) => {
      const { graph, store } = fixture;
      const operation = kind === 'escape' ? setEscapeLock : setEnterLock;
      await operation(
        { nodeId: 'inside', parentId: 'frame' },
        graph,
        store.getState(),
      );
      tryReleaseFrameLock('inside', store.getState(), graph, { x: 100, y: 50 });
      expect(store.getState().isLocked('inside', 'frame', kind)).toBe(
        kind === 'escape',
      );
    },
  );

  it('uses the rotated frame body instead of its world bounding box', async () => {
    const { graph, store } = setup(45);
    await setEscapeLock(
      { nodeId: 'inside', parentId: 'frame' },
      graph,
      store.getState(),
    );
    tryReleaseFrameLock('inside', store.getState(), graph, { x: 50, y: -18 });
    expect(store.getState().isEscapeLocked('inside', 'frame')).toBe(true);
    tryReleaseFrameLock('inside', store.getState(), graph, { x: 5, y: 5 });
    expect(store.getState().isEscapeLocked('inside', 'frame')).toBe(false);
    await setEnterLock(
      { nodeId: 'outside', parentId: 'frame' },
      graph,
      store.getState(),
    );
    tryReleaseFrameLock('outside', store.getState(), graph, { x: 5, y: 5 });
    expect(store.getState().isEnterLocked('outside', 'frame')).toBe(true);
    tryReleaseFrameLock('outside', store.getState(), graph, { x: 50, y: -18 });
    expect(store.getState().isEnterLocked('outside', 'frame')).toBe(false);
  });

  it('uses rounded frame interiors and excludes their painted stroke and shadow', async () => {
    const { graph, store } = fixture;
    graph.updateComponent('frame', 'cornerRadius', {
      cornerRadius: uniformValue(20),
    });
    graph.insertCollectionItem('frame', 'strokes', {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: uniformValue(20),
      opacity: 1,
      position: 'outside',
      visible: true,
    });
    graph.insertCollectionItem('frame', 'effects', {
      type: 'dropShadow',
      visible: true,
      color: { r: 0, g: 0, b: 0, a: 1 },
      offset: { x: 20, y: 20 },
      radius: 30,
      spread: 10,
    });
    for (const pointer of [
      { x: 1, y: 1 },
      { x: 110, y: 50 },
    ]) {
      await setEscapeLock(
        { nodeId: 'inside', parentId: 'frame' },
        graph,
        store.getState(),
      );
      tryReleaseFrameLock('inside', store.getState(), graph, pointer);
      expect(store.getState().locks.size).toBe(0);
      await setEnterLock(
        { nodeId: 'inside', parentId: 'frame' },
        graph,
        store.getState(),
      );
      tryReleaseFrameLock('inside', store.getState(), graph, pointer);
      expect(store.getState().isEnterLocked('inside', 'frame')).toBe(true);
    }
    tryReleaseFrameLock('inside', store.getState(), graph, { x: 50, y: 50 });
    expect(store.getState().locks.size).toBe(0);
  });

  it.each(['inside', 'frame'])(
    'cleans up a missing %s without a cursor',
    async (removedId) => {
      const { graph, store } = fixture;
      await setEscapeLock(
        { nodeId: 'inside', parentId: 'frame' },
        graph,
        store.getState(),
      );
      graph.removeNode(removedId);
      tryReleaseFrameLock('inside', store.getState(), graph);
      expect(store.getState().isEscapeLocked('inside', 'frame')).toBe(false);
    },
  );

  it('does nothing without a lock', () => {
    const { graph, store } = fixture;
    tryReleaseFrameLock('inside', store.getState(), graph, { x: 50, y: 50 });
    expect(store.getState().locks.size).toBe(0);
  });
});

describe('batch cursor lock release', () => {
  it('releases a large shared-frame batch with one notification and bounded shared-frame reads', () => {
    const { graph, store } = fixture;
    const nodeIds = Array.from(
      { length: 2048 },
      (_, index) => `batch-${index}`,
    );
    for (const id of nodeIds) graph.addNode({ ...createNode('rect'), id });
    store.setState({
      locks: new Map(
        nodeIds.map((id) => [
          id,
          { frameId: 'frame', kind: 'escape' as const },
        ]),
      ),
    });
    const getNode = vi.spyOn(graph, 'getNode');
    const notifications = vi.fn();
    const unsubscribe = store.subscribe(notifications);
    try {
      tryReleaseFrameLocks(nodeIds, store.getState(), graph, { x: 101, y: 50 });
      expect(store.getState().locks.size).toBe(0);
      expect(notifications).toHaveBeenCalledTimes(1);
      // The single affine lookup also reads the frame; reads must stay bounded
      // independently of the number of nodes sharing it.
      expect(
        getNode.mock.calls.filter(([id]) => id === 'frame').length,
      ).toBeLessThan(5);
    } finally {
      unsubscribe();
      getNode.mockRestore();
    }
  });

  it('releases only eligible locks across mixed frames and directions', () => {
    const { graph, store } = fixture;
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'other-frame',
    });
    store.getState().setLock('inside', 'frame', 'enter');
    store.getState().setLock('outside', 'other-frame', 'enter');
    store.getState().setLock('deleted', 'frame', 'escape');
    tryReleaseFrameLocks(
      ['inside', 'outside', 'deleted', 'unlocked'],
      store.getState(),
      graph,
      { x: 50, y: 50 },
    );
    expect([...store.getState().locks]).toEqual([
      ['outside', { frameId: 'other-frame', kind: 'enter' }],
    ]);
  });

  it('terminal batch cleanup removes missing IDs while preserving valid locks', () => {
    const { graph, store } = fixture;
    store.getState().setLock('inside', 'frame', 'enter');
    store.getState().setLock('outside', 'deleted-frame', 'escape');
    store.getState().setLock('deleted', 'frame', 'enter');
    tryReleaseFrameLocks(
      ['inside', 'outside', 'deleted'],
      store.getState(),
      graph,
    );
    expect([...store.getState().locks]).toEqual([
      ['inside', { frameId: 'frame', kind: 'enter' }],
    ]);
  });
});
