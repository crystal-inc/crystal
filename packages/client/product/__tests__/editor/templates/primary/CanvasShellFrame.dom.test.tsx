import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CanvasShellFrame } from '@/features/editor/templates/primary/shell/CanvasShellFrame';
import {
  CANVAS_CORNER_RADIUS,
  CANVAS_GUTTER,
} from '@/features/editor/templates/primary/shell/metrics';

afterEach(() => cleanup());

function decorations(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"]')];
}

describe('CanvasShellFrame', () => {
  it('clips the canvas without creating a focus-scroll container', () => {
    render(
      <CanvasShellFrame insetLeft>
        <div data-testid='canvas' />
      </CanvasShellFrame>,
    );

    const clip = screen.getByTestId('canvas').parentElement as HTMLElement;
    expect(clip.style.borderRadius).toBe(`${CANVAS_CORNER_RADIUS}px`);
    expect(clip.classList.contains('overflow-clip')).toBe(true);
    expect(clip.classList.contains('overflow-hidden')).toBe(false);
    expect(clip.style.left).toBe(`${CANVAS_GUTTER}px`);
    expect(clip.style.right).toBe(`${CANVAS_GUTTER}px`);
    expect(clip.style.bottom).toBe(`${CANVAS_GUTTER}px`);
    expect(clip.style.top).toBe('0px');
  });

  it('runs the canvas flush left when the docked panel supplies that margin', () => {
    const { container } = render(
      <CanvasShellFrame insetLeft={false}>
        <div data-testid='canvas' />
      </CanvasShellFrame>,
    );

    const clip = screen.getByTestId('canvas').parentElement as HTMLElement;
    expect(clip.style.left).toBe('0px');
    // …and the left gutter strip is not painted at all.
    const leftStrips = decorations(container).filter(
      (node) => node.style.left === '0px' && node.style.width === '6px',
    );
    expect(leftStrips).toHaveLength(0);
  });

  it('paints four inverse-corner masks that never take pointer input', () => {
    const { container } = render(
      <CanvasShellFrame insetLeft>
        <div />
      </CanvasShellFrame>,
    );

    const masks = decorations(container).filter((node) =>
      node.style.background.includes('radial-gradient'),
    );
    expect(masks).toHaveLength(4);

    for (const mask of masks) {
      expect(mask.classList.contains('pointer-events-none')).toBe(true);
      expect(mask.style.width).toBe(`${CANVAS_CORNER_RADIUS}px`);
      // Transparent inside the radius, shell fill outside — an inverse quarter
      // circle, not a rounded square.
      expect(mask.style.background).toContain(
        `transparent 0 ${CANVAS_CORNER_RADIUS}px`,
      );
      expect(mask.style.background).toContain('var(--editor-shell-bg)');
    }

    // One mask per corner, so all four gradient origins are distinct.
    const origins = new Set(masks.map((mask) => mask.style.background));
    expect(origins.size).toBe(4);
  });

  it('keeps every decoration out of the hit path', () => {
    const { container } = render(
      <CanvasShellFrame insetLeft>
        <div />
      </CanvasShellFrame>,
    );

    for (const node of decorations(container)) {
      expect(node.classList.contains('pointer-events-none')).toBe(true);
    }
  });
});
