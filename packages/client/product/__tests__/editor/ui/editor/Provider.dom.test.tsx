import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { getClientHost } from '@/platform';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider } from '@/navigation/RouterProvider';
import { createNativeLocalAiHost } from '../../../../../../../apps/native/src/host/localAiHost';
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
  const localAi = createNativeLocalAiHost(
    async (command) => {
      if (command === 'local_ai_bind_principal') return null;
      throw new Error(`Unexpected command ${command}`);
    },
    (onmessage) => ({ onmessage }),
  );
  client.localAi = localAi;
  const auth = signedInProductAuth();

  try {
    await localAi.bindPrincipal('test-user');
    const { doc, unmount } = await renderWithDoc(
      <AuthServicesProvider session={auth.session} api={auth.api}>
        <RouterProvider>
          <Editor.Provider>{null}</Editor.Provider>
        </RouterProvider>
      </AuthServicesProvider>,
    );
    // A 1.0.0 `list` is answered once the workspace's executor is found.
    const list = () =>
      localAi.executeBrowserWorkspace!(
        doc.id,
        'test-user',
        { action: 'list' },
        'list',
      );
    try {
      await expect(list()).resolves.toEqual({ result: { views: [] } });
      unmount();
      await expect(list()).rejects.toThrow('workspace-unavailable');
    } finally {
      unmount();
      await doc.destroy();
    }
  } finally {
    client.localAi = previousLocalAi;
    client.browser = previousBrowser;
  }
});
