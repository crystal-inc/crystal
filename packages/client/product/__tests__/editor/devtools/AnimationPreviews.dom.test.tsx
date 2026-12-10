import {
  resolveBoxLabelPlacementFromCorners,
  projectBoxLabelPlacement,
  boxLabelBounds,
  containerLabelAccessoryPlacement,
  CONTAINER_WORKING_INDICATOR_SIZE_PX,
  type CanvasAnimationInstance,
} from '@repo/renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { readAgentCanvasGeometry } from '@/features/agent/ui/agentCanvasGeometry';
import userEvent from '@testing-library/user-event';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { AgentCanvasOverlay } from '@/features/agent/ui/AgentCanvasOverlay';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { PageAgentWorkIndicator } from '@/features/agent/ui/PageAgentWorkIndicator';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../features/agent/_fakeAgentSessionService';
import { AnimationsTab } from '@/features/editor/devtools/tabs/animations/AnimationsTab';
import {
  readAnimationPreviewTarget,
  subscribeAnimationPreviewTarget,
} from '@/features/editor/devtools/tabs/animations/animationPreviewTarget';

const canvasInstances = new Map<
  HTMLElement,
  readonly CanvasAnimationInstance[]
>();
const instances = (host: HTMLElement) => canvasInstances.get(host) ?? [];
const loader = (host: HTMLElement) =>
  instances(host).find((item) => item.clipId === 'loader');
const outlinePoints = (host: HTMLElement) => {
  const value = outline(host);
  return value?.placement.kind === 'world'
    ? value.placement.quad
        .reduce<string[]>(
          (points, n, index, quad) =>
            index % 2 ? points : [...points, `${n},${quad[index + 1]}`],
          [],
        )
        .join(' ')
    : undefined;
};
const releases: (() => void | Promise<void>)[] = [];
beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(async () => {
  cleanup();
  for (const release of releases.splice(0).reverse()) await release();
  document
    .querySelectorAll('[data-canvas-view]')
    .forEach((element) => element.remove());
  canvasInstances.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'preview-' + crypto.randomUUID(),
  });
  releases.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const frame = {
    ...createNode('frame', {
      transform: { x: 10, y: 20, width: 200, height: 100 },
    }),
    name: 'Preview frame',
  };
  const child = createNode('rect', { transform: { width: 40, height: 20 } });
  page.sceneGraph.addNode(frame);
  page.sceneGraph.addNode(child, frame.id);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'preview-main',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'preview-main' },
    },
    () => true,
  );
  releases.push(() => view.close());
  const space = createEditorSpace();
  releases.push(space.register(view.session.content));
  releases.push(mainCanvasSession.publish({ session: view.session, space }));
  const host = document.createElement('div');
  host.dataset.canvasView = view.session.descriptor.viewId;
  view.session.binding.state.viewport
    .getState()
    .setViewport({ x: 0, y: 0, scale: 1 });
  document.body.append(host);
  view.session.binding.state.selection
    .getState()
    .select(nodeSceneTarget(child.id));
  const fake = createFakeAgentSessionService({
    sessions: ['first-task', 'second-task'].map((sessionId) => ({
      sessionId,
      documentId: doc.id,
      title: sessionId,
      lastTurn: null,
      model: {
        id: SCRIPTED_MODEL.id,
        executionLocation: SCRIPTED_MODEL.executionLocation,
      },
      createdAt: new Date(0).toISOString(),
    })),
  });
  releases.push(() => fake.service.dispose());
  const renderCanvas = (session: CanvasSession, container: HTMLElement) => {
    // Headless render-host boundary: supply the label readback now consumed by
    // the real overlay. Fixture frames are upright; scene geometry stays real.
    releases.push(
      session.attachRenderer(
        {
          id: session.descriptor.viewId,
          canvasAnimations: {
            acquire: () => ({
              set: (values) => {
                canvasInstances.set(container, values);
              },
              dispose: () => {
                canvasInstances.set(container, []);
              },
            }),
          },
          beginReset: async () => {},
          endReset() {},
          resync() {},
          settleApplied: async () => true,
          containerLabels: {
            subscribe: () => () => {},
            setWorkingFrames: () => {},
            readWorkingIndicator(id) {
              const label = this.read(id);
              return label
                ? containerLabelAccessoryPlacement(
                    label,
                    CONTAINER_WORKING_INDICATOR_SIZE_PX,
                  )
                : null;
            },
            read(id) {
              const q = readAgentCanvasGeometry(session, id);
              if (!q) return null;
              const worldPlacement = resolveBoxLabelPlacementFromCorners(q, {
                side: 'top',
                align: 'start',
                gapPx: 6,
              });
              if (!worldPlacement) return null;
              const placement = projectBoxLabelPlacement(
                worldPlacement,
                session.state.getViewport(),
              );
              return {
                worldPlacement,
                placement,
                bounds: boxLabelBounds(placement, { width: 80, height: 11 }),
                opacity: 1,
              };
            },
          },
        },
        null,
      ),
    );
    return render(
      <AgentSessionProvider service={fake.service}>
        <CanvasSessionProvider value={session}>
          <AgentCanvasOverlay />
        </CanvasSessionProvider>
      </AgentSessionProvider>,
      { container },
    );
  };
  renderCanvas(view.session, host);
  const renderPanel = () =>
    render(
      <AgentSessionProvider service={fake.service}>
        <AnimationsTab />
      </AgentSessionProvider>,
    );
  return {
    doc,
    page,
    // As stored: the graph names each collection item on add.
    frame: page.sceneGraph.getNode(frame.id)!,
    child: page.sceneGraph.getNode(child.id)!,
    view,
    space,
    host,
    fake,
    renderCanvas,
    renderPanel,
  };
}
const outline = (host: HTMLElement) =>
  instances(host).find((item) => item.clipId === 'outline') ?? null;

