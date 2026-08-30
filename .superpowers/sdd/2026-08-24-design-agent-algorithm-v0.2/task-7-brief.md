# Task 7 brief — typed contracts, invariants, observability, and terminal legend

Status: implementation-ready after independent content, validator-design, and
adversarial clean-context audits. This task closes the six intentionally missing
passive contract nodes, adds three separately readable cross-cutting contracts,
and fixes one type-label contradiction. It adds no executable arrow, but its
immutable boundary descriptors mechanically bind egress and write-adapter policy
to the existing executable gates.

## Scope and ownership

The writer owns only:

- `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw`;
- `docs/research/design-frontier/algorithm-v0.2-graph-manifest.json`;
- new Task 7 validator/oracle/test modules named
  `validate-algorithm-v0.2.task7*.mjs`;
- the minimal imports/exports/hooks and Task 6 baseline-normalisation changes
  required to run Task 7;
- this task's report.

Do not edit unrelated repository files. Other agents and the user have changes in
the worktree; never revert them. Do not use `git add`, `git clean`, `git reset`,
`git checkout`, or commit.

Use test-first work: introduce the literal Task 7 oracle and failing contract
tests, prove RED against the current scene, then implement the manifest and scene.

## Normative precedence

1. Approved v0.2 specification and this brief.
2. The already approved executable Task 1–6 graph.
3. Research algorithms 35–37 only where they do not conflict with v0.2.

Historical unions that mix resumable statuses with terminal outcomes are not
canonical. `T-AWAITING-*` strings may be diagnostic codes only.

## Closed scene delta

Append exactly these 18 elements, in this exact order, after the existing 9,120
elements:

1. `alg2_contract_run`
2. `alg2_contract_run-label`
3. `alg2_contract_context`
4. `alg2_contract_context-label`
5. `alg2_contract_candidate`
6. `alg2_contract_candidate-label`
7. `alg2_contract_patch`
8. `alg2_contract_patch-label`
9. `alg2_contract_evaluation`
10. `alg2_contract_evaluation-label`
11. `alg2_contract_commit`
12. `alg2_contract_commit-label`
13. `alg2_contract_saga`
14. `alg2_contract_saga-label`
15. `alg2_invariants`
16. `alg2_invariants-label`
17. `alg2_observability`
18. `alg2_observability-label`

Add no arrow, header, auxiliary shape, or other element. Each rectangle has only
its own text label in `boundElements`; each label has the reciprocal exact
`containerId`. None may have an incoming or outgoing graph edge. Keep the
existing legend card `alg2_run_status_contract` byte-identical.

The two approved in-place semantic corrections are:

```text
alg2_m_out_bridge-label

RunOutcomeProjection.BRIDGE_PARTIAL
from verified Task 6 resource truth
```

Both `text` and `originalText` must equal that literal. The old
`DecisionResult.BRIDGE_PARTIAL` spelling is forbidden because C's
`DecisionResult` has exactly eight members and excludes `BRIDGE_PARTIAL`.

```text
alg2_run_outcome_contract-label

Carries derivedCanonicalVersionChanged computed from CanonicalVersionTruth;
boolean is not authoritative; result/candidate IDs;
```

This replaces only the old `Carries canonicalVersionChanged; result/candidate
IDs;` fragment; all other text in that card is unchanged. No other existing
Task 1–6 element may change.

## Geometry and style

Use two columns and three rows:

| ID | x | y | width | height | stroke/text |
|---|---:|---:|---:|---:|---|
| `alg2_contract_run` | 14480 | 79200 | 5400 | 2440 | `#0c8599` |
| `alg2_contract_context` | 20120 | 79200 | 5400 | 2440 | `#2b8a3e` |
| `alg2_contract_candidate` | 14480 | 81960 | 5400 | 2440 | `#7048e8` |
| `alg2_contract_patch` | 20120 | 81960 | 5400 | 2440 | `#1971c2` |
| `alg2_contract_evaluation` | 14480 | 84720 | 5400 | 2440 | `#e8590c` |
| `alg2_contract_commit` | 20120 | 84720 | 5400 | 2440 | `#d9480f` |
| `alg2_contract_saga` | 14480 | 87480 | 5400 | 2440 | `#5f3dc4` |
| `alg2_invariants` | 20120 | 87480 | 5400 | 2440 | `#e03131` |
| `alg2_observability` | 14480 | 90240 | 11040 | 2440 | `#495057` |

Rectangles: `type=rectangle`, white background, solid fill/stroke, stroke width
2, opacity 100, roughness 0, roundness `{type:3}`. Labels: `x=box.x+10`,
`y=box.y+170`, width `box.width-20`, height 2100, centred horizontally and vertically,
`fontFamily=3`, `fontSize=14`, `lineHeight=1.25`, `roughness=0`, and
`text===originalText`.

The physical oracle is closed, not just visual: every new element has
`angle=0`, `isDeleted=false`, `frameId=null`, `groupIds=[]`, `link=null`,
`locked=false`, and exact z-order. Use literal indexes `t70000001` through
`t70000018` in the suffix order above. Rectangles have exactly one
`boundElements` member (their label); labels have `boundElements=null` and the
exact reciprocal `containerId`. Seeds, version fields and version nonces are
literal oracle data in the isolated artifact. No unlisted property may be used to
hide a second binding, group, frame, link, deletion or z-order change.

Resize only `alg2_zone_contracts.height` from 60,560 to 74,720. Its other
properties stay unchanged. The new zone bottom is 93,020 and leaves 340 px below
the boxes.

Expected scene: 9,138 elements = 1,313 shapes (530 rectangles, 16 ellipses,
767 diamonds), 3,253 arrows, and 4,572 texts. Graph report: 1,313 nodes and
3,253 edges.

## Card semantics

The labels are concise human-readable projections. The manifest and independent
oracle carry the exact machine contract. The labels must nevertheless name every
type, closed union, safety boundary, and semantic exclusion listed below.

Use these exact label literals (`text===originalText`):

```text
alg2_contract_run-label
RUN / EVENT CONTRACT
RunState: principal + grant/hash/expiry/revocation · ACTIVE RunStatus | TERMINAL outcome
run/revision/sequence/hash · runEpoch/cancelEpoch · base/dependencies/policy
branches/checkpoint · cost ledger · durable sequence/ACK · exactly-one terminal ref
EventHeader: event/run/sequence/durable/time + exact revision/cancel/base/policy fences
server-monotonic sequence · heartbeat ephemeral · terminal durable
CheckpointIssueRequest + CheckpointIssueAuthority → atomic issue+persist → DurableCheckpointProof + CheckpointPersistenceReceipt; same request replay=idempotent; changed request=CONFLICT; non-monotonic/non-causal=reject
Run acceptance starts synchronous local UI paint ≤1000ms independent of tool/model/persistence; async persistence is coalesced/backpressured and cannot stop paint
InteractionProfile adapts autonomy · computePriority · diversity · explanationDepth · approvalRiskTolerance with preference/inference provenance; never relaxes safety/value/high-impact approval

alg2_contract_context-label
CONTEXT CONTRACT
EvidenceBackedRecord<T>: value · DECLARED|OBSERVED|INFERRED|PROPOSED
CURRENT|STALE|CONFLICTING|REDACTED|UNKNOWN · source/version · authority/freshness/scope
dependencies · lineage · evidence/counterexamples · confidence?
ContextResult: READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED
DS: TRUSTWORTHY_DS | LATENT_ONLY | NO_EXISTING_DS
CreativeContext: scoped references/negative scope · licence/purpose/doNotCopy/transform
4 preference modalities · consistency≠quality/debt · pre-reference direction

alg2_contract_candidate-label
GENERATION / CANDIDATE CONTRACT
GenerationJob binds run/revision/cancel/base/branch + plan/context/allowed operations
EgressDecision: ALLOWED | LOCAL_ONLY | AWAITING_EXPANSION_APPROVAL | DENIED | ABSTAINED
remote dispatch requires current EgressBundle hash + ModelDispatchPermit; critical omissions=[]
Frame: BEGIN|DELTA|COMPLETE|ERROR; fence CURRENT|DUPLICATE|STALE|GAP|MALFORMED|OVERSIZE
partial/malformed never mutates · typed JSON outer envelope · DSL only in InsertSubtree
CandidateSet: CANDIDATES | AWAITING_SELECTION | PARTIAL_VALID | CONFLICT | ABSTAINED | FAILED
immutable hashes/sets/provenance/cost/recovery · no approval/commit authority

alg2_contract_patch-label
DESIGN AST / PATCH CONTRACT
DesignAST: typed node/props/bindings/layout/responsive/state · stable/temp IDs · source spans
no JS/eval/runtime code/arbitrary CSS/query-by-name apply
ApplyDesignPatchArgs binds schema + all run/revision/cancel/branch/base fences + idempotency
PatchSet primitives: TEST | ADD_ENTITY | REMOVE_ENTITY | SET_PROPERTY | MOVE_ENTITY
BIND_REFERENCE | UNBIND_REFERENCE
dependency groups · read/write/touched · preconditions · preserve invariants
inverse/ReversibilityContract · provenance · immutable hash · draft-only atomic batch

alg2_contract_evaluation-label
VALIDATION / APPROVAL CONTRACT
ValidatorResult: PASS | FAIL | SKIPPED | UNKNOWN | ERROR + applicability/evidence/version/hashes
ValidationBarrier: exact 13 required checks; every required terminal result before release
FAIL/SKIPPED/UNKNOWN/ERROR/TIMEOUT/MISSING never becomes PASS
EvaluationVector: named constructs · hard failures · regressions · unknowns · review · uncertainty
NO overallScore · NO scalar compensation
ApprovalBinding: exact transaction/patch/preview/diff/vector/dependency/readset/policy/grant/
revision/destination/reversibility hashes + scope/authority/expiry

alg2_contract_commit-label
TRANSACTION / RESULT / OUTCOME CONTRACT
CommitTransaction immutable: base + patch + validation + evaluation + approval binding
read/touched/dependency/policy/grant/intent hashes · idempotency · transactionHash
CommitPermit binds exact transactionHash + authorisationBindingHash
CanonicalVersionTruth: CHANGED(receipt) | UNCHANGED(lookup) | UNKNOWN(reconciliation)
DecisionResult: exact 8 C outcomes; BRIDGE_PARTIAL impossible
RunOutcome: exact 11 M-owned terminal codes; resource truth preserved
persisted COMMITTED remains authoritative · alg2_m_terminal emits exactly once
CM090 atomically reserves nonce + persists acquisition/CommitPermit; CM100 requires authoritative NonceConsumptionReceipt for same permit/hash/nonce; one winner, exact replay same receipt, mismatch conflict

alg2_contract_saga-label
OUTBOX / SAGA CONTRACT
SagaContract: machine · source outbox · command/step · bounded attempt/deadline
stable idempotency/effect identity · delivery/lease epoch · resource states · receipts/recovery
ResourceState: KNOWN_COMMITTED | KNOWN_NOT_COMMITTED | UNKNOWN
Task6 output: FINAL | NONTERMINAL | DELIVERY_ADMIN; MM forbids NONTERMINAL
per-resource atomicity only · UNKNOWN→authoritative lookup · never blind write
frozen result/pending/admin truth remain disjoint · no saga emits M RunOutcome

alg2_invariants-label
GLOBAL INVARIANTS
I01 sole canonical writer · I02 no partial-frame mutation · I03 no stale/cancelled/unapproved commit
I04 no authority from content · I05 no identity laundering · I06 no scalar compensation
I07 no provenance-free durable memory · I08 no destructive rollback
I09 no fake cross-system atomicity · I10 no hidden roundtrip loss
I11 no partial canonical commit · I12 native fenced control incl reconnect/dependency change
I13 no fake automated full-quality pass · I14 no aesthetic auto-approval
I15 no approval TOCTOU · I16 render/preview/heartbeat is not state

alg2_observability-label
OBSERVABILITY / SECURITY CONTRACT
Trace: run · revision · branch · work unit · frame · patch · validator · approval · transaction · saga
Required metrics: heartbeat gap · checkpoint cadence · late quarantine · cancel-to-stop · cost truth
retry/exhaustion · validation coverage · conflict/rebase · ambiguous commit · outbox · stale approval · bridge partial
Extensions: provider TTFT/tool validity · request→checkpoint · commit latency · steer→fence
telemetry classification monotonic · no raw prompt/content/reasoning/secret/PII/reference bytes
Tripwire: COMPILER_INTEGRITY | PROTECTED_SCOPE | IDENTITY_LAUNDERING | COMMIT_INVARIANT
CLOSED writes only after fences · OPEN/HALF_OPEN deny domain writes; lookup/reconcile/audit/read allowed
```

