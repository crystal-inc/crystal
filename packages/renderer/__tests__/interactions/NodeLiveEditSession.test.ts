import { describe, expect, it, vi } from 'vitest';

import { LocalScene, type SceneGraphLike } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
  createTestNode,
} from '@repo/engine/testing';
import {
  concatAffine,
  mapAffinePoint,
  transformAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type {
  GesturePresence,
  KeyedPresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  resolveEffectiveWorldAffine,
} from '../../src/core/effectiveTransform';
import { getActiveAuthoredEditProjection } from '../../src/core/AuthoredEditProjection';
import { NodeLiveEditSession } from '../../src/interactions/NodeLiveEditSession';
import type { CanvasStateProvider } from '../../src/types';

class FakePresence implements PresenceProvider {
  private local: GesturePresence | null = null;

  getLocalPresence(): GesturePresence | null {
    return this.local;
  }
  setLocalPresence(next: GesturePresence | null): void {
    this.local = next;
  }
  getRemotePresences(): ReadonlyMap<number, GesturePresence> {
    return new Map();
  }
  subscribe(): () => void {
    return () => undefined;
  }
  setLocalKey(): void {}
  setSharedKey(): void {}
  getKeyedPresences(): ReadonlyMap<string, KeyedPresence> {
    return new Map();
  }
  subscribeKeyed(): () => void {
    return () => undefined;
  }
}

function setup(commit?: CanvasStateProvider['commit']) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('rect'), id: 'rect' });
  const localScene = new LocalScene(graph);
  const presence = new FakePresence();
  const state = {
    isEditable: () => true,
    getGraph: () => graph,
    commit:
      commit ??
      vi.fn(async (_label: string, action: (scene: typeof graph) => void) =>
        action(graph),
      ),
  } as unknown as CanvasStateProvider;
  return { graph, localScene, presence, state };
}

