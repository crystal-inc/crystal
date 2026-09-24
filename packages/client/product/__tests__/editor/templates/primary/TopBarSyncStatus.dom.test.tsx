import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopBarSyncStatus } from '@/features/editor/templates/primary/TopBarSyncStatus';
import {
  WorkspaceConnectionProvider,
  WorkspaceHeadProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  createWorkspaceHeadController,
  type WorkspaceConnectivityV1,
} from '@/features/editor/core/workspace/workspaceHead';

afterEach(cleanup);

function renderStatus(
  connectivity: WorkspaceConnectivityV1,
  failure?: 'document-integrity',
) {
  const head = createWorkspaceHeadController('document-1');
  const retry = vi.fn();
  head.setConnectivity(connectivity, failure);
  render(
    <WorkspaceHeadProvider value={head.store}>
      <WorkspaceConnectionProvider value={{ retry }}>
        <TopBarSyncStatus />
      </WorkspaceConnectionProvider>
    </WorkspaceHeadProvider>,
  );
  return { head, retry };
}

describe('TopBarSyncStatus', () => {
  it('renders nothing without a document head', () => {
    render(<TopBarSyncStatus />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['connecting', 'online'] as const)(
    'renders nothing while %s',
    (connectivity) => {
      renderStatus(connectivity);
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
    },
  );

  it.each([
    ['degraded', 'Sync delayed', false],
    ['reconnecting', 'Reconnecting…', false],
    ['offline', 'Offline', true],
    ['failed', 'Sync stopped', true],
    ['revoked', 'Access removed', false],
  ] as const)(
    'labels %s as "%s"',
    (connectivity, label, retryable) => {
      renderStatus(connectivity);
      const status = screen.getByRole('status');
      expect(status.textContent).toContain(label);
      expect(status.textContent).toContain(
        'Your edits are kept on this device until sync resumes.',
      );
      expect(screen.queryAllByRole('button', { name: 'Retry sync' })).toHaveLength(
        retryable ? 1 : 0,
      );
    },
  );

  it('explains a document integrity stop and still offers a retry', () => {
    renderStatus('failed', 'document-integrity');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Sync blocked');
    expect(status.textContent).toContain(
      "This document can't sync right now because its saved data failed a safety check. Your local changes are kept.",
    );
    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeTruthy();
  });

  it.each(['offline', 'failed'] as const)(
    'retries once when Retry is clicked while %s',
    async (connectivity) => {
      const user = userEvent.setup();
      const { retry } = renderStatus(connectivity);
      await user.click(screen.getByRole('button', { name: 'Retry sync' }));
      expect(retry).toHaveBeenCalledOnce();
    },
  );

  it('follows the live head', () => {
    const { head } = renderStatus('online');
    expect(screen.queryByRole('status')).toBeNull();
    act(() => head.setConnectivity('degraded'));
    expect(screen.getByRole('status').textContent).toContain('Sync delayed');
    act(() =>
      head.publishApplied({
        generation: 1,
        serverSequence: 1,
        stateHash: `sha256:${'a'.repeat(64)}`,
        lastDesignAgentReceipt: null,
      }),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });
});
