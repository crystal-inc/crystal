import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { landingCopy } from '../../content/landing-copy';
import { LandingPage } from '../landing-page';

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
    expect(within(navigation).getAllByRole('link')).toHaveLength(1);
    expect(
      within(navigation).getByRole('link', { name: landingCopy.brandName }),
    ).toBeTruthy();
    expect(
      within(navigation).getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    ).toBeTruthy();
  });

  it('renders one focused hero and no sections below the fold', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(container.querySelectorAll('[data-section]'));

    expect(
      sections.map((section) => section.getAttribute('data-section')),
    ).toEqual(['hero']);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(
      container.querySelector('[data-section="product-theater"]'),
    ).toBeNull();
    expect(container.querySelector('[data-section="workflow"]')).toBeNull();
    expect(container.querySelector('[data-section="closing"]')).toBeNull();
  });

  it('places one product editor screen directly after the headline-plus-waitlist-link copy', async () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const copy = hero?.querySelector('[data-hero-copy]');
    const product = hero?.querySelector('[data-product-screen]');
    const chrome = product?.querySelector('[data-editor-chrome]');

    expect(copy).toBeTruthy();
    expect(copy?.nextElementSibling).toBe(product);
    expect(copy?.querySelectorAll('h1')).toHaveLength(1);
    expect(copy?.querySelector('h1')?.textContent).toBe(
      landingCopy.framer.hero.title,
    );
    expect(copy?.querySelector('[data-hero-support]')?.textContent).toContain(
      landingCopy.framer.hero.utility,
    );
    expect(copy?.querySelectorAll('a')).toHaveLength(0);
    expect(
      within(copy as HTMLElement).getByRole('button', {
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
    // The src always arrives from an effect (never the initial render): the
    // server HTML has no src, and initializing state from readyState caused
    // a hydration mismatch React 19 refuses to patch.
    await waitFor(() =>
      expect(chrome?.getAttribute('src')).toBe('/editor-embed.html'),
    );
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
    expect(hero?.querySelectorAll('[data-hero-visual]')).toHaveLength(1);
    expect(hero?.querySelectorAll('[data-hero-field]')).toHaveLength(1);
    expect(
      visual?.querySelector('[data-hero-field]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(hero?.querySelector('[data-load-motion]')).toBeNull();
    expect(navigation.querySelector('[data-load-motion]')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    // The editor snapshot's own controls live inside the sandboxed inert
    // iframe (a separate document) — the hero's only INTERACTIVE button in
    // THIS document stays the waitlist trigger.
    expect(hero?.querySelectorAll('button')).toHaveLength(1);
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

  it('opens the waitlist dialog from navigation and confirms a subscription', async () => {
    const track = vi.fn();
    vi.stubGlobal('umami', { track });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { status: 'subscribed' } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const dialog = await screen.findByRole('dialog');

    await user.type(
      within(dialog).getByLabelText('Email'),
      'designer@example.com',
    );
    const newsletterCheckbox = within(dialog).getByRole('checkbox', {
      name: 'Keep me posted on Crystal',
    }) as HTMLInputElement;
    expect(newsletterCheckbox.checked).toBe(false);
    await user.click(newsletterCheckbox);
    expect(newsletterCheckbox.checked).toBe(true);
    await user.click(
      within(dialog).getByRole('button', { name: 'Join the waitlist' }),
    );

    expect(
      await within(dialog).findByRole('heading', {
        name: "You're on the list",
      }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/waitlist',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'designer@example.com',
          newsletterConsent: true,
        }),
      }),
    );
    expect(track).toHaveBeenNthCalledWith(1, 'waitlist_cta_click', {
      placement: 'navigation',
    });
    expect(track).toHaveBeenNthCalledWith(2, 'waitlist_signup_success');
    expect(track).toHaveBeenCalledTimes(2);
  });

  it('opens the waitlist dialog without a decorative accent dot', async () => {
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const dialog = await screen.findByRole('dialog');

    expect(
      dialog.querySelector(':scope > span[aria-hidden="true"]'),
    ).toBeNull();
  });

  it('keeps newsletter signup optional when joining the waitlist', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { status: 'subscribed' } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByLabelText('Email'),
      'designer@example.com',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Join the waitlist' }),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/waitlist',
      expect.objectContaining({
        body: JSON.stringify({
          email: 'designer@example.com',
          newsletterConsent: false,
        }),
      }),
    );
  });

  it('groups the newsletter checkbox with the email field and separates the submit action', async () => {
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const checkbox = within(await screen.findByRole('dialog')).getByRole(
      'checkbox',
      { name: 'Keep me posted on Crystal' },
    );
    const control = checkbox.parentElement;
    const visual = checkbox.nextElementSibling;
    const newsletterLabel = control?.parentElement;
    const submitButton = within(await screen.findByRole('dialog')).getByRole(
      'button',
      { name: 'Join the waitlist' },
    );

    expect(checkbox.className.split(/\s+/)).toContain('outline-none');
    expect(control?.className.split(/\s+/)).toContain('ml-0');
    expect(newsletterLabel?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['mt-1', 'min-h-8']),
    );
    expect(submitButton.className.split(/\s+/)).toContain('mt-5');
    expect(visual?.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'border-black/10',
        'peer-checked:border-ink',
        'peer-checked:bg-ink',
      ]),
    );
  });

  it("uses the email field's border as its only custom focus treatment", async () => {
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const emailField = within(dialog).getByLabelText('Email');
    const classes = emailField.className.split(/\s+/);

    expect(classes).toEqual(
      expect.arrayContaining([
        'border',
        'focus-visible:border-ink',
        'focus-visible:shadow-none!',
      ]),
    );
    expect(classes).not.toContain('focus-visible:border-2');
  });

  it('surfaces a validation error from the waitlist API without closing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'INVALID_EMAIL',
              message: 'Enter a valid email address.',
            },
          }),
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(
      screen.getByRole('button', {
        name: landingCopy.framer.navigation.action,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Email'), 'x@y.zz');
    await user.click(
      within(dialog).getByRole('button', { name: 'Join the waitlist' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      'Enter a valid email address.',
    );
    expect(within(dialog).getByLabelText('Email')).toBeTruthy();
  });

  it('does not render placeholder copy in the focused hero', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');

    expect(hero?.textContent?.toLowerCase()).not.toContain('lorem');
  });
});
