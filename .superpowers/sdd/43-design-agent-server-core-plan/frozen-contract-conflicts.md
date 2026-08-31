# Plan 43/44 frozen contract conflicts

Date: 2026-08-31

These findings stop only the dependent M result-router branches. The frozen
contracts and freeze artifacts are unchanged.

## FC-43-01: partial candidate terminal identity is not total

- `CandidateSetResultSchema.PARTIAL_VALID` inherits
  `CandidateSetCommonFields.candidates`, whose cardinality is `0..256`.
- `RunOutcomeSchema.PARTIAL_VALID.payload.retainedCandidateIds` requires
  `1..256` identities.
- Therefore M cannot map every valid frozen `PARTIAL_VALID` CandidateSet to a
  valid terminal outcome without inventing a candidate identity or rejecting a
  value accepted by the frozen producer contract.

## FC-43-02: conflict workspace identity is absent

- `CandidateSetResultSchema.CONFLICT` and
  `DecisionResultSchema.CONFLICT_OPEN` carry non-empty `conflictIds` only.
- `RunOutcomeSchema.CONFLICT_OPEN.payload.conflictWorkspaceId` requires one
  explicit workspace identity.
- No frozen contract states that the first conflict ID is the conflict
  workspace ID. Selecting it would be an undocumented semantic change.

## FC-44-03: blocked and failed terminal receipts are absent

- `DecisionResultSchema.BLOCKED` guarantees non-empty `diagnosticIds` but does
  not carry the non-empty `blockerIds` required by
  `RunOutcomeSchema.BLOCKED.payload`.
- `DecisionResultSchema.FAILED_NO_COMMIT` guarantees non-empty `diagnosticIds`
  but does not carry the non-empty `failureReceiptIds` required by
  `RunOutcomeSchema.FAILED_NO_COMMIT.payload`.
- Treating diagnostics as blocker or persistence receipt identities would
  collapse distinct frozen concepts.

## FC-44-04: abstention and rejection cardinality/length differ

- `CandidateSetResultSchema.ABSTAINED.evidenceRefs` permits an empty array;
  `RunOutcomeSchema.ABSTAINED.payload.evidenceRefs` requires at least one ID.
- `DecisionResultSchema.REJECTED.rejectionReason` permits up to 10,000
  characters; `RunOutcomeSchema.REJECTED.payload.rejectionReasonCode` permits
  at most 1,000 characters and names a code rather than prose.

## Required authority

Resolve through an approved contract correction or an existing frozen mapping
that explicitly supplies these missing identities. Do not infer identities,
truncate values, or weaken terminal schemas.
