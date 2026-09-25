# Design Agent v0.2 — Production Completion Addendum

**Status:** approved and frozen

**Date:** 2026-09-01

**Approved:** 2026-09-01

**Profile:** `GREENFIELD_NO_CONTEXT` (unchanged)

**Algorithm version:** `2.0.0` (unchanged)

## 1. What this document is

The frozen dossier (six documents, 1,313 nodes, 3,253 edges, 514 validator
tests) is unchanged and remains the authority. Implementation reached a set of
points where a frozen producer contract cannot be mapped onto a frozen consumer
contract without inventing an identity, truncating a value, or collapsing two
distinct concepts. Those points are recorded in
`.superpowers/sdd/43-design-agent-server-core-plan/frozen-contract-conflicts.md`
as `FC-*` entries.

This addendum resolves every `FC-*` entry as an explicit decision record. It is
content-addressed and frozen alongside the dossier by
`design-agent-v0.2-completion-addendum-freeze.json`. Product code may consume a
corrected contract only after this document is approved and its hash is frozen.

**This addendum does not modify any frozen dossier document.** It only states
what the *implementation* contracts must become. Where a decision restates
something a frozen authority already says, the authority is cited; where a
decision genuinely adds a field that no frozen document defines, it is marked
**ADDITIVE** and its producer is named.

## 2. Authority order for this addendum

This addendum sits below the frozen dossier and above the implementation plans:

1. `40-greenfield-no-context-implementation-design.md` (frozen)
2. `36-algorithm-generation-streaming-flow.md` (frozen)
3. `2026-08-24-design-agent-algorithm-v0.2-design.md` (frozen)
4. the validated Excalidraw graph and its manifest oracle (frozen)
5. **this addendum**
6. Plans 41–45 and the native completion plan

Where this addendum and a frozen document disagree, the frozen document wins and
the addendum entry is a defect. Two entries below are corrections *toward* a
frozen authority that the implementation had drifted from; they are marked
**ALIGNMENT** and cite the authority text.

## 3. Standing invariants this addendum must not weaken

No decision below may be read as relaxing any of these:

- `DesignRunCore` keeps exactly the four §6.1 methods. Delivery, recovery,
  evidence upload, artifact reads and policy reads are a separate non-lifecycle
  seam and never become a fifth lifecycle method.
- M is the only constructor of `RunOutcome` and the only terminal owner. A, B, C
  and RB return typed module results and nothing else.
- The model writes framed typed JSON and the constrained JSX-like DSL only. It
  never writes `LocalScene`, workspace state, or canonical design.
- Exactly one server-owned transaction mutates the canonical `WorkspaceDoc`.
- Protected `WorkspaceDoc` roots stay client-readable and server-write-only; a
  raw Yjs update touching one is rejected before persistence and before
  publication.
- `PresenceTick` keeps the complete frozen header, `durable: false`,
  `classification: 'TELEMETRY'` and `sequence === observedRunSequence`.
  `presenceOrdinal` never advances ACK or replay. Heartbeat is 750 ms; degraded
  detection is at most 900 ms.
- Only project context, long-term Memory, and the two design↔code bridges may
  ever be `DISABLED_BY_PROFILE`. No decision below consumes a profile-disabled
  row.
- `TARGETED_REPAIR` starts only from a measurable validator directive emitted by
  C.

---

## 4. Decisions

### FC-43-01 — `PARTIAL_VALID` requires at least one retained candidate

**Conflict.** `CandidateSetResultSchema.PARTIAL_VALID` inherits
`candidates: z.array(FrozenCandidateSchema).max(256)` with no lower bound, while
`RunOutcomeSchema.PARTIAL_VALID.payload.retainedCandidateIds` requires
`.min(1)`.

**Decision — ALIGNMENT.** The `PARTIAL_VALID` variant of
`CandidateSetResultSchema` overrides `candidates` to
`z.array(FrozenCandidateSchema).min(1).max(256)`.

This is a reading of the authority rather than a new rule. Frozen doc 36 §23
admits this result only under `budget/time limit osiągnięty — wynik
PARTIAL_VALID, jeśli istnieje valid checkpoint`, and §3.2 types the result as
`{ status: 'PARTIAL_VALID'; checkpointIds; failedUnitIds }`. A `PARTIAL_VALID`
with zero retained candidates was never a legal frozen value; the missing
`.min(1)` is a transcription gap.

**Mapping.** M maps `candidates[].candidateId → payload.retainedCandidateIds`
and the existing `retainedCheckpointIds` (already `.min(1)`) →
`payload.resumeCheckpointIds`. Zero eligible branches remain `FAILED`, which is
what B already emits.

### FC-43-02 — `conflictWorkspaceId` is an explicit producer field

**Conflict.** `CandidateSetResultSchema.CONFLICT` and
`DecisionResultSchema.CONFLICT_OPEN` carry `conflictIds` only;
`RunOutcomeSchema.CONFLICT_OPEN.payload.conflictWorkspaceId` requires one
workspace identity.

**Decision — ADDITIVE.** Both producer variants gain a required
`conflictWorkspaceId: IdSchema`.

