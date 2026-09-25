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

## FC-45-07: mounted collaboration frames lack frozen update identity

- The mounted authenticated WebSocket route `/realtime/workspace` accepts a
  strict client update frame containing only `{ kind, update }`; the server
  generates a random update identity after receipt.
- Its live `remoteUpdate` and `updateAccepted` frames carry sequence/hash data
  but omit the document ID, document generation, and stable update ID required
  to reject cross-document/generation frames and correlate duplicate/retried
  browser updates exactly.
- A U0 client therefore cannot prove the frozen stable-update-identity and
  per-frame document/generation invariants against the current protocol. It
  may implement bootstrap identity checks, gap/hash verification, protected
  outgoing-root rejection, and sequence/hash deduplication independently, but
  the transport cannot be called complete until the shared/server frames add
  these identities and the server preserves the client update ID.
- Evidence: `apps/server/src/platform/realtime/realtime.fastify-ws.ts` update
  parsing and `broadcast-update.usecase.ts` ID creation; the frame definitions
  in `realtime.types.ts` for `remoteUpdate`/`updateAccepted`.

## FC-42-08: delivery-slice assignment is required but not defined

- Plan 42 requires every one of the 4,784 physical coverage rows to carry one
  exact `PLAN_42 | PLAN_43 | PLAN_44 | PLAN_45` delivery-slice assignment and
  describes that assignment as generated and reviewed with the profile.
- None of the frozen dossier artifacts supplies the per-row assignment or a
  deterministic rule for deriving it, especially the client-observable
  `PLAN_45` carve-out from server/runtime graph rows.
- The coverage validator therefore correctly passes its 12 attack tests and
  inventory-only gate (4,784 rows: 1,313 nodes, 3,253 edges, 201 loops, 17
  passive contracts), then fails every staged/complete mode with
  `DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED` instead of emitting a fabricated
  generated artifact.
- Assigning rows from module prefixes alone would invent the PLAN_45 boundary
  and could make an earlier staged gate accept later behavior. Staged/final
  coverage remains stopped until an approved exact assignment or derivation
  rule exists; implementation and inventory verification remain independent.

## FC-45-09: checkpoint recovery cannot recompute the frozen checkpoint hash

- The server's sole checkpoint-hash preimage includes `branchId` in addition to
  run, branch version, candidate/artifact identities, roots, dependencies,
  validation, and the full fence bundle. The resulting manifest deliberately
  publishes only the hash and those other values; `SemanticCheckpointManifestV1`
  has no `branchId` field.
- A live `SEMANTIC_CHECKPOINT_READY` event may supply the branch identity through
  its common header, so the client can bind that event to the manifest and
  artifact while the event remains available. `RunSnapshotV1.activeCheckpoint`,
  however, contains only checkpoint/candidate IDs and hashes and also omits the
  branch identity.
- On snapshot-only recovery/remount the browser can validate the strict artifact
  schema, artifact hash, manifest/event identities that are exposed, dependency
  closure, and all published fences, but it cannot independently recompute the
  server's checkpoint hash without inventing the absent `branchId`.
- Evidence: `frontier-candidate/domain/checkpoint.ts#buildSemanticCheckpoint`,
  `frontier-run/v2/snapshots.ts#SemanticCheckpointManifestSchema`,
  `frontier-run/v2/snapshots.ts#ActiveCheckpointSchema`, and the nullable
  `ReplayableRunEventSchema.branchId` header. U4 therefore fails closed for the
  impossible recomputation while preserving all independently verifiable checks.

## FC-45-10: command authority and decision-review payload are not delivered

- Plan 45 U5 requires the product to render only server-advertised legal
  commands and to expose direction differences, semantic diff, dependency
  closure, validation vectors, affected/protected scope, provenance, and
  budget/cost truth.
- `DesignRunViewStateV2` reduces the frozen snapshot/event stream into status,
  pending interaction identities, candidate identities, conflicts, rollback,
  outcome, and presence, but neither the frozen transport nor that view state
  carries an authoritative `allowedCommands` set. Client
  `commandAvailability()` reports only whether the local binding has enough
  hashes to encode a command; it is not server authorization or legality.
