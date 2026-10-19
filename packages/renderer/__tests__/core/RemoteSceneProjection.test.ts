import { getParentWorldOffset, getWorldTransform } from '@repo/engine/geometry';
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type {
  GesturePresence,
  PresenceProvider,
  RemoteCollaborator,
} from '../../src/core/PresenceProvider';
import { RemoteSceneProjection } from '../../src/core/RemoteSceneProjection';
import { createAuthoredLocalScenePublisher } from '../../src/core/AuthoredLocalScenePublisher';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { drawnScene } from '../../src/rendering/helpers/presenceSceneGraph';
import {
  WorldTransformCache,
  getNodeWorldCorners,
} from '@repo/engine/geometry';

function fixture() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 10, y: 20, width: 40, height: 30 },
    }),
    id: 'node',
  });
  const scene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  let peers: readonly RemoteCollaborator[] = [];
  let local: GesturePresence | null = null;
  const presence: PresenceProvider = {
    getRemoteCollaborators: () => peers,
    getLocalPresence: () => local,
    setLocalPresence: (next) => {
      local = next;
      for (const cb of listeners) cb();
    },
    getRemotePresences: () => new Map(),
    subscribe: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
  const invalidate = vi.fn();
  const projection = new RemoteSceneProjection(
    {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      subscribe: () => () => {},
    },
    presence,
    scene,
    invalidate,
  );
  const peer = (x: number, id = 'remote'): RemoteCollaborator => ({
    id,
    connectionId: id,
    viewId: id,
    userId: id,
    name: id,
    color: 0xff00ffff,
    pageId: 'page',
    cursor: null,
    selectedNodeIds: ['node'],
    gesture: {
      gestureId: id,
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          {
            transform: {
              ...graph.getNode('node')!.components.transform,
              x,
              y: 20,
            },
          },
        ],
      ]),
    },
  });
  return {
    graph,
    scene,
    presence,
    projection,
    peer,
    invalidate,
    update(next: readonly RemoteCollaborator[]) {
      peers = next;
      for (const cb of listeners) cb();
    },
  };
}