The conflict workspace is a real frozen concept, not an invention: doc 36 §19.3
N-315 says `Utwórz ConflictRecord, zachowaj branch i emituj resolution options`,
and spec 40 §13 says overlap and semantic uncertainty `open a conflict
workspace`. What is missing is only its identity on the wire. The producer that
creates the conflict workspace emits its id.

**Explicitly rejected.** Selecting `conflictIds[0]` as the workspace id. A
conflict id and a conflict-workspace id are different things, and the frozen
contracts never equate them.

### FC-44-03 — `BLOCKED` carries `blockerIds`; `FAILED_NO_COMMIT` carries `failureReceiptIds`

**Conflict.** Both decision variants guarantee non-empty `diagnosticIds` but
carry neither of the non-empty identity sets the matching outcome payloads
require.

**Decision — ADDITIVE.**

- `DecisionResultSchema.BLOCKED` gains
  `blockerIds: z.array(IdSchema).min(1).max(10_000)`.
- `DecisionResultSchema.FAILED_NO_COMMIT` gains
  `failureReceiptIds: z.array(IdSchema).min(1).max(10_000)`.

Both are required and both remain **disjoint concepts** from `diagnosticIds`. A
diagnostic explains; a blocker is the thing that must be cleared; a failure
receipt is durable evidence that a persistence attempt did not happen. M copies
each verbatim into the matching outcome payload and performs no derivation.

**Explicitly rejected.** Reusing `diagnosticIds` for either field.

### FC-44-04 — abstention evidence is non-empty; rejection has a code separate from prose

**Conflict.** `CandidateSetResultSchema.ABSTAINED.evidenceRefs` permits an empty
array while the outcome requires `.min(1)`. `DecisionResultSchema.REJECTED`
carries `rejectionReason` as prose up to 10,000 characters while the outcome
requires a `rejectionReasonCode` of at most 1,000.

**Decision.**

- `CandidateSetResultSchema.ABSTAINED.evidenceRefs` becomes
  `z.array(AlgorithmArtifactRefSchema).min(1).max(10_000)`. An abstention with
  no evidence is not an abstention; it is a failure. M maps
  `evidenceRefs[].artifactId → payload.evidenceRefs`.
- `DecisionResultSchema.REJECTED` gains **ADDITIVE**
  `rejectionReasonCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,255}$/)` and
  **keeps** `rejectionReason` as prose. The code is the machine identity M
  copies into the outcome; the prose stays as durable human evidence on the C
  result and never reaches the terminal payload.

**Explicitly rejected.** Truncating `rejectionReason` to 1,000 characters. A
truncated sentence is not a code, and the frozen outcome field names a code.

### FC-43-05 — the additive legacy child is retired, not represented

**Conflict.** Plan 43 B9 Step 5 asked for old operator procedures under an
explicit `legacy` child until the Plan 45 cutover; the frozen
`frontierRunContractV2` is a flat exact object with no extension point.

**Decision.** The conflict is **closed as superseded**. The Plan 45 cutover has
completed: `apiContract.frontierRun` is the flat v2 contract, and
`frontierDraft.generate`, `frontierRun.acceptCandidate` and
`frontierRun.commitCandidate` are absent. No `legacy` child is added now or
later, and the retired procedures are not restored.

An emergency operational rollback reverts the whole deployment to the prior
reviewed server/client pair, as Plan 45 U6 Step 7 already states. It is never a
simultaneously mounted route in the new process.

**Standing check.** The production composition test keeps asserting the absence
of `startFrontierRunUseCase`, `generateDraftUseCase`,
`acceptFrontierCandidateUseCase` and `commitFrontierCandidateUseCase`.

### FC-43-06 — binding is preserved through the authoring path, and `Bind` is aligned to the authority

**What the dossier recorded.** The implemented frame carries `Bind` as
`targetId` plus `{ kind: 'STATE' | 'TOKEN' | 'COMPONENT', refId }`, and the
compiler refuses it unconditionally. The dossier concluded that Workspace
`applyToken` needs `tokenSetId` and `tokenPath`, and that neither is derivable
from an opaque `refId`.

**Two corrections to that premise, both verified in code.**

1. `tokenSetId` is **not part of a binding's identity**. `ValueSourcesComponent`
   stores only the braced path (`"{a.b.c}"`); `setId` exists solely as an
   authoring-time disambiguator for duplicate paths across sets. A stable token
   id resolves to both set and path through the canonical store, because a
   materialized `Token` record carries `id`, `setId` and `path`.
2. What the frame is genuinely missing is not the set id but the **property
   address**. `BindSchema` has no `propertyPath`, so it cannot name a
   `BindingTarget` even with the refusal removed. Frozen doc 36 §12.2 has
   carried `propertyPath` all along.

**The defect that actually matters is elsewhere, and it is larger.** `Bind` is
not on the greenfield path at all. The DSL's `$token` and `component:` refs
travel inside `InsertSubtree.subtreeDsl`, become `DesignASTNode.bindings` at
CP-05, and lower to the frozen `BIND_REFERENCE` primitive at CP-13; CP-15 then
requires `token definition + binding` and `component + variant` to merge into one
atomic group, which is only possible because they came from one operation.

