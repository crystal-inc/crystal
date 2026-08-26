import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalScene } from '@repo/engine/scene';
import { createAiFlowDemoCanvasSession } from '@/features/editor/ai-chat/aiFlowDemoCanvas';
import type { AiFlowDemoCanvasSessionDescriptor } from '@/features/editor/ai-chat/aiFlowDemoRun';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

const descriptors: readonly AiFlowDemoCanvasSessionDescriptor[] = [
  {
    taskId: 'task-1',
    subagent: { id: 'layout', label: 'Layout agent', color: '#2F6BFF' },
  },
  {
    taskId: 'task-1',
    subagent: { id: 'content', label: 'Content agent', color: '#8B5CF6' },
  },
  {
    taskId: 'task-1',
    subagent: { id: 'visual', label: 'Visual agent', color: '#F97316' },
  },
];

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
      width: 1200,
      height: 800,
      visible: { x: 300, y: 100, width: 800, height: 600 },
      reserved: { x: 0, y: 100, width: 1100, height: 600 },
    });
    useViewportStore.getState().setViewport({ x: 100, y: 50, scale: 2 });
  });

  afterEach(() => {
    setCurrentDoc(null);
    setCurrentLocalScene(null);
    useActivePageStore.getState().setActivePageId(null);
    useViewportStore.getState().resetViewport();
  });

  it('runs one create and resize script per descriptor against distinct targets', async () => {
    const sessions = descriptors.map((descriptor) =>
      createAiFlowDemoCanvasSession(descriptor, {
        pause: async () => undefined,
        runMotion: async ({ from, to, onFrame }) => {
          onFrame(from, 0);
          onFrame(to, 1);
        },
      }),
    );
    const controller = new AbortController();
    await Promise.all(
      sessions.map((session) =>
        session.play({
          signal: controller.signal,
          publishCursor: () => undefined,
        }),
      ),
    );

    const graph = useSceneStore.getState().graph!;
    const roots = graph.getRootIds().map((id) => graph.getNode(id)!);
    expect(roots.map((node) => node.name)).toEqual([
      'AI Flow — Layout',
      'AI Flow — Content',
      'AI Flow — Visual',
    ]);
    expect(roots.map((node) => node.components.transform)).toEqual([
      expect.objectContaining({ x: -152, y: 85, width: 280, height: 180 }),
      expect.objectContaining({ x: 160, y: 85, width: 280, height: 180 }),
      expect.objectContaining({ x: 472, y: 85, width: 280, height: 180 }),
    ]);
    expect(localScene.isEmpty()).toBe(true);
    for (const session of sessions) session.dispose();
  });

  it('publishes the exact pointer phase sequence for each create and resize gesture', async () => {
    const phaseChanges: string[] = [];
    const session = createAiFlowDemoCanvasSession(descriptors[0], {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }) => {
        onFrame(from, 0);
        onFrame(to, 1);
      },
    });

    await session.play({
      signal: new AbortController().signal,
      publishCursor: ({ phase }) => {
        if (phaseChanges.at(-1) !== phase) phaseChanges.push(phase);
      },
    });

    expect(phaseChanges).toEqual([
      'moving',
      'pressed',
      'dragging',
      'released',
      'moving',
      'pressed',
      'dragging',
      'released',
    ]);
    session.dispose();
  });

  it('restarts a subagent gesture after returning to its page', async () => {
    let motionCall = 0;
    const session = createAiFlowDemoCanvasSession(descriptors[0], {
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

    await session.play({
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });

    expect(useSceneStore.getState().graph!.getRootIds()).toHaveLength(1);
    expect(motionCall).toBeGreaterThan(3);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('keeps a user deletion that conflicts with a subagent resize', async () => {
    let motionCall = 0;
    const session = createAiFlowDemoCanvasSession(descriptors[0], {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }) => {
        motionCall += 1;
        onFrame(from, 0);
        if (motionCall === 3) {
          const graph = useSceneStore.getState().graph!;
          graph.removeNode(graph.getRootIds()[0]!);
        }
        onFrame(to, 1);
      },
    });

    await session.play({
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });

    expect(useSceneStore.getState().graph!.getRootIds()).toEqual([]);
    expect(localScene.isEmpty()).toBe(true);
  });
});
