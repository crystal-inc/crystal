import { afterEach, describe, expect, it } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import {
  createInstanceNode,
  DEFAULT_PROTOTYPE_TRANSITION,
} from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { usePrototypeFocusStore } from '@/features/editor/core/stores/prototypeFocus';
import { PrototypeConnectionLayer } from '@/features/editor/ui/prototype/PrototypeConnectionLayer';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';

const BOX = { rotation: 0 } as const;

async function open() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `prototype-layer-${crypto.randomUUID()}`,
  });
  const page = attachLiveTestScene(doc);
  const graph = page.sceneGraph;
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 0, y: 0, width: 300, height: 400 },
    }),
    id: 'home',
    name: 'Home',
  });
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 500, y: 0, width: 300, height: 400 },
    }),
    id: 'detail',
    name: 'Detail',
  });
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { ...BOX, x: 20, y: 20, width: 100, height: 40 },
      }),
      id: 'button',
      name: 'Button',
    },
    'home',
  );
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { ...BOX, x: 20, y: 100, width: 100, height: 40 },
        appearance: { locked: true },
      }),
      id: 'locked',
      name: 'Locked',
    },
    'home',
  );
  graph.addNode({
    ...createTestNode('slice', {
      transform: { ...BOX, x: 900, y: 0, width: 50, height: 50 },
    }),
    id: 'slice',
    name: 'Slice',
  });
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 0, y: 600, width: 100, height: 40 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
    name: 'Chip',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { ...BOX, x: 0, y: 0, width: 100, height: 40 },
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      id: 'variant',
      name: 'Default',
    },
    'set',
  );
  graph.addNode(
    {
      ...createInstanceNode({
        transform: { ...BOX, x: 20, y: 200, width: 100, height: 40 },
        componentSetId: 'set',
        variantId: 'variant',
      }),
      id: 'chip',
      name: 'Chip',
    },
    'home',
  );
  doc.undo.stopCapturing();
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'prototype-view',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const state = owned.session.binding.state;
  state.page.getState().setActivePageId(page.id);
  state.viewportSize.getState().setOrigin(0, 0);
  state.viewportSize.getState().setSize(1000, 700);
  state.viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceDocProvider value={doc}>
        <CanvasSessionProvider value={owned.session}>
          {children}
        </CanvasSessionProvider>
      </WorkspaceDocProvider>
    </QueryClientProvider>
  );
  const view = render(<PrototypeConnectionLayer />, { wrapper });
  teardown = async () => {
    view.unmount();
    owned.close();
    clearLiveTestScene();
    await doc.destroy();
  };
  return { doc, graph, state, view };
}

let teardown: (() => Promise<void>) | null = null;
afterEach(async () => {
  act(() => {
    usePropertiesPanelModeStore.setState({ mode: 'design' });
    useToolStore.getState().setPresenting(false);
    usePrototypeFocusStore.setState({ focused: null });
  });
  await teardown?.();
  teardown = null;
});

const prototypeMode = () =>
  act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));