On that path the implementation **discards every binding**: lowering resolves
each `tokenRef` to a literal value and emits text marks with `tokenRef: null`,
and the forest encoder throws on any node carrying `valueSources`. A branch
authored with `gap="$spacing.4"` therefore commits a raw number, not a reference.

That contradicts frozen spec 40 §12 — draft-local tokens are "created once per
branch and **referenced thereafter**", with repeated raw values "normalized
before a branch becomes previewable" — and it makes required validator
`alg2_c_v_token_contracts` vacuous, because no token contract survives to check.

**Decision.**

1. **The authoring path preserves token bindings.** Lowering stops flattening a
   `tokenRef` into its resolved literal, the lowered forest may carry
   `valueSources`, and the candidate encoder emits `applyToken` for those
   bindings in the same dependency group as the node that owns them. This is the
   binding path for greenfield and it is mandatory.
2. **The framed `Bind` regains its authority shape** — `propertyPath`,
   `expectedCurrentBindingId?`, and the six-value `bindingKind` tag over a single
   stable `bindingTargetId`. The model is **not** asked for `tokenSetId`,
   `tokenPath` or a component field: doc 36 invariant 4 requires identifiers to
   be resolved to stable IDs, and CP-07 makes that resolution the compiler's job.
   A frame carrying a set id would put authoring-time disambiguation in the
   model's hands, which is exactly what the invariant forbids.
3. **The compiler resolves and lowers per kind**, into primitives that already
   exist:

   | `bindingKind` | Lowering |
   |---|---|
   | `TOKEN` | resolve stable id → `{ setId, path }`; `propertyPath` → `BindingTarget`; emit `applyToken` |
   | `CONTENT` | emit `setTextContent` |
   | `ASSET` | emit `updateCollectionItem` carrying `ImagePaint.imageHash` |
   | `VARIANT` | emit a variant switch over the existing `SwitchVariantIntent` machinery |
   | `COMPONENT` | write `componentPropertyRefs.{visible\|characters\|mainComponent}` |
   | `STATE` | refused — see below |

   `VARIANT` and `COMPONENT` each need one new arm in the candidate-operation
   vocabulary; the underlying document operations already exist and are tested.

4. **`STATE` is the one genuine capability gap.** The document model has no
   node-to-declared-state binding: no component key, no `EditIntent` arm, no
   `BindingTarget` arm. The server's `DesignDeclaredStateSchema` exists but
   dead-ends at a feature gate that emits nothing. It is refused with a typed,
   measurable compiler diagnostic carrying the stable code
   `BINDING_NOT_EXPRESSIBLE` and the offending kind, produced as a `FAILED` frame
   result — never as a thrown `Error` escaping the adapter, which is what happens
   today for all three implemented kinds.

**This is a capability gap, not a profile disablement.** It consumes no
`DISABLED_BY_PROFILE` row: the closed disabled set is exactly project context,
long-term Memory and the two bridges. Narrowing the frame vocabulary by profile
is forbidden by spec 40 §3, so `STATE` stays in the schema and fails visibly
rather than being deleted from it.

**Two known limits recorded rather than hidden.** An image *node* stores
`src: string` and does not participate in the content-addressed registry, so
`ASSET` covers image fills only; and `text.content` is a declared property
contract with no applicable token type, so binding content to a *token* remains
inert while setting content is fully expressible.

### FC-45-07 — every collaboration frame carries document, generation and stable update identity

**Conflict as recorded.** The mounted route accepted `{ kind, update }` and the
server minted the update identity after receipt.

**Current state.** The transport has since been corrected: `ClientUpdateV1` is
`{ documentId, generation, updateId, update }` with a client-minted `updateId`,
and `updateAccepted` / `remoteUpdate` both carry
`{ documentId, generation, updateId, serverSeq, stateHash }`.

**Decision.** These identities are frozen as the required shape, and the two
remaining invariants are stated so they are testable rather than assumed:

1. The server **preserves the client `updateId` verbatim** and never mints a
   replacement.
2. A repeat of `(documentId, updateId)` whose update bytes hash differently is
   **rejected before persistence and before publication**, not stored as a
   second row and not rebroadcast. An exact repeat is idempotent and returns the
   original `serverSeq` and `stateHash`.
3. A frame whose `documentId` or `generation` does not match the connection's
   bound document and current generation is rejected without reaching the
   runtime.

### FC-42-08 — every physical row receives one reviewed delivery slice

**Conflict.** Plan 42 requires each of the 4,784 physical coverage rows to carry
one exact `PLAN_42 | PLAN_43 | PLAN_44 | PLAN_45` assignment; no frozen artifact
supplies it, and the validator refuses to emit a fabricated one.

**Decision.** The assignment is generated from a **two-part rule**: a
deterministic base derived from the row's module, and an **explicit reviewed ID
list** for the client-observable carve-out. The carve-out is never a prefix
rule.

Base rule, using the module the coverage validator already derives from the
node id prefix:

| Module | Base slice | Rows |
|---|---|---|
| `PROFILE` | `PLAN_42` | 2,820 |
| `M`, `A`, `B` | `PLAN_43` | 905 |
| `C`, `RB` | `PLAN_44` | 1,059 |

