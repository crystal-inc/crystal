import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { openSelectionInFocus } from '@/features/editor/core/operations/interactive/openSelectionInFocus';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';
import { FocusOverlay } from '@/features/focus-mode/ui/FocusOverlay';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { PAN_SPEED } from '@repo/renderer/config';

beforeEach(() => {
  useCanvasViewportSizeStore.setState(
    useCanvasViewportSizeStore.getInitialState(),
    true,
  );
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
  rotation = 0,
  shortcuts = false,
}: {
  enterFrom?: string[];
  device?: FocusDeviceId;
  rotation?: number;
  shortcuts?: boolean;
} = {}) {
  function EditorShortcuts() {
    useToolShortcuts();
    return null;
  }
  const result = await renderWithDoc(
    <>
      {shortcuts ? <EditorShortcuts /> : null}
      <FocusOverlay />
    </>,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createTestNode('frame', {
            transform: { x: 0, y: 0, width: 800, height: 600, rotation },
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
    },
  );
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
    useFocusTwinReportStore.getState().setLoaded([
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

it('changes preview width without changing the authored frame or replacing its live iframe', async () => {
  const { user, doc } = await renderFocus({ device: 'iphone-15-pro' });
  const frame = twin();
  const source = frame.getAttribute('srcdoc');
  const graph = doc.getPages()[0]!.sceneGraph;
  const before = structuredClone([...graph.getAllNodes().values()]);
  const input = screen.getByRole('textbox', { name: 'Preview width' });
  await user.dblClick(input);
  await user.clear(screen.getByRole('textbox', { name: 'Preview width' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Preview width' }),
    '800{Enter}',
  );
  expect(twin()).toBe(frame);
  expect(frame.getAttribute('srcdoc')).toBe(source);
  expect(frame.style.width).toBe('800px');
  expect(frame.style.height).toBe('852px');
  expect([...graph.getAllNodes().values()]).toEqual(before);
  expect(useCanvasPreferencesStore.getState().focusDevices[doc.id]).toBe(
    'iphone-15-pro',
  );
  expect(
    screen.getByRole('combobox', { name: 'Device' }).textContent,
  ).toContain('Custom');
  await user.click(screen.getByRole('combobox', { name: 'Device' }));
  await user.click(screen.getByRole('option', { name: 'Full frame' }));
  expect(twin().style.width).toBe('800px');
  expect(twin().style.height).toBe('600px');
  expect(useFocusModeStore.getState().customWidth).toBeNull();
});

it('keeps editor tools unchanged when keys are pressed on the preview resize handle', async () => {
  const { user } = await renderFocus({ shortcuts: true });
  act(() => useToolStore.getState().setTool('move'));
  screen.getByRole('separator', { name: 'Resize preview width' }).focus();
  await user.keyboard('r');
  expect(useToolStore.getState().activeTool).toBe('move');
  await user.keyboard('f');
  expect(useToolStore.getState().activeTool).toBe('move');
  expect(twin()).toBeTruthy();
});

it.each([
  { rotation: 0, from: { x: 1600, y: 200 }, to: { x: 1400, y: 200 } },
  { rotation: 90, from: { x: 200, y: 1600 }, to: { x: 200, y: 1400 } },
])(
  'resizes at zoom and rotation $rotation and cancels without exiting Focus',
  async ({ rotation, from, to }) => {
    const { user } = await renderFocus({ rotation });
    act(() => useViewportStore.getState().setViewport({ scale: 2 }));
    const frame = twin();
    const handle = screen.getByRole('separator', {
      name: 'Resize preview width',
    });
    await user.pointer([
      { target: handle, coords: from, keys: '[MouseLeft>]' },
      { target: handle, coords: to },
    ]);
    expect(frame.style.width).toBe('700px');
    expect(twin()).toBe(frame);
    await user.keyboard('{Escape}');
    expect(twin()).toBe(frame);
    expect(frame.style.width).toBe('800px');
    expect(useFocusModeStore.getState().customWidth).toBeNull();
    await user.pointer({ keys: '[/MouseLeft]', target: handle });
    await user.keyboard('{ArrowLeft}');
    expect(frame.style.width).toBe('799px');
  },
);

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

it('keys on a focused bar control never reach editor shortcuts', async () => {
  const keydown = vi.fn();
  window.addEventListener('keydown', keydown); // bubble phase, like KeyboardHandler
  try {
    const { user, doc } = await renderFocus();
    // After using the device picker, focus rests on its trigger.
    await user.click(screen.getByRole('combobox', { name: 'Device' }));
    await user.click(screen.getByRole('option', { name: 'Desktop' }));
    screen.getByRole('combobox', { name: 'Device' }).focus();
    await user.keyboard('{Backspace}r{Meta>}z{/Meta}{Control>}z{/Control}');
    screen.getByRole('button', { name: 'Exit Focus' }).focus();
    await user.keyboard('{Backspace}{Delete}r{Meta>}d{/Meta}');
    expect(keydown).not.toHaveBeenCalled();
    expect(doc.getPages()[0]!.sceneGraph.getNode('f')).toBeDefined();
    expect(useFocusModeStore.getState().frameId).toBe('f');
    // The devtools toggle still gets through, from the bar and from elsewhere.
    await user.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}');
    expect(keydown).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'p', shiftKey: true }),
    );
    keydown.mockClear();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Control>}{Shift>}P{/Shift}{/Control}');
    expect(keydown).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'P', shiftKey: true }),
    );
  } finally {
    window.removeEventListener('keydown', keydown);
  }
});

