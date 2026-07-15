import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import type { GesturePresence, KeyedPresence, PresenceProvider } from '../../src/core/PresenceProvider';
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

/**
 * State whose `commit` runs its fn against a real standalone SceneGraph, plus a
 * real `LocalScene` bound to that graph (the localScene overlay backend).
 */
function makeSetup() {
  const graph = createStandaloneSceneGraph();
  const commit = vi.fn(async (_label: string, fn: () => void) => {
    fn();
  });
  const setCanvasBackground = vi.fn();
  const state = {
    commit,
    getGraph: () => graph,
    setCanvasBackground,
  } as unknown as CanvasStateProvider;
  const presence = new FakePresence();
  const localScene = new LocalScene(graph);
  return { graph, commit, setCanvasBackground, state, presence, localScene };
}

function fullTransform(x: number, y: number) {
  return { x, y, width: 100, height: 100, rotation: 0 };
}

describe('LiveGesture — presence overlay backend', () => {
  it('releases its owner capability exactly once on terminal cleanup', () => {
    const { graph, state, presence, localScene } = makeSetup();
    const node = { ...createNode('rect'), id: 'r1' };
    graph.addNode(node);
    const projection = localScene.forOwner(Symbol('test-gesture'));
    const gesture = new LiveGesture({
      presence,
      state,
      localScene: projection,
      overlay: 'presence',
    });

    gesture.begin();
    gesture.cancel();
    expect(() => gesture.cancel()).not.toThrow();
    expect(() => projection.setHidden(node.id, true)).toThrowError('OwnedLocalScene capability was released');
  });

  it('clears its overlay in finally when the atomic commit rejects', async () => {
    const { state, presence, localScene } = makeSetup();
    state.commit = vi.fn(async () => {
      throw new Error('atomic failed');
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(10, 20) },
    });

    await expect(g.commit('Move')).rejects.toThrow('atomic failed');
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('does not clear a newer gesture that replaced its shared presence while commit was pending', async () => {
    const { state, presence, localScene } = makeSetup();
    let release!: () => void;
    state.commit = vi.fn(async (_label, fn) => {
      fn();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const old = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
      gestureId: 'old',
    });
    const next = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
      gestureId: 'next',
    });

    old.begin();
    old.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(10, 20) },
    });
    const pending = old.commit('Move');
    next.begin();
    next.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(30, 40) },
    });
    release();
    await pending;

    expect(presence.getLocalPresence()?.gestureId).toBe('next');
  });

  it('does not clear a newer keyed preview when an older commit finishes', async () => {
    const { state, presence, localScene } = makeSetup();
    let release!: () => void;
    state.commit = vi.fn(async (_label, fn) => {
      fn();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const old = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      gestureId: 'old',
    });
    const next = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      gestureId: 'next',
    });

    old.begin();
    old.preview({ kind: 'docState', key: 'canvasBackground', value: 'old' });
    const pending = old.commit('Old background');
    next.begin();
    next.preview({ kind: 'docState', key: 'canvasBackground', value: 'next' });
    release();
    await pending;

    expect(presence.keyed.get('gesture/canvasBackground')).toBe('next');
  });

  it('preview(node) populates presence overrides and does NOT commit', () => {
    const { commit, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(10, 20) },
    });

    const local = presence.getLocalPresence();
    expect(local).not.toBeNull();
    expect(local?.overrides.get('r1')?.transform).toMatchObject({
      x: 10,
      y: 20,
    });
    expect(local?.nodeIds).toEqual(['r1']);
    expect(commit).not.toHaveBeenCalled();
  });

  it('commit(label) writes the final override to the graph and clears presence', async () => {
    const { graph, commit, state, presence, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(50, 60) },
    });
    await g.commit('Move');

    expect(commit).toHaveBeenCalledTimes(1);
    const t = graph.getNode('r1')?.components.transform;
    expect(t?.x).toBe(50);
    expect(t?.y).toBe(60);
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('cancel() clears presence and never commits', () => {
    const { commit, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(10, 20) },
    });
    g.cancel();

    expect(presence.getLocalPresence()).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it('begin() then commit() with no preview does NOT commit (click == no undo entry)', async () => {
    const { commit, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    await g.commit('Move');

    expect(commit).not.toHaveBeenCalled();
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('preview(docState) writes a keyed presence, not node overrides or commit; cancel clears the key', () => {
    const { commit, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({ kind: 'docState', key: 'canvasBackground', value: 0x123456 });

    expect(presence.keyed.get('gesture/canvasBackground')).toBe(0x123456);
    expect(presence.getLocalPresence()).toBeNull();
    expect(commit).not.toHaveBeenCalled();

    g.cancel();
    expect(presence.keyed.has('gesture/canvasBackground')).toBe(false);
    expect(presence.keyWrites).toContainEqual({
      key: 'gesture/canvasBackground',
      value: null,
    });
  });

  it('commit(docState) writes the canvas background via setCanvasBackground INSIDE the atomic, then clears the key', async () => {
    const { commit, setCanvasBackground, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });
    const bg = { pattern: 'dots' as const, color: '#abcdef' };

    g.begin();
    g.preview({ kind: 'docState', key: 'canvasBackground', value: bg });
    // Pristine while previewing — the write-back only happens on release.
    expect(setCanvasBackground).not.toHaveBeenCalled();

    await g.commit('Canvas background');

    // ONE atomic (state.commit) ran, and the background was written exactly once
    // — the setter is only ever called from inside that commit fn.
    expect(commit).toHaveBeenCalledTimes(1);
    expect(setCanvasBackground).toHaveBeenCalledTimes(1);
    expect(setCanvasBackground).toHaveBeenCalledWith(bg);
    // The keyed overlay slot is cleared on release.
    expect(presence.keyed.has('gesture/canvasBackground')).toBe(false);
    expect(presence.keyWrites).toContainEqual({
      key: 'gesture/canvasBackground',
      value: null,
    });
  });

  it('cancel(docState) clears the key and NEVER writes the background', () => {
    const { setCanvasBackground, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'docState',
      key: 'canvasBackground',
      value: { pattern: 'plain', color: '#000000' },
    });
    g.cancel();

    expect(setCanvasBackground).not.toHaveBeenCalled();
    expect(presence.keyed.has('gesture/canvasBackground')).toBe(false);
  });

  it('commits both nodes of a multi-id gesture in the single commit fn', async () => {
    const { graph, commit, state, presence, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'a',
    });
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'b',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'a',
      patch: { transform: fullTransform(11, 22) },
    });
    g.preview({
      kind: 'node',
      id: 'b',
      patch: { transform: fullTransform(33, 44) },
    });
    await g.commit('Move');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode('a')?.components.transform).toMatchObject({
      x: 11,
      y: 22,
    });
    expect(graph.getNode('b')?.components.transform).toMatchObject({
      x: 33,
      y: 44,
    });
  });
});

