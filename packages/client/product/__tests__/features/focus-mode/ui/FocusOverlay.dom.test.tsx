import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { FocusDeviceId } from '@/features/focus-mode/core/focusDevices';
import { renderWithDoc } from '../../../_test-utils';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { openSelectionInFocus } from '@/features/editor/core/operations/interactive/openSelectionInFocus';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';
import { FocusOverlay } from '@/features/focus-mode/ui/FocusOverlay';

beforeEach(() => {
  useViewportStore.setState(useViewportStore.getInitialState(), true);
  useViewportStore.setState({ x: 0, y: 0, scale: 1 });
  useFocusTwinReportStore.setState(
    useFocusTwinReportStore.getInitialState(),
    true,
  );
});

afterEach(() => {
  cleanup();
  useFocusModeStore.setState(useFocusModeStore.getInitialState(), true);
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

async function renderFocus({
  enterFrom = ['f'],
  device,
}: { enterFrom?: string[]; device?: FocusDeviceId } = {}) {
  const result = await renderWithDoc(<FocusOverlay />, {
    setup: (doc) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({
        ...createTestNode('frame', {
          transform: { x: 0, y: 0, width: 800, height: 600 },
        }),
        id: 'f',
        name: 'Landing',
      });
      graph.addNode(
        {
          ...createTestNode('rect', {
            transform: { x: 10, y: 10, width: 100, height: 50 },
          }),
          id: 'f-child',
          name: 'Hero',
        },
        'f',
      );
      graph.addNode({
        ...createTestNode('frame', {
          transform: { x: 1000, y: 0, width: 400, height: 300 },
        }),
        id: 'g',
        name: 'Pricing',
      });
      if (device)
        useCanvasPreferencesStore.getState().setFocusDevice(doc.id, device);
    },
  });
  act(() => {
    useSelectionStore.getState().setSelection(enterFrom.map(nodeSceneTarget));
    expect(openSelectionInFocus()).toBe(true);
  });
  return result;
}

const twin = (name = 'Landing') =>
  screen.getByTitle(`Focus · ${name}`) as HTMLIFrameElement;

it('renders a sandboxed twin titled after the frame and positioned over it', async () => {
  await renderFocus();
  const frame = twin();
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame.getAttribute('srcdoc')).toContain('data-crystal-id="f"');
  expect(frame.style.width).toBe('800px');
  expect(frame.style.height).toBe('600px');
  expect(frame.style.transform).toBe('scale(1)');
});

it('follows the camera: a pan and a zoom move and scale the twin', async () => {
  await renderFocus();
  act(() =>
    useViewportStore.getState().setViewport({ x: 30, y: -20, scale: 2 }),
  );
  const frame = twin();
  expect(frame.style.left).toBe('30px');
  expect(frame.style.top).toBe('-20px');
  expect(frame.style.transform).toBe('scale(2)');
  expect(frame.style.width).toBe('800px');
});

it('shows the bar with the frame name, device picker, approximations and close', async () => {
  await renderFocus();
  expect(screen.getByRole('toolbar', { name: 'Focus' }).textContent).toContain(
    'Landing',
  );
  expect(
    screen.getByRole('combobox', { name: 'Device' }).textContent,
  ).toContain('Full frame');
  expect(screen.getByRole('button', { name: 'Exit Focus' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /approximation/ })).toBeNull();
});

it('lists exporter warnings behind the approximations indicator', async () => {
  const { user } = await renderFocus();
  // The twin's session start resets the report, so warnings arrive after it.
  act(() =>
    useFocusTwinReportStore
      .getState()
      .setLoaded([
        {
          nodeId: 'f-child',
          code: 'shadow-box',
          detail: 'Shadow follows the box',
        },
      ]),
  );
  await user.click(screen.getByRole('button', { name: '1 approximation' }));
  await user.click(
    screen.getByRole('menuitem', { name: 'Shadow follows the box' }),
  );
  expect([
    ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
  ]).toEqual(['f-child']);
});

it('shows why the twin could not be built', async () => {
  await renderFocus();
  act(() =>
    useFocusTwinReportStore.getState().fail('Frame exceeds the node limit'),
  );
  expect(screen.getByRole('status').textContent).toContain(
    'Frame exceeds the node limit',
  );
});

it('selecting a device reloads the twin at that size and remembers it', async () => {
  const { user, doc } = await renderFocus();
  await user.click(screen.getByRole('combobox', { name: 'Device' }));
  await user.click(screen.getByRole('option', { name: 'iPhone 15 Pro' }));
  expect(twin().style.width).toBe('393px');
  expect(twin().style.height).toBe('852px');
  expect(useCanvasPreferencesStore.getState().focusDevices[doc.id]).toBe(
    'iphone-15-pro',
  );
});

