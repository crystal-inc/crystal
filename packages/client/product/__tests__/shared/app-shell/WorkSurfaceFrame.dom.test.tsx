import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppShell,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';

afterEach(cleanup);

function getFrameParts(container: HTMLElement) {
  const root = container.querySelector<HTMLElement>(
    '[data-work-surface-frame]',
  );
  const surface = container.querySelector<HTMLDivElement>(
    '[data-work-surface-frame-surface]',
  );

  expect(root).not.toBeNull();
  expect(surface).not.toBeNull();

  return {
    root: root as HTMLElement,
    surface: surface as HTMLDivElement,
  };
}

function getDecoration(container: HTMLElement, name: string) {
  const decoration = container.querySelector<HTMLElement>(
    `[data-work-surface-decoration="${name}"]`,
  );

  expect(decoration).not.toBeNull();
  return decoration as HTMLElement;
}

describe('AppShell.WorkSurfaceFrame', () => {
  it('places children and the surface ref on the owned inner surface box', () => {
    const surfaceRef = createRef<HTMLDivElement>();
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        surfaceRef={surfaceRef}
      >
        <span>Surface content</span>
      </AppShell.WorkSurfaceFrame>,
    );
    const { root, surface } = getFrameParts(container);

    expect(surfaceRef.current).toBe(surface);
    expect(screen.getByText('Surface content').parentElement).toBe(surface);
    expect(surface.parentElement).toBe(root);
  });

  it('owns metric-derived surface geometry and stays transparent by default', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} />,
    );
    const { surface } = getFrameParts(container);

    expect(surface.style.position).toBe('absolute');
    expect(surface.style.top).toBe('0px');
    expect(surface.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(surface.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(surface.style.bottom).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(surface.style.borderRadius).toBe(
      `${WORK_SURFACE_CORNER_RADIUS}px`,
    );
    expect(surface.style.overflow).toBe('hidden');
    expect(surface.style.boxShadow).toBe('var(--app-surface-shadow)');
    expect(surface.style.background).toBe('');
    expect(surface.style.backgroundColor).toBe('');
  });

  it('paints the shadow-bearing surface after every decoration in local stacking order', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} />,
    );
    const { root, surface } = getFrameParts(container);
    const positionedLayers = Array.from(root.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.style.position === 'absolute',
    );
    const decorations = Array.from(
      root.querySelectorAll<HTMLElement>('[data-work-surface-decoration]'),
    );

    expect(positionedLayers).toEqual([...decorations, surface]);
    for (const decoration of decorations) {
      expect(decoration.style.zIndex).toBe('');
    }
    expect(surface.style.zIndex).toBe('');
  });

  it('is a min-zero flex host that lets AppShell.WorkSurface fill it', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER}>
        <AppShell.WorkSurface aria-label='Filled work surface' />
      </AppShell.WorkSurfaceFrame>,
    );
    const { root, surface } = getFrameParts(container);
    const workSurface = screen.getByLabelText('Filled work surface');

    for (const className of [
      'relative',
      'flex',
      'flex-1',
      'min-h-0',
      'min-w-0',
    ]) {
      expect(root.classList.contains(className)).toBe(true);
    }
    expect(surface.style.display).toBe('flex');
    expect(surface.style.minWidth).toBe('0px');
    expect(surface.style.minHeight).toBe('0px');
    expect(workSurface.classList.contains('flex-1')).toBe(true);
    expect(workSurface.parentElement).toBe(surface);
  });

  it('keeps frame decorations out of the hit path while explicit content remains interactive', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER}>
        <button
          className='pointer-events-auto'
          style={{ pointerEvents: 'auto' }}
          type='button'
          onClick={onClick}
        >
          Open project
        </button>
      </AppShell.WorkSurfaceFrame>,
    );
    const { root, surface } = getFrameParts(container);
    const decorations = container.querySelectorAll<HTMLElement>(
      '[data-work-surface-decoration]',
    );

    expect(root.classList.contains('pointer-events-none')).toBe(true);
    expect(surface.style.pointerEvents).toBe('none');
    expect(decorations).toHaveLength(7);
    for (const decoration of decorations) {
      expect(decoration.style.pointerEvents).toBe('none');
    }

    await user.click(screen.getByRole('button', { name: 'Open project' }));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('paints four inverse corner masks with distinct opposite gradient origins', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} />,
    );
    const expectedOrigins = {
      'corner-top-left': 'bottom right',
      'corner-top-right': 'bottom left',
      'corner-bottom-left': 'top right',
      'corner-bottom-right': 'top left',
    } as const;

    for (const [name, origin] of Object.entries(expectedOrigins)) {
      const mask = getDecoration(container, name);

      expect(mask.style.width).toBe(`${WORK_SURFACE_CORNER_RADIUS}px`);
      expect(mask.style.height).toBe(`${WORK_SURFACE_CORNER_RADIUS}px`);
      expect(mask.style.backgroundImage).toBe(
        `radial-gradient(circle at ${origin}, transparent ${WORK_SURFACE_CORNER_RADIUS}px, var(--app-shell-bg) ${WORK_SURFACE_CORNER_RADIUS}px)`,
      );
      expect(mask.style.pointerEvents).toBe('none');
    }
  });

  it('renders metric-derived gutters and removes only the left gutter at zero inset', () => {
    const { container, rerender } = render(
      <AppShell.WorkSurfaceFrame leftInset={24} />,
    );
    const leftGutter = getDecoration(container, 'gutter-left');
    const rightGutter = getDecoration(container, 'gutter-right');
    const bottomGutter = getDecoration(container, 'gutter-bottom');

    expect(leftGutter.style.left).toBe('0px');
    expect(leftGutter.style.top).toBe('0px');
    expect(leftGutter.style.bottom).toBe('0px');
    expect(leftGutter.style.width).toBe('24px');
    expect(leftGutter.style.backgroundColor).toBe('var(--app-shell-bg)');

    expect(rightGutter.style.top).toBe('0px');
    expect(rightGutter.style.right).toBe('0px');
    expect(rightGutter.style.bottom).toBe('0px');
    expect(rightGutter.style.width).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(rightGutter.style.backgroundColor).toBe('var(--app-shell-bg)');

    expect(bottomGutter.style.left).toBe('0px');
    expect(bottomGutter.style.right).toBe('0px');
    expect(bottomGutter.style.bottom).toBe('0px');
    expect(bottomGutter.style.height).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(bottomGutter.style.backgroundColor).toBe('var(--app-shell-bg)');

    rerender(<AppShell.WorkSurfaceFrame leftInset={0} />);

    const { surface } = getFrameParts(container);
    expect(surface.style.left).toBe('0px');
    expect(
      container.querySelector('[data-work-surface-decoration="gutter-left"]'),
    ).toBeNull();
    expect(
      container.querySelectorAll('[data-work-surface-decoration]'),
    ).toHaveLength(6);
    expect(getDecoration(container, 'gutter-right')).toBeTruthy();
    expect(getDecoration(container, 'gutter-bottom')).toBeTruthy();
    expect(getDecoration(container, 'corner-top-left')).toBeTruthy();
    expect(getDecoration(container, 'corner-bottom-left')).toBeTruthy();
  });

  it('supports custom root props while surfaceClassName targets only the inner box', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        aria-label='Custom frame'
        className='custom-root overflow-visible shadow-none'
        data-product-region='workspace'
        leftInset={WORK_SURFACE_GUTTER}
        style={{ padding: 12 }}
        surfaceClassName='custom-surface rounded-none'
      />,
    );
    const { root, surface } = getFrameParts(container);

    expect(screen.getByLabelText('Custom frame')).toBe(root);
    expect(root.dataset.productRegion).toBe('workspace');
    expect(root.classList.contains('custom-root')).toBe(true);
    expect(root.classList.contains('custom-surface')).toBe(false);
    expect(root.style.padding).toBe('12px');

    expect(surface.classList.contains('custom-surface')).toBe(true);
    expect(surface.classList.contains('custom-root')).toBe(false);
    expect(surface.style.padding).toBe('');
    expect(surface.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(surface.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(surface.style.borderRadius).toBe(
      `${WORK_SURFACE_CORNER_RADIUS}px`,
    );
    expect(surface.style.overflow).toBe('hidden');
    expect(surface.style.boxShadow).toBe('var(--app-surface-shadow)');
  });
});
