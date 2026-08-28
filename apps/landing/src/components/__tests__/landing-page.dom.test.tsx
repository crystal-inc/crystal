import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { landingCopy } from '../../content/landing-copy';
import { LandingPage } from '../landing-page';
import navigationStyles from '../navigation.module.css';

afterEach(cleanup);

describe('LandingPage', () => {
  it('uses the official two-part Crystal mark in the navigation', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('viewBox')).toBe('-32 -32 452 450');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.querySelector('circle')).toBeNull();
    expect(within(navigation).getByText('Crystal')).toBeTruthy();
    expect(
      navigation.querySelectorAll('[data-brand-mark="crystal"]'),
    ).toHaveLength(1);
  });

  it('renders the navigation mark as a solid foreground shape', () => {
    render(<LandingPage />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const mark = navigation.querySelector('[data-brand-mark="crystal"]');

    expect(mark?.getAttribute('fill')).toBe('currentColor');
    expect(mark?.getAttribute('stroke')).toBe('none');
  });

  it('opens with the Framer-density hero and truthful Crystal theater', () => {
    const { container } = render(<LandingPage />);
    const hero = container.querySelector('[data-section="hero"]');
    const theater = container.querySelector('[data-section="product-theater"]');

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(hero?.querySelectorAll('a')).toHaveLength(2);
    expect(hero?.querySelector('[data-hero-utility]')).toBeTruthy();
    expect(theater?.querySelectorAll('img')).toHaveLength(2);
    expect(
      Array.from(theater?.querySelectorAll('img') ?? []).map((image) =>
        image.getAttribute('src'),
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('crystal-editor.png'),
        expect.stringContaining('crystal-agent.png'),
      ]),
    );
    expect(theater?.querySelector('button')).toBeNull();
    expect(theater?.querySelector('span')).toBeNull();

    const agentImage = Array.from(theater?.querySelectorAll('img') ?? []).find(
      (image) => image.getAttribute('src')?.includes('crystal-agent.png'),
    );
    expect(agentImage?.getAttribute('loading')).not.toBe('lazy');
  });

  it('renders a neutral wordmark band and four truthful workflow chapters', () => {
    const { container } = render(<LandingPage />);
    const band = container.querySelector('[data-section="trust-band"]');
    const workflow = container.querySelector('[data-section="workflow"]');
    const workflowImages = Array.from(workflow?.querySelectorAll('img') ?? []);

    expect(band?.querySelectorAll('[data-wordmark]')).toHaveLength(8);
    expect(workflow?.querySelectorAll('[data-workflow-chapter]')).toHaveLength(
      4,
    );
    expect(workflowImages).toHaveLength(5);
    expect(workflowImages.every((image) => image.style.transform === '')).toBe(
      true,
    );
    expect(workflow?.querySelectorAll('button,input,form')).toHaveLength(0);

    const chapters = workflow?.querySelectorAll('[data-workflow-chapter]');
    const connectionChapter = chapters?.item(3);
    expect(connectionChapter?.querySelectorAll('img')).toHaveLength(2);
    expect(
      Array.from(connectionChapter?.querySelectorAll('img') ?? []).map((image) =>
        image.getAttribute('src'),
      ),
    ).toEqual([
      expect.stringContaining('crystal-editor.png'),
      expect.stringContaining('crystal-agent.png'),
    ]);
    expect(
      connectionChapter?.querySelector('[data-workflow-connection]'),
    ).toBeTruthy();
  });

  it('renders the ten-tile non-claiming platform grid', () => {
    const { container } = render(<LandingPage />);
    const platform = container.querySelector('[data-section="platform"]');

    expect(platform?.querySelectorAll('[data-platform-tile]')).toHaveLength(10);
    expect(platform?.querySelectorAll('[data-product-crop]')).toHaveLength(5);
    expect(platform?.querySelectorAll('[data-abstract-graphic]')).toHaveLength(
      5,
    );
    expect(platform?.querySelectorAll('button,input,form')).toHaveLength(0);
  });

  it('places product crops in the hierarchy-defining platform tiles', () => {
    const { container } = render(<LandingPage />);
    const tiles = Array.from(
      container.querySelectorAll(
        '[data-section="platform"] [data-platform-tile]',
      ),
    );
    const kinds = tiles.map((tile) => {
      if (tile.querySelector('[data-product-crop]')) return 'product';
      return tile
        .querySelector('[data-abstract-graphic]')
        ?.getAttribute('data-abstract-motif');
    });

    expect(kinds).toEqual([
      'product',
      'product',
      'product',
      'type',
      'grid',
      'radial',
      'product',
      'product',
      'contour',
      'timeline',
    ]);

    for (const abstract of container.querySelectorAll(
      '[data-section="platform"] [data-abstract-graphic]',
    )) {
      expect(abstract.children.length).toBeGreaterThan(0);
    }
  });

  it('renders an eight-tile artifact mosaic and three proof chapters without endorsements', () => {
    const { container } = render(<LandingPage />);
    const gallery = container.querySelector('[data-section="gallery"]');
    const proof = container.querySelector('[data-section="proof"]');

    expect(gallery?.querySelectorAll('[data-gallery-tile]')).toHaveLength(8);
    expect(proof?.querySelectorAll('[data-proof-chapter]')).toHaveLength(3);
    expect(container.querySelector('[data-testimonial]')).toBeNull();
    expect(container.querySelector('[data-customer-logo]')).toBeNull();
    expect(container.querySelector('[data-metric]')).toBeNull();
  });

  it('renders distinct process, professional, and community proof modes', () => {
    const { container } = render(<LandingPage />);
    const chapters = Array.from(
      container.querySelectorAll('[data-proof-chapter]'),
    );

    expect(chapters.map((chapter) => chapter.getAttribute('data-proof-mode'))).toEqual(
      ['process', 'professional', 'community'],
    );

    const process = chapters[0];
    expect(process?.querySelector('[data-proof-sequence]')).toBeTruthy();
    expect(process?.querySelectorAll('[data-proof-state]')).toHaveLength(3);
    expect(
      Array.from(process?.querySelectorAll('img') ?? []).map((image) =>
        image.getAttribute('src'),
      ),
    ).toEqual([
      expect.stringContaining('crystal-editor.png'),
      expect.stringContaining('crystal-agent.png'),
      expect.stringContaining('crystal-editor.png'),
    ]);
    expect(process?.querySelectorAll('figcaption')).toHaveLength(3);

    const professional = chapters[1];
    expect(professional?.querySelector('[data-proof-product-copy]')).toBeTruthy();
    expect(professional?.querySelectorAll('img')).toHaveLength(1);

    const community = chapters[2];
    expect(community?.querySelector('[data-proof-mosaic]')).toBeTruthy();
    expect(
      community?.querySelectorAll('[data-brand-mark="crystal"]'),
    ).toHaveLength(2);
    expect(community?.querySelector('[data-proof-grid]')).toBeTruthy();
    expect(community?.querySelector('[data-proof-contour]')).toBeTruthy();
    expect(community?.querySelectorAll('[data-product-fragment] img')).toHaveLength(
      2,
    );
  });

  it('renders the complete approved section order', () => {
    const { container } = render(<LandingPage />);
    const sections = Array.from(
      container.querySelectorAll('[data-section]'),
    ).map((node) => node.getAttribute('data-section'));

    expect(sections).toEqual([
      'hero',
      'product-theater',
      'trust-band',
      'workflow',
      'platform',
      'gallery',
      'proof',
      'closing',
    ]);
  });

  it('marks every orchestrated motion surface for the shared reduced-motion policy', () => {
    const { container } = render(<LandingPage />);

    expect(container.querySelectorAll('[data-motion-surface]')).toHaveLength(8);
    expect(
      Array.from(container.querySelectorAll('[data-load-motion]')).map((node) =>
        node.getAttribute('data-load-motion'),
      ),
    ).toEqual(['navigation', 'hero']);
    expect(container.querySelectorAll('[data-workflow-reveal]')).toHaveLength(4);
    expect(
      container.querySelector(
        '[data-load-motion="hero"][data-motion-surface]',
      ),
    ).toBeTruthy();

    for (const reveal of container.querySelectorAll('[data-workflow-reveal]')) {
      expect(reveal.querySelector('img')).toBeTruthy();
      expect(reveal.querySelector('aside')).toBeTruthy();
    }
  });

  it('keeps the closing composer visual and non-submitting', () => {
    const { container } = render(<LandingPage />);
    const closing = container.querySelector('[data-section="closing"]');

    expect(closing?.querySelector('[data-inert-composer]')).toBeTruthy();
    expect(
      closing?.querySelectorAll('form,input,textarea,button'),
    ).toHaveLength(0);
    expect(
      screen.getByRole('contentinfo', { name: landingCopy.brandName }),
    ).toBeTruthy();
  });

  it('starts keyboard navigation with a centralized skip link', () => {
    const { container } = render(<LandingPage />);
    const firstLink = container.querySelector('a');
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });

    expect(firstLink?.textContent).toBe(landingCopy.skipLink);
    expect(firstLink?.getAttribute('href')).toBe('#main-content');
    expect(navigation.contains(firstLink)).toBe(false);
    expect(firstLink?.closest('nav')).toBeNull();
    expect(container.querySelector('main')?.id).toBe('main-content');
  });

  it('matches the compact navigation contract', () => {
    const { container } = render(<LandingPage />);
    const navigation = screen.getByRole('navigation', {
      name: landingCopy.navigationLabel,
    });
    const links = navigation.querySelector(`.${navigationStyles.links}`);
    const actions = navigation.querySelector(`.${navigationStyles.actions}`);
    const hrefs = within(navigation)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

    expect(links).toBeTruthy();
    expect(actions).toBeTruthy();
    expect(
      within(links as HTMLElement)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['#workflow', '#platform', '#gallery', '#proof']);
    expect(
      within(actions as HTMLElement)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['#proof', '#closing']);
    expect(within(navigation).getAllByRole('link')).toHaveLength(7);
    expect(hrefs).toEqual([
      '#main-content',
      '#workflow',
      '#platform',
      '#gallery',
      '#proof',
      '#proof',
      '#closing',
    ]);
    for (const href of new Set(hrefs)) {
      const target = container.querySelector(href as string);
      expect(target, href as string).toBeTruthy();
      expect(target?.hasAttribute('data-motion-surface'), href as string).toBe(
        false,
      );
    }
    expect(within(navigation).getByText('Crystal')).toBeTruthy();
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
    const copyValues = Object.entries(landingCopy)
      .filter(([key]) => key !== 'framer')
      .flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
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
