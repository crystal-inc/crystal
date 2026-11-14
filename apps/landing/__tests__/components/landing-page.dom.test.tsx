import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { landingCopy } from '../../src/content/landing-copy';
import { LandingPage } from '../../src/components/landing-page';

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LandingPage', () => {
  it('pairs the official solid Crystal mark with the waitlist action in navigation', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('viewBox')).toBe('-32 -32 452 450');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.getAttribute('fill')).toBe('currentColor');
    expect(mark?.getAttribute('stroke')).toBe('none');
    expect(within(navigation).getAllByRole('link')).toHaveLength(2);
    expect(
      within(navigation).getByRole('link', { name: landingCopy.brandName }),
    ).toBeTruthy();
    expect(
      within(navigation).getByRole('link', {
        name: landingCopy.framer.navigation.action,
      }),
    ).toBeTruthy();
  });

  it('keeps one main headline and continues below the product tour', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(container.querySelectorAll('[data-section]'));

    expect(
      sections.map((section) => section.getAttribute('data-section')),
    ).toEqual(['hero', 'teamwork', 'toolkit', 'continuation']);
    expect(
      container.querySelector('#after-tour')?.getAttribute('data-section'),
    ).toBe('teamwork');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('contentinfo')).toBeTruthy();
    expect(
      container.querySelector('[data-section="product-theater"]'),
    ).toBeNull();
    expect(container.querySelector('[data-section="workflow"]')).toBeNull();
    expect(container.querySelector('[data-section="closing"]')).toBeNull();
  });

  it('shows the editor immediately below the headline, description, and two actions', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const copy = hero?.querySelector('[data-hero-copy]');
    const product = hero?.querySelector('[data-product-screen]');
    const chrome = product?.querySelector('[data-editor-chrome]');

    expect(copy).toBeTruthy();
    expect(
      copy?.nextElementSibling?.querySelector('[data-product-screen]'),
    ).toBe(product);
    expect(copy?.querySelectorAll('h1')).toHaveLength(1);
    expect(copy?.querySelector('h1')?.textContent).toBe(
      landingCopy.framer.hero.title,
    );
    expect(copy?.querySelector('[data-hero-support]')?.textContent).toContain(
      landingCopy.framer.hero.utility,
    );
    expect(copy?.querySelector('p')?.textContent).toBe(
      landingCopy.framer.hero.description,
    );
    expect(
      copy?.querySelector('.hero-contact summary')?.textContent,
    ).toBe('Talk to the team');
    expect(copy?.querySelector('.hero-contact a')?.getAttribute('href')).toBe(
      'mailto:hello@crystal.design',
    );
    expect(
      within(copy as HTMLElement).getByRole('link', {
        name: landingCopy.framer.hero.utility,
      }),
    ).toBeTruthy();
    expect(hero?.querySelectorAll('[data-product-screen]')).toHaveLength(1);
    // The editor screen is a static DOM snapshot of the REAL product,
    // embedded as an inert iframe — not a bitmap and not a rebuilt
    // imitation. It is same-origin (no sandbox) so the playground can drive
    // the snapshot's own Layers panel + Inspector through contentDocument.
    // The figure itself carries the accessible description.
    expect(hero?.querySelectorAll('img')).toHaveLength(0);
    expect(chrome).toBeTruthy();
    expect(chrome?.tagName).toBe('IFRAME');
    expect(chrome?.getAttribute('src')).toBe('/editor-embed.html');
    expect(chrome?.hasAttribute('sandbox')).toBe(false);
    expect(chrome?.hasAttribute('inert')).toBe(true);
    expect(chrome?.getAttribute('aria-hidden')).toBe('true');
    expect(product?.getAttribute('role')).toBe('img');
    expect(product?.getAttribute('aria-label')).toBe(
      landingCopy.framer.hero.editorAlt,
    );
  });

  it('renders one static decorative surface without comparison controls', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const visual = hero?.querySelector('[data-hero-visual]');
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });

    expect(visual).toBeTruthy();
    expect(container.querySelector('#crystal-intro-fill')).toBeNull();
    expect(hero?.querySelectorAll('[data-hero-visual]')).toHaveLength(1);
    expect(hero?.querySelectorAll('[data-hero-field]')).toHaveLength(1);
    expect(
      visual?.querySelector('[data-hero-field]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(hero?.querySelector('[data-load-motion]')).toBeNull();
    expect(navigation.querySelector('[data-load-motion]')).toBeNull();
    expect(hero?.querySelector('.hero-preview [role="group"]')).toBeNull();
    expect(hero?.querySelectorAll('button')).toHaveLength(0);
    expect(hero?.querySelector('[data-visual-variant]')).toBeNull();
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

  it('links every waitlist action to the dedicated screen and records its placement', async () => {
    const track = vi.fn();
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<LandingPage />);
    const actions = screen.getAllByRole('link', { name: 'Join the waitlist' });
    expect(actions).toHaveLength(3);
    for (const action of actions)
      expect(action.getAttribute('href')).toBe('/waitlist');
    const navigationAction = within(
      screen.getByRole('navigation', { name: landingCopy.navigationLabel }),
    ).getByRole('link', { name: 'Join the waitlist' });
    navigationAction.addEventListener('click', (event) =>
      event.preventDefault(),
    );
    await user.click(navigationAction);
    expect(track).toHaveBeenCalledWith('waitlist_cta_click', {
      placement: 'navigation',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not render placeholder copy in the focused hero', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');

    expect(hero?.textContent?.toLowerCase()).not.toContain('lorem');
  });
});
