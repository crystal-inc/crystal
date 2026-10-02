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
  it('reads each source geometry once when it contributes several guides', () => {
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
    store.destroy();
  });

  it('keeps every source so a secondary source edit invalidates its guides', () => {
    const { graph, store, line } = setup();
    const guides = [line('a'), line('b')];
    store.setGuides(guides);
    graph.updateComponent('b', 'transform', { x: 25 });
    store.update();
    expect(store.getGuides()).toEqual([]);
    store.destroy();
  });

  it('retains guides after an unrelated graph edit without rereading stable frames', () => {
    const { graph, store, line } = setup();
    const guides = [line('a')];
    store.setGuides(guides);
    graph.updateComponent('b', 'transform', { x: 25 });
    expect(store.getGuides()).toEqual(guides);
    const getNode = vi.spyOn(graph, 'getNode');
    store.update();
    store.getGuides();
    expect(getNode).not.toHaveBeenCalled();
    store.destroy();
  });

  it.each(['delete', 'replace'] as const)(
    'clears guides on source %s',
    (change) => {
      const { graph, store, line, replaceGraph } = setup();
      store.setGuides([line('a')]);
      if (change === 'delete') graph.removeNode('a');
      else replaceGraph();
      expect(store.getGuides()).toEqual([]);
      store.destroy();
    },
  );

  it('drops former sources on republish and releases them on clear and destroy', () => {
    const { graph, store, line, requestRender } = setup();
    store.setGuides([line('a')]);
    store.setGuides([line('b')]);
    graph.updateComponent('a', 'transform', { x: 25 });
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