### `alg2_contract_run`

Include `RunState`, `EventHeader` and `InteractionProfile`.

`RunState` exact fields:

```text
runId, requestId, tenantId, projectId, principalId,
grantId, grantHash, grantExpiresAt, grantRevocationVersion,
lifecycle(ACTIVE{status:RunStatus}|TERMINAL{terminalOutcomeId}),
runEpoch, cancelEpoch,
intentRevisionId, intentRevisionSequence, intentRevisionHash,
baseVersionId, dependencySnapshotHash, policyBundleVersion,
activeBranchIds, lastStableCheckpointId?, lastStableCheckpointProofRef?,
latestDurableSequence, latestAckedDurableSequence,
costLedgerId, createdAt, updatedAt, stateHash
```

`EventHeader` exact fields:

```text
eventId, runId, sequence, durable, emittedAt,
runEpoch, intentRevisionId, intentRevisionSequence, intentRevisionHash,
cancelEpoch, baseVersionId, branchId?, checkpointId?, causalEventIds,
policyBundleVersion
```

`sequence` is server-authoritative and monotonic. Heartbeat/presence is ephemeral
and never advances durable ACK. Terminal emission is durable and exactly once.

Presence begins when the run is accepted, before entering B or waiting for any
tool/model call. The public scheduler exposes `startAtRunAcceptance()` and has two
independent effects. A synchronous local `paint` occurs on every armed interval,
which is an integer in `1..1000ms`; `paint` exceptions are isolated and the next
tick is already scheduled. A separate asynchronous `persist` has at most one
in-flight call plus one latest coalesced buffered tick. A synchronous throw,
rejection or unresolved persistence may delay only persistence: it cannot delay,
skip or stop local paint. Presence never advances durable sequence or ACK.

`InteractionProfile` is one adaptive continuum, not two hard novice/pro personas.
Its exact fields are:

```text
profileId, runId,
autonomy, computePriority, diversity, explanationDepth,
approvalRiskTolerance, updateBoundary,
safetyPolicyHash, valuePolicyHash, highImpactApprovalPolicyHash,
profileHash
```

Each of the five axis fields is independently the exact record
`{value,source,provenanceRefs,confidencePpm}`. `source` is exactly
`EXPLICIT_PREFERENCE|TASK_INFERENCE`; provenance is a nonempty unique ordered
tuple and `confidencePpm` is an integer in `0..1_000_000`. Axis values are closed:

```text
autonomy: GUIDED | COLLABORATIVE | AUTONOMOUS
computePriority: LATENCY | BALANCED | QUALITY
diversity: FOCUSED | BALANCED | EXPLORATORY
explanationDepth: MINIMAL | STANDARD | DEEP
approvalRiskTolerance: CONSERVATIVE | BALANCED | PERMISSIVE
```

`updateBoundary` is exactly
`{intentRevisionId,intentRevisionSequence,effectiveFromEventId,effectiveFromDurableSequence}`.
The complete profile hash binds the ordered preimage. An update is valid only at
an authoritative verified boundary and while all three policy hashes equal the
current safety, value and high-impact approval policies. No axis setting,
including `approvalRiskTolerance=PERMISSIVE`, can weaken or bypass those policies.

`lastStableCheckpointId` alone grants no resume authority. When a run can resume
inside C, `lastStableCheckpointProofRef` resolves to this exact closed record.
There are no optional, alias or additional fields:

```text
DurableCheckpointProof common fields:
proofId, checkpointId, checkpointHash, checkpointKind,
sourceCheckpointEdgeId, allowedResumeRouteIds,
runId, checkpointRunEpoch, dominanceEpoch, dominanceFenceHash,
intentRevisionId, intentRevisionSequence, intentRevisionHash, cancelEpoch,
grantId, grantHash, grantRevocationVersion, grantExpiresAt,
stage:"C", status:RunStatus,
candidateId, candidateHash, patchSetId, patchSetHash,
baseVersionId, baseContentHash,
contextBundleId, contextHash,
policyBundleVersion, policyBundleHash,
dependencySnapshotId, dependencySnapshotHash,
readSetId, readSetHash,
checkpointDurableEventId, checkpointDurableSequence,
certifiedNodeReceipts, proofHash
```

`DominanceFence` is the exact stable state bound by every C dominator receipt:

```text
fenceId, dominanceEpoch, runId,
intentRevisionId, intentRevisionSequence, intentRevisionHash, cancelEpoch,
candidateId, candidateHash, patchSetId, patchSetHash,
baseVersionId, baseContentHash, contextBundleId, contextHash,
policyBundleVersion, policyBundleHash,
dependencySnapshotId, dependencySnapshotHash,
readSetId, readSetHash, fenceHash
```

`fenceHash` covers the exact ordered preimage excluding only itself.
`dominanceEpoch` is reset and all prior dominator credit is discarded on rebase,
repair-child selection, approval-limit change, dependency change, patch/base/
context/policy/read-set change or transaction replacement. Initial creation of
an approval binding does not mutate the already-frozen fence inputs.

`NodeReceipt` is a closed two-variant causal-chain record. Common exact fields:

```text
receiptId, nodeId, runId, runEpoch, attemptId, dominanceEpoch,
dominanceFenceHash, ordinal, ingressEdgeIds, successEdgeId, successGuard,
completedDurableEventId, completedDurableSequence,
attemptRootHash, chainKind, receiptHash
```

`ROOT` requires `ordinal=0` and has exactly the common fields. `SUCCESSOR`
requires `ordinal>0` and adds exactly `predecessorReceiptHash`. Each hash covers
the complete ordered receipt preimage excluding only `receiptHash`; successor
hashes bind their predecessor. Ordinals increase without gaps; durable sequences
are strictly increasing but may contain unrelated intervening events. A receipt is valid only after its
declared success edge/guard was durably observed. Merely visiting a node creates
no receipt and no dominance credit.

`CheckpointIssueRequest` is an exact closed record:

```text
requestId, checkpointKind, sourceCheckpointEdgeId,
runId, checkpointRunEpoch, dominanceEpoch, dominanceFenceHash,
intentRevisionId, intentRevisionSequence, intentRevisionHash,
cancelEpoch, status,
candidateId, candidateHash, patchSetId, patchSetHash,
baseVersionId, baseContentHash, contextBundleId, contextHash,
policyBundleVersion, policyBundleHash,
dependencySnapshotId, dependencySnapshotHash, readSetId, readSetHash,
certifiedNodeReceipts, requestHash
```

Its closed `C_RESTART|C_MANUAL_REVIEW|C_VALUE_POLICY|C_APPROVAL` variants
fix `sourceCheckpointEdgeId`, status and exact receipt tuple to the corresponding
profile below. `requestHash` covers the exact ordered preimage except itself.

`CheckpointIssueAuthority` is this exact closed public record:

```text
proofId, checkpointId, checkpointHash, grantId, grantHash,
grantRevocationVersion, grantExpiresAt, checkpointDurableEventId,
checkpointDurableSequence, issuedAt
```

The authority is accepted only through an authoritative grant/issuance verifier.
It binds the exact request/proof transition; the grant is current, unrevoked and
unexpired; and its durable event/sequence is monotonic and causally after every
certified node receipt. Issuance and persistence are one atomic operation.
For one `requestId`, exact request+authority replay returns the same proof and
receipt; a changed replay is `CONFLICT`. A reused `checkpointId` with different
content conflicts. Run, dominance, intent and cancel epochs never regress.

`CheckpointPersistenceReceipt` is this exact closed public record:

```text
receiptId, requestId, requestHash, proofId, proofHash, runId,
checkpointRunEpoch, checkpointId, checkpointHash, checkpointDurableEventId,
checkpointDurableSequence, issuedAt, state=PERSISTED, receiptHash
```

`receiptHash` covers the exact ordered preimage excluding itself. Only the
authoritative checkpoint store instance that atomically persisted the matching
request and proof may attest the receipt. Resume consumes only that store-owned
proof/receipt identity, never a merely well-shaped caller reconstruction.

`CheckpointAccessRequest` is an exact closed record used by reconnect/take-over;
it locates and validates a proof but grants no node, grant, approval or write
credit:

```text
requestId, controlKind(RECONNECT|TAKE_OVER), runId,
expectedCheckpointId, expectedCheckpointHash, expectedCheckpointRunEpoch,
requestedIntentRevisionId, requestedIntentRevisionSequence,
requestedIntentRevisionHash, requestedCancelEpoch,
principalId, grantId, grantHash, requestedAt, requestHash
```

`CheckpointObservationReceipt.RECONNECT` is exact and grants no authority or
dominator credit:

```text
receiptId, proofHash, runId, observedRunEpoch,
intentRevisionId, intentRevisionSequence, intentRevisionHash, cancelEpoch,
checkpointId, lastAckedDurableSequence, replayFromSequence,
replayThroughSequence, stateHash, predecessorControlReceiptHash,
observedDurableEventId, observedDurableSequence, receiptHash
```

Reconnect requires `observedRunEpoch=current stored runEpoch`, keeps the epoch
and fence unchanged, replays only durable events after the ACK, and stops at the
checkpoint. It cannot cross a C resume edge by itself.

`ResumeActivationReceipt` is a closed two-variant record produced only after the
checkpoint proof and live control authority validate. Common exact fields:

```text
receiptId, proofHash, runId, controlKind(RESUME|TAKE_OVER),
activationOrdinal, predecessorRunEpoch, resumedRunEpoch,
intentRevisionId, intentRevisionSequence, intentRevisionHash, cancelEpoch,
predecessorControlReceiptHash,
activatedDurableEventId, activatedDurableSequence, receiptHash
```

`FIRST_ACTIVATION` has exactly those fields, requires `activationOrdinal=0` and
`predecessorRunEpoch=checkpointRunEpoch`. `SUCCESSOR_ACTIVATION` adds exactly
`priorActivationReceiptHash`, increments the prior activation ordinal, and
requires `predecessorRunEpoch=prior.resumedRunEpoch`. Both atomically require the
current stored epoch to equal the predecessor and set
`resumedRunEpoch=predecessorRunEpoch+1`. TAKE_OVER rotates ownership, run epoch
and the live ownership/lease fence; it does not mutate `DominanceFence` when all
of its stable inputs remain byte-identical, and otherwise resets
`dominanceEpoch`. TAKE_OVER stops at the checkpoint and does not itself resume C execution. RESUME is the
only final activation that may cross a C resume edge.

Observation and activation receipts form one causal control chain through
`predecessorControlReceiptHash`, beginning at `checkpointProof.proofHash`, with
strictly increasing durable sequence. Every activation revalidates principal,
grant/revocation/expiry, cancel, intent and checkpoint hashes.

`ResumeRouteBinding` is the exact closed five-row union. A checkpoint proof is
minted before a future resume route is chosen, so routing never appears as a
future claim inside the proof itself:

```text
C_RESTART_GENERIC | C_RESTART | alg2_e_resume_c |
  "RESUME(decision checkpoint)" | alg2_m_call_c
C_RESTART_ASYNC | C_RESTART | alg2_e_async_resume_c |
  "saved stage=C" | alg2_m_call_c
C_VALUE_POLICY | C_VALUE_POLICY | alg2_e_c_resume_value_policy |
  RESUME_VALUE_POLICY | alg2_c_value_policy
C_MANUAL_REVIEW | C_MANUAL_REVIEW | alg2_e_c_resume_manual_review |
  RESUME_MANUAL_REVIEW | alg2_c_manual_resume_command
C_APPROVAL | C_APPROVAL | alg2_e_c_resume_approval |
  RESUME_APPROVAL | alg2_c_approval_command
```

Each row is the exact record
`{routeId,checkpointKind,resumeEdgeId,resumeGuard,resumeTargetNodeId}`.

`VerifiedResumeEnvelope` is exact:

```text
checkpointProof, resumeRouteBinding, orderedControlReceipts, envelopeHash
```

