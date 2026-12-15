import { createDefaultStroke } from '@repo/paint';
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
  it('updates the live drawing when its tool stroke changes, with one final write and no lingering subscription', async () => {
    const graph = createStandaloneSceneGraph();
    const localScene = new LocalScene(graph);
    const commit = vi.fn(
      async (_label: string, action: (scene: typeof graph) => void) =>
        action(graph),
    );
    let stroke = createDefaultStroke();
    let refresh: () => void = () => {};
    const unsubscribe = vi.fn();
    const state = testCanvasStateProvider(graph, {
      commit,
      drawingStroke: {
        get: () => stroke,
        subscribe: (_tool: string, listener: () => void) => {
          refresh = listener;
          return unsubscribe;
        },
      },
    });
    const staged = new StagedPathCreation({ state, localScene });
    const node = pathNode();
    staged.preview(node, null);
    stroke = {
      ...stroke,
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 0.65,
    };
    refresh();
    expect(
      localScene.getEffectiveNode(node.id)?.components.strokes?.strokes[0],
    ).toEqual(stroke);
    expect(commit).not.toHaveBeenCalled();
    staged.preview(node, null);
    await staged.commit('Create path');
    expect(
      graph.getNode(node.id)?.components.strokes?.strokes[0],
    ).toMatchObject(stroke);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    const other = new StagedPathCreation({ state, localScene, tool: 'pencil' });
    other.preview(pathNode(), null);
    other.cancel();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledTimes(1);
  });
  it('only updates the preview until it commits the latest path once', async () => {
    const { graph, localScene, commit, staged } = harness();
    const initial = pathNode();
    const latest = structuredClone(initial);
    latest.components.transform = { ...latest.components.transform, width: 80 };

    staged.preview(initial, null);
    expect(graph.getAllNodes().size).toBe(0);
    expect(localScene.getEffectiveNode(initial.id)).toEqual(initial);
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
