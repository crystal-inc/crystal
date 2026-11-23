import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { getClientHost } from '@/platform';
import { installEmbeddedBrowserFixture } from '@test/_embeddedBrowserFixture';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { RouterProvider } from '@/navigation/RouterProvider';
import { createNativeLocalAiHost } from '../../../../../../../apps/native/src/host/localAiHost';
import { renderWithDoc } from '../../../_test-utils';
import { Editor } from '@/features/editor/ui/editor';

afterEach(cleanup);

it('renders editor content with a real document and surface', async () => {
  const { doc } = await renderWithDoc(
    <Editor.Provider>
      <p>Editor workspace</p>
    </Editor.Provider>,
  );
  expect(screen.getByText('Editor workspace')).toBeTruthy();
  cleanup();
  await doc.destroy();
});

it.skipIf(!SPACES_ENABLED)(
  'keeps the workspace Browser executor registered with a Space on screen',
  async () => {
    const client = getClientHost();
    const previousLocalAi = client.localAi;
    const { restore } = installEmbeddedBrowserFixture(client);
    const localAi = createNativeLocalAiHost(
      async (command) => {
        if (command === 'local_ai_bind_principal') return null;
        throw new Error(`Unexpected command ${command}`);
      },
      (onmessage) => ({ onmessage }),
    );
    client.localAi = localAi;
    const auth = signedInProductAuth();

    function Surface() {
      const editor = useEditorSpace();
      return (
        <>
          <button onClick={() => editor?.openEmptySpace()}>Open Space</button>
          <output>
            {editor?.panelSpace ? 'Space is open' : 'Page is open'}
          </output>
        </>
      );
    }

    try {
      await localAi.bindPrincipal('test-user');
      const { doc, user, unmount } = await renderWithDoc(
        <AuthServicesProvider session={auth.session} api={auth.api}>
          <RouterProvider>
            <Editor.Provider>
              <Surface />
            </Editor.Provider>
          </RouterProvider>
        </AuthServicesProvider>,
      );
      const list = () =>
        localAi.executeBrowserWorkspace!(
          doc.id,
          'test-user',
          { action: 'list' },
          'list',
        );
      try {
        await user.click(screen.getByRole('button', { name: 'Open Space' }));
        expect(screen.getByText('Space is open')).toBeTruthy();
        await expect(list()).resolves.toEqual({ result: { views: [] } });
        unmount();
        await expect(list()).rejects.toThrow('workspace-unavailable');
      } finally {
        unmount();
        await doc.destroy();
      }
    } finally {
      client.localAi = previousLocalAi;
      restore();
    }
  },
);