it("a bar control's own keys still work: Enter on Exit Focus exits", async () => {
  const { user } = await renderFocus();
  screen.getByRole('button', { name: 'Exit Focus' }).focus();
  await user.keyboard('{Enter}');
  expect(useFocusModeStore.getState().frameId).toBeNull();
});

it('Escape on a focused bar button exits', async () => {
  const { user } = await renderFocus();
  screen.getByRole('button', { name: 'Exit Focus' }).focus();
  await user.keyboard('{Escape}');
  expect(useFocusModeStore.getState().frameId).toBeNull();
});

it('a Space-held click on the dimmed canvas does not exit', async () => {
  const { user } = await renderFocus();
  await user.keyboard('[Space>]');
  await user.click(screen.getByLabelText('Dimmed canvas'));
  await user.keyboard('[/Space]');
  expect(useFocusModeStore.getState().frameId).toBe('f');
  await user.click(screen.getByLabelText('Dimmed canvas'));
  expect(useFocusModeStore.getState().frameId).toBeNull();
});

/** A message as the twin iframe posts it. */
function fromTwin(data: unknown) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data, source: twin().contentWindow }),
    );
  });
}

function wheelFromTwin(input: Record<string, unknown>) {
  fromTwin({
    type: 'crystal:input',
    input: {
      kind: 'wheel',
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      clientX: 100,
      clientY: 100,
      ctrlKey: false,
      metaKey: false,
      canScrollX: false,
      canScrollY: false,
      ...input,
    },
  });
}

describe('the Focus shortcut', () => {
  function EditorShortcuts() {
    useToolShortcuts();
    return null;
  }

  it('Alt+F opens the selected frame in Focus, and Alt+F again leaves it', async () => {
    const { user } = await renderWithDoc(
      <>
        <EditorShortcuts />
        <FocusOverlay />
      </>,
      {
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
            { ...createTestNode('rect'), id: 'f-child', name: 'Hero' },
            'f',
          );
        },
      },
    );
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('f-child')]),
    );
    await user.keyboard('{Shift>}F{/Shift}');
    expect(useFocusModeStore.getState().frameId).toBeNull();
    await user.keyboard('{Alt>}f{/Alt}');
    expect(useFocusModeStore.getState().frameId).toBe('f');
    expect(useToolStore.getState().activeTool).not.toBe('frame');
    expect(twin()).toBeTruthy();
    await user.keyboard('{Alt>}f{/Alt}');
    expect(useFocusModeStore.getState().frameId).toBeNull();
  });

  it('Alt+F typed into an input stays there', async () => {
    const { user } = await renderFocus();
    const input = document.body.appendChild(document.createElement('input'));
    await user.type(input, '{Alt>}f{/Alt}');
    expect(useFocusModeStore.getState().frameId).toBe('f');
    input.remove();
  });

  it('Alt+F forwarded from the twin leaves Focus', async () => {
    await renderFocus();
    // Option+F on macOS: the key is the symbol it types, matched by its code.
    fromTwin({
      type: 'crystal:input',
      input: {
        kind: 'key',
        key: 'ƒ',
        code: 'KeyF',
        metaKey: false,
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
      },
    });
    expect(useFocusModeStore.getState().frameId).toBeNull();
  });
});

