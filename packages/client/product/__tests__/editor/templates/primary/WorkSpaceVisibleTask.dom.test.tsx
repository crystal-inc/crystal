import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';

afterEach(cleanup);
function StartVisibleTask({
  onStarted,
  hidden,
}: {
  onStarted(value: { sessionId: string; turnId: string }): void;
  hidden?: boolean;
}) {
  const workSpace = useWorkSpace();
  return (
    <button
      onClick={() => {
        void workSpace
          .startTask(
            'Start the connected preview',
            undefined,
            undefined,
            hidden ? 'hidden' : undefined,
          )
          .then(onStarted, () => {});
      }}
    >
      Start visible task
    </button>
  );
}
it.each([false, true])(
  'opens a visible task without hiding the session (hidden prompt: %s)',
  async (hidden) => {
    const fake = createFakeAgentSessionService();
    const started = vi.fn();
    const { user } = await renderWithProductData(
      <WorkSpaceHarness initialSessionId='existing-task'>
        <WorkSpaceProbe />
        <StartVisibleTask onStarted={started} hidden={hidden} />
      </WorkSpaceHarness>,
      { agentService: fake.service },
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(
      screen.getByRole('button', { name: 'Start visible task' }),
    );
    await waitFor(() =>
      expect(started).toHaveBeenCalledWith({
        sessionId: 's1',
        turnId: expect.any(String),
      }),
    );
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    expect(
      screen.getByRole('status', { name: 'Workspace view' }).textContent,
    ).toBe('chat:s1');
    expect(fake.service.createSession).toHaveBeenCalledOnce();
    expect(
      vi.mocked(fake.service.createSession).mock.calls[0]![0],
    ).not.toHaveProperty('purpose');
    expect(fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 's1',
        text: 'Start the connected preview',
        ...(hidden ? { presentation: 'hidden' } : {}),
      }),
    );
  },
);
it.each([false, true])(
  'keeps delivery errors visible without revealing hidden instructions (hidden prompt: %s)',
  async (hidden) => {
    const fake = createFakeAgentSessionService();
    vi.mocked(fake.service.sendMessage).mockRejectedValue(
      new Error('Preview request failed'),
    );
    const { user } = await renderWithProductData(
      <WorkSpaceHarness>
        <WorkSpaceProbe />
        <StartVisibleTask onStarted={vi.fn()} hidden={hidden} />
      </WorkSpaceHarness>,
      { agentService: fake.service },
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(
      screen.getByRole('button', { name: 'Start visible task' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Draft error' }).textContent,
      ).not.toBe(''),
    );
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    expect(
      screen.getByRole('status', { name: 'Workspace view' }).textContent,
    ).toBe('new-chat');
    expect(screen.getByRole('status', { name: 'Draft text' }).textContent).toBe(
      hidden ? '' : 'Start the connected preview',
    );
  },
);
