import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { captureCreationProperties } from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import {
  attachSceneGraph,
  createSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSelectionStore } from '@/features/editor/core/stores/selection';

setFlagsFromString('--expose_gc');
const collectGarbage = runInNewContext('gc') as () => void;

/** A WeakRef keeps its target until the current job ends, so give it a turn. */
async function isCollected(reference: WeakRef<object>): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    collectGarbage();
    if (reference.deref() === undefined) return true;
  }
  return false;
}

/** The main canvas's pair: both stores outlive every file shown through them. */
function setup() {
  const scene = createSceneStore();
  const selection = createSelectionStore(
    () => scene.getState().graph,
    (targets) => {
      const { graph } = scene.getState();
      return graph
        ? captureCreationProperties(targets, {
            graph,
            resolution: null,
            isTokenResolvable: () => false,
          })
        : null;
    },
    scene,
  );
  let detach: (() => void) | null = null;
  const show = (act: () => void) => {
    const graph: SceneGraph = WorkspaceTesting.createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    detach = attachSceneGraph(graph, scene);
    act();
    return new WeakRef<object>(graph);
  };
  const close = () => {
    detach?.();
    detach = null;
  };
  return { selection, show, close };
}

it.each([
  ['selected layers', [nodeSceneTarget('a')]],
  ['nothing selected', []],
])('lets go of a closed page left with %s', async (_, targets) => {
  const { selection, show, close } = setup();
  const reference = show(() => selection.getState().setSelection(targets));
  expect(await isCollected(reference)).toBe(false);

  close();
  expect(await isCollected(reference)).toBe(true);
  // The store that has to let go is itself still in use.
  selection.getState().clearSelection();
});

it('lets go of the page before the one now shown', async () => {
  const { selection, show, close } = setup();
  const first = show(() => selection.getState().clearSelection());
  const second = show(() => {});
  expect(await isCollected(first)).toBe(true);
  expect(await isCollected(second)).toBe(false);
  close();
  selection.getState().clearSelection();
});
