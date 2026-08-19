import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TitlebarSurface } from '@/features/editor/templates/primary/TitlebarSurface';

const bridge = vi.hoisted(() => ({
  topExtension: null as {
    left: number;
    width: number;
  } | null,
}));

vi.mock(
  '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge',
  () => ({
    usePageTabWorkSurfaceExtension: () => ({
      topExtension: bridge.topExtension,
    }),
  }),
);

afterEach(() => {
  cleanup();
  bridge.topExtension = null;
});

function surfaceOf(container: HTMLElement): HTMLElement {
  const surface = container.querySelector<HTMLElement>(
    '[data-editor-titlebar-surface]',
  );
  if (!surface) throw new Error('titlebar surface did not render');
  return surface;
}

describe('titlebar surface', () => {
  it('is one solid layer while no tab is connected', () => {
    const { container } = render(<TitlebarSurface />);
    const surface = surfaceOf(container);

    expect(surface.style.backgroundImage).toBe(
      'linear-gradient(var(--app-surface-bg), var(--app-surface-bg))',
    );
    expect(surface.style.backgroundSize).toBe('');
  });

  it('stops painting under the connected tab and nowhere else', () => {
    bridge.topExtension = { left: 200, width: 118 };
    const { container } = render(<TitlebarSurface />);
    const surface = surfaceOf(container);

    // Leading column, trailing column, then the tab's own column carrying the
    // fade — the columns either side stay solid the whole way down, so the bar
    // opens for the tab and for nothing else.
    expect(surface.style.backgroundPosition).toBe('0px 0px, 318px 0px, 200px 0px');
    expect(surface.style.backgroundSize).toBe(
      '200px 100%, 100% 100%, 118px 100%',
    );
    expect(surface.style.backgroundImage).toContain('to bottom');
    expect(surface.style.backgroundRepeat).toBe('no-repeat');
  });
});
