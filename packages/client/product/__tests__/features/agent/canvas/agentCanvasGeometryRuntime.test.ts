import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import { createAgentCanvasGeometryRuntime } from '@/features/agent/canvas/agentCanvasGeometryRuntime';
import { projectAgentCanvasWorldGeometry } from '@/features/agent/canvas/agentCanvasGeometry';
import type { CanvasGeometrySource } from '@/features/editor/core/hooks/useCanvasGeometrySource';

function sceneSource(initial: SceneGraph) {
  let graph = initial;
  const scenes = new Set<() => void>();
  const releases: ReturnType<typeof vi.fn>[] = [];
  const source: CanvasGeometrySource = {
    getGraph: () => graph,
    getEffectiveGraph: () => graph,
    getPageId: () => 'page',
    subscribeScene: (listener) => { scenes.add(listener); return () => { scenes.delete(listener); }; },
    subscribeComponents: () => () => {},
    subscribeNode: (id, listener) => {
      const release = vi.fn(graph.subscribeNode(id, listener));
      releases.push(release); return release;
    },
  };
  return { source, scenes, releases, changeGraph: (next: SceneGraph) => { graph = next; for (const listener of scenes) listener(); } };
}

describe('canvas removal geometry owner', () => {
  it('retains the exact removed contour, projects at current zoom, and releases it at terminal unsubscribe', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('ellipse', { transform: { x: 10, y: 20, width: 100, height: 80 } }), id: 'ellipse' });
    const h = sceneSource(graph);
    const runtime = createAgentCanvasGeometryRuntime({ source: h.source, nodeIds: ['ellipse'], retainMissing: true });
    const release = runtime.subscribe(() => {});
    const live = runtime.getSnapshot()[0]!;
    graph.removeNode('ellipse');
    expect(runtime.getSnapshot()[0]).toBe(live);
    const geometry = projectAgentCanvasWorldGeometry(live, { x: 5, y: 7, scale: 2 });
    expect(geometry).toMatchObject({ left: 25, top: 47, width: 200, height: 160 });
    expect(geometry?.path).toContain('C');
    release();
    expect(runtime.getSnapshot()).toEqual([]);
    expect(h.scenes.size).toBe(0);
    for (const unsubscribe of h.releases) expect(unsubscribe).toHaveBeenCalledOnce();
    graph.addNode({ ...createNode('rect'), id: 'ellipse' });
    expect(runtime.getSnapshot()).toEqual([]);
    graph.destroy();
  });

  it('invalidates authoritative anchors and subscriptions across graph replacement, including a return to the old graph', () => {
    const first = createStandaloneSceneGraph();
    const second = createStandaloneSceneGraph();
    const h = sceneSource(first);
    const runtime = createAgentCanvasGeometryRuntime({ source: h.source, nodeIds: ['gone'], retainMissing: true, removedGeometry: [{ nodeId: 'gone', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }] }] });
    const release = runtime.subscribe(() => {});
    expect(runtime.getSnapshot()).toHaveLength(1);
    const initialRelease = h.releases[0]!;
    h.changeGraph(second);
    expect(initialRelease).toHaveBeenCalledOnce();
    expect(runtime.getSnapshot()).toEqual([]);
    h.changeGraph(first);
    expect(runtime.getSnapshot()).toEqual([]);
    release();
    for (const unsubscribe of h.releases) expect(unsubscribe).toHaveBeenCalledOnce();
    first.destroy(); second.destroy();
  });

  it('invalidates hidden live anchors before deletion and never seeds nonfinite facts', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), id: 'parent' });
    graph.addNode({ ...createNode('rect'), id: 'child' }, 'parent');
    const h = sceneSource(graph);
    const runtime = createAgentCanvasGeometryRuntime({ source: h.source, nodeIds: ['child', 'corrupt'], retainMissing: true, removedGeometry: [{ nodeId: 'corrupt', points: [{ x: NaN, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }] }] });
    const release = runtime.subscribe(() => {});
    expect(runtime.getSnapshot()).toHaveLength(1);
    graph.updateComponent('parent', 'appearance', { visible: false });
    graph.removeNode('child');
    expect(runtime.getSnapshot()).toEqual([]);
    release(); graph.destroy();
  });
});
