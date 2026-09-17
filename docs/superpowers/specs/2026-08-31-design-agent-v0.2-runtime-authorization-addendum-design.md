# Design Agent v0.2 — runtime authorization addendum

Status: approved in chat on 2026-08-31; written-spec review pending

## 1. Objective

Close the load-bearing runtime-authorization gaps discovered during Plan 42 Task C3 without modifying the six frozen dossier hashes, the 1,313-node/3,253-edge graph, or the validated Task 6 and Task 7 contracts.

The addendum must make every runtime result authorization explicit, preserve M as the sole lifecycle and terminal-outcome owner, keep delivery/recovery outside the lifecycle interface, and make the `GREENFIELD_NO_CONTEXT` execution profile total rather than relying on labels, naming conventions, or implicit skips.

## 2. Frozen evidence and decision boundary

The approved dossier already fixes these facts:

- Plan 42 requires immutable per-node `allowedResultKinds`, a declared wait/wake contract for every node allowed to return `WAIT`, and one `terminalAuthorityNodeId`.
- The graph contains four M checkpoint nodes: `alg2_m_resumable_intent`, `alg2_m_resumable_a`, `alg2_m_resumable_b`, and `alg2_m_resumable_c`.
- Task 7 fully defines the C checkpoint profiles and exact C resume bindings.
- The frozen sources do not define complete checkpoint issuance, wake, and deadline policies for the INTENT, A, and B checkpoint nodes.
- `alg2_rb_paused_delivery` is a Task 6 read-only `SINK` reached only from `LEASE_HELD` or `NOT_READY`. It has no outgoing graph edge and may not write a checkpoint, own a `ResumeToken`, ACK, or create a durable effect.
- Task 6 `alg2_rb_awaiting_*` nodes receive a previously persisted and root-delivered `RESTORED_CONTROL_REQUEST`; they process that request and follow an exact physical route. They are not lifecycle wait owners.
- The greenfield profile leaves request-local evidence and `NO_EXISTING_DS -> greenfield seed -> READY_WITH_GAPS` executable, but four physical continuations currently target nodes disabled by the profile.
- When A reports `AWAITING_CONTEXT_INPUT` with reason `NEEDS_CONTEXT`, M emits the public terminal outcome before Candidate Engine provider dispatch.

This addendum supplies only the missing runtime authorization and profile-routing decisions. It does not revise Task 6, Task 7, the physical graph, or any other product policy.

## 3. New frozen artifacts

Implementation adds two separately versioned artifacts:

1. `docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json`
2. `docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json`

The freeze record binds:

- the addendum schema version and SHA-256;
- algorithm version `2.0.0`;
- profile ID `GREENFIELD_NO_CONTEXT`;
- the existing dossier freeze-file SHA-256;
- the existing graph-manifest SHA-256;
- the canonical profile-definition digest carried by the addendum;
- the expected authorization schema version.

The generated profile JSON is an output and is never an input to its own
freeze calculation. The addendum carries the exact profile-definition arrays,
adapter rows, runtime-ingress rows, and privileged-node inventories from which
that output is derived; the freeze record hashes the addendum bytes once, so
the dependency graph is acyclic.

The original strict-freeze result remains six documents, 1,313 nodes, 3,253 edges, and 514 validator tests. A separate addendum verifier runs after the original verifier and must not rewrite or extend the original six-document hash set.

The generator consumes the graph, the canonical greenfield profile definition
inside the addendum, existing Task 6/Task 7 contract oracles, and the addendum
freeze record. It produces an exact authorization row for every graph node in
physical order and embeds the addendum path and hash in both generated JSON
and generated TypeScript.

## 4. Closed result-authorization algebra

