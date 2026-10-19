import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  EyedropperHandler,
  InteractionLayer,
  type SharedEngineContext,
} from '@repo/renderer';
import { createCanvasEyedropperPort } from '@/features/editor/core/eyedropper/createCanvasEyedropperPort';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

it('cycles the displayed formats and confirms the current pixel with Enter', async () => {
  const user = userEvent.setup();
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 200;
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  document.body.append(canvas);
  const color = { r: 0, g: 1, b: 0, a: 1 };
  const handler = new EyedropperHandler(() => color);
  handler.init({
    canvas,
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext);
  const interactions = new InteractionLayer();
  interactions.register(handler);
  const onPick = vi.fn();
  createCanvasEyedropperPort(interactions, canvas).start({
    onPick,
    onCancel: vi.fn(),
  });
  await handler.onPointerMove(
    new PointerEvent('pointermove', { clientX: 100, clientY: 100 }),
    canvas,
  );
  expect(screen.getByText('#00FF00')).toBeTruthy();
  await user.keyboard('{Tab}');
  expect(screen.getByText('rgb(0, 255, 0)')).toBeTruthy();
  await user.keyboard('{Tab}');
  expect(screen.getByText('hsl(120, 100%, 50%)')).toBeTruthy();
  await user.keyboard('{Tab}');
  expect(screen.getByText('hsb(120, 100%, 100%)')).toBeTruthy();
  await user.keyboard('{Enter}');
  expect(onPick).toHaveBeenCalledOnce();
  expect(onPick).toHaveBeenCalledWith(
    color,
    expect.objectContaining({
      formattedValue: 'hsb(120, 100%, 100%)',
      createToken: false,
    }),
  );
  expect(interactions.getMode()).toBe('select');
  expect(screen.queryByText('hsb(120, 100%, 100%)')).toBeNull();
});

it('requests token creation with Command Shift Enter without leaking listeners after cancel', async () => {
  const user = userEvent.setup();
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 200;
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  document.body.append(canvas);
  const color = { r: 1, g: 0, b: 0, a: 1 };
  const handler = new EyedropperHandler(() => color);
  handler.init({
    canvas,
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext);
  const interactions = new InteractionLayer();
  interactions.register(handler);
  const onPick = vi.fn();
  const port = createCanvasEyedropperPort(interactions, canvas);
  port.start({ onPick, onCancel: vi.fn() });
  await handler.onPointerMove(
    new PointerEvent('pointermove', { clientX: 100, clientY: 100 }),
    canvas,
  );
  await user.keyboard('{Meta>}{Shift>}{Enter}{/Shift}{/Meta}');
  expect(onPick).toHaveBeenCalledWith(
    color,
    expect.objectContaining({ createToken: true }),
  );
  const cancel = port.start({ onPick, onCancel: vi.fn() });
  cancel();
  await user.keyboard('{Enter}');
  expect(onPick).toHaveBeenCalledOnce();
});

it('shows actual magnified pixels and restores canvas mode on cancellation', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 200;
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  document.body.append(canvas);
  const pixels = new Uint8Array(7 * 7 * 4);
  pixels.set([0, 255, 0, 255], (3 * 7 + 3) * 4);
  const handler = new EyedropperHandler(
    () => null,
    () => pixels,
  );
  handler.init({
    canvas,
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext);
  const interactions = new InteractionLayer();
  interactions.register(handler);
  const port = createCanvasEyedropperPort(interactions, canvas);
  const onCancel = vi.fn();
  const cancel = port.start({ onPick: vi.fn(), onCancel });
  expect(interactions.getMode()).toBe('eyedropper');
  await handler.onPointerMove(
    new PointerEvent('pointermove', { clientX: 100, clientY: 100 }),
    canvas,
  );
  expect(screen.getByText('#00FF00')).toBeTruthy();
  const loupe = screen.getByRole('img', { name: 'Magnified canvas pixels' });
  const preview = loupe.parentElement!;
  const radius = Number.parseFloat(loupe.style.height) / 2;
  expect(preview.style.transform).toBe('translateX(-50%)');
  expect(Number.parseFloat(preview.style.left)).toBe(100);
  expect(Number.parseFloat(preview.style.top) + radius).toBe(100);
  expect(loupe.childElementCount).toBe(49);
  expect((loupe.children[24] as HTMLElement).style.background).toBe(
    'rgb(0, 255, 0)',
  );
  canvas.dispatchEvent(
    new PointerEvent('pointermove', { clientX: 1, clientY: 1 }),
  );
  expect(Number.parseFloat(preview.style.left)).toBe(1);
  expect(Number.parseFloat(preview.style.top) + radius).toBe(1);
  cancel();
  expect(interactions.getMode()).toBe('select');
  expect(onCancel).toHaveBeenCalledOnce();
  expect(
    screen.queryByRole('img', { name: 'Magnified canvas pixels' }),
  ).toBeNull();
});
