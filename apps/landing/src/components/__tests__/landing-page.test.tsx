import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LandingPage } from '../landing-page';
import { landingCopy } from '../../content/landing-copy';

afterEach(cleanup);

describe('LandingPage', () => {
  it('defines the complete binding palette with exact token values', () => {
    const globalsCss = readFileSync(
      resolve(process.cwd(), 'src/app/globals.css'),
      'utf8',
    );
    const tokens = {
      '--paper': '#F4F4F1',
      '--surface': '#FCFCFA',
      '--ink': '#11110F',
      '--graphite': '#777772',
      '--signal': '#5367FF',
      '--spectrum': '#C9D4FF',
    };

    for (const [token, value] of Object.entries(tokens)) {
      expect(globalsCss).toContain(`${token}: ${value};`);
    }
  });

  it('renders one main landmark and the approved section hierarchy', () => {
    render(<LandingPage />);

    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);
  });

  it('renders the visual thesis before the product proof', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const demo = container.querySelector('[data-section="product-proof"]');

    expect(hero).toBeTruthy();
    expect(demo).toBeTruthy();
    expect(
      (hero?.compareDocumentPosition(demo as Node) ?? 0)
        & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.querySelector('[data-visual="crystal-lens"]')).toBeTruthy();
  });

  it('renders the approved narrative sequence', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(
      container.querySelectorAll('[data-section]'),
    ).map((node) => node.getAttribute('data-section'));

    expect(sections).toEqual([
      'hero',
      'product-proof',
      'editorial-statement',
      'feature-chapters',
      'closing-field',
    ]);
  });

  it('keeps decorative optics out of the accessibility tree', () => {
    const { container } = render(<LandingPage />);
    const lenses = container.querySelectorAll('[data-visual="crystal-lens"]');

    expect(lenses.length).toBeGreaterThan(0);
    for (const lens of lenses) {
      expect(lens.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('ties the optical field to the explicit selected-agent state', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const lens = hero?.querySelector('[data-visual="crystal-lens"]');
    const selectedFragment = hero?.querySelector(
      '[data-fragment-cell="selected-agent"]',
    );
    const agentState = 'agent-active';

    expect(hero?.getAttribute('data-agent-state')).toBe(agentState);
    expect(lens?.getAttribute('data-agent-state')).toBe(agentState);
    expect(selectedFragment?.getAttribute('data-agent-state')).toBe(agentState);
  });

  it('places a localized displacement copy inside the hero lens', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const lens = hero?.querySelector('[data-visual="crystal-lens"]');
    const displacement = lens?.querySelector(
      '[data-lens-layer="displacement"]',
    );

    expect(lens?.getAttribute('data-lens-phase')).toBe('separate-resolve');
    expect(displacement?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      landingCopy.hero,
    );
  });

  it('renders three distinct focused product operations in compact chapters', () => {
    const { container } = render(<LandingPage />);
    const chapters = Array.from(
      container.querySelectorAll('[data-feature-index]'),
    );

    expect(chapters).toHaveLength(3);
    expect(
      chapters.map((chapter) =>
        chapter.querySelector('[data-demo-focus]')?.getAttribute('data-demo-focus'),
      ),
    ).toEqual(['selection', 'variants', 'agent']);
    expect(
      chapters.map((chapter) =>
        chapter.querySelector('[data-demo-focus]')?.getAttribute('data-compact'),
      ),
    ).toEqual(['true', 'true', 'true']);
  });

  it('starts keyboard navigation with a centralized skip link', () => {
    const { container } = render(<LandingPage />);
    const firstLink = container.querySelector('a');

    expect(firstLink?.textContent).toBe(landingCopy.skipLink);
    expect(firstLink?.getAttribute('href')).toBe('#main-content');
    expect(container.querySelector('main')?.id).toBe('main-content');
  });

  it('marks normal support copy for readable text contrast', () => {
    const { container } = render(<LandingPage />);
    const readableCopy = container.querySelectorAll(
      '[data-text-contrast="aa"]',
    );

    expect(readableCopy.length).toBeGreaterThanOrEqual(2);
    expect(
      Array.from(readableCopy).every((node) => node.textContent?.trim()),
    ).toBe(true);
  });

  it('exposes real navigation links with placeholder accessible names', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation');

    expect(within(navigation).getAllByRole('link')).toHaveLength(4);
    expect(
      within(navigation)
        .getByRole('link', { name: /^Lorem ipsum$/ })
        .getAttribute('href'),
    ).toBe('#product-proof');
    expect(
      within(navigation)
        .getByRole('link', { name: /^Dolor sit$/ })
        .getAttribute('href'),
    ).toBe('#editorial-statement');
    expect(
      within(navigation)
        .getByRole('link', {
          name: /^Amet consectetur$/,
        })
        .getAttribute('href'),
    ).toBe('#feature-chapters');
    expect(
      within(navigation)
        .getByRole('link', {
          name: /^Lorem ipsum dolor$/,
        })
        .getAttribute('href'),
    ).toBe('#closing-field');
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
      expect(vocabulary.has(token), token).toBe(true);
    }
  });
});
