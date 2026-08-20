import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistedDraftPanel } from '@/features/assisted-draft/AssistedDraftPanel';
import { ASSISTED_DRAFT_COPY } from '@/features/assisted-draft/copy';
import { useAssistedDraft } from '@/features/assisted-draft/useAssistedDraft';
import type {
  AssistedDraftCandidateV1,
  AssistedDraftGatewayV1,
  AssistedDraftRunSignalV1,
} from '@/features/assisted-draft/contracts';

afterEach(cleanup);

const CANDIDATE: AssistedDraftCandidateV1 = Object.freeze({
  draftId: 'draft-1',
  canonicalRenderHash: `sha256:${'1'.repeat(64)}`,
  render: { kind: 'unavailable' },
  checks: { structure: 'passed', conventions: 'passed', reuse: 'cleared' },
} as const);

interface FakeGateway extends AssistedDraftGatewayV1 {
  readonly produced: string[];
  readonly outcomes: string[];
}

function fakeGateway(
  options: Readonly<{
    available?: boolean;
    retentionConsented?: boolean;
    signals?: readonly AssistedDraftRunSignalV1[];
    result?: Awaited<ReturnType<AssistedDraftGatewayV1['produceDraft']>>;
    placed?: boolean;
  }> = {},
): FakeGateway {
  const produced: string[] = [];
  const outcomes: string[] = [];
  return {
    produced,
    outcomes,
    readAvailability: async () => ({
      available: options.available ?? true,
      retentionConsented: options.retentionConsented ?? false,
    }),
    produceDraft: async (brief, onSignal) => {
      produced.push(brief);
      for (const signal of options.signals ?? []) onSignal(signal);
      return options.result ?? { kind: 'candidate', candidate: CANDIDATE };
    },
    place: async () => ({ placed: options.placed ?? true }),
    recordOutcome: async ({ outcome }) => {
      outcomes.push(outcome);
    },
  };
}

function Host({ gateway }: Readonly<{ gateway: AssistedDraftGatewayV1 }>) {
  const { state, onAction } = useAssistedDraft(gateway);
  return <AssistedDraftPanel onAction={onAction} state={state} />;
}

async function produce(user: ReturnType<typeof userEvent.setup>, brief: string) {
  await user.click(await screen.findByLabelText(ASSISTED_DRAFT_COPY.briefLabel));
  await user.keyboard(brief);
  await user.click(
    screen.getByRole('button', { name: ASSISTED_DRAFT_COPY.briefSubmit }),
  );
}

describe('the attended surface', () => {
  it('refuses to generate when no representation is published, and shows no brief field', async () => {
    // The composed server answers `unavailable` today because A1 has not published a finalist.
    // Design §2: the surface refuses honestly rather than falling back to a default representation.
    render(<Host gateway={fakeGateway({ available: false })} />);

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.unavailableTitle),
    ).toBeTruthy();
    expect(screen.queryByLabelText(ASSISTED_DRAFT_COPY.briefLabel)).toBeNull();
    expect(
      screen.queryByRole('button', { name: ASSISTED_DRAFT_COPY.briefSubmit }),
    ).toBeNull();
  });

  it('walks brief to committed, producing exactly one draft', async () => {
    const user = userEvent.setup();
    const gateway = fakeGateway({ retentionConsented: true });
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.attestTitle),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: ASSISTED_DRAFT_COPY.commitAction }),
    );

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.committedTitle),
    ).toBeTruthy();
    expect(gateway.produced).toEqual(['a settings screen']);
    expect(gateway.outcomes).toEqual(['committed']);
  });

  it('states plainly what is retained, per workspace consent', async () => {
    render(<Host gateway={fakeGateway({ retentionConsented: false })} />);
    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.retentionOffTitle),
    ).toBeTruthy();
    cleanup();

    render(<Host gateway={fakeGateway({ retentionConsented: true })} />);
    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.retentionOnTitle),
    ).toBeTruthy();
  });

  it('shows only a stage the run is actually in', async () => {
    const user = userEvent.setup();
    // The gateway emits a `queued` signal and then hands back the candidate, so the only stage the
    // surface can honestly have claimed is `preparing`. It never says "checking" or "rendering",
    // because nothing reports those (§21).
    const gateway = fakeGateway({
      signals: [{ runState: 'queued', planStarted: false }],
    });
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');
    await screen.findByText(ASSISTED_DRAFT_COPY.attestTitle);

    expect(screen.queryByText(ASSISTED_DRAFT_COPY.stageDrafting)).toBeNull();
  });

  it('refuses the same description instead of producing a second draft', async () => {
    const user = userEvent.setup();
    const gateway = fakeGateway();
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');
    await screen.findByText(ASSISTED_DRAFT_COPY.attestTitle);
    await user.click(
      screen.getByRole('button', { name: ASSISTED_DRAFT_COPY.declineAction }),
    );

    await screen.findByText(ASSISTED_DRAFT_COPY.rejectedTitle);
    // The ONLY control offered after a rejection. There is no "try again".
    await user.click(
      screen.getByRole('button', { name: ASSISTED_DRAFT_COPY.startNewAction }),
    );
    await produce(user, 'A settings screen');

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.briefRepeatRefused),
    ).toBeTruthy();
    // The load-bearing assertion: the second submission produced nothing.
    expect(gateway.produced).toEqual(['a settings screen']);
    expect(gateway.outcomes).toEqual(['declined']);
  });

  it('reports a refused placement without offering another candidate', async () => {
    const user = userEvent.setup();
    const gateway = fakeGateway({ placed: false });
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');
    await screen.findByText(ASSISTED_DRAFT_COPY.attestTitle);
    await user.click(
      screen.getByRole('button', { name: ASSISTED_DRAFT_COPY.commitAction }),
    );

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.reasonCommitRefused),
    ).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getAllByRole('button').map((button) => button.textContent),
      ).toEqual([ASSISTED_DRAFT_COPY.startNewAction]);
    });
    expect(gateway.produced).toHaveLength(1);
    expect(gateway.outcomes).toEqual(['abandoned']);
  });

  it('reports a blocked draft as blocked, and produces nothing further', async () => {
    const user = userEvent.setup();
    const gateway = fakeGateway({ result: { kind: 'blocked' } });
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');

    expect(
      await screen.findByText(ASSISTED_DRAFT_COPY.reasonBlocked),
    ).toBeTruthy();
    expect(gateway.produced).toHaveLength(1);
    expect(gateway.outcomes).toEqual(['blocked']);
  });

  it('places at most once per attestation', async () => {
    const user = userEvent.setup();
    const gateway = fakeGateway();
    const place = vi.spyOn(gateway, 'place');
    render(<Host gateway={gateway} />);

    await produce(user, 'a settings screen');
    await screen.findByText(ASSISTED_DRAFT_COPY.attestTitle);
    const placeButton = screen.getByRole('button', {
      name: ASSISTED_DRAFT_COPY.commitAction,
    });
    await user.click(placeButton);
    await screen.findByText(ASSISTED_DRAFT_COPY.committedTitle);

    // One attestation authorizes one placement. The button is gone by then, but the assertion is
    // about the gateway, not about whether the DOM happened to remove it in time.
    expect(place).toHaveBeenCalledTimes(1);
  });
});
