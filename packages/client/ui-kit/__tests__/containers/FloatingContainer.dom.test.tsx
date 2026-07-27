import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FloatingContainer } from '../../src/containers/FloatingContainer';

afterEach(() => cleanup());

describe('<FloatingContainer>', () => {
  it('is an opaque surface — never a frosted one', () => {
    render(<FloatingContainer>content</FloatingContainer>);
    const surface = screen.getByText('content');

    // The whole point of this container next to `Glass`: content over a busy
    // canvas stays legible, so there is no backdrop filter to inherit.
    expect(surface.style.background).toBe('var(--floating-bg)');
    expect(surface.style.backdropFilter).toBe('');
    expect(surface.style.boxShadow).toBe('var(--floating-shadow)');
    expect(surface.classList.contains('overflow-hidden')).toBe(true);
  });

  it('keeps the inverted tone a contrast choice, not a theme', () => {
    render(<FloatingContainer tone='inverted'>menu</FloatingContainer>);
    const surface = screen.getByText('menu');

    expect(surface.dataset.tone).toBe('inverted');
    expect(surface.style.background).toBe('var(--floating-inverted-bg)');
    expect(surface.style.color).toBe('var(--floating-inverted-fg)');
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

  it('takes a radius and can drop its elevation when nested', () => {
    render(
      <FloatingContainer radius={10} elevated={false}>
        nested
      </FloatingContainer>,
    );
    const surface = screen.getByText('nested');

    expect(surface.style.borderRadius).toBe('10px');
    expect(surface.style.boxShadow).toBe('');
  });

  it('lets the caller override the surface last', () => {
    render(
      <FloatingContainer style={{ background: 'red' }}>over</FloatingContainer>,
    );

    expect(screen.getByText('over').style.background).toBe('red');
  });
});
