import { cleanup, screen } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import type { AgentTurnStatus } from '@repo/api-contracts';
import { AgentsChatColumn } from '@/features/editor/templates/primary/AgentsSidePanel';
import { OpenFileChats } from '@/features/editor/templates/primary/projects-sidebar/OpenFileChats';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';

// The column says which chat is on screen; what the chat draws there is not asked here.
vi.mock('@/features/editor/templates/primary/AgentChatPanel', () => ({
  AgentChatPanel: () => null,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function ChatColumn() {
  const { chatOpen } = useWorkSpace();
  const chatPanel = usePanelController({
    side: 'left',
    defaultSize: 380,
    minSize: 320,
    maxSize: 900,
  });
  return (
    <AgentsChatColumn
      chatPanel={chatPanel}
      editorRef={{ current: null }}
      reveal={usePanelRevealMotion(chatOpen, chatPanel.state.size)}
    />
  );
}

/** Two chats of one file, both at work, and neither on screen. */
async function renderChats() {
  const fake = createFakeAgentSessionService();
  let documentId = '';
  const list = (hero: AgentTurnStatus, footer: AgentTurnStatus) =>
    fake.setSessions(
      (
        [
          ['Hero', hero],
          ['Footer', footer],
        ] as const
      ).map(([title, status]) => ({
        sessionId: title,
        documentId,
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title,
        lastTurn: { turnId: `${title}-turn`, status },
        createdAt: new Date(0).toISOString(),
      })),
    );
  const { user } = await renderWithProductData(
    <WorkSpaceHarness>
      <OpenFileChats />
      <ChatColumn />
    </WorkSpaceHarness>,
    {
      agentService: fake.service,
      setup(doc) {
        documentId = doc.id;
        list('running', 'running');
      },
    },
  );
  await row('Hero', 'Working');
  return { user, list };
}
/** A chat's row by its name and what its mark says; without the app's styles they are one word. */
const row = (title: string, status = '') =>
  screen.findByRole('button', { name: `${title}${status}` });

it('a chat that ends out of sight says so until it is opened', async () => {
  const { user, list } = await renderChats();
  list('completed', 'failed');
  await row('Hero', 'Done');
  await user.click(await row('Footer', 'Failed'));
  await row('Footer');
  // Left again: it was seen, so it stays quiet, and the other one still calls.
  await user.click(await row('Hero', 'Done'));
  await row('Hero');
  await row('Footer');
});

it('a chat that ends on screen says nothing', async () => {
  const { user, list } = await renderChats();
  await user.click(await row('Hero', 'Working'));
  list('completed', 'running');
  await row('Hero');
  await user.click(await row('Footer', 'Working'));
  list('completed', 'paused');
  await row('Footer', 'Paused');
  await row('Hero');
});

it('a closed chat column shows no chat', async () => {
  const { user, list } = await renderChats();
  await user.click(await row('Hero', 'Working'));
  await user.click(screen.getByRole('button', { name: 'Probe toggle panel' }));
  list('completed', 'running');
  await row('Hero', 'Done');
});