describe('NodeLiveEditSession', () => {
  it('publishes one coherent presence frame for multiple nodes', () => {
    const { localScene, presence, state } = setup();
    const publish = vi.spyOn(presence, 'setLocalPresence');
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('batch-preview')),
      overlay: 'presence',
      gestureId: 'batch-preview',
      kind: 'drag',
    });

    session.begin();
    session.previewPresenceFrame({
      nodeIds: ['rect-a', 'rect-b'],
      overrides: new Map([
        [
          'rect-a',
          { transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 } },
        ],
        [
          'rect-b',
          { transform: { x: 30, y: 40, width: 100, height: 100, rotation: 0 } },
        ],
      ]),
      transformSpace: 'world',
    });

    expect(publish).toHaveBeenCalledOnce();
    expect(presence.getLocalPresence()?.nodeIds).toEqual(['rect-a', 'rect-b']);
    expect(
      presence.getLocalPresence()?.overrides.get('rect-a')?.transform,
    ).toMatchObject({
      x: 10,
      y: 20,
    });
    expect(
      presence.getLocalPresence()?.overrides.get('rect-b')?.transform,
    ).toMatchObject({
      x: 30,
      y: 40,
    });

    session.cancel();
  });

  it('replaces a coherent frame so omitted nodes cannot keep stale overrides', () => {
    const { localScene, presence, state } = setup();
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('shrinking-batch')),
      overlay: 'presence',
      gestureId: 'shrinking-batch',
      kind: 'drag',
    });
    const transform = (x: number) => ({
      x,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
    });

    session.begin();
    session.previewPresenceFrame({
      nodeIds: ['rect-a', 'rect-b'],
      overrides: new Map([
        ['rect-a', { transform: transform(10) }],
        ['rect-b', { transform: transform(20) }],
      ]),
      transformSpace: 'world',
    });
    const firstFrame = presence.getLocalPresence();
    session.previewPresenceFrame({
      nodeIds: ['rect-a'],
      overrides: new Map([['rect-a', { transform: transform(30) }]]),
      transformSpace: 'world',
    });

    expect(presence.getLocalPresence()?.nodeIds).toEqual(['rect-a']);
    expect(presence.getLocalPresence()?.overrides.has('rect-b')).toBe(false);
    expect(
      presence.getLocalPresence()?.overrides.get('rect-a')?.transform?.x,
    ).toBe(30);
    expect(firstFrame?.nodeIds).toEqual(['rect-a', 'rect-b']);
    expect(firstFrame?.overrides.get('rect-a')?.transform?.x).toBe(10);
    expect(firstFrame?.overrides.get('rect-b')?.transform?.x).toBe(20);
    session.cancel();
    expect(firstFrame?.overrides.get('rect-a')?.transform?.x).toBe(10);
  });

  it('rejects a frame atomically before publishing any partial preview', async () => {
    const { localScene, presence, state } = setup();
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('invalid-batch')),
      overlay: 'presence',
      kind: 'drag',
    });
    session.begin();

    expect(() =>
      session.previewPresenceFrame({
        nodeIds: ['valid', 'invalid'],
        overrides: new Map([
          [
            'valid',
            {
              transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
            },
          ],
          [
            'invalid',
            {
              transform: { x: 30, y: 40, width: 100, height: 100, rotation: 0 },
            },
          ],
        ]),
        transformSpace: 'local',
      }),
    ).toThrow(/transform space/i);
    expect(presence.getLocalPresence()).toBeNull();

    const finalize = vi.fn();
    await session.commit('Rejected batch', finalize);
    expect(finalize).not.toHaveBeenCalled();
    expect(state.commit).not.toHaveBeenCalled();
  });

  it('publishes an authored edit independently of its LocalScene render backend', () => {
    const { localScene, presence, state } = setup();
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('authored-local-scene')),
      overlay: 'localScene',
      publishAuthoredEdit: true,
      gestureId: 'authored-local-scene',
      kind: 'drag',
    });

    session.begin(['rect']);
    session.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        appearance: {
          opacity: 0.25,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    });

    expect(presence.getLocalPresence()).toBeNull();
    expect(getActiveAuthoredEditProjection(presence)).toMatchObject({
      gestureId: 'authored-local-scene',
      nodeIds: ['rect'],
    });
    expect(
      getActiveAuthoredEditProjection(presence)?.overrides.get('rect')
        ?.appearance?.opacity,
    ).toBe(0.25);

    session.cancel();
    expect(getActiveAuthoredEditProjection(presence)).toBeNull();
  });

  it('previews through an owned local scene and runs the explicit finalize once', async () => {
    const { graph, localScene, presence, state } = setup();
    const owner = localScene.forOwner(Symbol('opacity'));
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: owner,
    });

    session.begin();
    session.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        appearance: {
          opacity: 0.25,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    });

    expect(getActiveAuthoredEditProjection(presence)).toBeNull();
    expect(graph.getNode('rect')?.components.appearance.opacity).toBe(1);
    expect(
      localScene.getEffectiveNode('rect')?.components.appearance.opacity,
    ).toBe(0.25);
    const finalize = vi.fn((scene: SceneGraphLike) => {
      scene.updateComponent('rect', 'appearance', { opacity: 0.25 });
    });
    await session.commit('Opacity', finalize);
    expect(finalize).toHaveBeenCalledOnce();
    expect(graph.getNode('rect')?.components.appearance.opacity).toBe(0.25);
    expect(localScene.isOverridden('rect')).toBe(false);
    expect(() => owner.setHidden('rect', true)).toThrowError(
      'OwnedLocalScene capability was released',
    );
  });

  it('releases both overlay channels when the logical action rejects', async () => {
    const { localScene, presence, state } = setup(async () => {
      throw new Error('commit failed');
    });
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('move')),
      overlay: 'presence',
      gestureId: 'move',
    });
    session.begin();
    session.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
      },
    });

    await expect(session.commit('Move', () => undefined)).rejects.toThrow(
      'commit failed',
    );
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('does not clear a newer presence projection when an older commit finishes', async () => {
    let finishOld!: () => void;
    const { graph, localScene, presence, state } = setup();
    state.commit = vi.fn(async (_label, action) => {
      action(graph, createTestSceneGraphsByPage(graph));
      await new Promise<void>((resolve) => {
        finishOld = resolve;
      });
    });
    const oldSession = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('old')),
      overlay: 'presence',
      gestureId: 'old',
    });
    oldSession.begin();
    oldSession.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
      },
    });
    const pending = oldSession.commit('Old', () => undefined);

    const nextSession = new NodeLiveEditSession({
      presence,
      state: {
        ...state,
        commit: async (_label, action) =>
          action(graph, createTestSceneGraphsByPage(graph)),
      } as CanvasStateProvider,
      localScene: localScene.forOwner(Symbol('next')),
      overlay: 'presence',
      gestureId: 'next',
    });
    nextSession.begin();
    nextSession.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
      },
    });
    finishOld();
    await pending;

    expect(presence.getLocalPresence()?.gestureId).toBe('next');
    expect(getActiveAuthoredEditProjection(presence)?.gestureId).toBe('next');
    nextSession.cancel();
    expect(getActiveAuthoredEditProjection(presence)).toBeNull();
  });

  it('seeds and clears an empty presence frame for a grabbed transform', () => {
    const { localScene, presence, state } = setup();
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('seed')),
      overlay: 'presence',
      gestureId: 'seed',
      kind: 'resize',
    });

    session.begin(['rect']);
    expect(presence.getLocalPresence()).toMatchObject({
      gestureId: 'seed',
      kind: 'resize',
      nodeIds: ['rect'],
    });
    session.cancel();
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('previews and commits the exact parent-local transform under an affine parent', async () => {
    const { graph, localScene, presence, state } = setup();
    graph.addNode({
      ...createTestNode('frame', {
        transform: {
          x: 240,
          y: -75,
          width: 400,
          height: 300,
          rotation: 31,
          skew: -18,
          flipHorizontal: true,
        },
      }),
      id: 'parent',
    });
    graph.moveNode('rect', 'parent');
    const target = {
      x: 43,
      y: -22,
      width: 137,
      height: 68,
      rotation: 47,
      skew: 13,
      flipHorizontal: true,
    };
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('local-transform')),
      overlay: 'presence',
      gestureId: 'panel',
      kind: 'local-transform',
    });

    session.begin(['rect']);
    session.preview({
      kind: 'node',
      id: 'rect',
      patch: { transform: target },
      transformSpace: 'local',
    });

    expect(presence.getLocalPresence()).toMatchObject({
      gestureId: 'panel',
      kind: 'local-transform',
      nodeIds: ['rect'],
    });
    const frame = createEffectiveTransformFrame(presence.getLocalPresence());
    const effectiveWorld = resolveEffectiveWorldAffine(
      graph,
      new WorldTransformCache(),
      'rect',
      frame,
    );
    expect(effectiveWorld).toEqual(
      concatAffine(
        transformAffine(graph.getNode('parent')!.components.transform),
        transformAffine(target),
      ),
    );
    const expectedCorners = [
      { x: 0, y: 0 },
      { x: target.width, y: 0 },
      { x: target.width, y: target.height },
      { x: 0, y: target.height },
    ].map((point) => mapAffinePoint(effectiveWorld, point));
    expect(
      getEffectiveWorldCorners(
        graph,
        new WorldTransformCache(),
        presence,
        'rect',
        frame,
      ),
    ).toEqual(expectedCorners);

    await session.commit('Panel transform', (scene) => {
      scene.updateComponent('rect', 'transform', target);
    });

    expect(graph.getNode('rect')?.components.transform).toEqual(target);
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('rejects conflicting transform spaces before publishing or committing', async () => {
    const { graph, localScene, presence, state } = setup();
    const original = graph.getNode('rect')!.components.transform;
    const localSession = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('local')),
      overlay: 'presence',
      kind: 'local-transform',
    });
    localSession.begin();

    expect(() =>
      localSession.preview({
        kind: 'node',
        id: 'rect',
        patch: { transform: { ...original, x: 99 } },
        transformSpace: 'world',
      }),
    ).toThrow(/transform space/i);
    expect(presence.getLocalPresence()).toBeNull();
    const localFinalize = vi.fn();
    await localSession.commit('Rejected local transform', localFinalize);
    expect(localFinalize).not.toHaveBeenCalled();
    expect(graph.getNode('rect')?.components.transform).toEqual(original);
    expect(state.commit).not.toHaveBeenCalled();

    const worldSession = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('world')),
      overlay: 'presence',
      kind: 'drag',
    });
    worldSession.begin();
    expect(() =>
      worldSession.preview({
        kind: 'node',
        id: 'rect',
        patch: { transform: { ...original, x: 99 } },
        transformSpace: 'local',
      }),
    ).toThrow(/transform space/i);
    expect(presence.getLocalPresence()).toBeNull();
    worldSession.cancel();
  });

  it('rejects an omitted transform space in a local-transform session before publication or commit', async () => {
    const { graph, localScene, presence, state } = setup();
    const original = graph.getNode('rect')!.components.transform;
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('local-omitted-space')),
      overlay: 'presence',
      kind: 'local-transform',
    });
    session.begin();

    expect(() =>
      session.preview({
        kind: 'node',
        id: 'rect',
        patch: { transform: { ...original, x: 99 } },
      }),
    ).toThrow(/transform space/i);

    expect(presence.getLocalPresence()).toBeNull();
    expect(localScene.isOverridden('rect')).toBe(false);
    const finalize = vi.fn();
    await session.commit('Rejected omitted transform space', finalize);
    expect(finalize).not.toHaveBeenCalled();
    expect(graph.getNode('rect')?.components.transform).toEqual(original);
    expect(state.commit).not.toHaveBeenCalled();
  });
});

