import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { SYS_NAME, SYS_TYPE } from '../../src/scene/keys';

const fixtures: Array<{ graph: SceneGraph; ydoc: Y.Doc }> = [];
afterEach(() => {
  for (const { graph, ydoc } of fixtures.splice(0)) {
    graph.destroy();
    ydoc.destroy();
  }
  vi.restoreAllMocks();
});

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, Symbol('metadata-test'));
  graph.addNode({ ...createNode('rect'), id: 'a', name: 'Before' });
  fixtures.push({ graph, ydoc });
  return { graph, ydoc, yNodes };
}

describe('canonical node metadata lifecycle', () => {
  it.each([
    [SYS_NAME, 'After'],
    [SYS_TYPE, 'ellipse'],
  ])('publishes %s once after rebuilding the final shadow', (key, value) => {
    const { graph, yNodes } = freshGraph();
    const metadata = vi.fn((id: string) => {
      const node = graph.getNode(id)!;
      expect(key === SYS_NAME ? node.name : node.type).toBe(value);
    });
    const component = vi.fn();
    graph.setHooks({
      onNodeMetadataChanged: metadata,
      onComponentChanged: component,
    });
    yNodes.get('a')!.set(key, value);
    expect(metadata).toHaveBeenCalledExactlyOnceWith('a');
    expect(component).not.toHaveBeenCalled();
  });

  it('keeps metadata and component callbacks inside one coherent hook phase', () => {
    const { graph } = freshGraph();
    let insideBatch = false;
    const withBatch = vi.fn((publish: () => void) => {
      insideBatch = true;
      try {
        publish();
      } finally {
        insideBatch = false;
      }
    });
    const metadata = vi.fn((id: string) => {
      expect(insideBatch).toBe(true);
      expect(graph.getNode(id)?.name).toBe('Mixed edit');
      expect(graph.getNode(id)?.components.appearance.visible).toBe(false);
    });
    const component = vi.fn(() => expect(insideBatch).toBe(true));
    graph.setHooks({
      withBatch,
      onNodeMetadataChanged: metadata,
      onComponentChanged: component,
    });
    const observed = vi.fn(() => expect(insideBatch).toBe(false));
    const stop = graph.subscribeAll(observed);
    graph.batchUpdate(() => {
      graph.updateNode('a', { name: 'Mixed edit' });
      graph.updateComponent('a', 'appearance', { visible: false });
    });
    expect(withBatch).toHaveBeenCalledTimes(1);
    expect(metadata).toHaveBeenCalledExactlyOnceWith('a');
    expect(component).toHaveBeenCalledExactlyOnceWith('a', 'appearance');
    expect(observed).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not turn an ordinary XY batch into metadata work', () => {
    const { graph } = freshGraph();
    const metadata = vi.fn(),
      component = vi.fn();
    graph.setHooks({
      onNodeMetadataChanged: metadata,
      onComponentChanged: component,
    });
    graph.updateComponent('a', 'transform', { x: 10, y: 30 });
    expect(metadata).not.toHaveBeenCalled();
    expect(component).toHaveBeenCalledExactlyOnceWith('a', 'transform', {
      positionOnly: true,
    });
  });

  it('uses remove/add lifecycle for a same-ID recreation', () => {
    const { graph } = freshGraph();
    const metadata = vi.fn(),
      added = vi.fn(),
      removed = vi.fn();
    graph.setHooks({
      onNodeMetadataChanged: metadata,
      onNodeAdded: added,
      onNodeRemoved: removed,
    });
    graph.batchUpdate(() => {
      graph.removeNodeOnly('a');
      graph.addNode({ ...createNode('ellipse'), id: 'a', name: 'Recreated' });
    });
    expect(metadata).not.toHaveBeenCalled();
    expect(removed).toHaveBeenCalledTimes(1);
    expect(added).toHaveBeenCalledTimes(1);
    expect(graph.getNode('a')?.name).toBe('Recreated');
  });

  it('isolates a metadata callback failure from component and scene fan-out', () => {
    const { graph } = freshGraph();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const component = vi.fn(),
      observed = vi.fn();
    graph.setHooks({
      onNodeMetadataChanged: () => {
        throw new Error('metadata listener failure');
      },
      onComponentChanged: component,
    });
    const stop = graph.subscribeAll(observed);
    expect(() =>
      graph.batchUpdate(() => {
        graph.updateNode('a', { name: 'Still published' });
        graph.updateComponent('a', 'appearance', { opacity: 0.5 });
      }),
    ).not.toThrow();
    expect(component).toHaveBeenCalledExactlyOnceWith('a', 'appearance');
    expect(observed).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    stop();
  });
});
