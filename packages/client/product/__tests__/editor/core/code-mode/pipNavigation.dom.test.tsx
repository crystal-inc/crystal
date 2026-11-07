import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';

const releases: Array<() => void> = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  document.body.replaceChildren();
});
function setup(selection?: {
  select(point: { x: number; y: number }, additive: boolean): void;
  clear(): void;
  hover?(point: { x: number; y: number } | null, primary?: boolean): void;
}) {
  const element = document.createElement('button');
  element.textContent = 'Canvas preview';
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const navigation = connectPipNavigation(element, viewport, selection);
  releases.push(navigation.dispose);
  return { element, viewport, navigation, user: userEvent.setup() };
}
it('leaves ordinary left dragging to the window and pans with Space until release', async () => {
  const { element, viewport, navigation, user } = setup();
  await user.click(element);
  expect(navigation.canMoveWindow({ button: 0 })).toBe(true);
  expect(element.style.cursor).toBe('default');
  await user.keyboard('[Space>]');
  expect(element.style.cursor).toBe('grab');
  expect(navigation.canMoveWindow({ button: 0 })).toBe(false);
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 50, clientY: 45 } },
  ]);
  await user.keyboard('[/Space]');
  await user.pointer([
    { coords: { clientX: 70, clientY: 60 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(viewport.getState()).toMatchObject({ x: 50, y: 30 });
  expect(element.style.cursor).toBe('default');
  expect(navigation.canMoveWindow({ button: 0 })).toBe(true);
});
it('does not arm canvas navigation when typing a space into the agent input', async () => {
  const { viewport, navigation, user } = setup();
  const input = document.createElement('textarea');
  document.body.append(input);
  await user.click(input);
  await user.type(input, 'hello world');
  expect(input.value).toBe('hello world');
  expect(navigation.canMoveWindow({ button: 0 })).toBe(true);
  expect(viewport.getState()).toMatchObject({ x: 0, y: 0 });
});
it('allows Space-pan on the first interaction without focusing the PiP first', async () => {
  const { element, viewport, navigation, user } = setup();
  await user.keyboard('[Space>]');
  expect(navigation.canMoveWindow({ button: 0 })).toBe(false);
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 50, clientY: 45 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(viewport.getState()).toMatchObject({ x: 30, y: 15 });
  await user.keyboard('[/Space]');
});
it('pans with the middle button and rolls a cancelled gesture back', async () => {
  const { element, viewport, user } = setup();
  await user.pointer([
    {
      target: element,
      keys: '[MouseMiddle>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 50, clientY: 45 } },
  ]);
  expect(viewport.getState()).toMatchObject({ x: 30, y: 15 });
  element.dispatchEvent(new Event('lostpointercapture'));
  expect(viewport.getState()).toMatchObject({ x: 0, y: 0 });
  await user.pointer({ keys: '[/MouseMiddle]' });
});
it('scrolls the camera and resets held modifiers when the window loses focus', async () => {
  const { element, viewport, navigation, user } = setup();
  const wheel = new WheelEvent('wheel', {
    deltaX: 30,
    deltaY: 40,
    cancelable: true,
  });
  element.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(viewport.getState().x).toBeLessThan(0);
  expect(viewport.getState().y).toBeLessThan(0);
  await user.click(element);
  await user.keyboard('[Space>]');
  window.dispatchEvent(new Event('blur'));
  expect(navigation.canMoveWindow({ button: 0 })).toBe(true);
});

it('selects on a click, captures Shift at press, and never selects after a window drag', async () => {
  const selection = { select: vi.fn(), clear: vi.fn() };
  const { element, user } = setup(selection);
  // jsdom's user-event PointerEvent fallback omits keyboard modifier fields.
  const press = new MouseEvent('pointerdown', {
    button: 0,
    clientX: 20,
    clientY: 30,
    shiftKey: true,
  });
  Object.defineProperty(press, 'pointerId', { value: 1 });
  element.dispatchEvent(press);
  const release = new MouseEvent('pointerup', {
    button: 0,
    clientX: 20,
    clientY: 30,
  });
  Object.defineProperty(release, 'pointerId', { value: 1 });
  window.dispatchEvent(release);
  expect(selection.select).toHaveBeenCalledWith({ x: 20, y: 30 }, true, false);
  selection.select.mockClear();
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 60, clientY: 30 } },
    { coords: { clientX: 20, clientY: 30 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(selection.select).not.toHaveBeenCalled();
});
it('does not select during panning, cancellation or camera scrolling and clears with Escape', async () => {
  const selection = { select: vi.fn(), clear: vi.fn() };
  const { element, user } = setup(selection);
  await user.keyboard('[Space>]');
  await user.click(element);
  await user.keyboard('[/Space]');
  await user.pointer({ target: element, keys: '[MouseLeft>]' });
  element.dispatchEvent(new WheelEvent('wheel', { deltaY: 10 }));
  await user.pointer({ keys: '[/MouseLeft]' });
  await user.pointer({ target: element, keys: '[MouseLeft>]' });
  window.dispatchEvent(new Event('pointercancel'));
  await user.pointer({ keys: '[/MouseLeft]' });
  expect(selection.select).not.toHaveBeenCalled();
  await user.keyboard('[Escape]');
  expect(selection.clear).toHaveBeenCalledOnce();
});

it('uses native hover while idle and clears it while moving the window, panning and leaving', async () => {
  const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
  const { element, user } = setup(selection);
  await user.pointer({ target: element, coords: { clientX: 25, clientY: 35 } });
  expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, false);
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 25, clientY: 35 },
    },
    { coords: { clientX: 70, clientY: 35 } },
  ]);
  expect(selection.hover).toHaveBeenLastCalledWith(null);
  await user.pointer({ keys: '[/MouseLeft]' });
  await user.keyboard('[Space>]');
  expect(selection.hover).toHaveBeenLastCalledWith(null);
  await user.keyboard('[/Space]');
  await user.pointer({
    target: document.body,
    coords: { clientX: 300, clientY: 400 },
  });
  expect(selection.hover).toHaveBeenLastCalledWith(null);
});