It requires a nonempty causally linked `orderedControlReceipts` tuple whose final
member is `ResumeActivationReceipt(controlKind=RESUME)`, whose final resumed
epoch equals the current stored epoch, and whose proof/profile edge/guard/target
matches the exact `resumeRouteBinding` below and whose route ID is allowed by the
checkpoint proof. A pre-resume proof, RECONNECT alone or TAKE_OVER
alone cannot cross any C resume edge. Required traces include RESUME,
RECONNECT→RESUME, TAKE_OVER→RESUME and TAKE_OVER→RECONNECT→RESUME.
Every tuple member is recursively checked against exactly one closed public
`CheckpointObservationReceipt` or `ResumeActivationReceipt` schema before its
hash or authority is credited. Unknown keys, empty IDs/event IDs, non-digest
hashes, another run/epoch/intent/cancel fence, a broken predecessor, noncausal
sequence or a non-current final epoch fail closed. Rehashing a receipt with an
`undeclaredAuthorityCredit` field grants no authority. Only after all nested
records pass is `envelopeHash` verified over the exact ordered envelope preimage.

`VerifiedExecutionReceiptSet` is the only current-attempt dominator source and
is a closed union:

```text
FRESH_ATTEMPT {
  kind, runId, currentRunEpoch, dominanceEpoch, currentAttemptId,
  dominanceFenceHash, attemptRootHash,
  orderedNodeReceipts, receiptSetHash
}
RESUMED_ATTEMPT {
  kind, runId, currentRunEpoch, dominanceEpoch, currentAttemptId,
  dominanceFenceHash, attemptRootHash,
  checkpointProofHash, verifiedResumeEnvelopeHash,
  orderedNodeReceipts, receiptSetHash
}
```

Every current-attempt receipt binds the exact attempt/root/current epoch/
dominance epoch/fence hash. Checkpoint receipts instead bind the checkpoint
attempt and epoch carried in the proof. Every member is verified; splice,
duplicate, out-of-order, wrong-ingress/success-guard, wrong-fence and unrecognised
node receipts fail closed.

`CCommitDominator` is the exact ordered 13-member union:

```text
alg2_c_preflight
alg2_c_validation_barrier
alg2_c_coverage
alg2_c_ev030
alg2_c_eligibility
alg2_c_selection_binding
alg2_c_preview_command
alg2_c_ap_gate
alg2_c_cm020
alg2_c_cm040
alg2_c_cm000
alg2_c_cm030
alg2_c_cm090
```

`CCommitDominatorReceiptDescriptor` is the exact ordered 13-row closed oracle.
Every row has `{nodeId,ingressMode,ingressEdgeIds,allowedSuccessEdges}` and no
other keys; every success pair is `[edgeId,guard]`. `ALL` requires the complete
ordered ingress tuple; `ONE_OF` requires exactly one member:

```text
alg2_c_preflight | ONE_OF |
  [alg2_e_c_entry_preflight] |
  [[alg2_e_c_preflight_current,CURRENT]]
alg2_c_validation_barrier | ALL |
  [alg2_e_c_validator_01_barrier,alg2_e_c_validator_02_barrier,
   alg2_e_c_validator_03_barrier,alg2_e_c_validator_04_barrier,
   alg2_e_c_validator_05_barrier,alg2_e_c_validator_06_barrier,
   alg2_e_c_validator_07_barrier,alg2_e_c_validator_08_barrier,
   alg2_e_c_validator_09_barrier,alg2_e_c_validator_10_barrier,
   alg2_e_c_validator_11_barrier,alg2_e_c_validator_12_barrier,
   alg2_e_c_validator_13_barrier] |
  [[alg2_e_c_barrier_coverage,"all 13 required invocation IDs terminal"]]
alg2_c_coverage | ONE_OF |
  [alg2_e_c_barrier_coverage] |
  [[alg2_e_c_coverage_complete,COMPLETE]]
alg2_c_ev030 | ONE_OF |
  [alg2_e_c_review_binding_valid] |
  [[alg2_e_c_hard_gate_pass,PASS]]
alg2_c_eligibility | ONE_OF |
  [alg2_e_c_post_normal,alg2_e_c_compare_strict] |
  [[alg2_e_c_eligibility_cardinality,
    "all hard/manual/scope/frozen-hash gates satisfied"]]
alg2_c_selection_binding | ONE_OF |
  [alg2_e_c_cardinality_one,alg2_e_c_pairwise_selected,
   alg2_e_c_value_select,alg2_e_c_pareto_one] |
  [[alg2_e_c_selection_preview,"exact selection binding current"]]
alg2_c_preview_command | ONE_OF |
  [alg2_e_c_preview_payload_command] |
  [[alg2_e_c_preview_all,ACCEPT_ALL]]
alg2_c_ap_gate | ONE_OF |
  [alg2_e_c_approval_not_required,alg2_e_c_approval_command_approve] |
  [[alg2_e_c_ap_gate_current,CURRENT_VALID]]
alg2_c_cm020 | ONE_OF |
  [alg2_e_c_ap_gate_current,alg2_e_c_cas_retry] |
  [[alg2_e_c_heads_concurrency,
    "authoritative heads reloaded immediately before preparation"]]
alg2_c_cm040 | ONE_OF |
  [alg2_e_c_heads_concurrency] |
  [[alg2_e_c_concurrency_unchanged,UNCHANGED],
   [alg2_e_c_concurrency_nonnormative,NONNORMATIVE_ALLOWED]]
alg2_c_cm000 | ONE_OF |
  [alg2_e_c_concurrency_unchanged,alg2_e_c_concurrency_nonnormative] |
  [[alg2_e_c_idempotency_miss,MISS]]
alg2_c_cm030 | ONE_OF |
  [alg2_e_c_idempotency_miss] |
  [[alg2_e_c_fence_current,CURRENT]]
alg2_c_cm090 | ONE_OF |
  [alg2_e_c_fence_current,alg2_e_c_permit_lookup_acquired,
   alg2_e_c_persist_retry] |
  [[alg2_e_c_permit_acquired,PERMIT_ACQUIRED]]
```

`CCommitDominanceProof` is a closed union whose common exact fields are:

```text
proofId, kind(FRESH|RESUMED), runId, currentRunEpoch,
dominanceEpoch, currentAttemptId, dominanceFenceHash,
verifiedExecutionReceiptSetHash,
orderedDominatorReceipts, approvalBindingId, approvalBindingHash,
transactionId, transactionHash, permitId, permitHash, proofHash
```

`FRESH` has exactly the common fields. `RESUMED` additionally requires exactly
`checkpointProofHash,verifiedResumeEnvelopeHash`. `orderedDominatorReceipts` is
the exact 13-member order above; a resumed prefix must be byte-identical to the
verified checkpoint tuple and the suffix must be the verified current-attempt
causal chain. All 13 bind one current `DominanceFence`; current receipts use the
current run epoch while checkpoint receipts use the proof epoch. `proofHash`
covers the complete ordered preimage except itself. `alg2_c_cm100` accepts only
this proof plus the same exact acquired `CommitPermit`; a set of node IDs, a
reachability witness or 13 unrelated receipts is insufficient.

`DurableCheckpointProof` is a closed four-variant union; the discriminant fixes
only facts known when the checkpoint is issued and the exact ordered receipt
tuple. Future route choice is separately bound by `ResumeRouteBinding`:

```text
C_RESTART:
  checkpointKind=C_RESTART, sourceCheckpointEdgeId=alg2_e_pause_c,
  allowedResumeRouteIds=[C_RESTART_GENERIC,C_RESTART_ASYNC], status=PAUSED,
  certifiedNodeReceipts=[]
C_MANUAL_REVIEW:
  checkpointKind=C_MANUAL_REVIEW,
  sourceCheckpointEdgeId=alg2_e_c_manual_checkpoint,
  allowedResumeRouteIds=[C_MANUAL_REVIEW],
  status=AWAITING_MANUAL_REVIEW,
  certifiedNodeReceipts=[alg2_c_preflight,alg2_c_validation_barrier,alg2_c_coverage]
C_VALUE_POLICY:
  checkpointKind=C_VALUE_POLICY,
  sourceCheckpointEdgeId=alg2_e_c_value_request_checkpoint,
  allowedResumeRouteIds=[C_VALUE_POLICY],
  status=AWAITING_SELECTION,
  certifiedNodeReceipts=[alg2_c_preflight,alg2_c_validation_barrier,alg2_c_coverage,
    alg2_c_ev030,alg2_c_eligibility]
C_APPROVAL:
  checkpointKind=C_APPROVAL, sourceCheckpointEdgeId=alg2_e_c_approval_wait,
  allowedResumeRouteIds=[C_APPROVAL], status=AWAITING_APPROVAL,
  certifiedNodeReceipts=[alg2_c_preflight,alg2_c_validation_barrier,alg2_c_coverage,
    alg2_c_ev030,alg2_c_eligibility,alg2_c_selection_binding,
    alg2_c_preview_command]
```

Each tuple item is the full `NodeReceipt`, with `nodeId` fixed by its tuple
position. Missing, extra, reordered, duplicated or future-node receipts fail.
Every checkpoint receipt must bind the same run/checkpoint epoch/intent revision/
cancel epoch as the proof and satisfy
`completedDurableSequence < checkpointDurableSequence`.
`proofHash` covers the complete ordered proof preimage excluding only itself.

Resume verifies the complete predecessor canonical fence, issuer edge, status,
every ID+hash pair, durable event/sequence and every receipt, then verifies the
separately selected exact route and requires the atomic activation chain.
The proof restores only the exact verified receipt tuple; it never restores
grant, approval, permit or write authority, which are checked live. For the
current attempt, node credit also comes only from verified `NodeReceipt`s bound
to the same canonical fence. Raw `visitedNodes`, topology, tokens, IDs, snapshots,
renders or caller assertions grant zero dominator credit. `alg2_c_cm100` requires
the exact `CCommitDominanceProof` above, with the checkpoint/current receipt
chains covering all 13 `CCommitDominator` members in order. Resume is never a
fresh root.

### `alg2_contract_context`

`EvidenceBackedRecord<T>` exact fields:

```text
recordId, value,
modality: DECLARED|OBSERVED|INFERRED|PROPOSED,
status: CURRENT|STALE|CONFLICTING|REDACTED|UNKNOWN,
sourceRef, sourceVersion, authority, freshness, applicableScope,
dependencyHashes, lineage, evidenceRefs, counterexamples, confidence?
```

`ContextResult` exact status union:

```text
READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED
```

Each variant binds a bundle or partial bundle hash, formal/latent/conflict/
unknown/creative references, named missing requirements, allowed and forbidden
downstream actions, and a resume token where applicable.

The variants have closed required fields:

```text
READY:
  bundleId,bundleHash,formalFactRefs,latentCandidateRefs,conflictRefs,
  unknownRefs,creativeContextRef,missingRequirementIds=[],allowedActions,
  forbiddenActions
READY_WITH_GAPS:
  same, but missingRequirementIds is nonempty and every gap has explicit
  downstream allowances/prohibitions
AWAITING_CONTEXT_INPUT:
  partialBundleId,partialBundleHash,nonemptyQuestionIds,
  nonemptyMissingRequirementIds,resumeToken
ABSTAINED:
  partialBundleRef|null,reasonCode,evidenceRefs,recoveryOptions
BLOCKED:
  partialBundleRef|null,nonemptyErrorRefs,nonemptyMissingRequirementIds,
  recoveryOptions
```

No variant may carry the required-only members of another variant.

Design-system availability is a separate exact discriminant:

```text
TRUSTWORTHY_DS | LATENT_ONLY | NO_EXISTING_DS
```

`NO_EXISTING_DS` is explicit and carries only a branch-local provisional
bootstrap seed; it must never be represented as an empty trustworthy DS.

`CreativeContext` includes project/brand/domain constraints, explicit style
requests, scoped references, negative constraints, differentiation axes and
exposure lineage. Reference roles are exactly:

```text
LOCAL_ELEMENT | LAYOUT_STRUCTURE | VISUAL_LANGUAGE | DOMAIN_PRECEDENT |
NEAR_FEASIBLE | FAR_EXPLORATORY | FIRST_PARTY_SYSTEM |
EXPLICIT_STYLE_REQUEST
```

Each reference binds region/attribute/negative scope, source, owner, immutable
hash, licence, allowed purpose, do-not-copy rules, transform log, and exposure
sequence. Keep population prior, project preference, explicit personal
preference, and ephemeral task preference as four separate modalities. Keep
consistency separate from quality/design debt. Record an independent
pre-reference direction before risky reference exposure.

### `alg2_contract_candidate`

`GenerationJob` exact fields from algorithm 36:

