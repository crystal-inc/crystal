import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import {
  EditorSpaceProvider,
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

vi.mock(
  '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge',
  () => ({
    usePageTabWorkSurfaceCandidate: (candidate: boolean) => ({
      candidateRef: undefined,
      connected: candidate,
      canvasColor: '#f7f7f7',
    }),
  }),
);

afterEach(() => {
  cleanup();
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  useActivePageStore.setState({ activePageId: null });
});

/** A side view as the editor space sees one: a descriptor and a live title. */
function sideView(viewId: string, title: string): EditorPaneContent {
  const controller = new AbortController();
  // A stable snapshot, as `useSyncExternalStore` requires of real adapters.
  const metadata = { title };
  return {
    render: null,
    adapter: {
      descriptor: {
        viewId,
        paneId: 'side',
        resource: { kind: 'browser', key: viewId },
      },
      signal: controller.signal,
      commands: {},
      getMetadata: () => metadata,
      release() {},
    },
    close: () => controller.abort(),
  };
}

type EditorSpace = NonNullable<ReturnType<typeof useEditorSpace>>;

/** Hands the live editor space to the test, the way a sibling surface reads it. */
function Capture({
  onSpace,
}: {
  onSpace: (space: EditorSpace | null) => void;
}) {
  onSpace(useEditorSpace());
  return null;
}

async function renderSplit() {
  const captured: { space: EditorSpace | null } = { space: null };
  const result = await renderWithDoc(
    <EditorSpaceProvider>
      <Capture onSpace={(value) => (captured.space = value)} />
      <TopBarPages />
    </EditorSpaceProvider>,
  );
  const space = () => {
    if (!captured.space) throw new Error('Editor space is not mounted');
    return captured.space;
  };
  // The split tab is the ACTIVE page's tab.
  await result.user.click(screen.getByRole('tab', { name: 'Page 1' }));
  act(() => {
    space().open(sideView('docs', 'Agentic docs'));
  });
  act(() => {
    space().open(sideView('preview', 'Preview site'));
  });
  return { ...result, space };
}

const pages = () => screen.getByRole('tablist', { name: 'Pages' });

describe('the split tab', () => {
  it('names both panes in one tab: the page on the left, the active side view on the right', async () => {
    await renderSplit();

    const page = within(pages()).getByRole('tab', { name: 'Split: Page 1' });
    const side = within(pages()).getByRole('tab', {
      name: 'Side view: Preview site',
    });
    expect(page.closest('[data-split-tab]')).toBe(
      side.closest('[data-split-tab]'),
    );
    expect(page.closest('[data-split-tab]')).not.toBeNull();
    // Only the ACTIVE side view is named on the tab; the other lives in the menu.
    expect(
      within(pages()).queryByRole('tab', { name: 'Side view: Agentic docs' }),
    ).toBeNull();
    // Main has the keyboard until something else takes it.
    expect(page.dataset.activePane).toBe('true');
    expect(side.dataset.activePane).toBe('false');
  });

  it('hands the keyboard to whichever half is clicked', async () => {
    const { user, space } = await renderSplit();

    await user.click(
      within(pages()).getByRole('tab', { name: 'Side view: Preview site' }),
    );
    expect(space().space.getFocusedViewId()).toBe('preview');
    await waitFor(() =>
      expect(
        within(pages()).getByRole('tab', { name: 'Side view: Preview site' })
          .dataset.activePane,
      ).toBe('true'),
    );
    expect(
      within(pages()).getByRole('tab', { name: 'Split: Page 1' }).dataset.activePane,
    ).toBe('false');

    await user.click(within(pages()).getByRole('tab', { name: 'Split: Page 1' }));
    expect(space().space.getFocusedViewId()).toBe('main-canvas');
    await waitFor(() =>
      expect(
        within(pages()).getByRole('tab', { name: 'Split: Page 1' }).dataset.activePane,
      ).toBe('true'),
    );
  });

  it('lists every side view in its menu and switches to the chosen one', async () => {
    const { user, space } = await renderSplit();

    await user.click(screen.getByRole('button', { name: 'Side views' }));
    const items = screen
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(items).toEqual(
      expect.arrayContaining(['Agentic docs', 'Preview site', 'New view']),
    );

    await user.click(screen.getByRole('menuitem', { name: 'Agentic docs' }));
    expect(space().sidePane?.activeViewId).toBe('docs');
    expect(
      within(pages()).getByRole('tab', { name: 'Side view: Agentic docs' }),
    ).toBeTruthy();
  });

  it('closes a side view from the menu, and opens a new one', async () => {
    const { user, space } = await renderSplit();

    await user.click(screen.getByRole('button', { name: 'Side views' }));
    await user.click(screen.getByRole('menuitem', { name: 'Close view' }));
    const closeMenu = await screen.findAllByRole('menuitem', {
      name: 'Agentic docs',
    });
    await user.click(closeMenu.at(-1)!);
    expect(
      space().sidePane?.tabs.map((tab) => tab.adapter.descriptor.viewId),
    ).toEqual(['preview']);

    await user.click(screen.getByRole('button', { name: 'Side views' }));
    await user.click(screen.getByRole('menuitem', { name: 'New view' }));
    expect(space().sidePane?.tabs).toHaveLength(2);
    expect(
      within(pages()).getByRole('tab', { name: 'Side view: New tab' }),
    ).toBeTruthy();
  });

  it("closes the side pane's active view from the tab itself", async () => {
    const { user, space } = await renderSplit();

    await user.click(
      within(pages()).getByRole('button', {
        name: 'Close side view: Preview site',
      }),
    );
    expect(space().sidePane?.activeViewId).toBe('docs');
    expect(
      within(pages()).getByRole('tab', { name: 'Side view: Agentic docs' }),
    ).toBeTruthy();
  });

  it("keeps the page's own tab beside the split tab, showing the page alone", async () => {
    const { user, space } = await renderSplit();

    const pageTab = within(pages()).getByRole('tab', { name: 'Page 1' });
    expect(pageTab.closest('[data-split-tab]')).toBeNull();
    expect(pageTab.getAttribute('aria-selected')).toBe('false');

    await user.click(pageTab);
    expect(space().sidePaneVisible).toBe(false);
    expect(
      within(pages())
        .getByRole('tab', { name: 'Page 1' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    const splitTab = within(pages()).getByRole('tab', {
      name: 'Split: Page 1',
    });
    expect(splitTab.getAttribute('aria-selected')).toBe('false');

    await user.click(splitTab);
    expect(space().sidePaneVisible).toBe(true);
  });
});