it('chooses the containing frame and uses the product read scan, then clears a finished run', async () => {
  const f = await fixture();
  const original = JSON.stringify([...f.page.sceneGraph.getAllNodes()]);
  f.renderPanel();
  expect(screen.getByText('Preview frame')).toBeTruthy();
  expect(
    screen.queryByRole('combobox', { name: 'Animation working duration' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  expect(
    instances(f.host).find((item) => item.clipId === 'read') ?? null,
  ).not.toBeNull();
  expect(instances(f.host).some((item) => item.clipId === 'read')).toBe(true);
  expect(!loader(f.host)).toBe(true);
  act(() => vi.advanceTimersByTime(3500));
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
  expect(screen.getByRole('status', { name: '' }).textContent).toBe('Idle');
  expect(JSON.stringify([...f.page.sceneGraph.getAllNodes()])).toBe(original);
});

it('interpolates resize on the outline while preserving the actual scene and selection', async () => {
  const f = await fixture();
  const original = JSON.stringify([...f.page.sceneGraph.getAllNodes()]);
  const selection = f.view.session.binding.state.selection.getState().selection;
  f.renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'Resize' }));
  const before = outlinePoints(f.host);
  expect(before).toBe('10,20 210,20 210,120 10,120');
  act(() => vi.advanceTimersByTime(300));
  expect(outlinePoints(f.host)).not.toBe(before);
  expect(JSON.stringify([...f.page.sceneGraph.getAllNodes()])).toBe(original);
  expect(f.view.session.binding.state.selection.getState().selection).toBe(
    selection,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
});

it('collapses the delete outline without removing the frame or children', async () => {
  const f = await fixture();
  f.renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  const before = outlinePoints(f.host);
  expect(before).toBeTruthy();
  act(() => vi.advanceTimersByTime(160));
  expect(outlinePoints(f.host)).not.toBe(before);
  act(() => vi.advanceTimersByTime(180));
  expect(outline(f.host)).toBeNull();
  expect(f.page.sceneGraph.getNode(f.frame.id)).toEqual(f.frame);
  expect(f.page.sceneGraph.getNode(f.child.id)).toEqual({
    ...f.child,
    parentId: f.frame.id,
  });
});

it('keeps loading until stopped and disposes previews on selection change or tab unmount', async () => {
  const f = await fixture();
  const ui = f.renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'Loading' }));
  act(() => vi.advanceTimersByTime(10000));
  expect(!loader(f.host)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Look' }));
  expect(
    instances(f.host).filter((item) => item.clipId === 'loader'),
  ).toHaveLength(1);
  act(() => f.view.session.binding.state.selection.getState().clearSelection());
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
  expect(
    screen.getByRole('button', { name: 'Read' }).hasAttribute('disabled'),
  ).toBe(true);
  act(() =>
    f.view.session.binding.state.selection
      .getState()
      .select(nodeSceneTarget(f.frame.id)),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  ui.unmount();
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
  const activity = f.fake.service.canvas.peek(f.doc)!;
  cleanup();
  expect(f.host.querySelector('.agent-canvas-overlay')).toBeNull();
  act(() => vi.advanceTimersByTime(10000));
  expect(activity.getSnapshot().runs).toHaveLength(0);
});