it('keeps the native hover target throughout repeated clicks on the same element', async () => {
  const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
  const { element, user } = setup(selection);
  await user.pointer({ target: element, coords: { clientX: 25, clientY: 35 } });
  await user.click(element);
  selection.hover.mockClear();

  await user.pointer({ target: element, keys: '[MouseLeft>]' });
  expect(selection.hover).not.toHaveBeenCalledWith(null);
  await user.pointer({ keys: '[/MouseLeft]' });
  expect(selection.select).toHaveBeenCalledTimes(2);
  expect(selection.hover).not.toHaveBeenCalledWith(null);
});

it.each([
  { key: 'Meta', modifier: { metaKey: true } },
  { key: 'Control', modifier: { ctrlKey: true } },
])(
  'refreshes stationary native hover when $key is pressed and released',
  async ({ key, modifier }) => {
    const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
    const { element, viewport, user } = setup(selection);
    await user.pointer({
      target: element,
      coords: { clientX: 25, clientY: 35 },
    });
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key, ...modifier }));
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, true);
    viewport.getState().setViewport({ x: 10 });
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, true);

    window.dispatchEvent(new KeyboardEvent('keyup', { key }));
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, false);
    expect(element.style.cursor).toBe('default');
  },
);

it('restores stationary idle native hover after Space with the current modifier', async () => {
  const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
  const { element, user } = setup(selection);
  await user.pointer({ target: element, coords: { clientX: 25, clientY: 35 } });
  await user.keyboard('[Space>]');
  expect(selection.hover).toHaveBeenLastCalledWith(null);
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
  );
  expect(selection.hover).toHaveBeenLastCalledWith(null);

  window.dispatchEvent(
    new KeyboardEvent('keyup', { key: ' ', code: 'Space', ctrlKey: true }),
  );
  expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, true);
  expect(element.style.cursor).toBe('default');
});

it.each(['input-owned', 'composing', 'prevented'])(
  'ignores %s modifier transitions for stationary native hover',
  async (owner) => {
    const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
    const { element, viewport, user } = setup(selection);
    const input = document.createElement('textarea');
    document.body.append(input);
    await user.pointer({
      target: element,
      coords: { clientX: 25, clientY: 35 },
    });
    const dispatchOwnedKey = (type: string, ctrlKey: boolean) => {
      const event = new KeyboardEvent(type, {
        key: 'Control',
        ctrlKey,
        bubbles: true,
        cancelable: true,
        isComposing: owner === 'composing',
      });
      if (owner === 'prevented') event.preventDefault();
      (owner === 'input-owned' ? input : window).dispatchEvent(event);
    };

    selection.hover.mockClear();
    dispatchOwnedKey('keydown', true);
    expect(selection.hover).not.toHaveBeenCalled();
    viewport.getState().setViewport({ x: 10 });
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, false);

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
    );
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, true);
    selection.hover.mockClear();
    dispatchOwnedKey('keyup', false);
    expect(selection.hover).not.toHaveBeenCalled();
    viewport.getState().setViewport({ x: 20 });
    expect(selection.hover).toHaveBeenLastCalledWith({ x: 25, y: 35 }, true);
  },
);