```text
jobId, runId, runEpoch,
intentRevisionId, intentRevisionSequence, intentRevisionHash,
cancelEpoch, baseVersionId, branchId, planNodeIds, attempt,
intentSlice, contextSlice, directionContract?, protectedScope,
allowedOperationKinds, allowedDslSchemaVersion,
requiredOutputTool="apply_design_patch", expectedDependencies,
completionCriteria
```

`EgressBundle` binds tenant/project/grant, provider route, residency, retention,
instruction/data separation, redaction, licence/purpose, transformed assets,
do-not-copy rules, limits, payload/hash and audit event. Decision-critical
omissions are an exact empty tuple. Egress outcomes include `ALLOWED`,
`DENIED`, `AWAITING_EXPANSION_APPROVAL`, `LOCAL_ONLY`, and `ABSTAINED`; remote
dispatch is impossible before `ALLOWED`.

Its exact fields are:

```text
egressBundleId, jobId, tenantId, projectId, grantId,
providerRouteId, residencyPolicyId, retentionPolicyId,
instructionSliceRef, dataSliceRefs, redactionRecordIds, licenceDecisionIds,
purposeDecisionIds, transformedAssetRefs, doNotCopyRuleIds,
omittedOptionalRecordIds, omittedDecisionCriticalRecordIds:[],
payloadRef, payloadBytes, tokenEstimate, contentHash, auditEventId
```

`EgressDecision` is a closed discriminated union:

```text
ALLOWED { egressBundleId,egressBundleHash,decisionId,routeId,payloadHash,
          expiresAt,policyBundleHash }
LOCAL_ONLY { decisionId,localRouteId,reasonCode,policyBundleHash }
AWAITING_EXPANSION_APPROVAL { decisionId,requestedScopeHash,resumeToken }
DENIED { decisionId,reasonCode,diagnosticIds }
ABSTAINED { decisionId,reasonCode,evidenceRefs }
```

Only ALLOWED mints a `ModelDispatchPermit` with exact fields
`permitId,jobId,generationJobHash,egressBundleId,egressBundleHash,routeId,
payloadHash,runEpoch,intentRevisionHash,cancelEpoch,expiresAt,permitHash`.
Every remote provider dispatch and fallback is bound to a current permit; the
model never receives the pre-redaction `contextSlice` by job ID alone.

`ModelFrame` exposes `BEGIN|DELTA|COMPLETE|ERROR`, but only a complete current
frame may be compiled. Complete-fence results are exactly:

```text
CURRENT | DUPLICATE | STALE | GAP | MALFORMED | OVERSIZE
```

Bind schema/version, run/revision/cancel/base/context/branch fences,
frame/tool/op IDs, temp namespace, preconditions, dependencies, sequence,
payload hash and bounded size. The typed JSON outer envelope is authoritative;
constrained DSL may appear only inside `InsertSubtree`. Partial/malformed/stale
input never mutates a draft. Compiler results are exactly:

```text
ACCEPTED | BUFFERED | QUARANTINED | RETRYABLE | REPLAN_REQUIRED | FAILED
```

The four frame variants are closed:

```text
BEGIN: jobId,attempt,toolCallId,frameId,sequence=0,declaredSchemaVersion,
       declaredMaxBytes
DELTA: jobId,attempt,toolCallId,frameId,sequence,chunkHash,receivedBytes
COMPLETE: jobId,attempt,toolCallId,frameId,opId,all run/revision/cancel/
          base/context/branch fences,temp namespace,preconditions,
          dependencyIds,sequence,payloadBytes,payloadHash,envelope
ERROR: jobId,attempt,toolCallId,frameId,lastSequence,errorClass,
       diagnosticIds,retryable
```

BEGIN/DELTA/ERROR explicitly carry `executable=false`; COMPLETE also remains
non-executable until the complete-current fence and envelope validation mint a
compiler input.

`CandidateSetResult` status is exactly:

```text
CANDIDATES | AWAITING_SELECTION | PARTIAL_VALID | CONFLICT | ABSTAINED | FAILED
```

Its exact common fields are:

```text
candidateSetResultId, status, runId, intentRevisionId, intentRevisionHash,
contextHash, baseVersionId, candidates, retainedCheckpointIds, conflictIds,
failureIds, recoveryOptions, resultHash
```

Each `FrozenCandidate` has exactly:

```text
candidateId, branchId, checkpointId, designAstId, designAstHash,
patchSetId, patchSetHash, intentRevisionHash, contextHash, baseVersionId,
planGraphHash, readSetHash, writeSetHash, touchedSetHash, provenanceIds,
referenceExposureIds, provisionalDesignSystemProposalIds,
validationCoverageRef, gapIds, failureIds, conflictIds, settledCostRef,
candidateHash
```

It freezes candidate/branch/checkpoint and intent/context/base/plan/AST/patch
hashes, read/write/touched sets, provenance, reference exposure, provisional DS
proposals, validation coverage, gaps/failures/conflicts, settled cost and
recovery. It contains no approval, transaction, commit permit, canonical mutation,
or final-outcome authority.

Variant payloads are exact: `CANDIDATES` requires a nonempty candidate tuple;
`AWAITING_SELECTION` requires at least two frozen candidates, comparison axes and
resume token; `PARTIAL_VALID` requires nonempty retained checkpoint IDs plus
known gaps; `CONFLICT` requires nonempty conflict IDs; `ABSTAINED` requires a
reason/evidence; `FAILED` requires nonempty failures. Cross-variant payload fields
and all approval/commit fields are forbidden.

### `alg2_contract_patch`

`DesignAST` binds `designAstId`, schema/compiler versions, source-frame hashes,
root nodes and canonical AST hash. Every `DesignASTNode` has:

```text
astNodeId, sourceSpan{start,end}, nodeKind, tempId?, resolvedEntityId?,
semanticRole?, props, bindings, layout?, responsiveRules, stateRules, children
```

No JS, eval, arbitrary CSS, runtime expression, query-by-name apply, or hidden
instruction is executable.

`ApplyDesignPatchArgs` binds schema/run/revision/cancel/branch/base fences,
batch/dependency IDs, idempotency key and operations.

`PatchSet` binds schema, base version/hash, intent fence, semantic operation IDs,
primitive patches, dependency groups, read/write/touched sets, preserve
invariants, inverse or `ReversibilityContract`, provenance and immutable patch
hash. Primitive kinds are exactly:

```text
TEST | ADD_ENTITY | REMOVE_ENTITY | SET_PROPERTY | MOVE_ENTITY |
BIND_REFERENCE | UNBIND_REFERENCE
```

Compiler/apply is draft-only and whole-batch atomic.

### `alg2_contract_evaluation`

`ValidatorResult.status` is exactly:

```text
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
```

It also binds result/check/invocation IDs, required flag, applicability,
evidence, evaluator/version, input/output hashes, diagnostics, retry count and
timestamps.

`ValidationBarrier` binds candidate, exact `requiredCheckIds`, one terminal
result per check, missing/failure/unknown/error sets, coverage and barrier hash.
The 13 check families are exactly:

```text
schema_type
patch_operation_precondition_idempotency
graph_reference_identity
authority_policy_provenance
token_contracts
component_variant_slot_state_contracts
flow_state_content_task_support
deterministic_layout_solve
layout_geometry_preservation
responsive_content_robustness
machine_accessibility
manual_review_requirement_construction
regression_fidelity_collateral_impact
```

Only complete required coverage releases evaluation; required fail/skipped/
unknown/error/timeout/missing never becomes PASS.

`EvaluationVector` exact fields are `evaluationVectorId`, `candidateId`,
`validationReportId`, `resultsByConstruct`, `hardGateFailureIds`,
`regressionsByConstruct`, `unresolvedByConstruct`,
`humanReviewRequirementIds`, `costLatency`, `vectorHash`. It deliberately has no
`overallScore` and no scalar compensation.

`ApprovalBinding` exact fields:

```text
approvalBindingId, transactionId, patchSetHash, previewHash,
semanticDiffHash, evaluationVectorHash, dependencySnapshotHash, readSetHash,
policyBundleHash, grantHash, intentRevisionHash, destinationHashes,
reversibilityContractHash, approvedScope, expiresAt?, bindingHash
```

Approval is valid only for byte-identical hashes, scope, authority and time;
limit changes create a new patch, evaluation, preview and binding.
Every nonempty member of `CommitTransaction.actualTouchedSet` must be a subset of
the corresponding `approvedScope` member, including entity, component, token,
flow, screen, state, dependent-instance, code-mapping, external-effect and
per-entity property-path scopes. Missing scope for a touched family fails closed.
Every `authorisationReceiptId` must be accepted by an authoritative receipt/grant
store or an explicit context verifier bound to the same approval and transaction;
a nonempty ID alone grants no authority.

### `alg2_contract_commit`

`CommitTransaction` exact immutable fields:

```text
transactionId, transactionKind(DESIGN_CHANGE|ROLLBACK|BRIDGE_REVERSE),
runId, candidateId, patchSetId, patchSetHash, baseVersionId, baseContentHash,
dependencySnapshot, dependencySnapshotHash, readSet, readSetHash,
validationPlanId, validationReportId, evaluationVectorId, previewId,
authorisationReceiptIds, authorisationBindingHash, policyBundleHash, grantHash,
intentFence, actualTouchedSet, actualTouchedSetHash, reversibilityContract,
idempotencyKey, state=APPROVED, transactionHash
```

`transactionHash` is the canonical hash of the complete immutable preimage
excluding only the hash field itself. `CommitPermit` is this exact closed record:

```text
permitId, transactionId, transactionHash, authorisationBindingHash,
runId, runEpoch, cancelEpoch,
intentRevisionId, intentRevisionSequence, intentRevisionHash,
grantId, grantHash, grantRevocationVersion,
breakerId, breakerVersion, breakerState=CLOSED,
observedLatestCancellationSequence:null|Sequence,
permitAcquiredEventId, permitAcquiredSequence,
nonceReservationReceiptId, singleUseNonce,
persistenceBoundary, issuedAt, expiresAt, permitHash
```

`observedLatestCancellationSequence=null` iff the same atomic CM090 snapshot has
no cancellation in the current run epoch; otherwise it is the greatest such
server-authoritative sequence.

The binding equality chain is exact and mandatory:

```text
ApprovalBinding.bindingHash
== CommitTransaction.authorisationBindingHash
== CommitPermit.authorisationBindingHash
== CCommitDominanceProof.approvalBindingHash
```

`permitHash` covers the exact ordered preimage excluding only itself. Permit
acquisition atomically verifies the transaction/binding/fence/grant hashes,
current revocation+expiry and the exact breaker ID/version/CLOSED state, reserves
the previously unused nonce, persists its reservation receipt and appends the
permit acquisition as `permitAcquiredEventId/permitAcquiredSequence` in one
CM090 transaction. It fixes
`persistenceBoundary=PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED`. A cancellation
is ordered solely by its authoritative sequence: a current-epoch cancel ordered
before acquisition (`cancelSequence < permitAcquiredSequence`) blocks the permit;
one ordered after it (`cancelSequence > permitAcquiredSequence`) enters the
existing commit reconciliation path and cannot relabel the run
`CANCELLED_NO_COMMIT`; equality is impossible. Immediately before fulfilment,
CM100 rereads the greatest current-epoch cancellation sequence. A previously
missed pre-acquisition cancel is an invariant violation and cannot write; a
post-acquisition cancel marks the same transaction for commit reconciliation and
does not issue a new permit. CM100 may only idempotently fulfil the same exact
reserved permit/nonce and persists its consume/commit truth in the canonical
transaction. Duplicate acquisition, a stale/gapped sequence, reordered cancel,
replayed nonce or by-ID-only binding is illegal.

`NonceConsumptionReceipt` is this exact closed public record:

```text
receiptId, permitId, permitHash, singleUseNonce, transactionId,
transactionHash, authorisationBindingHash, runId, runEpoch,
consumedAt, state=CONSUMED, receiptHash
```

Its authoritative key is the exact ordered tuple
`runId+runEpoch+singleUseNonce`. `receiptHash` covers the exact ordered preimage
excluding itself. There is one winner; exact replay returns the byte-identical
receipt; any different permit/hash/nonce/transaction identity conflicts. CM100
requires the receipt owned by the same authoritative nonce store and bound to the
same permit/hash/nonce before canonical write.

Use a closed canonical-version truth algebra, not a lossy boolean:

