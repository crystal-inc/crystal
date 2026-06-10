import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AcpPermissionModal } from '@/features/editor/ui/editor/ai-chat/AcpPermissionModal';
import { getAcpPermissionQueue } from '@/features/editor/core/stores/acpPermission';

// Structural ACP permission request (the queue/modal read only `options` +
// `toolCall.title`). Typed loosely so apps/web needn't depend on the ACP SDK.
function permissionRequest() {
  return {
    sessionId: 's1',
    toolCall: { toolCallId: 'tc-1', title: 'render a button' },
    options: [
      { optionId: 'allow', name: 'Pozwól', kind: 'allow_once' },
      { optionId: 'reject', name: 'Odrzuć', kind: 'reject_once' },
    ],
  } as never;
}

describe('AcpPermissionModal', () => {
  beforeEach(() => {
    // Drain any leftover queue entries between tests.
    const q = getAcpPermissionQueue();
    while (q.getCurrent()) q.respond('reject');
    cleanup();
  });

  it('renders nothing when there is no pending permission', () => {
    const { container } = render(<AcpPermissionModal />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the tool title and the options when a request is enqueued', async () => {
    render(<AcpPermissionModal />);
    const queue = getAcpPermissionQueue();
    void queue.request(permissionRequest());

    expect(await screen.findByText('render a button')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pozwól' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Odrzuć' })).toBeTruthy();
  });

  it('resolves the permission promise with the chosen option and closes', async () => {
    const user = userEvent.setup();
    render(<AcpPermissionModal />);
    const queue = getAcpPermissionQueue();
    const responsePromise = queue.request(permissionRequest());

    await user.click(await screen.findByRole('button', { name: 'Pozwól' }));

    const response = await responsePromise;
    expect(response).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Pozwól' })).toBeNull(),
    );
  });
});