Total 4,784, matching the frozen inventory (1,313 nodes, 3,253 edges, 201 loops,
17 passive contracts).

Carve-out rule: a row is reassigned to `PLAN_45` if and only if its behaviour is
observable **only** through client code under `packages/client/product`,
`apps/web` or `apps/native`. That set is materialized as an explicit reviewed ID
list in a committed source file, reviewed row by row alongside the profile
projection, and is not derived from module prefixes.

Invariants the generator enforces:

- An override may only move a row to a **later** slice than its base. Moving a
  row earlier is rejected.
- Every inventory key appears exactly once in the emitted
  `deliverySliceByInventoryKey` map.
- A row whose registration is delivered **before** its assigned slice is a
  defect in the assignment, fixed by moving the row earlier — never by deleting
  the registration. This is what the existing
  `LATER_SLICE_REGISTRATION_PRESENT` check detects.
- A `DISABLED_BY_PROFILE` row carries a slice but never a registration.

### FC-45-09 — `branchId` is published on the manifest and the active checkpoint

**Conflict.** The server's checkpoint-hash preimage includes `branchId`, but
`SemanticCheckpointManifestV1` and `RunSnapshotV1.activeCheckpoint` both omit
it, so snapshot-only recovery cannot recompute the hash.

**Decision — ADDITIVE.** `SemanticCheckpointManifestSchema` gains a required
`branchId: IdSchema`, so a snapshot-only remount can recompute the server's
checkpoint hash from the manifest alone.

`ActiveCheckpointSchema` already carries `branchId` — the dossier entry records
the state before that was corrected — but it is module-private, which is why no
consumer could bind to it. It is **exported** together with an
`ActiveCheckpointV1` type.

The client's `checkpointManifestHash` stops taking `branchId` as a separate
argument and reads it from the manifest, which removes the only place where the
client had to carry a value the manifest did not publish.

### FC-45-10 — snapshot and event state publish `allowedCommands` and immutable review-artifact refs

**Conflict.** The product must render only server-advertised legal commands and
must expose direction differences, semantic diff, dependency closure, validation
vectors, affected scope, provenance and budget truth. Neither the transport nor
the view state carries an authoritative command set or those review bodies.

**Decision — ADDITIVE.**

- `RunSnapshotSchema` gains
  `allowedCommands: z.array(RunCommandKindSchema).max(16)`. It is
  server-authoritative and may be empty. The client renders the intersection of
  this set with local binding availability, and local availability can only ever
  **remove** a command, never add one.
- `RunSnapshotSchema` gains `reviewArtifacts: ReviewArtifactRefsSchema.nullable()`,
  a closed record of immutable content-hashed refs, each nullable:
  `directionsRef`, `semanticDiffRef`, `dependencyClosureRef`,
  `validationVectorRef`, `affectedScopeRef`, `provenanceRef`, `budgetRef`. Each
  present ref has the `AlgorithmArtifactRef` shape
  `{ artifactId, artifactHash, schemaId }`.
- A new replayable payload kind `REVIEW_STATE_PUBLISHED` carries the same two
  fields so a live client does not have to poll the snapshot. It is classified
  `PREVIEW`, joining the existing five preview kinds.

A null ref renders as a **named** `UNKNOWN / not provided by server` state and
blocks approval. A missing review fact is never rendered as a pass, a score, or
an empty success.

### FC-44-11 — permit acquisition and `WorkspaceDoc` mutation move behind one transaction-bearing authority

**Conflict.** `CommitPermitStorePortV1.acquire` and `WorkspaceCommitPortV1.commit`
are separate asynchronous operations; neither accepts a shared transaction, so
their common boundary cannot be proved.

**Decision.** A single `CanonicalCommitAuthorityPortV1` owns one PostgreSQL
transaction and both steps:

```ts
interface CanonicalCommitAuthorityPortV1 {
  commit(input: AuthorizedCanonicalCommitV1): Promise<CanonicalCommitOutcomeV1>
}
```

Inside exactly one transaction, in this order:

1. `BEGIN`.
2. Lock the run head, cancel epoch, write-circuit row and the
   `authoritative_documents` head with `SELECT … FOR UPDATE`.
3. Re-verify grant generation, session generation, safety snapshot and approval
   binding **inside** the transaction (see FC-45-18).
4. Acquire the commit permit by CAS.
5. Prepare the detached Yjs transaction and encode exactly one update.
6. Append the authoritative document update, the transaction projection, the
   audit row and the enabled outbox rows.
7. `COMMIT`.

Any failure before `COMMIT` rolls back every row and leaves no bytes. The
permit store and the workspace commit are re-expressed as transaction-scoped
collaborators that accept the authority's `PoolClient`; neither opens its own
connection. `withPostgresTransaction` becomes the shared seam instead of an
auth-only helper.

The successful document-head CAS inside that transaction is the linearization
point. Cancel before it yields no commit; cancel after it reports the
authoritative commit and offers rollback.

### FC-44-12 — rollback publishes the causal classification identities

**Conflict.** The three-way causal inverse computes reverted, preserved-later-
human-edit, unresolved-conflict, residual and irreversible sets, but
`RollbackResultV1.PARTIAL_COMPENSATION` publishes only
`compensationReceiptIds` and `residualEffectIds`.