- The frozen selection/review/approval events publish identity/hash fences but
  do not deliver the U5 review artifact bodies named above. Inferring command
  legality from status or interpreting missing review facts as pass/score would
  create client authority and fabricated quality evidence.
- U5 therefore accepts an explicit server-advertised command set as an
  integration input and intersects it with local binding availability; absent
  review bodies render named `UNKNOWN / not provided by server` states. The UI
  can be exhaustive and fail closed, but the dependent production handoff
  remains incomplete until an approved transport supplies these values.

## FC-44-11: permit CAS cannot share the frozen atomic commit boundary

- Plan 44 D7 requires the commit permit CAS to be acquired inside the
  authoritative WorkspaceDoc commit boundary, so cancel linearization and the
  single canonical write share one atomic decision.
- The frozen ports expose `CommitPermitStorePortV1.acquire(...)` and
  `WorkspaceCommitPortV1.commit(...)` as separate asynchronous operations.
  Neither accepts a shared transaction/session authority, and the workspace
  commit input carries only an already-acquired permit receipt.
- An implementation can enforce the required order, exact preimage, idempotent
  lookup, and fail-closed reconciliation, but it cannot prove that the permit
  CAS and WorkspaceDoc mutation committed in the same database/Yjs transaction
  through these ports. Claiming a common boundary would require inventing an
  implicit distributed transaction outside the frozen contracts.
- Evidence: `frontier-decision/domain/commit-permit.ts`,
  `frontier-decision/domain/ports/workspace-commit.port.ts`, and
  `frontier-decision/application/execute-validated-decision.ts`. The dependent
  common-boundary claim remains stopped; cancel-before/after-permit behavior,
  exact receipt lookup, unknown-outcome reconciliation, and the single atomic
  WorkspaceDoc writer remain independently implementable and testable.

## FC-44-12: partial rollback result omits the causal classification identities

- The D8 three-way causal inverse computes separate reverted, preserved-later-
  human-edit, unresolved-conflict, residual-effect, and irreversible-effect
  identities before it creates the rollback candidate.
- Frozen `RollbackResultV1.PARTIAL_COMPENSATION` publishes only
  `compensationReceiptIds` and `residualEffectIds`. It has no fields for the
  reverted, preserved, or unresolved identity sets, and `RollbackRequestV1`
  carries no interactive approval/cancel command payload from which they could
  be reconstructed after the fact.
- The implementation can preserve those distinctions in the durable rollback
  candidate, validation/approval pipeline, audit, and canonical transaction,
  but mapping them into the final shared result would require collapsing
  distinct concepts or changing the frozen result schema. Only that dependent
result-projection claim is stopped.

## FC-44-13: C commit receipt cannot construct the authoritative M observation

- `CanonicalCommitReceiptV1` and `DecisionResultSchema.COMMITTED` carry the
  transaction, commit, result-version, persistence-receipt, content-hash, and
  authoritative-commit-hash identities.
- `AuthoritativeCommitV1`, which is the only input accepted by M's receipt
  projector, additionally requires `canonicalDocumentVersion` and the stable
  `authoritativeCommitEventId`.
- Neither missing value is derivable from a hash or from the result version ID,
  and inventing an event ID would break exact replay/idempotency.
- M therefore persists the frozen C result but refuses to terminalize it unless
  C first emits an `AUTHORITATIVE_COMMIT_OBSERVED` artifact whose durable
  projector supplies the complete authoritative commit. The current C
  `COMMIT_PERSISTED` producer cannot create that artifact from its frozen
  receipt alone, so only the dependent committed production route is stopped.
- Evidence: `frontier-decision/domain/ports/workspace-commit.port.ts`,
  `frontier-run/v2/domain/module-contracts.ts#CommittedDecisionResultSchema`,
  `frontier-run/v2/snapshots.ts#AuthoritativeCommitSchema`, and
  `frontier-run/v2/application/design-run-effect-executor.ts`.

## FC-44-14: C recovery strings have no total RunOutcome mapping

- `DecisionResultSchema.recoveryOptions` accepts arbitrary non-empty strings up
  to 10,000 characters, while `RunOutcomeSchema.recoveryOptions` accepts only
  the closed shared `RecoveryOptionSchema` vocabulary.
