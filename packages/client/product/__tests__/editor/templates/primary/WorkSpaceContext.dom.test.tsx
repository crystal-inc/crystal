import type { AgentSessionSummary } from '@repo/api-contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService, SCRIPTED_MODEL } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const view = () => screen.getByRole('status', { name: 'Workspace view' }).textContent;

async function render(fake = createFakeAgentSessionService(), initialSessionId?: string) {
  return {
    fake,
    ...(await renderWithProductData(
      <WorkSpaceHarness {...(initialSessionId ? { initialSessionId } : {})}>
        <WorkSpaceProbe />
      </WorkSpaceHarness>,
      { agentService: fake.service },
    )),
  };
}

describe('work space value', () => {
  it('opens a draft, Tokens and back in the same slot', async () => {
    const { user } = await render();
    expect(view()).toBe('tokens');
    await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
    expect(view()).toBe('new-chat');
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    expect(view()).toBe('tokens');
    await user.click(screen.getByRole('button', { name: 'Probe reset' }));
    expect(view()).toBe('tokens');
  });

  it('starts a chat from a canvas prompt and switches to its session', async () => {
    const { user, fake } = await render();
    await waitFor(() => expect(screen.getByRole('status', { name: 'Can create chat' }).textContent).toBe('true'));
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.createSession).toHaveBeenCalledWith(expect.objectContaining({ model: SCRIPTED_MODEL }));
    expect(fake.service.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1', text: 'Build a pricing page' }));
  });

  it('restores the prompt in its draft when the server refuses it', async () => {
    const fake = createFakeAgentSessionService();
    fake.service.createSession = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { user } = await render(fake);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Can create chat' }).textContent).toBe('true'));
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Draft text' }).textContent).toBe('Build a pricing page'));
    expect(screen.getByRole('status', { name: 'Draft error' }).textContent).toBe('Brak połączenia z serwerem Crystal. Sprawdź połączenie z internetem.');
  });

  it('opens on the session a deep link names', async () => {
    const session: AgentSessionSummary = { sessionId: 's9', documentId: 'x', model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' }, title: 'Hi', lastTurn: null, createdAt: new Date(0).toISOString() };
    await render(createFakeAgentSessionService({ sessions: [session] }), 's9');
    expect(view()).toBe('chat:s9');
  });

  it('does not reopen a submitted canvas chat after the reader switches to Tokens', async () => {
    const fake = createFakeAgentSessionService();
    const createSession = fake.service.createSession;
    let release!: () => void;
    fake.service.createSession = vi.fn(async (input) => {
      await new Promise<void>((resolve) => { release = resolve; });
      return createSession(input);
    });
    const { user } = await render(fake);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Can create chat' }).textContent).toBe('true'));
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    await act(async () => release());
    await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalled());
    expect(view()).toBe('tokens');
  });
});
