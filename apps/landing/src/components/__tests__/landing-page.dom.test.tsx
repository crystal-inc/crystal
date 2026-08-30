import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { landingCopy } from '../../content/landing-copy';
import { LandingPage } from '../landing-page';

afterEach(cleanup);

describe('LandingPage', () => {
  it('uses the official solid Crystal mark as the only navigation item', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('viewBox')).toBe('-32 -32 452 450');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.getAttribute('fill')).toBe('currentColor');
    expect(mark?.getAttribute('stroke')).toBe('none');
    expect(within(navigation).getAllByRole('link')).toHaveLength(1);
    expect(
      within(navigation).getByRole('link', { name: landingCopy.brandName }),
    ).toBeTruthy();
  });

  it('renders one focused hero and no sections below the fold', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(container.querySelectorAll('[data-section]'));

    expect(sections.map((section) => section.getAttribute('data-section'))).toEqual([
      'hero',
    ]);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(container.querySelector('[data-section="product-theater"]')).toBeNull();
    expect(container.querySelector('[data-section="workflow"]')).toBeNull();
    expect(container.querySelector('[data-section="closing"]')).toBeNull();
  });

  it('places one product editor screen directly after the low hero copy', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const copy = hero?.querySelector('[data-hero-copy]');
    const product = hero?.querySelector('[data-product-screen]');
    const image = product?.querySelector('img');

    expect(copy).toBeTruthy();
    expect(copy?.nextElementSibling).toBe(product);
    expect(copy?.querySelectorAll('a')).toHaveLength(1);
    expect(copy?.querySelector('[data-hero-support]')).toBeTruthy();
    expect(hero?.querySelectorAll('[data-product-screen]')).toHaveLength(1);
    expect(hero?.querySelectorAll('img')).toHaveLength(1);
    expect(image?.getAttribute('src')).toContain('crystal-editor.png');
    expect(image?.getAttribute('loading')).not.toBe('lazy');
  });

  it('starts keyboard navigation with a skip link outside the navigation', () => {
    const { container } = render(<LandingPage />);
    const firstLink = container.querySelector('a');
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });

    expect(firstLink?.textContent).toBe(landingCopy.skipLink);
    expect(firstLink?.getAttribute('href')).toBe('#main-content');
    expect(navigation.contains(firstLink)).toBe(false);
    expect(container.querySelector('main')?.id).toBe('main-content');
  });

  it('keeps all rendered copy inside the approved placeholder vocabulary', () => {
    const { container } = render(<LandingPage />);
    const vocabulary = new Set([
      'crystal',
      'lorem',
      'ipsum',
      'dolor',
      'sit',
      'amet',
      'consectetur',
      'adipiscing',
      'elit',
    ]);
    const renderedStrings = Array.from(container.querySelectorAll('*'))
      .filter((node) => node.children.length === 0 && node.textContent?.trim())
      .map((node) => node.textContent ?? '');
    const tokens = renderedStrings.flatMap(
      (value) => value.toLowerCase().match(/[a-z]+/g) ?? [],
    );

    for (const token of tokens) expect(vocabulary.has(token), token).toBe(true);
  });
});