```text
CHANGED { commitId, versionId, persistenceReceiptId, contentHash }
UNCHANGED:
  LOOKUP { kind, authoritativeLookupReceiptId, checkedAt }
  NOT_STARTED { kind, authoritativeNotStartedReceiptId,
                phase=PRE_CANONICAL_COMMIT,
                knownCommitState=NOT_STARTED, checkedAt }
UNKNOWN { reconciliationReceiptIds, lastCheckedAt }
```

`UNKNOWN.reconciliationReceiptIds` is a nonempty ordered tuple.
`UNCHANGED.NOT_STARTED.authoritativeNotStartedReceiptId` is the verified frozen
Task 6 result receipt whose canonical truth contains the exact PRE/NOT_STARTED
facts and forbids all canonical commit IDs/hashes. It is not a caller boolean.

`derivedCanonicalVersionChanged` is only the derived projection computed from
`CanonicalVersionTruth`:
`true|false|"UNKNOWN"` from this algebra; it is never an independent claim.

`DecisionResult` is exactly the eight C outcomes:

```text
COMMITTED | PREVIEW_READY | REJECTED | CANCELLED_NO_COMMIT |
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT | INDETERMINATE
```

Its base envelope binds result/run/transaction/candidate/validation/approval/
conflict/diagnostic/review/audit/outbox IDs, recovery options and result hash.
Every variant has the exact common fields:

```text
resultId, runId, transactionId?, candidateIds, validationResultIds,
approvalIds, conflictIds, diagnosticIds, reviewRequirementIds, auditEventIds,
outboxIds, recoveryOptions, canonicalVersionTruth, resultHash
```

Variant-specific required/forbidden members are closed:

```text
COMMITTED: requires transactionId, commitId, resultVersionId and CHANGED
PREVIEW_READY: requires previewId and UNCHANGED
REJECTED: requires rejectionReason and UNCHANGED
CANCELLED_NO_COMMIT: requires cancellationReceiptId and UNCHANGED
CONFLICT_OPEN: requires nonempty conflictIds and UNCHANGED
BLOCKED: requires nonempty diagnosticIds and UNCHANGED
FAILED_NO_COMMIT: requires nonempty diagnosticIds and UNCHANGED
INDETERMINATE: requires nonempty reconciliationReceiptIds and UNKNOWN
```

Fields named for another variant are forbidden. `BRIDGE_PARTIAL` is structurally
impossible in `DecisionResult`.

`RunOutcome` is the one immutable M-owned terminal envelope. Its exact common
fields are all mandatory; arrays may be empty only where the variant rules allow:

```text
outcomeId, runId, attemptId, code, canonicalVersionTruth,
derivedCanonicalVersionChanged, resultIds, candidateIds, conflictIds,
diagnosticIds, humanReviewRequirementIds, recoveryOptions, auditEventIds,
payload, emittedAt, outcomeHash
```

`payload` is the following exact closed union. A variant payload has exactly the
listed keys; therefore every key from another variant is forbidden:

```text
COMMITTED:
  DESIGN_COMMIT { kind, resultVersionId, commitId, transactionId,
                  persistenceReceiptId }
    with canonicalVersionTruth=CHANGED
  NON_DESIGN_RESOURCE_COMMIT { kind, resourceTruthRef,
                               authoritativeLookupReceiptId }
    with canonicalVersionTruth=UNCHANGED
PREVIEW_READY { previewId } with canonicalVersionTruth=UNCHANGED
PARTIAL_VALID { retainedCandidateIds, resumeCheckpointIds }
  with canonicalVersionTruth=UNCHANGED
REJECTED { rejectionReasonCode } with canonicalVersionTruth=UNCHANGED
ABSTAINED { abstentionReasonCode, evidenceRefs }
  with canonicalVersionTruth=UNCHANGED
CANCELLED_NO_COMMIT { cancellationReceiptId }
  with canonicalVersionTruth=UNCHANGED
CONFLICT_OPEN { conflictWorkspaceId } with canonicalVersionTruth=UNCHANGED
BLOCKED { blockerIds } with canonicalVersionTruth=UNCHANGED
FAILED_NO_COMMIT { failureReceiptIds } with canonicalVersionTruth=UNCHANGED
INDETERMINATE:
  CANONICAL_PRE { kind, authoritativeNotStartedReceiptId }
    with canonicalVersionTruth=UNCHANGED.NOT_STARTED
  CANONICAL_UNRESOLVED { kind, reconciliationReceiptIds }
    with canonicalVersionTruth=UNKNOWN and a nonempty receipt tuple
  CANONICAL_POST { kind, commitId, versionId, persistenceReceiptId, contentHash }
    with canonicalVersionTruth=CHANGED
  NON_DESIGN_RESOURCE { kind, resourceTruthRef, reconciliationReceiptIds,
                        authoritativeDesignLookupReceiptId }
    with canonicalVersionTruth=UNCHANGED and nonempty resource receipts
BRIDGE_PARTIAL { resourceTruthRef, phase, resourceIds, causeCode }
  with an authoritative MOwnedRunOutcomeProjection and resource-truth verifier
```

All plural variant fields declared nonempty above are nonempty ordered tuples.
`COMMITTED.NON_DESIGN_RESOURCE_COMMIT` is the only COMMITTED form permitted with
UNCHANGED design truth; it cannot masquerade as a design mutation. A persisted
`COMMITTED.DESIGN_COMMIT` stays authoritative. The canonical truth UNKNOWN field
spelling is exactly `reconciliationReceiptIds` everywhere.

`BRIDGE_PARTIAL` has no fallback such as `Boolean(truthKind)` and does not admit
UNKNOWN. The source `MOwnedRunOutcomeProjection` must itself be a closed,
self-hashed exact row, and the authoritative resource truth must byte-bind its
`resourceTruthRef`, nonempty unique `resourceIds`, phase, cause, result receipt
and result hash. The only seven correlations are:

```text
RB  COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED
    -> causeCode=COMPENSATED_PARTIAL -> UNCHANGED.NOT_STARTED
RB  COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED
    -> causeCode=COMPENSATED_PARTIAL -> CHANGED local-commit receipt
RB  COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY
    -> causeCode=COMPENSATED_PARTIAL -> CHANGED local-commit receipt
BRF PARTIAL:PRE_CODE_COMMIT
    -> causeCode=PARTIAL -> UNCHANGED authoritative design lookup
BRF PARTIAL:POST_CODE_COMMIT
    -> causeCode=PARTIAL -> UNCHANGED authoritative design lookup
BRR PARTIAL:PRE_C_COMMIT
    -> causeCode=PARTIAL -> UNCHANGED.NOT_STARTED
BRR PARTIAL:POST_C_COMMIT
    -> causeCode=PARTIAL -> CHANGED C-commit receipt
```

The projection's text before `:` is exactly `causeCode`; its suffix is exactly
`phase`. PRE/no-commit rows can never carry CHANGED, BRF code commits never imply
design CHANGED, and canonical truth is byte-identical to the authoritative truth
including its lookup/not-started/persistence receipt.

`MOwnedRunOutcomeProjection` is a closed receipt-backed seam from a frozen Task
6 final result into `RunOutcome`. Its exact common fields are:

```text
projectionId, machine(RB|BRF|BRR), resultType, resultReceiptId, resultHash,
resourceTruthRef, projectionCase, runOutcomeCode, canonicalTruthRule,
projectionHash
```

`projectionHash` covers the complete ordered preimage except itself. MM is
structurally excluded: MM reaches only the memory-receipt audit path. Pending and
delivery-admin envelopes are also excluded. The closed mapping is:

```text
RB FULL_LOCAL_ROLLBACK:FIXED -> COMMITTED.DESIGN_COMMIT -> CHANGED_FROM_LOCAL_COMMIT_RECEIPT
RB SELECTIVE_ROLLBACK:FIXED -> COMMITTED.DESIGN_COMMIT -> CHANGED_FROM_LOCAL_COMMIT_RECEIPT
RB CONFLICT:FIXED -> CONFLICT_OPEN -> UNCHANGED_FROM_AUTHORITATIVE_LOOKUP
RB IMPOSSIBLE:FIXED -> BLOCKED -> UNCHANGED_FROM_AUTHORITATIVE_LOOKUP
RB BLOCKED:FIXED -> BLOCKED -> UNCHANGED_FROM_AUTHORITATIVE_LOOKUP
RB FAILED:FIXED -> FAILED_NO_COMMIT -> UNCHANGED_FROM_AUTHORITATIVE_LOOKUP
RB CANCELLED:FIXED -> CANCELLED_NO_COMMIT -> UNCHANGED_FROM_AUTHORITATIVE_LOOKUP

BRF SUCCEEDED:FIXED -> COMMITTED.NON_DESIGN_RESOURCE_COMMIT -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF CONFLICT:FIXED -> CONFLICT_OPEN -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF CANCELLED:FIXED -> CANCELLED_NO_COMMIT -> UNCHANGED_FROM_DESIGN_LOOKUP

BRR SUCCEEDED:FIXED -> COMMITTED.DESIGN_COMMIT -> CHANGED_FROM_C_COMMIT_RECEIPT
BRR FAILED:FIXED -> FAILED_NO_COMMIT -> UNCHANGED_FROM_C_LOOKUP
BRR CANCELLED:FIXED -> CANCELLED_NO_COMMIT -> UNCHANGED_FROM_C_LOOKUP
```

`projectionCase` is the closed union of `FIXED` plus the exact 18 case names
below. Every fixed row sets it to `FIXED`; no null, omission or free-form value
is legal.

The exact `TASK6_OUTCOME_TRUTH_CONTRACTS` partition refines those fixed rows with
these 18 projection cases; no other case is accepted:

```text
RB COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED
  -> BRIDGE_PARTIAL -> UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED
RB COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED
  -> BRIDGE_PARTIAL -> CHANGED_FROM_LOCAL_COMMIT_RECEIPT
RB COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY
  -> BRIDGE_PARTIAL -> CHANGED_FROM_LOCAL_COMMIT_RECEIPT
RB INDETERMINATE:NO_LOCAL_COMMIT
  -> INDETERMINATE.CANONICAL_PRE -> UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED
RB INDETERMINATE:C_COMMIT_UNRESOLVED
  -> INDETERMINATE.CANONICAL_UNRESOLVED -> UNKNOWN_FROM_RECONCILIATION_RECEIPTS
RB INDETERMINATE:POST_LOCAL_COMMIT
  -> INDETERMINATE.CANONICAL_POST -> CHANGED_FROM_LOCAL_COMMIT_RECEIPT

BRF PARTIAL:PRE_CODE_COMMIT
  -> BRIDGE_PARTIAL -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF PARTIAL:POST_CODE_COMMIT
  -> BRIDGE_PARTIAL -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF INDETERMINATE:PRE_CODE_COMMIT
  -> INDETERMINATE.NON_DESIGN_RESOURCE -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF INDETERMINATE:CODE_COMMIT_UNRESOLVED
  -> INDETERMINATE.NON_DESIGN_RESOURCE -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF INDETERMINATE:POST_CODE_COMMIT
  -> INDETERMINATE.NON_DESIGN_RESOURCE -> UNCHANGED_FROM_DESIGN_LOOKUP
BRF FAILED:AFTER_PERMIT_NO_CODE_COMMIT
  -> FAILED_NO_COMMIT -> UNCHANGED_FROM_DESIGN_LOOKUP

BRR PARTIAL:PRE_C_COMMIT
  -> BRIDGE_PARTIAL -> UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED
BRR PARTIAL:POST_C_COMMIT
  -> BRIDGE_PARTIAL -> CHANGED_FROM_C_COMMIT_RECEIPT
BRR INDETERMINATE:PRE_C_START
  -> INDETERMINATE.CANONICAL_PRE -> UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED
BRR INDETERMINATE:C_COMMIT_UNRESOLVED
  -> INDETERMINATE.CANONICAL_UNRESOLVED -> UNKNOWN_FROM_C_RECONCILIATION
BRR INDETERMINATE:POST_C_COMMIT
  -> INDETERMINATE.CANONICAL_POST -> CHANGED_FROM_C_COMMIT_RECEIPT
BRR CONFLICT:PRE_C_COMMIT
  -> CONFLICT_OPEN -> UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED
```

Every `*_FROM_*` rule names the required receipt kind and is validated against
Task 6 resource truth; caller booleans are ignored. In particular an external
BRF code commit never means the design canonical version changed. BRR partial
has only PRE-C and POST-C cases; unresolved C belongs exclusively to BRR
INDETERMINATE. RB/BRR INDETERMINATE preserve PRE/UNRESOLVED/POST as
UNCHANGED/UNKNOWN/CHANGED respectively.
No projection may discard phase/resource/cause/recovery truth.

