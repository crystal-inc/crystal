import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createAiFlowDemoCanvasSession } from '@/features/editor/ai-chat/aiFlowDemoCanvas';
import type { AiFlowMotionInput } from '@/features/editor/ai-chat/aiFlowDemoMotion';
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
    compositionId: 'composition-app',
  },
  {
    taskId: 'task-1',
    subagent: { id: 'content', label: 'Content agent', color: '#8B5CF6' },
    compositionId: 'composition-app',
  },
  {
    taskId: 'task-1',
    subagent: { id: 'visual', label: 'Visual agent', color: '#F97316' },
    compositionId: 'composition-app',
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

  it('builds one realistic editable app from the three subagents', async () => {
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
    expect(graph.getRootIds()).toEqual(['composition-app']);
    const frame = graph.getNode('composition-app')!;
    expect(frame).toMatchObject({
      type: 'frame',
      name: 'Flow demo — Orbit workspace',
      parentId: null,
      components: {
        transform: { x: 189, y: 60, width: 360, height: 230 },
      },
    });

    const children = graph.getChildren(frame.id);
    const sidebar = children.find((node) => node.name === 'Orbit — Sidebar')!;
    const workspace = children.find(
      (node) => node.name === 'Orbit — Workspace',
    )!;
    expect([sidebar.type, workspace.type]).toEqual(['frame', 'frame']);
    expect([sidebar.parentId, workspace.parentId]).toEqual([
      frame.id,
      frame.id,
    ]);

    const workspaceChildren = graph.getChildren(workspace.id);
    expect(workspaceChildren.map((node) => node.name)).toEqual(
      expect.arrayContaining([
        'Orbit — Header',
        'Orbit — Launch week',
        'Orbit — Team pulse',
        'Orbit — Recent activity',
      ]),
    );

    const descendants = [
      ...graph.getChildren(sidebar.id),
      ...workspaceChildren,
      ...workspaceChildren.flatMap((node) => graph.getChildren(node.id)),
    ];
    const copy = descendants
      .filter((node) => node.type === 'text')
      .map((node) =>
        JSON.stringify(textFragmentToPmJson(node.components.text!.doc)),
      )
      .join(' ');
    expect(copy).toContain('Orbit');
    expect(copy).toContain('Studio pulse');
    expect(copy).toContain('Launch week');
    expect(descendants.some((node) => node.type === 'path')).toBe(false);
    expect(localScene.isEmpty()).toBe(true);
    for (const session of sessions) session.dispose();
  });

  it('publishes one exact pointer gesture for every layout element', async () => {
    const phaseChanges: string[] = [];
    const movingTilts: number[] = [];
    const motionPaths: Array<AiFlowMotionInput['path']> = [];
    const nodeCountsBeforeGestures: number[] = [];
    const session = createAiFlowDemoCanvasSession(descriptors[0], {
      pause: async () => undefined,
      runMotion: async ({ from, to, path, onFrame }) => {
        motionPaths.push(path);
        onFrame(from, 0, { speed: 0, tilt: 0 });
        onFrame(to, 1, { speed: 0, tilt: path === 'natural' ? 6 : 4 });
      },
    });

    await session.play({
      signal: new AbortController().signal,
      publishCursor: ({ phase, tilt }) => {
        if (phase === 'moving' && tilt !== undefined) movingTilts.push(tilt);
        if (phaseChanges.at(-1) === phase) return;
        phaseChanges.push(phase);
        if (phase === 'moving') {
          nodeCountsBeforeGestures.push(
            useSceneStore.getState().graph!.getAllNodes().size,
          );
        }
      },
    });

    expect(phaseChanges).toEqual(
      Array.from({ length: 6 }, () => [
        'moving',
        'pressed',
        'dragging',
        'released',
      ]).flat(),
    );
    expect(motionPaths).toEqual(
      Array.from({ length: 6 }, () => ['natural', 'direct']).flat(),
    );
    expect(movingTilts).toContain(6);
    expect([
      ...nodeCountsBeforeGestures,
      useSceneStore.getState().graph!.getAllNodes().size,
    ]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    session.dispose();
  });

  it('creates every content layer with its own gesture and adds only text', async () => {
    const instantOptions = {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }: AiFlowMotionInput) => {
        onFrame(from, 0);
        onFrame(to, 1);
      },
    };
    const layout = createAiFlowDemoCanvasSession(
      descriptors[0],
      instantOptions,
    );
    await layout.play({
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });
    const graph = useSceneStore.getState().graph!;
    const beforeIds = new Set(graph.getAllNodes().keys());
    const phaseChanges: string[] = [];
    const content = createAiFlowDemoCanvasSession(
      descriptors[1],
      instantOptions,
    );

    await content.play({
      signal: new AbortController().signal,
      publishCursor: ({ phase }) => {
        if (phaseChanges.at(-1) !== phase) phaseChanges.push(phase);
      },
    });

    const addedNodes = [...graph.getAllNodes().values()].filter(
      ({ id }) => !beforeIds.has(id),
    );
    expect(phaseChanges).toEqual(
      Array.from({ length: 11 }, () => [
        'moving',
        'pressed',
        'dragging',
        'released',
      ]).flat(),
    );
    expect(addedNodes).toHaveLength(11);
    expect(new Set(addedNodes.map(({ type }) => type))).toEqual(
      new Set(['text']),
    );
    layout.dispose();
    content.dispose();
  });

  it('creates every visual detail with its own gesture and no text layers', async () => {
    let visualDurationMs = 0;
    const instantOptions = {
      pause: async () => undefined,
      runMotion: async ({ from, to, onFrame }: AiFlowMotionInput) => {
        onFrame(from, 0);
        onFrame(to, 1);
      },
    };
    const layout = createAiFlowDemoCanvasSession(
      descriptors[0],
      instantOptions,
    );
    await layout.play({
      signal: new AbortController().signal,
      publishCursor: () => undefined,
    });
    const graph = useSceneStore.getState().graph!;
    const beforeIds = new Set(graph.getAllNodes().keys());
    const phaseChanges: string[] = [];
    const visual = createAiFlowDemoCanvasSession(descriptors[2], {
      pause: async (delayMs) => {
        visualDurationMs += delayMs;
      },
      runMotion: async ({ from, to, durationMs, onFrame }) => {
        visualDurationMs += durationMs;
        onFrame(from, 0);
        onFrame(to, 1);
      },
    });

    await visual.play({
      signal: new AbortController().signal,
      publishCursor: ({ phase }) => {
        if (phaseChanges.at(-1) !== phase) phaseChanges.push(phase);
      },
    });

    const addedNodes = [...graph.getAllNodes().values()].filter(
      ({ id }) => !beforeIds.has(id),
    );
    expect(phaseChanges).toEqual(
      Array.from({ length: 12 }, () => [
        'moving',
        'pressed',
        'dragging',
        'released',
      ]).flat(),
    );
    expect(addedNodes).toHaveLength(12);
    expect(new Set(addedNodes.map(({ type }) => type))).toEqual(
      new Set(['rect', 'ellipse']),
    );
    expect(visualDurationMs).toBeGreaterThanOrEqual(19_000);
    expect(visualDurationMs).toBeLessThanOrEqual(21_000);
    layout.dispose();
    visual.dispose();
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
});