```ts
type AlgorithmResultKindV1 = "FOLLOW" | "WAIT" | "TERMINAL"

type AlgorithmNodeAuthorizationV1 =
  | Readonly<{
      authorizationKind: "FOLLOW_ONLY"
      allowedResultKinds: readonly ["FOLLOW"]
    }>
  | Readonly<{
      authorizationKind: "WAIT_ONLY"
      allowedResultKinds: readonly ["WAIT"]
      waitContractId: WaitContractIdV1
    }>
  | Readonly<{
      authorizationKind: "M_TERMINAL_ONLY"
      allowedResultKinds: readonly ["TERMINAL"]
      ownerModule: "M"
    }>
  | Readonly<{
      authorizationKind: "STEPLESS"
      allowedResultKinds: readonly []
      steplessReason:
        | "DISABLED_BY_PROFILE"
        | "PASSIVE_CONTRACT"
        | "READ_ONLY_DELIVERY_SINK"
        | "TERMINAL_DELIVERY_SINK"
        | "OBSERVATION_SINK"
    }>
```

No node may have `allowedResultKinds: ["FOLLOW", "WAIT"]`. A waiting node is resumed through an exact verified wake route; it cannot bypass checkpoint verification by returning `FOLLOW` directly.

### 4.1 Exact privileged inventory

Exactly four nodes are `WAIT_ONLY`:

| Node | Wait contract |
| --- | --- |
| `alg2_m_resumable_intent` | `M_INTENT_WAIT_V1` |
| `alg2_m_resumable_a` | `M_CONTEXT_WAIT_V1` |
| `alg2_m_resumable_b` | `M_CANDIDATE_WAIT_V1` |
| `alg2_m_resumable_c` | `C_DECISION_WAIT_V1`, joined to the existing Task 7 oracle |

Exactly `alg2_m_terminal` is `M_TERMINAL_ONLY`. A, B, C, RB, Task 6 delivery workers, and every other M node are forbidden from constructing a final `RunOutcomeV1`.

`alg2_rb_paused_delivery` is `STEPLESS` with reason `READ_ONLY_DELIVERY_SINK`. Task 6 human pending-result, receipt, ACK, restore, and `alg2_rb_awaiting_*` processing remain in the separate delivery/recovery seam and do not use `AlgorithmStepResultV1.WAIT`.

### 4.2 Total classification order

The generator applies this closed order:

1. A node with profile disposition `DISABLED_BY_PROFILE` is `STEPLESS`.
2. A node in the frozen passive-contract inventory is `STEPLESS`.
3. A node in an exact Task 6 read-only, observation, or terminal sink inventory is `STEPLESS`.
4. `alg2_m_terminal` is `M_TERMINAL_ONLY`.
5. A node in the exact four-node wait inventory is `WAIT_ONLY`.
6. Any remaining executable node with at least one executable physical route or declared adapter route is `FOLLOW_ONLY`.
7. Any remaining executable node causes generation to fail with `UNCLASSIFIED_EXECUTABLE_NODE`.

The resulting generated catalog must contain exactly 1,313 authorization rows with no duplicate or missing node ID.

## 5. M-stage checkpoint proof

INTENT, A, and B use one closed proof family with stage-specific payloads. C continues to use the exact Task 7 `DurableCheckpointProof` family.

```ts
type MStageCheckpointKindV1 = "M_INTENT" | "M_CONTEXT" | "M_CANDIDATE"

type MStageCheckpointRefV1 = Readonly<{
  kind: "M_STAGE_CHECKPOINT"
  checkpointKind: MStageCheckpointKindV1
  checkpointId: ID
  checkpointHash: Hash
  proofId: ID
  proofHash: Hash
  persistenceReceiptId: ID
  persistenceReceiptHash: Hash
}>

type MStageCheckpointProofV1 = Readonly<{
  schemaVersion: 1
  checkpointKind: MStageCheckpointKindV1
  checkpointId: ID
  checkpointHash: Hash
  proofId: ID
  runId: ID
  originVariantId: MWaitOriginVariantIdV1
  originIngressId: AlgorithmEdgeId | RuntimeIngressBindingIdV1
  fences: RunEventFencesV1
  stagePayloadRef: ArtifactRefV1
  stagePayloadHash: Hash
  deadlineSnapshotRef: ArtifactRefV1
  deadlineSnapshotHash: Hash
  allowedWakeCaseIds: readonly MWaitWakeCaseIdV1[]
  issuedDurableEventId: ID
  issuedDurableSequence: number
  proofHash: Hash
}>

type MStageCheckpointPersistenceReceiptV1 = Readonly<{
  schemaVersion: 1
  state: "PERSISTED"
  receiptId: ID
  runId: ID
  checkpointId: ID
  checkpointHash: Hash
  proofId: ID
  proofHash: Hash
  durableEventId: ID
  durableSequence: number
  persistedAt: Timestamp
  receiptHash: Hash
}>
```