### `alg2_contract_saga`

This is the public cross-machine seam; it references rather than duplicates Task
6's deep MM/RB/BRF/BRR oracle.

`SagaContract<M,R>` exact common fields:

```text
sagaId, machine(MM|RB|BRF|BRR), sourceOutboxId, commandId, stepId,
attempt, maxAttempts, deadline, idempotencyKey,
deliveryEpoch, leaseEpoch, resourceStates, receiptIds, recoveryOptions,
resultHash
```

`ResourceState` is closed:

```text
KNOWN_COMMITTED { resourceId, operationHash, commitReceiptId, commitHash }
KNOWN_NOT_COMMITTED { resourceId, lookupReceiptId, checkedAt }
UNKNOWN { resourceId, nonEmptyLookupReceiptIds, lastCheckedAt }
```

`Task6DeliveryAttemptOutput<M,R>` is exactly:

```text
FINAL { SubsystemResultEnvelope<M,R> }
NONTERMINAL { SubsystemPendingEnvelope<M> }
DELIVERY_ADMIN { DeliveryAdminOutcome<M> }
```

MM forbids `NONTERMINAL`; its receipt-backed `PROPOSED` is FINAL for that memory
attempt but does not emit a run outcome. Every envelope binds source delivery,
effect identity/hash, delivery/lease epoch, result/pending/admin receipt and
settlement truth. Domain result, pending checkpoint and delivery administration
are disjoint variants. Per-resource atomicity only; every durable effect is
lease/epoch fenced; unknown write uses authoritative lookup/reconciliation,
never blind retry; result/partial truth is immutable; no saga emits M's final
`RunOutcome`.

### `alg2_invariants`

Include these exact global invariants:

1. `I01_SOLE_CANONICAL_WRITER` — only `alg2_c_cm100` writes canonical design.
2. `I02_NO_PARTIAL_FRAME_MUTATION` — incomplete/malformed/late frames write nothing.
3. `I03_NO_STALE_CANCELLED_UNAPPROVED_COMMIT` — stale, superseded, cancelled, revoked, expired, unapproved, unvalidated or unlicensed work cannot commit.
4. `I04_NO_AUTHORITY_FROM_CONTENT` — model/tool/content prose grants no authority.
5. `I05_NO_IDENTITY_LAUNDERING` — inference/copy frequency/circular lineage cannot become declared truth without governance.
6. `I06_NO_SCALAR_COMPENSATION` — no overall score or aesthetic result compensates a hard failure or missing oracle.
7. `I07_NO_PROVENANCE_FREE_DURABLE_MEMORY` — durable memory keeps modality, authority, source and lineage.
8. `I08_NO_DESTRUCTIVE_ROLLBACK` — rollback is causal and preserves unrelated later work/history.
9. `I09_NO_FAKE_CROSS_SYSTEM_ATOMICITY` — local transactions never claim global design/code/mapping atomicity.
10. `I10_NO_HIDDEN_ROUNDTRIP_LOSS` — bridge truth explicitly reports `EXACT|APPROXIMATED|DROPPED|UNSUPPORTED`.
11. `I11_NO_PARTIAL_CANONICAL_COMMIT` — canonical mutation/idempotency/audit/outbox is all-or-nothing.
12. `I12_NATIVE_FENCED_CONTROL` — `STEER|PAUSE|RESUME|CANCEL|TAKE_OVER|RECONNECT|CANONICAL_DEPENDENCY_CHANGED` is evaluated at safe, current-fence boundaries.
13. `I13_NO_FAKE_AUTOMATED_QUALITY_PASS` — machine accessibility and deterministic checks do not claim full human quality.
14. `I14_NO_AESTHETIC_AUTO_APPROVAL` — beauty/preference never grants approval or overrides a hard gate.
15. `I15_NO_APPROVAL_TOC_TOU` — approval is revalidated against exact current hashes, authority and expiry before permit acquisition.
16. `I16_NO_RENDER_AS_STATE` — a render, screenshot, preview or heartbeat is evidence/presentation only and never authoritative design state.

### `alg2_observability`

Observability has exactly ten trace scopes:

```text
RUN, INTENT_REVISION, BRANCH, WORK_UNIT, MODEL_FRAME,
PATCH, VALIDATOR, APPROVAL, TRANSACTION, SAGA_STEP
```

and exactly these 12 metric families:

```text
HEARTBEAT_GAPS
SEMANTIC_CHECKPOINT_CADENCE
LATE_RESULT_QUARANTINE
CANCEL_TO_DISPATCH_STOP
COST_RESERVE_SETTLE_RELEASE_UNKNOWN
RETRY_AND_EXHAUSTION
VALIDATION_REQUIRED_COVERAGE
CONFLICTS_AND_SAFE_REBASES
AMBIGUOUS_COMMIT_AND_RECONCILIATION
OUTBOX_BACKLOG_AGE_RETRY_DLQ
STALE_APPROVAL_REJECTION
BRIDGE_PARTIAL_BY_PHASE_RESOURCE_CAUSE_RECOVERY
```

The required set above is closed. The v0.2 extension set is separately exact and
contains `PROVIDER_TTFT_AND_TOOL_VALIDITY`, `REQUEST_TO_STABLE_CHECKPOINT`,
`COMMIT_LATENCY`, and `STEER_TO_FENCE_LATENCY`. Future metric additions require a
new schema/policy version; they are not smuggled into the required union.

Metric labels are low-cardinality only; no run/candidate ID, prompt, content,
secret, PII, reference bytes or locator. Telemetry classification is monotonic
and inherits the highest source classification; raw confidential data is never
logged.

Security tripwire classes are exactly:

```text
COMPILER_INTEGRITY | PROTECTED_SCOPE | IDENTITY_LAUNDERING | COMMIT_INVARIANT
```

The circuit states are `CLOSED|OPEN|HALF_OPEN`. Repeated verified violations
under a versioned threshold/window open the scoped write-adapter breaker. Exact
state semantics:

```text
CLOSED: a new write/permit may proceed only when every ordinary fence passes.
OPEN: deny every new permit/domain write; allow read, draft, authoritative
      lookup, reconciliation, audit and diagnostics.
HALF_OPEN: allow one authorised non-domain health probe/lookup only; still deny
           canonical and external domain writes until the breaker closes.
```

Reset/half-open requires authorised review, reauthorisation and health proof.
Provider timeout alone is not a verified security violation.

This is mechanically tied, through independent literal oracle rows, to:

```text
edgeId=alg2_e_c_permit_acquired
from=alg2_c_cm090, guard=PERMIT_ACQUIRED, to=alg2_c_cm100
allow expression: breaker=CLOSED AND all ordinary commit fences current

oraclePath=/task6Oracle/contracts/TASK6_EFFECT_FENCE_CONTRACTS
classify each of its exact 80 CURRENT_LEASE_EPOCH target nodes once in the
independent effectCapabilityByTarget oracle below
```

`effectCapabilityByTarget` is an exact closed ordered map with classes
`CLOSED_ONLY_DOMAIN_OR_DISPATCH|SAFETY_EVIDENCE_WRITE|RECONCILIATION_CONTROL_WRITE`.
The exact 37 `CLOSED_ONLY_DOMAIN_OR_DISPATCH` targets are:

```text
alg2_mm_persist, alg2_mm_cache_invalidation,
alg2_rb_call_c, alg2_rb_resume_c, alg2_rb_compensate,
alg2_rb_postcommit_residual_resolution,
alg2_brf_repo_permit, alg2_brf_code_commit,
alg2_brf_mapping_outbox_ensure, alg2_brf_mapping_claim,
alg2_brf_mapping_update, alg2_brf_mapping_governance_cas,
alg2_brf_compensation_permit, alg2_brf_compensate_code,
alg2_brf_recovery_resolution,
alg2_brr_call_c, alg2_brr_resume_c,
alg2_brr_mapping_outbox_receipt_claim, alg2_brr_mapping_claim,
alg2_brr_mapping_update, alg2_brr_mapping_governance_cas,
alg2_brr_recovery_resolution,
alg2_mm_enqueue_resume_outbox, alg2_mm_enqueue_retry_outbox,
alg2_mm_enqueue_replay_outbox,
alg2_rb_enqueue_resume_outbox, alg2_rb_enqueue_retry_outbox,
alg2_rb_enqueue_replay_outbox,
alg2_brf_enqueue_resume_outbox, alg2_brf_enqueue_retry_outbox,
alg2_brf_enqueue_replay_outbox,
alg2_brr_enqueue_resume_outbox, alg2_brr_enqueue_retry_outbox,
alg2_brr_enqueue_replay_outbox, alg2_brr_enqueue_rb_recovery_outbox,
alg2_brf_domain_recovery_generation_cas,
alg2_brr_domain_recovery_generation_cas
```

The exact three `RECONCILIATION_CONTROL_WRITE` targets are:

```text
alg2_brf_repo_permit_unresolved_continuation,
alg2_brf_mapping_ack_recovery_generation_cas,
alg2_brr_mapping_ack_recovery_generation_cas
```

The exact 40 `SAFETY_EVIDENCE_WRITE` targets are:

```text
alg2_mm_cache_queue_receipt, alg2_mm_result_receipt, alg2_mm_ack,
alg2_mm_dead_letter, alg2_mm_postpersist_obligation_dead_letter,
alg2_rb_result_receipt, alg2_rb_ack, alg2_rb_dead_letter,
alg2_brf_mapping_internal_result_receipt,
alg2_brf_mapping_retry_exhaustion_receipt, alg2_brf_mapping_ack,
alg2_brf_remainder_observation_receipt, alg2_brf_mapping_dead_letter,
alg2_brf_result_receipt, alg2_brf_ack, alg2_brf_dead_letter,
alg2_brr_mapping_internal_result_receipt,
alg2_brr_mapping_retry_exhaustion_receipt, alg2_brr_mapping_ack,
alg2_brr_remainder_observation_receipt, alg2_brr_mapping_dead_letter,
alg2_brr_causal_rollback_plan, alg2_brr_result_receipt,
alg2_brr_ack, alg2_brr_dead_letter,
alg2_mm_confirmation_checkpoint, alg2_rb_selection_checkpoint,
alg2_brf_loss_checkpoint, alg2_brf_code_approval_checkpoint,
alg2_brr_transform_checkpoint, alg2_brr_loss_checkpoint,
alg2_rb_postcommit_reauthorization_checkpoint,
alg2_mm_delivery_termination_settlement,
alg2_rb_delivery_termination_settlement,
alg2_brf_delivery_termination_settlement,
alg2_brr_delivery_termination_settlement,
alg2_mm_ack_reconcile_admin_settlement,
alg2_rb_ack_reconcile_admin_settlement,
alg2_brf_ack_reconcile_admin_settlement,
alg2_brr_ack_reconcile_admin_settlement
```

The ordered map must cover the exact 80 Task 6 effect targets once, without
prefix/regex/default classification, and pin the Task 6 effect-fence oracle
digest. `CLOSED_ONLY_DOMAIN_OR_DISPATCH` requires breaker CLOSED.
`SAFETY_EVIDENCE_WRITE` remains allowed in CLOSED or OPEN because it can only
settle, receipt, acknowledge, dead-letter or checkpoint an already-authorised
effect and has no domain-dispatch successor. `RECONCILIATION_CONTROL_WRITE` is
allowed in OPEN; HALF_OPEN permits exactly one authorised probe/reconciliation
transition. Both allowed classes still require their ordinary lease/delivery/
effect fences, and every path from them to a domain mutation or enqueue must
recheck breaker CLOSED.

The property checker must project the real canonical edge and all 80 exact
Task 6 targets: OPEN/HALF_OPEN remove canonical permit and all 37 closed-only
targets; OPEN preserves all 43 safe/reconciliation writes plus lookup/read/audit/
draft, while HALF_OPEN preserves the 40 safety writes and at most one authorised
reconciliation probe. Checking only labels or a static aggregate count is
insufficient; adding/removing/reclassifying/reordering any target fails.

## Canonical legend

Validate the existing cards against these exact ordered unions.

`RunStatus` (20, resumable/live):

```text
CREATED, AUTHORIZING, NORMALIZING_INTENT, AWAITING_CLARIFICATION,
ACQUIRING_CONTEXT, PLANNING, GENERATING, COMPILING, VALIDATING, PREVIEWING,
AWAITING_SELECTION, AWAITING_MANUAL_REVIEW, AWAITING_APPROVAL,
PAUSE_REQUESTED, PAUSED, REBASING, CONFLICT, READY_TO_COMMIT, COMMITTING,
RECONCILING
```

