import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { StagedPathCreation } from '../../src/interactions/StagedPathCreation';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

function harness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const commit = vi.fn(
    async (_label: string, action: (scene: typeof graph) => void) =>
      action(graph),
  );
  const state = testCanvasStateProvider(graph, { commit });
  const staged = new StagedPathCreation({ localScene, state });
  return { graph, localScene, commit, staged };
}

function pathNode() {
  const node = createNode('path', {
    transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 },
  });
  node.components.path = {
    subPaths: [
      {
        closed: false,
        vertices: [
          {
            x: 0,
            y: 0,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight',
          },
          {
            x: 30,
            y: 40,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight',
          },
        ],
      },
    ],
    fillRule: 'nonzero',
  };
  return node;
}

describe('StagedPathCreation', () => {
  it('projects a path without mutating the committed graph', () => {
    const { graph, localScene, staged } = harness();
    const node = pathNode();

    staged.preview(node, null);

    expect(graph.getAllNodes().size).toBe(0);
    expect(localScene.getEffectiveNode(node.id)).toEqual(node);
  });

  it('replaces the staged geometry and commits the latest node exactly once', async () => {
    const { graph, localScene, commit, staged } = harness();
    const initial = pathNode();
    const latest = structuredClone(initial);
    latest.components.transform = { ...latest.components.transform, width: 80 };

    staged.preview(initial, null);
    staged.preview(latest, null);
    await staged.commit('Create path');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode(initial.id)?.components.transform.width).toBe(80);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('commits a numbered copy without mutating the published preview snapshot', async () => {
    const { graph, staged } = harness();
    staged.preview(pathNode(), null);
    const preview = staged.node;
    expect(preview?.name).toBe('Path');
    const committed = await staged.commit('Create path');
    expect(committed?.name).toBe('Path 1');
    expect(graph.getNode(committed!.id)?.name).toBe('Path 1');
    expect(preview?.name).toBe('Path');
  });

  it('cancel and destroy only release projection state', () => {
    const { graph, localScene, commit, staged } = harness();
    staged.preview(pathNode(), null);

    staged.cancel();
    staged.destroy();

    expect(graph.getAllNodes().size).toBe(0);
    expect(commit).not.toHaveBeenCalled();
    expect(localScene.isEmpty()).toBe(true);
  });
});
