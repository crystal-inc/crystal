function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) deepFreeze(member);
    Object.freeze(value);
  }
  return value;
}

export const TASK7_ELEMENT_ORDER = deepFreeze([
  "alg2_contract_run", "alg2_contract_run-label",
  "alg2_contract_context", "alg2_contract_context-label",
  "alg2_contract_candidate", "alg2_contract_candidate-label",
  "alg2_contract_patch", "alg2_contract_patch-label",
  "alg2_contract_evaluation", "alg2_contract_evaluation-label",
  "alg2_contract_commit", "alg2_contract_commit-label",
  "alg2_contract_saga", "alg2_contract_saga-label",
  "alg2_invariants", "alg2_invariants-label",
  "alg2_observability", "alg2_observability-label",
]);

export const TASK7_LABELS = deepFreeze({
  alg2_contract_run: `RUN / EVENT CONTRACT
RunState: principal + grant/hash/expiry/revocation · ACTIVE RunStatus | TERMINAL outcome
run/revision/sequence/hash · runEpoch/cancelEpoch · base/dependencies/policy
branches/checkpoint · cost ledger · durable sequence/ACK · exactly-one terminal ref
EventHeader: event/run/sequence/durable/time + exact revision/cancel/base/policy fences
server-monotonic sequence · heartbeat ephemeral · terminal durable
CheckpointIssueRequest + CheckpointIssueAuthority → atomic issue+persist → DurableCheckpointProof + CheckpointPersistenceReceipt; same request replay=idempotent; changed request=CONFLICT; non-monotonic/non-causal=reject
Run acceptance starts synchronous local UI paint ≤1000ms independent of tool/model/persistence; async persistence is coalesced/backpressured and cannot stop paint
InteractionProfile adapts autonomy · computePriority · diversity · explanationDepth · approvalRiskTolerance with preference/inference provenance; never relaxes safety/value/high-impact approval`,
  alg2_contract_context: `CONTEXT CONTRACT
EvidenceBackedRecord<T>: value · DECLARED|OBSERVED|INFERRED|PROPOSED
CURRENT|STALE|CONFLICTING|REDACTED|UNKNOWN · source/version · authority/freshness/scope
dependencies · lineage · evidence/counterexamples · confidence?
ContextResult: READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED
DS: TRUSTWORTHY_DS | LATENT_ONLY | NO_EXISTING_DS
CreativeContext: scoped references/negative scope · licence/purpose/doNotCopy/transform
4 preference modalities · consistency≠quality/debt · pre-reference direction`,
  alg2_contract_candidate: `GENERATION / CANDIDATE CONTRACT
GenerationJob binds run/revision/cancel/base/branch + plan/context/allowed operations
EgressDecision: ALLOWED | LOCAL_ONLY | AWAITING_EXPANSION_APPROVAL | DENIED | ABSTAINED
remote dispatch requires current EgressBundle hash + ModelDispatchPermit; critical omissions=[]
Frame: BEGIN|DELTA|COMPLETE|ERROR; fence CURRENT|DUPLICATE|STALE|GAP|MALFORMED|OVERSIZE
partial/malformed never mutates · typed JSON outer envelope · DSL only in InsertSubtree
CandidateSet: CANDIDATES | AWAITING_SELECTION | PARTIAL_VALID | CONFLICT | ABSTAINED | FAILED
immutable hashes/sets/provenance/cost/recovery · no approval/commit authority`,
  alg2_contract_patch: `DESIGN AST / PATCH CONTRACT
DesignAST: typed node/props/bindings/layout/responsive/state · stable/temp IDs · source spans
no JS/eval/runtime code/arbitrary CSS/query-by-name apply
ApplyDesignPatchArgs binds schema + all run/revision/cancel/branch/base fences + idempotency
PatchSet primitives: TEST | ADD_ENTITY | REMOVE_ENTITY | SET_PROPERTY | MOVE_ENTITY
BIND_REFERENCE | UNBIND_REFERENCE
dependency groups · read/write/touched · preconditions · preserve invariants
inverse/ReversibilityContract · provenance · immutable hash · draft-only atomic batch`,
  alg2_contract_evaluation: `VALIDATION / APPROVAL CONTRACT
ValidatorResult: PASS | FAIL | SKIPPED | UNKNOWN | ERROR + applicability/evidence/version/hashes
ValidationBarrier: exact 13 required checks; every required terminal result before release
FAIL/SKIPPED/UNKNOWN/ERROR/TIMEOUT/MISSING never becomes PASS
EvaluationVector: named constructs · hard failures · regressions · unknowns · review · uncertainty
NO overallScore · NO scalar compensation
ApprovalBinding: exact transaction/patch/preview/diff/vector/dependency/readset/policy/grant/
revision/destination/reversibility hashes + scope/authority/expiry`,
  alg2_contract_commit: `TRANSACTION / RESULT / OUTCOME CONTRACT
CommitTransaction immutable: base + patch + validation + evaluation + approval binding
read/touched/dependency/policy/grant/intent hashes · idempotency · transactionHash
CommitPermit binds exact transactionHash + authorisationBindingHash
CanonicalVersionTruth: CHANGED(receipt) | UNCHANGED(lookup) | UNKNOWN(reconciliation)
DecisionResult: exact 8 C outcomes; BRIDGE_PARTIAL impossible
RunOutcome: exact 11 M-owned terminal codes; resource truth preserved
persisted COMMITTED remains authoritative · alg2_m_terminal emits exactly once
CM090 atomically reserves nonce + persists acquisition/CommitPermit; CM100 requires authoritative NonceConsumptionReceipt for same permit/hash/nonce; one winner, exact replay same receipt, mismatch conflict`,
  alg2_contract_saga: `OUTBOX / SAGA CONTRACT
SagaContract: machine · source outbox · command/step · bounded attempt/deadline
stable idempotency/effect identity · delivery/lease epoch · resource states · receipts/recovery
ResourceState: KNOWN_COMMITTED | KNOWN_NOT_COMMITTED | UNKNOWN
Task6 output: FINAL | NONTERMINAL | DELIVERY_ADMIN; MM forbids NONTERMINAL
per-resource atomicity only · UNKNOWN→authoritative lookup · never blind write
frozen result/pending/admin truth remain disjoint · no saga emits M RunOutcome`,
  alg2_invariants: `GLOBAL INVARIANTS
I01 sole canonical writer · I02 no partial-frame mutation · I03 no stale/cancelled/unapproved commit
I04 no authority from content · I05 no identity laundering · I06 no scalar compensation
I07 no provenance-free durable memory · I08 no destructive rollback
I09 no fake cross-system atomicity · I10 no hidden roundtrip loss
I11 no partial canonical commit · I12 native fenced control incl reconnect/dependency change
I13 no fake automated full-quality pass · I14 no aesthetic auto-approval
I15 no approval TOCTOU · I16 render/preview/heartbeat is not state`,
  alg2_observability: `OBSERVABILITY / SECURITY CONTRACT
Trace: run · revision · branch · work unit · frame · patch · validator · approval · transaction · saga
Required metrics: heartbeat gap · checkpoint cadence · late quarantine · cancel-to-stop · cost truth
retry/exhaustion · validation coverage · conflict/rebase · ambiguous commit · outbox · stale approval · bridge partial
Extensions: provider TTFT/tool validity · request→checkpoint · commit latency · steer→fence
telemetry classification monotonic · no raw prompt/content/reasoning/secret/PII/reference bytes
Tripwire: COMPILER_INTEGRITY | PROTECTED_SCOPE | IDENTITY_LAUNDERING | COMMIT_INVARIANT
CLOSED writes only after fences · OPEN/HALF_OPEN deny domain writes; lookup/reconcile/audit/read allowed`,
});

const geometry = [
  ["alg2_contract_run", 14480, 79200, 5400, 2440, "#0c8599"],
  ["alg2_contract_context", 20120, 79200, 5400, 2440, "#2b8a3e"],
  ["alg2_contract_candidate", 14480, 81960, 5400, 2440, "#7048e8"],
  ["alg2_contract_patch", 20120, 81960, 5400, 2440, "#1971c2"],
  ["alg2_contract_evaluation", 14480, 84720, 5400, 2440, "#e8590c"],
  ["alg2_contract_commit", 20120, 84720, 5400, 2440, "#d9480f"],
  ["alg2_contract_saga", 14480, 87480, 5400, 2440, "#5f3dc4"],
  ["alg2_invariants", 20120, 87480, 5400, 2440, "#e03131"],
  ["alg2_observability", 14480, 90240, 11040, 2440, "#495057"],
];

const physicalElements = [];
for (const [cardIndex, [id, x, y, width, height, strokeColor]] of geometry.entries()) {
  const shapeOrdinal = cardIndex * 2 + 1;
  const labelOrdinal = shapeOrdinal + 1;
  const labelId = `${id}-label`;
  physicalElements.push({
    id,
    type: "rectangle",
    x,
    y,
    width,
    height,
    angle: 0,
    backgroundColor: "#ffffff",
    boundElements: [{ id: labelId, type: "text" }],
    fillStyle: "solid",
    frameId: null,
    groupIds: [],
    index: `t700000${String(shapeOrdinal).padStart(2, "0")}`,
    isDeleted: false,
    link: null,
    locked: false,
    opacity: 100,
    roughness: 0,
    roundness: { type: 3 },
    seed: 170000000 + shapeOrdinal,
    strokeColor,
    strokeStyle: "solid",
    strokeWidth: 2,
    updated: 1807000000000 + shapeOrdinal,
    version: 1,
    versionNonce: 270000000 + shapeOrdinal,
  });
  physicalElements.push({
    id: labelId,
    type: "text",
    x: x + 10,
    y: y + 170,
    width: width - 20,
    height: 2100,
    angle: 0,
    autoResize: true,
    backgroundColor: "transparent",
    boundElements: null,
    containerId: id,
    fillStyle: "solid",
    fontFamily: 3,
    fontSize: 14,
    frameId: null,
    groupIds: [],
    index: `t700000${String(labelOrdinal).padStart(2, "0")}`,
    isDeleted: false,
    lineHeight: 1.25,
    link: null,
    locked: false,
    opacity: 100,
    originalText: TASK7_LABELS[id],
    roughness: 0,
    roundness: null,
    seed: 170000000 + labelOrdinal,
    strokeColor,
    strokeStyle: "solid",
    strokeWidth: 1,
    text: TASK7_LABELS[id],
    textAlign: "center",
    updated: 1807000000000 + labelOrdinal,
    version: 1,
    versionNonce: 270000000 + labelOrdinal,
    verticalAlign: "middle",
  });
}

export const TASK7_SCENE_ELEMENTS = deepFreeze(physicalElements);

const variant = (kind, requiredFields, forbiddenFields, rules = []) => ({
  kind,
  requiredFields,
  forbiddenFields,
  rules,
});

