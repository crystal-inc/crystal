import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SelectionColorRows } from '@/features/editor/ui/properties/sections/SelectionColorRows';
import type { SelectionColor } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';

it('keeps only a viewport of color controls mounted and preserves an open picker anchor', async () => {
  if (typeof ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }
  const colors: SelectionColor[] = Array.from(
    { length: 3_020 },
    (_, index) => ({
      key: String(index),
      kind: 'paint',
      boundPath: null,
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      opacity: 1,
      occurrences: [],
    }),
  );
  const content = (entries: readonly SelectionColor[]) => (
    <div
      data-properties-scroll=''
      data-testid='viewport'
      ref={(node) => {
        if (node)
          Object.defineProperties(node, {
            clientWidth: { value: 240 },
            clientHeight: { value: 320 },
          });
      }}
    >
      <SelectionColorRows colors={entries} pinnedIndex={0}>
        {({ key }) => <button type='button'>Color {key}</button>}
      </SelectionColorRows>
    </div>
  );
  try {
    const mounted = render(content(colors));
    const anchor = await screen.findByRole('button', { name: 'Color 0' });
    // Two to a row, a 320px viewport of 32px rows and a few kept around it.
    expect(screen.getAllByRole('button').length).toBeLessThan(50);
    expect(screen.queryByRole('button', { name: 'Color 3019' })).toBeNull();

    const last = colors.at(-1)!;
    const readOffscreenKey = vi.fn(() => last.key);
    mounted.rerender(
      content([
        ...colors.slice(0, -1),
        {
          ...last,
          get key() {
            return readOffscreenKey();
          },
        },
      ]),
    );
    expect(readOffscreenKey.mock.calls).toHaveLength(0);

    const viewport = screen.getByTestId('viewport');
    viewport.scrollTop = (colors.length / 2) * 32 - 320;
    vi.useFakeTimers();
    try {
      fireEvent.scroll(viewport);
      act(() => {
        vi.runOnlyPendingTimers();
      });
      expect(screen.getByRole('button', { name: 'Color 3019' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
    expect(screen.getByRole('button', { name: 'Color 0' })).toBe(anchor);
    expect(screen.getAllByRole('button').length).toBeLessThan(50);
  } finally {
    vi.unstubAllGlobals();
  }
});