**Decision — ADDITIVE.** `PARTIAL_COMPENSATION` gains:

- `revertedEffectIds: z.array(IdSchema).min(1).max(10_000)`
- `preservedHumanEditIds: z.array(IdSchema).max(10_000)`
- `unresolvedConflictIds: z.array(IdSchema).max(10_000)`
- `rollbackTransactionId: IdSchema`
- `canonicalDocumentVersion: VersionSchema`
- `canonicalDocumentHash: Sha256Schema`

The last three are required because Plan 44 D8 Step 4 states that
`PARTIAL_COMPENSATION` `still represents a newly committed transaction`. A
partial compensation that published no transaction identity was not
distinguishable from a non-commit.

### FC-44-13 — the canonical receipt carries the document version and commit event id

**Conflict.** `AuthoritativeCommitV1` requires `canonicalDocumentVersion` and
`authoritativeCommitEventId`; `CanonicalCommitReceiptV1` has neither, and
neither is derivable from a hash.

**Decision — ADDITIVE.** `CanonicalCommitReceiptV1` gains:

- `canonicalDocumentVersion: number` — the durable `server_sequence` assigned by
  the document-head CAS in step 6 of FC-44-11.
- `authoritativeCommitEventId: string` — the stable identity of that
  `authoritative_document_updates` row, minted inside the same transaction.

Both are produced **by** the transaction rather than derived after it, which is
what makes them exactly replayable. With them present, the receipt projector
constructs `AuthoritativeCommitV1` verbatim.

The projector appends **only** `AUTHORITATIVE_COMMIT_OBSERVED`. M reduces that
durable observation and emits exactly one committed outcome. Replaying the same
receipt creates neither a second fact nor a second terminal event.

### FC-44-14 — C speaks the shared `RecoveryOption` vocabulary

**Conflict.** `DecisionResultSchema.recoveryOptions` and
`CandidateSetCommonFields.recoveryOptions` accept free strings (10,000 and 512
characters respectively) while `RunOutcomeSchema.recoveryOptions` accepts only
the closed shared enum. C-local values such as `RECONCILE_CANONICAL_RECEIPT` are
not members.

**Decision.** `RecoveryOptionSchema` is **exported** from `@repo/api-contracts`
(it is currently module-private) and both producer fields become
`z.array(RecoveryOptionSchema).max(32)`.

No mapping authority is introduced. The nine shared options are user recovery
actions — `RETRY_NEW_RUN`, `RESUME_NEW_BRANCH`, `PROVIDE_CONTEXT`,
`SELECT_CANDIDATE`, `REVIEW`, `APPROVE`, `RESOLVE_CONFLICT`, `REQUEST_ROLLBACK`,
`RECONNECT`. A value like `RECONCILE_CANONICAL_RECEIPT` is a server-internal
reconciliation step, not something a user can choose; it never belonged in a
user-facing recovery list.

Such internal steps are preserved as durable evidence in the result's
`diagnosticIds` and in the audit channel. Nothing is silently dropped, and
nothing is renamed to fit the enum.

### FC-43-07 — provider reservation carries `providerId` and `requestHash` before dispatch

**Conflict.** `reserve(...)` accepts only run, branch, work-unit and reservation
identities, while `design_agent_provider_effects.provider_id` and
`request_hash` are `NOT NULL` and must be exact before egress.

**Decision — ADDITIVE.** `reserve` accepts:

```ts
reserve({ effectId, runId, branchId, workUnitId, providerId, requestHash })
```

`requestHash` is the SHA-256 of the canonical normalized JSON of the exact
provider request, computed with the repository's single canonicalizer. The
adapter **re-computes and re-verifies it** rather than trusting the caller, and
rejects a reservation whose hash does not match its payload.

Column mapping is exact: `effect_key := effectId`. A second reservation under
the same `effectId` with a different `providerId` or `requestHash` is rejected,
which is what makes idempotency hold across a restart.

### FC-44-15 — post-terminal rollback creates a new linked run

**Conflict.** A committed terminal outcome advertises `REQUEST_ROLLBACK`, but M
rejects every command once a terminal outcome exists, and the reducer makes
terminal state immutable.

**Decision — ADDITIVE.** `REQUEST_ROLLBACK` on a terminal run **creates a
distinct rollback run** linked to the original transaction. The original run is
never mutated and keeps its single immutable outcome; the rollback run is
M-owned and gets its own single outcome.

- The command router legalizes `REQUEST_ROLLBACK` after terminalization only
  when `authoritativeCommit !== null`, and its effect is
  `CREATE_LINKED_ROLLBACK_RUN` rather than a state transition of the original
  run.
- `CommandReceiptSchema` gains `linkedRunId: IdSchema.nullable()`, non-null
  exactly for this command.
- `RollbackSnapshotSchema`'s `PENDING` and `RESULT` variants each gain
  `rollbackRunId: IdSchema`.
- The rollback run records `originRunId` and `originTransactionId` durably.

### FC-44-16 — tenant is resolved server-side from authoritative document scope