- Existing C results use C-local values such as
  `RECONCILE_CANONICAL_RECEIPT`, which are not members of the shared outcome
  vocabulary. Copying them fails the frozen outcome schema; silently dropping
  or renaming them loses frozen C evidence.
- M therefore requires a separate durable authority to supply an audited,
  shared-compatible recovery mapping whenever C emits non-empty recovery
  options. Results with an empty C recovery set remain independently mappable;
  results without an authoritative mapping fail closed.
- Evidence: `frontier-run/v2/domain/module-contracts.ts#DecisionResultCommonFields`,
  `frontier-run/v2/events.ts#OutcomeCommonFields`, and
  `frontier-run/v2/application/handle-decision-result.ts`.

## FC-43-07: provider-effect reservation omits required durable identity

- `ProviderEffectJournalPort.reserve(...)` accepts the run, branch, work-unit,
  and reservation identities only.
- The frozen production migration requires every `design_agent_provider_effects`
  row to carry non-null `provider_id` and `request_hash`. Those values are not
  derivable from the four reservation identities, and filling them with a
  placeholder would destroy exact provider/request idempotency before egress.
- Plan 43 requires the stable effect identity and durable reservation before
  provider dispatch, so deferring those fields until after the call is not a
  valid implementation either.
- Evidence: `frontier-candidate/domain/ports/provider-effect-journal.port.ts`,
  `platform/persistence/migrations/001_design_agent.sql`, and Plan 43 B6. The
  dependent production provider-journal adapter remains stopped; provider
  gateway framing/fencing and independent candidate logic remain testable.

## FC-44-15: rollback is advertised only after the run becomes immutable

- A committed terminal outcome advertises `REQUEST_ROLLBACK` as a recovery
  option, and the frozen command schema carries the original transaction and
  commit fences.
- M's command router rejects every command once `terminalOutcome` exists; its
  only pre-terminal rollback check allows `REQUEST_ROLLBACK` in `RECONCILING`.
  The reducer independently makes terminal state immutable. The v2 effect
  executor also injects DecisionCommitEngine only and has no RollbackEngine
  route.
- Mutating or re-terminalizing the original run would violate M's exactly-one
  outcome and immutable-terminal invariants. The smallest coherent correction
  is an authenticated, exact-fenced post-terminal command that durably creates
  a distinct rollback run linked to the original transaction, with M owning
  the new run and its single outcome. That lifecycle is not represented by the
  current frozen contracts, so it cannot be inferred locally.
- Evidence: `frontier-run/v2/application/command-router.ts`,
  `frontier-run/v2/domain/reduce-design-run.ts`,
  `frontier-run/v2/domain/terminal-authority.ts`,
  `frontier-run/v2/frontier-run-v2.module.ts`, and Plan 44 D8.

## FC-44-16: v2 run authority omits the tenant required by artifact durability

- The frozen v2 `ActorRefV1` carries exactly `actorId`, `principalId`, and
  `workspaceId`; `RunRequestV1` and `PersistRunStartInputV1` add no tenant
  identity.
- The approved durable artifact boundary requires exact
  `(tenantId, workspaceId, ownerId, runId)` scope, and the production
  `design_agent_artifacts.tenant_id` column is non-null. The S3 object key and
  read authorization also bind that tenant identity.
- `tenantId` cannot be derived safely from a principal or workspace identifier.
  Reusing either value would silently collapse two distinct authority axes and
  would make cross-tenant isolation depend on an undocumented convention.
- Evidence: `frontier-run/v2/identity.ts#ActorRefSchema`,
  `frontier-run/v2/application/durable-design-run-lifecycle.ts#PersistRunStartInputV1`,
  `platform/object-storage/s3-object-store.ts#ArtifactOwnerScope`, and
  `platform/persistence/migrations/001_design_agent.sql#design_agent_artifacts`.
  The production artifact-store registration is stopped at this tenant
  resolver seam; content hashing, S3 quarantine/promotion, PostgreSQL metadata,
  and owner/run-scoped reads remain independently implementable.

## FC-45-17: request evidence has no authoritative workspace or tenant grant key

- Frozen `PrepareEvidenceUploadInputV1` and
  `CompleteEvidenceUploadInputV1` carry `requestId` plus `workspaceId`, but no
  `documentId` or tenant identity.
