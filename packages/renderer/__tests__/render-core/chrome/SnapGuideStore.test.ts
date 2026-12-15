import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { SnapGuideStore } from '../../../src/render-core/chrome/SnapGuideStore';

function setup() {
  let graph = createStandaloneSceneGraph();
  for (const id of ['a', 'b']) {
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 20, y: 20, width: 20, height: 20, rotation: 0 },
      }),
      id,
    });
  }
  const requestRender = vi.fn();
  const store = new SnapGuideStore();
  store.init({
    state: { getGraph: () => graph },
    requestRender,
  } as unknown as SharedEngineContext);
  const line = (sourceId: string, value = 20): SnapLine => ({
    axis: 'y',
    value,
    sourceId,
    from: 0,
    to: 100,
    contacts: [
      { x: 0, y: value },
      { x: 100, y: value },
    ],
  });
  return {
    graph,
    store,
    line,
    requestRender,
    replaceGraph: () => {
      graph = createStandaloneSceneGraph();
    },
  };
}

describe('SnapGuideStore source snapshots', () => {
  it('deduplicates source reads, skips stable frames, and drops only the guides of a moved source', () => {
    const { graph, store, line } = setup();
    const getNode = vi.spyOn(graph, 'getNode');
    store.setGuides([line('a')]);
    const oneSourceReads = getNode.mock.calls.length;
    expect(oneSourceReads).toBeGreaterThan(0);
    getNode.mockClear();
    const guides = [line('a'), line('a', 30), line('a', 40)];
    store.setGuides(guides);
    expect(store.getGuides()).toEqual(guides);
    expect(getNode).toHaveBeenCalledTimes(oneSourceReads);
    graph.updateComponent('b', 'transform', { x: 25 });
    store.update();
    expect(store.getGuides()).toBe(guides);
    getNode.mockClear();
    store.update();
    store.getGuides();
    expect(getNode).not.toHaveBeenCalled();

    const both = [line('a'), line('b')];
    store.setGuides(both);
    graph.updateComponent('b', 'transform', { x: 30 });
    store.update();
    // `a` did not move, so its guide still holds; `b`'s no longer does.
    expect(store.getGuides()).toEqual([line('a')]);
    store.destroy();
  });

  it('asks its publisher to snap again when a source moves, rather than clearing', () => {
    const { graph, store, line } = setup();
    const refresh = vi.fn(() => store.setGuides([line('b', 30)], { refresh }));
    store.setGuides([line('b')], { refresh });
    graph.updateComponent('a', 'transform', { x: 25 });
    store.update();
    expect(store.getGuides()).toEqual([line('b')]);
    expect(refresh).not.toHaveBeenCalled();
    graph.updateComponent('b', 'transform', { y: 30 });
    // Reading is a projection: only the system pass asks for a refresh.
    expect(store.getGuides()).toEqual([line('b')]);
    expect(refresh).not.toHaveBeenCalled();
    store.update();
    expect(store.getGuides()).toEqual([line('b', 30)]);
    expect(refresh).toHaveBeenCalledTimes(1);
    // A refresh that publishes nothing leaves nothing stale behind.
    refresh.mockImplementation(() => {});
    graph.updateComponent('b', 'transform', { y: 40 });
    store.update();
    expect(store.getGuides()).toEqual([]);
    store.destroy();
  });

  it('clears guides on source deletion and later graph replacement', () => {
    const { graph, store, line, replaceGraph } = setup();
    store.setGuides([line('a')]);
    graph.removeNode('a');
    store.update();
    expect(store.getGuides()).toEqual([]);

    store.setGuides([line('b')]);
    expect(store.getGuides()).toEqual([line('b')]);
    replaceGraph();
    store.update();
    expect(store.getGuides()).toEqual([]);
    store.destroy();
  });

  it('drops the guide of a source that is hidden without moving', () => {
    const { graph, store, line } = setup();
    store.setGuides([line('a'), line('b')]);
    graph.updateComponent('a', 'appearance', { visible: false });
    store.update();
    expect(store.getGuides()).toEqual([line('b')]);
    store.destroy();
  });

  it('drops former sources on republish and releases them on clear and destroy', () => {
    const { graph, store, line, requestRender } = setup();
    store.setGuides([line('a')]);
    store.setGuides([line('b')]);
    graph.updateComponent('a', 'transform', { x: 25 });
    store.update();
    expect(store.getGuides()).toEqual([line('b')]);
    store.clearGuides();
    expect(store.getGuides()).toEqual([]);
    store.setGuides([line('b')]);
    store.destroy();
    requestRender.mockClear();
    graph.removeNode('b');
    store.update();
    expect(store.getGuides()).toEqual([]);
    expect(requestRender).not.toHaveBeenCalled();
  });
});

