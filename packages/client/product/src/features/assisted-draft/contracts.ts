export const ASSISTED_DRAFT_DEV_MARKER =
  '__ASSISTED_DRAFT_ATTENDED_SURFACE_DEV_V1__' as const;

/**
 * The attended assisted-draft surface, as the user experiences it.
 *
 * These types deliberately do NOT mirror the server's `frontier-attended` contract. That contract is
 * server-private because its enumerations describe the generation programme — its representation
 * cells, its refusal vocabulary, its cost model — and this package is public. What crosses into the
 * product is only what a user needs, which is materially less: whether a draft can be produced at
 * all, what stage is actually running, what the checks said, and why a draft was not placed.
 *
 * That is also why `unavailable` carries no reason. The server distinguishes four causes and logs
 * them; to a user they are one fact — assisted drafts are not available here — and the extra three
 * would tell them about a study rather than about their document.
 */

/**
 * The stages the surface can HONESTLY claim.
 *
 * §21 forbids fabricated progress: "a spinner claiming a stage that is not running is a lie the user
 * cannot check". The run projection distinguishes exactly two things before it terminates — a run
 * that has not planned yet, and a run that has — so those are the two stages that exist here.
 * Extending this union requires the server to report the new stage first.
 */
export type AssistedDraftStageV1 = 'preparing' | 'drafting';

/**
 * The normalized signal a gateway derives from the run. `null` stage means "no stage is currently
 * observable", which the surface says plainly rather than guessing.
 */
export type AssistedDraftRunSignalV1 = Readonly<{
  runState: 'queued' | 'running' | 'terminal';
  planStarted: boolean;
}>;

export type AssistedDraftRenderViewV1 =
  | Readonly<{ kind: 'image'; dataUrl: string }>
  | Readonly<{ kind: 'unavailable' }>;

/** Tier A / the blocking Tier B subset / the copy-risk decision, in the user's terms. */
export type AssistedDraftCheckStateV1 = 'passed' | 'issues';

export type AssistedDraftReuseCheckStateV1 =
  | 'not-applicable'
  | 'cleared'
  | 'blocked'
  | 'undetermined';

export type AssistedDraftChecksV1 = Readonly<{
  structure: AssistedDraftCheckStateV1;
  conventions: AssistedDraftCheckStateV1;
  reuse: AssistedDraftReuseCheckStateV1;
}>;

/**
 * The ONE candidate. There is no list type anywhere in this feature, and no index on this shape —
 * §27 forbids a portfolio, and BA-3 makes that a category boundary rather than a preference, so a
 * second candidate has nowhere to be put without changing this file.
 */
export type AssistedDraftCandidateV1 = Readonly<{
  draftId: string;
  /**
   * The digest of the render shown to the user. The attestation is bound to it — placing a draft
   * whose render hash has moved is refused rather than reconciled (design §4).
   */
  canonicalRenderHash: string;
  render: AssistedDraftRenderViewV1;
  checks: AssistedDraftChecksV1;
}>;

/** Why a draft was not placed. CLOSED: each member has exactly one sentence of copy. */
export type AssistedDraftRejectionReasonV1 =
  | 'declined'
  | 'blocked'
  | 'generation-failed'
  | 'render-mismatch'
  | 'commit-refused';

