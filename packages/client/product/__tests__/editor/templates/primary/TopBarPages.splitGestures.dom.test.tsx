import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  renderTopBar,
  sideView,
  strip,
  openDocumentPages,
} from './_topBarPagesHarness';

afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
});
const renderTwoPages = () =>
  renderTopBar({ setup: (doc) => void doc.addPage('Page 2') });
type User = Awaited<ReturnType<typeof renderTwoPages>>['user'];

async function dragTab(
  user: User,
  name: string,
  to: { clientX: number; clientY: number },
) {
  await user.pointer([
    {
      keys: '[MouseLeft>]',
      target: within(strip()).getByRole('tab', { name }),
      coords: { clientX: 40, clientY: 20 },
    },
    { coords: { clientX: 60, clientY: 40 } },
    { coords: to },
    { coords: { clientX: to.clientX + 1, clientY: to.clientY } },
  ]);
}
const spaces = () => screen.queryByRole('group', { name: 'Spaces' });
const dockCard = (side: 'left' | 'right') =>
  document.querySelector(`[data-space-dock-target="${side}"]`);
const activeTab = (
  tabs: ReturnType<Awaited<ReturnType<typeof renderTwoPages>>['tabs']>,
) => {
  const snapshot = tabs.getSnapshot();
  return snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId);
};

