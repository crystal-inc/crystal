import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { ComponentRegistry } from '../src/indexes/ComponentRegistry';
import { WorkspaceDoc } from '../src/design-document/WorkspaceDoc';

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
  const graph = new SceneGraph(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('nodes'),
    Symbol('index-test'),
  );
  fixtures.push({ graph, ydoc });
  return graph;
}
function addInstance(graph: SceneGraph, id = 'instance') {
  graph.addNode({
    ...createTestNode('frame', {
      instance: { componentSetId: 'source', variantId: 'variant' },
    }),
    id,
  });
}

describe('owned page instance presence', () => {
  it('is unknown before hydration even when hooks bind an already populated graph', () => {
    const graph = freshGraph(),
      registry = new ComponentRegistry();
    addInstance(graph);
    graph.setHooks(registry.createHooksForPage('p', () => graph));
    expect(registry.getPageInstanceCount('p', graph)).toBeUndefined();
    registry.rebuildPage('p', graph);
    expect(registry.getPageInstanceCount('p', graph)).toBe(1);
    graph.removeComponent('instance', 'instance');
    expect(registry.getPageInstanceCount('p', graph)).toBe(0);
    addInstance(graph, 'second');
    expect(registry.getPageInstanceCount('p', graph)).toBe(1);
    graph.removeNode('second');
    expect(registry.getPageInstanceCount('p', graph)).toBe(0);
  });

  it('revokes completeness for replacement graphs and removed/rebuilt pages', () => {
    const original = freshGraph(),
      replacement = freshGraph(),
      other = freshGraph();
    const registry = new ComponentRegistry();
    addInstance(original);
    registry.rebuildPages([
      { pageId: 'p', graph: original },
      { pageId: 'other', graph: other },
    ]);
    expect(registry.getPageInstanceCount('p', original)).toBe(1);
    expect(registry.getPageInstanceCount('other', other)).toBe(0);
    registry.createHooksForPage('p', () => replacement);
    expect(registry.getPageInstanceCount('p', original)).toBeUndefined();
    expect(registry.getPageInstanceCount('p', replacement)).toBeUndefined();
    registry.rebuildPages([{ pageId: 'p', graph: replacement }]);
    expect(registry.getPageInstanceCount('p', replacement)).toBe(0);
    expect(registry.getPageInstanceCount('other', other)).toBeUndefined();
    registry.removePage('p');
    expect(registry.getPageInstanceCount('p', replacement)).toBeUndefined();
  });

  it('retains the removed source set in a component-role publication', () => {
    const graph = freshGraph(),
      registry = new ComponentRegistry();
    graph.addNode({
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.setHooks(registry.createHooksForPage('p', () => graph));
    registry.rebuildPage('p', graph);
    const listener = vi.fn();
    const stop = registry.subscribeComponentIndex(listener);
    graph.removeComponent('set', 'componentSet');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0].componentSetIds.has('set')).toBe(true);
    stop();
  });
});

it('composes real page metadata hooks so a failing first index cannot hide the second', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'metadata-composition',
    workspaceName: 'metadata-composition',
  });
  try {
    const first = vi.fn(() => {
      throw new Error('first index failure');
    });
    vi.spyOn(doc.valueSourceIndex, 'createHooksForPage').mockReturnValue({
      onNodeMetadataChanged: first,
    });
    const pageId = doc.addPage('Composed page'),
      graph = doc.getPage(pageId)!.sceneGraph;
    graph.addNode({ ...createTestNode('rect'), id: 'target' });
    const listener = vi.fn();
    const stop = doc.componentRegistry.subscribeComponentIndex(listener);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      graph.updateNode('target', { name: 'Canonical metadata' }),
    ).not.toThrow();
    expect(first).toHaveBeenCalledExactlyOnceWith('target');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]![0].nodeIds.has('target')).toBe(true);
    expect(graph.getNode('target')?.name).toBe('Canonical metadata');
    expect(log).toHaveBeenCalledTimes(1);
    stop();
  } finally {
    await doc.destroy();
  }
});
