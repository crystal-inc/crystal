import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionEventPayload } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { AgentCanvasActivity } from '@/features/agent/canvas/AgentCanvasActivity';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import { useCanvasActivitySessions } from '@/features/agent/hooks/useCanvasActivitySessions';
import { createFakeAgentSessionService } from '../_fakeAgentSessionService';

const SESSION = 'canvas-session';
const TURN = 'canvas-turn';
const TARGET = 'card';
const HASH = `sha256:${'a'.repeat(64)}`;
const documents: WorkspaceDoc[] = [];
const disposers: (() => void)[] = [];

afterEach(async () => {
  cleanup();
  for (const dispose of disposers.splice(0).reverse()) dispose();
  setCurrentLocalScene(null);
  useActivePageStore.getState().setActivePageId(null);
  for (const doc of documents.splice(0)) await doc.destroy();
  vi.restoreAllMocks();
});

async function setup(
  history?: (
    fake: ReturnType<typeof createFakeAgentSessionService>,
    pageId: string,
  ) => void,
) {
  const fake = createFakeAgentSessionService();
  disposers.push(fake.service.dispose);
  const doc = await WorkspaceTesting.open({
    workspaceId: `canvas-activity-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const pageId = page.id;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 100, y: 200, width: 600, height: 600 },
    }),
    id: 'parent',
  });
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 10, y: 20, width: 160, height: 80 },
      }),
      id: TARGET,
    },
    'parent',
  );
  useActivePageStore.getState().setActivePageId(pageId);
  disposers.push(attachSceneGraph(graph));
  useViewportStore.getState().setViewport({ x: 5, y: 7, scale: 2 });
  useCanvasViewportSizeStore.getState().setSize(1000, 1000);
  const visible = { x: 0, y: 0, width: 1000, height: 1000 };
  useCanvasViewportSizeStore.getState().setVisible(visible, visible);
  const head = createWorkspaceHeadController(doc.id);
  head.publishApplied({ generation: 1, serverSequence: 1, stateHash: HASH });
  disposers.push(workspaceHeadRegistry.publish(doc.id, head.store));
  history?.(fake, pageId);
  const view = render(
    <WorkspaceDocProvider value={doc}>
      <AgentSessionProvider service={fake.service}>
        <AgentCanvasActivity sessionIds={[SESSION]} />
      </AgentSessionProvider>
    </WorkspaceDocProvider>,
  );
  const emit = async (...payloads: AgentSessionEventPayload[]) => {
    await act(async () => fake.emit(SESSION, TURN, ...payloads));
  };
  const targets = (
    operation: 'edit' | 'remove' = 'edit',
    toolCallId = 'edit-tool',
  ): AgentSessionEventPayload => ({
    kind: 'tool.canvas-targets',
    toolCallId,
    targets: [{ operation, pageId, nodeIds: [TARGET] }],
  });
  const complete = (
    serverSequence?: number,
    toolCallId = 'edit-tool',
  ): AgentSessionEventPayload => ({
    kind: 'tool.completed',
    toolCallId,
    name: 'edit',
    subject: null,
    count: 1,
    changedIds: [TARGET],
    lint: null,
    ...(serverSequence === undefined ? {} : { serverSequence }),
  });
  const ready = async () => {
    await act(async () => fake.emit(SESSION, null, { kind: 'stream.ready' }));
    await waitFor(() =>
      expect(
        fake.service.timelines.getSnapshot(SESSION).readyAtMs,
      ).toBeDefined(),
    );
  };
  return {
    ...view,
    doc,
    fake,
    pageId,
    graph,
    head,
    emit,
    targets,
    complete,
    ready,
  };
}

function region(container: HTMLElement): HTMLDivElement {
  const element = container.querySelector<HTMLDivElement>(
    '.agent-canvas-region',
  );
  if (!element) throw new Error('Canvas activity region is missing');
  return element;
}

describe('AgentCanvasActivity', () => {
  it('drains historical work before stream.ready, then projects a live edit through the current scene and camera', async () => {
    const h = await setup((fake, pageId) => {
      fake.emit(SESSION, TURN, {
        kind: 'tool.canvas-targets',
        toolCallId: 'old-tool',
        targets: [{ operation: 'edit', pageId, nodeIds: [TARGET] }],
      });
    });
    await waitFor(() =>
      expect(
        h.fake.service.timelines.getSnapshot(SESSION).timeline.lastSeq,
      ).toBe(1),
    );
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
    await h.emit({
      kind: 'tool.completed',
      toolCallId: 'old-tool',
      name: 'edit',
      subject: null,
      count: 1,
      changedIds: [TARGET],
      lint: null,
    });
    await waitFor(() =>
      expect(
        h.fake.service.timelines.getSnapshot(SESSION).timeline.lastSeq,
      ).toBe(2),
    );
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
    await h.ready();
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();

    await h.emit(h.targets());
    expect(region(h.container).textContent).toBe('');
    expect(region(h.container).dataset.phase).toBe('working');
    expect(region(h.container).querySelector('.agent-canvas-trace')).toBeNull();
    expect(region(h.container).style).toMatchObject({
      left: '225px',
      top: '447px',
      width: '320px',
      height: '160px',
    });
    expect(
      region(h.container)
        .querySelector('.agent-canvas-rim')
        ?.getAttribute('points'),
    ).toBe('0,0 320,0 320,160 0,160');
    expect(
      region(h.container).querySelector('stop')?.getAttribute('style'),
    ).toContain('stop-color: var(--primary)');
    expect(
      region(h.container).querySelector('stop')?.getAttribute('stop-color'),
    ).toBeNull();

    await act(async () =>
      h.graph.updateComponent('parent', 'transform', { x: 120 }),
    );
    expect(region(h.container).style.left).toBe('265px');
    act(() =>
      useViewportStore.getState().setViewport({ x: 9, y: 11, scale: 1 }),
    );
    expect(region(h.container).style).toMatchObject({
      left: '139px',
      top: '231px',
      width: '160px',
      height: '80px',
    });
  });

  it('wires the canonical workspace sequence to the completion pulse', async () => {
    const h = await setup();
    await h.ready();
    await h.emit(h.targets());
    expect(region(h.container).dataset.phase).toBe('working');
    await h.emit(h.complete(8));
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();

    act(() =>
      h.head.publishApplied({
        generation: 1,
        serverSequence: 7,
        stateHash: HASH,
      }),
    );
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
    act(() =>
      h.head.publishApplied({
        generation: 1,
        serverSequence: 8,
        stateHash: HASH,
      }),
    );
    expect(region(h.container).dataset.phase).toBe('settled');
  });

  it('keeps the removing outline through commit waiting and reprojects its deleted world geometry', async () => {
    const h = await setup();
    await h.ready();
    await h.emit(h.targets('remove'));
    expect(region(h.container).dataset.operation).toBe('remove');
    expect(region(h.container).style.left).toBe('225px');
    await h.emit(h.complete(8));
    expect(region(h.container).dataset.operation).toBe('remove');
    await act(async () => h.graph.removeNode(TARGET));
    expect(h.graph.getNode(TARGET)).toBeUndefined();
    act(() =>
      useViewportStore.getState().setViewport({ x: 9, y: 11, scale: 1 }),
    );
    expect(region(h.container).dataset.operation).toBe('remove');

    act(() =>
      h.head.publishApplied({
        generation: 1,
        serverSequence: 8,
        stateHash: HASH,
      }),
    );
    expect(region(h.container).dataset.phase).toBe('settled');
    expect(region(h.container).style).toMatchObject({
      left: '119px',
      top: '231px',
      width: '160px',
      height: '80px',
    });
  });

  it('uses authoritative removal geometry when realtime deletion arrives before the tool metadata', async () => {
    const h = await setup();
    await h.ready();
    await act(async () => h.graph.removeNode(TARGET));
    expect(h.graph.getNode(TARGET)).toBeUndefined();
    await h.emit({
      kind: 'tool.canvas-targets',
      toolCallId: 'remove-tool',
      targets: [
        {
          operation: 'remove',
          pageId: h.pageId,
          nodeIds: [TARGET],
          removedGeometry: [
            {
              nodeId: TARGET,
              points: [
                { x: 110, y: 220 },
                { x: 270, y: 220 },
                { x: 270, y: 300 },
                { x: 110, y: 300 },
              ],
            },
          ],
        },
      ],
    });
    expect(region(h.container).dataset.operation).toBe('remove');
    expect(region(h.container).style.left).toBe('225px');
    await h.emit({
      kind: 'tool.canvas-committed',
      toolCallId: 'remove-tool',
      serverSequence: 8,
    });
    expect(region(h.container).dataset.operation).toBe('remove');
    act(() =>
      useViewportStore.getState().setViewport({ x: 9, y: 11, scale: 1 }),
    );
    act(() =>
      h.head.publishApplied({
        generation: 1,
        serverSequence: 8,
        stateHash: HASH,
      }),
    );
    expect(region(h.container).dataset.phase).toBe('settled');
    expect(region(h.container).style).toMatchObject({
      left: '119px',
      top: '231px',
      width: '160px',
      height: '80px',
    });
  });

  it('wires a failure cue and cancels only the affected child before root cancellation', async () => {
    const h = await setup();
    await h.ready();
    await h.emit(h.targets());
    await h.emit({
      kind: 'tool.failed',
      toolCallId: 'edit-tool',
      name: 'edit',
      code: 'tool-failed',
    });
    expect(region(h.container).dataset.phase).toBe('error');
    await h.emit(h.targets('edit', 'edit-tool'));
    await act(async () =>
      h.fake.emitChild(
        SESSION,
        'child-turn',
        ['child'],
        h.targets('edit', 'child-tool'),
      ),
    );
    expect(h.container.querySelectorAll('.agent-canvas-region')).toHaveLength(
      2,
    );
    await act(async () =>
      h.fake.emitChild(SESSION, 'child-turn', ['child'], {
        kind: 'turn.cancelled',
      }),
    );
    expect(h.container.querySelectorAll('.agent-canvas-region')).toHaveLength(
      1,
    );
    await h.emit({ kind: 'turn.cancelled' });
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
  });

  it('releases the shared stream and geometry subscriptions when the overlay unmounts during a completion pulse', async () => {
    const h = await setup();
    const released: ReturnType<typeof vi.fn>[] = [];
    const original = h.graph.subscribeNodes.bind(h.graph);
    vi.spyOn(h.graph, 'subscribeNodes').mockImplementation((ids, listener) => {
      const unsubscribe = vi.fn(original(ids, listener));
      released.push(unsubscribe);
      return unsubscribe;
    });
    await h.ready();
    await h.emit(h.targets());
    expect(region(h.container).dataset.phase).toBe('working');
    expect(released).toHaveLength(2);
    await h.emit(h.complete());
    expect(region(h.container).dataset.phase).toBe('settled');

    h.unmount();
    for (const unsubscribe of released)
      expect(unsubscribe).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(
        h.fake.service.timelines.getSnapshot(SESSION).timeline.lastSeq,
      ).toBe(0),
    );
    await h.emit(h.targets());
    expect(h.fake.service.timelines.getSnapshot(SESSION).timeline.lastSeq).toBe(
      0,
    );
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
  });

  it('reconciles ongoing work when switching pages and never replays a completion pulse on return', async () => {
    const h = await setup();
    await h.ready();
    await h.emit(h.targets());
    const secondId = h.doc.addPage('Second');
    const second = h.doc.getPages().find((page) => page.id === secondId)!;
    let releaseSecond: (() => void) | undefined;
    act(() => {
      useActivePageStore.getState().setActivePageId(secondId);
      releaseSecond = attachSceneGraph(second.sceneGraph);
    });
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
    act(() => {
      releaseSecond?.();
      disposers.push(attachSceneGraph(h.graph));
      useActivePageStore.getState().setActivePageId(h.pageId);
    });
    expect(region(h.container).dataset.phase).toBe('working');
    act(() => {
      useActivePageStore.getState().setActivePageId(secondId);
      releaseSecond = attachSceneGraph(second.sceneGraph);
    });
    await h.emit(h.complete());
    act(() => {
      releaseSecond?.();
      disposers.push(attachSceneGraph(h.graph));
      useActivePageStore.getState().setActivePageId(h.pageId);
    });
    expect(h.container.querySelector('.agent-canvas-region')).toBeNull();
  });

  it('retains the mounted session when running flips false during a pending commit and pulse', async () => {
    const h = await setup();
    function SelectionHarness({ running }: { running: boolean }) {
      const selected = useCanvasActivitySessions(
        [{ id: SESSION, running }],
        null,
      );
      return <AgentCanvasActivity {...selected} />;
    }
    const content = (running: boolean) => (
      <WorkspaceDocProvider value={h.doc}>
        <AgentSessionProvider service={h.fake.service}>
          <SelectionHarness running={running} />
        </AgentSessionProvider>
      </WorkspaceDocProvider>
    );
    h.rerender(content(true));
    await h.ready();
    await h.emit(h.targets());
    await h.emit(h.complete(8));
    h.rerender(content(false));
    expect(
      h.fake.service.timelines.getSnapshot(SESSION).readyAtMs,
    ).toBeDefined();
    act(() =>
      h.head.publishApplied({
        generation: 1,
        serverSequence: 8,
        stateHash: HASH,
      }),
    );
    expect(region(h.container).dataset.phase).toBe('settled');
  });
});