describe('dragging a tab onto one half of the canvas', () => {
  it.skipIf(!SPACES_ENABLED)(
    'uses the release position when a single pointer move starts the drag',
    async () => {
      const { user, space, tabs, doc } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      const target = within(strip()).getByRole('tab', { name: 'Page 2' });
      const release = { clientX: 750, clientY: 400 };
      await user.pointer([
        { keys: '[MouseLeft>]', target, coords: { clientX: 40, clientY: 20 } },
        { coords: release },
        { keys: '[/MouseLeft]', coords: release },
      ]);
      expect(activeTab(tabs())?.resource).toMatchObject({
        kind: 'split',
        primary: { kind: 'canvas', pageId: doc.getPages()[0]!.id },
      });
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'splits the view on screen with an inactive page dropped on the right',
    async () => {
      const { user, space, tabs, doc, createCanvas } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      await dragTab(user, 'Page 2', { clientX: 750, clientY: 400 });
      await waitFor(() =>
        expect(dockCard('right')?.hasAttribute('data-space-dock-hit')).toBe(
          true,
        ),
      );
      expect(dockCard('left')?.classList.contains('bg-white')).toBe(true);
      expect(dockCard('right')?.classList.contains('bg-white')).toBe(true);
      expect(space().panelSpace).toBeNull();
      await user.pointer({ keys: '[/MouseLeft]' });
      expect(dockCard('right')).toBeNull();

      const [page1, page2] = doc.getPages();
      expect(createCanvas).toHaveBeenNthCalledWith(
        1,
        doc.id,
        page1!.id,
        'Page 1',
        undefined,
        'space-1',
      );
      expect(createCanvas).toHaveBeenNthCalledWith(
        2,
        doc.id,
        page2!.id,
        'Page 2',
        undefined,
        'space-2',
      );
      expect(activeTab(tabs())?.resource).toMatchObject({
        kind: 'split',
        primary: { kind: 'canvas', pageId: page1!.id },
        mainSide: 'left',
        panelSpace: true,
      });
      expect(useActivePageStore.getState().activePageId).toBe(page1!.id);
      expect(space().panelSpace?.map((pane) => pane.tabs[0]?.title)).toEqual([
        'Page 1',
        'Page 2',
      ]);
      // The split is a space on the right; both pages keep their own tabs.
      expect(
        within(spaces()!).getByRole('tab', { name: 'Page 1 · Page 2' }),
      ).toBeTruthy();
      expect(within(strip()).getAllByRole('tab')).toHaveLength(3);
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'puts Main on the right when a page is dropped on the left half',
    async () => {
      const { user, space, tabs } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      await dragTab(user, 'Page 2', { clientX: 250, clientY: 400 });
      await user.pointer({ keys: '[/MouseLeft]' });
      expect(activeTab(tabs())?.resource).toMatchObject({
        kind: 'split',
        panelSpace: true,
      });
      expect(space().panelSpace?.map((pane) => pane.tabs[0]?.title)).toEqual([
        'Page 2',
        'Page 1',
      ]);
      expect(
        within(spaces()!).getByRole('tab', { name: 'Page 2 · Page 1' }),
      ).toBeTruthy();
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'moves the page on screen to the half it is dropped on, leaving the other half to choose',
    async () => {
      const { user, space, tabs, createCanvas } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      await dragTab(user, 'Page 1', { clientX: 250, clientY: 400 });
      await waitFor(() =>
        expect(dockCard('left')?.hasAttribute('data-space-dock-hit')).toBe(
          true,
        ),
      );
      const source = within(strip()).getByRole('tab', {
        name: 'Page 1',
        selected: true,
      });
      expect(source.classList.contains('text-app-label-muted')).toBe(true);
      expect(
        source
          .closest('[data-strip-detached]')
          ?.getAttribute('data-strip-detached'),
      ).toBe('copy');
      await user.pointer({ keys: '[/MouseLeft]' });
      expect(
        within(strip()).getByRole('tab', { name: 'Page 1', selected: false }),
      ).toBe(source);
      expect(activeTab(tabs())?.resource).toMatchObject({
        kind: 'split',
        mainSide: 'left',
      });
      expect(createCanvas).toHaveBeenCalledOnce();
      expect(
        space().panelSpace?.map(
          (pane) => pane.tabs[0]?.adapter.descriptor.resource.kind,
        ),
      ).toEqual(['canvas', 'tools']);
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'abandons a pending split drop on Escape',
    async () => {
      const { user, space, tabs, createCanvas } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      await dragTab(user, 'Page 2', { clientX: 750, clientY: 400 });
      await waitFor(() =>
        expect(dockCard('right')?.hasAttribute('data-space-dock-hit')).toBe(
          true,
        ),
      );
      await user.keyboard('{Escape}');
      const dragged = within(strip()).getByRole('tab', { name: 'Page 2' });
      await user.pointer({ keys: '[/MouseLeft]', target: dragged });
      expect(createCanvas).not.toHaveBeenCalled();
      expect(spaces()).toBeNull();
      expect(dockCard('right')).toBeNull();
      expect(activeTab(tabs())?.title).toBe('Page 1');
      await user.click(dragged);
      expect(activeTab(tabs())?.title).toBe('Page 2');
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'keeps the ordinary page when the tab is released between the dock cards',
    async () => {
      const { user, space, tabs, createCanvas } = await renderTwoPages();
      act(() =>
        space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
      );
      await dragTab(user, 'Page 2', { clientX: 500, clientY: 400 });
      expect(dockCard('left')).not.toBeNull();
      expect(dockCard('right')?.hasAttribute('data-space-dock-hit')).toBe(
        false,
      );
      await user.pointer({ keys: '[/MouseLeft]' });
      expect(createCanvas).not.toHaveBeenCalled();
      expect(activeTab(tabs())?.resource.kind).toBe('canvas');
      expect(spaces()).toBeNull();
    },
  );
});

describe('a split is a place of its own', () => {
  it.skipIf(!SPACES_ENABLED)(
    'does not lift a whole Space when its titlebar tab is dragged',
    async () => {
      const { user, space, tabs } = await renderTwoPages();
      act(() => {
        space().openEmptySpace();
        space().openEmptySpace();
      });
      const spaceTabs = within(spaces()!).getAllByRole('tab');
      expect(spaceTabs).toHaveLength(2);
      const before = tabs().getSnapshot().tabs;
      await user.pointer([
        {
          keys: '[MouseLeft>]',
          target: spaceTabs[0]!,
          coords: { clientX: 40, clientY: 20 },
        },
        { coords: { clientX: 60, clientY: 40 } },
        { coords: { clientX: 750, clientY: 400 } },
      ]);
      expect(document.querySelector('[data-space-tab-lifted]')).toBeNull();
      await user.pointer({
        keys: '[/MouseLeft]',
        coords: { clientX: 750, clientY: 400 },
      });
      expect(tabs().getSnapshot().tabs).toEqual(before);
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'opens a page beside the current page in a managed Space from the page menu',
    async () => {
      const { user, space } = await renderTwoPages();
      await user.pointer({
        keys: '[MouseRight]',
        target: within(strip()).getByRole('tab', { name: 'Page 2' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
      expect(space().panelSpace?.map((pane) => pane.tabs[0]?.title)).toEqual([
        'Page 1',
        'Page 2',
      ]);
    },
  );
  it.skipIf(!SPACES_ENABLED)(
    'shows a page alone from its tab and both views from the split tab',
    async () => {
      const { user, space } = await renderTwoPages();
      act(() => space().open(sideView('docs', 'Agentic docs')));
      expect(
        within(spaces()!).getByRole('tab', {
          name: 'Page 1 · Agentic docs',
          selected: true,
        }),
      ).toBeTruthy();
      await user.click(within(strip()).getByRole('tab', { name: 'Page 1' }));
      expect(space().sidePaneVisible).toBe(false);
      await user.click(
        within(spaces()!).getByRole('tab', { name: 'Page 1 · Agentic docs' }),
      );
      expect(space().sidePaneVisible).toBe(true);
      expect(space().side?.adapter.descriptor.viewId).toBe('docs');
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'shows one view beside Main: new side content replaces the old',
    async () => {
      const { space } = await renderTwoPages();
      const first = vi.fn();
      act(() => space().open({ ...sideView('docs', 'Docs'), close: first }));
      act(() => space().open(sideView('preview', 'Preview')));
      expect(first).toHaveBeenCalledOnce();
      expect(space().sidePane?.tabs).toHaveLength(1);
      expect(within(strip()).getAllByRole('tab')).toHaveLength(3);
    },
  );

  it.skipIf(!SPACES_ENABLED)(
    'closes its second view with the split tab',
    async () => {
      const { user, space } = await renderTwoPages();
      const closed = vi.fn();
      act(() => space().open({ ...sideView('docs', 'Docs'), close: closed }));
      await user.pointer({
        keys: '[MouseRight]',
        target: within(spaces()!).getByRole('tab', { name: 'Page 1 · Docs' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Close split' }),
      );
      expect(closed).toHaveBeenCalledOnce();
      expect(spaces()).toBeNull();
      expect(
        within(strip()).getByRole('tab', { name: 'Page 1', selected: true }),
      ).toBeTruthy();
    },
  );

  it('closes with the page it shows in Main when that page is deleted', async () => {
    const { user, space, doc } = await renderTwoPages();
    const closed = vi.fn();
    act(() => space().open({ ...sideView('docs', 'Docs'), close: closed }));
    const dialog = await openDocumentPages(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Page 1' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Delete page' }),
    );
    await waitFor(() => expect(doc.getPages()).toHaveLength(1));
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(spaces()).toBeNull();
  });
});