it.each<[string, (user: UserEvent) => Promise<void>]>([
  [
    'the close button',
    (user) => user.click(screen.getByRole('button', { name: 'Exit Focus' })),
  ],
  ['Escape', (user) => user.keyboard('{Escape}')],
  [
    'a click on the dimmed canvas',
    (user) => user.click(screen.getByLabelText('Dimmed canvas')),
  ],
])('exits with %s', async (_, act) => {
  const { user } = await renderFocus();
  await act(user);
  expect(useFocusModeStore.getState().frameId).toBeNull();
  expect(screen.queryByTitle('Focus · Landing')).toBeNull();
});

it('a drag on the dimmed canvas pans instead of exiting', async () => {
  const { user } = await renderFocus();
  const catcher = screen.getByLabelText('Dimmed canvas');
  await user.pointer([
    {
      keys: '[MouseLeft>]',
      target: catcher,
      coords: { clientX: 10, clientY: 10 },
    },
    { coords: { clientX: 60, clientY: 40 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(useFocusModeStore.getState().frameId).toBe('f');
  expect(useViewportStore.getState()).toMatchObject({ x: 50, y: 30 });
});

it('the wheel over the dimmed canvas pans the camera', async () => {
  await renderFocus();
  const catcher = screen.getByLabelText('Dimmed canvas');
  act(() => {
    catcher.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }),
    );
  });
  expect(useViewportStore.getState().y).not.toBe(0);
  expect(useFocusModeStore.getState().frameId).toBe('f');
});

it('suspends editor shortcuts but keeps typing in panel inputs', async () => {
  const keydown = vi.fn();
  window.addEventListener('keydown', keydown); // bubble phase, like KeyboardEmitter
  try {
    const { user } = await renderFocus();
    await user.keyboard('r');
    expect(keydown).not.toHaveBeenCalled();
    const input = document.body.appendChild(document.createElement('input'));
    await user.type(input, 'r');
    expect(keydown).toHaveBeenCalled();
    input.remove();
  } finally {
    window.removeEventListener('keydown', keydown);
  }
});

it('entered from a nested selection, exits and clears the dim when a collaborator deletes the frame', async () => {
  const { doc } = await renderFocus({ enterFrom: ['f-child'] });
  const provider = createStateProvider();
  expect(provider.getFocusFrameId?.()).toBe('f');
  act(() => doc.getPages()[0]!.sceneGraph.removeNode('f'));
  expect(provider.getFocusFrameId?.()).toBeNull();
  await waitFor(() => expect(useFocusModeStore.getState().frameId).toBeNull());
  expect(screen.queryByTitle('Focus · Landing')).toBeNull();
});

it('a navigate from the twin refocuses the target, selects it and keeps the device', async () => {
  await renderFocus({ device: 'iphone-15-pro' });
  expect(useFocusModeStore.getState().device).toBe('iphone-15-pro');
  const frame = twin();
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'crystal:navigate', frameId: 'g', entryId: 'e1' },
        source: frame.contentWindow,
      }),
    );
  });
  await waitFor(() =>
    expect(useFocusModeStore.getState()).toMatchObject({
      frameId: 'g',
      history: ['f'],
      device: 'iphone-15-pro',
    }),
  );
  expect([
    ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
  ]).toEqual(['g']);
  expect(twin('Pricing').style.width).toBe('393px');
  expect(twin('Pricing').getAttribute('srcdoc')).toContain(
    'data-crystal-id="g"',
  );
});

it('ignores messages that do not come from the twin', async () => {
  await renderFocus();
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'crystal:navigate', frameId: 'g', entryId: 'e1' },
      }),
    );
  });
  expect(useFocusModeStore.getState().frameId).toBe('f');
});

it('switching tools does not exit', async () => {
  await renderFocus();
  act(() => useToolStore.getState().setTool('shapes'));
  expect(useFocusModeStore.getState().frameId).toBe('f');
  expect(twin()).toBeTruthy();
});

it('renders nothing outside Focus', async () => {
  await renderWithDoc(<FocusOverlay />, {
    setup: (doc) => {
      attachSceneGraph(doc.getPages()[0]!.sceneGraph);
    },
  });
  expect(screen.queryByRole('toolbar', { name: 'Focus' })).toBeNull();
  expect(screen.queryByLabelText('Dimmed canvas')).toBeNull();
  expect(document.querySelector('iframe')).toBeNull();
});