it('targets the focused side canvas and cleans up when that view closes', async () => {
  const f = await fixture();
  const sidePage = f.doc.getPage(f.doc.addPage('Side'))!;
  const frame = {
    ...createNode('frame', { transform: { width: 300, height: 200 } }),
    name: 'Side frame',
  };
  sidePage.sceneGraph.addNode(frame);
  const side = createPageCanvasSession(
    f.doc,
    sidePage,
    {
      viewId: 'preview-side',
      paneId: 'side',
      resource: { kind: 'canvas', key: 'preview-side' },
    },
    () => true,
  );
  releases.push(() => side.close());
  releases.push(f.space.register(side.session.content));
  const sideHost = document.createElement('div');
  sideHost.dataset.canvasView = side.session.descriptor.viewId;
  document.body.append(sideHost);
  f.renderCanvas(side.session, sideHost);
  f.renderPanel();
  act(() => {
    side.session.binding.state.selection
      .getState()
      .select(nodeSceneTarget(frame.id));
    f.space.focus(side.session.descriptor.viewId);
  });
  expect(screen.getByText('Side frame')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Loading' }));
  expect(!loader(sideHost)).toBe(false);
  expect(!loader(f.host)).toBe(true);
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(1);
  act(() => side.close());
  expect(f.fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
});

it('anchors loading above the outermost frame while the scan targets a nested frame', async () => {
  const f = await fixture();
  const nested = {
    ...createNode('frame', {
      transform: { x: 50, y: 40, width: 60, height: 40 },
    }),
    name: 'Nested frame',
  };
  f.page.sceneGraph.addNode(nested, f.frame.id);
  const storedNested = f.page.sceneGraph.getNode(nested.id)!;
  f.view.session.binding.state.selection
    .getState()
    .select(nodeSceneTarget(nested.id));
  f.renderPanel();
  expect(screen.getByText('Nested frame')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Loading' }));
  expect(loader(f.host)?.placement).toMatchObject({
    kind: 'screen',
    worldAnchor: [210, 20],
    offsetCssPx: [-8, -15.5],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  expect(outlinePoints(f.host)).toBe(
    readAgentCanvasGeometry(f.view.session, nested.id)!
      .map((p) => `${p.x},${p.y}`)
      .join(' '),
  );
  expect(f.page.sceneGraph.getNode(nested.id)).toEqual(storedNested);
  expect(storedNested.parentId).toBe(f.frame.id);
});

it('publishes devtools work to the document activity used by page chrome and clears it on Stop', async () => {
  const f = await fixture();
  vi.useRealTimers();
  const fake = f.fake;
  const user = userEvent.setup();
  render(
    <AgentSessionProvider service={fake.service}>
      <PageAgentWorkIndicator document={f.doc} pageId={f.page.id} />
      <PageAgentWorkIndicator document={f.doc} pageId='other-page' />
      <TaskAgentWorkIndicator
        document={f.doc}
        sessionId='first-task'
        running={false}
      />
      <TaskAgentWorkIndicator
        document={f.doc}
        sessionId='second-task'
        running={false}
      />
      <AnimationsTab />
    </AgentSessionProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Loading' }));
  expect(
    screen
      .getByRole('status', { name: 'Agent working' })
      .getAttribute('data-agent-page'),
  ).toBe(f.page.id);
  expect(fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(1);
  expect(document.querySelectorAll('[data-ai-flow-task-loading]')).toHaveLength(
    1,
  );
  expect(
    fake.service.canvas.peek(f.doc)!.getSnapshot().runs[0]!.taskSessionId,
  ).toBe('first-task');
  expect(
    instances(f.host).filter((item) => item.clipId === 'loader'),
  ).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Stop' }));
  expect(screen.queryByRole('status', { name: 'Agent working' })).toBeNull();
  expect(fake.service.canvas.peek(f.doc)!.getSnapshot().runs).toHaveLength(0);
  expect(document.querySelector('[data-ai-flow-task-loading]')).toBeNull();
});

it('runs each animation preview through the shared canvas and retires it on tab unmount', async () => {
  const f = await fixture();
  const original = JSON.stringify([...f.page.sceneGraph.getAllNodes()]);
  const store = f.fake.service.canvas.peek(f.doc)!;
  const selection = f.view.session.binding.state.selection;
  const originalSelection = selection.getState().selection;
  const expectedTargets = [nodeSceneTarget(f.child.id)];
  for (const name of [
    'Read',
    'Look',
    'Review',
    'Create',
    'Edit',
    'Resize',
    'Delete',
  ]) {
    // The tab owns a fresh player per preview. Keep the actual canvas, and
    // settle the preceding run's visual tail before admitting the next one.
    expect(store.getSnapshot().runs, name).toHaveLength(0);
    expect(loader(f.host), name).toBeUndefined();
    expect(outline(f.host), name).toBeNull();
    expect([...selection.getState().selection.targets.values()], name).toEqual(
      expectedTargets,
    );
    expect(readAnimationPreviewTarget()?.frameId, name).toBe(f.frame.id);
    const ui = render(
      <AgentSessionProvider service={f.fake.service}>
        <PageAgentWorkIndicator document={f.doc} pageId={f.page.id} />
        <AnimationsTab />
      </AgentSessionProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name }));
    expect(selection.getState().selection, name).toBe(originalSelection);
    expect(
      screen.getByRole('status', { name: 'Agent working' }),
      name,
    ).toBeTruthy();
    expect(!loader(f.host), name).toBe(name === 'Read');
    expect(outline(f.host), name).not.toBeNull();
    expect(f.host.querySelectorAll('.agent-canvas-overlay'), name).toHaveLength(
      1,
    );
    expect(JSON.stringify([...f.page.sceneGraph.getAllNodes()]), name).toBe(
      original,
    );
    ui.unmount();
    expect(store.getSnapshot().runs, name).toHaveLength(0);
    act(() => vi.advanceTimersByTime(3500));
    expect(selection.getState().selection, name).toBe(originalSelection);
    expect([...selection.getState().selection.targets.values()], name).toEqual(
      expectedTargets,
    );
    expect(readAnimationPreviewTarget()?.frameId, name).toBe(f.frame.id);
  }
});

it('stopping a preview does not clear a concurrent real agent run', async () => {
  const f = await fixture();
  vi.useRealTimers();
  const user = userEvent.setup();
  f.renderPanel();
  const store = f.fake.service.canvas.peek(f.doc)!;
  act(() => {
    store.notePending('real-session', 'real-turn', [f.frame.id], f.page.id, {
      frameWork: true,
    });
    store.ready('real-session');
  });
  await user.click(screen.getByRole('button', { name: 'Loading' }));
  expect(store.getSnapshot().runs).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Stop' }));
  expect(store.getSnapshot().runs.map((run) => run.key)).toEqual([
    'real-session:real-turn',
  ]);
  expect(!loader(f.host)).toBe(false);
});

it('settles fresh animation target subscriptions after canonical create, edit and delete', async () => {
  const f = await fixture();
  releases.push(f.view.attach());
  const graph = f.page.sceneGraph;
  const readGraph = () => JSON.stringify([...graph.getAllNodes()]);
  const originalGraph = readGraph();
  const originalName = f.frame.name;
  const added = createNode('rect');
  const mutations = [
    {
      name: 'create',
      apply: () => graph.addNode(added, f.frame.id),
      verify: () => expect(graph.getNode(added.id)?.parentId).toBe(f.frame.id),
      restore: () => graph.removeNode(added.id),
    },
    {
      name: 'edit',
      apply: () => graph.updateNode(f.frame.id, { name: 'Renamed frame' }),
      verify: () =>
        expect(graph.getNode(f.frame.id)?.name).toBe('Renamed frame'),
      restore: () => graph.updateNode(f.frame.id, { name: originalName }),
    },
    {
      name: 'delete',
      apply: () => graph.removeNode(f.child.id),
      verify: () => expect(graph.getNode(f.child.id)).toBeUndefined(),
    },
  ];
  for (const { name, apply, verify, restore } of mutations) {
    expect(readGraph(), name).toBe(originalGraph);
    const changed = vi.fn(() => {
      // Fail a notification loop without hanging the test worker.
      if (changed.mock.calls.length > 20)
        throw new Error('Animation target notification did not settle');
    });
    const unsubscribe = subscribeAnimationPreviewTarget(changed);
    changed.mockClear();
    try {
      expect(apply, name).not.toThrow();
      verify();
      expect(changed.mock.calls.length, name).toBeGreaterThan(0);
      expect(changed.mock.calls.length, name).toBeLessThan(5);
    } finally {
      unsubscribe();
    }
    // Restore only after disconnecting this observer so the next subscriber
    // starts from the original graph and sees only its own mutation.
    if (restore) {
      changed.mockClear();
      restore();
      expect(readGraph(), name).toBe(originalGraph);
      expect(changed, name).not.toHaveBeenCalled();
    }
  }
});

it('keeps the agent canvas subscribed to its graph while the agent edits it', async () => {
  const f = await fixture();
  releases.push(f.view.attach());
  const subscriptions = vi.spyOn(f.page.sceneGraph, 'subscribeAll');
  act(() => {
    f.page.sceneGraph.addNode(createNode('rect'), f.frame.id);
    f.page.sceneGraph.updateNode(f.frame.id, { name: 'Updated' });
  });
  expect(subscriptions).not.toHaveBeenCalled();
});

it('keeps the animation target current after edits and releases its subscriptions', async () => {
  const f = await fixture();
  releases.push(f.view.attach());
  const changed = vi.fn();
  const unsubscribe = subscribeAnimationPreviewTarget(changed);
  f.renderPanel();
  act(() => {
    f.page.sceneGraph.addNode(createNode('rect'), f.frame.id);
    f.page.sceneGraph.updateNode(f.frame.id, { name: 'Renamed frame' });
  });
  expect(screen.getByText('Renamed frame')).toBeTruthy();
  act(() => f.page.sceneGraph.removeNode(f.child.id));
  expect(screen.getByText('No frame selected')).toBeTruthy();
  unsubscribe();
  changed.mockClear();
  act(() => {
    f.page.sceneGraph.updateNode(f.frame.id, { name: 'After unsubscribe' });
    f.space.focus(f.view.session.descriptor.viewId);
  });
  expect(changed).not.toHaveBeenCalled();
});
