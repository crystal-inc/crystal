import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import {
  EditorSpaceProvider,
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { pageEditorSpaceAnchor } from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

const openPageBeside = vi.fn();
vi.mock('@/features/editor/ui/editor/components/useOpenCanvasBeside', () => ({
  useOpenPageBeside: () => openPageBeside,
}));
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
  openPageBeside.mockReset();
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  useActivePageStore.setState({ activePageId: null });
});

function sideView(viewId: string, title: string): EditorPaneContent {
  const controller = new AbortController();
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

function Capture({
  onSpace,
}: {
  onSpace: (space: EditorSpace | null) => void;
}) {
  onSpace(useEditorSpace());
  return null;
}

/** The editor, as far as the space can tell: Main's page, as an anchor. */
async function renderAnchored() {
  const captured: { space: EditorSpace | null } = { space: null };
  const result = await renderWithDoc(
    <EditorSpaceProvider>
      <Capture onSpace={(value) => (captured.space = value)} />
      <TopBarPages />
    </EditorSpaceProvider>,
    { setup: (doc) => void doc.addPage('Page 2') },
  );
  const space = () => {
    if (!captured.space) throw new Error('Editor space is not mounted');
    return captured.space;
  };
  const docId = result.doc.id;
  act(() => {
    space().registerAnchor({
      get: () => {
        const pageId = useActivePageStore.getState().activePageId;
        return pageId === null ? null : pageEditorSpaceAnchor(docId, pageId);
      },
      subscribe: (listener) => {
        const stopPage = useActivePageStore.subscribe((next, previous) => {
          if (next.activePageId !== previous.activePageId) listener();
        });
        const stopPages = result.doc.subscribePages(listener);
        return () => {
          stopPage();
          stopPages();
        };
      },
      exists: (anchor) =>
        result.doc
          .getPages()
          .some((page) => pageEditorSpaceAnchor(docId, page.id) === anchor),
    });
  });
  return { ...result, space };
}

const pages = () => screen.getByRole('tablist', { name: 'Pages' });

describe('a split belongs to its page', () => {
  it('closes with the page it was made on when that page is deleted', async () => {
    const { user, space, doc } = await renderAnchored();
    await user.click(within(pages()).getByRole('tab', { name: 'Page 1' }));
    const closed = vi.fn();
    act(() =>
      space().open({ ...sideView('docs', 'Agentic docs'), close: closed }),
    );
    within(pages()).getByRole('tab', { name: 'Side view: Agentic docs' });

    await user.click(screen.getByRole('button', { name: 'All pages' }));
    await user.click(screen.getByRole('button', { name: 'Delete Page 1' }));

    await waitFor(() => expect(doc.getPages()).toHaveLength(1));
    expect(closed).toHaveBeenCalledOnce();
    expect(space().sidePane).toBeUndefined();
    expect(
      within(pages()).queryByRole('tab', { name: 'Side view: Agentic docs' }),
    ).toBeNull();
  });

  it('stays with the page it was made on, and comes back with it', async () => {
    const { user, space } = await renderAnchored();
    await user.click(within(pages()).getByRole('tab', { name: 'Page 1' }));
    act(() => space().open(sideView('docs', 'Agentic docs')));
    expect(space().sidePaneVisible).toBe(true);

    await user.click(within(pages()).getByRole('tab', { name: 'Page 2' }));
    expect(space().sidePaneVisible).toBe(false);
    // Page 1's split tab is still there, naming the view it holds.
    const side = within(pages()).getByRole('tab', {
      name: 'Side view: Agentic docs',
    });
    expect(
      within(pages())
        .getByRole('tab', { name: 'Split: Page 1' })
        .closest('[data-split-tab]'),
    ).toBe(side.closest('[data-split-tab]'));
    expect(
      within(pages())
        .getByRole('tab', { name: 'Page 2' })
        .closest('[data-split-tab]'),
    ).toBeNull();

    // Choosing the split's side half goes back to its page, with that view.
    await user.click(side);
    const splitTab = within(pages()).getByRole('tab', {
      name: 'Split: Page 1',
    });
    expect(splitTab.getAttribute('aria-selected')).toBe('true');
    expect(space().sidePaneVisible).toBe(true);
    expect(space().space.getFocusedViewId()).toBe('docs');
  });

  it('takes the keyboard back to Main when the page holding the focused side view is left', async () => {
    const { user, space } = await renderAnchored();
    await user.click(within(pages()).getByRole('tab', { name: 'Page 1' }));
    act(() => space().open(sideView('docs', 'Agentic docs')));
    await user.click(
      within(pages()).getByRole('tab', { name: 'Side view: Agentic docs' }),
    );
    expect(space().space.getFocusedViewId()).toBe('docs');

    await user.click(within(pages()).getByRole('tab', { name: 'Page 2' }));
    expect(space().space.getFocusedViewId()).toBe('main-canvas');
  });
});

describe('dragging a page onto the canvas', () => {
  async function dragTab(
    user: Awaited<ReturnType<typeof renderAnchored>>['user'],
    name: string,
    to: { clientX: number; clientY: number },
  ) {
    const tab = within(pages()).getByRole('tab', { name });
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: tab,
        coords: { clientX: 40, clientY: 20 },
      },
      { coords: { clientX: 60, clientY: 40 } },
      { coords: to },
      { coords: { clientX: to.clientX + 1, clientY: to.clientY } },
    ]);
  }

  it('puts a tab dropped on the side beside the tab before it, which takes Main', async () => {
    const { user, space, doc } = await renderAnchored();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );

    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    await waitFor(() =>
      expect(document.querySelector('[data-split-drop-preview]')).not.toBe(
        null,
      ),
    );
    await user.pointer({ keys: '[/MouseLeft]' });

    // Page 2 goes beside the tab before it: Page 1 takes Main.
    const [page1, page2] = doc.getPages();
    expect(openPageBeside).toHaveBeenCalledExactlyOnceWith(page2!.id);
    expect(useActivePageStore.getState().activePageId).toBe(page1!.id);
    expect(document.querySelector('[data-split-drop-preview]')).toBeNull();
  });

  it('pairs a tab dropped on Main with the tab after it, or opens an empty side when it is last', async () => {
    const { user, space, doc } = await renderAnchored();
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

    const page2 = doc.getPages().find((page) => page.name === 'Page 2')!;
    expect(useActivePageStore.getState().activePageId).toBe(page2.id);
    // Page 2 is the last tab: nothing to pair with, so the side opens empty.
    expect(openPageBeside).not.toHaveBeenCalled();
    expect(
      space().sidePane?.tabs.map((tab) => tab.adapter.descriptor.resource.kind),
    ).toEqual(['tools']);
  });

  it('abandons the split on Escape', async () => {
    const { user, space } = await renderAnchored();
    act(() =>
      space().publishWorkArea({ x: 0, y: 100, width: 1000, height: 600 }),
    );

    await dragTab(user, 'Page 2', { clientX: 900, clientY: 400 });
    await waitFor(() =>
      expect(document.querySelector('[data-split-drop-preview]')).not.toBe(
        null,
      ),
    );
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(openPageBeside).not.toHaveBeenCalled();
    expect(space().sidePane).toBe(undefined);
  });
});