`RunEventFencesV1` is the already frozen complete fence bundle. It includes run epoch, immutable intent identity, cancel epoch, base document identity, context/profile identity, policy identity, branch version, lease generation, and applicable checkpoint/candidate hashes.

Checkpoint state, proof, persistence receipt, durable status/event row, and durable sequence allocation are issued in one server transaction. A `WAIT` result is invalid until the transaction commits and the receipt can be verified. Models and client code never create these records.

Issuance is idempotent for the same run, origin variant, fences, and payload hash. A different payload or fence bundle requires a new checkpoint ID and hash.

## 6. M wait contracts

Every wait contract declares checkpoint origins, resumptive wake routes, wait-preserving controls, interrupt controls, and deadline behavior. Zero or multiple matching origin/wake rows fail closed.

### 6.1 `M_INTENT_WAIT_V1`

Checkpoint-issuing origins:

| Origin variant | Ingress | Required state |
| --- | --- | --- |
| `INTENT_CLARIFICATION` | declared runtime ingress `alg2_runtime_m_intent_awaiting_clarification` from `alg2_m_intent` | `AWAITING_CLARIFICATION` with immutable intent-revision payload |
| `INTENT_PAUSE` | `alg2_e_pause_intent` | `PAUSED`, saved stage `INTENT` |

The physical graph contains no clarification edge. The runtime ingress is therefore represented explicitly in the addendum, is included in catalog hashing, and does not pretend to be one of the 3,253 physical edges.

Resumptive wake requires exact checkpoint, intent-revision, fence, and authority equality. It binds the frozen `alg2_e_resume_intent` checkpoint route and the public async-router `saved stage=INTENT` route to the same target, `alg2_m_intent`.

`STEER` enters the existing async router, increments the intent epoch/revision as frozen, invalidates the old checkpoint, and returns to `alg2_m_intent`. `CANCEL` enters the existing authoritative cancellation router. Neither is a direct `FOLLOW` result from the wait node.

### 6.2 `M_CONTEXT_WAIT_V1`

The only checkpoint-issuing origin in this profile is `alg2_e_pause_a`: `PAUSED`, saved stage `A`, with the exact context-progress artifact and full fences.

`alg2_e_context_awaiting` does not issue a wait checkpoint under `GREENFIELD_NO_CONTEXT`. It is replaced by the M-owned `NEEDS_CONTEXT` profile settlement defined in section 8.

Resume binds the exact context checkpoint and both frozen A resume representations to `alg2_m_call_a`. `CANONICAL_DEPENDENCY_CHANGED` uses the existing affected-stage-A route after validating the checkpoint fences. `STEER` and `CANCEL` use the global M control router.

### 6.3 `M_CANDIDATE_WAIT_V1`

Checkpoint-issuing origins are distinct and cannot be converted into one another:

| Origin variant | Ingress | Required state | Resumptive command |
| --- | --- | --- | --- |
| `CANDIDATE_SELECTION` | `alg2_e_candidate_awaiting` | `AWAITING_SELECTION` | `SELECT_CANDIDATE` with exact candidate/evaluation/checkpoint hashes |
| `CANDIDATE_PAUSE` | `alg2_e_pause_b` | `PAUSED`, saved stage `B` | `RESUME` with exact candidate-progress checkpoint |

