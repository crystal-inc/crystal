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

## FC-43-05: additive legacy child has no shared-contract representation

- Plan 43 Task B9 Step 5 requires the shared v2 `frontierRun` procedures while
  retaining old operator/compatibility procedures under an explicit `legacy`
  child until Plan 45 cutover.
- The frozen `frontierRunContractV2` is a flat exact nine-operation object and
  exposes no `legacy` child or extension point.
- The root `apiContract.frontierRun` already points at this flat v2 contract,
  while the server router still implements the old flat route set.
- Adding a `legacy` child changes the frozen shared contract; mounting old
  operations beside the nine v2 operations violates its exact shape. The
  additive transport slice therefore remains stopped pending an approved
  representation. Core M/A/B work and non-transport tests remain independent.

## FC-43-06: `Bind` cannot be lowered to canonical Workspace semantics

- The frozen framed patch protocol carries `Bind` as only `targetId` plus
  `{ kind: STATE | TOKEN | COMPONENT, refId }`.
- Workspace `applyToken` additionally requires `tokenSetId`, `tokenPath`, and
  an optional property `target`; none is derivable from the opaque `refId`.
- Workspace component-property binding requires an explicit
  `visible | characters | mainComponent` field and definition identity, while
  the protocol supplies no field. The Workspace operation vocabulary has no
  general node-to-declared-state binding primitive either.
- Consequently B cannot lower all valid frozen `Bind` frames without inventing
  target semantics or silently performing the wrong canonical operation. The
  compiler rejects these frames with the typed, explicit
  `BINDING_NOT_EXPRESSIBLE:<kind>` failure. Move, Remove, Replace, InsertSubtree,
  and SetProps remain independent and implementable.

## Required authority

Resolve through an approved contract correction or an existing frozen mapping
that explicitly supplies these missing identities. Do not infer identities,
truncate values, or weaken terminal schemas.