**Conflict.** `ActorRefV1` carries exactly `actorId`, `principalId` and
`workspaceId`; the durable artifact boundary requires an exact
`(tenantId, workspaceId, ownerId, runId)` scope and
`design_agent_artifacts.tenant_id` is `NOT NULL`. `tenantId` cannot be derived
from a principal or a workspace.

**Decision.** The server resolves the complete scope from authoritative document
state. The client never asserts tenant authority and no wire schema gains a
tenant field.

Internal shape, never a public request field:

```ts
interface DocumentAuthorityScopeV1 {
  tenantId: string
  workspaceId: string
  documentId: string
  principalId: string
  role: 'owner' | 'editor' | 'commenter' | 'viewer'
  grantGeneration: number
  sessionGeneration: number
}
```

Two storage corrections are required and are part of this decision:

1. An `authoritative_workspaces(workspace_id PRIMARY KEY, tenant_id NOT NULL)`
   table is introduced. Tenant is read by joining document → workspace →
   tenant. Deriving it from a principal or aliasing `workspaceId` is forbidden.
2. **`authoritative_documents.workspace_id` is currently seeded equal to
   `document_id`** — `createDocument` takes no workspace argument and the insert
   is `VALUES ($1, $1, …)`. Since authorization compares that column to the
   request's `workspaceId`, the column is not a workspace identity today.
   `createDocument` gains an explicit `workspaceId`, and the migration requires
   an explicit mapping for existing rows.

Rows with no tenant mapping are **fail-closed**: the authority read returns
`null` and every dependent operation is denied. A missing mapping is never
filled by inference.

### FC-45-17 — evidence operations carry `documentId` and are scoped without a fake run

**Conflict.** The evidence schemas carry `requestId` and `workspaceId` but no
`documentId`; the only membership authority is keyed by
`(documentId, principalId)`; and `design_agent_artifacts.run_id` is a foreign
key to a run that does not exist yet during a pre-run upload.

**Decision — ADDITIVE.**

- `PrepareEvidenceUploadInputSchema` and `CompleteEvidenceUploadInputSchema`
  each gain a required `documentId: IdSchema`.
- `RequestEvidenceRefSchema.ownerScope` becomes
  `{ requestId, workspaceId, documentId }`. Tenant stays server-side and never
  appears on the wire.
- `RunRequestSchema`'s existing cross-identity refinement is extended so every
  `attachments[i].ownerScope.documentId` must equal the request's `documentId`.
- A new `design_agent_request_evidence_artifacts` table stores pre-run evidence
  keyed by `(tenant_id, workspace_id, document_id, principal_id, request_id,
  content_hash)` with **no run foreign key**.

The server resolves the document authority scope first and verifies
tenant/workspace membership before any object-store access. Treating membership
in any document as a workspace grant remains forbidden.

### FC-45-18 — mutable operations recheck generations inside their own transaction

**Conflict.** `AuthorizationAuthorityPort` performs an asynchronous check before
a separate store operation and supplies neither a live grant generation nor a
transaction the store can reuse, leaving a revoke window.

**Decision.** Every mutating operation re-verifies authority **inside** the same
PostgreSQL transaction that performs the mutation. Concretely, the lifecycle
command, checkpoint ACK and document commit statements each include, in that
transaction:

```sql
AND grant_generation = $expectedGrantGeneration
AND revoked_at IS NULL
```

against the membership row, and the equivalent live check of the session's
`refresh_generation` and `revocation_generation` against `auth_sessions` and
`auth_users`.

This requires the membership and principal reads to accept a `PoolClient`
instead of a `Pool`. A `DocumentAuthorityScopePort.resolveWithin(client, input)`
is introduced for that purpose. Read-only locator queries may continue to JOIN
live membership in their own `SELECT`.

The unresolved atomic-boundary claim recorded in the dossier is thereby closed
by construction rather than by assertion.

### FC-45-19 — native start collects the complete `RunRequest`; policy defaults are server-published

**Conflict.** The only production-facing panel input is
`{ prompt, evidenceIds }`, while `RunRequestV1` requires destination, requested
scope, selection, gestures, owner-scoped evidence refs, reference-use
declarations, protected entities, constraints, four policy dimensions, budget
and client capabilities.

**Decision.**

`DesignRunStartInputV2` is replaced by the complete authoritative input. Every
field is collected from, or derived from, current native state — document and
workspace identity, the verified server head, destination, requested scope,
selection and gestures, verified evidence refs, protected entities and explicit
constraints, the four policy dimensions, and real native client capabilities.

A value that current state cannot supply stays **visibly required** and blocks
start. It is never filled with a local constant.

Budget and the allowed policy ranges are **server-published and hash-bound**.
One new operation supplies them:

```ts
readStartPolicy: oc
  .input(ReadStartPolicyInputSchema)     // { schemaVersion, workspaceId, documentId }
  .output(RunStartPolicySchema)          // { schemaVersion, policyVersion, policyHash,
                                         //   budget, autonomyOptions, latencyOptions,
                                         //   diversityOptions, explanationOptions,
                                         //   maxEvidenceCount, policyDefaultsHash }
```