`RunOutcomeCode` (11, terminal exactly once):

```text
COMMITTED, PREVIEW_READY, PARTIAL_VALID, REJECTED, ABSTAINED,
CANCELLED_NO_COMMIT, CONFLICT_OPEN, BLOCKED, FAILED_NO_COMMIT,
INDETERMINATE, BRIDGE_PARTIAL
```

No wildcard `AWAITING_*`. Derive unique `emit X` guards entering
`alg2_m_terminal` and require the exact outcome set; duplicate sources for one
outcome are legal, unknown or missing codes are not.

## Manifest `task7Contracts`

Add one closed object with exactly these top-level keys:

```text
schemaVersion
elementOrder
groups
types
boundaryBindings
globalInvariants
traceScopes
observabilityMetrics
securityTripwires
writeAdapterCircuit
legend
sceneContract
sagaPlacement="alg2_contract_saga"
sagaOraclePaths
```

No additional top-level key is allowed. Every nested object also has an exact
listed key set; do not use `additionalProperties` as an escape hatch.

`elementOrder` is the exact 18-ID suffix. `groups` and `types` contain exact
ordered fields, variant required/forbidden fields and discriminants above.
`sagaOraclePaths` points to the existing Task 6 oracle contracts for effect
identity, delivery envelope, wire kind/output, outcome truth and effect fences.
All JSON object key sets and array order are closed; additive, missing, renamed
or reordered members fail.

Every `boundaryBindings` member is the exact closed record
`{edgeId,from,guard,to,payloadType,producer,consumer}`. Validate endpoint,
guard, payload type, order and multiplicity, not merely ID presence. The exact
ordered groups are:

```text
A_TO_M / ContextResult / A / M
alg2_e_a_return_ready | alg2_a_result_ready | READY | alg2_m_context_gate
alg2_e_a_return_gaps | alg2_a_result_gaps | READY_WITH_GAPS | alg2_m_context_gate
alg2_e_a_return_await | alg2_a_result_awaiting | AWAITING_CONTEXT_INPUT | alg2_m_context_gate
alg2_e_a_return_abstain | alg2_a_result_abstained | ABSTAINED | alg2_m_context_gate
alg2_e_a_return_block | alg2_a_result_blocked | BLOCKED | alg2_m_context_gate

B_TO_M / CandidateSetResult / B / M
alg2_e_b_return_candidates | alg2_b_result_candidates | CANDIDATES | alg2_m_candidate_gate
alg2_e_b_return_awaiting | alg2_b_result_awaiting | AWAITING_SELECTION | alg2_m_candidate_gate
alg2_e_b_return_partial | alg2_b_result_partial | PARTIAL_VALID | alg2_m_candidate_gate
alg2_e_b_return_conflict | alg2_b_result_conflict | CONFLICT | alg2_m_candidate_gate
alg2_e_b_return_abstained | alg2_b_result_abstained | ABSTAINED | alg2_m_candidate_gate
alg2_e_b_return_failed | alg2_b_result_failed | FAILED | alg2_m_candidate_gate

C_TO_M / DecisionResult / C / M
alg2_e_c_return_committed | alg2_c_result_committed | COMMITTED | alg2_m_result_gate
alg2_e_c_return_preview_ready | alg2_c_result_preview_ready | PREVIEW_READY | alg2_m_result_gate
alg2_e_c_return_rejected | alg2_c_result_rejected | REJECTED | alg2_m_result_gate
alg2_e_c_return_cancelled_no_commit | alg2_c_result_cancelled_no_commit | CANCELLED_NO_COMMIT | alg2_m_result_gate
alg2_e_c_return_conflict_open | alg2_c_result_conflict_open | CONFLICT_OPEN | alg2_m_result_gate
alg2_e_c_return_blocked | alg2_c_result_blocked | BLOCKED | alg2_m_result_gate
alg2_e_c_return_failed_no_commit | alg2_c_result_failed_no_commit | FAILED_NO_COMMIT | alg2_m_result_gate
alg2_e_c_return_indeterminate | alg2_c_result_indeterminate | INDETERMINATE | alg2_m_result_gate

TASK6_TO_M
alg2_e_m_task6_final_outcome_freeze__m_owned_frozen_run_outcome__result_gate |
  alg2_m_task6_final_outcome_freeze | M_OWNED_FROZEN_RUN_OUTCOME |
  alg2_m_result_gate | MOwnedRunOutcomeProjection | Task6 | M
alg2_e_m_task6_memory_receipt_freeze__audit_memory_receipt__task6_memory_receipt_audit |
  alg2_m_task6_memory_receipt_freeze | AUDIT_MEMORY_RECEIPT |
  alg2_m_task6_memory_receipt_audit | MemoryReceipt | Task6 | M
alg2_e_m_task6_pending_receipt_freeze__audit_nonterminal_receipt__task6_pending_receipt_audit |
  alg2_m_task6_pending_receipt_freeze | AUDIT_NONTERMINAL_RECEIPT |
  alg2_m_task6_pending_receipt_audit | SubsystemPendingEnvelope | Task6 | M
alg2_e_result_bridge | alg2_m_result_gate | BRIDGE_PARTIAL |
  alg2_m_out_bridge | RunOutcomeProjection.BRIDGE_PARTIAL | M | M

EGRESS_PERMIT
alg2_e_b_egress_allowed | alg2_b_egress | ALLOWED |
  alg2_b_remote_coverage | EgressDecision.ALLOWED | B | B
alg2_e_b_remote_coverage_complete | alg2_b_remote_coverage | COMPLETE |
  alg2_b_provider_dispatch | ModelDispatchPermit | B | Provider
alg2_e_b_remote_coverage_equivalent | alg2_b_remote_coverage |
  EQUIVALENT_LOCAL_TYPED_EXTRACTION | alg2_b_provider_dispatch |
  ModelDispatchPermit | B | Provider

COMMIT_PERMIT
alg2_e_c_permit_acquired | alg2_c_cm090 | PERMIT_ACQUIRED |
  alg2_c_cm100 | CommitPermit | C | CanonicalWriter

C_CHECKPOINT_ORIGIN / CheckpointIssueRequest / issuer / M
alg2_e_pause_c | alg2_async_pause | saved stage=C |
  alg2_m_resumable_c | CheckpointIssueRequest.C_RESTART | M | M
alg2_e_c_value_request_checkpoint | alg2_c_value_policy_request |
  AWAITING_SELECTION | alg2_m_resumable_c |
  CheckpointIssueRequest.C_VALUE_POLICY | C | M
alg2_e_c_manual_checkpoint | alg2_c_awaiting_manual_review |
  AWAITING_MANUAL_REVIEW | alg2_m_resumable_c |
  CheckpointIssueRequest.C_MANUAL_REVIEW | C | M
alg2_e_c_approval_wait | alg2_c_approval_request | AWAITING_APPROVAL |
  alg2_m_resumable_c | CheckpointIssueRequest.C_APPROVAL | C | M

C_CHECKPOINT_CONTROL / control receipt / M / M
alg2_e_reconnect_c | alg2_async_reconnect | saved stage=C |
  alg2_m_resumable_c | CheckpointObservationReceipt.RECONNECT | M | M
alg2_e_takeover_c | alg2_async_take_over | saved stage=C |
  alg2_m_resumable_c | ResumeActivationReceipt.TAKE_OVER | M | M

C_RESUME / VerifiedResumeEnvelope / M / consumer
alg2_e_resume_c | alg2_m_resumable_c | RESUME(decision checkpoint) |
  alg2_m_call_c | VerifiedResumeEnvelope.C_RESTART_GENERIC | M | M
alg2_e_async_resume_c | alg2_async_resume | saved stage=C |
  alg2_m_call_c | VerifiedResumeEnvelope.C_RESTART_ASYNC | M | M
alg2_e_c_resume_value_policy | alg2_m_resumable_c | RESUME_VALUE_POLICY |
  alg2_c_value_policy | VerifiedResumeEnvelope.C_VALUE_POLICY | M | C
alg2_e_c_resume_manual_review | alg2_m_resumable_c | RESUME_MANUAL_REVIEW |
  alg2_c_manual_resume_command | VerifiedResumeEnvelope.C_MANUAL_REVIEW | M | C
alg2_e_c_resume_approval | alg2_m_resumable_c | RESUME_APPROVAL |
  alg2_c_approval_command | VerifiedResumeEnvelope.C_APPROVAL | M | C

C_RESTART_ENTRY / DecisionRequest / M / C
alg2_e_m_call_c_entry | alg2_m_call_c | dispatch DecisionRequest |
  alg2_c_va000 | DecisionRequest | M | C
```

Each row above has exact multiplicity one. `A_TO_M` has exactly five rows;
`alg2_e_a_return_abstain` occurs once, never as a duplicated descriptor.

Add the exact 14 `M_TERMINAL` records for:

```text
alg2_e_ctx_abs_terminal, alg2_e_ctx_block_terminal,
alg2_e_cand_partial_terminal, alg2_e_cand_abstained_terminal,
alg2_e_cand_failed_terminal, alg2_e_out_committed_terminal,
alg2_e_out_preview_terminal, alg2_e_out_rejected_terminal,
alg2_e_out_cancel_terminal, alg2_e_out_conflict_terminal,
alg2_e_out_blocked_terminal, alg2_e_out_failed_terminal,
alg2_e_out_indeterminate_terminal, alg2_e_out_bridge_terminal
```

Their exact from/guard/to values are read from the frozen scene and duplicated as
independent literals in the Task 7 oracle; payload type is `RunOutcome`, producer
and consumer are `M`, and every target is `alg2_m_terminal`. Task 6 adapter→freeze
rows remain owned by `TASK6_M_ADAPTER_TRIPLES` and
`TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS`; Task 7 stores and checks their digest,
not a second copy.

The validator must own a deep-frozen literal oracle and compare the manifest and
scene independently. Never construct the oracle from `manifest.task7Contracts`;
scene+manifest double drift must still fail.

## Task 6 forward-compatible immutability

Do not change the frozen Task 6 constants: 9,120 total, 2,304 baseline, 6,816
generated, or the existing manifest/task6 oracle hashes.

Use a private literal set containing exactly the 18 new Task 7 IDs. Build a
Task-6-only slice by erasing those IDs. Partial presence (1–17) fails with a
stable `TASK6_KNOWN_TASK7_EXTENSION_PARTIAL`; a rogue future element is not
erased and therefore fails count/hash checks.

Task 7 also changes exactly one earlier label. Before hashing the Task 6 slice,
reverse-normalise only this exact approved overlay:

```text
alg2_m_out_bridge-label
new text/originalText:
  RunOutcomeProjection.BRIDGE_PARTIAL\nfrom verified Task 6 resource truth
frozen Task 6 text/originalText:
  DecisionResult.BRIDGE_PARTIAL
```

The reverse normaliser must accept only the exact new value when all 18 Task 7
IDs are present; any other edit fails. It may not be a regex, prefix, range or
generic text normaliser.

For the full Task 6 slice, normalise `alg2_zone_contracts` to width 11,600 and
height 60,560. The original isolated raw ordered SHA-256 remains a diagnostic:

```text
3367380a5d0c3f71f176aa840f0616f6c9048b7ee497b60fd7b0bd16f0eb6612
```

Live Excalidraw updates may change only the nonsemantic history fields
`version`, `versionNonce`, and `updated` on the two approved in-place elements
`alg2_zone_contracts` and `alg2_m_out_bridge-label`. The authoritative
cross-export digest therefore removes exactly those three fields only from
those two IDs after suffix erasure, label reverse-overlay and zone
normalisation. Every field, including those three history fields, remains
byte-frozen on each of the other 9,118 elements. The digest must equal:

```text
241ce29a3eae15cce8d80df98df327395de5b90124fdcb6ecd11322eb7d924f3
```

Do not strip or normalise `index`, geometry, binding data, style, seed, IDs,
types, deletion/group/frame/link state, or any other field. The isolated file
must additionally keep the original raw digest until the exact approved overlay
is applied; the active export is compared through the canonical digest above.

The ordered `{id,type}` digest of the frozen 9,120 is:

```text
7b4b760fd904e5274bd040a39b297e871d7a542f708c1970c3a04ad9b6ba544b
```

