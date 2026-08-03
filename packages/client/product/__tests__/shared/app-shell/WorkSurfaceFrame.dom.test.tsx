import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell, WORK_SURFACE_GUTTER } from '@/shared/app-shell';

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

  it('composes the work surface inside the owned frame surface', () => {
    const { container } = render(
      <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER}>
        <AppShell.WorkSurface aria-label='Filled work surface' />
      </AppShell.WorkSurfaceFrame>,
    );
    const { surface } = getFrameParts(container);
    const workSurface = screen.getByLabelText('Filled work surface');

    expect(workSurface.parentElement).toBe(surface);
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
      container.querySelectorAll<HTMLElement>(
        '[data-work-surface-decoration]',
      ),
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
    expect(root.style.overflow).not.toBe('hidden');
    expect(surface.style.boxShadow).toBe('');
    expect(surface.style.zIndex).toBe('');
    expect(surface.style.overflow).toBe('hidden');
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
});
