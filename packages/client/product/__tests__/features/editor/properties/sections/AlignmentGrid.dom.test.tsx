import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { AlignmentGrid } from '@/features/editor/ui/properties/sections/AlignmentGrid';

afterEach(cleanup);

describe('AlignmentGrid accessibility', () => {
  it('names every physical cell and exposes its pressed state', () => {
    render(
      <AlignmentGrid
        direction='horizontal'
        horizontal='start'
        vertical='start'
        onChange={vi.fn()}
      />,
    );

    const topLeft = screen.getByRole('button', {
      name: 'Top Left alignment',
    });
    expect(topLeft.getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Bottom Right alignment' }),
    ).toBeTruthy();
  });

  it('disables baseline when the primary alignment is mixed', () => {
    render(
      <AlignmentGrid
        direction='horizontal'
        horizontal={MIXED}
        vertical='start'
        onChange={vi.fn()}
      />,
    );

    expect(
      (screen.getByRole('button', { name: 'Baseline' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
