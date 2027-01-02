import { createRef, useImperativeHandle, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { usePageActions } from '@/features/editor/core/hooks/usePage';
import { settlePageChoice } from '@/features/editor/core/operations/pages/showPage';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import { renderWithDoc } from '../../../_test-utils';

interface HarnessValue {
  actions: ReturnType<typeof usePageActions>;
  tabs: ReturnType<typeof useEditorTabsOwner>['controller'];
  navigation: ReturnType<typeof useNavigation>;
}
function Harness({ ref }: { ref: Ref<HarnessValue> }) {
  const actions = usePageActions();
  const tabs = useEditorTabsOwner().controller;
  const navigation = useNavigation();
  useImperativeHandle(ref, () => ({ actions, tabs, navigation }));
  return null;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('page creation navigation intent', () => {
  it.each(['add', 'duplicate'] as const)(
    '%s preserves newer tab, page and route choices',
    async (operation) => {
      const harness = createRef<HarnessValue>();
      const { doc, unmount } = await renderWithDoc(
        <RouterProvider>
          <EditorTabsProvider ownerId={crypto.randomUUID()}>
            <Harness ref={harness} />
          </EditorTabsProvider>
        </RouterProvider>,
        {
          setup: (doc) => {
            useActivePageStore
              .getState()
              .setActivePageId(doc.getPages()[0]!.id);
          },
        },
      );
      const later = doc.addPage('Later');
      const original = workspaceActions.runWorkspaceAction;
      for (const choice of [
        'tab',
        'page',
        'page-return',
        'page-pending',
        'route',
        'uninterrupted',
        'unmounted',
      ]) {
        const source = doc.getPages()[0]!.id;
        act(() => {
          useActivePageStore.getState().setActivePageId(source);
        });
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const spy = vi
          .spyOn(workspaceActions, 'runWorkspaceAction')
          .mockImplementationOnce(async (...args) => {
            const value = await original(...args);
            await gate;
            return value;
          });
        let pending!: Promise<string>;
        act(() => {
          pending =
            operation === 'add'
              ? harness.current!.actions.addPage()
              : harness.current!.actions.duplicatePage(source);
        });
        if (choice === 'tab')
          act(() => {
            harness.current!.tabs.open(
              { kind: 'canvas', workspaceId: doc.id, pageId: 'later-tab' },
              'Later',
            );
          });
        if (choice === 'page')
          act(() => {
            useActivePageStore.getState().setActivePageId('later-page');
          });
        if (choice === 'page-return')
          act(() => {
            useActivePageStore.getState().setActivePageId('later-page');
            useActivePageStore.getState().setActivePageId(source);
          });
        if (choice === 'page-pending')
          act(() => harness.current!.actions.showPage(later));
        if (choice === 'unmounted') unmount();
        if (choice === 'route')
          act(() => {
            harness.current!.navigation.navigate({ screen: 'dashboard' });
          });
        const before =
          choice === 'page-pending'
            ? later
            : useActivePageStore.getState().activePageId;
        let created = '';
        await act(async () => {
          finish();
          created = await pending;
        });
        expect(doc.getPage(created)).toBeDefined();
        expect(useActivePageStore.getState().activePageId).toBe(
          choice === 'uninterrupted' ? created : before,
        );
        spy.mockRestore();
      }
    },
  );
});

it('drops a page choice whose file closes before the page is bound', async () => {
  const harness = createRef<HarnessValue>();
  const { doc, unmount } = await renderWithDoc(
    <RouterProvider>
      <EditorTabsProvider ownerId={crypto.randomUUID()}>
        <Harness ref={harness} />
      </EditorTabsProvider>
    </RouterProvider>,
  );
  const { setActivePageId } = useActivePageStore.getState();
  const shown = doc.getPages()[0]!.id;
  setActivePageId(shown);
  const chosen = doc.addPage('Chosen');
  act(() => harness.current!.actions.showPage(chosen));
  unmount();
  settlePageChoice();
  expect(useActivePageStore.getState().activePageId).toBe(shown);
});
