import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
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
  it('never closes a page with a middle click', async () => {
    const { user, doc } = await renderPages();
    // A page is removed by deleting it, never by a stray middle click.
    await user.pointer({
      keys: '[MouseMiddle]',
      target: within(strip()).getByRole('tab', { name: 'Home' }),
    });
    expect(tabNames()).toEqual(['Page 1', 'Home', 'About']);
    expect(doc.getPages()).toHaveLength(3);
  });

  it('keeps the final document page open and disables deleting it', async () => {
    const { user, doc } = await renderTopBar();
    expect(screen.queryByRole('button', { name: 'Close Page 1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Page 1 options' }));
    const remove = await screen.findByRole('menuitem', { name: 'Delete page' });
    expect(remove.hasAttribute('disabled')).toBe(true);
    await user.click(remove);
    expect(tabNames()).toEqual(['Page 1']);
    expect(doc.getPages()).toHaveLength(1);
  });

  it('reopens a previously closed page from the pages dialog in document order', async () => {
    const { user, tabs } = await renderPages();
    // Closing a page tab is still supported by the tab controller (for example
    // through a stored group's Close pages action), while page tabs themselves
    // expose Rename and Delete page rather than a close control.
    const home = within(strip()).getByRole('tab', { name: 'Home' });
    act(() => tabs().close([home.dataset.pageTabId!]));
    expect(tabNames()).toEqual(['Page 1', 'About']);
    const dialog = await openDocumentPages(user);
    await user.click(within(dialog).getByRole('button', { name: 'Home' }));
    expect(tabNames()).toEqual(['Page 1', 'Home', 'About']);
    expect(
      within(strip()).getByRole('tab', { name: 'Home', selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Pages' })).toBeNull();

    const reopenedDialog = await openDocumentPages(user);
    await user.click(
      within(reopenedDialog).getByRole('button', { name: 'About' }),
    );
    expect(tabNames()).toEqual(['Page 1', 'Home', 'About']);
    expect(
      within(strip()).getByRole('tab', { name: 'About', selected: true }),
    ).toBeTruthy();
  });

  it('deletes a page through the pages dialog and returns to the last visited surviving page', async () => {
    const { user, doc } = await renderPages();
    const activate = async (name: string) => {
      await user.click(within(strip()).getByRole('tab', { name }));
      await within(strip()).findByRole('tab', { name, selected: true });
    };
    await activate('About');
    await activate('Page 1');
    await activate('Home');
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
      await within(strip()).findByRole('tab', {
        name: 'Page 1',
        selected: true,
      }),
    ).toBeTruthy();
    expect(within(strip()).queryByRole('tab', { name: 'Home' })).toBeNull();
  });
});

describe('a library page saved as the active page', () => {
  it('is never restored as an open tab or the active page', async () => {
    let library = '';
    await renderTopBar({
      setup: (doc) => {
        library = doc.ensureLibraryPage();
        doc.reorderPages([
          library,
          ...doc.getUserPages().map((page) => page.id),
        ]);
      },
    });
    await waitFor(() => expect(tabNames().length).toBeGreaterThan(0));
    expect(tabNames()).not.toContain('Library components');
    await waitFor(() =>
      expect(useActivePageStore.getState().activePageId).not.toBe(library),
    );
    expect(useActivePageStore.getState().activePageId).not.toBe(null);
  });
});
