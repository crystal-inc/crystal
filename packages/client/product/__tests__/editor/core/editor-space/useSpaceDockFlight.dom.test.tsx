import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useSpaceDockFlight } from '@/features/editor/core/hooks/useSpaceDockFlight';

it.each([
  { label: 'new pane', docked: true },
  { label: 'original strip', docked: false },
])('animates a released tab to the $label', async ({ docked }) => {
  const pane = document.createElement('section');
  pane.dataset.panelSpacePane = 'space-2';
  const destination = document.createElement('div');
  destination.dataset.panelSpaceTab = 'canvas-target';
  const tab = document.createElement('button');
  tab.id = 'canvas-target';
  destination.append(tab);
  pane.append(destination);
  document.body.append(pane);
  const source = document.createElement('div');
  const visual = document.createElement('div');
  vi.spyOn(source, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 20, 100, 28),
  );
  vi.spyOn(visual, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(110, 140, 100, 28),
  );
  vi.spyOn(destination, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(310, 40, 100, 28),
  );
  const animate = vi.fn(() => ({
    finished: Promise.resolve(),
    cancel: vi.fn(),
  }));
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLDivElement.prototype,
    'animate',
  );
  Object.defineProperty(HTMLDivElement.prototype, 'animate', {
    configurable: true,
    value: animate,
  });
  const { result, unmount } = renderHook(() => useSpaceDockFlight());
  try {
    result.current.tabRef.current = visual;
    result.current.land({
      source,
      destinationId: docked ? tab.id : undefined,
      newPane: docked,
    });
    expect(document.querySelector('[data-space-tab-landing]')).not.toBeNull();
    const transform = docked
      ? 'translate(200px, -100px)'
      : 'translate(-100px, -120px)';
    await waitFor(() =>
      expect(animate).toHaveBeenCalledWith(
        [
          { transform: 'none', opacity: 1 },
          { transform, opacity: 0 },
        ],
        expect.objectContaining({ duration: 185 }),
      ),
    );
    expect(pane.hasAttribute('data-space-pane-arriving')).toBe(docked);
    expect(document.querySelector('[data-space-tab-landing]')).toBeNull();
  } finally {
    unmount();
    pane.remove();
    if (descriptor)
      Object.defineProperty(HTMLDivElement.prototype, 'animate', descriptor);
    else Reflect.deleteProperty(HTMLDivElement.prototype, 'animate');
  }
});
