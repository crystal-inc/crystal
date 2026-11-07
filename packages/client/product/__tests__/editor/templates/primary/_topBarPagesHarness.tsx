import { createRef, useImperativeHandle, type ReactNode } from 'react';
import { screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { renderWithDoc, type RenderWithDocOptions } from '../../../_test-utils';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { DocumentPagesDialog } from '@/features/editor/templates/primary/page-tabs/DocumentPagesDialog';
import {
  EditorTabsProvider,
  useEditorTabs,
} from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import { usePageEditorSpaceAnchor } from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import { useWorkspaceSurface } from '@/features/editor/core/workspace/useWorkspaceSurface';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import {
  EditorSpaceProvider,
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import type { StoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';

type Space = NonNullable<ReturnType<typeof useEditorSpace>>;
type Tabs = ReturnType<typeof useEditorTabs>['controller'];

/** Content adapter boundary: the navigation owns real views without mounting a browser or canvas renderer. */
export function sideView(viewId: string, title: string): EditorPaneContent {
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

export async function renderTopBar(options?: RenderWithDocOptions) {
  const captured = createRef<{ space: Space | null; tabs: Tabs }>();
  const createCanvas = vi.fn(
    (
      workspaceId: string,
      pageId: string | undefined,
      title: string,
      reference?: StoredWorkspaceRef,
      paneId = 'side',
    ) => {
      const content = sideView(crypto.randomUUID(), title);
      return {
        ...content,
        title,
        adapter: {
          ...content.adapter,
          descriptor: {
            ...content.adapter.descriptor,
            paneId,
            resource: {
              kind: 'canvas',
              key: workspaceId + ':' + pageId,
              workspaceId,
              pageId,
              reference,
            },
          },
        },
      };
    },
  );
  function Bindings({ children }: { children: ReactNode }) {
    const doc = useWorkspaceDoc();
    useEditorTabsBinding();
    const surface = useWorkspaceSurface();
    usePageEditorSpaceAnchor(doc.id, {
      document: doc,
      state: mainCanvasViewState,
      signal: surface.signal,
      isCurrent: () => !surface.signal.aborted,
      getPage: () => {
        const page = doc.getPage(
          useActivePageStore.getState().activePageId ?? '',
        );
        if (!page) throw new Error('Active page is missing');
        return page;
      },
      getGraph: () => {
        const page = doc.getPage(
          useActivePageStore.getState().activePageId ?? '',
        );
        if (!page) throw new Error('Active page is missing');
        return page.sceneGraph;
      },
    });
    const space = useEditorSpace();
    const tabs = useEditorTabs().controller;
    useImperativeHandle(captured, () => ({ space, tabs }));
    const { route } = useNavigation();
    return (
      <>
        <output aria-label='Current screen'>{route.screen}</output>
        {children}
      </>
    );
  }
  const result = await renderWithDoc(
    <RouterProvider>
      <EditorTabsProvider
        ownerId={crypto.randomUUID()}
        createBrowser={() => null}
        createCanvas={createCanvas}
      >
        <EditorSpaceProvider>
          <Bindings>
            <PageTabWorkSurfaceBridge canvasColor='#f7f7f7'>
              <TopBarPages />
            </PageTabWorkSurfaceBridge>
            <DocumentPagesDialog />
          </Bindings>
        </EditorSpaceProvider>
      </EditorTabsProvider>
    </RouterProvider>,
    {
      ...options,
      setup: async (doc) => {
        await options?.setup?.(doc);
        useActivePageStore.getState().setActivePageId(doc.getPages()[0]!.id);
      },
    },
  );
  return {
    ...result,
    createCanvas,
    space: () => {
      if (!captured.current?.space)
        throw new Error('Editor space is not mounted');
      return captured.current?.space;
    },
    tabs: () => {
      if (!captured.current?.tabs)
        throw new Error('Editor tabs are not mounted');
      return captured.current?.tabs;
    },
  };
}

export const strip = () => screen.getByRole('tablist', { name: 'Open views' });
export const tabNames = () =>
  within(strip())
    .queryAllByRole('tab')
    .map((tab) => tab.getAttribute('aria-label'));

export async function openDocumentPages(
  user: Awaited<ReturnType<typeof renderTopBar>>['user'],
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: within(strip()).getAllByRole('tab')[0]!,
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Manage pages…' }),
  );
  return screen.findByRole('dialog', { name: 'Pages' });
}