describe('navigating the canvas over the twin', () => {
  it('a wheel the twin cannot scroll pans the camera; one it scrolled does not', async () => {
    await renderFocus();
    wheelFromTwin({ deltaY: 40 });
    expect(useViewportStore.getState()).toMatchObject({
      x: 0,
      y: -40 * PAN_SPEED,
    });
    wheelFromTwin({ deltaX: 30 });
    expect(useViewportStore.getState()).toMatchObject({
      x: -30 * PAN_SPEED,
      y: -40 * PAN_SPEED,
    });
    wheelFromTwin({ deltaY: 40, canScrollY: true });
    expect(useViewportStore.getState().y).toBe(-40 * PAN_SPEED);
  });

  it('a pinch (ctrl-wheel) over the twin zooms the camera', async () => {
    await renderFocus();
    wheelFromTwin({ deltaY: -10, ctrlKey: true });
    expect(useViewportStore.getState().scale).toBeGreaterThan(1);
  });

  it('Space held in the twin lets presses through to the canvas until released', async () => {
    const { user } = await renderFocus();
    expect(twin().style.pointerEvents).toBe('');
    fromTwin({ type: 'crystal:pan-hold', held: true });
    expect(twin().style.pointerEvents).toBe('none');
    const catcher = screen.getByLabelText('Dimmed canvas');
    expect(catcher.style.cursor).toBe('grab');
    // The press lands on the catcher and pans from the first pixel, as a
    // Space-drag on the canvas does, and does not exit.
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: catcher,
        coords: { clientX: 10, clientY: 10 },
      },
      { coords: { clientX: 12, clientY: 11 } },
    ]);
    expect(catcher.style.cursor).toBe('grabbing');
    expect(useViewportStore.getState()).toMatchObject({ x: 2, y: 1 });
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(useFocusModeStore.getState().frameId).toBe('f');
    fromTwin({ type: 'crystal:pan-hold', held: false });
    expect(twin().style.pointerEvents).toBe('');
    expect(catcher.style.cursor).toBe('');
  });

  it('Space held in the editor window does the same, and blur releases it', async () => {
    const { user } = await renderFocus();
    await user.keyboard('[Space>]');
    expect(twin().style.pointerEvents).toBe('none');
    await user.keyboard('[/Space]');
    expect(twin().style.pointerEvents).toBe('');
    await user.keyboard('[Space>]');
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(twin().style.pointerEvents).toBe('');
  });

  it('a middle-button drag from the twin pans the camera by its screen delta', async () => {
    await renderFocus();
    fromTwin({ type: 'crystal:pan', dx: 15, dy: -6 });
    fromTwin({ type: 'crystal:pan', dx: 5, dy: 1 });
    expect(useViewportStore.getState()).toMatchObject({
      x: 20,
      y: -5,
      scale: 1,
    });
  });
});