it('drops the gesture preview and never commits when edit is revoked before pointer release', async () => {
  const { graph, localScene, presence, state } = setup();
  const session = new NodeLiveEditSession({
    state,
    presence,
    localScene: localScene.forOwner(Symbol('revoked')),
  });
  session.begin(['rect']);
  session.preview({
    kind: 'node',
    id: 'rect',
    patch: {
      transform: { ...graph.getNode('rect')!.components.transform, x: 70 },
    },
  });
  state.isEditable = () => false;
  await expect(
    session.commit('Denied drag', (scene) =>
      scene.updateComponent('rect', 'transform', { x: 70 }),
    ),
  ).rejects.toThrow();
  expect(state.commit).not.toHaveBeenCalled();
  expect(graph.getNode('rect')?.components.transform.x).toBe(0);
  expect(localScene.isOverridden('rect')).toBe(false);
});

it('scopes only the actual authored commit and ends its scope before releasing preview', async () => {
  const f = setup();
  const events: string[] = [];
  const presence: PresenceProvider = f.presence;
  presence.beginAuthoredCommit = (id) => {
    events.push(`begin:${id}`);
    return () => {
      expect(presence.getLocalPresence()?.gestureId).toBe('causal');
      events.push('end');
    };
  };
  const session = new NodeLiveEditSession({
    presence,
    state: f.state,
    localScene: f.localScene.forOwner('causal'),
    overlay: 'presence',
    gestureId: 'causal',
  });
  session.begin(['rect']);
  session.preview({
    kind: 'node',
    id: 'rect',
    patch: {
      transform: { ...f.graph.getNode('rect')!.components.transform, x: 20 },
    },
  });
  expect(events).toEqual([]);
  await session.commit('Move', () => events.push('apply'));
  expect(events).toEqual(['begin:causal', 'apply', 'end']);
  expect(presence.getLocalPresence()).toBeNull();
});

