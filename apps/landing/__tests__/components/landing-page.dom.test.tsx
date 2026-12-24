import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listBlogPosts } from '../../src/content/blog/posts';
import { DOC_SECTIONS, docHref } from '../../src/content/docs/pages';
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
  it('pairs the Crystal mark with the download action in navigation', () => {
    render(<LandingPage locale='en' />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('viewBox')).toBe('-6.75 -6.75 94.5 94.5');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.getAttribute('fill')).toMatch(/^url\(#.+\)$/);
    expect(
      within(navigation).getByRole('link', { name: landingCopy.brandName }),
    ).toBeTruthy();
    expect(
      within(navigation)
        .getByRole('link', { name: landingCopy.navigationAction })
        .getAttribute('href'),
    ).toBe('/download');
    expect(
      within(navigation)
        .getByRole('link', { name: landingCopy.sourceAction })
        .getAttribute('href'),
    ).toBe('https://github.com/crystal-inc/crystal');
  });

  it('follows the headline with directions, the toolkit, effects, the FAQ and the download, then the footer', () => {
    const { container } = render(<LandingPage locale='en' />);
    const sections = Array.from(container.querySelectorAll('[data-section]'));

    expect(
      sections.map((section) => section.getAttribute('data-section')),
    ).toEqual([
      'hero',
      'agent',
      'directions',
      'toolkit',
      'effects',
      'faq',
      'download',
    ]);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('contentinfo')).toBeTruthy();
  });

  it('closes with a footer of the site in columns', () => {
    render(<LandingPage locale='en' />);
    const footer = within(screen.getByRole('contentinfo'));

    for (const column of landingCopy.footer.columns) {
      expect(footer.getByText(column.title)).toBeTruthy();
      for (const link of column.links) {
        const anchor = footer.getByRole('link', { name: link.label });
        expect(anchor.getAttribute('href')).toBe(link.href);
        expect(anchor.getAttribute('target')).toBe(
          'external' in link ? '_blank' : null,
        );
      }
    }
  });

  it('centres Product and Resources menus, then Pricing and Contact us', async () => {
    const user = userEvent.setup();
    render(<LandingPage locale='en' />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const centre = navigation.querySelector('.nav-links') as HTMLElement;

    expect(
      Array.from(centre.querySelectorAll('.nav-item')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['Product', 'Resources', 'Pricing', 'Contact us']);
    expect(
      within(centre)
        .getByRole('link', { name: 'Contact us' })
        .getAttribute('href'),
    ).toBe('/contact');

    const resources = within(centre).getByRole('button', { name: 'Resources' });
    expect(resources.getAttribute('aria-expanded')).toBe('false');
    expect(within(centre).queryByRole('link', { name: 'Blog' })).toBeNull();

    await user.click(resources);
    expect(resources.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(centre).getByRole('link', { name: 'Blog' }).getAttribute('href'),
    ).toBe('/blog');

    await user.keyboard('{Escape}');
    expect(resources.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(resources);
  });

  it('maps Product onto the docs: a group per section, a link per page', async () => {
    const user = userEvent.setup();
    render(<LandingPage locale='en' />);
    const centre = screen
      .getByRole('navigation', { name: landingCopy.navigationLabel })
      .querySelector('.nav-links') as HTMLElement;

    await user.click(within(centre).getByRole('button', { name: 'Product' }));

    for (const section of DOC_SECTIONS) {
      expect(within(centre).getByText(section.title)).toBeTruthy();
      for (const page of section.pages)
        expect(
          within(centre)
            .getByRole('link', { name: page.menuLabel ?? page.title })
            .getAttribute('href'),
        ).toBe(docHref(section, page));
    }
    expect(
      within(centre)
        .getByRole('link', { name: 'All docs' })
        .getAttribute('href'),
    ).toBe('/docs');
  });

  it('closes on the beta download under its intro, its ghosts hidden, with a word for Windows', () => {
    const { container } = render(<LandingPage locale='en' />);
    const section = container.querySelector(
      '[data-section="download"]',
    ) as HTMLElement;
    const copy = landingCopy.downloadSection;

    expect(
      within(section)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([copy.action, landingCopy.waitlist.join]);
    expect(
      within(section)
        .getByRole('link', { name: copy.action })
        .getAttribute('href'),
    ).toBe('/download');
    expect(within(section).getByText(/On Windows or Linux\?/)).toBeTruthy();
    expect(
      within(section)
        .getByRole('link', { name: 'Join the waitlist' })
        .getAttribute('href'),
    ).toBe('/download?for=waitlist');
    expect(
      within(section).getByRole('heading', { level: 2, name: copy.title }),
    ).toBeTruthy();
  });

  it('announces the newest post in the hero', () => {
    const { container } = render(<LandingPage locale='en' />);
    const hero = container.querySelector(
      '[data-section="hero"]',
    ) as HTMLElement;
    const [latest] = listBlogPosts();
    const news = hero.querySelector('.blog-news');

    expect(news?.getAttribute('href')).toBe(
      latest ? `/blog/${latest.slug}` : '/blog',
    );
    if (latest) {
      expect(news?.textContent).toContain(landingCopy.blog.navigationNew);
      expect(news?.textContent).toContain(latest.title);
    }
  });

  it('shows one button in every style on a keyboard, each key naming its style', () => {
    const { container } = render(<LandingPage locale='en' />);
    const section = container.querySelector(
      '[data-section="directions"]',
    ) as HTMLElement;
    const copy = landingCopy.directions;

    expect(
      within(section).getByRole('heading', { level: 2, name: copy.title }),
    ).toBeTruthy();
    expect(within(section).getByText(copy.lead)).toBeTruthy();
    // The keyboard is one described picture, not fourteen buttons.
    const keyboard = within(section).getByRole('img', { name: copy.keysLabel });
    expect(within(keyboard).queryAllByRole('button')).toHaveLength(0);
    const keys = [...keyboard.querySelectorAll('.direction-key[data-variant]')];
    expect(keys.map((key) => key.getAttribute('data-variant'))).toEqual(
      copy.variants.map((variant) => variant.id),
    );
    keys.forEach((key, index) => {
      expect(key.querySelector('.direction-legend')?.textContent).toBe(
        copy.variants[index]?.name,
      );
      expect(key.querySelector('.direction-button')?.textContent).toBe(
        copy.button,
      );
    });
  });

  it('fills a clicked blank key with the next made-up style, then checks and keeps one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ delay: null });
      const { container } = render(<LandingPage locale='en' />);
      const copy = landingCopy.directions;
      const keyboard = container.querySelector(
        '[data-section="directions"] .direction-keys',
      ) as HTMLElement;
      const blank = keyboard.querySelector<HTMLElement>('[data-blank]');
      const pill = keyboard.querySelector<HTMLElement>('[data-variant="pill"]');
      if (!blank || !pill) throw new Error('Keys missing.');
      const shownButtons = () =>
        [
          ...keyboard.querySelectorAll(
            '.direction-key:not([data-cleared]) .direction-button',
          ),
        ].map((button) => button.getAttribute('data-variant'));

      await user.click(blank);
      expect(blank.dataset.state).toBe('working');
      expect(blank.querySelector('.direction-button')).toBeNull();
      act(() => vi.advanceTimersByTime(1050));
      expect(blank.dataset.state).toBe('made');
      expect(blank.querySelector('.direction-legend')?.textContent).toBe(
        copy.generated[0]?.name,
      );

      await user.click(pill);
      await user.click(blank);
      expect(keyboard.querySelectorAll('.direction-check')).toHaveLength(1);
      expect(blank.querySelector('.direction-check')).not.toBeNull();

      await user.click(blank);
      expect(shownButtons()).toEqual([copy.generated[0]?.id]);

      await user.click(blank);
      expect(shownButtons()).toHaveLength(copy.variants.length + 1);
      expect(keyboard.querySelectorAll('.direction-check')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs each GPU effect on a decorative canvas over its caption', () => {
    const { container } = render(<LandingPage locale='en' />);
    const section = container.querySelector(
      '[data-section="effects"]',
    ) as HTMLElement;
    const copy = landingCopy.effects;

    expect(
      within(section).getByRole('heading', { level: 2, name: copy.title }),
    ).toBeTruthy();
    const panels = within(
      within(section).getByRole('list', { name: copy.panelsLabel }),
    ).getAllByRole('listitem');
    expect(panels).toHaveLength(copy.items.length);
    copy.items.forEach((item, index) => {
      const panel = panels[index] as HTMLElement;
      expect(panel.getAttribute('data-panel')).toBe(item.id);
      expect(panel.textContent).toContain(`${item.name}. ${item.description}`);
      expect(
        panel
          .querySelector('canvas.effect-canvas')
          ?.getAttribute('aria-hidden'),
      ).toBe('true');
    });
  });

  it('shows every capability as a card of one frame, the ones that set Crystal apart at work', () => {
    const { container } = render(<LandingPage locale='en' />);
    const toolkit = container.querySelector(
      '[data-section="toolkit"]',
    ) as HTMLElement;
    const copy = landingCopy.toolkit;

    expect(within(toolkit).getByRole('heading', { level: 2 }).textContent).toBe(
      copy.title,
    );
    expect(within(toolkit).getByText(copy.lead)).toBeTruthy();

    // Every capability is told once, in a card: its name, then what it
    // gives you.
    const cards = Array.from(toolkit.querySelectorAll('.toolkit-card'));
    expect(cards).toHaveLength(copy.rows.length);
    const told = cards.map((card) => [
      within(card as HTMLElement).getByRole('heading', { level: 3 })
        .textContent,
      card.querySelector('.toolkit-caption p')?.textContent,
    ]);
    expect(told.toSorted()).toEqual(
      copy.rows.map((row) => [row.capability, row.detail]).toSorted(),
    );

    // The agent leads, wide, beside MCP: the editor at work, and the same
    // turn as Claude Code prints it.
    const tiles = Array.from(toolkit.querySelectorAll('.toolkit-tile'));
    expect(tiles.map((tile) => tile.getAttribute('data-tile'))).toEqual([
      'agent',
      'mcp',
    ]);
    expect(tiles[0]?.hasAttribute('data-wide')).toBe(true);
    expect(tiles[1]?.textContent).toContain('crystal - read (MCP)');
    // The agent's tile is its own scene: the page built in the editor, with
    // its layers and properties, played whole.
    const build = within(tiles[0] as HTMLElement).getByRole('img', {
      name: copy.agentAlt,
    });
    expect(build.querySelector('iframe')?.getAttribute('src')).toBe(
      '/scenes/agent-build.html',
    );
    expect(build.hasAttribute('data-scene-segment')).toBe(false);

    // Under MCP, the plan you already have; below, the editor's basics, in
    // cards of text under the editor's icons.
    const notes = Array.from(toolkit.querySelectorAll('.toolkit-note'));
    expect(notes.map((note) => note.getAttribute('data-row'))).toEqual([
      'plan',
      'components',
      'layout',
      'themes',
    ]);

    // No comparison with other tools is drawn.
    expect(within(toolkit).queryByRole('tablist')).toBeNull();
  });

  it('answers the common questions as disclosures, above the download', () => {
    const { container } = render(<LandingPage locale='en' />);
    const faq = container.querySelector('[data-section="faq"]') as HTMLElement;
    const copy = landingCopy.faq;

    expect(within(faq).getByRole('heading', { level: 2 }).textContent).toBe(
      copy.title,
    );
    expect(
      Array.from(faq.querySelectorAll('details > summary h3')).map(
        (question) => question.textContent,
      ),
    ).toEqual(copy.items.map((item) => item.question));
    expect(
      Array.from(faq.querySelectorAll('details > p')).map(
        (answer) => answer.textContent,
      ),
    ).toEqual(copy.items.map((item) => item.answer));
    expect(faq.nextElementSibling?.getAttribute('data-section')).toBe(
      'download',
    );
  });

  it('shows the editor immediately below the headline and two actions', () => {
    const { container } = render(<LandingPage locale='en' />);
    const hero = container.querySelector('[data-section="hero"]');
    const copy = hero?.querySelector('[data-hero-copy]');
    const product = hero?.querySelector('[data-product-screen]');

    expect(copy).toBeTruthy();
    expect(
      copy?.nextElementSibling?.querySelector('[data-product-screen]'),
    ).toBe(product);
    expect(copy?.querySelectorAll('h1')).toHaveLength(1);
    expect(copy?.querySelector('h1')?.textContent).toBe(
      landingCopy.framer.hero.title,
    );
    expect(copy?.querySelector('p')?.textContent).toBe(
      landingCopy.framer.hero.description,
    );
    const actions = within(
      copy?.querySelector('[data-hero-actions]') as HTMLElement,
    ).getAllByRole('link');
    expect(actions.map((link) => link.textContent)).toEqual([
      landingCopy.framer.hero.primaryAction,
      landingCopy.framer.hero.secondaryAction,
    ]);
    expect(actions.map((link) => link.getAttribute('href'))).toEqual([
      '/download',
      landingCopy.sourceHref,
    ]);
    expect(within(copy as HTMLElement).queryAllByRole('textbox')).toHaveLength(
      0,
    );
    expect(hero?.querySelectorAll('[data-product-screen]')).toHaveLength(1);
    // The hero plays the editor scene, inert, with the figure's description.
    const scene = within(product as HTMLElement).getByRole('img', {
      name: landingCopy.framer.hero.editorAlt,
    });
    const frame = scene.querySelector('iframe');
    expect(frame?.getAttribute('src')).toBe('/scenes/hero-editor.html');
    expect(frame?.hasAttribute('inert')).toBe(true);
  });

  it('holds the agent turn and Claude Code over MCP on the hero window until it is scrolled to', () => {
    const { container } = render(<LandingPage locale='en' />);
    const hero = container.querySelector('[data-section="hero"]');
    const product = hero?.querySelector('[data-product-screen]') as HTMLElement;
    const terminal = hero?.querySelector('[data-hero-pane="mcp"]');

    // The turn and the terminal are two views of one generated scene page,
    // inert and described, held (hero-merge.ts) on the chat until scrolled to.
    const turn = within(product).getByRole('img', {
      name: landingCopy.agentSection.window.alt,
    });
    const shell = within(terminal as HTMLElement).getByRole('img', {
      name: landingCopy.agentSection.terminal.alt,
    });
    expect(
      [turn, shell].map((view) =>
        view.querySelector('iframe')?.getAttribute('src'),
      ),
    ).toEqual([
      '/scenes/agent-turn.html?view=window',
      '/scenes/agent-turn.html?view=terminal',
    ]);
    for (const view of [turn, shell]) {
      expect(view.hasAttribute('data-scene-hold')).toBe(true);
      expect(view.getAttribute('data-scene-segment')).toBe('chat');
      expect(view.querySelector('iframe')?.hasAttribute('inert')).toBe(true);
    }
  });

  it('renders one static decorative surface without comparison controls', () => {
    const { container } = render(<LandingPage locale='en' />);
    const hero = container.querySelector('[data-section="hero"]');
    const visual = hero?.querySelector('[data-hero-visual]');
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });

    expect(visual).toBeTruthy();
    expect(container.querySelector('#crystal-intro-fill')).toBeNull();
    expect(hero?.querySelectorAll('[data-hero-visual]')).toHaveLength(1);
    // The navigation and the hero stand on one sky, drawn on one canvas.
    expect(
      container.querySelectorAll('[data-hero-scene] [data-hero-field] canvas'),
    ).toHaveLength(1);
    expect(hero?.querySelector('[data-load-motion]')).toBeNull();
    expect(navigation.querySelector('[data-load-motion]')).toBeNull();
    // The hero's actions are links; its only buttons are the agent switch
    // that comes in once the window holds.
    expect(
      Array.from(hero?.querySelectorAll('button') ?? []).every((button) =>
        button.closest('.hero-modes'),
      ),
    ).toBe(true);
    expect(hero?.querySelector('[data-visual-variant]')).toBeNull();
  });

  it('starts keyboard navigation with a skip link outside the navigation', () => {
    const { container } = render(<LandingPage locale='en' />);
    const firstLink = container.querySelector('a');
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });

    expect(firstLink?.textContent).toBe(landingCopy.skipLink);
    expect(firstLink?.getAttribute('href')).toBe('#main-content');
    expect(navigation.contains(firstLink)).toBe(false);
    expect(container.querySelector('main')?.id).toBe('main-content');
  });

  it.each([
    ['navigation', landingCopy.navigationAction, 'navigation'],
    ['hero', landingCopy.framer.hero.primaryAction, 'main'],
  ] as const)(
    'links the %s download action to the download screen and records its placement',
    async (placement, name, landmark) => {
      const track = vi.fn();
      vi.stubGlobal('umami', { track });
      const user = userEvent.setup();
      render(<LandingPage locale='en' />);
      const region =
        landmark === 'navigation'
          ? screen.getByRole('navigation', {
              name: landingCopy.navigationLabel,
            })
          : screen.getByRole(landmark);
      const action = within(region).getByRole('link', { name });
      expect(action.getAttribute('href')).toBe('/download');
      action.addEventListener('click', (event) => event.preventDefault());
      await user.click(action);
      expect(track).toHaveBeenCalledWith('download_cta_click', { placement });
    },
  );

  it('does not render placeholder copy in the focused hero', () => {
    const { container } = render(<LandingPage locale='en' />);
    const hero = container.querySelector('[data-section="hero"]');

    expect(hero?.textContent?.toLowerCase()).not.toContain('lorem');
  });
});
