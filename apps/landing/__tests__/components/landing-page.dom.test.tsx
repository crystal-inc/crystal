import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '../../src/app/page';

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
  it('puts the skip link first and sends waitlist actions to the dedicated page', async () => {
    const track = vi.fn();
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    const { container } = render(<Page />);
    expect(
      container.querySelector('#after-tour')?.getAttribute('data-section'),
    ).toBe('teamwork');
    const product = screen.getByRole('img', {
      name: 'Crystal AI design editor canvas',
    });
    const editor = product.querySelector('iframe[data-editor-chrome]');
    expect(editor?.getAttribute('src')).toBe('/editor-embed.html');
    expect(editor?.hasAttribute('sandbox')).toBe(false);
    expect(editor?.hasAttribute('inert')).toBe(true);
    expect(editor?.getAttribute('aria-hidden')).toBe('true');
    expect(
      container.querySelector('.hero-contact a')?.getAttribute('href'),
    ).toBe('mailto:hello@crystal.design');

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