Both variants bind the frozen `alg2_e_resume_b` checkpoint route and public async-router saved-stage-B route to `alg2_m_call_b`. A selection checkpoint rejects bare `RESUME`; a pause checkpoint rejects `SELECT_CANDIDATE`.

`CANONICAL_DEPENDENCY_CHANGED`, `STEER`, and `CANCEL` use their existing M routes after exact fence checks.

### 6.4 `C_DECISION_WAIT_V1`

The addendum does not restate or weaken Task 7. It joins `alg2_m_resumable_c` to the existing exact C checkpoint profiles, proof types, approval/manual/value-policy wake commands, pause route, and resume bindings. Any mismatch between the joined Task 7 oracle and the generated catalog is a generation failure.

### 6.5 Reconnect, take-over, and deadlines

For all four waits:

- `RECONNECT` observes and reprojects the existing persisted checkpoint; it creates no checkpoint or durable checkpoint event.
- `TAKE_OVER` requires an existing proof and persistence receipt. It may create an authority/activation receipt binding the previous and current run/lease fences, but it cannot create or replace the checkpoint.
- Reconnect and take-over preserve the original wait variant. They cannot turn candidate selection into a generic pause or change the checkpoint stage.
- A checkpoint cannot set, reset, or extend a run, stage, grant, approval, or authority deadline.
- The persisted deadline snapshot identifies the already authoritative deadlines and their hashes; the checkpoint adds no numeric TTL.
- A wake with expired authority or deadline is rejected. Any timeout transition is delivered through the existing typed M control path, where M remains the only possible terminal-outcome owner.
- A wait node never performs a local automatic terminal transition.

The addendum's policy name for INTENT/A/B is `INHERIT_AUTHORITY_DEADLINES_NO_LOCAL_TRANSITION`. C retains its more specific frozen Task 7 deadline and expiry rules.

## 7. Delivery/recovery separation

Task 6 delivery state is not added to `CheckpointRefV1` and is not normalized into an M lifecycle checkpoint.

For `alg2_rb_paused_delivery`, the authoritative Task 6 claim result already provides the matching wait receipt and `retryAt`. The node is a read-only projection boundary:

- accepted claim results are only `LEASE_HELD` and `NOT_READY` from their two exact physical ingress edges;
- worker write, checkpoint write, `ResumeToken`, ACK, and durable effect are forbidden;
- there is no direct graph egress;
- retry, control, timeout, and recovery arrive later as an authenticated root `DeliveryInput<"RB", RollbackRequest>` and traverse the exact Task 6 entry, claim, validation, and delivery-command routes;
- Task 6 dead-letter/recovery truth never becomes an RB-owned `RunOutcomeV1`.

The three executable RB `alg2_rb_awaiting_*` nodes are `FOLLOW_ONLY` processors after a verified root `RESTORE`. Their corresponding pending-result writers, result receipts, and ACK obligations retain the exact Task 6 contract. The addendum introduces no retry count, backoff schedule, command-age limit, or delivery deadline.

## 8. Total greenfield profile adapters

Profile adapter routes are typed, hash-bound catalog rows. They do not alter physical graph edge count. Each row names the source node, source physical edge and guard where one exists, replaced physical target, adapter target, artifact transform, and whether the physical route is suppressed.

| Adapter ID | Source and guard | Target | Required artifact effect |
| --- | --- | --- | --- |
| `alg2_profile_a_policy_allowed_to_request_evidence` | `alg2_a_input_policy_gate`, `alg2_e_a_policy_allowed`, `ALLOWED` | `alg2_a_creative_classify` | preserve permitted request-local evidence and provenance |
| `alg2_profile_a_policy_partial_to_request_evidence` | `alg2_a_input_partial_redaction`, `alg2_e_a_policy_partial_continue`, permitted typed subset | `alg2_a_creative_classify` | preserve permitted evidence plus explicit coverage gap; denied content remains absent |
| `alg2_profile_a_creative_evidence_to_no_existing_ds` | `alg2_a_creative_evidence`, `alg2_e_a_evidence_debt`, `CreativeDirection evidence` | `alg2_a_no_existing_ds` | materialize explicit no-project-context and no-existing-DS evidence |
| `alg2_profile_a_greenfield_seed_to_ready_with_gaps` | `alg2_a_greenfield_seed`, `alg2_e_a_greenfield_seed_n36`, draft-local proposals | `alg2_a_result_gaps` | materialize the complete `NoProjectContextBundleV1`; no formal mutation or promotion |
| `alg2_profile_m_needs_context_terminal` | `alg2_m_context_gate`, `alg2_e_context_awaiting`, `AWAITING_CONTEXT_INPUT` | `alg2_m_terminal` | M constructs exact public `NEEDS_CONTEXT`; Candidate Engine provider dispatch remains forbidden |

