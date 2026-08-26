import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LandingPage } from '../landing-page';
import { landingCopy } from '../../content/landing-copy';

describe('LandingPage', () => {
  it('renders one main landmark and the approved section hierarchy', () => {
    render(<LandingPage />);

    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);
  });

  it('keeps every visible string inside the lorem ipsum vocabulary', () => {
    const { container } = render(<LandingPage />);
    const vocabulary = new Set([
      'lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur',
      'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor',
      'incididunt', 'ut', 'labore', 'et', 'dolore', 'magna', 'aliqua',
    ]);
    const copyValues = Object.values(landingCopy).flatMap((value) =>
      Array.isArray(value) ? value : [value],
    );
    const tokens = [container.textContent ?? '', ...copyValues].flatMap(
      (value) => value.toLowerCase().match(/[a-z]+/g) ?? [],
    );

    for (const token of tokens) {
      expect(vocabulary.has(token)).toBe(true);
    }
  });
});
