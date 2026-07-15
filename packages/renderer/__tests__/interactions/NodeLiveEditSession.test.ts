import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { GesturePresence, KeyedPresence, PresenceProvider } from '../../src/core/PresenceProvider';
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
  graph.addNode({ ...createNode('rect'), id: 'rect' });
  const localScene = new LocalScene(graph);
  const presence = new FakePresence();
  const state = {
    getGraph: () => graph,
    commit: commit ?? vi.fn(async (_label: string, action: (scene: typeof graph) => void) => action(graph)),
  } as unknown as CanvasStateProvider;
  return { graph, localScene, presence, state };
}

describe('NodeLiveEditSession', () => {
  it('previews through an owned local scene and commits the final override once', async () => {
    const { graph, localScene, presence, state } = setup();
    const owner = localScene.forOwner(Symbol('opacity'));
    const session = new NodeLiveEditSession({ presence, state, localScene: owner });

    session.begin();
    session.preview({
      kind: 'node',
      id: 'rect',
      patch: {
        appearance: { opacity: 0.25, visible: true, locked: false, blendMode: 'normal' },
      },
    });

    expect(graph.getNode('rect')?.components.appearance.opacity).toBe(1);
    expect(localScene.getEffectiveNode('rect')?.components.appearance.opacity).toBe(0.25);
    await session.commit('Opacity');
    expect(graph.getNode('rect')?.components.appearance.opacity).toBe(0.25);
    expect(localScene.isOverridden('rect')).toBe(false);
    expect(() => owner.setHidden('rect', true)).toThrowError('OwnedLocalScene capability was released');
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
      patch: { transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 } },
    });

    await expect(session.commit('Move')).rejects.toThrow('commit failed');
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('does not clear a newer presence projection when an older commit finishes', async () => {
    let finishOld!: () => void;
    const { graph, localScene, presence, state } = setup();
    state.commit = vi.fn(async (_label: string, action: (scene: typeof graph) => void) => {
      action(graph);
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
      kind: 'node', id: 'rect',
      patch: { transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 } },
    });
    const pending = oldSession.commit('Old');

    const nextSession = new NodeLiveEditSession({
      presence,
      state: { ...state, commit: async (_label, action) => action(graph) } as CanvasStateProvider,
      localScene: localScene.forOwner(Symbol('next')),
      overlay: 'presence',
      gestureId: 'next',
    });
    nextSession.begin();
    nextSession.preview({
      kind: 'node', id: 'rect',
      patch: { transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 } },
    });
    finishOld();
    await pending;

    expect(presence.getLocalPresence()?.gestureId).toBe('next');
    nextSession.cancel();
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
});
