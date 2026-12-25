import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import {
  useWorkspaceDoc,
  WorkspaceDocumentBindingProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  CONNECT_SCREENS_PROMPT,
  useConnectScreensWithAi,
} from '@/features/editor/templates/primary/useConnectScreensWithAi';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';

afterEach(cleanup);

function ConnectButton() {
  const connect = useConnectScreensWithAi();
  return connect ? (
    <button onClick={connect}>Connect screens with AI</button>
  ) : null;
}

/** The new chat's composer, as the chat panel reads it. */
function Composer() {
  const { documentId } = useWorkSpace();
  const { state } = useAgentChatCore({
    documentId,
    sessionId: null,
    draftModelId: null,
    onOpenSession: () => {},
    onNewChat: () => {},
  });
  return <textarea aria-label='Message' readOnly value={state.draft} />;
}

it('leaves the request waiting in the new chat of a file from a local library', async () => {
  function OpenFile() {
    const doc = useWorkspaceDoc();
    return (
      <WorkspaceDocumentBindingProvider
        value={{
          ref: {
            workspaceId: doc.id,
            origin: { kind: 'local', accountId: 'owner', libraryId: 'library' },
          },
        }}
      >
        <WorkSpaceHarness>
          <ConnectButton />
          <Composer />
        </WorkSpaceHarness>
      </WorkspaceDocumentBindingProvider>
    );
  }
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<OpenFile />, {
    agentService: fake.service,
  });
  await user.click(
    await screen.findByRole('button', { name: 'Connect screens with AI' }),
  );
  await waitFor(() =>
    expect(
      (screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement)
        .value,
    ).toBe(CONNECT_SCREENS_PROMPT),
  );
});