describe('SnapGuideStore equal-gap marks', () => {
  const pair = (axis: 'x' | 'y', ids: readonly [string, string]) =>
    ids.map((targetId, i) => ({
      targetId,
      equal: true,
      x1: axis === 'x' ? 20 * i : 5,
      x2: axis === 'x' ? 20 * i + 10 : 5,
      y1: axis === 'y' ? 20 * i : 30,
      y2: axis === 'y' ? 20 * i + 10 : 30,
      distance: 10,
    }));

  it('clears both marks of a pair when either neighbour moves, even without alignment guides', () => {
    const { store, graph } = setup();
    const equalSpacing = pair('x', ['a', 'b']);
    store.setGuides([], { equalSpacing });
    expect(store.getEqualSpacing()).toEqual(equalSpacing);
    graph.updateComponent('b', 'transform', { x: 40 });
    store.update();
    expect(store.getEqualSpacing()).toEqual([]);
    store.setGuides([], { equalSpacing });
    store.clearGuides();
    expect(store.getEqualSpacing()).toEqual([]);
    store.destroy();
  });

  it('keeps the other axis and the alignment guides, by identity, when one pair breaks', () => {
    const { store, graph, line } = setup();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 80, y: 80, width: 20, height: 20, rotation: 0 },
      }),
      id: 'c',
    });
    const across = pair('x', ['a', 'b']);
    const down = pair('y', ['c', 'c']);
    const guides = [line('c')];
    store.setGuides(guides, { equalSpacing: [...across, ...down] });
    const before = store.getEqualSpacing();
    graph.updateComponent('a', 'transform', { y: 25 });
    store.update();
    expect(store.getEqualSpacing()).toEqual(down);
    expect(store.getGuides()).toBe(guides);
    const kept = store.getEqualSpacing();
    expect(kept).not.toBe(before);
    // An unrelated edit keeps the publication as it was.
    graph.updateComponent('b', 'transform', { y: 25 });
    store.update();
    expect(store.getEqualSpacing()).toBe(kept);
    expect(store.getGuides()).toBe(guides);
    store.destroy();
  });

  it('never validates on read: chrome encoding stays a projection', () => {
    const { store, graph } = setup();
    const refresh = vi.fn();
    store.setGuides([], { equalSpacing: pair('x', ['a', 'b']), refresh });
    graph.updateComponent('a', 'transform', { x: 0 });
    const getNode = vi.spyOn(graph, 'getNode');
    store.getGuides();
    store.getEqualSpacing();
    expect(getNode).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    store.update();
    expect(refresh).toHaveBeenCalledTimes(1);
    store.destroy();
  });
});

describe('SnapGuideStore staging', () => {
  it('re-checks its sources when staging takes one off the canvas without a write', () => {
    const { store, graph, line } = setup();
    const staged = new Set<string>();
    const listeners = new Set<() => void>();
    let revision = 0;
    const context = {
      state: { getGraph: () => graph },
      requestRender: vi.fn(),
      staging: {
        isStaged: (id: string) => staged.has(id),
        get revision() {
          return revision;
        },
        subscribeStaging: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    } as unknown as SharedEngineContext;
    store.init(context);
    store.setGuides([line('a'), line('b')]);
    expect(listeners.size).toBe(1);
    staged.add('b');
    revision++;
    for (const listener of listeners) listener();
    expect(store.getGuides()).toEqual([line('a')]);
    store.clearGuides();
    expect(listeners.size).toBe(0);
    store.destroy();
  });
});
