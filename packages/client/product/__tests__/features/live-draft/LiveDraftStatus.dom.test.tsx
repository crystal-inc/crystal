import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveDraftStatus } from '@/features/live-draft';
import type {
  LiveDraftCandidateV1,
  LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';

const CANDIDATE: LiveDraftCandidateV1 = {
  kind: 'candidate',
  candidateId: 'cand-1',
  rootIds: ['root-1'],
  operations: [{ kind: 'insertNode' }],
  snapshot: { schemaVersion: 4 },
  resources: { schemaVersion: 1 },
};

const ready = (committing: boolean): LiveDraftStateV1 => ({
  kind: 'ready',
  candidate: CANDIDATE,
  projection: {
    runId: 'run-1',
    candidateId: 'cand-1',
    revision: 3,
    revisionDigest: `sha256:${'3'.repeat(64)}`,
  },
  committing,
});

afterEach(cleanup);

describe('LiveDraftStatus', () => {
  it('centers the failed outcome in the panel', () => {
    render(
      <LiveDraftStatus
        state={{ kind: 'failed' }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').classList.contains('text-center')).toBe(
      true,
    );
  });

  it('shows planning without a duplicate cancellation control while drafting starts', () => {
    render(
      <LiveDraftStatus
        state={{ kind: 'drafting', slots: [] }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'Planning your design',
    );
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull();
  });

  it('offers explicit Keep and Cancel actions for a ready draft', async () => {
    const user = userEvent.setup();
    const onFinish = vi.fn();
    const onCancel = vi.fn();

    render(
      <LiveDraftStatus
        state={ready(false)}
        onFinish={onFinish}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'Draft ready to keep',
    );
    await user.click(screen.getByRole('button', { name: 'Keep draft' }));
    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));

    expect(onFinish).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('disables both ready actions while the draft is being committed', () => {
    render(
      <LiveDraftStatus
        state={ready(true)}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Keep draft' })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel draft' })
        .disabled,
    ).toBe(true);
  });
});
