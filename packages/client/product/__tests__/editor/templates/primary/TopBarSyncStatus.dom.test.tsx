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
  failure?: 'document-integrity' | 'protocol-retired' | 'update-rejected',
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
  it('renders an empty live region without a document head', () => {
    render(<TopBarSyncStatus />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['connecting', 'online'] as const)(
    'keeps the live region empty while %s',
    (connectivity) => {
      renderStatus(connectivity);
      expect(screen.getByRole('status').textContent).toBe('');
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

  it('says refused changes were not saved, never that access was removed, and offers a retry', async () => {
    const { retry } = renderStatus('failed', 'update-rejected');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Changes not saved');
    expect(status.textContent).not.toContain('Access removed');
    await userEvent.click(screen.getByRole('button', { name: 'Retry sync' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('asks for an update, without a retry, when the sync protocol is retired', () => {
    renderStatus('failed', 'protocol-retired');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Update required');
    expect(status.textContent).toContain(
      'This version of Crystal can no longer sync. Reload or update the app to keep syncing. Your local changes are kept.',
    );
    expect(screen.queryByRole('button', { name: 'Retry sync' })).toBeNull();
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

  it('announces head changes through one persistent live region', () => {
    const { head } = renderStatus('online');
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    act(() => head.setConnectivity('degraded'));
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toContain('Sync delayed');
    act(() =>
      head.publishApplied({
        generation: 1,
        serverSequence: 1,
        stateHash: `sha256:${'a'.repeat(64)}`,
      }),
    );
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('');
  });

  it('keeps the Retry press animation off under reduced motion', () => {
    renderStatus('offline');
    const classes = screen
      .getByRole('button', { name: 'Retry sync' })
      .className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining([
        'motion-reduce:transition-none',
        'motion-reduce:active:scale-100',
      ]),
    );
  });

  it('keeps the Retry button outside the live region', () => {
    renderStatus('failed');
    const retry = screen.getByRole('button', { name: 'Retry sync' });
    expect(screen.getByRole('status').contains(retry)).toBe(false);
  });
});