- The only production membership authority is keyed by
  `(documentId, principalId)`. There is no workspace-membership table/port and
  no authoritative workspace-to-tenant mapping. Treating membership in any
  document as a workspace grant, or aliasing `workspaceId` as `tenantId`, would
  invent two security semantics.
- `RequestEvidenceRefV1.ownerScope` likewise contains only request/workspace,
  while the durable artifact boundary requires exact tenant/workspace/owner/run
  scope. A pre-run upload also cannot satisfy the existing artifact table's
  foreign key to an already persisted run.
- Evidence prepare/complete production composition therefore remains stopped
  before object-store access. The bounded upload schemas, checksum/type/size
  validation, quarantine policy, and generic PostgreSQL/S3 durability remain
  independently implemented and tested.
- Evidence: `api-contracts/frontier-run/v2/evidence.ts`,
  `documents/domain/ports/document-membership.port.ts`,
  `frontier-run/v2/domain/ports/request-evidence-object-store.port.ts`, and
  `design_agent_artifacts` in migration 001.

## FC-45-18: authorization cannot share the protected data-operation boundary

- The frozen `AuthorizationAuthorityPort` performs an asynchronous check before
  the separate lifecycle/delivery store operation. It supplies neither a live
  membership grant generation nor a PostgreSQL transaction/session that the
  data store can reuse.
- Production can recheck the exact session generation, expiry, immutable run
  owner, document/workspace identity, and current role immediately before each
  operation. Locator reads can additionally JOIN live membership in their own
  SELECT. The remaining command/snapshot/checkpoint/ACK paths, however, have a
  revoke/downgrade window between authorization and their separate transaction.
- Claiming revoke-linearizable data access would require a shared authority
  fence/CAS or a transaction-bearing internal scope not present in the frozen
  ports. The implementation fails closed at every exposed seam and records this
  unresolved atomic-boundary claim rather than describing two calls as one
  transaction.
- Evidence: `frontier-run/v2/domain/ports/authorization-authority.port.ts`,
  `frontier-run/v2/application/design-run-core.ts`,
  `frontier-run/v2/application/design-run-delivery-support.ts`, and the
  PostgreSQL lifecycle/delivery adapters.

## FC-45-19: the panel start seam cannot materialize the frozen run request

- The only production-facing panel input is `DesignRunStartInputV2`, containing
  exactly `prompt` and a list of evidence IDs. Its evidence view contains only
  ID, label, and upload status.
- The frozen `RunRequestV1` additionally requires an exact destination,
  requested scope, selection, gesture inputs, owner-scoped
  `RequestEvidenceRefV1` attachments, reference-use declarations, protected
  entities, explicit constraints, autonomy/latency/diversity/explanation
  policy, budget, and client capabilities.
- No current product adapter supplies those facts to
  `DesignRunProductRuntimeV2.bindDocument`. Turning an evidence ID back into an
  owner-scoped evidence reference, or inventing policy/destination values,
  would fabricate request authority. The authenticated gateway, registry, and
  UI can remain independently implemented, but a real production `start`
  binding remains stopped rather than being replaced by a no-op runtime.
- Evidence: `packages/client/product/src/features/design-agent/ui/types.ts`,
  `DesignRunWorkspaceProvider.tsx`, `runRequest.ts`, and
  `packages/server/api-contracts/src/frontier-run/v2/request.ts`.

## FC-45-20: checkpoint projection lacks resource and expectation authority

- `CheckpointArtifactPreparerV2` requires independently supplied
  `placementHash` and `rendererCapabilityId`, yet neither the replayable
  checkpoint event nor `RunSnapshotV1.activeCheckpoint` publishes those
  expectation values.
- `CheckpointArtifactV1.resources` carries metadata only
  (`resourceId`, content hash, media type, and byte length). The v2 gateway can
  read a checkpoint artifact but exposes no resource-byte read/grant route, so
  a production `CheckpointResourcePreparerV2` cannot fetch and hash the bytes
  it is required to lease and verify.
- Re-deriving the expected placement from the same untrusted artifact being
  checked would make the comparison self-attesting. Returning resource metadata
  without acquiring bytes would falsely claim dependency/resource verification.
  Therefore a non-null production projection runtime cannot be composed from
  the frozen client/server seams without inventing authority.
