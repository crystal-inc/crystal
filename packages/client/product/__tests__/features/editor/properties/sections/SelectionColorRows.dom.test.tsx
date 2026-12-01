import { fireEvent, render, screen } from '@testing-library/react';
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
  try {
    render(
      <div
        data-properties-scroll=''
        data-testid='viewport'
        ref={(node) => {
          if (node)
            Object.defineProperties(node, {
              offsetWidth: { value: 240 },
              offsetHeight: { value: 320 },
            });
        }}
      >
        <SelectionColorRows colors={colors} pinnedIndex={0}>
          {({ key }) => <button type='button'>Color {key}</button>}
        </SelectionColorRows>
      </div>,
    );
    const anchor = await screen.findByRole('button', { name: 'Color 0' });
    expect(screen.getAllByRole('button').length).toBeLessThan(30);
    expect(screen.queryByRole('button', { name: 'Color 3019' })).toBeNull();

    const viewport = screen.getByTestId('viewport');
    viewport.scrollTop = colors.length * 32 - 320;
    fireEvent.scroll(viewport);
    expect(
      await screen.findByRole('button', { name: 'Color 3019' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Color 0' })).toBe(anchor);
    expect(screen.getAllByRole('button').length).toBeLessThan(30);
  } finally {
    vi.unstubAllGlobals();
  }
});