it.each(['window drag', 'Space pan', 'middle pan'])(
  'keeps native hover suppressed on modifier transitions during a %s',
  async (gesture) => {
    const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
    const { element, user } = setup(selection);
    await user.pointer({
      target: element,
      coords: { clientX: 25, clientY: 35 },
    });
    if (gesture === 'Space pan') await user.keyboard('[Space>]');
    await user.pointer({
      target: element,
      keys: gesture === 'middle pan' ? '[MouseMiddle>]' : '[MouseLeft>]',
    });
    if (gesture === 'window drag')
      await user.pointer({ coords: { clientX: 70, clientY: 35 } });
    expect(selection.hover).toHaveBeenLastCalledWith(null);
    selection.hover.mockClear();

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }));
    if (gesture === 'Space pan') await user.keyboard('[/Space]');
    expect(selection.hover).not.toHaveBeenCalled();
    expect(element.style.cursor).toBe(
      gesture === 'Space pan' || gesture === 'middle pan'
        ? 'grabbing'
        : 'default',
    );
  },
);

it('switches the app on a completed click without panning the hidden canvas or switching after a drag', async () => {
  const element = document.createElement('button');
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 10, y: 20, scale: 1 });
  const select = vi.fn();
  const navigation = connectPipNavigation(
    element,
    viewport,
    { select, clear() {} },
    { pan: false },
  );
  releases.push(navigation.dispose);
  const user = userEvent.setup();
  await user.click(element);
  expect(select).toHaveBeenCalledTimes(1);
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 80, clientY: 30 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(select).toHaveBeenCalledTimes(1);
  await user.keyboard('[Space>]');
  await user.click(element);
  await user.keyboard('[/Space]');
  element.dispatchEvent(
    new WheelEvent('wheel', { deltaY: 30, cancelable: true }),
  );
  await user.pointer([
    { target: element, keys: '[MouseMiddle>]' },
    { keys: '[/MouseMiddle]' },
  ]);
  expect(viewport.getState()).toMatchObject({ x: 10, y: 20, scale: 1 });
  expect(select).toHaveBeenCalledTimes(1);
  expect(element.style.cursor).toBe('default');
});

it('keeps a physical click active when WebKit would blur a button on mousedown', () => {
  const selection = { select: vi.fn(), clear: vi.fn() };
  const { element, navigation } = setup(selection);
  const activate = vi.fn();
  element.addEventListener('click', (event) => {
    if (navigation.canActivateClick(event)) activate();
  });
  const press = new MouseEvent('pointerdown', {
    button: 0,
    clientX: 20,
    clientY: 30,
    bubbles: true,
  });
  Object.defineProperty(press, 'pointerId', { value: 1 });
  element.dispatchEvent(press);
  const mouseDown = new MouseEvent('mousedown', {
    button: 0,
    bubbles: true,
    cancelable: true,
  });
  element.dispatchEvent(mouseDown);
  // WebKit's mouse default does not focus buttons and blurs our pointer focus.
  if (!mouseDown.defaultPrevented) element.blur();
  const release = new MouseEvent('pointerup', {
    button: 0,
    clientX: 20,
    clientY: 30,
    bubbles: true,
  });
  Object.defineProperty(release, 'pointerId', { value: 1 });
  element.dispatchEvent(release);
  element.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1 }));
  expect(activate).toHaveBeenCalledOnce();
  expect(selection.select).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(element);
});

it('maps Space-pan and hover from a scaled presentation into the rendered viewport', async () => {
  const element = document.createElement('button');
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const selection = { select: vi.fn(), clear: vi.fn(), hover: vi.fn() };
  const navigation = connectPipNavigation(element, viewport, selection, {
    transform: () => ({ scale: 0.5, offsetX: 0, offsetY: -20 }),
  });
  releases.push(navigation.dispose);
  const user = userEvent.setup();
  await user.pointer({ target: element, coords: { clientX: 25, clientY: 35 } });
  expect(selection.hover).toHaveBeenLastCalledWith({ x: 50, y: 110 }, false);
  await user.keyboard('[Space>]');
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 25, clientY: 35 },
    },
    { coords: { clientX: 45, clientY: 65 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(viewport.getState()).toMatchObject({ x: 40, y: 60 });
  await user.keyboard('[/Space]');
});
