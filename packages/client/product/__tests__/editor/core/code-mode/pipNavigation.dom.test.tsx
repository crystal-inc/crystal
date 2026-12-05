import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';

const releases: Array<() => void> = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  document.body.replaceChildren();
});
function setup() {
  const element = document.createElement('button');
  element.textContent = 'Canvas preview';
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const navigation = connectPipNavigation(element, viewport);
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

it('switches the app on a completed click without panning the hidden canvas or switching after a drag', async () => {
  const element = document.createElement('button');
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 10, y: 20, scale: 1 });
  const activate = vi.fn();
  const navigation = connectPipNavigation(element, viewport, { pan: false });
  element.addEventListener('click', (event) => {
    if (navigation.canActivateClick(event)) activate();
  });
  releases.push(navigation.dispose);
  const user = userEvent.setup();
  await user.click(element);
  expect(activate).toHaveBeenCalledTimes(1);
  await user.pointer([
    {
      target: element,
      keys: '[MouseLeft>]',
      coords: { clientX: 20, clientY: 30 },
    },
    { coords: { clientX: 80, clientY: 30 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(activate).toHaveBeenCalledTimes(1);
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
  expect(activate).toHaveBeenCalledTimes(1);
  expect(element.style.cursor).toBe('default');
});

it('keeps a physical click active when WebKit would blur a button on mousedown', () => {
  const { element, navigation } = setup();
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
  expect(document.activeElement).toBe(element);
});

it('maps Space-pan from a scaled presentation into the rendered viewport', async () => {
  const element = document.createElement('button');
  document.body.append(element);
  const viewport = createViewportStore();
  viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const navigation = connectPipNavigation(element, viewport, {
    transform: () => ({ scale: 0.5, offsetX: 0, offsetY: -20 }),
  });
  releases.push(navigation.dispose);
  const user = userEvent.setup();
  await user.pointer({ target: element, coords: { clientX: 25, clientY: 35 } });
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
