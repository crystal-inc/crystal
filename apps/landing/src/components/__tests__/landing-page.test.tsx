import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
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

  it('exposes real navigation links with placeholder accessible names', () => {
    render(<LandingPage />);

    expect(screen.getByRole('navigation')).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(4);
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