The first four rows close the request-local-evidence and `NO_EXISTING_DS -> seed -> READY_WITH_GAPS` path. The fifth is an exact profile override: `alg2_m_resumable_a` remains a valid pause checkpoint, but natural A `AWAITING_CONTEXT_INPUT` cannot enter it under this profile.

`alg2_runtime_m_intent_awaiting_clarification` is a separate runtime ingress binding rather than a greenfield profile adapter. It closes the missing clarification transition declared by the frozen INTENT checkpoint label while remaining distinguishable from a physical edge.

No adapter may retrieve project context, synthesize a complete design system, promote draft-local proposals, bypass request-local evidence policy, or dispatch a provider before the M context gate succeeds.

## 9. Runtime seam

The generated catalog is the policy boundary. Runtime code does not infer behavior from labels, ID prefixes, target disposition, or topology.

```ts
interface RuntimeAuthorizationResolverV1 {
  requireNodeAuthorization(nodeId: AlgorithmNodeId): AlgorithmNodeAuthorizationV1
  authorizeFollow(input: AuthorizeFollowInputV1): VerifiedFollowRouteV1
  freezeDeclaredWait(input: FreezeDeclaredWaitInputV1): Promise<VerifiedWaitV1>
  authorizeWake(input: AuthorizeWakeInputV1): Promise<VerifiedWakeRouteV1>
}
```

The resolver remains private to the algorithm runtime module. `DesignRunCore` retains exactly the four methods frozen in section 6.1 of the greenfield implementation design. Delivery/recovery uses its existing separate entry port and does not add a fifth lifecycle method.

Runtime behavior is fail closed:

- a handler result kind must be present in the exact node authorization;
- physical `FOLLOW` requires one matching executable edge;
- adapter `FOLLOW` requires one matching declared adapter row;
- `WAIT` requires the exact contract, origin variant, persisted proof, receipt, current fences, and deadline policy;
- wake requires one matching command/event and route binding;
- `TERMINAL` requires `alg2_m_terminal` and owner module M;
- zero or multiple matches are errors.

## 10. Named failures

At minimum, implementation exposes stable internal error codes for:

- `RUNTIME_AUTHORIZATION_ADDENDUM_HASH_MISMATCH`
- `RUNTIME_AUTHORIZATION_ROW_MISSING`
- `RUNTIME_AUTHORIZATION_ROW_DUPLICATE`
- `UNCLASSIFIED_EXECUTABLE_NODE`
- `ALGORITHM_RESULT_KIND_FORBIDDEN`
- `TERMINAL_AUTHORITY_VIOLATION`
- `WAIT_CONTRACT_MISSING`
- `WAIT_ORIGIN_NOT_FOUND`
- `WAIT_ORIGIN_AMBIGUOUS`
- `WAIT_CHECKPOINT_KIND_MISMATCH`
- `WAIT_CHECKPOINT_NOT_PERSISTED`
- `WAIT_PERSISTENCE_RECEIPT_MISMATCH`
- `WAIT_FENCE_MISMATCH`
- `WAIT_DEADLINE_POLICY_MISMATCH`
- `WAKE_COMMAND_FORBIDDEN`
- `WAKE_ROUTE_MISSING_OR_AMBIGUOUS`
- `PROFILE_ADAPTER_REQUIRED`
- `PROFILE_ADAPTER_ROUTE_MISMATCH`
- `TASK6_DELIVERY_WAIT_WRITE_FORBIDDEN`

