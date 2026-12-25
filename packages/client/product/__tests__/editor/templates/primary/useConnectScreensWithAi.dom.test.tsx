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
  const { state, actions } = useAgentChatCore({
    documentId,
    sessionId: null,
    draftModelId: null,
    onOpenSession: () => {},
    onNewChat: () => {},
  });
  return (
    <textarea
      aria-label='Message'
      value={state.draft}
      onChange={(event) => actions.setDraft(event.target.value)}
    />
  );
}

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

async function open() {
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<OpenFile />, {
    agentService: fake.service,
  });
  const button = await screen.findByRole('button', {
    name: 'Connect screens with AI',
  });
  const message = () =>
    (screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement)
      .value;
  return { user, button, message };
}

it('leaves the request waiting in the new chat of a file from a local library', async () => {
  const { user, button, message } = await open();
  await user.click(button);
  await waitFor(() => expect(message()).toBe(CONNECT_SCREENS_PROMPT));
});

it('keeps a message typed there and not sent yet, and asks only once', async () => {
  const { user, button, message } = await open();
  await user.type(
    screen.getByRole('textbox', { name: 'Message' }),
    'Use the brand colours',
  );
  await user.click(button);
  const both = `${CONNECT_SCREENS_PROMPT}\nUse the brand colours`;
  await waitFor(() => expect(message()).toBe(both));
  await user.click(button);
  expect(message()).toBe(both);
});