describe('LiveGesture — localScene overlay backend (the default)', () => {
  const fullAppearance = (opacity: number) => ({
    opacity,
    visible: true,
    locked: false,
    blendMode: 'normal' as const,
  });

  it('defaults to the localScene backend when no overlay option is given', () => {
    const { graph, presence, state, localScene } = makeSetup();
    graph.addNode({ ...createNode('rect'), id: 'r1' });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.3) },
    });

    // Mirrored to LocalScene, NOT to presence.
    expect(presence.getLocalPresence()).toBeNull();
    expect(localScene.isOverridden('r1')).toBe(true);
    expect(localScene.getEffectiveNode('r1')?.components.appearance?.opacity).toBe(0.3);
  });

  it('does not release a newer same-node override when an older commit finishes', async () => {
    const { graph, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r1',
    });
    let release!: () => void;
    state.commit = vi.fn(async (_label, fn) => {
      fn();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const old = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      gestureId: 'old',
    });
    const next = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      gestureId: 'next',
    });

    old.begin();
    old.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.3) },
    });
    const pending = old.commit('Old opacity');
    next.begin();
    next.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.6) },
    });
    release();
    await pending;

    expect(localScene.getEffectiveNode('r1')?.components.appearance.opacity).toBe(0.6);
  });

  it('preview(node) writes localScene.override, NOT presence and NOT the graph', () => {
    const { graph, commit, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'localScene',
    });
    const before = graph.getVersion();

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.5) },
    });

    // Overlay-only: the committed node is untouched, presence is untouched.
    expect(graph.getNode('r1')?.components.appearance?.opacity).toBe(1);
    expect(graph.getVersion()).toBe(before);
    expect(presence.getLocalPresence()).toBeNull();
    // The overlay carries the preview.
    expect(localScene.getEffectiveNode('r1')?.components.appearance?.opacity).toBe(0.5);
    expect(commit).not.toHaveBeenCalled();
  });

  it('commit writes the graph via writeOverridesToGraph AND releases the gesture overrides', async () => {
    const { graph, commit, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'localScene',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.4) },
    });
    await g.commit('Opacity');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode('r1')?.components.appearance?.opacity).toBe(0.4);
    // The gesture's LocalScene override is released — overlay back to pass-through.
    expect(localScene.isOverridden('r1')).toBe(false);
    expect(localScene.size().overrides).toBe(0);
  });

  it('cancel releases the gesture localScene overrides and never commits', () => {
    const { graph, commit, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'localScene',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.2) },
    });
    g.cancel();

    expect(commit).not.toHaveBeenCalled();
    expect(localScene.isOverridden('r1')).toBe(false);
    expect(localScene.size().overrides).toBe(0);
    // The committed node was never touched.
    expect(graph.getNode('r1')?.components.appearance?.opacity).toBe(1);
  });

  it('releases ONLY this gesture overrides, leaving a concurrent overlay override intact', async () => {
    const { graph, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r1',
    });
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'other',
    });
    // A concurrent (e.g. AI) overlay override on a DIFFERENT node.
    localScene.forOwner('test').overrideNode('other', { appearance: fullAppearance(0.1) });

    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'localScene',
    });
    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.6) },
    });
    await g.commit('Opacity');

    // Our node's override was released; the foreign override is untouched.
    expect(localScene.isOverridden('r1')).toBe(false);
    expect(localScene.isOverridden('other')).toBe(true);
  });
});

