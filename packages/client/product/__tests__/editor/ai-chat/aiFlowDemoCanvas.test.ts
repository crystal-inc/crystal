import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createAiFlowDemoCanvasSession } from '@/features/editor/ai-chat/aiFlowDemoCanvas';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

describe('createAiFlowDemoCanvasSession', () => {
  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `ai-flow-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    useSceneStore.setState({ graph: createStandaloneSceneGraph() } as never);
    useCanvasViewportSizeStore.setState({
      width: 1_200,
      height: 800,
      visible: { x: 300, y: 100, width: 800, height: 600 },
      reserved: { x: 0, y: 100, width: 1_100, height: 600 },
    });
    useViewportStore.getState().setViewport({ x: 100, y: 50, scale: 2 });
  });

  afterEach(() => {
    setCurrentDoc(null);
    useViewportStore.getState().resetViewport();
  });

  it('adds two permanent roots around the center of the visible canvas', async () => {
    const session = createAiFlowDemoCanvasSession();

    await session.addBatch(1);
    await session.addBatch(2);

    const graph = useSceneStore.getState().graph!;
    const roots = graph.getRootIds().map((id) => graph.getNode(id)!);
    expect(roots.map((node) => node.name)).toEqual([
      'AI Flow — Structure',
      'AI Flow — Visual',
    ]);
    expect(roots.map((node) => node.components.transform)).toEqual([
      expect.objectContaining({ x: 4, y: 85, width: 280, height: 180 }),
      expect.objectContaining({ x: 316, y: 85, width: 280, height: 180 }),
    ]);
  });
});
