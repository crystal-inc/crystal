import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import {
  renderTopBar,
  strip,
  tabNames,
  openDocumentPages,
} from './_topBarPagesHarness';

const bridge = vi.hoisted(() => ({ connected: true }));
vi.mock(
  '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge')
    >()),
    usePageTabWorkSurfaceCandidate: (candidate: boolean) => ({
      connected: candidate && bridge.connected,
      canvasColor: '#f7f7f7',
      candidateRef: undefined,
    }),
  }),
);
afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  bridge.connected = true;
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

  it('connects only the active tab to the work surface', async () => {
    const { user } = await renderTopBar({
      setup: (doc) => void doc.addPage('Page 2'),
    });
    const first = within(strip()).getByRole('tab', { name: 'Page 1' });
    const second = within(strip()).getByRole('tab', { name: 'Page 2' });
    expect(first.dataset.connected).toBe('true');
    expect(second.dataset.connected).toBe('false');
    expect(
      first.parentElement?.style.getPropertyValue('--page-tab-connected-bg'),
    ).toBe('#f7f7f7');
    await user.click(second);
    expect(first.dataset.connected).toBe('false');
    expect(second.dataset.connected).toBe('true');
  });

  it('keeps the active tab selected when no adjacent work surface is available', async () => {
    bridge.connected = false;
    await renderTopBar();
    const tab = within(strip()).getByRole('tab', { name: 'Page 1' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.dataset.connected).toBe('false');
    expect(
      tab.parentElement?.querySelector('[data-page-tab-shoulder]'),
    ).toBeNull();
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

  it('leaves document groups out of a single workspace strip', async () => {
    await renderTopBar({
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.addPage('Home')]);
      },
    });
    expect(within(strip()).queryByRole('group')).toBeNull();
    expect(within(strip()).getByRole('tab', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Design' })).toBeNull();
  });

  it('keeps foreign pages in Spaces and the current document pages in the strip', async () => {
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
    expect(
      within(screen.getByRole('group', { name: 'Spaces' })).getByRole('tab', {
        name: 'Other / Other page',
      }),
    ).toBeTruthy();
    expect(
      within(strip()).queryByRole('group', { name: 'Current' }),
    ).toBeNull();
    expect(within(strip()).queryByRole('group', { name: 'Other' })).toBeNull();
  });

  it('closes a foreign page space while retaining the current document pages', async () => {
    const { user, tabs, doc } = await renderTopBar();
    act(() => {
      tabs().updateWorkspace(doc.id, doc.getPages(), 'Current');
      tabs().open(
        { kind: 'canvas', workspaceId: 'other', pageId: 'other-page' },
        'Other page',
        'Other',
      );
    });
    await user.click(
      screen.getByRole('button', { name: 'Close Other / Other page' }),
    );
    expect(
      within(strip()).queryByRole('tab', { name: 'Other / Other page' }),
    ).toBeNull();
    expect(within(strip()).queryByRole('group')).toBeNull();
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

  it('collapses and expands stored groups inside the pages dialog', async () => {
    const { user } = await grouped();
    const dialog = await openDocumentPages(user);
    const group = within(dialog).getByRole('button', { name: 'Design' });
    await user.click(group);
    expect(within(dialog).queryByRole('button', { name: 'Home' })).toBeNull();
    expect(within(strip()).getByRole('tab', { name: 'Home' })).toBeTruthy();
    await user.click(group);
    expect(within(dialog).getByRole('button', { name: 'Home' })).toBeTruthy();
  });

  it('groups checked pages in document order even when selected in reverse', async () => {
    const { user, doc } = await renderTopBar({
      setup: (doc) => {
        doc.addPage('One');
        doc.addPage('Two');
      },
    });
    const dialog = await openDocumentPages(user);
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Select Two' }),
    );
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

  it('disables grouping until at least one page is selected', async () => {
    const { user } = await renderTopBar();
    const dialog = await openDocumentPages(user);
    const button = within(dialog).getByRole('button', {
      name: 'Group selected',
    });
    expect(button.hasAttribute('disabled')).toBe(true);
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Select Page 1' }),
    );
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('ungroups from the stored group menu', async () => {
    const { user, doc } = await grouped();
    const dialog = await openDocumentPages(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Design' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Ungroup' }));
    await waitFor(() => expect(doc.getPageGroups()).toEqual([]));
    expect(within(dialog).getByRole('button', { name: 'Home' })).toBeTruthy();
  });

  it('renames a collapsed group through its menu', async () => {
    const { user, doc } = await grouped();
    const dialog = await openDocumentPages(user);
    const group = within(dialog).getByRole('button', { name: 'Design' });
    await user.click(group);
    await user.pointer({ keys: '[MouseRight]', target: group });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', { name: 'Group name' });
    await user.clear(input);
    await user.type(input, 'Product{Enter}');
    await waitFor(() => expect(doc.getPageGroups()[0]?.name).toBe('Product'));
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
