import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { getClientHost, type LocalAiHost } from '@/platform';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider } from '@/navigation/RouterProvider';
import { renderWithDoc } from '../../../_test-utils';
import { Editor } from '@/features/editor/ui/editor';

afterEach(cleanup);

it('keeps the workspace Browser executor registered while the editor is mounted', async () => {
  const client = getClientHost();
  const previousLocalAi = client.localAi;
  const previousBrowser = client.browser;
  // The executor needs a host that can photograph a page.
  const capture = async () => {
    throw new Error('Unexpected capture');
  };
  client.browser = {
    openExternal: async () => {},
    capturePage: capture,
    captureScreenshot: capture,
  };
  // The accounts whose executor each workspace holds now.
  const registered = new Map<string, string>();
  client.localAi = {
    registerBrowserWorkspace(workspaceId: string, principalId: string) {
      registered.set(workspaceId, principalId);
      return () => registered.delete(workspaceId);
    },
  } as unknown as LocalAiHost;
  const auth = signedInProductAuth();

  try {
    const { doc, unmount } = await renderWithDoc(
      <AuthServicesProvider session={auth.session} api={auth.api}>
        <RouterProvider>
          <Editor.Provider>{null}</Editor.Provider>
        </RouterProvider>
      </AuthServicesProvider>,
    );
    try {
      expect([...registered]).toEqual([[doc.id, 'test-user']]);
      unmount();
      expect(registered.size).toBe(0);
    } finally {
      unmount();
      await doc.destroy();
    }
  } finally {
    client.localAi = previousLocalAi;
    client.browser = previousBrowser;
  }
});
