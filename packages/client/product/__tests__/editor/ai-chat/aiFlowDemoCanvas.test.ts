import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalScene } from '@repo/engine/scene';
import { createAiFlowDemoCanvasSession } from '@/features/editor/ai-chat/aiFlowDemoCanvas';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

describe('createAiFlowDemoCanvasSession', () => {
  let localScene: LocalScene;
  let activePageId: string;

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `ai-flow-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph } as never);
    localScene = new LocalScene(graph);
    setCurrentLocalScene(localScene);
    activePageId = doc.getPages()[0]!.id;
    useActivePageStore.getState().setActivePageId(activePageId);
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
    setCurrentLocalScene(null);
    useActivePageStore.getState().setActivePageId(null);
    useViewportStore.getState().resetViewport();
  });

  it('plays create and resize gestures before leaving two final roots', async () => {
    const phases: string[] = [];
    const session = createAiFlowDemoCanvasSession('task-1', {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }) => {
        onFrame(from, 0);
        onFrame(
          { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
          0.5,
        );
        onFrame(to, 1);
      },
    });
    const controller = new AbortController();
    const playback = {
      signal: controller.signal,
      publishCursor: (frame: { phase: string }) => phases.push(frame.phase),
    };

    await session.playBatch(1, playback);
    await session.playBatch(2, playback);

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
    expect(phases).toContain('moving');
    expect(phases).toContain('pressed');
    expect(phases).toContain('dragging');
    expect(phases).toContain('released');
    expect(localScene.isEmpty()).toBe(true);

    session.dispose();
  });

  it('restarts a transient creation gesture after returning to its page', async () => {
    let motionCall = 0;
    const session = createAiFlowDemoCanvasSession('task-page-pause', {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }) => {
        motionCall += 1;
        if (motionCall === 2) {
          useActivePageStore.getState().setActivePageId('another-page');
          queueMicrotask(() =>
            useActivePageStore.getState().setActivePageId(activePageId),
          );
        }
        onFrame(from, 0);
        onFrame(to, 1);
      },
    });

    await session.playBatch(1, {
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });

    const graph = useSceneStore.getState().graph!;
    expect(graph.getRootIds()).toHaveLength(1);
    expect(motionCall).toBeGreaterThan(3);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('keeps a user deletion that conflicts with the AI resize', async () => {
    let motionCall = 0;
    const session = createAiFlowDemoCanvasSession('task-user-conflict', {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }) => {
        motionCall += 1;
        onFrame(from, 0);
        if (motionCall === 3) {
          const graph = useSceneStore.getState().graph!;
          const nodeId = graph.getRootIds()[0]!;
          graph.removeNode(nodeId);
        }
        onFrame(to, 1);
      },
    });

    await session.playBatch(1, {
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });

    expect(useSceneStore.getState().graph!.getRootIds()).toEqual([]);
    expect(localScene.isEmpty()).toBe(true);
  });
});
