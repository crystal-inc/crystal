import { createRef, useImperativeHandle, type ReactNode } from 'react';
import { screen, within } from '@testing-library/react';
import { renderWithDoc, type RenderWithDocOptions } from '../../../_test-utils';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { DocumentPagesDialog } from '@/features/editor/templates/primary/page-tabs/DocumentPagesDialog';
import {
  EditorTabsProvider,
  useEditorTabs,
} from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';

type Space = NonNullable<ReturnType<typeof useEditorSpace>>;
type Tabs = ReturnType<typeof useEditorTabs>['controller'];

export async function renderTopBar(options?: RenderWithDocOptions) {
  const captured = createRef<{ space: Space | null; tabs: Tabs }>();
  function Bindings({ children }: { children: ReactNode }) {
    useEditorTabsBinding();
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
      <EditorTabsProvider ownerId={crypto.randomUUID()}>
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
