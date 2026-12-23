import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { motionValue } from 'framer-motion';
import { AppShell, WORK_SURFACE_GUTTER } from '@/shared/app-shell';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function getSurface(container: HTMLElement) {
  const surface = container.querySelector<HTMLDivElement>(
    '[data-work-surface-frame-surface]',
  );
  expect(surface).not.toBeNull();
  return surface as HTMLDivElement;
}

describe('AppShell.WorkSurfaceFrame', () => {
  it('reconnects a changed canvas observer while the chat reservation stays mounted', () => {
    const width = motionValue(0);
    const releaseFirst = vi.fn();
    const releaseSecond = vi.fn();
    const firstRef = vi.fn(() => releaseFirst);
    const secondRef = vi.fn(() => releaseSecond);
    const frame = (surfaceRef: () => () => void) => (
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        surfaceRef={surfaceRef}
        leading={<span>Chat</span>}
        leadingWidth={width}
      />
    );
    const view = render(frame(firstRef));
    expect(firstRef).toHaveBeenCalledOnce();
    view.rerender(frame(secondRef));
    expect(releaseFirst).toHaveBeenCalledOnce();
    expect(secondRef).toHaveBeenCalledOnce();
    view.unmount();
    expect(releaseSecond).toHaveBeenCalledOnce();
  });

  it('forwards the surface’s ref and composes children inside it', () => {
    const surfaceRef = createRef<HTMLDivElement>();
    const { container } = render(
      <AppShell.WorkSurfaceFrame
        leftInset={WORK_SURFACE_GUTTER}
        surfaceRef={surfaceRef}
      >
        <AppShell.WorkSurface aria-label='Filled work surface'>
          <span>Surface content</span>
        </AppShell.WorkSurface>
      </AppShell.WorkSurfaceFrame>,
    );
    const surface = getSurface(container);

    expect(surfaceRef.current).toBe(surface);
    const workSurface = screen.getByLabelText('Filled work surface');
    expect(surface.contains(workSurface)).toBe(true);
    expect(workSurface.contains(screen.getByText('Surface content'))).toBe(
      true,
    );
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

    // The gutters beside and below the frame, and its four corners.
    expect(decorations).toHaveLength(7);
    for (const decoration of decorations) {
      expect(decoration.getAttribute('aria-hidden')).toBe('true');
    }

    await user.click(screen.getByRole('button', { name: 'Open project' }));

    expect(onClick).toHaveBeenCalledOnce();
  });
});
