import { describe, expect, it } from 'vitest';
import {
  INITIAL_ASSISTED_DRAFT_STATE,
  assistedDraftReducer,
  observedStage,
} from '@/features/assisted-draft/assistedDraftMachine';
import type {
  AssistedDraftActionV1,
  AssistedDraftCandidateV1,
  AssistedDraftStateV1,
} from '@/features/assisted-draft/contracts';

const CANDIDATE: AssistedDraftCandidateV1 = Object.freeze({
  draftId: 'draft-1',
  canonicalRenderHash: `sha256:${'1'.repeat(64)}`,
  render: { kind: 'image', dataUrl: 'data:image/png;base64,AA==' },
  checks: { structure: 'passed', conventions: 'passed', reuse: 'not-applicable' },
} as const);

function run(actions: readonly AssistedDraftActionV1[]): AssistedDraftStateV1 {
  return actions.reduce(assistedDraftReducer, INITIAL_ASSISTED_DRAFT_STATE);
}

const AVAILABLE: AssistedDraftActionV1 = {
  kind: 'availability-resolved',
  available: true,
  retentionConsented: false,
};

const TO_ATTEST: readonly AssistedDraftActionV1[] = [
  AVAILABLE,
  { kind: 'brief-submitted', brief: 'a settings screen' },
  { kind: 'candidate-ready', candidate: CANDIDATE },
];

describe('availability gates the loop', () => {
  it('starts by checking, and refuses when the capability is unavailable', () => {
    expect(INITIAL_ASSISTED_DRAFT_STATE.kind).toBe('checking');
    expect(
      run([
        {
          kind: 'availability-resolved',
          available: false,
          retentionConsented: false,
        },
      ]),
    ).toEqual({ kind: 'unavailable' });
  });

  it('offers no way out of `unavailable` — a brief cannot be submitted at all', () => {
    const refused = run([
      {
        kind: 'availability-resolved',
        available: false,
        retentionConsented: false,
      },
      { kind: 'brief-submitted', brief: 'a settings screen' },
      { kind: 'candidate-ready', candidate: CANDIDATE },
      { kind: 'new-draft-requested' },
    ]);
    expect(refused).toEqual({ kind: 'unavailable' });
  });
});

describe('exactly one candidate is reachable', () => {
  it('reaches attest through brief and generating', () => {
    expect(run(TO_ATTEST)).toMatchObject({
      kind: 'attest',
      candidate: CANDIDATE,
      commitInFlight: false,
    });
  });

  it('ignores a second candidate delivered after the first', () => {
    const second = { ...CANDIDATE, draftId: 'draft-2' };
    const state = run([
      ...TO_ATTEST,
      { kind: 'candidate-ready', candidate: second },
    ]);
    expect(state).toMatchObject({ kind: 'attest', candidate: CANDIDATE });
  });

  it('refuses the same description after a committed draft', () => {
    const state = run([
      ...TO_ATTEST,
      {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      },
      { kind: 'placement-succeeded' },
      { kind: 'new-draft-requested' },
      { kind: 'brief-submitted', brief: 'A Settings Screen  ' },
    ]);
    // Design §4: a retry that reuses the brief is a second candidate, and two candidates seen by one
    // human is a portfolio of two.
    expect(state).toMatchObject({ kind: 'brief', repeatRefused: true });
  });

  it('refuses the same description after a rejected draft', () => {
    const state = run([
      ...TO_ATTEST,
      { kind: 'draft-declined' },
      { kind: 'new-draft-requested' },
      { kind: 'brief-submitted', brief: 'a settings screen' },
    ]);
    expect(state).toMatchObject({ kind: 'brief', repeatRefused: true });
  });

  it('accepts a genuinely different description as a new draft', () => {
    const state = run([
      ...TO_ATTEST,
      { kind: 'draft-declined' },
      { kind: 'new-draft-requested' },
      { kind: 'brief-submitted', brief: 'a billing screen' },
    ]);
    expect(state).toMatchObject({ kind: 'generating', brief: 'a billing screen' });
  });

  it('offers no action that re-enters generating from a terminal state', () => {
    const terminal = run([...TO_ATTEST, { kind: 'draft-declined' }]);
    const everyAction: readonly AssistedDraftActionV1[] = [
      AVAILABLE,
      { kind: 'brief-submitted', brief: 'a settings screen' },
      {
        kind: 'progress-observed',
        signal: { runState: 'running', planStarted: true },
      },
      { kind: 'candidate-ready', candidate: CANDIDATE },
      { kind: 'generation-failed' },
      { kind: 'generation-blocked' },
      { kind: 'draft-declined' },
      {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      },
      { kind: 'placement-succeeded' },
      { kind: 'placement-refused' },
    ];
    // `new-draft-requested` is excluded because it is the ONE legitimate way out, and it lands in
    // `brief` (where the repeat guard lives), never in `generating`.
    for (const action of everyAction) {
      expect(assistedDraftReducer(terminal, action)).toEqual(terminal);
    }
  });

  it('rejects an empty description instead of starting a run', () => {
    expect(
      run([AVAILABLE, { kind: 'brief-submitted', brief: '   ' }]),
    ).toMatchObject({ kind: 'brief', repeatRefused: false });
  });
});

