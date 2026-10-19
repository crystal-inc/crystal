import { act, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { PageAgentWorkIndicator } from '@/features/agent/ui/PageAgentWorkIndicator';
import { createFakeAgentSessionService } from './_fakeAgentSessionService';

it('shows the same nine-cell loader only on working pages, between calls and until the last chat finishes', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'page-indicator' });
  const fake = createFakeAgentSessionService();
  const view = render(
    <AgentSessionProvider service={fake.service}>
      <PageAgentWorkIndicator document={doc} pageId='p1' />
      <PageAgentWorkIndicator document={doc} pageId='p2' />
    </AgentSessionProvider>,
  );
  expect(screen.queryByRole('status', { name: 'Agent working' })).toBeNull();
  act(() =>
    fake.service.canvas.notePending(doc.id, 's1', 't1', ['frame-1'], 'p1'),
  );
  const loader = screen.getByRole('status', { name: 'Agent working' });
  expect(loader.getAttribute('data-agent-page')).toBe('p1');
  expect(loader.children).toHaveLength(9);
  act(() =>
    fake.service.canvas.notePending(doc.id, 's2', 't2', ['frame-2'], 'p1'),
  );
  act(() => {
    const store = fake.service.canvas.peek(doc)!;
    store.receive(
      's1',
      {
        seq: 1,
        turnId: 't1',
        sessionPath: [],
        createdAt: '2026-10-14T00:00:00Z',
        payload: { kind: 'turn.cancelled' },
      },
      'live',
    );
  });
  expect(screen.getAllByRole('status', { name: 'Agent working' })).toHaveLength(
    1,
  );
  act(() => {
    const store = fake.service.canvas.peek(doc)!;
    store.receive(
      's2',
      {
        seq: 1,
        turnId: 't2',
        sessionPath: [],
        createdAt: '2026-10-14T00:00:00Z',
        payload: { kind: 'turn.completed' },
      },
      'live',
    );
  });
  expect(screen.queryByRole('status', { name: 'Agent working' })).toBeNull();
  view.unmount();
  expect(fake.service.canvas.peek(doc)).toBeNull();
  fake.service.dispose();
  await doc.destroy();
});
