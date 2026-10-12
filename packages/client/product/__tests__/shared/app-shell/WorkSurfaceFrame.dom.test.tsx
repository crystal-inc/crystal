import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell, WORK_SURFACE_GUTTER } from '@/shared/app-shell';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

describe('AppShell.WorkSurfaceFrame', () => {
  it('forwards the frame root independently from the inner surface', () => {
    const frameRef = createRef<HTMLDivElement>();
    const surfaceRef = createRef<HTMLDivElement>();
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        frameRef={frameRef}
        leftInset={WORK_SURFACE_GUTTER}
        surfaceRef={surfaceRef}
      />,
    );
    const { root, surface } = getFrameParts(container);

    expect(frameRef.current).toBe(root);
    expect(surfaceRef.current).toBe(surface);
  });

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
    expect(root.contains(screen.getByText('Surface content'))).toBe(true);
  });

  it('composes the work surface inside the owned frame surface', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER}>
        <AppShell.WorkSurface aria-label='Filled work surface' />
      </AppShell.WorkSurfaceFrame>,
    );
    getFrameParts(container);
    const workSurface = screen.getByLabelText('Filled work surface');

    expect(workSurface).toBeTruthy();
  });

  it('keeps the outer shadow on an unclipped layer above the gutter masks', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} />,
    );
    const { root, surface } = getFrameParts(container);
    const shadow = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-shadow]',
    );
    const decorations = Array.from(
      container.querySelectorAll<HTMLElement>('[data-work-surface-decoration]'),
    );

    expect(shadow).not.toBeNull();
    expect(Array.from(root.children)).toEqual([
      ...decorations,
      shadow,
      surface,
    ]);
    expect(shadow?.style.boxShadow).toBe('var(--app-surface-shadow)');
    expect(shadow?.style.pointerEvents).toBe('none');
    expect(shadow?.style.zIndex).toBe('50');
    expect(shadow?.style.borderRadius).toBe('12px');
    expect(root.style.overflow).not.toBe('hidden');
    expect(surface.style.boxShadow).toBe('');
    expect(surface.style.zIndex).toBe('');
    expect(surface.style.overflow).toBe('hidden');
    expect(surface.style.borderRadius).toBe('12px');
  });

  it('replaces the rectangular shadow with a transparent connected contour', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        shadow='inset'
        topExtensionColor='#fafafa'
        topExtension={{
          frameWidth: 900,
          frameHeight: 600,
          left: 220,
          width: 120,
          height: 36,
          shoulderRadius: 10,
          topRadius: 10,
        }}
      />,
    );
    const { surface } = getFrameParts(container);
    const contour = container.querySelector<SVGElement>(
      '[data-work-surface-frame-contour]',
    );
    const path = container.querySelector<SVGPathElement>(
      '[data-work-surface-contour-path]',
    );
    const seams = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-work-surface-frame-top-seam]',
      ),
    );

    expect(contour).not.toBeNull();
    expect(contour?.getAttribute('aria-hidden')).toBe('true');
    expect(contour?.style.pointerEvents).toBe('none');
    expect(contour?.style.top).toBe('-36px');
    expect(contour?.style.overflow).toBe('visible');
    expect(contour?.style.zIndex).toBe('50');
    expect(
      container.querySelector('[data-work-surface-frame-shadow]'),
    ).toBeNull();
    expect(path?.getAttribute('d')).toContain('H 210 A 10 10');
    expect(path?.getAttribute('fill')).toBe('#000');
    expect(path?.getAttribute('filter')).toMatch(/^url\(#/);
    expect(contour?.querySelector('rect')).toBeNull();
    expect(seams).toHaveLength(2);
    const leftSeam = seams.find(
      (seam) => seam.dataset.workSurfaceFrameTopSeamSide === 'left',
    );
    const rightSeam = seams.find(
      (seam) => seam.dataset.workSurfaceFrameTopSeamSide === 'right',
    );
    expect(leftSeam?.style.left).toBe('18px');
    expect(leftSeam?.style.width).toBe('192px');
    expect(rightSeam?.style.left).toBe('350px');
    expect(rightSeam?.style.width).toBe('532px');
    for (const seam of seams) {
      expect(seam.style.top).toBe('-1px');
      expect(seam.style.height).toBe('2px');
      expect(seam.style.backgroundColor).toBe('rgb(250, 250, 250)');
      expect(seam.style.pointerEvents).toBe('none');
      expect(seam.style.zIndex).toBe('49');
    }
    expect(surface.style.backgroundColor).toBe('');
  });

  it('keeps one raster subscription while the contour moves and resizes', () => {
    const NativeMutationObserver = globalThis.MutationObserver;
    const observers: MutationObserver[] = [];
    class TrackingMutationObserver extends NativeMutationObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        observers.push(this);
      }
    }
    vi.stubGlobal('MutationObserver', TrackingMutationObserver);

    const { rerender } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        shadow='inset'
        topExtension={{
          frameWidth: 900,
          frameHeight: 600,
          left: 220,
          width: 120,
          height: 36,
          shoulderRadius: 10,
          topRadius: 10,
        }}
      />,
    );

    rerender(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        shadow='inset'
        topExtension={{
          frameWidth: 760,
          frameHeight: 600,
          left: 176.25,
          width: 92.5,
          height: 36,
          shoulderRadius: 10,
          topRadius: 10,
        }}
      />,
    );

    expect(observers).toHaveLength(1);
  });

  it('keeps decorative chrome hidden while explicit content remains interactive', async () => {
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
    const decorations = container.querySelectorAll<HTMLElement>(
      '[data-work-surface-decoration]',
    );

    expect(decorations).toHaveLength(7);
    for (const decoration of decorations) {
      expect(decoration.getAttribute('aria-hidden')).toBe('true');
    }

    await user.click(screen.getByRole('button', { name: 'Open project' }));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('removes only the optional left decoration when no left inset is needed', () => {
    const { container, rerender } = render(
      <AppShell.WorkSurfaceFrame leftInset={24} />,
    );

    expect(
      container.querySelector('[data-work-surface-decoration="gutter-left"]'),
    ).toBeTruthy();

    rerender(<AppShell.WorkSurfaceFrame leftInset={0} />);

    expect(
      container.querySelector('[data-work-surface-decoration="gutter-left"]'),
    ).toBeNull();
    expect(
      container.querySelectorAll('[data-work-surface-decoration]'),
    ).toHaveLength(6);
  });

  it('draws every outer corner, and rounds its surface, at the radius it is given', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        cornerRadius={18}
      />,
    );
    const { surface } = getFrameParts(container);

    expect(surface.style.borderRadius).toBe('18px');
    const corners = container.querySelectorAll<HTMLElement>(
      '[data-work-surface-decoration^="corner-"]',
    );
    expect(corners).toHaveLength(4);
    for (const corner of corners) {
      expect(corner.style.width).toBe('18px');
      expect(corner.style.height).toBe('18px');
      expect(corner.style.backgroundImage).toContain('transparent 18px');
    }
  });

  it('lays content out in the inset box it is given while the surface stays the whole frame', () => {
    const surfaceRef = createRef<HTMLDivElement>();
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        surfaceRef={surfaceRef}
        contentInset={{ top: 6, right: 240, bottom: 6, left: 6 }}
      >
        <button type='button'>Overlay</button>
      </AppShell.WorkSurfaceFrame>,
    );
    const { surface } = getFrameParts(container);
    const box = screen.getByRole('button', { name: 'Overlay' }).parentElement!;

    expect(surfaceRef.current).toBe(surface);
    expect(box.parentElement).toBe(surface);
    expect(box.style.position).toBe('absolute');
    expect([
      box.style.top,
      box.style.right,
      box.style.bottom,
      box.style.left,
    ]).toEqual(['6px', '240px', '6px', '6px']);
  });
});