`RunRequestSchema` gains **ADDITIVE** `policyDefaultsHash: Sha256Schema`. The
server re-verifies it at `start` and rejects a request built against stale
policy. The client still sends no actor authority and never chooses a provider
or model.

### FC-45-20 — checkpoints publish placement and renderer expectations with readable resource bytes

**Conflict.** `CheckpointArtifactPreparerV2` requires `placementHash` and
`rendererCapabilityId`, which neither the event nor the snapshot publishes; and
`CheckpointArtifactV1.resources` carries metadata only, with no route to read
the bytes it must lease and verify.

**Decision — ADDITIVE.**

- `SemanticCheckpointManifestSchema` and `ActiveCheckpointSchema` each gain
  `placementHash: Sha256Schema` and
  `rendererCapabilityId: z.string().min(1).max(512)`, alongside the `branchId`
  from FC-45-09.
- One new authenticated operation reads owner-scoped artifact bytes, and it
  serves both checkpoint resources and the FC-45-10 review bodies:

```ts
readRunArtifact: oc
  .input(ReadRunArtifactInputSchema)   // { schemaVersion, runId, artifactId, artifactHash,
                                       //   checkpointId: IdSchema.nullable() }
  .output(RunArtifactBytesSchema)      // { schemaVersion, artifactId, artifactHash,
                                       //   schemaId, mediaType, byteLength, body }
```

The grant is bound to `(runId, artifactId, artifactHash)` and, for checkpoint
resources, additionally to `checkpointId`. The server verifies the digest before
returning bytes, and the client verifies it again after receiving them.

Re-deriving the expected placement from the same artifact being checked stays
forbidden: the expectation comes from the manifest, and the comparison target
comes from the projected document, so the check is never self-attesting.

**Contract size.** With `readStartPolicy` and `readRunArtifact`,
`frontierRunContractV2` becomes **eleven** operations. This is a deliberate,
approved correction of the frozen nine-operation shape and the only place this
addendum changes that count. `DesignRunCore` is unaffected and keeps exactly
four methods; both new operations belong to the delivery/recovery seam.

### FC-45-21 — auth discovery publishes providers and refresh timing; bootstrap is cookie-authoritative

**Conflict.** `/auth/session` returns only the principal and a session-bound
CSRF proof — no provider, no start URL, no expiry. The browser cannot choose a
provider safely, cannot schedule refresh without expiry, and cannot bootstrap
refresh after reload because the refresh endpoint itself requires the in-memory
proof.

**Decision.** `GET /auth/session` becomes the single bootstrap surface and
returns:

```ts
{ principal, csrfToken, expiresAt, refreshAfter, providers }
```

where `providers` is a bounded list of `{ provider, displayName, startUrl }`
derived from validated server configuration. No provider name and no refresh
interval is hard-coded in the client.

**The bootstrap deadlock is resolved without weakening CSRF.** `GET
/auth/session` is a safe method, so it does not require the CSRF proof. When the
access credential is absent or expired but a valid refresh cookie is present and
the `Origin` is an exact configured match, the handler performs the refresh
internally, sets the rotated cookies, and returns the fresh principal together
with a new proof. `POST /auth/session/refresh` keeps requiring the header proof
and is used only for scheduled refresh while a live proof exists.

The client's session parser accepts exactly the five keys above; it currently
requires exactly `['principal', 'csrfToken']` and must be widened in the same
change.

### FC-42-22 — the coverage registration type moves to a shared package

**Conflict.** The validator's AST trust boundary accepts a coverage export only
when its `satisfies` type resolves to `ImplementationCoverageRegistrationV1`
declared inside the private server repository. Product and workspace packages
cannot import that path without violating their dependency boundary, so they
cannot emit a recognized registration.

**Decision.** `ImplementationCoverageRegistrationV1` is declared in
`@repo/api-contracts` at
`packages/server/api-contracts/src/frontier-run/v2/implementation-coverage.ts`
and exported from the package root. The server's `module-contracts.ts`
**re-exports that exact symbol** rather than declaring its own.

The validator's trust anchor becomes the shared declaration. Its existing
alias-unwrapping resolution already follows a re-export to the original
declaration, so server registrations keep validating unchanged while product,
workspace and app registrations become expressible.

Accepting a structurally similar locally declared type stays forbidden.

### FC-43-23 — the canonical safety snapshot gets one closed schema and canonical hash

**Conflict.** `CanonicalSafetyStatePort` returns a hash-bound reference, but no
type defines the artifact bytes behind it, and the closed artifact verifier
rejects `design-agent.commit-precondition-snapshot.v1` because it recognizes
only three payload kinds.

**Decision — ADDITIVE.** A closed `CommitPreconditionSnapshotV1` is defined and
registered as the fourth accepted artifact schema. Its fields:

```ts
{
  schemaVersion: 1
  runId, workspaceId, documentId
  documentSequence: number
  documentStateHash: Sha256
  destination: RunDestinationV1
  destinationOccupantIds: readonly string[]      // sorted
  protectedEntityIds: readonly string[]          // sorted
  readSet: readonly string[]                     // sorted
  writeSet: readonly string[]                    // sorted
  touchedSet: readonly string[]                  // sorted
  selectionScopeIds: readonly string[]           // sorted
  grantGeneration: number
  policyVersion: number
  policyHash: Sha256
  dependencyIds: readonly string[]               // sorted, stable
  capturedAt: string                             // ISO
}
```

