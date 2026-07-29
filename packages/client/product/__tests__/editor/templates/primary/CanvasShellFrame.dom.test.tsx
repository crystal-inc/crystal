import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CanvasShellFrame } from '@/features/editor/templates/primary/shell/CanvasShellFrame';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';

afterEach(() => cleanup());

function decorations(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"]')];
}

describe('CanvasShellFrame', () => {
  it('marks out the rounded shell box without owning the canvas', () => {
    const { container } = render(<CanvasShellFrame insetLeft />);

    // The frame is pure chrome: the renderer is a full-window layer mounted
    // elsewhere, so nothing here may sit in the hit path.
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains('pointer-events-none')).toBe(true);

    const box = decorations(container).find((node) => node.style.boxShadow)!;
    expect(box.style.borderRadius).toBe(`${WORK_SURFACE_CORNER_RADIUS}px`);
    expect(box.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(box.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(box.style.bottom).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(box.style.top).toBe('0px');
  });

  it('runs flush left when the docked panel supplies that margin', () => {
    const { container } = render(<CanvasShellFrame insetLeft={false} />);

    const box = decorations(container).find((node) => node.style.boxShadow)!;
    expect(box.style.left).toBe('0px');
    // …and the left gutter strip is not painted at all.
    const leftStrips = decorations(container).filter(
      (node) => node.style.left === '0px' && node.style.width === '6px',
    );
    expect(leftStrips).toHaveLength(0);
  });

  it('paints four inverse-corner masks that never take pointer input', () => {
    const { container } = render(<CanvasShellFrame insetLeft />);

    const masks = decorations(container).filter((node) =>
      node.style.background.includes('radial-gradient'),
    );
    expect(masks).toHaveLength(4);

    for (const mask of masks) {
      expect(mask.classList.contains('pointer-events-none')).toBe(true);
      expect(mask.style.width).toBe(`${WORK_SURFACE_CORNER_RADIUS}px`);
      // Transparent inside the radius, shell fill outside — an inverse quarter
      // circle, not a rounded square.
      expect(mask.style.background).toContain(
        `transparent 0 ${WORK_SURFACE_CORNER_RADIUS}px`,
      );
      expect(mask.style.background).toContain('var(--app-shell-bg)');
    }

    // One mask per corner, so all four gradient origins are distinct.
    const origins = new Set(masks.map((mask) => mask.style.background));
    expect(origins.size).toBe(4);
  });

  it('keeps every decoration out of the hit path', () => {
    const { container } = render(<CanvasShellFrame insetLeft />);

    for (const node of decorations(container)) {
      expect(node.classList.contains('pointer-events-none')).toBe(true);
    }
  });

  it('drops the visible rect when it unmounts', () => {
    useCanvasViewportSizeStore
      .getState()
      .setVisible({ x: 9, y: 9, width: 100, height: 100 });

    const view = render(<CanvasShellFrame insetLeft />);
    view.unmount();

    // A stale occlusion must not outlive the frame — anything centring on screen
    // would otherwise keep avoiding panels that are no longer there.
    expect(useCanvasViewportSizeStore.getState().visible).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });
});
