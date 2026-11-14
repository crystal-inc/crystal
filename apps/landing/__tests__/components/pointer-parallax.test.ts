import { afterEach, expect, it, vi } from 'vitest';
import { connectPointerParallax } from '../../src/components/pointer-parallax';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('tracks the containing surface, ignores touch, resets and disconnects', () => {
  vi.useFakeTimers();
  const motion = new EventTarget();
  const preference = Object.assign(motion, { matches: false });
  vi.stubGlobal('matchMedia', () => preference);
  const surface = document.createElement('section');
  surface.dataset.parallaxSurface = '';
  const layer = surface.appendChild(document.createElement('div'));
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 50, 400, 200),
  );
  const disconnect = connectPointerParallax(layer);
  const move = (pointerType: string, clientX: number, clientY: number) => {
    surface.dispatchEvent(
      Object.assign(new Event('pointermove'), {
        pointerType,
        clientX,
        clientY,
      }),
    );
    vi.advanceTimersByTime(20);
  };
  move('mouse', 500, 50);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('1');
  expect(layer.style.getPropertyValue('--pointer-y')).toBe('-1');
  move('touch', 100, 250);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('1');
  surface.dispatchEvent(new Event('pointerleave'));
  vi.advanceTimersByTime(20);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('0');
  move('mouse', 100, 250);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('-1');
  preference.matches = true;
  preference.dispatchEvent(new Event('change'));
  vi.advanceTimersByTime(20);
  move('mouse', 500, 50);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('0');
  disconnect?.();
  preference.matches = false;
  move('mouse', 500, 50);
  expect(layer.style.getPropertyValue('--pointer-x')).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});