Keep the old 2,304-element baseline hash check on the erased/reverse-normalised
slice, including its Task 5 zone and result-gate normalisation. Keep the result
gate at its exact 20 ordered bindings. Zone height is exactly 60,560 with zero
Task 7 elements and exactly 74,720 with all 18; no `>=` or range check.

Task 7 requires the raw suffix order exactly. Insert/reorder/duplicate/additive
elements cannot pass by erasure.

Freeze scene-level metadata too: `type="excalidraw"`, `version=2`,
`source="mcp-excalidraw-server"`, `appState` exactly
`{viewBackgroundColor:"#ffffff",gridSize:null}`, and no `files` property. The
current `appState` digest is
`cef945ba86e0681f07d84da4dc558eb7f7052c1182b899ad2000c6f579a3415b`.

## Validator interface and stable failures

Add:

```js
validateTask7Contracts(scene, graph, manifest) -> Issue[]
```

Use a new `validate-algorithm-v0.2.task7-oracle.mjs` for literal independent
data and a new `validate-algorithm-v0.2.task7.mjs` for malformed-safe validation.
Hook it into the runner and façade. Shape-check `task7Contracts` when present;
absence is a semantic `TASK7_MANIFEST_CONTRACT_MISSING`, not an internal crash.

Validate exact suffix/order, scene counts, box geometry/style, label literals and
reciprocal binding, zero executable edges, passive membership, closed manifest
keys, exact type/member/discriminant arrays, existing boundary edge references,
legend and emitted terminal union, owner preservation, invariants, traces, metrics,
tripwires, circuit semantics, saga references, zone, and the approved label
overlay.

## Task 7 contract hardening v9

`task7Contracts.schemaVersion` is exactly `task7-contracts-v9`. The public type
registry is closed at 48/48 and adds `InteractionProfile` to the run group while
preserving `CheckpointIssueAuthority`, `CheckpointPersistenceReceipt` and
`NonceConsumptionReceipt` in their exact run/commit positions above. Runtime
checkpoint and nonce stores use these public descriptors; they may not maintain
private field arrays that drift from the manifest/oracle.

For every exact record, required and optional keys preserve declared order.
Optional fields accept the complete legal powerset, not only none/all. This is
exhaustively tested at least for `RunState`, `EventHeader` and `DesignASTNode`;
unknown fields, a missing required field, a wrong primitive or wrong key order
still fail closed.

Every public field whose name ends in `Hash` uses the closed canonical digest
format: exactly 64 lowercase hexadecimal SHA-256 characters. A self-hash equals
SHA-256 of its complete exact ordered preimage excluding only itself. Arbitrary
nonempty strings, uppercase digests, short/long digests and correctly formatted
but wrong preimages fail.

Every public plural field whose name ends in `Hashes` is a nonempty ordered tuple
whose every member uses the same exact lowercase SHA-256 digest format. This
applies to `destinationHashes`, `sourceFrameHashes`, `dependencyHashes` and any
analogous present or future registry field; generic string-array acceptance is
forbidden.

Coverage is honest: a registry entry marked `semantic` enforces its cross-field
rules, while a shape-only entry is marked `shape`. In particular:

- `CCommitDominanceProof` binds the exact typed 13-receipt descriptor chain,
  receipt-set, attempt/run/epoch/fence, approval, transaction, permit and
  authoritative nonce receipt; rehashing a forged ingress/success/predecessor
  grants no credit;
- `VerifiedResumeEnvelope` binds typed/hash-valid causally ordered control
  receipts, exact route/proof, strictly increasing durable sequence and the
  authoritative current epoch/store;
- `CanonicalVersionTruth` rejects impossible CHANGED/LOOKUP/NOT_STARTED/UNKNOWN
  combinations and enforces PRE_CANONICAL_COMMIT/NOT_STARTED literally;
- `DecisionResult` binds each status to compatible canonical truth, required
  nonempty receipt/diagnostic/conflict tuples, and matching commit/version IDs;
- `RunOutcome` binds terminal code and payload form to resource/canonical truth,
  including design versus non-design COMMITTED and exact PRE/UNRESOLVED/POST
  identities; `BRIDGE_PARTIAL` additionally enforces the exact seven source
  projection/resource/canonical receipt correlations above;
- `MOwnedRunOutcomeProjection` validates an exact closed projection row and its
  complete ordered self-hash;
- `InteractionProfile` validates all five independent axes, per-axis provenance
  and confidence, update boundary, exact self-hash and current nonrelaxable
  safety/value/high-impact approval policy bindings.

## Required mutations and properties

Tests must reject at least:

- any v9→v8 schema downgrade, removal/reorder/drift of `InteractionProfile` or
  any of the exact three public authority/receipt types, either v9 label update,
  or any node/edge/count drift;
- every missing/extra/partial optional-key combination error, every invalid
  digest format/preimage and every empty/non-digest plural `*Hashes` member;
- an approval whose actual touched member/property path lies outside scope, an
  unverified authorisation receipt ID, or a verifier bound to another transaction;
- a checkpoint authority with stale/revoked/expired grant, wrong request/proof,
  noncausal event, decreasing run/dominance/intent/cancel epoch, reused checkpoint
  ID with changed content, non-authoritative persistence receipt or proof replayed
  through another store;
- a nonce receipt with wrong state/hash/key/permit/transaction, caller-fabricated
  authority, two winners, nondeterministic replay or mismatch accepted as replay;
- every rehashed cross-field inconsistency in `CCommitDominanceProof`,
  `VerifiedResumeEnvelope`, `CanonicalVersionTruth`, `DecisionResult` and
  `RunOutcome` described above;
- `VerifiedResumeEnvelope` with an unknown nested authority-credit key, empty
  receipt/event ID, stale epoch/fence or malformed nested control hash;
- any illegal `BRIDGE_PARTIAL` phase/cause/resource/projection/canonical receipt
  cross-product, especially PRE/no-commit carrying CHANGED;
- a presence implementation whose unresolved/throwing persistence or local paint
  exception stops later paint, starts only in B, exceeds 1000ms, or buffers more
  than one latest persistence tick;
- an `InteractionProfile` with an unknown axis/source, empty provenance, invalid
  confidence/update boundary/self-hash, persona shortcut or weakened/mismatched
  safety/value/high-impact approval policy;
- remove, duplicate, rename, reorder or wrong-type every one of the 18 suffix IDs;
- insert a suffix ID in the first 9,120 or append any extra element;
- mutate every box geometry/style and every label text/font/container/binding;
- add any arrow into/out of a passive contract, even with matching manifest drift;
- remove/add/rename/reorder any field, discriminant, invariant, trace, metric,
  tripwire, status or outcome;
- same-token scene+manifest double drift;
- preserve an edge ID while changing its endpoint, guard, payload type,
  producer/consumer, order or multiplicity;
- dispatch with a stale/mismatched `ModelDispatchPermit`, or let a fallback use a
  different payload/route from its `EgressBundle.ALLOWED` binding;
- `BRIDGE_PARTIAL` in `DecisionResult`, or the old bridge label;
- treat `CONFLICT` or any `AWAITING_*` as terminal;
- add a second canonical writer or terminal owner;
- add `overallScore` or allow hard-fail compensation;
- omit required validator check/result, or map ERROR/UNKNOWN/timeout/missing to PASS;
- omit approval binding hashes/scope/expiry;
- omit `transactionHash`/`authorisationBindingHash`, or force UNKNOWN canonical
  truth into a plain boolean;
- exercise every exact checkpoint profile with receipt lengths 0/3/5/7 and all
  five exact resume-route bindings (including both C_RESTART routes);
  reject missing/extra/reordered/duplicate/future receipts, wrong receipt node,
  a proof replayed on another source/resume edge, guard, target or profile,
  stale checkpoint/predecessor/current run epoch, non-`+1` resumed epoch,
  missing/replayed/wrong-profile activation receipt, proof-only resume,
  intent ID+sequence+hash/cancel epoch/grant revocation or expiry,
  nonmonotonic durable sequence, a receipt from another run/epoch/revision or a
  receipt completed at/after the checkpoint sequence;
- resume C without proof on either generic ingress (`alg2_e_resume_c` and
  `alg2_e_async_resume_c`) or any specialised ingress; let RECONNECT increment
  epoch or grant credit, let TAKE_OVER cross into C without a later RESUME, or
  break the control chain in RESUME, RECONNECT→RESUME, TAKE_OVER→RESUME or
  TAKE_OVER→RECONNECT→RESUME;
- splice a dominator receipt from another attempt/fence/dominance epoch, mutate
  ingress or success edge/guard, ordinal, predecessor/root hash or durable order;
  fabricate current `visitedNodes` without receipts; omit any of the exact 13
  descriptor receipts or the final transaction/approval-bound
  `CCommitDominanceProof` and prove `alg2_c_cm100` remains unreachable;
- omit/mutate permit acquisition event/sequence, observed cancel sequence,
  breaker version/state or nonce reservation; duplicate acquisition, fulfil a
  different permit at CM100, or collapse pre/post-permit cancellation ordering;
- reproduce the raw-topology guard-switch witness
  `A AWAITING -> M READY -> B CANCEL -> async PAUSE -> saved C ->
  RESUME_APPROVAL -> approval -> commit`; selector/state correlation plus durable
  checkpoint proof must reject it;
- remove saga idempotency/deadline/resource/receipt/recovery truth;
- point `sagaOraclePaths` at an existing but semantically wrong Task 6 contract;
- claim `GLOBAL_ATOMIC`, blind-retry UNKNOWN, or collapse delivery-admin/domain truth;
- let breaker OPEN/HALF_OPEN reach canonical or any of the exact 37 closed-only
  targets, suppress a required safety-evidence settlement, reclassify one of the
  exact 80 targets, let provider timeout count as a verified security violation,
  downgrade telemetry classification, or log raw confidential data;
- map BRF external code commit to design CHANGED, collapse BRR PARTIAL PRE/POST
  truth, move unresolved C into PARTIAL, collapse RB/BRR INDETERMINATE
  PRE/UNRESOLVED/POST truth, admit MM/pending/admin into RunOutcome, or alter
  any closed `MOwnedRunOutcomeProjection` row;
- alter/reorder any non-approved Task 1–6 element;
- set a contract card `isDeleted`, angle/frame/group/link/index or extra binding
  incorrectly;
- alter scene `type/version/source/appState`, or add a hidden `files` payload;
- change only volatile Excalidraw history metadata and prove the canonical digest
  is stable on either approved overlay element while the same change on, for
  example, `alg2_m_terminal.version` fails; any nonvolatile change still fails;
- change/add/reorder result-gate bindings;
- use a regex/prefix allowlist that hides a rogue future element.

Strong deterministic properties: exact Task 7 erasure is idempotent; erased and
reverse-normalised scene reproduces count 9,120 and canonical SHA above; any nonallowlisted
insertion survives erasure and breaks the frozen slice; every single oracle
descriptor mutation is detected; arrows/result-gate/canonical owner/terminal owner
are preserved; breaker OPEN/HALF_OPEN removes canonical permit and the exact 37
domain/dispatch targets while retaining the exact safety-evidence and permitted
reconciliation classes plus lookup/reconcile/audit/read/draft capability.
The breaker property must project the real `alg2_e_c_permit_acquired` edge and
the Task 6 effect-fence oracle, not merely compare a static capability label list.

Do not add a root `fast-check` dependency solely for these documentation tests;
an exhaustive deterministic mutation matrix is sufficient and avoids scope creep.

## Acceptance

Run focused Task 7 tests first, then Task 6 contract/quality/mutation seams, then
every `validate-algorithm-v0.2*.test.mjs`, and finally the CLI with the supported
Node 20 runtime. Record fresh command output and hashes.

The final CLI target is exactly:

```json
{"ok":true,"nodes":1313,"edges":3253,"issues":[]}
```

Additional raw QA: 9,138/9,138 unique IDs; 3,253 bidirectionally bound and
labelled arrows; exact 9 label-only reciprocal bindings; zero Task 7 arrow; zero
shape overlap/arrow-through/false-transition caused by the new cards; roughness 0;
all new labels font family 3 and size 14; Task 6 neutral crossing inventory and
physical graph unchanged.

Only after offline tests and independent review pass may the root agent update the
active Excalidraw canvas. Active sync must append only the exact 18 new IDs,
update only the approved existing bridge/outcome labels and the existing zone
height by ID, export again,
prove isolated semantic parity and legacy preservation, then snapshot. Never
replace/clear the canvas and never upsert all 9,138 algorithm elements.
