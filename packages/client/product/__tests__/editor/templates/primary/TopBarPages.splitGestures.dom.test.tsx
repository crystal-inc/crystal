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
const activeTab = (tabs: ReturnType<Awaited<ReturnType<typeof renderTwoPages>>['tabs']>) => {
  const snapshot = tabs.getSnapshot();
  return snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId);
};

describe('dragging a tab onto one half of the canvas', () => {
  it('splits the view on screen with an inactive page dropped on the right', async () => {
    const { user, space, tabs, doc, createCanvas } = await renderTwoPages();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    // The page on screen moves aside to show the split the drop opens; no
    // overlay is drawn over it.
    await waitFor(() => expect(space().splitDropPreview).toBe('right'));
    expect(document.querySelector('[data-split-drop-preview]')).toBeNull();
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(space().splitDropPreview).toBeNull();

    const [page1, page2] = doc.getPages();
    expect(createCanvas).toHaveBeenCalledExactlyOnceWith(
      doc.id,
      page2!.id,
      'Page 2',
      undefined,
    );
    expect(activeTab(tabs())?.resource).toMatchObject({
      kind: 'split',
      primary: { kind: 'canvas', pageId: page1!.id },
      mainSide: 'left',
    });
    expect(useActivePageStore.getState().activePageId).toBe(page1!.id);
    expect(space().sidePane?.tabs[0]?.adapter.descriptor.resource.kind).toBe(
      'canvas',
    );
    // The split is a space on the right; both pages keep their own tabs.
    expect(
      within(spaces()!).getByRole('tab', { name: 'Page 1 · Page 2' }),
    ).toBeTruthy();
    expect(within(strip()).getAllByRole('tab')).toHaveLength(3);
    expect(document.querySelector('[data-split-drop-preview]')).toBeNull();
  });

  it('puts Main on the right when a page is dropped on the left half', async () => {
    const { user, space, tabs } = await renderTwoPages();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 200, clientY: 400 });
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(activeTab(tabs())?.resource).toMatchObject({
      kind: 'split',
      mainSide: 'right',
    });
    expect(space().mainSide).toBe('right');
    expect(
      within(spaces()!).getByRole('tab', { name: 'Page 2 · Page 1' }),
    ).toBeTruthy();
  });

  it('moves the page on screen to the half it is dropped on, leaving the other half to choose', async () => {
    const { user, space, tabs, createCanvas } = await renderTwoPages();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 1', { clientX: 100, clientY: 400 });
    // The page moves to the left; the empty half opens on the right.
    await waitFor(() => expect(space().splitDropPreview).toBe('right'));
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(activeTab(tabs())?.resource).toMatchObject({
      kind: 'split',
      mainSide: 'left',
    });
    expect(createCanvas).not.toHaveBeenCalled();
    // Nothing chosen yet, but the empty half is on screen.
    expect(space().sidePane).toBeUndefined();
    expect(space().sidePaneShown).toBe(true);
  });

  it('abandons a pending split drop on Escape', async () => {
    const { user, space, createCanvas } = await renderTwoPages();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    await waitFor(() => expect(space().splitDropPreview).toBe('right'));
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(createCanvas).not.toHaveBeenCalled();
    expect(spaces()).toBeNull();
    expect(space().splitDropPreview).toBeNull();
  });
});

describe('a split is a place of its own', () => {
  it('shows a page alone from its tab and both views from the split tab', async () => {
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
  });

  it('shows one view beside Main: new side content replaces the old', async () => {
    const { space } = await renderTwoPages();
    const first = vi.fn();
    act(() => space().open({ ...sideView('docs', 'Docs'), close: first }));
    act(() => space().open(sideView('preview', 'Preview')));
    expect(first).toHaveBeenCalledOnce();
    expect(space().sidePane?.tabs).toHaveLength(1);
    expect(within(strip()).getAllByRole('tab')).toHaveLength(3);
  });

  it('closes its second view with the split tab', async () => {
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
  });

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
