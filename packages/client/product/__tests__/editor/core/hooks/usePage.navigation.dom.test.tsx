import { createRef, useImperativeHandle, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { usePageActions } from '@/features/editor/core/hooks/usePage';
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
    '%s preserves newer browser, page and route choices',
    async (operation) => {
      const harness = createRef<HarnessValue>();
      const { doc, unmount } = await renderWithDoc(
        <RouterProvider>
          <EditorTabsProvider
            ownerId={crypto.randomUUID()}
            createBrowser={() => null}
            createCanvas={() => null}
          >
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
      const original = workspaceActions.runWorkspaceAction;
      for (const choice of [
        'browser',
        'page',
        'page-return',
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
        if (choice === 'browser')
          act(() => {
            harness.current!.tabs.open(
              { kind: 'browser', contentViewId: 'later-browser' },
              'Browser',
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
        if (choice === 'unmounted') unmount();
        if (choice === 'route')
          act(() => {
            harness.current!.navigation.navigate({ screen: 'dashboard' });
          });
        const before = useActivePageStore.getState().activePageId;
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