describe('PrototypeConnectionLayer', () => {
  it('draws nothing outside the Prototype tab', async () => {
    const { graph } = await open();
    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [],
        flowStart: { name: 'Main' },
      }),
    );
    expect(
      screen.queryByRole('group', { name: 'Flow start: Main' }),
    ).toBeNull();
    prototypeMode();
    expect(
      screen.getByRole('group', { name: 'Flow start: Main' }),
    ).toBeTruthy();
  });

  it('draws a noodle per connection, dashed when its screen is gone', async () => {
    const { view, graph } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          {
            id: 'i1',
            trigger: { kind: 'click' },
            action: {
              kind: 'navigate',
              frameId: 'detail',
              transition: DEFAULT_PROTOTYPE_TRANSITION,
            },
          },
          { id: 'i2', trigger: { kind: 'click' }, action: { kind: 'back' } },
        ],
      }),
    );
    const noodle = () =>
      screen.getByRole('button', { name: 'Connection from Button to Detail' });
    const curve = () =>
      view.container.querySelector('svg g[aria-hidden] path')!;
    // From the button's right edge (120, 40) to Detail's left edge (500, 200).
    expect(noodle().getAttribute('d')).toMatch(/^M 120 40 C .*, 500 200$/);
    expect(curve().getAttribute('stroke-dasharray')).toBeNull();
    expect(curve().getAttribute('stroke')).toBe('var(--prototype)');
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();

    act(() => graph.removeNode('detail'));
    await waitFor(() =>
      expect(curve().getAttribute('stroke-dasharray')).toBe('4 3'),
    );
    expect(curve().getAttribute('stroke')).toBe('var(--danger)');
    expect(screen.getByText('Missing frame')).toBeTruthy();
  });

  it('connects the selection to the screen its handle is dropped on', async () => {
    const { doc, graph, state } = await open();
    prototypeMode();
    act(() => state.selection.getState().select(nodeSceneTarget('button')));
    const handle = await screen.findByRole('button', {
      name: 'Drag to connect to a frame',
    });
    fireEvent.pointerDown(handle, {
      button: 0,
      pointerId: 1,
      clientX: 120,
      clientY: 40,
    });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 600, clientY: 100 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 600, clientY: 100 });
    await waitFor(() =>
      expect(
        graph.getNode('button')!.components.prototype!.interactions,
      ).toMatchObject([
        {
          trigger: { kind: 'click' },
          action: { kind: 'navigate', frameId: 'detail' },
        },
      ]),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Connect to frame');
    // The page's first connection starts a flow on the source's screen, and
    // the new interaction is the focused one.
    expect(graph.getNode('home')!.components.prototype!.flowStart).toEqual({
      name: 'Flow 1',
    });
    const [created] =
      graph.getNode('button')!.components.prototype!.interactions;
    await waitFor(() =>
      expect(usePrototypeFocusStore.getState().focused).toEqual({
        nodeId: 'button',
        interactionId: created!.id,
      }),
    );
  });

  it('Escape cancels a drag, and a press without a drag connects nothing', async () => {
    const { graph, state } = await open();
    prototypeMode();
    act(() => state.selection.getState().select(nodeSceneTarget('button')));
    const handle = await screen.findByRole('button', {
      name: 'Drag to connect to a frame',
    });
    fireEvent.pointerDown(handle, {
      button: 0,
      pointerId: 1,
      clientX: 120,
      clientY: 40,
    });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 600, clientY: 100 });
    fireEvent.keyDown(handle, { key: 'Escape' });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 600, clientY: 100 });

    fireEvent.pointerDown(handle, {
      button: 0,
      pointerId: 2,
      clientX: 120,
      clientY: 40,
    });
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: 121, clientY: 40 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(graph.getNode('button')!.components.prototype).toBeUndefined();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a drop on empty canvas offers Back and Close overlay; Cancel adds nothing', async () => {
    const user = userEvent.setup();
    const { graph, state } = await open();
    prototypeMode();
    act(() => state.selection.getState().select(nodeSceneTarget('button')));
    const handle = await screen.findByRole('button', {
      name: 'Drag to connect to a frame',
    });
    const dropOnEmpty = (pointerId: number) => {
      fireEvent.pointerDown(handle, {
        button: 0,
        pointerId,
        clientX: 120,
        clientY: 40,
      });
      fireEvent.pointerUp(handle, { pointerId, clientX: 450, clientY: 600 });
    };

    dropOnEmpty(1);
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel' }));
    expect(screen.queryByRole('menuitem', { name: 'Back' })).toBeNull();
    expect(graph.getNode('button')!.components.prototype).toBeUndefined();

    dropOnEmpty(2);
    await user.click(await screen.findByRole('menuitem', { name: 'Back' }));
    await waitFor(() =>
      expect(
        graph.getNode('button')!.components.prototype!.interactions,
      ).toMatchObject([
        { trigger: { kind: 'click' }, action: { kind: 'back' } },
      ]),
    );
    // A Back starts no flow: it leads nowhere to play.
    expect(graph.getNode('home')!.components.prototype).toBeUndefined();
  });

  it('shows the handle on the hovered layer, not only the selection', async () => {
    const { state } = await open();
    prototypeMode();
    expect(
      screen.queryByRole('button', { name: 'Drag to connect to a frame' }),
    ).toBeNull();
    act(() => state.selection.getState().setHovered(nodeSceneTarget('button')));
    const handle = await screen.findByRole('button', {
      name: 'Drag to connect to a frame',
    });
    // At the middle of the hovered button's right edge.
    expect(handle.style.left).toBe(`${120 - 7}px`);
    expect(handle.style.top).toBe(`${40 - 7}px`);

    // Moving onto the handle takes the canvas's hover away; the handle stays.
    act(() => state.selection.getState().setHovered(null));
    expect(
      screen.getByRole('button', { name: 'Drag to connect to a frame' }),
    ).toBeTruthy();
    // Straying from both the layer and its handle lets it go.
    fireEvent.pointerMove(window, { clientX: 700, clientY: 600 });
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Drag to connect to a frame' }),
      ).toBeNull(),
    );
  });

  it('a clicked noodle focuses its interaction and selects its layer; Delete removes the interaction', async () => {
    const user = userEvent.setup();
    const { graph, state } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          {
            id: 'i1',
            trigger: { kind: 'click' },
            action: {
              kind: 'navigate',
              frameId: 'detail',
              transition: DEFAULT_PROTOTYPE_TRANSITION,
            },
          },
        ],
      }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Connection from Button to Detail' }),
    );
    expect(usePrototypeFocusStore.getState().focused).toEqual({
      nodeId: 'button',
      interactionId: 'i1',
    });
    expect([
      ...state.selection.getState().selection.targets.keys(),
    ]).toHaveLength(1);
    expect(
      state.selection.getState().selection.targets.values().next().value,
    ).toMatchObject({
      kind: 'node',
      nodeId: 'button',
    });

    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(graph.getNode('button')!.components.prototype).toBeUndefined(),
    );
    expect(graph.getNode('button')).toBeTruthy();
    expect(usePrototypeFocusStore.getState().focused).toBeNull();
  });

  it('leaves Delete alone when the focus came from the panel, or the selection moved on', async () => {
    const user = userEvent.setup();
    const { graph, state } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          { id: 'i1', trigger: { kind: 'click' }, action: { kind: 'back' } },
        ],
      }),
    );
    const deleted: string[] = [];
    const record = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) deleted.push(event.key);
    };
    window.addEventListener('keydown', record);
    try {
      // The panel focuses a row: Delete stays the layer's.
      act(() => {
        state.selection.getState().select(nodeSceneTarget('button'));
        usePrototypeFocusStore
          .getState()
          .focus({ nodeId: 'button', interactionId: 'i1' });
      });
      await user.keyboard('{Delete}');
      // Focused from the canvas, then another layer selected.
      await user.click(screen.getByRole('button', { name: 'Back' }));
      act(() => state.selection.getState().select(nodeSceneTarget('chip')));
      await user.keyboard('{Backspace}');
    } finally {
      window.removeEventListener('keydown', record);
    }
    expect(deleted).toEqual(['Delete', 'Backspace']);
    expect(
      graph.getNode('button')!.components.prototype!.interactions,
    ).toHaveLength(1);
  });

  it("says a delay as the interaction's own row does", async () => {
    const { graph, state } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [
          {
            id: 'i1',
            trigger: { kind: 'after-delay', delayMs: 800 },
            action: {
              kind: 'navigate',
              frameId: 'detail',
              transition: DEFAULT_PROTOTYPE_TRANSITION,
            },
          },
        ],
      }),
    );
    act(() => state.selection.getState().select(nodeSceneTarget('home')));
    expect(await screen.findByText('800 ms')).toBeTruthy();
  });

  it('holding Delete removes the interaction and never reaches its layer', async () => {
    const user = userEvent.setup();
    const { graph } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('button', 'prototype', {
        interactions: [
          { id: 'i1', trigger: { kind: 'click' }, action: { kind: 'back' } },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Back' }));
    const reached: boolean[] = [];
    const record = (event: KeyboardEvent) => reached.push(event.repeat);
    window.addEventListener('keydown', record);
    try {
      const press = (repeat: boolean) =>
        fireEvent.keyDown(document.body, { key: 'Delete', repeat });
      press(false);
      press(true);
      await waitFor(() =>
        expect(graph.getNode('button')!.components.prototype).toBeUndefined(),
      );
      press(true);
      expect(reached).toEqual([]);
      // A new press is the layer's again.
      fireEvent.keyUp(document.body, { key: 'Delete' });
      press(false);
      press(true);
      expect(reached).toEqual([false, true]);
    } finally {
      window.removeEventListener('keydown', record);
    }
  });

  it('does not pick a locked layer by its noodle, nor edit one locked since', async () => {
    const user = userEvent.setup();
    const { graph, state } = await open();
    prototypeMode();
    const back = {
      interactions: [
        {
          id: 'i1',
          trigger: { kind: 'click' as const },
          action: { kind: 'back' as const },
        },
      ],
    };
    act(() => graph.updateComponent('locked', 'prototype', back));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(state.selection.getState().selection.targets.size).toBe(0);
    expect(usePrototypeFocusStore.getState().focused).toBeNull();

    act(() => graph.updateComponent('locked', 'appearance', { locked: false }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(state.selection.getState().selection.targets.size).toBe(1);
    // Locked by its screen, from the Layers panel or by someone else.
    act(() => graph.updateComponent('home', 'appearance', { locked: true }));
    await user.keyboard('{Delete}');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      graph.getNode('locked')!.components.prototype!.interactions,
    ).toHaveLength(1);
  });

  it('draws a Start flag that selects its screen', async () => {
    const user = userEvent.setup();
    const { graph, state } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [],
        flowStart: { name: 'Onboarding' },
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Play Onboarding' }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: "Select Onboarding's start screen" }),
    );
    expect(
      state.selection.getState().selection.targets.values().next().value,
    ).toMatchObject({
      nodeId: 'home',
    });

    // A locked screen is not picked on the canvas, by its flag either.
    act(() => {
      state.selection.getState().clearSelection();
      graph.updateComponent('home', 'appearance', { locked: true });
    });
    await user.click(
      screen.getByRole('button', { name: "Select Onboarding's start screen" }),
    );
    expect(state.selection.getState().selection.targets.size).toBe(0);
  });

  it('zoomed out, merges the connections between two screens into one counted link', async () => {
    const { graph, state } = await open();
    prototypeMode();
    const navigate = (id: string) => ({
      id,
      trigger: { kind: 'click' as const },
      action: {
        kind: 'navigate' as const,
        frameId: 'detail',
        transition: DEFAULT_PROTOTYPE_TRANSITION,
      },
    });
    act(() => {
      graph.updateComponent('button', 'prototype', {
        interactions: [navigate('i1')],
      });
      graph.updateComponent('chip', 'prototype', {
        interactions: [navigate('i2')],
      });
    });
    expect(
      screen.getAllByRole('button', { name: /^Connection from/ }),
    ).toHaveLength(2);
    act(() =>
      state.viewport.getState().setViewport({ x: 0, y: 0, scale: 0.2 }),
    );
    expect(
      await screen.findByRole('button', {
        name: '2 connections from Home to Detail',
      }),
    ).toBeTruthy();
    expect(
      screen.queryAllByRole('button', { name: /^Connection from/ }),
    ).toHaveLength(0);
  });

  it('draws nothing, not even the handle, while the canvas is presented', async () => {
    const { graph, state } = await open();
    prototypeMode();
    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [],
        flowStart: { name: 'Main' },
      }),
    );
    act(() => state.selection.getState().select(nodeSceneTarget('button')));
    await screen.findByRole('button', { name: 'Drag to connect to a frame' });
    act(() => useToolStore.getState().setPresenting(true));
    expect(
      screen.queryByRole('group', { name: 'Flow start: Main' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Drag to connect to a frame' }),
    ).toBeNull();
  });

  it('offers the handle on an instance, and not where the panel would refuse the edit', async () => {
    const { state } = await open();
    prototypeMode();
    act(() => state.selection.getState().select(nodeSceneTarget('chip')));
    expect(
      await screen.findByRole('button', { name: 'Drag to connect to a frame' }),
    ).toBeTruthy();
    for (const id of ['locked', 'slice']) {
      act(() => state.selection.getState().select(nodeSceneTarget(id)));
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Drag to connect to a frame' }),
        ).toBeNull(),
      );
    }
  });

  it('offers no handle to someone who may only view the file', async () => {
    const { doc, state } = await open();
    const access = (canEdit: boolean) => ({
      authorizationVersion: canEdit ? '2' : '1',
      capabilities: { canView: true, canEdit },
    });
    const authority = createWorkspaceEditAuthority(access(false));
    const unbind = bindWorkspaceEditAuthority(doc, authority);
    try {
      prototypeMode();
      act(() => state.selection.getState().select(nodeSceneTarget('button')));
      expect(
        screen.queryByRole('button', { name: 'Drag to connect to a frame' }),
      ).toBeNull();
      act(() => authority.update(access(true)));
      expect(
        await screen.findByRole('button', {
          name: 'Drag to connect to a frame',
        }),
      ).toBeTruthy();
    } finally {
      unbind();
    }
  });
});
