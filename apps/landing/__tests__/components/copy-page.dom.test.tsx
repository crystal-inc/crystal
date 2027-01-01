import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyPage } from '../../src/components/docs/copy-page';

const MARKDOWN = '# Vectors\n\nDraw with the pen.\n';
const PAGE = {
  markdownHref: '/docs/editor/vectors.md',
  pageUrl: 'https://crystal.design/docs/editor/vectors',
};

/** The clipboard as browsers have it: it waits for the text it was promised. */
let copied: string[];
class TestClipboardItem {
  constructor(readonly items: Record<string, Promise<Blob>>) {}
}

beforeEach(() => {
  copied = [];
  vi.stubGlobal('ClipboardItem', TestClipboardItem);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(response: () => Response) {
  const fetchPage = vi.fn(async (_href: string) => response());
  vi.stubGlobal('fetch', fetchPage);
  const user = userEvent.setup();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async ([item]: TestClipboardItem[]) => {
        copied.push(await (await item!.items['text/plain']!).text());
      },
    },
  });
  render(<CopyPage {...PAGE} />);
  return { user, fetchPage };
}

const menuButton = () =>
  screen.getByRole('button', { name: 'More ways to use this page' });

describe('CopyPage', () => {
  it('copies the page’s Markdown and says so', async () => {
    const { user, fetchPage } = setup(() => new Response(MARKDOWN));

    await user.click(screen.getByRole('button', { name: 'Copy page' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(fetchPage).toHaveBeenCalledWith(PAGE.markdownHref);
    expect(copied).toEqual([MARKDOWN]);
  });

  it('never copies an error page, and says the copy failed', async () => {
    const { user } = setup(() => new Response('Not found', { status: 404 }));

    await user.click(screen.getByRole('button', { name: 'Copy page' }));

    expect(
      await screen.findByRole('button', { name: 'Couldn’t copy' }),
    ).toBeTruthy();
    expect(copied).toEqual([]);
  });

  it('opens the Markdown, or a chat asked about the page’s address', async () => {
    const { user } = setup(() => new Response(MARKDOWN));
    expect(screen.queryByRole('link')).toBeNull();

    await user.click(menuButton());

    const href = (name: string) =>
      screen.getByRole('link', { name }).getAttribute('href') ?? '';
    expect(href('View as Markdown')).toBe(PAGE.markdownHref);
    for (const [name, chat] of [
      ['Open in Claude', 'https://claude.ai/new'],
      ['Open in ChatGPT', 'https://chatgpt.com/'],
    ] as const) {
      const url = new URL(href(name));
      expect(url.origin + url.pathname).toBe(chat);
      expect(url.searchParams.get('q')).toBe(
        `Read ${PAGE.pageUrl} so I can ask questions about it.`,
      );
    }
  });

  it('closes on Escape and gives focus back to the menu’s button', async () => {
    const { user } = setup(() => new Response(MARKDOWN));

    await user.click(menuButton());
    await user.tab();
    await user.keyboard('{Escape}');

    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuButton());
  });

  it('closes on a press outside it', async () => {
    const { user } = setup(() => new Response(MARKDOWN));

    await user.click(menuButton());
    await user.click(document.body);

    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
  });
});
