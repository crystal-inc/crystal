import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';

afterEach(cleanup);
function StartVisibleTask({
  onStarted,
}: {
  onStarted(value: { sessionId: string; turnId: string }): void;
}) {
  const workSpace = useWorkSpace();
  return (
    <button
      onClick={() => {
        void workSpace
          .startTask('Start the connected preview')
          .then(onStarted, () => {});
      }}
    >
      Start visible task
    </button>
  );
}
it('opens a separate visible task and returns its identity without using a hidden purpose', async () => {
  const fake = createFakeAgentSessionService();
  const started = vi.fn();
  const { user } = await renderWithProductData(
    <WorkSpaceHarness initialSessionId='existing-task'>
      <WorkSpaceProbe />
      <StartVisibleTask onStarted={started} />
    </WorkSpaceHarness>,
    { agentService: fake.service },
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Start visible task' }));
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
    }),
  );
});
it('keeps a failed task visible as a retryable draft', async () => {
  const fake = createFakeAgentSessionService();
  vi.mocked(fake.service.sendMessage).mockRejectedValue(
    new Error('Preview request failed'),
  );
  const { user } = await renderWithProductData(
    <WorkSpaceHarness>
      <WorkSpaceProbe />
      <StartVisibleTask onStarted={vi.fn()} />
    </WorkSpaceHarness>,
    { agentService: fake.service },
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Start visible task' }));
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
    'Start the connected preview',
  );
});
