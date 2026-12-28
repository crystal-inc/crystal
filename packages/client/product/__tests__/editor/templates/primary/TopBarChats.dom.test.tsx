import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { TopBarChats } from '@/features/editor/templates/primary/TopBarChats';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelRevealMotion } from '@/shared/panel';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function ChatStrip() {
  const { chatOpen, sessions, selectSession } = useWorkSpace();
  return (
    <>
      <TopBarChats reveal={usePanelRevealMotion(chatOpen, 380)} />
      {sessions.map(({ id }) => (
        <button key={id} type='button' onClick={() => selectSession(id)}>
          Open {id}
        </button>
      ))}
    </>
  );
}

const chat = (
  documentId: string,
  sessionId: string,
  title: string,
): AgentSessionSummary => ({
  sessionId,
  documentId,
  model: {
    id: SCRIPTED_MODEL.id,
    executionLocation: SCRIPTED_MODEL.executionLocation,
  },
  title,
  lastTurn: null,
  createdAt: new Date(0).toISOString(),
});

const strip = () => screen.queryByRole('tablist', { name: 'Open chats' });
const tabs = () =>
  within(strip()!)
    .getAllByRole('tab')
    .map((tab) => [tab.getAttribute('aria-label'), tab.ariaSelected]);

async function renderStrip() {
  const fake = createFakeAgentSessionService();
  return renderWithProductData(
    <WorkSpaceHarness>
      <ChatStrip />
      <WorkSpaceProbe />
    </WorkSpaceHarness>,
    {
      agentService: fake.service,
      // The same file each time, as a reload would open it.
      workspaceId: 'file',
      setup: (doc) =>
        fake.setSessions([
          chat(doc.id, 's3', 'Third'),
          chat(doc.id, 's2', 'Second'),
          chat(doc.id, 's1', 'First'),
        ]),
    },
  );
}

const probe = (name: string) => screen.getByRole('button', { name });
const view = () => screen.getByLabelText('Workspace view').textContent;

it('gives a tab to each chat the reader opens, in that order', async () => {
  const { user, unmount } = await renderStrip();
  expect(strip()).toBeNull();

  // The file's other chats stay in its list, not here.
  await user.click(await screen.findByRole('button', { name: 'Open s2' }));
  expect(tabs()).toEqual([['Second', 'true']]);
  await user.click(probe('Open s1'));
  await user.click(probe('Open s2'));
  expect(tabs()).toEqual([
    ['Second', 'true'],
    ['First', 'false'],
  ]);

  await user.click(screen.getByRole('tab', { name: 'First' }));
  expect(view()).toBe('chat:s1');
  await user.click(within(strip()!).getByRole('button', { name: 'New chat' }));
  expect(tabs()).toEqual([
    ['Second', 'false'],
    ['First', 'false'],
    ['New chat', 'true'],
  ]);

  // Opening the file again finds the same tabs.
  await user.click(screen.getByRole('tab', { name: 'First' }));
  unmount();
  await renderStrip();
  await waitFor(() =>
    expect(tabs()).toEqual([
      ['Second', 'false'],
      ['First', 'true'],
      ['New chat', 'false'],
    ]),
  );
});

it('closes a tab with its cross, showing the one beside it, and the chat with the last', async () => {
  const { user } = await renderStrip();
  for (const id of ['s1', 's2', 's3'])
    await user.click(await screen.findByRole('button', { name: `Open ${id}` }));

  // Only the open tab has a cross; another closes with a middle or right click.
  expect(screen.queryByRole('button', { name: 'Close First' })).toBeNull();
  await user.pointer({
    keys: '[MouseMiddle]',
    target: screen.getByRole('tab', { name: 'First' }),
  });
  expect(tabs()).toEqual([
    ['Second', 'false'],
    ['Third', 'true'],
  ]);
  await user.click(probe('Close Third'));
  expect(view()).toBe('chat:s2');
  expect(tabs()).toEqual([['Second', 'true']]);
  await user.click(probe('Close Second'));
  expect(strip()).toBeNull();
  expect(screen.getByLabelText('Panel open').textContent).toBe('false');

  // Closing a tab deletes nothing.
  await user.click(probe('Open s1'));
  expect(tabs()).toEqual([['First', 'true']]);
});

it('goes back to the empty chat the column opened on', async () => {
  const { user } = await renderStrip();
  await user.click(probe('Probe toggle panel'));
  await user.click(await screen.findByRole('button', { name: 'Open s1' }));
  expect(tabs()).toEqual([
    ['New chat', 'false'],
    ['First', 'true'],
  ]);

  await user.click(screen.getByRole('tab', { name: 'New chat' }));
  expect(view()).toBe('new-chat');
  expect(tabs()).toEqual([
    ['New chat', 'true'],
    ['First', 'false'],
  ]);
});

it('renames a chat from a double-click on its tab, but not an unsent one', async () => {
  const { user } = await renderStrip();
  await user.click(await screen.findByRole('button', { name: 'Open s2' }));
  await user.dblClick(screen.getByRole('tab', { name: 'Second' }));
  const field = screen.getByRole('textbox', { name: 'Chat name' });
  await waitFor(() => expect(document.activeElement).toBe(field));
  await user.clear(field);
  await user.type(field, 'Pricing page{Enter}');
  expect(tabs()).toEqual([['Pricing page', 'true']]);

  await user.click(within(strip()!).getByRole('button', { name: 'New chat' }));
  await user.dblClick(screen.getByRole('tab', { name: 'New chat' }));
  expect(screen.queryByRole('textbox', { name: 'Chat name' })).toBeNull();
});