describe('LiveGesture — auto-route by patch (no explicit overlay)', () => {
  const fullAppearance = (opacity: number) => ({
    opacity,
    visible: true,
    locked: false,
    blendMode: 'normal' as const,
  });

  it('routes a transform patch to PRESENCE and a non-transform patch to LOCALSCENE', () => {
    const { graph, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'r1',
    });
    graph.addNode({
      ...createNode('rect', { appearance: fullAppearance(1) }),
      id: 'r2',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
    }); // no overlay → auto

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(10, 20) },
    });
    g.preview({
      kind: 'node',
      id: 'r2',
      patch: { appearance: fullAppearance(0.4) },
    });

    // transform → presence
    expect(presence.getLocalPresence()?.overrides.get('r1')?.transform).toMatchObject({ x: 10, y: 20 });
    expect(localScene.isOverridden('r1')).toBe(false);
    // appearance → localScene
    expect(localScene.getEffectiveNode('r2')?.components.appearance?.opacity).toBe(0.4);
    expect(presence.getLocalPresence()?.overrides.has('r2')).toBe(false);
  });

  it('routes a cornerRadius patch to LOCALSCENE (renders live via getEffectiveNode)', () => {
    const { graph, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { cornerRadius: { cornerRadius: 0 } }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { cornerRadius: { cornerRadius: 8 } },
    });

    // A cornerRadius override carries no world coordinate, so it rides the
    // LocalScene backend — the effective node (what `getEffectiveNodeForRender`
    // reads) reflects the live radius, presence is untouched.
    expect(localScene.getEffectiveNode('r1')?.components.cornerRadius?.cornerRadius).toBe(8);
    expect(localScene.isOverridden('r1')).toBe(true);
    expect(presence.getLocalPresence()).toBeNull();
    // Committed graph pristine while the preview is in flight.
    expect(graph.getNode('r1')?.components.cornerRadius?.cornerRadius).toBe(0);
  });

  it('merges same-id previews across backends and commits BOTH components in one write', async () => {
    const { graph, commit, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', {
        transform: fullTransform(0, 0),
        valueSources: { sources: { 'transform:width': { source: '1rem' } } },
      }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
    });

    g.begin();
    // A transform scrub (presence) …
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(50, 60) },
    });
    // … plus a valueSources detach (localScene) on the SAME id.
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { valueSources: { sources: {} } },
    });

    // Each landed on its own backend, neither touched the graph yet.
    expect(presence.getLocalPresence()?.overrides.get('r1')?.transform).toMatchObject({ x: 50, y: 60 });
    expect(localScene.getEffectiveNode('r1')?.components.valueSources?.sources).toEqual({});
    expect(commit).not.toHaveBeenCalled();

    await g.commit('Width');

    // ONE commit wrote BOTH components: transform (world→local, offset 0) and
    // the emptied valueSources.
    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode('r1')?.components.transform).toMatchObject({
      x: 50,
      y: 60,
    });
    expect(graph.getNode('r1')?.components.valueSources?.sources['transform:width']).toBeUndefined();
    // Both channels released.
    expect(presence.getLocalPresence()).toBeNull();
    expect(localScene.isOverridden('r1')).toBe(false);
  });

  it('cancel after a mixed-backend gesture clears BOTH channels, graph untouched', () => {
    const { graph, commit, presence, state, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(5, 5) },
    });
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { appearance: fullAppearance(0.2) },
    });
    g.cancel();

    expect(commit).not.toHaveBeenCalled();
    expect(presence.getLocalPresence()).toBeNull();
    expect(localScene.isOverridden('r1')).toBe(false);
    expect(graph.getNode('r1')?.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
  });
});

