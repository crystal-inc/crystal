import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import {
  renderTopBar,
  strip,
  tabNames,
  openDocumentPages,
} from './_topBarPagesHarness';

afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
});

describe('persistent view tabs', () => {
  it('appends and activates the next page when an earlier tab is selected', async () => {
    const { user, doc } = await renderTopBar({
      setup: (doc) => void doc.addPage('Page 2'),
    });
    expect(
      within(strip()).getByRole('tab', { name: 'Page 1', selected: true }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'New page' }));
    expect(
      await within(strip()).findByRole('tab', {
        name: 'Page 3',
        selected: true,
      }),
    ).toBeTruthy();
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ]);
    expect(tabNames()).toEqual(['Page 1', 'Page 2', 'Page 3']);
  });

  it('answers a click on a tab before it changes the page', async () => {
    const { doc } = await renderTopBar({
      setup: (doc) => void doc.addPage('Page 2'),
    });
    const [first, second] = doc.getPages();
    const active = () => useActivePageStore.getState().activePageId;
    fireEvent.click(within(strip()).getByRole('tab', { name: 'Page 2' }));
    // Binding a large page holds the thread, so the tab has to be painted first.
    expect(
      within(strip()).getByRole('tab', { name: 'Page 2', selected: true }),
    ).toBeTruthy();
    expect(active()).toBe(first!.id);
    await waitFor(() => expect(active()).toBe(second!.id));
  });

  it('shows the new page order after a drop without switching the active page', async () => {
    const { doc } = await renderTopBar({
      setup: (doc) => void doc.addPage('Page 2'),
    });
    const [first, second] = within(strip()).getAllByRole('tab');
    for (const [index, tab] of [first!, second!].entries()) {
      const slot = tab.closest<HTMLElement>('.editor-tab-slot')!;
      slot.getBoundingClientRect = () =>
        DOMRect.fromRect({ x: index * 120, y: 0, width: 114, height: 42 });
    }

    fireEvent.pointerDown(first!, { button: 0, clientX: 50, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 70, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 180, clientY: 20 });
    fireEvent.pointerUp(window, { clientX: 180, clientY: 20 });

    await waitFor(() =>
      expect(doc.getPages().map((page) => page.name)).toEqual([
        'Page 2',
        'Page 1',
      ]),
    );
    expect(tabNames()).toEqual(['Page 2', 'Page 1']);
    expect(first!.getAttribute('aria-selected')).toBe('true');
  });

  it('shows and hides the header from the open page’s options only', async () => {
    const { user } = await renderTopBar({
      setup: (doc) => void doc.addPage('Page 2'),
    });
    const open = () => useEditorChromeStore.getState().headerOpen;
    const options = (page: string) =>
      user.click(screen.getByRole('button', { name: `${page} options` }));
    await options('Page 1');
    await user.click(screen.getByRole('menuitem', { name: 'Show header' }));
    expect(open()).toBe(true);
    await options('Page 1');
    await user.click(screen.getByRole('menuitem', { name: 'Hide header' }));
    expect(open()).toBe(false);
    // The other tabs have no control of their own, only the right-click menu.
    expect(screen.queryByRole('button', { name: 'Page 2 options' })).toBeNull();
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Page 2' }));
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /header$/ })).toBeNull();
  });

  it('renames a page from its tab and updates the document', async () => {
    const { user, doc } = await renderTopBar();
    await user.dblClick(within(strip()).getByRole('tab', { name: 'Page 1' }));
    const input = await screen.findByRole('textbox', { name: 'Page name' });
    await user.clear(input);
    await user.type(input, 'Home{Enter}');
    await waitFor(() => expect(doc.getPages()[0]?.name).toBe('Home'));
    expect(
      await within(strip()).findByRole('tab', { name: 'Home' }),
    ).toBeTruthy();
  });

  it('commits a long inline Page name and restores the named tab', async () => {
    const { user, doc } = await renderTopBar();
    await user.dblClick(screen.getByRole('tab', { name: 'Page 1' }));

    const name = screen.getByRole('textbox', { name: 'Page name' });
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(screen.queryByRole('button', { name: 'Close Page 1' })).toBeNull();

    const longName =
      'A page name long enough to overflow the original tab width';
    await user.clear(name);
    await user.type(name, longName);
    await user.keyboard('{Enter}');

    await waitFor(() => expect(doc.getPages()[0]?.name).toBe(longName));
    expect(
      await screen.findByRole('tab', { name: longName, selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Page name' })).toBeNull();
  });

  it('lists only the open document pages, never a page of another file', async () => {
    const { tabs, doc } = await renderTopBar();
    act(() => {
      tabs().updateWorkspace(doc.id, doc.getPages(), 'Current');
      tabs().open(
        { kind: 'canvas', workspaceId: 'other', pageId: 'other-page' },
        'Other page',
        'Other',
      );
    });
    expect(within(strip()).getByRole('tab', { name: 'Page 1' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Other page/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Spaces' })).toBeNull();
    expect(doc.getPages()).toHaveLength(1);
  });
});

describe('document page management', () => {
  async function grouped() {
    return renderTopBar({
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [
          doc.addPage('Home'),
          doc.addPage('About'),
        ]);
      },
    });
  }

  it('appends the next page outside the active group from the pages dialog', async () => {
    const { user, doc } = await renderTopBar({
      setup: (doc) => {
        doc.addPage('Page 2');
        doc.addPageGroup('Design', 'blue', [doc.getPages()[0]!.id]);
      },
    });
    const dialog = await openDocumentPages(user);
    await user.click(within(dialog).getByRole('button', { name: 'New page' }));
    expect(
      await within(strip()).findByRole('tab', {
        name: 'Page 3',
        selected: true,
      }),
    ).toBeTruthy();
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ]);
    expect(doc.getPages()[2]?.groupId).toBeNull();
    expect(tabNames()).toEqual(['Page 1', 'Page 2', 'Page 3']);
  });

  it('groups checked pages in document order even when selected in reverse', async () => {
    const { user, doc } = await renderTopBar({
      setup: (doc) => {
        doc.addPage('One');
        doc.addPage('Two');
      },
    });
    const dialog = await openDocumentPages(user);
    const groupButton = within(dialog).getByRole('button', {
      name: 'Group selected',
    });
    expect(groupButton.hasAttribute('disabled')).toBe(true);
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Select Two' }),
    );
    expect(groupButton.hasAttribute('disabled')).toBe(false);
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Select One' }),
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Group selected' }),
    );
    await screen.findByRole('textbox', { name: 'Group name' });
    const group = doc
      .getPageStripEntries()
      .find((entry) => entry.kind === 'group');
    if (group?.kind !== 'group') throw new Error('Expected stored page group');
    expect(group.pages.map((page) => page.name)).toEqual(['One', 'Two']);
  });

  it('shows groups only in the dialog and lets a collapsed group be renamed and ungrouped', async () => {
    const { user, doc } = await grouped();
    expect(within(strip()).queryByRole('group')).toBeNull();
    expect(within(strip()).getByRole('tab', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Design' })).toBeNull();
    const dialog = await openDocumentPages(user);

    const group = within(dialog).getByRole('button', { name: 'Design' });
    await user.click(group);
    expect(within(dialog).queryByRole('button', { name: 'Home' })).toBeNull();
    expect(within(strip()).getByRole('tab', { name: 'Home' })).toBeTruthy();
    await user.click(group);
    expect(within(dialog).getByRole('button', { name: 'Home' })).toBeTruthy();
    await user.click(group);
    await user.pointer({ keys: '[MouseRight]', target: group });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', { name: 'Group name' });
    await user.clear(input);
    await user.type(input, 'Product{Enter}');
    await waitFor(() => expect(doc.getPageGroups()[0]?.name).toBe('Product'));

    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Product' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Ungroup' }));
    await waitFor(() => expect(doc.getPageGroups()).toEqual([]));
    expect(within(dialog).getByRole('button', { name: 'Home' })).toBeTruthy();
  });

  it('closes a stored group’s tabs without deleting its pages or group', async () => {
    const { user, doc } = await grouped();
    const dialog = await openDocumentPages(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Design' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Close pages' }),
    );
    expect(within(strip()).queryByRole('tab', { name: 'Home' })).toBeNull();
    expect(within(strip()).queryByRole('tab', { name: 'About' })).toBeNull();
    expect(within(strip()).getByRole('tab', { name: 'Page 1' })).toBeTruthy();
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Home',
      'About',
    ]);
    expect(doc.getPageGroups()).toHaveLength(1);
  });
});
