import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type {
  GesturePresence,
  KeyedPresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import { LiveGesture } from '../../src/interactions/LiveGesture';

/**
 * Minimal in-memory PresenceProvider — records local-gesture writes and keyed
 * writes so the tests can assert exactly what the gesture pushed to presence.
 */
class FakePresence implements PresenceProvider {
  local: GesturePresence | null = null;
  keyed = new Map<string, unknown>();
  /** Every setLocalKey call, in order, for exact-argument assertions. */
  keyWrites: Array<{ key: string; value: unknown }> = [];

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
    return () => {};
  }
  setLocalKey<T>(key: string, value: T | null): void {
    this.keyWrites.push({ key, value });
    if (value === null) this.keyed.delete(key);
    else this.keyed.set(key, value);
  }
  setSharedKey<T>(key: string, value: T | null): void {
    this.setLocalKey(key, value);
  }
  getKeyedPresences(): ReadonlyMap<string, KeyedPresence> {
    return new Map();
  }
  subscribeKeyed(): () => void {
    return () => {};
  }
}

/** State whose `commit` runs its fn against a real standalone SceneGraph. */
function makeState() {
  const graph = createStandaloneSceneGraph();
  const commit = vi.fn(async (_label: string, fn: () => void) => {
    fn();
  });
  const state = {
    commit,
    getGraph: () => graph,
  } as unknown as CanvasStateProvider;
  return { graph, commit, state };
}

function fullTransform(x: number, y: number) {
  return { x, y, width: 100, height: 100, rotation: 0 };
}

describe('LiveGesture', () => {
  it('preview(node) populates presence overrides and does NOT commit', () => {
    const presence = new FakePresence();
    const { commit, state } = makeState();
    const g = new LiveGesture({ presence, state });

    g.begin();
    g.preview({ kind: 'node', id: 'r1', patch: { transform: fullTransform(10, 20) } });

    const local = presence.getLocalPresence();
    expect(local).not.toBeNull();
    expect(local?.overrides.get('r1')?.transform).toMatchObject({ x: 10, y: 20 });
    expect(local?.nodeIds).toEqual(['r1']);
    expect(commit).not.toHaveBeenCalled();
  });

  it('commit(label) writes the final override to the graph and clears presence', async () => {
    const presence = new FakePresence();
    const { graph, commit, state } = makeState();
    graph.addNode({ ...createNode('rect', { transform: fullTransform(0, 0) }), id: 'r1' });
    const g = new LiveGesture({ presence, state });

    g.begin();
    g.preview({ kind: 'node', id: 'r1', patch: { transform: fullTransform(50, 60) } });
    await g.commit('Move');

    expect(commit).toHaveBeenCalledTimes(1);
    const t = graph.getNode('r1')?.components.transform;
    expect(t?.x).toBe(50);
    expect(t?.y).toBe(60);
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('cancel() clears presence and never commits', () => {
    const presence = new FakePresence();
    const { commit, state } = makeState();
    const g = new LiveGesture({ presence, state });

    g.begin();
    g.preview({ kind: 'node', id: 'r1', patch: { transform: fullTransform(10, 20) } });
    g.cancel();

    expect(presence.getLocalPresence()).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it('begin() then commit() with no preview does NOT commit (click == no undo entry)', async () => {
    const presence = new FakePresence();
    const { commit, state } = makeState();
    const g = new LiveGesture({ presence, state });

    g.begin();
    await g.commit('Move');

    expect(commit).not.toHaveBeenCalled();
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('preview(docState) writes a keyed presence, not node overrides or commit; cancel clears the key', () => {
    const presence = new FakePresence();
    const { commit, state } = makeState();
    const g = new LiveGesture({ presence, state });

    g.begin();
    g.preview({ kind: 'docState', key: 'canvasBackground', value: 0x123456 });

    expect(presence.keyed.get('gesture/canvasBackground')).toBe(0x123456);
    expect(presence.getLocalPresence()).toBeNull();
    expect(commit).not.toHaveBeenCalled();

    g.cancel();
    expect(presence.keyed.has('gesture/canvasBackground')).toBe(false);
    expect(presence.keyWrites).toContainEqual({ key: 'gesture/canvasBackground', value: null });
  });

  it('commits both nodes of a multi-id gesture in the single commit fn', async () => {
    const presence = new FakePresence();
    const { graph, commit, state } = makeState();
    graph.addNode({ ...createNode('rect', { transform: fullTransform(0, 0) }), id: 'a' });
    graph.addNode({ ...createNode('rect', { transform: fullTransform(0, 0) }), id: 'b' });
    const g = new LiveGesture({ presence, state });

    g.begin();
    g.preview({ kind: 'node', id: 'a', patch: { transform: fullTransform(11, 22) } });
    g.preview({ kind: 'node', id: 'b', patch: { transform: fullTransform(33, 44) } });
    await g.commit('Move');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode('a')?.components.transform).toMatchObject({ x: 11, y: 22 });
    expect(graph.getNode('b')?.components.transform).toMatchObject({ x: 33, y: 44 });
  });
});
