/**
 * Lives in the `dom` project (not `unit`) because the operation reads
 * `window.innerWidth` / `window.innerHeight` to centre the new frame in the
 * viewport, which only exists under jsdom.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { createPresetFrameFromViewport } from '@/features/editor/core/operations/interactive/createPresetFrameFromViewport';

let doc: WorkspaceDoc | null = null;

async function openDoc(): Promise<WorkspaceDoc> {
  const opened = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  doc = opened;
  setCurrentDoc(opened);
  attachSceneGraph(opened.getPages()[0].sceneGraph);
  return opened;
}

afterEach(async () => {
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({ activeTool: 'move' });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  if (doc) await doc.destroy();
  doc = null;
});

describe('createPresetFrameFromViewport', () => {
  it('creates a frame at the preset size, selects it, and returns to the move tool', async () => {
    const opened = await openDoc();
    useToolStore.setState({ activeTool: 'frame' });

    await createPresetFrameFromViewport({
      id: 'iphone-16',
      name: 'iPhone 16',
      width: 393,
      height: 852,
    });

    const frames = [
      ...opened.getPages()[0].sceneGraph.getAllNodes().values(),
    ].filter((node) => node.type === 'frame');

    expect(frames).toHaveLength(1);
    expect(frames[0].components.transform.width).toBe(393);
    expect(frames[0].components.transform.height).toBe(852);
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual([frames[0].id]);
    expect(useToolStore.getState().activeTool).toBe('move');
  });
});
