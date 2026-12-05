import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page, { metadata } from '../../src/app/page';
import { landingCopy } from '../../src/content/landing-copy';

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
  it('publishes the focused hero and a single decorative, same-origin editor preview', () => {
    const { container } = render(<Page />);
    const sections = Array.from(container.querySelectorAll('[data-section]'));
    expect(
      sections.map((section) => section.getAttribute('data-section')),
    ).toEqual(['hero', 'teamwork', 'toolkit', 'continuation']);
    expect(container.querySelector('#after-tour')).toBe(sections[1]);
    expect(screen.getByRole('contentinfo')).toBeTruthy();

    const hero = container.querySelector<HTMLElement>('[data-section="hero"]')!;
    const copy = hero.querySelector<HTMLElement>('[data-hero-copy]')!;
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]!.textContent).toBe(landingCopy.framer.hero.title);
    expect(copy.contains(headings[0]!)).toBe(true);
    expect(
      within(copy).getByText(landingCopy.framer.hero.description),
    ).toBeTruthy();
    expect(
      within(copy).getByRole('link', { name: 'Join the waitlist' }),
    ).toBeTruthy();
    expect(within(copy).getByText('Talk to the team').tagName).toBe('SUMMARY');
    expect(copy.querySelector('.hero-contact a')?.getAttribute('href')).toBe(
      'mailto:hello@crystal.design',
    );
    expect(hero.textContent).not.toMatch(/lorem/i);
    expect(metadata.title).not.toMatch(/lorem/i);
    expect(metadata.description).not.toMatch(/lorem/i);

    const product = within(hero).getByRole('img', {
      name: 'Crystal AI design editor canvas',
    });
    expect(
      copy.nextElementSibling?.querySelector('[data-product-screen]'),
    ).toBe(product);
    expect(hero.querySelectorAll('[data-product-screen]')).toHaveLength(1);
    // The playground drives the captured Layers and Inspector through its iframe.
    const chrome = product.querySelector('iframe[data-editor-chrome]');
    expect(chrome?.getAttribute('src')).toBe('/editor-embed.html');
    expect(chrome?.hasAttribute('sandbox')).toBe(false);
    expect(chrome?.hasAttribute('inert')).toBe(true);
    expect(chrome?.getAttribute('aria-hidden')).toBe('true');

    const visuals = hero.querySelectorAll('[data-hero-visual]');
    expect(visuals).toHaveLength(1);
    const fields = visuals[0]!.querySelectorAll('[data-hero-field]');
    expect(fields).toHaveLength(1);
    expect(fields[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(hero.querySelector('.hero-preview [role="group"]')).toBeNull();
    expect(hero.querySelectorAll('button')).toHaveLength(0);
    expect(
      hero.querySelector(
        '[data-load-motion], [data-visual-variant], #crystal-intro-fill',
      ),
    ).toBeNull();
  });

  it('puts the skip link first and sends waitlist actions to the dedicated page', async () => {
    const track = vi.fn();
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<Page />);
    const navigation = screen.getByRole('navigation', {
      name: 'Main navigation',
    });
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    await user.tab();
    expect(document.activeElement).toBe(skip);
    expect(navigation.contains(skip)).toBe(false);
    expect(skip.getAttribute('href')).toBe(`#${screen.getByRole('main').id}`);
    expect(screen.getByRole('main').id).toBe('main-content');

    const brand = within(navigation).getByRole('link', { name: 'Crystal' });
    expect(brand.getAttribute('href')).toBe('#main-content');
    const mark = brand.querySelector('[data-brand-mark="crystal"]');
    expect(mark?.getAttribute('fill')).toBe('currentColor');
    expect(mark?.getAttribute('stroke')).toBe('none');
    expect(within(navigation).getAllByRole('link')).toHaveLength(2);
    expect(navigation.querySelector('[data-load-motion]')).toBeNull();

    const actions = screen.getAllByRole('link', { name: 'Join the waitlist' });
    expect(actions).toHaveLength(3);
    for (const action of actions)
      expect(action.getAttribute('href')).toBe('/waitlist');
    const navigationAction = within(navigation).getByRole('link', {
      name: 'Join the waitlist',
    });
    navigationAction.addEventListener('click', (event) =>
      event.preventDefault(),
    );
    await user.click(navigationAction);
    expect(track).toHaveBeenCalledWith('waitlist_cta_click', {
      placement: 'navigation',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