Every collection is sorted so the encoding is order-independent. The whole
object is canonicalized and hashed with the repository's single canonical-JSON
hasher; unknown fields are rejected.

`refresh` compares two of these closed snapshots and returns the exact
`changedDependencyIds`. It never compares raw Yjs bytes and never reports a
change it cannot name.

This artifact stays classified safety-only. It is never placed in direction,
planner or worker model context, and it never enters an egress bundle.

### FC-43-24 — `appendFrame` carries a positive sequence and the exact normalized body

**Conflict.** `appendFrame` carries `effectId`, `frameId` and `frameHash` only,
while `design_agent_provider_frames.frame_sequence` and `frame_body` are
`NOT NULL` and the sequence is `CHECK (frame_sequence > 0)`. An opaque `frameId`
is not a sequence, and a body cannot be reconstructed from a hash.

**Decision — ADDITIVE.** `appendFrame` accepts:

```ts
appendFrame({ effectId, frameId, frameSequence, frameHash, frameBody })
```

`frameSequence` is an integer `>= 1` and dense per effect. The adapter
**re-hashes `frameBody`** with the canonical hasher and rejects a mismatch with
`frameHash` rather than trusting the caller.

On recovery the journal reads a dense sequence, rejects gaps and collisions,
reconstructs only complete typed frames, and never re-runs a settled effect.
A duplicate `frameSequence` carrying a different body or hash is rejected.

---

## 5. Summary of contract deltas

| Surface | Change |
|---|---|
| `CandidateSetResultSchema` | `PARTIAL_VALID.candidates` `.min(1)`; `CONFLICT.conflictWorkspaceId`; `ABSTAINED.evidenceRefs` `.min(1)`; `recoveryOptions` → shared enum |
| `DecisionResultSchema` | `CONFLICT_OPEN.conflictWorkspaceId`; `BLOCKED.blockerIds`; `FAILED_NO_COMMIT.failureReceiptIds`; `REJECTED.rejectionReasonCode`; `recoveryOptions` → shared enum |
| `RollbackResultSchema` | `PARTIAL_COMPENSATION` gains reverted / preserved / unresolved / transaction / document version and hash |
| `RunOutcomeSchema` | unchanged |
| `RunRequestSchema` | `policyDefaultsHash`; attachment `documentId` refinement |
| Evidence schemas | `documentId` on prepare, complete and `ownerScope` |
| `SemanticCheckpointManifestSchema` | `branchId`, `placementHash`, `rendererCapabilityId` |
| `ActiveCheckpointSchema` | same three fields; schema and type exported |
| `RunSnapshotSchema` | `allowedCommands`, `reviewArtifacts` |
| Replayable payloads | new `REVIEW_STATE_PUBLISHED`, classified `PREVIEW` |
| `CommandReceiptSchema` | `linkedRunId` |
| `RollbackSnapshotSchema` | `rollbackRunId` on both variants |
| `frontierRunContractV2` | `readStartPolicy`, `readRunArtifact` → eleven operations |
| `RecoveryOptionSchema` | exported |
| `ImplementationCoverageRegistrationV1` | moved to `@repo/api-contracts`, re-exported by the server |
| `CanonicalCommitReceiptV1` | `canonicalDocumentVersion`, `authoritativeCommitEventId` |
| `ProviderEffectJournalPort` | `reserve` gains provider and request identity; `appendFrame` gains sequence and body |
| Framed `Bind` | `propertyPath`, `expectedCurrentBindingId?`, six-kind tag over one stable `bindingTargetId` |
| Authoring lowering | `tokenRef` no longer flattened to a literal; lowered forest may carry `valueSources` |
| Candidate operations | `applyToken` reachable from the compiler; new arms for variant switch and component property refs |
| Compiler diagnostics | `BINDING_NOT_EXPRESSIBLE` becomes a typed `FAILED` frame result, not a thrown `Error` |
| New closed artifact | `CommitPreconditionSnapshotV1`, fourth accepted schema |
| New port | `CanonicalCommitAuthorityPortV1` |
| New internal scope | `DocumentAuthorityScopeV1` |

## 6. What is deliberately not changed

- No frozen dossier document, hash, node count, edge count or validator count.
- `RunOutcomeSchema` and its twenty-two members.
- The `PresenceTick` header, cadence and ACK exclusion.
- `DesignRunCore`'s four methods.
- The closed profile-disabled capability set.
- The thirteen required validators and the fail-closed barrier.
- The single canonical mutation owner and the single terminal owner.

## 7. Expected evidence after adoption

```text
freeze documents:        6, unchanged hashes
completion addendum:     1 additional frozen hash
physical graph:          1313 nodes / 3253 edges
frozen validator suite:  514 passed / 0 failed / 0 skipped / 0 todo
coverage inventory:      4784 rows
delivery slices (base):  PLAN_42 2820 · PLAN_43 905 · PLAN_44 1059 · PLAN_45 by reviewed list
contract operations:     11
canonical mutation owners: 1
terminal outcome owners:   1
```