export type AssistedDraftStateV1 =
  | Readonly<{ kind: 'checking' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{
      kind: 'brief';
      retentionConsented: boolean;
      /** The description that produced the last draft, if there was one. */
      previousBrief: string | null;
      /** True when the user resubmitted the previous description unchanged. */
      repeatRefused: boolean;
    }>
  | Readonly<{
      kind: 'generating';
      brief: string;
      retentionConsented: boolean;
      observedStage: AssistedDraftStageV1 | null;
    }>
  | Readonly<{
      kind: 'attest';
      brief: string;
      retentionConsented: boolean;
      candidate: AssistedDraftCandidateV1;
      commitInFlight: boolean;
    }>
  | Readonly<{
      kind: 'committed';
      brief: string;
      retentionConsented: boolean;
      candidate: AssistedDraftCandidateV1;
    }>
  | Readonly<{
      kind: 'rejected';
      brief: string;
      retentionConsented: boolean;
      reason: AssistedDraftRejectionReasonV1;
    }>;

/**
 * Everything the user can do.
 *
 * There is no `retry` member, and adding one would be a visible edit to this union. Design §4: "A
 * retry that reuses the brief is a second candidate. Two candidates seen by one human is a portfolio
 * of two, and §27 forbids a portfolio." The only way back to the brief state is
 * `new-draft-requested`, and the reducer refuses a description identical to the one that produced
 * the draft the user just saw.
 */
export type AssistedDraftActionV1 =
  | Readonly<{
      kind: 'availability-resolved';
      available: boolean;
      retentionConsented: boolean;
    }>
  | Readonly<{ kind: 'brief-submitted'; brief: string }>
  | Readonly<{ kind: 'progress-observed'; signal: AssistedDraftRunSignalV1 }>
  | Readonly<{ kind: 'candidate-ready'; candidate: AssistedDraftCandidateV1 }>
  | Readonly<{ kind: 'generation-failed' }>
  | Readonly<{ kind: 'generation-blocked' }>
  | Readonly<{ kind: 'draft-declined' }>
  | Readonly<{ kind: 'placement-requested'; canonicalRenderHash: string }>
  | Readonly<{ kind: 'placement-succeeded' }>
  | Readonly<{ kind: 'placement-refused' }>
  | Readonly<{ kind: 'new-draft-requested' }>;

/**
 * What a host must provide for the surface to do anything.
 *
 * `place` performs BOTH halves of design §4's step 3-into-4: the signed attestation against the
 * exact canonical render, and the commit it authorizes. They are one method because they are one
 * decision — a gateway that could attest without committing would make "the user said yes" a thing
 * that exists on its own, which is the second notion of attestation §4 rules out.
 */
export interface AssistedDraftGatewayV1 {
  readAvailability(): Promise<
    Readonly<{ available: boolean; retentionConsented: boolean }>
  >;
  /** Produces at most one candidate. A repeated description returns the draft it already produced. */
  produceDraft(
    brief: string,
    onSignal: (signal: AssistedDraftRunSignalV1) => void,
  ): Promise<
    | Readonly<{ kind: 'candidate'; candidate: AssistedDraftCandidateV1 }>
    | Readonly<{ kind: 'blocked' }>
    | Readonly<{ kind: 'failed' }>
  >;
  place(
    request: Readonly<{ draftId: string; canonicalRenderHash: string }>,
  ): Promise<Readonly<{ placed: boolean }>>;
  /** Consent-gated on the server; a workspace that has not opted in retains nothing. */
  recordOutcome(
    outcome: Readonly<{
      /** `null` when the run never produced a candidate to identify. */
      draftId: string | null;
      outcome: AssistedDraftObservedOutcomeV1;
    }>,
  ): Promise<void>;
}

/** The four terminal facts §27 asks Track A to generate. Mirrors the server's observation outcomes. */
export type AssistedDraftObservedOutcomeV1 =
  | 'committed'
  | 'declined'
  | 'blocked'
  | 'abandoned';

/**
 * Which terminal fact each rejection is. `render-mismatch` and `commit-refused` are `abandoned`
 * rather than `declined`, because the user did not decide against the draft — the world moved.
 * Recording them as a rejection would put a preference in the data that nobody expressed.
 */
export const ASSISTED_DRAFT_OUTCOME_FOR_REJECTION: Readonly<
  Record<AssistedDraftRejectionReasonV1, AssistedDraftObservedOutcomeV1>
> = Object.freeze({
  declined: 'declined',
  blocked: 'blocked',
  'generation-failed': 'blocked',
  'render-mismatch': 'abandoned',
  'commit-refused': 'abandoned',
});
