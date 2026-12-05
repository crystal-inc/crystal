import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FloatingContainer } from '../../src/containers/FloatingContainer';

afterEach(() => cleanup());

describe('<FloatingContainer>', () => {
  it('keeps an opaque surface across tone, elevation, radius, and caller style changes', () => {
    const { rerender } = render(<FloatingContainer>content</FloatingContainer>);
    const surface = screen.getByText('content');

    // Content over a busy canvas stays legible, with no inherited backdrop filter.
    expect(surface.style.background).toBe('var(--floating-bg)');
    expect(surface.style.backdropFilter).toBe('');
    expect(surface.style.boxShadow).toBe('var(--floating-shadow)');
    expect(surface.classList.contains('overflow-hidden')).toBe(true);

    rerender(<FloatingContainer tone='inverted'>menu</FloatingContainer>);
    expect(screen.getByText('menu')).toBe(surface);
    expect(surface.dataset.tone).toBe('inverted');
    expect(surface.style.background).toBe('var(--floating-inverted-bg)');
    expect(surface.style.color).toBe('var(--floating-inverted-fg)');

    rerender(
      <FloatingContainer radius={10} elevated={false}>
        nested
      </FloatingContainer>,
    );
    expect(screen.getByText('nested')).toBe(surface);
    expect(surface.style.borderRadius).toBe('10px');
    expect(surface.style.boxShadow).toBe('');

    rerender(
      <FloatingContainer style={{ background: 'red' }}>over</FloatingContainer>,
    );
    expect(screen.getByText('over')).toBe(surface);
    expect(surface.style.background).toBe('red');
  });

  it('renders as a landmark so the surface costs no extra wrapper', () => {
    render(
      <FloatingContainer as='aside' aria-label='Properties'>
        fields
      </FloatingContainer>,
    );

    expect(
      screen.getByRole('complementary', { name: 'Properties' }),
    ).toBeTruthy();
  });
});