describe('complete presence preview frames', () => {
  it('publishes a complete frame without expanding its members and preserves old snapshots on replacement/cancel', () => {
    const { localScene, presence, state } = setup();
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('complete-frame')),
      overlay: 'presence',
      gestureId: 'complete-frame',
      kind: 'drag',
    });
    session.begin();
    const transform = { x: 10, y: 20, width: 100, height: 100, rotation: 0 };
    const overrides = new Map([['rect', { transform }]]);
    const ids = ['rect'];
    const iterate = vi.spyOn(overrides, Symbol.iterator);
    session.previewPresenceFrame({
      nodeIds: ids,
      overrides,
      transformSpace: 'world',
    });
    const first = presence.getLocalPresence()!;
    expect(first.nodeIds).toBe(ids);
    expect(first.overrides).toBe(overrides);
    expect(iterate).not.toHaveBeenCalled();
    session.previewPresenceFrame({
      nodeIds: [],
      overrides: new Map(),
      transformSpace: 'world',
    });
    expect(presence.getLocalPresence()!.overrides.size).toBe(0);
    expect(first.overrides.get('rect')!.transform).toEqual(transform);
    session.cancel();
    expect(presence.getLocalPresence()).toBeNull();
    expect(first.overrides.size).toBe(1);
  });
  it('uses the same commit/error cleanup lifecycle and rejects the wrong coordinate space', async () => {
    const { localScene, presence, state } = setup(
      vi.fn(async () => {
        throw new Error('commit failed');
      }),
    );
    const session = new NodeLiveEditSession({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('frame-commit')),
      overlay: 'presence',
      kind: 'drag',
    });
    session.begin();
    expect(() =>
      session.previewPresenceFrame({
        nodeIds: ['rect'],
        overrides: new Map(),
        transformSpace: 'local',
      }),
    ).toThrow(/space/);
    const overrides = new Map([
      [
        'rect',
        { transform: { x: 1, y: 2, width: 100, height: 100, rotation: 0 } },
      ],
    ]);
    session.previewPresenceFrame({
      nodeIds: ['rect'],
      overrides,
      transformSpace: 'world',
    });
    await expect(session.commit('Move', () => undefined)).rejects.toThrow(
      'commit failed',
    );
    expect(presence.getLocalPresence()).toBeNull();
    expect(overrides.size).toBe(1);
  });
});