- Evidence: `packages/client/product/src/features/design-agent/checkpointArtifact.ts`,
  `checkpointProjection.ts`, `designRunGateway.ts`, and
  `packages/server/api-contracts/src/frontier-run/v2/snapshots.ts`.

## FC-45-21: browser auth omits sign-in discovery and refresh timing

- `/auth/session` returns only the principal and session-bound CSRF proof. It
  exposes neither a configured OIDC provider/start URL nor access-token expiry.
  Client configuration likewise has no provider identity.
- The browser can render a fail-closed sign-in surface and accept an exact
  host-supplied start URL, but it cannot choose a provider name safely. It can
  refresh while a live in-memory CSRF proof exists, but cannot schedule refresh
  without expiry and cannot bootstrap refresh after reload/401 because the
  refresh endpoint itself requires that proof.
- Hard-coding a provider or a refresh interval would create deployment policy
  and authorization behavior outside the frozen server configuration. An
  approved discovery/config seam plus expiry/refresh bootstrap rule is required
  for the dependent production sign-in and automatic-refresh claims.
- Evidence: `.private/crystal-server/apps/server/src/features/auth/adapters/inbound/auth-browser.http.ts`,
  `packages/client/product/src/features/auth/authSession.ts`, and
  `packages/client/product/src/env.ts`.

## FC-42-22: cross-repository coverage evidence has no shared registration type

- The physical coverage validator now scans the actual product source and test
  roots (`packages/client/product`), as required by Plan 45. It also scans
  `packages/workspace`.
- Its AST trust boundary accepts a coverage export only when the `satisfies`
  type symbol resolves exactly to `ImplementationCoverageRegistrationV1`
  declared inside the private server repository's
  `frontier-run/v2/domain/module-contracts.ts`.
- Neither `@repo/api-contracts` nor another shared package exports that type.
  Product and workspace packages therefore cannot emit validator-recognized
  registrations without importing a private nested-repository implementation
  path, which would violate their package/dependency boundary and would not be
  a stable published contract.
- Accepting a structurally similar local type would fail the validator's exact
  symbol check. Moving the type to a shared package or changing that check is a
  coverage-contract correction, not evidence that can be fabricated in a
  client file. Server-side coverage registrations remain independently
  implementable.
- Evidence: `scripts/design-agent/validate-implementation-coverage.mjs`
  (`resolvesToModuleContract`, `DEFAULT_REGISTRATION_ROOTS`),
  `frontier-run/v2/domain/module-contracts.ts`, and the root export surface of
  `packages/server/api-contracts/src`.

## FC-43-23: canonical safety artifact has no frozen payload or diff contract

- `CanonicalSafetyStatePort` defines only `capture`/`refresh` and returns a
  hash-bound `CommitPreconditionSnapshotRefV1`; no type or schema defines the
  artifact bytes behind that reference.
- The plan prose names authoritative head, destination occupancy, protected
  scope, concurrent-edit/read-write prerequisites, and commit preconditions,
  but does not define their closed serialized fields, canonical hash algorithm,
  or the stable dependency IDs that `refresh.changedDependencyIds` must return.
- The production artifact verifier is deliberately closed and currently
  rejects `design-agent.commit-precondition-snapshot.v1`; it recognizes only
  request-evidence, context-request, and candidate-request payloads. Adding a
  permissive JSON case would weaken the closed-schema invariant.
- Existing document ports expose authoritative head and binary Yjs snapshots,
  but no authority defines how those bytes become the required destination,
  occupancy, protected-entity, and read/write-set safety facts. Re-deriving an
  ad hoc shape would create a new commit/rebase contract.
- Production `canonicalSafetyState`, and therefore the dependent context and
  candidate effect preparation chain, remains stopped. Artifact durability,
  request normalization, and the typed capture seam remain independently
  implemented and tested.
- Evidence: `frontier-run/v2/domain/ports/canonical-safety-state.port.ts`,
  `frontier-run/v2/domain/commit-precondition-snapshot.ts`, Plan 43 Task M1
  Step 2, and
  `frontier-run/v2/adapters/outbound/design-run-artifact-schema-verifier.ts`.

## FC-43-24: provider-frame durability requires bytes absent from the port

