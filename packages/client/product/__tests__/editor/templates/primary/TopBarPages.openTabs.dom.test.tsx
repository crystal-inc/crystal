import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  renderTopBar,
  strip,
  tabNames,
  openDocumentPages,
} from './_topBarPagesHarness';

afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
});
const renderPages = () =>
  renderTopBar({
    setup: (doc) => {
      doc.addPage('Home');
      doc.addPage('About');
    },
  });

describe('tabs are the open views', () => {
  it('closes a tab without deleting its document page', async () => {
    const { user, doc } = await renderPages();
    await user.click(screen.getByRole('button', { name: 'Close Home' }));
    expect(tabNames()).toEqual(['Page 1', 'About']);
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Home',
      'About',
    ]);
  });

  it('activates the neighbouring tab when the active view closes', async () => {
    const { user } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Home' }));
    await user.click(screen.getByRole('button', { name: 'Close Home' }));
    expect(
      within(strip()).getByRole('tab', { name: 'About', selected: true }),
    ).toBeTruthy();
  });

  it('returns to the dashboard when the final tab closes', async () => {
    const { user, doc } = await renderTopBar();
    await user.click(screen.getByRole('button', { name: 'Close Page 1' }));
    expect(tabNames()).toEqual([]);
    expect(screen.getByLabelText('Current screen').textContent).toBe(
      'dashboard',
    );
    expect(doc.getPages()).toHaveLength(1);
  });

  it('reopens a closed page from the pages dialog and appends its tab', async () => {
    const { user } = await renderPages();
    await user.click(screen.getByRole('button', { name: 'Close Home' }));
    const dialog = await openDocumentPages(user);
    await user.click(within(dialog).getByRole('button', { name: 'Home' }));
    expect(tabNames()).toEqual(['Page 1', 'About', 'Home']);
    expect(
      within(strip()).getByRole('tab', { name: 'Home', selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Pages' })).toBeNull();
  });

  it('activates an already open page without duplicating its tab', async () => {
    const { user } = await renderPages();
    const dialog = await openDocumentPages(user);
    await user.click(within(dialog).getByRole('button', { name: 'About' }));
    expect(tabNames()).toEqual(['Page 1', 'Home', 'About']);
    expect(
      within(strip()).getByRole('tab', { name: 'About', selected: true }),
    ).toBeTruthy();
  });

  it('deletes a page through the pages dialog and moves to its neighbour', async () => {
    const { user, doc } = await renderPages();
    await user.click(within(strip()).getByRole('tab', { name: 'Home' }));
    const dialog = await openDocumentPages(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Home' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Delete page' }),
    );
    await waitFor(() =>
      expect(doc.getPages().map((page) => page.name)).toEqual([
        'Page 1',
        'About',
      ]),
    );
    expect(
      within(strip()).getByRole('tab', { name: 'About', selected: true }),
    ).toBeTruthy();
    expect(within(strip()).queryByRole('tab', { name: 'Home' })).toBeNull();
  });
});