describe('the attestation is bound to the canonical render hash', () => {
  it('rejects a placement raised against a different render', () => {
    const state = run([
      ...TO_ATTEST,
      {
        kind: 'placement-requested',
        canonicalRenderHash: `sha256:${'2'.repeat(64)}`,
      },
    ]);
    expect(state).toMatchObject({ kind: 'rejected', reason: 'render-mismatch' });
  });

  it('places only when the hashes agree', () => {
    const state = run([
      ...TO_ATTEST,
      {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      },
    ]);
    expect(state).toMatchObject({ kind: 'attest', commitInFlight: true });
  });

  it('ignores a second placement while one is in flight', () => {
    const inFlight = run([
      ...TO_ATTEST,
      {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      },
    ]);
    expect(
      assistedDraftReducer(inFlight, {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      }),
    ).toEqual(inFlight);
  });

  it('ignores a placement result that arrives twice', () => {
    const committed = run([
      ...TO_ATTEST,
      {
        kind: 'placement-requested',
        canonicalRenderHash: CANDIDATE.canonicalRenderHash,
      },
      { kind: 'placement-succeeded' },
    ]);
    expect(
      assistedDraftReducer(committed, { kind: 'placement-succeeded' }),
    ).toEqual(committed);
  });
});

describe('progress is only ever observed', () => {
  it('maps the run signal to a stage, and reports none when there is none', () => {
    expect(observedStage({ runState: 'queued', planStarted: false })).toBe(
      'preparing',
    );
    expect(observedStage({ runState: 'running', planStarted: false })).toBe(
      'preparing',
    );
    expect(observedStage({ runState: 'running', planStarted: true })).toBe(
      'drafting',
    );
    // §21: no stage is claimed once the run is terminal — whatever it produced is about to arrive.
    expect(observedStage({ runState: 'terminal', planStarted: true })).toBeNull();
  });

  it('starts with no stage claimed at all', () => {
    expect(
      run([AVAILABLE, { kind: 'brief-submitted', brief: 'a settings screen' }]),
    ).toMatchObject({ kind: 'generating', observedStage: null });
  });

  it('never advances a stage without a signal', () => {
    const generating = run([
      AVAILABLE,
      { kind: 'brief-submitted', brief: 'a settings screen' },
    ]);
    // The reducer is total and pure: the only input that can change the stage is a signal.
    expect(
      assistedDraftReducer(generating, {
        kind: 'progress-observed',
        signal: { runState: 'running', planStarted: true },
      }),
    ).toMatchObject({ observedStage: 'drafting' });
    expect(
      assistedDraftReducer(generating, { kind: 'new-draft-requested' }),
    ).toMatchObject({ observedStage: null });
  });
});
