import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCanvasPanZoom } from '@/shared/pan-zoom/useCanvasPanZoom';

const LIMITS = { minScale: 0.5, maxScale: 8, travel: 10 };

function Surface({
  onMarquee,
}: {
  onMarquee?: (rect: DOMRectReadOnly, surface: HTMLElement) => void;
}) {
  const { surfaceProps, view, marquee } = useCanvasPanZoom(LIMITS, {
    onMarquee,
  });
  return (
    <div {...surfaceProps} role='application' aria-label='Surface'>
      <output aria-label='Offset'>{`${view.offset.x},${view.offset.y}`}</output>
      <output aria-label='Scale'>{view.scale}</output>
      <output aria-label='Marquee'>
        {marquee
          ? `${marquee.left},${marquee.top},${marquee.width},${marquee.height}`
          : 'none'}
      </output>
    </div>
  );
}

function drag(element: HTMLElement, button: number) {
  // Pointer drags have no userEvent model with capture; the handlers read these fields alone.
  fireEvent.pointerDown(element, {
    pointerId: 1,
    button,
    clientX: 0,
    clientY: 0,
  });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 30, clientY: 20 });
  fireEvent.pointerUp(element, { pointerId: 1, clientX: 30, clientY: 20 });
}

describe('useCanvasPanZoom', () => {
  afterEach(cleanup);

  it('draws and clears a marquee without panning and reports its client rectangle when requested', () => {
    const { rerender } = render(<Surface />);
    const surface = screen.getByRole('application', { name: 'Surface' });
    surface.setPointerCapture = () => {};
    Object.defineProperty(surface, 'clientWidth', { value: 400 });
    Object.defineProperty(surface, 'clientHeight', { value: 400 });
    const offset = () => screen.getByRole('status', { name: 'Offset' }).textContent;
    const marquee = () => screen.getByRole('status', { name: 'Marquee' }).textContent;

    drag(surface, 0);
    expect(offset()).toBe('0,0');
    expect(marquee()).toBe('none');

    fireEvent.pointerDown(surface, {
      pointerId: 1,
      button: 0,
      clientX: 40,
      clientY: 30,
    });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 10, clientY: 50 });
    expect(marquee()).toBe('10,30,30,20');
    expect(offset()).toBe('0,0');
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 10, clientY: 50 });
    expect(marquee()).toBe('none');

    const onMarquee = vi.fn();
    rerender(<Surface onMarquee={onMarquee} />);
    expect(screen.getByRole('application', { name: 'Surface' })).toBe(surface);
    expect(onMarquee).not.toHaveBeenCalled();
    fireEvent.pointerDown(surface, {
      pointerId: 2,
      button: 0,
      clientX: 5,
      clientY: 5,
    });
    fireEvent.pointerMove(surface, { pointerId: 2, clientX: 25, clientY: 15 });
    expect(onMarquee).toHaveBeenCalledTimes(1);
    const [rect, target] = onMarquee.mock.lastCall!;
    expect([rect.x, rect.y, rect.width, rect.height]).toEqual([5, 5, 20, 10]);
    expect(target).toBe(surface);
    fireEvent.pointerUp(surface, { pointerId: 2, clientX: 25, clientY: 15 });
    expect(marquee()).toBe('none');
  });

  it('pans on a left drag with Space held, and on a middle drag', () => {
    render(<Surface />);
    const surface = screen.getByRole('application', { name: 'Surface' });
    surface.setPointerCapture = () => {};
    Object.defineProperty(surface, 'clientWidth', { value: 400 });
    Object.defineProperty(surface, 'clientHeight', { value: 400 });

    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    drag(surface, 0);
    expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
      '30,20',
    );
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });

    drag(surface, 0);
    expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
      '30,20',
    );

    drag(surface, 1);
    expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
      '60,40',
    );
  });

  it('zooms with Cmd + and Cmd −, and Cmd 0 returns to 100%', () => {
    render(<Surface />);
    const scale = () =>
      Number(screen.getByRole('status', { name: 'Scale' }).textContent);
    fireEvent.keyDown(window, { key: '=', metaKey: true });
    expect(scale()).toBeGreaterThan(1);
    fireEvent.keyDown(window, { key: '0', metaKey: true });
    expect(scale()).toBe(1);
    fireEvent.keyDown(window, { key: '-', metaKey: true });
    expect(scale()).toBeLessThan(1);
  });
});
