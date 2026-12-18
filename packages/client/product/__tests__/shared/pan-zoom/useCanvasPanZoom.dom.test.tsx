import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useCanvasPanZoom } from '@/shared/pan-zoom/useCanvasPanZoom';

const LIMITS = { minScale: 0.5, maxScale: 8, travel: 10 };

function Surface({
  onMarquee,
  children,
}: {
  onMarquee?: (rect: DOMRectReadOnly, surface: HTMLElement) => void;
  children?: ReactNode;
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
      {children}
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

  it('leaves a press on a nested SVG path with its button', () => {
    render(
      <Surface>
        <button type='button' role='tab' aria-label='Agent'>
          <svg>
            <path d='M0 0h8' />
          </svg>
        </button>
      </Surface>,
    );
    const surface = screen.getByRole('application');
    surface.setPointerCapture = vi.fn();
    const path = screen.getByRole('tab').querySelector('path')!;
    expect(fireEvent.pointerDown(path, { pointerId: 1, button: 0 })).toBe(true);
    expect(surface.setPointerCapture).not.toHaveBeenCalled();
  });

  it('draws and clears a marquee without panning and reports its client rectangle when requested', () => {
    const { rerender } = render(<Surface />);
    const surface = screen.getByRole('application', { name: 'Surface' });
    surface.setPointerCapture = () => {};
    Object.defineProperty(surface, 'clientWidth', { value: 400 });
    Object.defineProperty(surface, 'clientHeight', { value: 400 });
    const offset = () =>
      screen.getByRole('status', { name: 'Offset' }).textContent;
    const marquee = () =>
      screen.getByRole('status', { name: 'Marquee' }).textContent;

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

  describe('content that scrolls itself', () => {
    function overflowing(element: HTMLElement) {
      element.style.overflowY = 'auto';
      element.style.overflowX = 'auto';
      Object.defineProperty(element, 'clientHeight', { value: 100 });
      Object.defineProperty(element, 'scrollHeight', { value: 400 });
      Object.defineProperty(element, 'clientWidth', { value: 100 });
      Object.defineProperty(element, 'scrollWidth', { value: 100 });
    }
    function setup() {
      render(
        <Surface>
          <div role='list' aria-label='Apps'>
            <div role='listitem'>Claude Code</div>
          </div>
          <p>Plain text</p>
        </Surface>,
      );
      const surface = screen.getByRole('application', { name: 'Surface' });
      surface.setPointerCapture = () => {};
      Object.defineProperty(surface, 'clientWidth', { value: 400 });
      Object.defineProperty(surface, 'clientHeight', { value: 400 });
      const list = screen.getByRole('list', { name: 'Apps' });
      overflowing(list);
      return { surface, list };
    }

    it('keeps a plain wheel over it for that content, and pans elsewhere', () => {
      setup();
      const item = screen.getByRole('listitem');
      const kept = fireEvent.wheel(item, { deltaY: 40 });
      expect(kept).toBe(true);
      expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
        '0,0',
      );

      const taken = fireEvent.wheel(screen.getByText('Plain text'), {
        deltaY: 40,
      });
      expect(taken).toBe(false);
      expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
        '0,-40',
      );
    });

    it('pans on a wheel along an axis the content does not scroll', () => {
      setup();
      fireEvent.wheel(screen.getByRole('listitem'), { deltaX: 40 });
      expect(screen.getByRole('status', { name: 'Offset' }).textContent).toBe(
        '-40,0',
      );
    });

    it('still zooms on Cmd+wheel over it', () => {
      setup();
      fireEvent.wheel(screen.getByRole('listitem'), {
        deltaY: -100,
        metaKey: true,
      });
      expect(
        Number(screen.getByRole('status', { name: 'Scale' }).textContent),
      ).toBeGreaterThan(1);
    });

    it('starts no marquee on a press inside it, so its scroll bar can be dragged', () => {
      const { list } = setup();
      drag(list, 0);
      expect(screen.getByRole('status', { name: 'Marquee' }).textContent).toBe(
        'none',
      );
    });
  });
});
