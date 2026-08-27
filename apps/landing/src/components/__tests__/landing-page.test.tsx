import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { landingCopy } from '../../content/landing-copy';
import { LandingPage } from '../landing-page';

afterEach(cleanup);

describe('LandingPage', () => {
  it('uses the official two-part Crystal mark in the navigation', () => {
    const { container } = render(<LandingPage />);
    const navigation = screen.getByRole('navigation');
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('viewBox')).toBe('-32 -32 452 450');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.querySelector('circle')).toBeNull();
    expect(within(navigation).getByText('Crystal')).toBeTruthy();
    expect(container.querySelectorAll('[data-brand-mark="crystal"]')).toHaveLength(1);
  });

  it('renders the navigation mark as a solid foreground shape', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation');
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('fill')).toBe('currentColor');
    expect(mark?.getAttribute('stroke')).toBe('none');
  });

  it('presents the real editor inside the pinned wallpaper showcase', () => {
    const { container } = render(<LandingPage />);
    const screenshot = screen.getByRole('img', {
      name: landingCopy.productAlt,
    });

    expect(screenshot.getAttribute('src')).toContain(
      'url=%2Fcrystal-editor.png',
    );
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(container.querySelector('[data-showcase-wallpaper]')).toBeTruthy();
    expect(container.querySelector('[data-product-pin]')).toBeTruthy();
    expect(container.querySelector('[data-demo-placement]')).toBeNull();
    expect(container.querySelector('[data-visual="crystal-lens"]')).toBeNull();
  });

  it('opens with the editorial hero before the wallpaper product stage', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const proof = container.querySelector('[data-section="product-proof"]');
    const heroInner = hero?.firstElementChild;

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      landingCopy.hero,
    );
    expect(heroInner?.firstElementChild?.tagName).toBe('H1');
    expect(within(hero as HTMLElement).getAllByText(landingCopy.hero)).toHaveLength(1);
    expect(hero?.querySelectorAll('a')).toHaveLength(2);
    expect(
      (hero?.compareDocumentPosition(proof as Node) ?? 0)
        & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('uses a restrained editorial sequence without decorative cards', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(container.querySelectorAll('[data-section]')).map(
      (node) => node.getAttribute('data-section'),
    );

    expect(sections).toEqual([
      'hero',
      'product-proof',
      'editorial-statement',
      'feature-chapters',
      'closing-field',
    ]);
    expect(container.querySelectorAll('[data-feature-chapter]')).toHaveLength(3);
    expect(container.querySelector('[data-marketing-card]')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('starts keyboard navigation with a centralized skip link', () => {
    const { container } = render(<LandingPage />);
    const firstLink = container.querySelector('a');

    expect(firstLink?.textContent).toBe(landingCopy.skipLink);
    expect(firstLink?.getAttribute('href')).toBe('#main-content');
    expect(container.querySelector('main')?.id).toBe('main-content');
  });

  it('exposes the compact navigation contract', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation');

    expect(within(navigation).getAllByRole('link')).toHaveLength(4);
    expect(
      within(navigation).getByRole('link', { name: landingCopy.navA }).getAttribute(
        'href',
      ),
    ).toBe('#product-proof');
    expect(
      within(navigation).getByRole('link', { name: landingCopy.navB }).getAttribute(
        'href',
      ),
    ).toBe('#editorial-statement');
    expect(
      within(navigation).getByRole('link', { name: landingCopy.navC }).getAttribute(
        'href',
      ),
    ).toBe('#feature-chapters');
    expect(
      within(navigation)
        .getByRole('link', { name: landingCopy.action })
        .getAttribute('href'),
    ).toBe('#closing-field');
  });

  it('keeps placeholder copy centralized while allowing the Crystal brand name', () => {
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
      'sed',
      'do',
      'eiusmod',
      'tempor',
      'incididunt',
      'ut',
      'labore',
      'et',
      'dolore',
      'magna',
      'aliqua',
    ]);
    const { framer: _framer, ...flatLandingCopy } = landingCopy;
    const copyValues = Object.values(flatLandingCopy).flatMap((value) =>
      Array.isArray(value) ? value : [value],
    );
    const renderedStrings = Array.from(container.querySelectorAll('*'))
      .filter((node) => node.children.length === 0 && node.textContent?.trim())
      .map((node) => node.textContent ?? '');
    const tokens = [...renderedStrings, ...copyValues].flatMap(
      (value) => value.toLowerCase().match(/[a-z]+/g) ?? [],
    );

    for (const token of tokens) {
      expect(vocabulary.has(token), token).toBe(true);
    }
  });
});
