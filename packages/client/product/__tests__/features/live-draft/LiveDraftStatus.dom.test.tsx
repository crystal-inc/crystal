import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveDraftStatus } from '@/features/live-draft';
import type {
  LiveDraftCandidateV1,
  LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';
import { renderWithDoc } from '../../_test-utils';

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
  timeline: [],
});

afterEach(cleanup);

describe('LiveDraftStatus', () => {
  it('renders model prose and host activity as distinct timeline records', async () => {
    await renderWithDoc(
      <LiveDraftStatus
        state={{
          kind: 'drafting',
          slots: [],
          timeline: [
            {
              itemId: 'message-1',
              seq: 1,
              kind: 'message',
              provenance: 'model',
              status: 'active',
              text: 'Building your pricing page',
            },
            {
              itemId: 'activity-1',
              seq: 2,
              kind: 'activity',
              provenance: 'host',
              status: 'active',
              text: 'Validating the draft',
            },
          ],
        }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const timeline = screen.getByRole('list', {
      name: 'Generation timeline',
    });
    expect(
      within(timeline)
        .getByText('Building your pricing page')
        .getAttribute('data-provenance'),
    ).toBe('model');
    expect(
      within(timeline)
        .getByText(/Validating the draft/)
        .getAttribute('data-provenance'),
    ).toBe('host');
  });

  it('offers explicit Keep and Cancel actions for a ready draft', async () => {
    const onFinish = vi.fn();
    const onCancel = vi.fn();

    const { user } = await renderWithDoc(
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

  it('disables both ready actions while the draft is being committed', async () => {
    await renderWithDoc(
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