- `ProviderEffectJournalPort.appendFrame(...)` carries only `effectId`,
  `frameId`, and `frameHash`; it does not carry the normalized frame body or an
  owner-scoped reference from which those exact bytes can be read.
- The frozen production migration requires every
  `design_agent_provider_frames` row to contain non-null `frame_sequence` and
  `frame_body`. The port's `frameId` is an opaque string and is not a proven
  positive sequence, while reconstructing a body from its hash is impossible.
- Persisting `{}` or treating the opaque ID as a sequence would fabricate
  replay truth. Deferring frame persistence would violate Plan 43's requirement
  to durably append bounded frame/tool/checkpoint progress before recovery can
  rely on it. FC-43-07 independently blocks the parent effect reservation's
  provider/request identity.
- The dependent PostgreSQL provider-effect journal therefore remains stopped;
  in-memory conformance adapters, frame parsing, hashing, compiler fencing, and
  independently typed candidate behavior remain testable.
- Evidence:
  `frontier-candidate/domain/ports/provider-effect-journal.port.ts`,
  `design_agent_provider_frames` in
  `platform/persistence/migrations/001_design_agent.sql`, and Plan 43 B6.

## Independent implementation blocker: production C/RB composition is incomplete

- The production root registers `decisionCommitEngine` and `rollbackEngine`,
  but does not register all concrete dependencies which their module factories
  require. Decision still requires `validatorSet`, `canonicalHead`, the
  authoritative `workspaceCommit`, `authorizationAuthority`,
  `decisionCandidateState`, `decisionControl`, `decisionCanonicalTruth`, and
  `previewMaterializer`. Rollback additionally requires
  `rollbackDecisionState`, `reader`, and `principal`.
- The production-composition test currently checks the registration names but
  cannot reach those factories: lifecycle resolution stops earlier at
  FC-44-16 (`designArtifactTenantAuthorityV2`). The same test also asserts that
  the legacy `workspaceCommit` registration is absent, so the missing canonical
  commit port must be registered from the authoritative document transaction,
  not restored from the retired candidate adapter.
- The existing authoritative workspace-commit adapter can reconcile receipts,
  but its `commitAuthority` input has no production implementation that turns a
  prepared canonical artifact into the single durable document command/CAS.
  FC-43-23 blocks inventing that artifact payload. The other missing C/RB ports
  likewise require real production adapters rather than presence-only stubs.
- This is a concrete composition defect distinct from the frozen identity and
  canonical-safety blockers. Once those frozen blockers are resolved, the
  lifecycle must continue resolving through C and RB in the same fail-closed
  composition test.
- Evidence: `frontier-decision.module.ts`, `frontier-rollback.module.ts`,
  `authoritative-workspace-commit.adapter.ts`, and
  `integration/design-agent/production-composition.test.ts`.

## Independent verification blocker: Design Agent live E2E has no authority plane

- The checked-in E2E registry is closed and covers all 39 frozen scenarios, but
  the harness consumes `/v1/design-agent/scenarios` from an external control
  plane that this repository does not implement or launch. The orchestration
  does not start PostgreSQL, Redis, MinIO, the server, or a scripted provider
  for this suite.
- Receipt, collaboration-head, and `browserObservation` evidence are currently
  returned by that same absent control plane. The browser does not independently
  read and hash its projected WorkspaceDoc state, so a self-consistent fixture
  response could satisfy the canonical oracle without proving the real browser
  projection.
- Remaining `auditMarkers` are untyped strings for many concurrency,
  checkpoint, authorization-denial, replay, repair, approval, recovery, and
  rollback behaviors. They must be replaced by real requests, durable event
  observations, and independently read state rather than expanded with more
  marker names.
- The current web E2E build also stops before launch on six pre-existing React
  type-identity errors in product/UI-kit files unchanged since the required
  superproject baseline. This build issue is independent of the missing Design
  Agent control plane.
- Evidence: `e2e/harness/design-agent/fixtureControl.ts`,
  `e2e/specs/design-agent/_designAgentTestKit.ts`, the three Design Agent E2E
  specs, and the final `pnpm e2e:web -- --suite design-agent` run.

## Required authority

Resolve through an approved contract correction or an existing frozen mapping
that explicitly supplies these missing identities. Do not infer identities,
truncate values, or weaken terminal schemas.