it('places the bar in a clamp box over the visible canvas, on all four sides', async () => {
  await renderFocus();
  act(() => {
    useCanvasViewportSizeStore.getState().setSize(1000, 700);
    // Frame far right of and above the view.
    useViewportStore.getState().setViewport({ x: 1500, y: -200, scale: 1 });
  });
  const toolbar = screen.getByRole('toolbar', { name: 'Focus' });
  const slot = toolbar.parentElement!;
  const row = slot.parentElement!;
  const box = row.parentElement!;
  // The box is the visible canvas inset by 8 px; the bar can only move inside it.
  expect(box.style).toMatchObject({
    left: '8px',
    top: '8px',
    width: '984px',
    height: '684px',
  });
  // Wanted offsets ride on shrinkable spacers: past the right edge the spacer
  // gives way (CSS flex), above the top it is zero.
  const horizontal = row.firstElementChild as HTMLElement;
  const vertical = box.firstElementChild as HTMLElement;
  expect(horizontal.style.width).toBe('1492px');
  expect(horizontal.style.flex).toBe('0 1 auto');
  expect(slot.style.flexShrink).toBe('0');
  expect(vertical.style.height).toBe('0px');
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

describe('inspect mode', () => {
  // jsdom is not an Apple platform, so Ctrl is the select modifier here.
  const fromTwin = (frame: HTMLIFrameElement, data: unknown) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data, source: frame.contentWindow }),
      );
    });
  const geometry = {
    type: 'crystal:inspect-geometry',
    hover: {
      key: 'f-child',
      nodeId: 'f-child',
      quad: [10, 10, 110, 10, 110, 60, 10, 60],
    },
    selection: [
      { key: 'f', nodeId: 'f', quad: [0, 0, 800, 0, 800, 600, 0, 600] },
    ],
  };

  it('while Ctrl is held, draws the hover and selection outlines over the twin in the canvas colours', async () => {
    const { user } = await renderFocus();
    act(() =>
      useViewportStore.getState().setViewport({ x: 30, y: -20, scale: 2 }),
    );
    const frame = twin();
    fromTwin(frame, { type: 'crystal:ready' });
    await user.keyboard('{Control>}');
    fromTwin(frame, geometry);
    const hover = screen.getByLabelText('Hover outline');
    expect(hover.getAttribute('points')).toBe('50,0 250,0 250,100 50,100');
    expect(hover.getAttribute('stroke')).toBe('var(--selection)');
    expect(hover.getAttribute('stroke-width')).toBe('1.5');
    const selection = screen.getByLabelText('Selection outline');
    expect(selection.getAttribute('points')).toBe(
      '30,-20 1630,-20 1630,1180 30,1180',
    );
    expect(selection.getAttribute('stroke-width')).toBe('1');
    await user.keyboard('{/Control}');
    expect(screen.queryByLabelText('Inspect outlines')).toBeNull();
  });

  it('follows the twin-reported modifier, and a Ctrl held in the editor clears on blur', async () => {
    const { user } = await renderFocus();
    const frame = twin();
    fromTwin(frame, { type: 'crystal:ready' });
    fromTwin(frame, { type: 'crystal:modifier', primary: true });
    fromTwin(frame, geometry);
    expect(screen.getByLabelText('Hover outline')).toBeTruthy();
    fromTwin(frame, { type: 'crystal:modifier', primary: false });
    expect(screen.queryByLabelText('Inspect outlines')).toBeNull();
    await user.keyboard('{Control>}');
    fromTwin(frame, geometry);
    expect(screen.getByLabelText('Inspect outlines')).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(screen.queryByLabelText('Inspect outlines')).toBeNull();
  });

  it('lines the outlines up with the twin when the canvas is offset in the window', async () => {
    const { user } = await renderFocus();
    act(() => {
      useCanvasViewportSizeStore.setState({ originX: 100, originY: 50 });
      useViewportStore.getState().setViewport({ x: 30, y: 40, scale: 0.5 });
    });
    const frame = twin();
    fromTwin(frame, { type: 'crystal:ready' });
    await user.keyboard('{Control>}');
    fromTwin(frame, {
      type: 'crystal:inspect-geometry',
      hover: { key: 'f', nodeId: 'f', quad: [0, 0, 800, 0, 800, 600, 0, 600] },
      selection: [],
    });
    // The twin's own corner (0, 0) is drawn exactly where the iframe sits.
    const left = parseFloat(frame.style.left);
    const top = parseFloat(frame.style.top);
    expect([left, top]).toEqual([130, 90]);
    expect(screen.getByLabelText('Hover outline').getAttribute('points')).toBe(
      `${left},${top} ${left + 400},${top} ${left + 400},${top + 300} ${left},${top + 300}`,
    );
  });

  it('draws nothing while no modifier is held', async () => {
    await renderFocus();
    const frame = twin();
    fromTwin(frame, { type: 'crystal:ready' });
    fromTwin(frame, geometry);
    expect(screen.queryByLabelText('Inspect outlines')).toBeNull();
  });
});
