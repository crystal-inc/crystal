import '../../_setup/clientHost';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WhatsNewRow } from '@/features/whats-new/ui/WhatsNewRow';
import { SidebarContext } from '@/shared/app-shell/sidebar/SidebarContext';
import { installSystemBrowserFixture } from '../../_systemBrowserFixture';

const RELEASES = 'https://github.com/crystal-inc/crystal/releases';
const release = (version: string, name: string | null) => ({
  name,
  tag_name: `v${version}`,
  html_url: `${RELEASES}/tag/v${version}`,
  published_at: '2026-12-31T18:02:45Z',
  body: 'Notes',
});

const fetchReleases = vi.fn<typeof fetch>();
let browser: ReturnType<typeof installSystemBrowserFixture>;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchReleases);
  browser = installSystemBrowserFixture();
});
afterEach(() => {
  cleanup();
  browser.restore();
  vi.unstubAllGlobals();
  fetchReleases.mockReset();
});

function renderRow() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SidebarContext value={{ id: 'sidebar', open: true }}>
        <WhatsNewRow />
      </SidebarContext>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  return {
    user,
    toggle: () =>
      user.click(screen.getByRole('button', { name: "What's new" })),
  };
}
const names = () =>
  screen.getAllByRole('menuitem').map((item) => item.firstChild?.textContent);

it('asks for the releases once opened, and opens the notes of the one picked', async () => {
  fetchReleases.mockImplementation(async () =>
    Response.json([
      release('1.0.18', 'Crystal 1.0.18'),
      release('1.0.17', null),
    ]),
  );
  const { user, toggle } = renderRow();
  expect(fetchReleases).not.toHaveBeenCalled();

  await toggle();
  await user.click(await screen.findByRole('menuitem', { name: /1\.0\.18/ }));
  expect(browser.openExternal).toHaveBeenLastCalledWith(
    `${RELEASES}/tag/v1.0.18`,
  );

  await toggle();
  // A release without a name goes by its tag.
  expect(names()).toEqual(['Crystal 1.0.18', 'v1.0.17', 'Show more']);
  await user.click(screen.getByRole('menuitem', { name: 'Show more' }));
  expect(browser.openExternal).toHaveBeenLastCalledWith(RELEASES);
  expect(fetchReleases).toHaveBeenCalledOnce();
});

it('still leads to all the releases when GitHub does not answer', async () => {
  fetchReleases.mockResolvedValue(new Response(null, { status: 403 }));
  const { user, toggle } = renderRow();
  await toggle();
  await waitFor(() => expect(screen.queryByText(/Loading/)).toBeNull());
  expect(names()).toEqual(['Show more']);
  await user.click(screen.getByRole('menuitem', { name: 'Show more' }));
  expect(browser.openExternal).toHaveBeenCalledExactlyOnceWith(RELEASES);
});