These failures are diagnostics, not alternative `RunOutcomeV1` variants.

## 11. Verification requirements

The implementation plan must add red-green tests proving:

1. The original strict freeze still reports six documents, 1,313 nodes, 3,253 edges, and 514 passing validator tests.
2. The addendum verifier rejects any source hash, schema, profile, algorithm version, or expected authorization-version mismatch.
3. Generated JSON and TypeScript contain exactly 1,313 authorization rows in physical node order and are byte-stable after regeneration.
4. Exactly four rows are `WAIT_ONLY`; exactly one row is `M_TERMINAL_ONLY` and names M.
5. `WAIT` from every ordinary M/A/B/C/RB node is rejected. `TERMINAL` from A/B/C/RB or an M node other than `alg2_m_terminal` is rejected.
6. Every INTENT/A/B wait origin and wake route matches exactly once. Reconnect and take-over cannot create a checkpoint or change its origin variant.
7. B selection rejects `RESUME`; B pause rejects `SELECT_CANDIDATE`.
8. INTENT clarification uses the declared runtime ingress and cannot masquerade as a physical edge.
9. The C join is identical to the existing Task 7 checkpoint and resume oracle.
10. `alg2_rb_paused_delivery` cannot return `WAIT` or `FOLLOW`, write, ACK, own a resume token, or transition directly to a middle node.
11. Task 6 restored RB processing still requires root `RESTORE`, exact checkpoint/target hashes, and the frozen control-context action contract.
12. All five greenfield profile adapter rows are required, unique, guard-exact, and hash-bound. Removing, duplicating, retargeting, or reordering one fails generation.
13. `AWAITING_CONTEXT_INPUT` under the profile reaches M-owned `NEEDS_CONTEXT` without B/provider dispatch.
14. The greenfield path preserves permitted request evidence, coverage gaps, explicit `NO_EXISTING_DS`, draft-local bootstrap semantics, and `READY_WITH_GAPS`.
15. Mutation tests cover every result kind, privileged node ID, origin, ingress, guard, wake command, route, fence, receipt, deadline-policy discriminator, adapter row, and addendum hash.
16. Plan 42 catalog checks, design-agent coverage, typecheck, lint, formatting, and diff checks remain green after each affected checkpoint.

## 12. Plan integration and ownership

This addendum unblocks only the stopped Plan 42 C3 authorization slice and its downstream C4/C5 work.

- The integrator retains exclusive ownership of the addendum, shared contracts, generator, generated catalog/coverage, `frontier-run/v2`, compose/router, and final gitlink.
- C3 first adds the frozen addendum verifier and complete generated authorization/profile-adapter materialization.
- C4 then implements the runtime resolver and exact result/wait/wake enforcement against generated data.
- C5 validates coverage registrations and rejects any implementation/catalog drift.
- Plans 43–45 continue in their previously approved order after C5.

No implementation may weaken the addendum, update its hash to hide a failing test, infer a missing route, restore legacy `frontierDraft`/`commit` behavior, or introduce a client-side canonical writer.

## 13. Explicit non-goals

This addendum does not:

- change the original dossier, graph, manifest, node catalog, six hashes, or 514-test validator;
- add project context/RAG, long-term Memory, or design-code bridges to the active profile;
- redefine C checkpoints or Task 6 delivery protocols;
- add numeric timeout, retry, retention, or backoff policy;
- add a fifth `DesignRunCore` method;
- permit A, B, C, RB, delivery workers, or the model to emit a final `RunOutcomeV1`;
- permit the model or client to mutate `LocalScene` or `WorkspaceDoc`;
- alter the single server-side atomic canonical `WorkspaceDoc` transaction.

There are no remaining design placeholders in this addendum. Any implementation conflict with these decisions is a new frozen-contract conflict and must stop only the dependent slice with concrete evidence.
