import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useOpenPageTabsStore } from '@/features/editor/core/stores/openPageTabs';

vi.mock(
  '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge',
  () => ({
    usePageTabWorkSurfaceCandidate: (candidate: boolean) => ({
      candidateRef: undefined,
      connected: candidate,
      canvasColor: '#ffffff',
    }),
  }),
);

afterEach(() => {
  cleanup();
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  useActivePageStore.setState({ activePageId: null });
  useOpenPageTabsStore.setState({ workspaceId: null, open: null });
});

const strip = () => screen.getByRole('tablist', { name: 'Pages' });
const tabNames = () =>
  within(strip())
    .getAllByRole('tab')
    .map((tab) => tab.textContent);

async function renderPages() {
  return renderWithDoc(<TopBarPages />, {
    setup: (doc) => {
      doc.addPage('Home');
      doc.addPage('About');
    },
  });
}

describe('tabs are the open pages', () => {
  it('closes a tab with its X without deleting the page', async () => {
    const { user, doc } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Page 1' }));

    await user.click(screen.getByRole('button', { name: 'Close Home' }));

    expect(tabNames()).toEqual(['Page 1', 'About']);
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Home',
      'About',
    ]);
  });

  it('hands the active page to the neighbouring tab and keeps the last tab', async () => {
    const { user } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Home' }));

    await user.click(screen.getByRole('button', { name: 'Close Home' }));
    expect(
      within(strip())
        .getByRole('tab', { name: 'About' })
        .getAttribute('aria-selected'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Close Page 1' }));
    expect(tabNames()).toEqual(['About']);
    expect(screen.queryByRole('button', { name: 'Close About' })).toBeNull();
  });

  it('reopens a closed page from the pages list, where it is marked closed', async () => {
    const { user } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Page 1' }));
    await user.click(screen.getByRole('button', { name: 'Close Home' }));

    await user.click(screen.getByRole('button', { name: 'All pages' }));
    const list = await screen.findByLabelText('All pages', {
      selector: 'div',
    });
    expect(
      within(list).getByRole('button', { name: 'Home (closed)' }),
    ).toBeTruthy();
    await user.click(within(list).getByRole('button', { name: 'Home (closed)' }));

    expect(tabNames()).toEqual(['Page 1', 'Home', 'About']);
    expect(
      within(strip()).getByRole('tab', { name: 'Home' }).getAttribute(
        'aria-selected',
      ),
    ).toBe('true');
  });

  it('filters the pages list as you type', async () => {
    const { user } = await renderPages();
    await user.click(screen.getByRole('button', { name: 'All pages' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search pages' }), 'ab');
    const list = screen.getByLabelText('All pages', { selector: 'div' });
    expect(
      within(list)
        .getAllByRole('button', { name: /^(Page 1|Home|About)/ })
        .map((button) => button.textContent),
    ).toEqual(['About']);
  });

  it('deletes a page only from the pages list, moving to its neighbour', async () => {
    const { user, doc } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Home' }));

    await user.click(screen.getByRole('button', { name: 'All pages' }));
    await user.click(screen.getByRole('button', { name: 'Delete Home' }));

    await waitFor(() =>
      expect(doc.getPages().map((page) => page.name)).toEqual([
        'Page 1',
        'About',
      ]),
    );
    await waitFor(() =>
      expect(
        within(strip())
          .getByRole('tab', { name: 'About' })
          .getAttribute('aria-selected'),
      ).toBe('true'),
    );
  });
});
