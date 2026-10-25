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
const renderAnchored = () =>
  renderTopBar({ setup: (doc) => void doc.addPage('Page 2') });

describe('a split belongs to its page', () => {
  it('closes the side content when its owning page is deleted', async () => {
    const { user, space, doc } = await renderAnchored();
    const closed = vi.fn();
    act(() =>
      space().open({ ...sideView('docs', 'Agentic docs'), close: closed }),
    );
    const dialog = await openDocumentPages(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(dialog).getByRole('button', { name: 'Page 1' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Delete page' }),
    );
    await waitFor(() => expect(doc.getPages()).toHaveLength(1));
    expect(closed).toHaveBeenCalledOnce();
    expect(space().sidePane).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Side views' })).toBeNull();
  });

  it('hides a page’s side views when leaving and restores them when returning', async () => {
    const { user, space } = await renderAnchored();
    act(() => space().open(sideView('docs', 'Agentic docs')));
    await user.click(within(strip()).getByRole('tab', { name: 'Page 2' }));
    expect(space().sidePaneVisible).toBe(false);
    expect(screen.queryByRole('button', { name: 'Agentic docs' })).toBeNull();
    await user.click(within(strip()).getByRole('tab', { name: 'Page 1' }));
    expect(space().sidePaneVisible).toBe(true);
    expect(screen.getByRole('button', { name: 'Agentic docs' })).toBeTruthy();
    expect(within(strip()).getAllByRole('tab')).toHaveLength(2);
  });

  it('returns keyboard focus to Main when leaving the page with the focused side view', async () => {
    const { user, space } = await renderAnchored();
    act(() => space().open(sideView('docs', 'Agentic docs')));
    await user.click(screen.getByRole('button', { name: 'Side views' }));
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Side views' }),
      ).getByRole('button', { name: 'Agentic docs' }),
    );
    expect(space().space.getFocusedViewId()).toBe('docs');
    await user.click(within(strip()).getByRole('tab', { name: 'Page 2' }));
    expect(space().space.getFocusedViewId()).toBe('main-canvas');
  });
});

describe('dragging a tab onto the canvas', () => {
  async function dragTab(
    user: Awaited<ReturnType<typeof renderAnchored>>['user'],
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

  it('opens a side copy of the dropped page while preserving the current main view', async () => {
    const { user, space, doc, createCanvas } = await renderAnchored();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    await waitFor(() =>
      expect(
        document.querySelector('[data-split-drop-preview]'),
      ).not.toBeNull(),
    );
    await user.pointer({ keys: '[/MouseLeft]' });
    const [page1, page2] = doc.getPages();
    expect(createCanvas).toHaveBeenCalledExactlyOnceWith(
      doc.id,
      page2!.id,
      'Page 2',
      undefined,
    );
    expect(useActivePageStore.getState().activePageId).toBe(page1!.id);
    expect(space().sidePane?.tabs[0]?.adapter.descriptor.resource.kind).toBe(
      'canvas',
    );
    expect(document.querySelector('[data-split-drop-preview]')).toBeNull();
  });

  it('activates a page dropped on Main without inventing a side view', async () => {
    const { user, space, doc, createCanvas } = await renderAnchored();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 200, clientY: 400 });
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-split-drop-preview]')
          ?.getAttribute('data-split-drop-preview'),
      ).toBe('main'),
    );
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(useActivePageStore.getState().activePageId).toBe(
      doc.getPages()[1]!.id,
    );
    expect(createCanvas).not.toHaveBeenCalled();
    expect(space().sidePane).toBeUndefined();
  });

  it('abandons a pending split drop on Escape', async () => {
    const { user, space, createCanvas } = await renderAnchored();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );
    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    await waitFor(() =>
      expect(
        document.querySelector('[data-split-drop-preview]'),
      ).not.toBeNull(),
    );
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(createCanvas).not.toHaveBeenCalled();
    expect(space().sidePane).toBeUndefined();
    expect(document.querySelector('[data-split-drop-preview]')).toBeNull();
  });
});