describe('LiveGesture — commit(finalize) hook', () => {
  it('runs finalize INSTEAD of writeOverridesToGraph — the caller supplies the exact commit body', async () => {
    const { graph, commit, state, presence, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(50, 60) },
    });
    // finalize writes a DIFFERENT value than the previewed override — proving the
    // default writeOverridesToGraph (which would write 50/60) did NOT run.
    await g.commit('Move', (sceneGraph) => {
      sceneGraph.updateComponent('r1', 'transform', { x: 999, y: 888 });
    });

    expect(commit).toHaveBeenCalledTimes(1);
    const t = graph.getNode('r1')?.components.transform;
    expect(t?.x).toBe(999);
    expect(t?.y).toBe(888);
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('does NOT run finalize (or commit) when nothing was previewed — a bare click', async () => {
    const { commit, state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });
    const finalize = vi.fn();

    g.begin();
    await g.commit('Move', finalize);

    expect(finalize).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('a preview with a pending finalize still leaves the graph pristine until commit', async () => {
    const { graph, state, presence, localScene } = makeSetup();
    graph.addNode({
      ...createNode('rect', { transform: fullTransform(0, 0) }),
      id: 'r1',
    });
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
    });
    const before = graph.getVersion();

    g.begin();
    g.preview({
      kind: 'node',
      id: 'r1',
      patch: { transform: fullTransform(50, 60) },
    });
    // The finalize is pending, but preview must NOT touch the committed graph.
    expect(graph.getVersion()).toBe(before);
    expect(graph.getNode('r1')?.components.transform.x).toBe(0);

    await g.commit('Move', (sceneGraph) => {
      sceneGraph.updateComponent('r1', 'transform', { x: 7 });
    });
    // The write only lands via commit.
    expect(graph.getNode('r1')?.components.transform.x).toBe(7);
    expect(graph.getVersion()).toBeGreaterThan(before);
  });
});

describe('LiveGesture — begin(nodeIds) seeds the presence frame', () => {
  it('seeds an empty presence frame (kind + nodeIds) and cancel clears it', () => {
    const { state, presence, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
      kind: 'resize',
    });

    g.begin(['a', 'b']);
    const seeded = presence.getLocalPresence();
    expect(seeded?.kind).toBe('resize');
    expect(seeded?.nodeIds).toEqual(['a', 'b']);
    expect(seeded?.overrides.size).toBe(0);

    g.cancel();
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('does NOT seed when begin() is called without nodeIds', () => {
    const { presence, state, localScene } = makeSetup();
    const g = new LiveGesture({
      presence,
      state,
      localScene: localScene.forOwner(Symbol('test-gesture')),
      overlay: 'presence',
      kind: 'resize',
    });
    g.begin();
    expect(presence.getLocalPresence()).toBeNull();
  });
});