const boundary = (edgeId, from, guard, to, payloadType, producer, consumer) => ({
  edgeId, from, guard, to, payloadType, producer, consumer,
});

const terminal = (edgeId, from, guard) =>
  boundary(edgeId, from, guard, "alg2_m_terminal", "RunOutcome", "M", "M");

const CONTEXT_COMMON = ["bundleId", "bundleHash", "formalFactRefs", "latentCandidateRefs", "conflictRefs", "unknownRefs", "creativeContextRef", "missingRequirementIds", "allowedActions", "forbiddenActions"];
const DECISION_COMMON = ["resultId", "runId", "transactionId?", "candidateIds", "validationResultIds", "approvalIds", "conflictIds", "diagnosticIds", "reviewRequirementIds", "auditEventIds", "outboxIds", "recoveryOptions", "canonicalVersionTruth", "resultHash"];
const RUN_OUTCOME_COMMON = ["outcomeId", "runId", "attemptId", "code", "canonicalVersionTruth", "derivedCanonicalVersionChanged", "resultIds", "candidateIds", "conflictIds", "diagnosticIds", "humanReviewRequirementIds", "recoveryOptions", "auditEventIds", "payload", "emittedAt", "outcomeHash"];
const DOMINATORS = ["alg2_c_preflight", "alg2_c_validation_barrier", "alg2_c_coverage", "alg2_c_ev030", "alg2_c_eligibility", "alg2_c_selection_binding", "alg2_c_preview_command", "alg2_c_ap_gate", "alg2_c_cm020", "alg2_c_cm040", "alg2_c_cm000", "alg2_c_cm030", "alg2_c_cm090"];
const DOMINATOR_DESCRIPTORS = [
  { nodeId: "alg2_c_preflight", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_entry_preflight"], allowedSuccessEdges: [["alg2_e_c_preflight_current", "CURRENT"]] },
  { nodeId: "alg2_c_validation_barrier", ingressMode: "ALL", ingressEdgeIds: ["alg2_e_c_validator_01_barrier", "alg2_e_c_validator_02_barrier", "alg2_e_c_validator_03_barrier", "alg2_e_c_validator_04_barrier", "alg2_e_c_validator_05_barrier", "alg2_e_c_validator_06_barrier", "alg2_e_c_validator_07_barrier", "alg2_e_c_validator_08_barrier", "alg2_e_c_validator_09_barrier", "alg2_e_c_validator_10_barrier", "alg2_e_c_validator_11_barrier", "alg2_e_c_validator_12_barrier", "alg2_e_c_validator_13_barrier"], allowedSuccessEdges: [["alg2_e_c_barrier_coverage", "all 13 required invocation IDs terminal"]] },
  { nodeId: "alg2_c_coverage", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_barrier_coverage"], allowedSuccessEdges: [["alg2_e_c_coverage_complete", "COMPLETE"]] },
  { nodeId: "alg2_c_ev030", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_review_binding_valid"], allowedSuccessEdges: [["alg2_e_c_hard_gate_pass", "PASS"]] },
  { nodeId: "alg2_c_eligibility", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_post_normal", "alg2_e_c_compare_strict"], allowedSuccessEdges: [["alg2_e_c_eligibility_cardinality", "all hard/manual/scope/frozen-hash gates satisfied"]] },
  { nodeId: "alg2_c_selection_binding", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_cardinality_one", "alg2_e_c_pairwise_selected", "alg2_e_c_value_select", "alg2_e_c_pareto_one"], allowedSuccessEdges: [["alg2_e_c_selection_preview", "exact selection binding current"]] },
  { nodeId: "alg2_c_preview_command", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_preview_payload_command"], allowedSuccessEdges: [["alg2_e_c_preview_all", "ACCEPT_ALL"]] },
  { nodeId: "alg2_c_ap_gate", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_approval_not_required", "alg2_e_c_approval_command_approve"], allowedSuccessEdges: [["alg2_e_c_ap_gate_current", "CURRENT_VALID"]] },
  { nodeId: "alg2_c_cm020", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_ap_gate_current", "alg2_e_c_cas_retry"], allowedSuccessEdges: [["alg2_e_c_heads_concurrency", "authoritative heads reloaded immediately before preparation"]] },
  { nodeId: "alg2_c_cm040", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_heads_concurrency"], allowedSuccessEdges: [["alg2_e_c_concurrency_unchanged", "UNCHANGED"], ["alg2_e_c_concurrency_nonnormative", "NONNORMATIVE_ALLOWED"]] },
  { nodeId: "alg2_c_cm000", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_concurrency_unchanged", "alg2_e_c_concurrency_nonnormative"], allowedSuccessEdges: [["alg2_e_c_idempotency_miss", "MISS"]] },
  { nodeId: "alg2_c_cm030", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_idempotency_miss"], allowedSuccessEdges: [["alg2_e_c_fence_current", "CURRENT"]] },
  { nodeId: "alg2_c_cm090", ingressMode: "ONE_OF", ingressEdgeIds: ["alg2_e_c_fence_current", "alg2_e_c_permit_lookup_acquired", "alg2_e_c_persist_retry"], allowedSuccessEdges: [["alg2_e_c_permit_acquired", "PERMIT_ACQUIRED"]] },
];
const CHECKPOINT_PROFILES = [
  { name: "C_RESTART", checkpointKind: "C_RESTART", sourceCheckpointEdgeId: "alg2_e_pause_c", allowedResumeRouteIds: ["C_RESTART_GENERIC", "C_RESTART_ASYNC"], status: "PAUSED", receiptNodeIds: [] },
  { name: "C_MANUAL_REVIEW", checkpointKind: "C_MANUAL_REVIEW", sourceCheckpointEdgeId: "alg2_e_c_manual_checkpoint", allowedResumeRouteIds: ["C_MANUAL_REVIEW"], status: "AWAITING_MANUAL_REVIEW", receiptNodeIds: DOMINATORS.slice(0, 3) },
  { name: "C_VALUE_POLICY", checkpointKind: "C_VALUE_POLICY", sourceCheckpointEdgeId: "alg2_e_c_value_request_checkpoint", allowedResumeRouteIds: ["C_VALUE_POLICY"], status: "AWAITING_SELECTION", receiptNodeIds: DOMINATORS.slice(0, 5) },
  { name: "C_APPROVAL", checkpointKind: "C_APPROVAL", sourceCheckpointEdgeId: "alg2_e_c_approval_wait", allowedResumeRouteIds: ["C_APPROVAL"], status: "AWAITING_APPROVAL", receiptNodeIds: DOMINATORS.slice(0, 7) },
];
const RESUME_ROUTES = [
  { routeId: "C_RESTART_GENERIC", checkpointKind: "C_RESTART", resumeEdgeId: "alg2_e_resume_c", resumeGuard: "RESUME(decision checkpoint)", resumeTargetNodeId: "alg2_m_call_c" },
  { routeId: "C_RESTART_ASYNC", checkpointKind: "C_RESTART", resumeEdgeId: "alg2_e_async_resume_c", resumeGuard: "saved stage=C", resumeTargetNodeId: "alg2_m_call_c" },
  { routeId: "C_VALUE_POLICY", checkpointKind: "C_VALUE_POLICY", resumeEdgeId: "alg2_e_c_resume_value_policy", resumeGuard: "RESUME_VALUE_POLICY", resumeTargetNodeId: "alg2_c_value_policy" },
  { routeId: "C_MANUAL_REVIEW", checkpointKind: "C_MANUAL_REVIEW", resumeEdgeId: "alg2_e_c_resume_manual_review", resumeGuard: "RESUME_MANUAL_REVIEW", resumeTargetNodeId: "alg2_c_manual_resume_command" },
  { routeId: "C_APPROVAL", checkpointKind: "C_APPROVAL", resumeEdgeId: "alg2_e_c_resume_approval", resumeGuard: "RESUME_APPROVAL", resumeTargetNodeId: "alg2_c_approval_command" },
];
const PROJECTION_FIXED_ROWS = [
  ["RB", "FULL_LOCAL_ROLLBACK", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"], ["RB", "SELECTIVE_ROLLBACK", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"], ["RB", "CONFLICT", "CONFLICT_OPEN", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"], ["RB", "IMPOSSIBLE", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"], ["RB", "BLOCKED", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"], ["RB", "FAILED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"], ["RB", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["BRF", "SUCCEEDED", "COMMITTED.NON_DESIGN_RESOURCE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "CONFLICT", "CONFLICT_OPEN", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "SUCCEEDED", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_C_COMMIT_RECEIPT"], ["BRR", "FAILED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"], ["BRR", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"],
].map(([machine, resultType, runOutcomeCode, canonicalTruthRule]) => ({ machine, resultType, projectionCase: "FIXED", runOutcomeCode, canonicalTruthRule }));
const PROJECTION_TRUTH_CASES = [
  ["RB", "COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"], ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"], ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"], ["RB", "INDETERMINATE:NO_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"], ["RB", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_RECONCILIATION_RECEIPTS"], ["RB", "INDETERMINATE:POST_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["BRF", "PARTIAL:PRE_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "PARTIAL:POST_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "INDETERMINATE:PRE_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "INDETERMINATE:CODE_COMMIT_UNRESOLVED", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "INDETERMINATE:POST_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"], ["BRF", "FAILED:AFTER_PERMIT_NO_CODE_COMMIT", "FAILED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "PARTIAL:PRE_C_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"], ["BRR", "PARTIAL:POST_C_COMMIT", "BRIDGE_PARTIAL", "CHANGED_FROM_C_COMMIT_RECEIPT"], ["BRR", "INDETERMINATE:PRE_C_START", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"], ["BRR", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_C_RECONCILIATION"], ["BRR", "INDETERMINATE:POST_C_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_C_COMMIT_RECEIPT"], ["BRR", "CONFLICT:PRE_C_COMMIT", "CONFLICT_OPEN", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
].map(([machine, projectionCase, runOutcomeCode, canonicalTruthRule]) => ({
  machine,
  resultType: projectionCase.split(":", 1)[0],
  projectionCase,
  runOutcomeCode,
  canonicalTruthRule,
}));
const EFFECT_CAPABILITY_BY_TARGET = [
  ["alg2_mm_persist", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_mm_cache_invalidation", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_mm_cache_queue_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_postpersist_obligation_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_call_c", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_resume_c", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_compensate", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_postcommit_residual_resolution", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_repo_permit", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_code_commit", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_mapping_outbox_ensure", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_mapping_claim", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_mapping_update", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_mapping_internal_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_mapping_retry_exhaustion_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_mapping_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_remainder_observation_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_mapping_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_mapping_governance_cas", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_compensation_permit", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_compensate_code", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_recovery_resolution", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_call_c", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_resume_c", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_mapping_outbox_receipt_claim", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_mapping_claim", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_mapping_update", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_mapping_internal_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_mapping_retry_exhaustion_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_mapping_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_remainder_observation_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_mapping_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_mapping_governance_cas", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_recovery_resolution", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_causal_rollback_plan", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_result_receipt", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_ack", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_dead_letter", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_enqueue_resume_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_mm_enqueue_retry_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_mm_enqueue_replay_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_enqueue_resume_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_enqueue_retry_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_rb_enqueue_replay_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_enqueue_resume_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_enqueue_retry_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brf_enqueue_replay_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_enqueue_resume_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_enqueue_retry_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_enqueue_replay_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_enqueue_rb_recovery_outbox", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_mm_confirmation_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_selection_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_loss_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_code_approval_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_transform_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_loss_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_postcommit_reauthorization_checkpoint", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_delivery_termination_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_delivery_termination_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_delivery_termination_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_delivery_termination_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_mm_ack_reconcile_admin_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_rb_ack_reconcile_admin_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_ack_reconcile_admin_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brr_ack_reconcile_admin_settlement", "SAFETY_EVIDENCE_WRITE"],
  ["alg2_brf_repo_permit_unresolved_continuation", "RECONCILIATION_CONTROL_WRITE"],
  ["alg2_brf_mapping_ack_recovery_generation_cas", "RECONCILIATION_CONTROL_WRITE"],
  ["alg2_brr_mapping_ack_recovery_generation_cas", "RECONCILIATION_CONTROL_WRITE"],
  ["alg2_brf_domain_recovery_generation_cas", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
  ["alg2_brr_domain_recovery_generation_cas", "CLOSED_ONLY_DOMAIN_OR_DISPATCH"],
].map(([targetNodeId, capabilityClass]) => ({ targetNodeId, capabilityClass }));

export const TASK7_MANIFEST_CONTRACT = deepFreeze({
  schemaVersion: "task7-contracts-v9",
  elementOrder: TASK7_ELEMENT_ORDER,
  groups: {
    run: ["RunState", "EventHeader", "InteractionProfile", "DominanceFence", "NodeReceipt", "CheckpointIssueRequest", "CheckpointIssueAuthority", "CheckpointPersistenceReceipt", "CheckpointAccessRequest", "CheckpointObservationReceipt", "ResumeActivationReceipt", "ResumeRouteBinding", "VerifiedResumeEnvelope", "VerifiedExecutionReceiptSet", "CCommitDominator", "CCommitDominatorReceiptDescriptor", "CCommitDominanceProof", "DurableCheckpointProof"],
    context: ["EvidenceBackedRecord", "ContextResult", "DesignSystemAvailability", "CreativeContext"],
    candidate: ["GenerationJob", "EgressBundle", "EgressDecision", "ModelDispatchPermit", "ModelFrame", "CompilerResult", "CandidateSetResult", "FrozenCandidate"],
    patch: ["DesignAST", "DesignASTNode", "ApplyDesignPatchArgs", "PatchSet"],
    evaluation: ["ValidatorResult", "ValidationBarrier", "EvaluationVector", "ApprovalBinding"],
    commit: ["CommitTransaction", "CommitPermit", "NonceConsumptionReceipt", "CanonicalVersionTruth", "DecisionResult", "RunOutcome", "MOwnedRunOutcomeProjection"],
    saga: ["SagaContract", "ResourceState", "Task6DeliveryAttemptOutput"],
    invariants: ["GlobalInvariant"],
    observability: ["TraceScope", "ObservabilityMetric", "SecurityTripwire", "WriteAdapterCircuit"],
  },
  types: {
    InteractionProfile: {
      fields: ["profileId", "runId", "autonomy", "computePriority", "diversity", "explanationDepth", "approvalRiskTolerance", "updateBoundary", "safetyPolicyHash", "valuePolicyHash", "highImpactApprovalPolicyHash", "profileHash"],
      axisFields: ["value", "source", "provenanceRefs", "confidencePpm"],
      axes: {
        autonomy: ["GUIDED", "COLLABORATIVE", "AUTONOMOUS"],
        computePriority: ["LATENCY", "BALANCED", "QUALITY"],
        diversity: ["FOCUSED", "BALANCED", "EXPLORATORY"],
        explanationDepth: ["MINIMAL", "STANDARD", "DEEP"],
        approvalRiskTolerance: ["CONSERVATIVE", "BALANCED", "PERMISSIVE"],
      },
      sources: ["EXPLICIT_PREFERENCE", "TASK_INFERENCE"],
      updateBoundaryFields: ["intentRevisionId", "intentRevisionSequence", "effectiveFromEventId", "effectiveFromDurableSequence"],
      rules: ["the five axes adapt independently and do not encode novice/pro personas", "every axis records explicit preference or task inference with provenance and bounded confidence", "updates take effect only at the declared authoritative boundary", "no axis relaxes safety, value policy or high-impact approval"],
    },
    RunState: {
      fields: ["runId", "requestId", "tenantId", "projectId", "principalId", "grantId", "grantHash", "grantExpiresAt", "grantRevocationVersion", "lifecycle", "runEpoch", "cancelEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "baseVersionId", "dependencySnapshotHash", "policyBundleVersion", "activeBranchIds", "lastStableCheckpointId?", "lastStableCheckpointProofRef?", "latestDurableSequence", "latestAckedDurableSequence", "costLedgerId", "createdAt", "updatedAt", "stateHash"],
      lifecycle: ["ACTIVE{status:RunStatus}", "TERMINAL{terminalOutcomeId}"],
      rules: ["sequence is server-authoritative and monotonic", "heartbeat/presence is ephemeral and never advances durable ACK", "presence starts at run acceptance; synchronous paint <=1000ms is independent of tool/model/persistence and async persistence is bounded/coalesced", "terminal emission is durable and exactly once"],
    },
    EventHeader: {
      fields: ["eventId", "runId", "sequence", "durable", "emittedAt", "runEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "baseVersionId", "branchId?", "checkpointId?", "causalEventIds", "policyBundleVersion"],
    },
    CCommitDominator: {
      members: DOMINATORS,
    },
    DominanceFence: {
      fields: ["fenceId", "dominanceEpoch", "runId", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "candidateId", "candidateHash", "patchSetId", "patchSetHash", "baseVersionId", "baseContentHash", "contextBundleId", "contextHash", "policyBundleVersion", "policyBundleHash", "dependencySnapshotId", "dependencySnapshotHash", "readSetId", "readSetHash", "fenceHash"],
      resetTriggers: ["rebase", "repair-child selection", "approval-limit change", "dependency change", "patch change", "base change", "context change", "policy change", "read-set change", "transaction replacement"],
      rules: ["fenceHash covers the ordered preimage excluding itself", "TAKE_OVER preserves the fence only while every stable input is byte-identical"],
    },
    NodeReceipt: {
      commonFields: ["receiptId", "nodeId", "runId", "runEpoch", "attemptId", "dominanceEpoch", "dominanceFenceHash", "ordinal", "ingressEdgeIds", "successEdgeId", "successGuard", "completedDurableEventId", "completedDurableSequence", "attemptRootHash", "chainKind", "receiptHash"],
      variants: [
        { kind: "ROOT", fields: ["receiptId", "nodeId", "runId", "runEpoch", "attemptId", "dominanceEpoch", "dominanceFenceHash", "ordinal", "ingressEdgeIds", "successEdgeId", "successGuard", "completedDurableEventId", "completedDurableSequence", "attemptRootHash", "chainKind", "receiptHash"], rules: ["ordinal=0"] },
        { kind: "SUCCESSOR", fields: ["receiptId", "nodeId", "runId", "runEpoch", "attemptId", "dominanceEpoch", "dominanceFenceHash", "ordinal", "ingressEdgeIds", "successEdgeId", "successGuard", "completedDurableEventId", "completedDurableSequence", "attemptRootHash", "chainKind", "receiptHash", "predecessorReceiptHash"], rules: ["ordinal>0", "predecessor hash and strictly increasing durable sequence"] },
      ],
    },
    CheckpointIssueRequest: {
      fields: ["requestId", "checkpointKind", "sourceCheckpointEdgeId", "runId", "checkpointRunEpoch", "dominanceEpoch", "dominanceFenceHash", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "status", "candidateId", "candidateHash", "patchSetId", "patchSetHash", "baseVersionId", "baseContentHash", "contextBundleId", "contextHash", "policyBundleVersion", "policyBundleHash", "dependencySnapshotId", "dependencySnapshotHash", "readSetId", "readSetHash", "certifiedNodeReceipts", "requestHash"],
      profiles: CHECKPOINT_PROFILES,
    },
    CheckpointIssueAuthority: {
      fields: ["proofId", "checkpointId", "checkpointHash", "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "checkpointDurableEventId", "checkpointDurableSequence", "issuedAt"],
      rules: ["exact request/proof binding", "grant is current, not revoked and not expired", "durable event and sequence are monotonic and causal", "authority identity is verified by the authoritative grant/issuance context"],
    },
    CheckpointPersistenceReceipt: {
      fields: ["receiptId", "requestId", "requestHash", "proofId", "proofHash", "runId", "checkpointRunEpoch", "checkpointId", "checkpointHash", "checkpointDurableEventId", "checkpointDurableSequence", "issuedAt", "state", "receiptHash"],
      state: "PERSISTED",
      rules: ["receiptHash covers the exact ordered preimage excluding itself", "only the authoritative checkpoint store may attest the matching persisted request and proof"],
    },
    CheckpointAccessRequest: {
      fields: ["requestId", "controlKind", "runId", "expectedCheckpointId", "expectedCheckpointHash", "expectedCheckpointRunEpoch", "requestedIntentRevisionId", "requestedIntentRevisionSequence", "requestedIntentRevisionHash", "requestedCancelEpoch", "principalId", "grantId", "grantHash", "requestedAt", "requestHash"],
      controlKind: ["RECONNECT", "TAKE_OVER"],
      rules: ["locates and validates a proof but grants no node, grant, approval or write credit"],
    },
    CheckpointObservationReceipt: {
      variant: "RECONNECT",
      fields: ["receiptId", "proofHash", "runId", "observedRunEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "checkpointId", "lastAckedDurableSequence", "replayFromSequence", "replayThroughSequence", "stateHash", "predecessorControlReceiptHash", "observedDurableEventId", "observedDurableSequence", "receiptHash"],
      rules: ["observedRunEpoch equals current stored runEpoch", "keeps epoch and dominance fence unchanged", "grants no authority or dominator credit"],
    },
    ResumeActivationReceipt: {
      commonFields: ["receiptId", "proofHash", "runId", "controlKind", "activationOrdinal", "predecessorRunEpoch", "resumedRunEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "predecessorControlReceiptHash", "activatedDurableEventId", "activatedDurableSequence", "receiptHash"],
      controlKind: ["RESUME", "TAKE_OVER"],
      variants: [
        { kind: "FIRST_ACTIVATION", additionalFields: [], rules: ["activationOrdinal=0", "predecessorRunEpoch=checkpointRunEpoch", "resumedRunEpoch=predecessorRunEpoch+1"] },
        { kind: "SUCCESSOR_ACTIVATION", additionalFields: ["priorActivationReceiptHash"], rules: ["activationOrdinal increments prior activation", "predecessorRunEpoch=prior.resumedRunEpoch", "resumedRunEpoch=predecessorRunEpoch+1"] },
      ],
    },
    ResumeRouteBinding: {
      fields: ["routeId", "checkpointKind", "resumeEdgeId", "resumeGuard", "resumeTargetNodeId"],
      rows: RESUME_ROUTES,
    },
    VerifiedResumeEnvelope: {
      fields: ["checkpointProof", "resumeRouteBinding", "orderedControlReceipts", "envelopeHash"],
      rules: ["every ordered control receipt recursively satisfies its exact closed public schema and strict hash before authority credit", "nonempty causal control chain ends in RESUME", "final resumed epoch equals current stored epoch", "route is exact and permitted by checkpoint proof", "proof, RECONNECT or TAKE_OVER alone cannot cross C resume"],
    },
    VerifiedExecutionReceiptSet: {
      variants: [
        { kind: "FRESH_ATTEMPT", fields: ["kind", "runId", "currentRunEpoch", "dominanceEpoch", "currentAttemptId", "dominanceFenceHash", "attemptRootHash", "orderedNodeReceipts", "receiptSetHash"] },
        { kind: "RESUMED_ATTEMPT", fields: ["kind", "runId", "currentRunEpoch", "dominanceEpoch", "currentAttemptId", "dominanceFenceHash", "attemptRootHash", "checkpointProofHash", "verifiedResumeEnvelopeHash", "orderedNodeReceipts", "receiptSetHash"] },
      ],
      rules: ["only verified causal NodeReceipts grant current-attempt dominator credit"],
    },
    CCommitDominatorReceiptDescriptor: {
      fields: ["nodeId", "ingressMode", "ingressEdgeIds", "allowedSuccessEdges"],
      rows: DOMINATOR_DESCRIPTORS,
    },
    CCommitDominanceProof: {
      commonFields: ["proofId", "kind", "runId", "currentRunEpoch", "dominanceEpoch", "currentAttemptId", "dominanceFenceHash", "verifiedExecutionReceiptSetHash", "orderedDominatorReceipts", "approvalBindingId", "approvalBindingHash", "transactionId", "transactionHash", "permitId", "permitHash", "proofHash"],
      variants: [
        { kind: "FRESH", additionalFields: [] },
        { kind: "RESUMED", additionalFields: ["checkpointProofHash", "verifiedResumeEnvelopeHash"] },
      ],
      rules: ["exact 13 descriptor receipts in order", "approval, transaction and permit hashes bind exactly", "raw node IDs and reachability grant zero credit"],
    },
    DurableCheckpointProof: {
      fields: ["proofId", "checkpointId", "checkpointHash", "checkpointKind", "sourceCheckpointEdgeId", "allowedResumeRouteIds", "runId", "checkpointRunEpoch", "dominanceEpoch", "dominanceFenceHash", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "stage", "status", "candidateId", "candidateHash", "patchSetId", "patchSetHash", "baseVersionId", "baseContentHash", "contextBundleId", "contextHash", "policyBundleVersion", "policyBundleHash", "dependencySnapshotId", "dependencySnapshotHash", "readSetId", "readSetHash", "checkpointDurableEventId", "checkpointDurableSequence", "certifiedNodeReceipts", "proofHash"],
      stage: "C",
      profiles: CHECKPOINT_PROFILES,
      rules: ["only facts known at checkpoint issuance", "proof hash covers complete ordered preimage excluding itself", "checkpoint receipts precede checkpoint durable sequence", "resume requires a separately verified route and activation chain", "proof restores no grant, approval, permit or write authority"],
    },
    EvidenceBackedRecord: {
      typeParameter: "T",
      fields: ["recordId", "value", "modality", "status", "sourceRef", "sourceVersion", "authority", "freshness", "applicableScope", "dependencyHashes", "lineage", "evidenceRefs", "counterexamples", "confidence?"],
      modality: ["DECLARED", "OBSERVED", "INFERRED", "PROPOSED"],
      status: ["CURRENT", "STALE", "CONFLICTING", "REDACTED", "UNKNOWN"],
    },
    ContextResult: {
      status: ["READY", "READY_WITH_GAPS", "AWAITING_CONTEXT_INPUT", "ABSTAINED", "BLOCKED"],
      variants: [
        variant("READY", CONTEXT_COMMON, ["partialBundleId", "partialBundleHash", "questionIds", "resumeToken", "reasonCode", "errorRefs", "recoveryOptions"], ["missingRequirementIds is exactly empty"]),
        variant("READY_WITH_GAPS", CONTEXT_COMMON, ["partialBundleId", "partialBundleHash", "questionIds", "resumeToken", "reasonCode", "errorRefs", "recoveryOptions"], ["missingRequirementIds is nonempty", "every gap has explicit downstream allowances and prohibitions"]),
        variant("AWAITING_CONTEXT_INPUT", ["partialBundleId", "partialBundleHash", "questionIds", "missingRequirementIds", "resumeToken"], [...CONTEXT_COMMON, "reasonCode", "evidenceRefs", "errorRefs", "recoveryOptions"], ["questionIds is nonempty", "missingRequirementIds is nonempty"]),
        variant("ABSTAINED", ["partialBundleRef", "reasonCode", "evidenceRefs", "recoveryOptions"], [...CONTEXT_COMMON, "partialBundleId", "partialBundleHash", "questionIds", "resumeToken", "errorRefs"], ["partialBundleRef may be null"]),
        variant("BLOCKED", ["partialBundleRef", "errorRefs", "missingRequirementIds", "recoveryOptions"], [...CONTEXT_COMMON, "partialBundleId", "partialBundleHash", "questionIds", "resumeToken", "reasonCode", "evidenceRefs"], ["partialBundleRef may be null", "errorRefs and missingRequirementIds are nonempty"]),
      ],
      rules: ["no variant carries required-only members of another variant"],
    },
    DesignSystemAvailability: {
      variants: [
        variant("TRUSTWORTHY_DS", ["designSystemRef", "designSystemHash"], ["latentCandidateRefs", "branchLocalProvisionalBootstrapSeed"]),
        variant("LATENT_ONLY", ["latentCandidateRefs"], ["designSystemRef", "designSystemHash", "branchLocalProvisionalBootstrapSeed"]),
        variant("NO_EXISTING_DS", ["branchLocalProvisionalBootstrapSeed"], ["designSystemRef", "designSystemHash", "latentCandidateRefs"], ["never represented as an empty trustworthy design system"]),
      ],
    },
    CreativeContext: {
      fields: ["projectConstraints", "brandConstraints", "domainConstraints", "explicitStyleRequests", "scopedReferences", "negativeConstraints", "differentiationAxes", "exposureLineage"],
      referenceRoles: ["LOCAL_ELEMENT", "LAYOUT_STRUCTURE", "VISUAL_LANGUAGE", "DOMAIN_PRECEDENT", "NEAR_FEASIBLE", "FAR_EXPLORATORY", "FIRST_PARTY_SYSTEM", "EXPLICIT_STYLE_REQUEST"],
      referenceFields: ["regionScope", "attributeScope", "negativeScope", "source", "owner", "immutableHash", "licence", "allowedPurpose", "doNotCopyRules", "transformLog", "exposureSequence"],
      preferenceModalities: ["populationPrior", "projectPreference", "explicitPersonalPreference", "ephemeralTaskPreference"],
      rules: ["consistency is separate from quality/design debt", "record an independent pre-reference direction before risky reference exposure"],
    },
    GenerationJob: {
      fields: ["jobId", "runId", "runEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "baseVersionId", "branchId", "planNodeIds", "attempt", "intentSlice", "contextSlice", "directionContract?", "protectedScope", "allowedOperationKinds", "allowedDslSchemaVersion", "requiredOutputTool", "expectedDependencies", "completionCriteria"],
      requiredOutputTool: "apply_design_patch",
    },
    EgressBundle: {
      fields: ["egressBundleId", "jobId", "tenantId", "projectId", "grantId", "providerRouteId", "residencyPolicyId", "retentionPolicyId", "instructionSliceRef", "dataSliceRefs", "redactionRecordIds", "licenceDecisionIds", "purposeDecisionIds", "transformedAssetRefs", "doNotCopyRuleIds", "omittedOptionalRecordIds", "omittedDecisionCriticalRecordIds", "payloadRef", "payloadBytes", "tokenEstimate", "contentHash", "auditEventId"],
      omittedDecisionCriticalRecordIds: [],
    },
    EgressDecision: {
      status: ["ALLOWED", "LOCAL_ONLY", "AWAITING_EXPANSION_APPROVAL", "DENIED", "ABSTAINED"],
      variants: [
        variant("ALLOWED", ["egressBundleId", "egressBundleHash", "decisionId", "routeId", "payloadHash", "expiresAt", "policyBundleHash"], ["localRouteId", "reasonCode", "requestedScopeHash", "resumeToken", "diagnosticIds", "evidenceRefs"]),
        variant("LOCAL_ONLY", ["decisionId", "localRouteId", "reasonCode", "policyBundleHash"], ["egressBundleId", "egressBundleHash", "routeId", "payloadHash", "expiresAt", "requestedScopeHash", "resumeToken", "diagnosticIds", "evidenceRefs"]),
        variant("AWAITING_EXPANSION_APPROVAL", ["decisionId", "requestedScopeHash", "resumeToken"], ["egressBundleId", "egressBundleHash", "routeId", "payloadHash", "expiresAt", "localRouteId", "reasonCode", "policyBundleHash", "diagnosticIds", "evidenceRefs"]),
        variant("DENIED", ["decisionId", "reasonCode", "diagnosticIds"], ["egressBundleId", "egressBundleHash", "routeId", "payloadHash", "expiresAt", "localRouteId", "requestedScopeHash", "resumeToken", "policyBundleHash", "evidenceRefs"]),
        variant("ABSTAINED", ["decisionId", "reasonCode", "evidenceRefs"], ["egressBundleId", "egressBundleHash", "routeId", "payloadHash", "expiresAt", "localRouteId", "requestedScopeHash", "resumeToken", "policyBundleHash", "diagnosticIds"]),
      ],
      rules: ["remote dispatch is impossible before ALLOWED", "only ALLOWED mints ModelDispatchPermit"],
    },
    ModelDispatchPermit: {
      fields: ["permitId", "jobId", "generationJobHash", "egressBundleId", "egressBundleHash", "routeId", "payloadHash", "runEpoch", "intentRevisionHash", "cancelEpoch", "expiresAt", "permitHash"],
      rules: ["every remote dispatch and fallback binds a current permit", "fallback payload and route equal EgressDecision.ALLOWED", "pre-redaction contextSlice is never fetched by jobId alone"],
    },
    ModelFrame: {
      stages: ["BEGIN", "DELTA", "COMPLETE", "ERROR"],
      completeFenceResults: ["CURRENT", "DUPLICATE", "STALE", "GAP", "MALFORMED", "OVERSIZE"],
      variants: [
        variant("BEGIN", ["jobId", "attempt", "toolCallId", "frameId", "sequence=0", "declaredSchemaVersion", "declaredMaxBytes", "executable=false"], ["opId", "payloadBytes", "payloadHash", "envelope", "compilerInput"]),
        variant("DELTA", ["jobId", "attempt", "toolCallId", "frameId", "sequence", "chunkHash", "receivedBytes", "executable=false"], ["opId", "payloadBytes", "payloadHash", "envelope", "compilerInput"]),
        variant("COMPLETE", ["jobId", "attempt", "toolCallId", "frameId", "opId", "runFence", "revisionFence", "cancelFence", "baseFence", "contextFence", "branchFence", "tempNamespace", "preconditions", "dependencyIds", "sequence", "payloadBytes", "payloadHash", "envelope", "executable=false"], ["chunkHash", "receivedBytes", "lastSequence", "errorClass", "diagnosticIds", "retryable", "compilerInput"], ["complete-current fence and envelope validation mint compilerInput"]),
        variant("ERROR", ["jobId", "attempt", "toolCallId", "frameId", "lastSequence", "errorClass", "diagnosticIds", "retryable", "executable=false"], ["opId", "payloadBytes", "payloadHash", "envelope", "compilerInput"]),
      ],
      rules: ["typed JSON outer envelope is authoritative", "constrained DSL appears only inside InsertSubtree", "partial/malformed/stale input never mutates a draft"],
    },
    CompilerResult: { status: ["ACCEPTED", "BUFFERED", "QUARANTINED", "RETRYABLE", "REPLAN_REQUIRED", "FAILED"] },
    CandidateSetResult: {
      commonFields: ["candidateSetResultId", "status", "runId", "intentRevisionId", "intentRevisionHash", "contextHash", "baseVersionId", "candidates", "retainedCheckpointIds", "conflictIds", "failureIds", "recoveryOptions", "resultHash"],
      status: ["CANDIDATES", "AWAITING_SELECTION", "PARTIAL_VALID", "CONFLICT", "ABSTAINED", "FAILED"],
      variants: [
        variant("CANDIDATES", ["nonEmptyCandidates"], ["comparisonAxes", "resumeToken", "knownGapIds", "reasonCode", "evidenceRefs"], ["candidate tuple is nonempty"]),
        variant("AWAITING_SELECTION", ["atLeastTwoCandidates", "comparisonAxes", "resumeToken"], ["knownGapIds", "reasonCode", "evidenceRefs"], ["at least two frozen candidates"]),
        variant("PARTIAL_VALID", ["nonEmptyRetainedCheckpointIds", "knownGapIds"], ["comparisonAxes", "resumeToken", "reasonCode", "evidenceRefs"], ["known gaps are nonempty"]),
        variant("CONFLICT", ["nonEmptyConflictIds"], ["comparisonAxes", "resumeToken", "knownGapIds", "reasonCode", "evidenceRefs"]),
        variant("ABSTAINED", ["reasonCode", "evidenceRefs"], ["comparisonAxes", "resumeToken", "knownGapIds"]),
        variant("FAILED", ["nonEmptyFailureIds"], ["comparisonAxes", "resumeToken", "knownGapIds", "reasonCode", "evidenceRefs"]),
      ],
      forbiddenAuthorityFields: ["approval", "transaction", "commitPermit", "canonicalMutation", "finalOutcomeAuthority"],
    },
    FrozenCandidate: {
      fields: ["candidateId", "branchId", "checkpointId", "designAstId", "designAstHash", "patchSetId", "patchSetHash", "intentRevisionHash", "contextHash", "baseVersionId", "planGraphHash", "readSetHash", "writeSetHash", "touchedSetHash", "provenanceIds", "referenceExposureIds", "provisionalDesignSystemProposalIds", "validationCoverageRef", "gapIds", "failureIds", "conflictIds", "settledCostRef", "candidateHash"],
    },
    DesignAST: { fields: ["designAstId", "schemaVersion", "compilerVersion", "sourceFrameHashes", "rootNodes", "canonicalAstHash"] },
    DesignASTNode: {
      fields: ["astNodeId", "sourceSpan{start,end}", "nodeKind", "tempId?", "resolvedEntityId?", "semanticRole?", "props", "bindings", "layout?", "responsiveRules", "stateRules", "children"],
      forbiddenExecutables: ["JS", "eval", "arbitrary CSS", "runtime expression", "query-by-name apply", "hidden instruction"],
    },
    ApplyDesignPatchArgs: { fields: ["schemaFence", "runFence", "revisionFence", "cancelFence", "branchFence", "baseFence", "batchIds", "dependencyIds", "idempotencyKey", "operations"] },
    PatchSet: {
      fields: ["schema", "baseVersion", "baseHash", "intentFence", "semanticOperationIds", "primitivePatches", "dependencyGroups", "readSet", "writeSet", "touchedSet", "preconditions", "preserveInvariants", "inverseOrReversibilityContract", "provenance", "immutablePatchHash"],
      primitiveKinds: ["TEST", "ADD_ENTITY", "REMOVE_ENTITY", "SET_PROPERTY", "MOVE_ENTITY", "BIND_REFERENCE", "UNBIND_REFERENCE"],
      rules: ["compiler/apply is draft-only", "whole-batch atomic"],
    },
    ValidatorResult: {
      fields: ["resultId", "checkId", "invocationId", "status", "required", "applicability", "evidence", "evaluator", "evaluatorVersion", "inputHash", "outputHash", "diagnostics", "retryCount", "startedAt", "completedAt"],
      status: ["PASS", "FAIL", "SKIPPED", "UNKNOWN", "ERROR"],
    },
    ValidationBarrier: {
      fields: ["candidateId", "requiredCheckIds", "terminalResultByCheck", "missingCheckIds", "failureCheckIds", "unknownCheckIds", "errorCheckIds", "coverage", "barrierHash"],
      checkFamilies: ["schema_type", "patch_operation_precondition_idempotency", "graph_reference_identity", "authority_policy_provenance", "token_contracts", "component_variant_slot_state_contracts", "flow_state_content_task_support", "deterministic_layout_solve", "layout_geometry_preservation", "responsive_content_robustness", "machine_accessibility", "manual_review_requirement_construction", "regression_fidelity_collateral_impact"],
      rules: ["one terminal result per required check", "only complete required coverage releases evaluation", "required FAIL/SKIPPED/UNKNOWN/ERROR/TIMEOUT/MISSING never becomes PASS"],
    },
    EvaluationVector: {
      fields: ["evaluationVectorId", "candidateId", "validationReportId", "resultsByConstruct", "hardGateFailureIds", "regressionsByConstruct", "unresolvedByConstruct", "humanReviewRequirementIds", "costLatency", "vectorHash"],
      forbiddenFields: ["overallScore", "scalarCompensation"],
    },
    ApprovalBinding: {
      fields: ["approvalBindingId", "transactionId", "patchSetHash", "previewHash", "semanticDiffHash", "evaluationVectorHash", "dependencySnapshotHash", "readSetHash", "policyBundleHash", "grantHash", "intentRevisionHash", "destinationHashes", "reversibilityContractHash", "approvedScope", "expiresAt?", "bindingHash"],
      rules: ["valid only for byte-identical hashes, scope, authority and time", "limit changes require a new patch, evaluation, preview and binding"],
    },
    CommitTransaction: {
      immutableFields: ["transactionId", "transactionKind", "runId", "candidateId", "patchSetId", "patchSetHash", "baseVersionId", "baseContentHash", "dependencySnapshot", "dependencySnapshotHash", "readSet", "readSetHash", "validationPlanId", "validationReportId", "evaluationVectorId", "previewId", "authorisationReceiptIds", "authorisationBindingHash", "policyBundleHash", "grantHash", "intentFence", "actualTouchedSet", "actualTouchedSetHash", "reversibilityContract", "idempotencyKey", "state", "transactionHash"],
      transactionKind: ["DESIGN_CHANGE", "ROLLBACK", "BRIDGE_REVERSE"],
      state: "APPROVED",
      transactionHashPreimageRule: "complete immutable preimage excluding only transactionHash",
    },
    CommitPermit: {
      fields: ["permitId", "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch", "cancelEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "grantId", "grantHash", "grantRevocationVersion", "breakerId", "breakerVersion", "breakerState", "observedLatestCancellationSequence", "permitAcquiredEventId", "permitAcquiredSequence", "nonceReservationReceiptId", "singleUseNonce", "persistenceBoundary", "issuedAt", "expiresAt", "permitHash"],
      breakerState: "CLOSED",
      observedLatestCancellationSequence: "null|Sequence",
      persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED",
      rules: ["permitHash covers the exact ordered preimage excluding itself", "CM090 atomically validates all hashes/fences, reserves the nonce and appends acquisition", "CM100 rereads the greatest current-epoch cancellation sequence", "a pre-acquisition cancel blocks while a post-acquisition cancel reconciles the same transaction", "same exact reserved permit and nonce only", "bindingHash equality holds across ApprovalBinding, CommitTransaction, CommitPermit and CCommitDominanceProof"],
    },
    NonceConsumptionReceipt: {
      fields: ["receiptId", "permitId", "permitHash", "singleUseNonce", "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch", "consumedAt", "state", "receiptHash"],
      state: "CONSUMED",
      key: ["runId", "runEpoch", "singleUseNonce"],
      rules: ["receiptHash covers the exact ordered preimage excluding itself", "one authoritative winner", "exact replay returns the same receipt", "different permit, hash, nonce or transaction identity conflicts"],
    },
    CanonicalVersionTruth: {
      variants: [
        { kind: "CHANGED", requiredFields: ["commitId", "versionId", "persistenceReceiptId", "contentHash"], forbiddenFields: ["kind", "authoritativeLookupReceiptId", "authoritativeNotStartedReceiptId", "phase", "knownCommitState", "checkedAt", "reconciliationReceiptIds", "lastCheckedAt"], rules: [] },
        { kind: "UNCHANGED", form: "LOOKUP", requiredFields: ["kind", "authoritativeLookupReceiptId", "checkedAt"], forbiddenFields: ["authoritativeNotStartedReceiptId", "phase", "knownCommitState", "commitId", "versionId", "persistenceReceiptId", "contentHash", "reconciliationReceiptIds", "lastCheckedAt"], rules: [] },
        { kind: "UNCHANGED", form: "NOT_STARTED", requiredFields: ["kind", "authoritativeNotStartedReceiptId", "phase", "knownCommitState", "checkedAt"], forbiddenFields: ["authoritativeLookupReceiptId", "commitId", "versionId", "persistenceReceiptId", "contentHash", "reconciliationReceiptIds", "lastCheckedAt"], rules: ["phase=PRE_CANONICAL_COMMIT", "knownCommitState=NOT_STARTED", "receipt carries exact PRE/NOT_STARTED Task 6 truth"] },
        { kind: "UNKNOWN", requiredFields: ["reconciliationReceiptIds", "lastCheckedAt"], forbiddenFields: ["kind", "authoritativeLookupReceiptId", "authoritativeNotStartedReceiptId", "phase", "knownCommitState", "checkedAt", "commitId", "versionId", "persistenceReceiptId", "contentHash"], rules: ["reconciliationReceiptIds is nonempty"] },
      ],
      derivedCanonicalVersionChanged: [["CHANGED", true], ["UNCHANGED", false], ["UNKNOWN", "UNKNOWN"]],
      rules: ["derived projection is never an independent claim"],
    },
    DecisionResult: {
      commonFields: DECISION_COMMON,
      status: ["COMMITTED", "PREVIEW_READY", "REJECTED", "CANCELLED_NO_COMMIT", "CONFLICT_OPEN", "BLOCKED", "FAILED_NO_COMMIT", "INDETERMINATE"],
      variants: [
        variant("COMMITTED", ["transactionId", "commitId", "resultVersionId", "canonicalVersionTruth=CHANGED"], ["previewId", "rejectionReason", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("PREVIEW_READY", ["previewId", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "rejectionReason", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("REJECTED", ["rejectionReason", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "previewId", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("CANCELLED_NO_COMMIT", ["cancellationReceiptId", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "previewId", "rejectionReason", "reconciliationReceiptIds"]),
        variant("CONFLICT_OPEN", ["nonEmptyConflictIds", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "previewId", "rejectionReason", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("BLOCKED", ["nonEmptyDiagnosticIds", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "previewId", "rejectionReason", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("FAILED_NO_COMMIT", ["nonEmptyDiagnosticIds", "canonicalVersionTruth=UNCHANGED"], ["commitId", "resultVersionId", "previewId", "rejectionReason", "cancellationReceiptId", "reconciliationReceiptIds"]),
        variant("INDETERMINATE", ["nonEmptyReconciliationReceiptIds", "canonicalVersionTruth=UNKNOWN"], ["commitId", "resultVersionId", "previewId", "rejectionReason", "cancellationReceiptId"]),
      ],
      forbiddenStatus: "BRIDGE_PARTIAL",
    },
    RunOutcome: {
      owner: "M",
      commonFields: RUN_OUTCOME_COMMON,
      codes: ["COMMITTED", "PREVIEW_READY", "PARTIAL_VALID", "REJECTED", "ABSTAINED", "CANCELLED_NO_COMMIT", "CONFLICT_OPEN", "BLOCKED", "FAILED_NO_COMMIT", "INDETERMINATE", "BRIDGE_PARTIAL"],
      payloadVariants: [
        { code: "COMMITTED", form: "DESIGN_COMMIT", fields: ["kind", "resultVersionId", "commitId", "transactionId", "persistenceReceiptId"], canonicalVersionTruth: "CHANGED" },
        { code: "COMMITTED", form: "NON_DESIGN_RESOURCE_COMMIT", fields: ["kind", "resourceTruthRef", "authoritativeLookupReceiptId"], canonicalVersionTruth: "UNCHANGED" },
        { code: "PREVIEW_READY", fields: ["previewId"], canonicalVersionTruth: "UNCHANGED" },
        { code: "PARTIAL_VALID", fields: ["retainedCandidateIds", "resumeCheckpointIds"], canonicalVersionTruth: "UNCHANGED" },
        { code: "REJECTED", fields: ["rejectionReasonCode"], canonicalVersionTruth: "UNCHANGED" },
        { code: "ABSTAINED", fields: ["abstentionReasonCode", "evidenceRefs"], canonicalVersionTruth: "UNCHANGED" },
        { code: "CANCELLED_NO_COMMIT", fields: ["cancellationReceiptId"], canonicalVersionTruth: "UNCHANGED" },
        { code: "CONFLICT_OPEN", fields: ["conflictWorkspaceId"], canonicalVersionTruth: "UNCHANGED" },
        { code: "BLOCKED", fields: ["blockerIds"], canonicalVersionTruth: "UNCHANGED" },
        { code: "FAILED_NO_COMMIT", fields: ["failureReceiptIds"], canonicalVersionTruth: "UNCHANGED" },
        { code: "INDETERMINATE", form: "CANONICAL_PRE", fields: ["kind", "authoritativeNotStartedReceiptId"], canonicalVersionTruth: "UNCHANGED.NOT_STARTED" },
        { code: "INDETERMINATE", form: "CANONICAL_UNRESOLVED", fields: ["kind", "reconciliationReceiptIds"], canonicalVersionTruth: "UNKNOWN" },
        { code: "INDETERMINATE", form: "CANONICAL_POST", fields: ["kind", "commitId", "versionId", "persistenceReceiptId", "contentHash"], canonicalVersionTruth: "CHANGED" },
        { code: "INDETERMINATE", form: "NON_DESIGN_RESOURCE", fields: ["kind", "resourceTruthRef", "reconciliationReceiptIds", "authoritativeDesignLookupReceiptId"], canonicalVersionTruth: "UNCHANGED" },
        { code: "BRIDGE_PARTIAL", fields: ["resourceTruthRef", "phase", "resourceIds", "causeCode"], canonicalVersionTruth: "receipt-backed CHANGED|UNCHANGED|UNKNOWN" },
      ],
      rules: ["persisted COMMITTED stays authoritative", "BRIDGE_PARTIAL accepts only the exact seven authoritative projection/resource/canonical receipt correlations and has no truth fallback", "alg2_m_terminal emits exactly once"],
    },
    MOwnedRunOutcomeProjection: {
      fields: ["projectionId", "machine", "resultType", "resultReceiptId", "resultHash", "resourceTruthRef", "projectionCase", "runOutcomeCode", "canonicalTruthRule", "projectionHash"],
      machines: ["RB", "BRF", "BRR"],
      fixedRows: PROJECTION_FIXED_ROWS,
      outcomeTruthCases: PROJECTION_TRUTH_CASES,
      projectionCase: ["FIXED", ...PROJECTION_TRUTH_CASES.map(({ projectionCase }) => projectionCase)],
      rules: ["projectionHash covers the exact ordered preimage excluding itself", "MM, pending and delivery-admin envelopes are structurally excluded", "external BRF code commit never means design CHANGED", "BRR PARTIAL has only PRE and POST; unresolved belongs to INDETERMINATE", "RB/BRR INDETERMINATE preserve PRE/UNRESOLVED/POST truth", "all truth is receipt-backed"],
    },
    SagaContract: {
      typeParameters: ["M", "R"],
      commonFields: ["sagaId", "machine", "sourceOutboxId", "commandId", "stepId", "attempt", "maxAttempts", "deadline", "idempotencyKey", "deliveryEpoch", "leaseEpoch", "resourceStates", "receiptIds", "recoveryOptions", "resultHash"],
      machine: ["MM", "RB", "BRF", "BRR"],
      rules: ["per-resource atomicity only", "every durable effect is lease/epoch fenced", "UNKNOWN write uses authoritative lookup/reconciliation, never blind retry", "result/partial truth is immutable", "no saga emits M final RunOutcome", "GLOBAL_ATOMIC is forbidden"],
    },
    ResourceState: {
      variants: [
        variant("KNOWN_COMMITTED", ["resourceId", "operationHash", "commitReceiptId", "commitHash"], ["lookupReceiptId", "checkedAt", "lookupReceiptIds", "lastCheckedAt"]),
        variant("KNOWN_NOT_COMMITTED", ["resourceId", "lookupReceiptId", "checkedAt"], ["operationHash", "commitReceiptId", "commitHash", "lookupReceiptIds", "lastCheckedAt"]),
        variant("UNKNOWN", ["resourceId", "lookupReceiptIds", "lastCheckedAt"], ["operationHash", "commitReceiptId", "commitHash", "lookupReceiptId", "checkedAt"], ["lookupReceiptIds is nonempty"]),
      ],
    },
    Task6DeliveryAttemptOutput: {
      typeParameters: ["M", "R"],
      variants: [
        variant("FINAL", ["SubsystemResultEnvelope<M,R>"], ["SubsystemPendingEnvelope<M>", "DeliveryAdminOutcome<M>"]),
        variant("NONTERMINAL", ["SubsystemPendingEnvelope<M>"], ["SubsystemResultEnvelope<M,R>", "DeliveryAdminOutcome<M>"], ["MM forbids NONTERMINAL"]),
        variant("DELIVERY_ADMIN", ["DeliveryAdminOutcome<M>"], ["SubsystemResultEnvelope<M,R>", "SubsystemPendingEnvelope<M>"]),
      ],
      envelopeBindings: ["sourceDelivery", "effectIdentity", "effectHash", "deliveryEpoch", "leaseEpoch", "resultOrPendingOrAdminReceipt", "settlementTruth"],
      rules: ["domain result, pending checkpoint and delivery administration are disjoint", "MM receipt-backed PROPOSED is FINAL for the memory attempt and does not emit RunOutcome"],
    },
  },
  boundaryBindings: {
    A_TO_M: [
      boundary("alg2_e_a_return_ready", "alg2_a_result_ready", "READY", "alg2_m_context_gate", "ContextResult", "A", "M"),
      boundary("alg2_e_a_return_gaps", "alg2_a_result_gaps", "READY_WITH_GAPS", "alg2_m_context_gate", "ContextResult", "A", "M"),
      boundary("alg2_e_a_return_await", "alg2_a_result_awaiting", "AWAITING_CONTEXT_INPUT", "alg2_m_context_gate", "ContextResult", "A", "M"),
      boundary("alg2_e_a_return_abstain", "alg2_a_result_abstained", "ABSTAINED", "alg2_m_context_gate", "ContextResult", "A", "M"),
      boundary("alg2_e_a_return_block", "alg2_a_result_blocked", "BLOCKED", "alg2_m_context_gate", "ContextResult", "A", "M"),
    ],
    B_TO_M: [
      boundary("alg2_e_b_return_candidates", "alg2_b_result_candidates", "CANDIDATES", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
      boundary("alg2_e_b_return_awaiting", "alg2_b_result_awaiting", "AWAITING_SELECTION", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
      boundary("alg2_e_b_return_partial", "alg2_b_result_partial", "PARTIAL_VALID", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
      boundary("alg2_e_b_return_conflict", "alg2_b_result_conflict", "CONFLICT", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
      boundary("alg2_e_b_return_abstained", "alg2_b_result_abstained", "ABSTAINED", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
      boundary("alg2_e_b_return_failed", "alg2_b_result_failed", "FAILED", "alg2_m_candidate_gate", "CandidateSetResult", "B", "M"),
    ],
    C_TO_M: [
      boundary("alg2_e_c_return_committed", "alg2_c_result_committed", "COMMITTED", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_preview_ready", "alg2_c_result_preview_ready", "PREVIEW_READY", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_rejected", "alg2_c_result_rejected", "REJECTED", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_cancelled_no_commit", "alg2_c_result_cancelled_no_commit", "CANCELLED_NO_COMMIT", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_conflict_open", "alg2_c_result_conflict_open", "CONFLICT_OPEN", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_blocked", "alg2_c_result_blocked", "BLOCKED", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_failed_no_commit", "alg2_c_result_failed_no_commit", "FAILED_NO_COMMIT", "alg2_m_result_gate", "DecisionResult", "C", "M"),
      boundary("alg2_e_c_return_indeterminate", "alg2_c_result_indeterminate", "INDETERMINATE", "alg2_m_result_gate", "DecisionResult", "C", "M"),
    ],
    TASK6_TO_M: [
      boundary("alg2_e_m_task6_final_outcome_freeze__m_owned_frozen_run_outcome__result_gate", "alg2_m_task6_final_outcome_freeze", "M_OWNED_FROZEN_RUN_OUTCOME", "alg2_m_result_gate", "MOwnedRunOutcomeProjection", "Task6", "M"),
      boundary("alg2_e_m_task6_memory_receipt_freeze__audit_memory_receipt__task6_memory_receipt_audit", "alg2_m_task6_memory_receipt_freeze", "AUDIT_MEMORY_RECEIPT", "alg2_m_task6_memory_receipt_audit", "MemoryReceipt", "Task6", "M"),
      boundary("alg2_e_m_task6_pending_receipt_freeze__audit_nonterminal_receipt__task6_pending_receipt_audit", "alg2_m_task6_pending_receipt_freeze", "AUDIT_NONTERMINAL_RECEIPT", "alg2_m_task6_pending_receipt_audit", "SubsystemPendingEnvelope", "Task6", "M"),
      boundary("alg2_e_result_bridge", "alg2_m_result_gate", "BRIDGE_PARTIAL", "alg2_m_out_bridge", "RunOutcomeProjection.BRIDGE_PARTIAL", "M", "M"),
    ],
    EGRESS_PERMIT: [
      boundary("alg2_e_b_egress_allowed", "alg2_b_egress", "ALLOWED", "alg2_b_remote_coverage", "EgressDecision.ALLOWED", "B", "B"),
      boundary("alg2_e_b_remote_coverage_complete", "alg2_b_remote_coverage", "COMPLETE", "alg2_b_provider_dispatch", "ModelDispatchPermit", "B", "Provider"),
      boundary("alg2_e_b_remote_coverage_equivalent", "alg2_b_remote_coverage", "EQUIVALENT_LOCAL_TYPED_EXTRACTION", "alg2_b_provider_dispatch", "ModelDispatchPermit", "B", "Provider"),
    ],
    COMMIT_PERMIT: [
      boundary("alg2_e_c_permit_acquired", "alg2_c_cm090", "PERMIT_ACQUIRED", "alg2_c_cm100", "CommitPermit", "C", "CanonicalWriter"),
    ],
    C_CHECKPOINT_ORIGIN: [
      boundary("alg2_e_pause_c", "alg2_async_pause", "saved stage=C", "alg2_m_resumable_c", "CheckpointIssueRequest.C_RESTART", "M", "M"),
      boundary("alg2_e_c_value_request_checkpoint", "alg2_c_value_policy_request", "AWAITING_SELECTION", "alg2_m_resumable_c", "CheckpointIssueRequest.C_VALUE_POLICY", "C", "M"),
      boundary("alg2_e_c_manual_checkpoint", "alg2_c_awaiting_manual_review", "AWAITING_MANUAL_REVIEW", "alg2_m_resumable_c", "CheckpointIssueRequest.C_MANUAL_REVIEW", "C", "M"),
      boundary("alg2_e_c_approval_wait", "alg2_c_approval_request", "AWAITING_APPROVAL", "alg2_m_resumable_c", "CheckpointIssueRequest.C_APPROVAL", "C", "M"),
    ],
    C_CHECKPOINT_CONTROL: [
      boundary("alg2_e_reconnect_c", "alg2_async_reconnect", "saved stage=C", "alg2_m_resumable_c", "CheckpointObservationReceipt.RECONNECT", "M", "M"),
      boundary("alg2_e_takeover_c", "alg2_async_take_over", "saved stage=C", "alg2_m_resumable_c", "ResumeActivationReceipt.TAKE_OVER", "M", "M"),
    ],
    C_RESUME: [
      boundary("alg2_e_resume_c", "alg2_m_resumable_c", "RESUME(decision checkpoint)", "alg2_m_call_c", "VerifiedResumeEnvelope.C_RESTART_GENERIC", "M", "M"),
      boundary("alg2_e_async_resume_c", "alg2_async_resume", "saved stage=C", "alg2_m_call_c", "VerifiedResumeEnvelope.C_RESTART_ASYNC", "M", "M"),
      boundary("alg2_e_c_resume_value_policy", "alg2_m_resumable_c", "RESUME_VALUE_POLICY", "alg2_c_value_policy", "VerifiedResumeEnvelope.C_VALUE_POLICY", "M", "C"),
      boundary("alg2_e_c_resume_manual_review", "alg2_m_resumable_c", "RESUME_MANUAL_REVIEW", "alg2_c_manual_resume_command", "VerifiedResumeEnvelope.C_MANUAL_REVIEW", "M", "C"),
      boundary("alg2_e_c_resume_approval", "alg2_m_resumable_c", "RESUME_APPROVAL", "alg2_c_approval_command", "VerifiedResumeEnvelope.C_APPROVAL", "M", "C"),
    ],
    C_RESTART_ENTRY: [
      boundary("alg2_e_m_call_c_entry", "alg2_m_call_c", "dispatch DecisionRequest", "alg2_c_va000", "DecisionRequest", "M", "C"),
    ],
    M_TERMINAL: [
      terminal("alg2_e_ctx_abs_terminal", "alg2_m_ctx_abstained", "emit ABSTAINED"),
      terminal("alg2_e_ctx_block_terminal", "alg2_m_ctx_blocked", "emit BLOCKED"),
      terminal("alg2_e_cand_partial_terminal", "alg2_m_candidate_partial", "emit PARTIAL_VALID"),
      terminal("alg2_e_cand_abstained_terminal", "alg2_m_candidate_abstained", "emit ABSTAINED"),
      terminal("alg2_e_cand_failed_terminal", "alg2_m_candidate_failed", "emit FAILED_NO_COMMIT"),
      terminal("alg2_e_out_committed_terminal", "alg2_m_out_committed", "emit COMMITTED"),
      terminal("alg2_e_out_preview_terminal", "alg2_m_out_preview", "emit PREVIEW_READY"),
      terminal("alg2_e_out_rejected_terminal", "alg2_m_out_rejected", "emit REJECTED"),
      terminal("alg2_e_out_cancel_terminal", "alg2_m_out_cancelled", "emit CANCELLED_NO_COMMIT"),
      terminal("alg2_e_out_conflict_terminal", "alg2_m_out_conflict", "emit CONFLICT_OPEN"),
      terminal("alg2_e_out_blocked_terminal", "alg2_m_out_blocked", "emit BLOCKED"),
      terminal("alg2_e_out_failed_terminal", "alg2_m_out_failed", "emit FAILED_NO_COMMIT"),
      terminal("alg2_e_out_indeterminate_terminal", "alg2_m_out_indeterminate", "emit INDETERMINATE"),
      terminal("alg2_e_out_bridge_terminal", "alg2_m_out_bridge", "emit BRIDGE_PARTIAL"),
    ],
    task6AdapterOracleDigest: {
      paths: ["/task6Oracle/contracts/TASK6_M_ADAPTER_TRIPLES", "/task6Oracle/contracts/TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS"],
      sha256: "5acc5136a45af45713e5755da08e7a47c731dba23e444e7bf75708121de457b8",
    },
  },
  globalInvariants: [
    ["I01_SOLE_CANONICAL_WRITER", "only alg2_c_cm100 writes canonical design"],
    ["I02_NO_PARTIAL_FRAME_MUTATION", "incomplete/malformed/late frames write nothing"],
    ["I03_NO_STALE_CANCELLED_UNAPPROVED_COMMIT", "stale, superseded, cancelled, revoked, expired, unapproved, unvalidated or unlicensed work cannot commit"],
    ["I04_NO_AUTHORITY_FROM_CONTENT", "model/tool/content prose grants no authority"],
    ["I05_NO_IDENTITY_LAUNDERING", "inference/copy frequency/circular lineage cannot become declared truth without governance"],
    ["I06_NO_SCALAR_COMPENSATION", "no overall score or aesthetic result compensates a hard failure or missing oracle"],
    ["I07_NO_PROVENANCE_FREE_DURABLE_MEMORY", "durable memory keeps modality, authority, source and lineage"],
    ["I08_NO_DESTRUCTIVE_ROLLBACK", "rollback is causal and preserves unrelated later work/history"],
    ["I09_NO_FAKE_CROSS_SYSTEM_ATOMICITY", "local transactions never claim global design/code/mapping atomicity"],
    ["I10_NO_HIDDEN_ROUNDTRIP_LOSS", "bridge truth explicitly reports EXACT|APPROXIMATED|DROPPED|UNSUPPORTED"],
    ["I11_NO_PARTIAL_CANONICAL_COMMIT", "canonical mutation/idempotency/audit/outbox is all-or-nothing"],
    ["I12_NATIVE_FENCED_CONTROL", "STEER|PAUSE|RESUME|CANCEL|TAKE_OVER|RECONNECT|CANONICAL_DEPENDENCY_CHANGED is evaluated at safe current-fence boundaries"],
    ["I13_NO_FAKE_AUTOMATED_QUALITY_PASS", "machine accessibility and deterministic checks do not claim full human quality"],
    ["I14_NO_AESTHETIC_AUTO_APPROVAL", "beauty/preference never grants approval or overrides a hard gate"],
    ["I15_NO_APPROVAL_TOC_TOU", "approval is revalidated against exact current hashes, authority and expiry before permit acquisition"],
    ["I16_NO_RENDER_AS_STATE", "render, screenshot, preview or heartbeat is evidence/presentation only and never authoritative design state"],
  ],
  traceScopes: ["RUN", "INTENT_REVISION", "BRANCH", "WORK_UNIT", "MODEL_FRAME", "PATCH", "VALIDATOR", "APPROVAL", "TRANSACTION", "SAGA_STEP"],
  observabilityMetrics: {
    required: ["HEARTBEAT_GAPS", "SEMANTIC_CHECKPOINT_CADENCE", "LATE_RESULT_QUARANTINE", "CANCEL_TO_DISPATCH_STOP", "COST_RESERVE_SETTLE_RELEASE_UNKNOWN", "RETRY_AND_EXHAUSTION", "VALIDATION_REQUIRED_COVERAGE", "CONFLICTS_AND_SAFE_REBASES", "AMBIGUOUS_COMMIT_AND_RECONCILIATION", "OUTBOX_BACKLOG_AGE_RETRY_DLQ", "STALE_APPROVAL_REJECTION", "BRIDGE_PARTIAL_BY_PHASE_RESOURCE_CAUSE_RECOVERY"],
    extensionsV02: ["PROVIDER_TTFT_AND_TOOL_VALIDITY", "REQUEST_TO_STABLE_CHECKPOINT", "COMMIT_LATENCY", "STEER_TO_FENCE_LATENCY"],
    metricLabelPolicy: "low-cardinality only; no run/candidate ID, prompt, content, secret, PII, reference bytes or locator",
    telemetryClassification: "monotonic and inherits the highest source classification",
    rawConfidentialLogging: "forbidden",
  },
  securityTripwires: ["COMPILER_INTEGRITY", "PROTECTED_SCOPE", "IDENTITY_LAUNDERING", "COMMIT_INVARIANT"],
  writeAdapterCircuit: {
    states: ["CLOSED", "OPEN", "HALF_OPEN"],
    openingRule: "repeated verified violations under a versioned threshold/window open the scoped write-adapter breaker",
    stateSemantics: [
      { state: "CLOSED", permits: ["new permit", "domain write"], conditions: ["breaker=CLOSED", "all ordinary fences pass"] },
      { state: "OPEN", permits: ["read", "draft", "authoritative lookup", "reconciliation", "audit", "diagnostics"], denies: ["new permit", "domain write"] },
      { state: "HALF_OPEN", permits: ["one authorised non-domain health probe", "authoritative lookup"], denies: ["canonical domain write", "external domain write", "new permit"] },
    ],
    resetRequirements: ["authorised review", "reauthorisation", "health proof"],
    providerTimeoutIsVerifiedSecurityViolation: false,
    bindings: {
      canonicalWritePermit: {
        edgeId: "alg2_e_c_permit_acquired",
        from: "alg2_c_cm090",
        guard: "PERMIT_ACQUIRED",
        to: "alg2_c_cm100",
        allowExpression: "breaker=CLOSED AND all ordinary commit fences current",
      },
      task6DurableEffects: {
        oraclePath: "/task6Oracle/contracts/TASK6_EFFECT_FENCE_CONTRACTS",
        oracleSha256: "43468cc51a0b0a4cd818e577a8b443bda47e66c7d4f0b11a646614a1348a08ab",
        allowExpression: "class policy AND current lease/delivery/effect identity AND ordinary effect fence",
      },
    },
    effectCapabilityByTarget: EFFECT_CAPABILITY_BY_TARGET,
    capabilityProjection: {
      preservedNonWriteCapabilities: ["lookup", "reconcile", "audit", "read", "draft"],
      closedCounts: { canonicalPermit: 1, closedOnly: 37, safety: 40, reconciliation: 3 },
      openCounts: { canonicalPermit: 0, closedOnly: 0, safety: 40, reconciliation: 3 },
      halfOpenCounts: { canonicalPermit: 0, closedOnly: 0, safety: 40, reconciliationMaximum: 1 },
      rules: ["projection uses the real canonical edge and exact 80 Task 6 current-lease targets", "no regex, prefix or default classification", "every path from a safe or reconciliation write to domain mutation reenforces breaker CLOSED"],
    },
  },
  legend: {
    runStatus: ["CREATED", "AUTHORIZING", "NORMALIZING_INTENT", "AWAITING_CLARIFICATION", "ACQUIRING_CONTEXT", "PLANNING", "GENERATING", "COMPILING", "VALIDATING", "PREVIEWING", "AWAITING_SELECTION", "AWAITING_MANUAL_REVIEW", "AWAITING_APPROVAL", "PAUSE_REQUESTED", "PAUSED", "REBASING", "CONFLICT", "READY_TO_COMMIT", "COMMITTING", "RECONCILING"],
    runOutcomeCode: ["COMMITTED", "PREVIEW_READY", "PARTIAL_VALID", "REJECTED", "ABSTAINED", "CANCELLED_NO_COMMIT", "CONFLICT_OPEN", "BLOCKED", "FAILED_NO_COMMIT", "INDETERMINATE", "BRIDGE_PARTIAL"],
    runStatusCard: {
      id: "alg2_run_status_contract-label",
      text: "RunStatus (resumable; never terminal)\n\nCREATED | AUTHORIZING | NORMALIZING_INTENT\nAWAITING_CLARIFICATION | ACQUIRING_CONTEXT\nPLANNING | GENERATING | COMPILING | VALIDATING\nPREVIEWING | AWAITING_SELECTION\nAWAITING_MANUAL_REVIEW | AWAITING_APPROVAL\nPAUSE_REQUESTED | PAUSED | REBASING | CONFLICT\nREADY_TO_COMMIT | COMMITTING | RECONCILING\n\nDurable events may resume; no terminal emission consumed.",
    },
    runOutcomeCard: {
      id: "alg2_run_outcome_contract-label",
      text: "RunOutcomeCode (terminal; exactly one)\n\nCOMMITTED | PREVIEW_READY | PARTIAL_VALID\nREJECTED | ABSTAINED | CANCELLED_NO_COMMIT\nCONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT\nINDETERMINATE | BRIDGE_PARTIAL\n\nCarries derivedCanonicalVersionChanged computed from CanonicalVersionTruth; boolean is not authoritative; result/candidate IDs;\nconflict/diagnostic/review IDs; recovery options;\naudit event IDs; optional resume command.\nCOMMITTED remains authoritative after persistence.",
    },
    terminalOwner: "alg2_m_terminal",
    terminalRules: ["no wildcard AWAITING_*", "derive unique emit X guards entering alg2_m_terminal", "duplicate sources for one outcome are legal", "unknown or missing codes are forbidden"],
  },
  sceneContract: {
    suffixStart: 9120,
    totalElements: 9138,
    uniqueElements: 9138,
    counts: { rectangle: 530, ellipse: 16, diamond: 767, arrow: 3253, text: 4572 },
    graph: { nodes: 1313, edges: 3253 },
    passiveNodeIds: ["alg2_contract_run", "alg2_contract_context", "alg2_contract_candidate", "alg2_contract_patch", "alg2_contract_evaluation", "alg2_contract_commit", "alg2_contract_saga", "alg2_invariants", "alg2_observability"],
    zone: { id: "alg2_zone_contracts", x: 14320, y: 18300, width: 11600, height: 74720, bottom: 93020, clearance: 340 },
    bridgeOverlay: { id: "alg2_m_out_bridge-label", text: "RunOutcomeProjection.BRIDGE_PARTIAL\nfrom verified Task 6 resource truth", frozenTask6Text: "DecisionResult.BRIDGE_PARTIAL" },
    outcomeOverlay: {
      id: "alg2_run_outcome_contract-label",
      text: "RunOutcomeCode (terminal; exactly one)\n\nCOMMITTED | PREVIEW_READY | PARTIAL_VALID\nREJECTED | ABSTAINED | CANCELLED_NO_COMMIT\nCONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT\nINDETERMINATE | BRIDGE_PARTIAL\n\nCarries derivedCanonicalVersionChanged computed from CanonicalVersionTruth; boolean is not authoritative; result/candidate IDs;\nconflict/diagnostic/review IDs; recovery options;\naudit event IDs; optional resume command.\nCOMMITTED remains authoritative after persistence.",
      frozenTask6Text: "RunOutcomeCode (terminal; exactly one)\n\nCOMMITTED | PREVIEW_READY | PARTIAL_VALID\nREJECTED | ABSTAINED | CANCELLED_NO_COMMIT\nCONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT\nINDETERMINATE | BRIDGE_PARTIAL\n\nCarries canonicalVersionChanged; result/candidate IDs;\nconflict/diagnostic/review IDs; recovery options;\naudit event IDs; optional resume command.\nCOMMITTED remains authoritative after persistence.",
    },
    metadata: { type: "excalidraw", version: 2, source: "mcp-excalidraw-server", appState: { viewBackgroundColor: "#ffffff", gridSize: null }, filesProperty: "forbidden", appStateSha256: "cef945ba86e0681f07d84da4dc558eb7f7052c1182b899ad2000c6f579a3415b" },
    task6RawOrderedSha256: "3367380a5d0c3f71f176aa840f0616f6c9048b7ee497b60fd7b0bd16f0eb6612",
    task6CanonicalSha256: "241ce29a3eae15cce8d80df98df327395de5b90124fdcb6ecd11322eb7d924f3",
    task6IdTypeSha256: "7b4b760fd904e5274bd040a39b297e871d7a542f708c1970c3a04ad9b6ba544b",
    volatileHistoryFields: ["version", "versionNonce", "updated"],
    volatileHistoryElementIds: ["alg2_zone_contracts", "alg2_m_out_bridge-label"],
    physicalElements: TASK7_SCENE_ELEMENTS,
    canonicalMutationNodes: ["alg2_c_cm100"],
    terminalOwner: "alg2_m_terminal",
  },
  sagaPlacement: "alg2_contract_saga",
  sagaOraclePaths: [
    "/task6Oracle/contracts/TASK6_EFFECT_IDENTITY_FIELDS",
    "/task6Oracle/contracts/TASK6_DELIVERY_ENVELOPE_PREIMAGE_CONTRACT",
    "/task6Oracle/contracts/TASK6_WIRE_KIND_CONTRACTS",
    "/task6Oracle/contracts/TASK6_WIRE_OUTPUT_CONTRACTS",
    "/task6Oracle/contracts/TASK6_OUTCOME_TRUTH_CONTRACTS",
    "/task6Oracle/contracts/TASK6_EFFECT_FENCE_CONTRACTS",
  ],
});

export const TASK7_ORACLE = deepFreeze({
  briefSha256: "297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16",
  manifest: TASK7_MANIFEST_CONTRACT,
  sceneElements: TASK7_SCENE_ELEMENTS,
});