describe('RemoteSceneProjection', () => {
  it('projects authored transforms into the body and pointing view without document writes; removes expired peers', () => {
    const f = fixture();
    const version = f.graph.getVersion();
    f.update([f.peer(120)]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(120);
    expect(f.graph.getNode('node')!.components.transform.x).toBe(10);
    expect(f.graph.getVersion()).toBe(version);
    const visible = effectiveSceneGraph(f.graph, f.scene);
    const pointing = drawnScene(
      f.graph,
      new WorldTransformCache(),
      null,
      f.scene,
    );
    expect(getNodeWorldCorners(pointing.graph, 'node')).toEqual(
      getNodeWorldCorners(visible, 'node'),
    );
    f.update([]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
    expect(f.invalidate).toHaveBeenLastCalledWith(['node']);
    f.projection.dispose();
    f.update([f.peer(300)]);
    expect(f.scene.isEmpty()).toBe(true);
  });

  it.each([
    'resize',
    'rotate',
    'scale',
    'creation',
    'local-transform',
  ] as const)(
    'decodes %s identically to commit under a rotated parent',
    (kind) => {
      const f = fixture();
      const parent = createTestNode('frame', {
        transform: { x: 100, y: 200, width: 250, height: 180, rotation: 35 },
      });
      f.graph.addNode(parent);
      f.graph.moveNode('node', parent.id);
      const original = f.graph.getNode('node')!.components.transform;
      const target = {
        ...original,
        x: 40,
        y: 50,
        width: 80,
        height: 55,
        rotation: 20,
      };
      const offset = getParentWorldOffset(f.graph, parent.id);
      const world = getWorldTransform(f.graph, 'node');
      const transport =
        kind === 'creation' || kind === 'local-transform'
          ? target
          : {
              ...target,
              x: target.x + offset.x,
              y: target.y + offset.y,
              rotation: world.rotation - original.rotation + target.rotation,
            };
      f.update([
        {
          ...f.peer(10),
          gesture: {
            gestureId: 'box',
            kind,
            nodeIds: ['node'],
            overrides: new Map([['node', { transform: transport }]]),
          },
        },
      ]);
      const preview = getNodeWorldCorners(
        effectiveSceneGraph(f.graph, f.scene),
        'node',
      );
      expect(f.graph.getNode('node')!.components.transform).toEqual(original);
      f.update([]);
      f.graph.updateComponent('node', 'transform', target);
      const committed = getNodeWorldCorners(f.graph, 'node')!;
      preview!.forEach((point, index) => {
        expect(point.x).toBeCloseTo(committed[index]!.x, 8);
        expect(point.y).toBeCloseTo(committed[index]!.y, 8);
      });
      f.projection.dispose();
    },
  );

  it('keeps reparent-only remote bodies and pointing candidates on the same hierarchy', () => {
    const f = fixture();
    const parent = createTestNode('frame', {
      transform: { x: 500, y: 600, width: 200, height: 200 },
    });
    f.graph.addNode(parent);
    f.update([
      {
        ...f.peer(10),
        gesture: undefined,
        scenePreview: {
          previewId: 'reparent',
          overrides: new Map(),
          ghosts: [],
          hiddenNodeIds: [],
          reparents: [{ nodeId: 'node', parentId: parent.id }],
          reorders: [],
        },
      },
    ]);
    const visible = effectiveSceneGraph(f.graph, f.scene);
    const pointing = drawnScene(
      f.graph,
      new WorldTransformCache(),
      null,
      f.scene,
    );
    expect(getNodeWorldCorners(pointing.graph, 'node')).toEqual(
      getNodeWorldCorners(visible, 'node'),
    );
    expect(pointing.graph.getNode('node')!.parentId).toBe(parent.id);
    expect(
      pointing.unindexed!({ x: 511, y: 621, width: 1, height: 1 }),
    ).toContain('node');
    f.projection.dispose();
  });

  it('uses provider ordering for competing peers and keeps local gestures and owned previews responsive', () => {
    const f = fixture();
    f.update([f.peer(120, 'a'), f.peer(240, 'b')]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(240);
    f.presence.setLocalPresence(f.peer(400).gesture!);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
    f.presence.setLocalPresence(null);
    const local = f.scene.forOwner('authored');
    local.overrideNode('node', { transform: { x: 500 } });
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(500);
    local.clear();
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(240);
    f.projection.dispose();
  });

  it('moves an authored duplicate ghost through consecutive world frames while the original stays canonical', () => {
    const f = fixture();
    const ghost = { ...f.graph.getNode('node')!, id: 'ghost' };
    const version = f.graph.getVersion();
    const update = (x: number) =>
      f.update([
        {
          ...f.peer(x),
          gesture: {
            gestureId: 'copy',
            kind: 'drag',
            nodeIds: ['ghost'],
            overrides: new Map([
              ['ghost', { transform: { ...ghost.components.transform, x } }],
            ]),
          },
          scenePreview: {
            previewId: 'copy',
            overrides: new Map(),
            ghosts: [{ node: ghost, parentId: null }],
            hiddenNodeIds: [],
            reparents: [],
            reorders: [],
          },
        },
      ]);
    for (const x of [150, 220]) {
      update(x);
      expect(f.scene.getEffectiveNode('ghost')!.components.transform.x).toBe(x);
      expect(
        f.scene.getEffectiveNode('ghost')!.components.appearance.locked,
      ).toBe(true);
      expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
      expect(f.graph.getNode('ghost')).toBeUndefined();
      expect(f.graph.getVersion()).toBe(version);
    }
    f.update([]);
    expect(f.scene.getEffectiveNode('ghost')).toBeUndefined();
    f.projection.dispose();
  });

  it('projects authored ghost hierarchy decoratively and releases it when awareness disappears', () => {
    const f = fixture();
    const ghost = { ...createTestNode('rect'), id: 'ghost' };
    f.update([
      {
        ...f.peer(100),
        gesture: undefined,
        scenePreview: {
          previewId: 'copy',
          overrides: new Map(),
          ghosts: [{ node: ghost, parentId: null }],
          hiddenNodeIds: [],
          reparents: [],
          reorders: [],
        },
      },
    ]);
    expect(
      f.scene.getEffectiveNode('ghost')!.components.appearance.locked,
    ).toBe(true);
    expect(f.graph.getNode('ghost')).toBeUndefined();
    expect(
      drawnScene(
        f.graph,
        new WorldTransformCache(),
        null,
        f.scene,
      ).graph.getNode('ghost'),
    ).toBeUndefined();
    f.update([]);
    expect(f.scene.getEffectiveNode('ghost')).toBeUndefined();
    f.projection.dispose();
  });
});

describe('authored LocalScene publisher', () => {
  it('only broadcasts the explicitly wrapped owner, retains immutable frames, and clears ownership safely', () => {
    const f = fixture();
    const publish = vi.fn();
    f.presence.publishLocalScenePreview = publish;
    f.scene
      .forOwner('plugin')
      .overrideNode('node', { transform: { x: 77, width: 999 } });
    expect(publish).not.toHaveBeenCalled();
    const adapter = createAuthoredLocalScenePublisher(f.presence, 'preview');
    const authored = adapter.wrap(f.scene.forOwner('authored'));
    authored.overrideNode('node', { transform: { x: 88 } });
    const first = publish.mock.calls[0]![0];
    authored.overrideNode('node', { transform: { x: 99 } });
    expect(first.overrides.get('node').transform.x).toBe(88);
    expect(first.overrides.get('node').transform.width).toBeUndefined();
    expect(publish.mock.calls[1]![0].overrides.get('node').transform.x).toBe(
      99,
    );
    authored.clear();
    expect(publish).toHaveBeenLastCalledWith(null);
    f.projection.dispose();
  });
});

it('remote authored geometry wins over a background geometry owner in either write order', () => {
  for (const backgroundFirst of [true, false]) {
    const f = fixture();
    const background = f.scene.forOwner('geometry', {
      role: 'derived-background',
    });
    if (backgroundFirst)
      background.replaceOverride('node', { transform: { x: 7, width: 333 } });
    f.update([f.peer(120)]);
    if (!backgroundFirst)
      background.replaceOverride('node', { transform: { x: 7, width: 333 } });
    f.update([f.peer(120)]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(120);
    f.update([]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(7);
    f.projection.dispose();
  }
});
