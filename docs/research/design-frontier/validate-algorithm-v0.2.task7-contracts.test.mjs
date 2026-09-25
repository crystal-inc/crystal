import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import * as validator from "./validate-algorithm-v0.2.mjs";
import {
  TASK7_ELEMENT_ORDER,
  TASK7_MANIFEST_CONTRACT,
  TASK7_ORACLE,
  TASK7_SCENE_ELEMENTS,
} from "./validate-algorithm-v0.2.task7-oracle.mjs";
import {
  InMemoryDurableCheckpointStore,
  InMemoryNonceReservationStore,
} from "./validate-algorithm-v0.2.task7-runtime-contracts.mjs";

const scenePath = new URL(
  "./frontier-design-agent-executable-algorithm-v0.2.excalidraw",
  import.meta.url,
);
const manifestPath = new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url);
const readScene = () => JSON.parse(readFileSync(scenePath, "utf8"));
const readManifest = () => JSON.parse(readFileSync(manifestPath, "utf8"));
const hashJson = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const digest = (label) => hashJson({ label });
const checkpointStoresByProofHash = new Map();
const APPROVED_SCOPE = {
  projectId: "project-1",
  documentId: "document-1",
  entityIds: ["entity-1"],
};

const DOMINATOR_DESCRIPTORS = [
  ["alg2_c_preflight", "ONE_OF", ["alg2_e_c_entry_preflight"], [["alg2_e_c_preflight_current", "CURRENT"]]],
  ["alg2_c_validation_barrier", "ALL", [
    "alg2_e_c_validator_01_barrier", "alg2_e_c_validator_02_barrier",
    "alg2_e_c_validator_03_barrier", "alg2_e_c_validator_04_barrier",
    "alg2_e_c_validator_05_barrier", "alg2_e_c_validator_06_barrier",
    "alg2_e_c_validator_07_barrier", "alg2_e_c_validator_08_barrier",
    "alg2_e_c_validator_09_barrier", "alg2_e_c_validator_10_barrier",
    "alg2_e_c_validator_11_barrier", "alg2_e_c_validator_12_barrier",
    "alg2_e_c_validator_13_barrier",
  ], [["alg2_e_c_barrier_coverage", "all 13 required invocation IDs terminal"]]],
  ["alg2_c_coverage", "ONE_OF", ["alg2_e_c_barrier_coverage"], [["alg2_e_c_coverage_complete", "COMPLETE"]]],
  ["alg2_c_ev030", "ONE_OF", ["alg2_e_c_review_binding_valid"], [["alg2_e_c_hard_gate_pass", "PASS"]]],
  ["alg2_c_eligibility", "ONE_OF", ["alg2_e_c_post_normal", "alg2_e_c_compare_strict"], [["alg2_e_c_eligibility_cardinality", "all hard/manual/scope/frozen-hash gates satisfied"]]],
  ["alg2_c_selection_binding", "ONE_OF", ["alg2_e_c_cardinality_one", "alg2_e_c_pairwise_selected", "alg2_e_c_value_select", "alg2_e_c_pareto_one"], [["alg2_e_c_selection_preview", "exact selection binding current"]]],
  ["alg2_c_preview_command", "ONE_OF", ["alg2_e_c_preview_payload_command"], [["alg2_e_c_preview_all", "ACCEPT_ALL"]]],
  ["alg2_c_ap_gate", "ONE_OF", ["alg2_e_c_approval_not_required", "alg2_e_c_approval_command_approve"], [["alg2_e_c_ap_gate_current", "CURRENT_VALID"]]],
  ["alg2_c_cm020", "ONE_OF", ["alg2_e_c_ap_gate_current", "alg2_e_c_cas_retry"], [["alg2_e_c_heads_concurrency", "authoritative heads reloaded immediately before preparation"]]],
  ["alg2_c_cm040", "ONE_OF", ["alg2_e_c_heads_concurrency"], [["alg2_e_c_concurrency_unchanged", "UNCHANGED"], ["alg2_e_c_concurrency_nonnormative", "NONNORMATIVE_ALLOWED"]]],
  ["alg2_c_cm000", "ONE_OF", ["alg2_e_c_concurrency_unchanged", "alg2_e_c_concurrency_nonnormative"], [["alg2_e_c_idempotency_miss", "MISS"]]],
  ["alg2_c_cm030", "ONE_OF", ["alg2_e_c_idempotency_miss"], [["alg2_e_c_fence_current", "CURRENT"]]],
  ["alg2_c_cm090", "ONE_OF", ["alg2_e_c_fence_current", "alg2_e_c_permit_lookup_acquired", "alg2_e_c_persist_retry"], [["alg2_e_c_permit_acquired", "PERMIT_ACQUIRED"]]],
].map(([nodeId, ingressMode, ingressEdgeIds, allowedSuccessEdges]) => ({
  nodeId, ingressMode, ingressEdgeIds, allowedSuccessEdges,
}));
const DOMINATORS = DOMINATOR_DESCRIPTORS.map(({ nodeId }) => nodeId);

const DOMINANCE_FENCE_PREIMAGE = {
  fenceId: "fence-1",
  dominanceEpoch: 3,
  runId: "run-1",
  intentRevisionId: "revision-1",
  intentRevisionSequence: 17,
  intentRevisionHash: digest("revision"),
  cancelEpoch: 3,
  candidateId: "candidate-1",
  candidateHash: digest("candidate"),
  patchSetId: "patch-1",
  patchSetHash: digest("patch"),
  baseVersionId: "base-1",
  baseContentHash: digest("base"),
  contextBundleId: "context-1",
  contextHash: digest("context"),
  policyBundleVersion: "policy-v1",
  policyBundleHash: digest("policy"),
  dependencySnapshotId: "dependencies-1",
  dependencySnapshotHash: digest("dependencies"),
  readSetId: "read-set-1",
  readSetHash: digest("read-set"),
};
const DOMINANCE_FENCE = {
  ...DOMINANCE_FENCE_PREIMAGE,
  fenceHash: hashJson(DOMINANCE_FENCE_PREIMAGE),
};

const CHECKPOINT_PROFILES = [
  ["C_RESTART", "alg2_e_pause_c", ["C_RESTART_GENERIC", "C_RESTART_ASYNC"], "PAUSED", 0],
  ["C_MANUAL_REVIEW", "alg2_e_c_manual_checkpoint", ["C_MANUAL_REVIEW"], "AWAITING_MANUAL_REVIEW", 3],
  ["C_VALUE_POLICY", "alg2_e_c_value_request_checkpoint", ["C_VALUE_POLICY"], "AWAITING_SELECTION", 5],
  ["C_APPROVAL", "alg2_e_c_approval_wait", ["C_APPROVAL"], "AWAITING_APPROVAL", 7],
];
const RESUME_ROUTES = [
  ["C_RESTART_GENERIC", "C_RESTART", "alg2_e_resume_c", "RESUME(decision checkpoint)", "alg2_m_call_c"],
  ["C_RESTART_ASYNC", "C_RESTART", "alg2_e_async_resume_c", "saved stage=C", "alg2_m_call_c"],
  ["C_VALUE_POLICY", "C_VALUE_POLICY", "alg2_e_c_resume_value_policy", "RESUME_VALUE_POLICY", "alg2_c_value_policy"],
  ["C_MANUAL_REVIEW", "C_MANUAL_REVIEW", "alg2_e_c_resume_manual_review", "RESUME_MANUAL_REVIEW", "alg2_c_manual_resume_command"],
  ["C_APPROVAL", "C_APPROVAL", "alg2_e_c_resume_approval", "RESUME_APPROVAL", "alg2_c_approval_command"],
].map(([routeId, checkpointKind, resumeEdgeId, resumeGuard, resumeTargetNodeId]) => ({
  routeId, checkpointKind, resumeEdgeId, resumeGuard, resumeTargetNodeId,
}));

const PROJECTION_FIXED_ROWS = [
  ["RB", "FULL_LOCAL_ROLLBACK", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "SELECTIVE_ROLLBACK", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "CONFLICT", "CONFLICT_OPEN", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "IMPOSSIBLE", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "BLOCKED", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "FAILED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["BRF", "SUCCEEDED", "COMMITTED.NON_DESIGN_RESOURCE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "CONFLICT", "CONFLICT_OPEN", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "SUCCEEDED", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "FAILED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"],
  ["BRR", "CANCELLED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"],
].map(([machine, resultType, runOutcomeCode, canonicalTruthRule]) => ({
  machine, resultType, projectionCase: "FIXED", runOutcomeCode, canonicalTruthRule,
}));

const PROJECTION_TRUTH_CASES = [
  ["RB", "COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "INDETERMINATE:NO_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["RB", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_RECONCILIATION_RECEIPTS"],
  ["RB", "INDETERMINATE:POST_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["BRF", "PARTIAL:PRE_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "PARTIAL:POST_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE:PRE_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE:CODE_COMMIT_UNRESOLVED", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE:POST_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "FAILED:AFTER_PERMIT_NO_CODE_COMMIT", "FAILED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "PARTIAL:PRE_C_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["BRR", "PARTIAL:POST_C_COMMIT", "BRIDGE_PARTIAL", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "INDETERMINATE:PRE_C_START", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["BRR", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_C_RECONCILIATION"],
  ["BRR", "INDETERMINATE:POST_C_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "CONFLICT:PRE_C_COMMIT", "CONFLICT_OPEN", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
].map(([machine, projectionCase, runOutcomeCode, canonicalTruthRule]) => ({
  machine,
  resultType: projectionCase.split(":", 1)[0],
  projectionCase,
  runOutcomeCode,
  canonicalTruthRule,
}));

const missingValidator = () => [{ code: "TASK7_VALIDATOR_MISSING", detail: "validateTask7Contracts" }];
function validateTask7(scene = readScene(), manifest = readManifest()) {
  const validate = validator.validateTask7Contracts ?? missingValidator;
  return validate(scene, validator.buildGraph(scene), manifest);
}
function task7Codes(scene = readScene(), manifest = readManifest()) {
  return new Set(validateTask7(scene, manifest).map(({ code }) => code));
}

function receiptFor(nodeIndex, { runEpoch, attemptId, attemptRootHash, ordinal, sequence, predecessorReceiptHash }) {
  const descriptor = DOMINATOR_DESCRIPTORS[nodeIndex];
  const commonPreimage = {
    receiptId: `receipt-${runEpoch}-${ordinal}`,
    nodeId: descriptor.nodeId,
    runId: "run-1",
    runEpoch,
    attemptId,
    dominanceEpoch: 3,
    dominanceFenceHash: DOMINANCE_FENCE.fenceHash,
    ordinal,
    ingressEdgeIds: descriptor.ingressMode === "ALL"
      ? descriptor.ingressEdgeIds
      : [descriptor.ingressEdgeIds[0]],
    successEdgeId: descriptor.allowedSuccessEdges[0][0],
    successGuard: descriptor.allowedSuccessEdges[0][1],
    completedDurableEventId: `event-${runEpoch}-${ordinal}`,
    completedDurableSequence: sequence,
    attemptRootHash,
    chainKind: ordinal === 0 ? "ROOT" : "SUCCESSOR",
  };
  const hashPreimage = ordinal === 0
    ? commonPreimage
    : { ...commonPreimage, predecessorReceiptHash };
  const receiptHash = hashJson(hashPreimage);
  return ordinal === 0
    ? { ...commonPreimage, receiptHash }
    : { ...commonPreimage, receiptHash, predecessorReceiptHash };
}

function receiptChain(startNodeIndex, endNodeIndex, options) {
  const receipts = [];
  for (let nodeIndex = startNodeIndex; nodeIndex < endNodeIndex; nodeIndex += 1) {
    receipts.push(receiptFor(nodeIndex, {
      ...options,
      ordinal: nodeIndex - startNodeIndex,
      sequence: options.sequence + nodeIndex - startNodeIndex,
      predecessorReceiptHash: receipts.at(-1)?.receiptHash,
    }));
  }
  return receipts;
}

function makeCheckpointProof(profile) {
  const [checkpointKind, sourceCheckpointEdgeId, allowedResumeRouteIds, status, receiptCount] = profile;
  const preimage = {
    proofId: "checkpoint-proof-1",
    checkpointId: "checkpoint-1",
    checkpointHash: digest("checkpoint"),
    checkpointKind,
    sourceCheckpointEdgeId,
    allowedResumeRouteIds,
    runId: "run-1",
    checkpointRunEpoch: 8,
    dominanceEpoch: 3,
    dominanceFenceHash: DOMINANCE_FENCE.fenceHash,
    intentRevisionId: "revision-1",
    intentRevisionSequence: 17,
    intentRevisionHash: digest("revision"),
    cancelEpoch: 3,
    grantId: "grant-1",
    grantHash: digest("grant"),
    grantRevocationVersion: 4,
    grantExpiresAt: 200,
    stage: "C",
    status,
    candidateId: "candidate-1",
    candidateHash: digest("candidate"),
    patchSetId: "patch-1",
    patchSetHash: digest("patch"),
    baseVersionId: "base-1",
    baseContentHash: digest("base"),
    contextBundleId: "context-1",
    contextHash: digest("context"),
    policyBundleVersion: "policy-v1",
    policyBundleHash: digest("policy"),
    dependencySnapshotId: "dependencies-1",
    dependencySnapshotHash: digest("dependencies"),
    readSetId: "read-set-1",
    readSetHash: digest("read-set"),
    checkpointDurableEventId: "checkpoint-event-1",
    checkpointDurableSequence: 40,
    certifiedNodeReceipts: receiptChain(0, receiptCount, {
      runEpoch: 8, attemptId: "attempt-1", attemptRootHash: digest("attempt-root-1"), sequence: 10,
    }),
  };
  const requestPreimage = {
    requestId: `${preimage.proofId}-issue`,
    checkpointKind: preimage.checkpointKind,
    sourceCheckpointEdgeId: preimage.sourceCheckpointEdgeId,
    runId: preimage.runId,
    checkpointRunEpoch: preimage.checkpointRunEpoch,
    dominanceEpoch: preimage.dominanceEpoch,
    dominanceFenceHash: preimage.dominanceFenceHash,
    intentRevisionId: preimage.intentRevisionId,
    intentRevisionSequence: preimage.intentRevisionSequence,
    intentRevisionHash: preimage.intentRevisionHash,
    cancelEpoch: preimage.cancelEpoch,
    status: preimage.status,
    candidateId: preimage.candidateId,
    candidateHash: preimage.candidateHash,
    patchSetId: preimage.patchSetId,
    patchSetHash: preimage.patchSetHash,
    baseVersionId: preimage.baseVersionId,
    baseContentHash: preimage.baseContentHash,
    contextBundleId: preimage.contextBundleId,
    contextHash: preimage.contextHash,
    policyBundleVersion: preimage.policyBundleVersion,
    policyBundleHash: preimage.policyBundleHash,
    dependencySnapshotId: preimage.dependencySnapshotId,
    dependencySnapshotHash: preimage.dependencySnapshotHash,
    readSetId: preimage.readSetId,
    readSetHash: preimage.readSetHash,
    certifiedNodeReceipts: preimage.certifiedNodeReceipts,
  };
  const request = { ...requestPreimage, requestHash: hashJson(requestPreimage) };
  const authority = {
    proofId: preimage.proofId,
    checkpointId: preimage.checkpointId,
    checkpointHash: preimage.checkpointHash,
    grantId: preimage.grantId,
    grantHash: preimage.grantHash,
    grantRevocationVersion: preimage.grantRevocationVersion,
    grantExpiresAt: preimage.grantExpiresAt,
    checkpointDurableEventId: preimage.checkpointDurableEventId,
    checkpointDurableSequence: preimage.checkpointDurableSequence,
    issuedAt: 80,
  };
  const store = new InMemoryDurableCheckpointStore({
    checkpointIssueAuthorityVerifier: () => true,
  });
  const issued = store.issueAndPersist(request, authority);
  assert.equal(issued.kind, "PERSISTED", `${profile[0]}:${JSON.stringify(issued)}`);
  checkpointStoresByProofHash.set(issued.proof.proofHash, store);
  return issued.proof;
}

function activationReceipt(proof, {
  controlKind = "RESUME", activationOrdinal = 0,
  predecessorRunEpoch = proof.checkpointRunEpoch,
  predecessorControlReceiptHash = proof.proofHash,
  priorActivationReceiptHash,
  sequence = 41,
} = {}) {
  const preimage = {
    receiptId: `activation-${controlKind}-${activationOrdinal}`,
    proofHash: proof.proofHash,
    runId: proof.runId,
    controlKind,
    activationOrdinal,
    predecessorRunEpoch,
    resumedRunEpoch: predecessorRunEpoch + 1,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    predecessorControlReceiptHash,
    activatedDurableEventId: `activation-event-${activationOrdinal}`,
    activatedDurableSequence: sequence,
    ...(activationOrdinal === 0 ? {} : { priorActivationReceiptHash }),
  };
  return { ...preimage, receiptHash: hashJson(preimage) };
}

function observationReceipt(proof, predecessor, observedRunEpoch, sequence) {
  const preimage = {
    receiptId: `observation-${sequence}`,
    proofHash: proof.proofHash,
    runId: proof.runId,
    observedRunEpoch,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    checkpointId: proof.checkpointId,
    lastAckedDurableSequence: 30,
    replayFromSequence: 31,
    replayThroughSequence: proof.checkpointDurableSequence,
    stateHash: digest("replayed-state"),
    predecessorControlReceiptHash: predecessor,
    observedDurableEventId: `observation-event-${sequence}`,
    observedDurableSequence: sequence,
  };
  return { ...preimage, receiptHash: hashJson(preimage) };
}

function resumeEnvelope(proof, route, controlReceipts = [activationReceipt(proof)]) {
  const preimage = { checkpointProof: proof, resumeRouteBinding: route, orderedControlReceipts: controlReceipts };
  return { ...preimage, envelopeHash: hashJson(preimage) };
}

function authoritativeCheckpointState(proof, dominanceFence = DOMINANCE_FENCE) {
  const preimage = {
    checkpointId: proof.checkpointId,
    checkpointHash: proof.checkpointHash,
    checkpointKind: proof.checkpointKind,
    sourceCheckpointEdgeId: proof.sourceCheckpointEdgeId,
    allowedResumeRouteIds: proof.allowedResumeRouteIds,
    runId: proof.runId,
    checkpointRunEpoch: proof.checkpointRunEpoch,
    dominanceEpoch: proof.dominanceEpoch,
    dominanceFence,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    grantId: proof.grantId,
    grantHash: proof.grantHash,
    grantRevocationVersion: proof.grantRevocationVersion,
    grantExpiresAt: proof.grantExpiresAt,
    stage: proof.stage,
    status: proof.status,
    candidateId: proof.candidateId,
    candidateHash: proof.candidateHash,
    patchSetId: proof.patchSetId,
    patchSetHash: proof.patchSetHash,
    baseVersionId: proof.baseVersionId,
    baseContentHash: proof.baseContentHash,
    contextBundleId: proof.contextBundleId,
    contextHash: proof.contextHash,
    policyBundleVersion: proof.policyBundleVersion,
    policyBundleHash: proof.policyBundleHash,
    dependencySnapshotId: proof.dependencySnapshotId,
    dependencySnapshotHash: proof.dependencySnapshotHash,
    readSetId: proof.readSetId,
    readSetHash: proof.readSetHash,
    checkpointDurableEventId: proof.checkpointDurableEventId,
    checkpointDurableSequence: proof.checkpointDurableSequence,
  };
  return { ...preimage, authoritativeCheckpointStateHash: hashJson(preimage) };
}

function rehashAuthoritativeCheckpointState(state) {
  const preimage = Object.fromEntries(Object.entries(state)
    .filter(([field]) => field !== "authoritativeCheckpointStateHash"));
  return {
    ...preimage,
    authoritativeCheckpointStateHash: hashJson(preimage),
  };
}

function mutateAuthoritativeCheckpointFence(state, field, value) {
  const fencePreimage = Object.fromEntries(Object.entries(state.dominanceFence)
    .filter(([key]) => key !== "fenceHash"));
  fencePreimage[field] = value;
  const dominanceFence = { ...fencePreimage, fenceHash: hashJson(fencePreimage) };
  return rehashAuthoritativeCheckpointState({ ...state, dominanceFence });
}

function resumeContext(proof, envelope) {
  const final = envelope.orderedControlReceipts.at(-1);
  return {
    chosenResumeRouteId: envelope.resumeRouteBinding.routeId,
    chosenResumeEdgeId: envelope.resumeRouteBinding.resumeEdgeId,
    chosenResumeGuard: envelope.resumeRouteBinding.resumeGuard,
    chosenResumeTargetNodeId: envelope.resumeRouteBinding.resumeTargetNodeId,
    currentRunEpoch: final.resumedRunEpoch,
    currentIntentRevisionId: proof.intentRevisionId,
    currentIntentRevisionSequence: proof.intentRevisionSequence,
    currentIntentRevisionHash: proof.intentRevisionHash,
    currentCancelEpoch: proof.cancelEpoch,
    currentGrantId: proof.grantId,
    currentGrantHash: proof.grantHash,
    currentGrantRevocationVersion: proof.grantRevocationVersion,
    authoritativeCheckpointState: authoritativeCheckpointState(proof),
    checkpointStore: checkpointStoresByProofHash.get(proof.proofHash),
    now: 100,
    ...controlEvidence(proof, envelope),
  };
}

function currentReceiptSet(proof, envelope) {
  const start = proof.certifiedNodeReceipts.length;
  const receipts = receiptChain(start, DOMINATORS.length, {
    runEpoch: envelope.orderedControlReceipts.at(-1).resumedRunEpoch,
    attemptId: "attempt-2",
    attemptRootHash: digest("attempt-root-2"),
    sequence: 50,
  });
  const preimage = {
    kind: "RESUMED_ATTEMPT",
    runId: proof.runId,
    currentRunEpoch: envelope.orderedControlReceipts.at(-1).resumedRunEpoch,
    dominanceEpoch: proof.dominanceEpoch,
    currentAttemptId: "attempt-2",
    dominanceFenceHash: proof.dominanceFenceHash,
    attemptRootHash: digest("attempt-root-2"),
    checkpointProofHash: proof.proofHash,
    verifiedResumeEnvelopeHash: envelope.envelopeHash,
    orderedNodeReceipts: receipts,
  };
  return { ...preimage, receiptSetHash: hashJson(preimage) };
}

function freshReceiptSet() {
  const preimage = {
    kind: "FRESH_ATTEMPT",
    runId: "run-1",
    currentRunEpoch: 9,
    dominanceEpoch: DOMINANCE_FENCE.dominanceEpoch,
    currentAttemptId: "attempt-fresh",
    dominanceFenceHash: DOMINANCE_FENCE.fenceHash,
    attemptRootHash: digest("attempt-root-fresh"),
    orderedNodeReceipts: receiptChain(0, DOMINATORS.length, {
      runEpoch: 9,
      attemptId: "attempt-fresh",
      attemptRootHash: digest("attempt-root-fresh"),
      sequence: 50,
    }),
  };
  return { ...preimage, receiptSetHash: hashJson(preimage) };
}

function authoritativeCurrentState(proof, receiptSet, dominanceFence = DOMINANCE_FENCE) {
  const preimage = {
    now: 100,
    currentRunEpoch: receiptSet.currentRunEpoch,
    currentGrantExpiresAt: proof.grantExpiresAt,
    currentIntentRevisionId: proof.intentRevisionId,
    currentIntentRevisionSequence: proof.intentRevisionSequence,
    currentIntentRevisionHash: proof.intentRevisionHash,
    currentCancelEpoch: proof.cancelEpoch,
    currentGrantId: proof.grantId,
    currentGrantHash: proof.grantHash,
    currentGrantRevocationVersion: proof.grantRevocationVersion,
    dominanceFence,
  };
  return { ...preimage, authoritativeStateHash: hashJson(preimage) };
}

function rehashAuthoritativeState(state) {
  const preimage = Object.fromEntries(Object.entries(state)
    .filter(([field]) => field !== "authoritativeStateHash"));
  return { ...preimage, authoritativeStateHash: hashJson(preimage) };
}

function mutateAuthoritativeFence(state, field, value) {
  const fencePreimage = Object.fromEntries(Object.entries(state.dominanceFence)
    .filter(([key]) => key !== "fenceHash"));
  fencePreimage[field] = value;
  const dominanceFence = { ...fencePreimage, fenceHash: hashJson(fencePreimage) };
  return rehashAuthoritativeState({ ...state, dominanceFence });
}

function canonicalWriteCurrent(permit, overrides = {}) {
  return {
    transactionId: permit.transactionId,
    transactionHash: permit.transactionHash,
    authorisationBindingHash: permit.authorisationBindingHash,
    runId: permit.runId,
    runEpoch: permit.runEpoch,
    cancelEpoch: permit.cancelEpoch,
    intentRevisionId: permit.intentRevisionId,
    intentRevisionSequence: permit.intentRevisionSequence,
    intentRevisionHash: permit.intentRevisionHash,
    grantId: permit.grantId,
    grantHash: permit.grantHash,
    grantRevocationVersion: permit.grantRevocationVersion,
    grantExpiresAt: 200,
    breakerId: permit.breakerId,
    breakerVersion: permit.breakerVersion,
    breakerState: "CLOSED",
    latestCancellationSequenceAtAcquisition: permit.observedLatestCancellationSequence,
    expectedPermitAcquiredEventId: permit.permitAcquiredEventId,
    expectedPermitAcquiredSequence: permit.permitAcquiredSequence,
    expectedNonceReservationReceiptId: permit.nonceReservationReceiptId,
    expectedPermitId: permit.permitId,
    expectedPermitHash: permit.permitHash,
    expectedSingleUseNonce: permit.singleUseNonce,
    currentCancellationSequence: permit.permitAcquiredSequence + 1,
    approvedScope: APPROVED_SCOPE,
    now: 100,
    ...overrides,
  };
}

function commitBindingFixture() {
  const dependencySnapshot = { dependencyIds: ["dependencies-1"] };
  const readSet = { entityIds: ["entity-1"] };
  const actualTouchedSet = {
    entityIds: ["entity-1"], componentIds: [], tokenIds: [], flowIds: [],
    screenIds: [], stateIds: [], propertyPathsByEntity: {},
    dependentInstanceIds: [], codeMappingIds: [], externalEffectIds: [],
  };
  const reversibilityContract = {
    class: "EXACT", conditions: [], externalEffects: [],
  };
  const approvalPreimage = {
    approvalBindingId: "approval-1",
    transactionId: "transaction-1",
    patchSetHash: digest("patch"),
    previewHash: digest("preview"),
    semanticDiffHash: digest("semantic-diff"),
    evaluationVectorHash: digest("evaluation-vector"),
    dependencySnapshotHash: hashJson(dependencySnapshot),
    readSetHash: hashJson(readSet),
    policyBundleHash: digest("policy"),
    grantHash: digest("grant"),
    intentRevisionHash: digest("revision"),
    destinationHashes: [digest("destination")],
    reversibilityContractHash: hashJson(reversibilityContract),
    approvedScope: APPROVED_SCOPE,
    expiresAt: 200,
  };
  const approvalBinding = {
    ...approvalPreimage,
    bindingHash: hashJson(approvalPreimage),
  };
  const transactionPreimage = {
    transactionId: approvalBinding.transactionId,
    transactionKind: "DESIGN_CHANGE",
    runId: "run-1",
    candidateId: "candidate-1",
    patchSetId: "patch-1",
    patchSetHash: approvalBinding.patchSetHash,
    baseVersionId: "base-1",
    baseContentHash: digest("base"),
    dependencySnapshot,
    dependencySnapshotHash: approvalBinding.dependencySnapshotHash,
    readSet,
    readSetHash: approvalBinding.readSetHash,
    validationPlanId: "validation-plan-1",
    validationReportId: "validation-report-1",
    evaluationVectorId: "evaluation-vector-1",
    previewId: "preview-1",
    authorisationReceiptIds: ["authorisation-receipt-1"],
    authorisationBindingHash: approvalBinding.bindingHash,
    policyBundleHash: approvalBinding.policyBundleHash,
    grantHash: approvalBinding.grantHash,
    intentFence: {
      intentRevisionId: "revision-1",
      intentRevisionSequence: 17,
      parentIntentRevisionIds: ["revision-0"],
      intentRevisionHash: approvalBinding.intentRevisionHash,
      cancelEpoch: 3,
    },
    actualTouchedSet,
    actualTouchedSetHash: hashJson(actualTouchedSet),
    reversibilityContract,
    idempotencyKey: "transaction-1",
    state: "APPROVED",
  };
  const commitTransaction = {
    ...transactionPreimage,
    transactionHash: hashJson(transactionPreimage),
  };
  return { approvalBinding, commitTransaction };
}

const CONTROL_AUTHORITY_FIELDS = [
  "authorityId", "activationReceiptHash", "activationOrdinal", "principalId",
  "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "now",
  "runId", "currentRunEpoch", "intentRevisionId", "intentRevisionSequence",
  "intentRevisionHash", "cancelEpoch", "checkpointId", "checkpointHash",
  "allowedControlKind", "authorityHash",
];

function checkpointAccessRequest(
  proof,
  receipt,
  controlKind,
  principalId = "principal-1",
  requestedAt = 90,
) {
  const preimage = {
    requestId: `access-${receipt.receiptId}`,
    controlKind,
    runId: proof.runId,
    expectedCheckpointId: proof.checkpointId,
    expectedCheckpointHash: proof.checkpointHash,
    expectedCheckpointRunEpoch: proof.checkpointRunEpoch,
    requestedIntentRevisionId: proof.intentRevisionId,
    requestedIntentRevisionSequence: proof.intentRevisionSequence,
    requestedIntentRevisionHash: proof.intentRevisionHash,
    requestedCancelEpoch: proof.cancelEpoch,
    principalId,
    grantId: proof.grantId,
    grantHash: proof.grantHash,
    requestedAt,
  };
  return { ...preimage, requestHash: hashJson(preimage) };
}

function authoritativeControlState(
  proof,
  receipt,
  principalId = "principal-1",
  now = 100,
) {
  const preimage = {
    authorityId: `authority-${receipt.receiptId}`,
    activationReceiptHash: receipt.receiptHash,
    activationOrdinal: receipt.activationOrdinal,
    principalId,
    grantId: proof.grantId,
    grantHash: proof.grantHash,
    grantRevocationVersion: proof.grantRevocationVersion,
    grantExpiresAt: proof.grantExpiresAt,
    now,
    runId: proof.runId,
    currentRunEpoch: receipt.predecessorRunEpoch,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    checkpointId: proof.checkpointId,
    checkpointHash: proof.checkpointHash,
    allowedControlKind: receipt.controlKind,
  };
  return { ...preimage, authorityHash: hashJson(preimage) };
}

function rehashClosedRecord(record, hashField, fields) {
  const preimage = Object.fromEntries(fields
    .filter((field) => field !== hashField)
    .map((field) => [field, record[field]]));
  return { ...preimage, [hashField]: hashJson(preimage) };
}

function controlEvidence(proof, envelope) {
  const checkpointAccessRequests = {};
  const authoritativeControlStates = {};
  let evidenceTime = 90;
  const finalReceipt = envelope.orderedControlReceipts.at(-1);
  for (const receipt of envelope.orderedControlReceipts) {
    const isObservation = Object.hasOwn(receipt, "observedRunEpoch");
    if (isObservation || receipt.controlKind === "TAKE_OVER") {
      checkpointAccessRequests[receipt.receiptHash] = checkpointAccessRequest(
        proof,
        receipt,
        isObservation ? "RECONNECT" : "TAKE_OVER",
        "principal-1",
        evidenceTime,
      );
      evidenceTime += 1;
    }
    if (Object.hasOwn(receipt, "activationOrdinal")) {
      const authorityNow = receipt === finalReceipt && receipt.controlKind === "RESUME"
        ? 100
        : evidenceTime;
      authoritativeControlStates[receipt.receiptHash] = authoritativeControlState(
        proof,
        receipt,
        "principal-1",
        authorityNow,
      );
      evidenceTime = authorityNow + 1;
    }
  }
  return { checkpointAccessRequests, authoritativeControlStates };
}

function rehashNodeReceiptChain(receipts, mutate) {
  const result = [];
  for (const [index, source] of receipts.entries()) {
    const fields = source.chainKind === "ROOT"
      ? TASK7_MANIFEST_CONTRACT.types.NodeReceipt.variants[0].fields
      : TASK7_MANIFEST_CONTRACT.types.NodeReceipt.variants[1].fields;
    const changed = mutate({ ...source }, index);
    if (index > 0) changed.predecessorReceiptHash = result.at(-1).receiptHash;
    const hashPreimage = Object.fromEntries(fields
      .filter((field) => field !== "receiptHash")
      .map((field) => [field, changed[field]]));
    changed.receiptHash = hashJson(hashPreimage);
    result.push(Object.fromEntries(fields.map((field) => [field, changed[field]])));
  }
  return result;
}

function rehashCheckpointProof(proof, certifiedNodeReceipts) {
  const fields = TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof.fields;
  const changed = { ...proof, certifiedNodeReceipts };
  const preimage = Object.fromEntries(fields
    .filter((field) => field !== "proofHash")
    .map((field) => [field, changed[field]]));
  return { ...preimage, proofHash: hashJson(preimage) };
}

function rehashCheckpointFields(proof, changes) {
  const fields = TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof.fields;
  const changed = { ...proof, ...changes };
  const preimage = Object.fromEntries(fields
    .filter((field) => field !== "proofHash")
    .map((field) => [field, changed[field]]));
  return { ...preimage, proofHash: hashJson(preimage) };
}

function rehashControlChain(proof, receipts, mutate) {
  const result = [];
  let predecessorControlReceiptHash = proof.proofHash;
  let priorActivationReceiptHash;
  for (const [index, source] of receipts.entries()) {
    const changed = mutate({ ...source }, index);
    changed.predecessorControlReceiptHash = predecessorControlReceiptHash;
    if (changed.activationOrdinal > 0) {
      changed.priorActivationReceiptHash = priorActivationReceiptHash;
    }
    delete changed.receiptHash;
    const receiptHash = hashJson(changed);
    const receipt = { ...changed, receiptHash };
    result.push(receipt);
    predecessorControlReceiptHash = receiptHash;
    if (Object.hasOwn(receipt, "activationOrdinal")) priorActivationReceiptHash = receiptHash;
  }
  return result;
}

test("Task 7 oracle is a literal deep-frozen specification for the final brief", () => {
  assert.equal(TASK7_ORACLE.briefSha256, "297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16");
  assert.equal(Object.isFrozen(TASK7_ORACLE), true);
  assert.equal(Object.isFrozen(TASK7_MANIFEST_CONTRACT.types.DecisionResult.variants), true);
  assert.equal(TASK7_SCENE_ELEMENTS.length, 18);
  assert.deepEqual(TASK7_SCENE_ELEMENTS.map(({ id }) => id), TASK7_ELEMENT_ORDER);
  assert.deepEqual(
    TASK7_SCENE_ELEMENTS.map(({ index }) => index),
    Array.from({ length: 18 }, (_, index) => `t700000${String(index + 1).padStart(2, "0")}`),
  );
});

test("Task 7 exposes one malformed-safe contract validator through the facade", () => {
  assert.equal(typeof validator.validateTask7Contracts, "function");
  assert.deepEqual(
    validator.validateTask7Contracts?.(null, null, null),
    [{ code: "TASK7_VALIDATOR_INPUT_MALFORMED", detail: "scene/graph/manifest" }],
  );
});

test("the integrated scene and manifest satisfy the independent Task 7 oracle", () => {
  assert.deepEqual(validateTask7(), []);
});

test("missing task7Contracts is a stable semantic issue, never an internal failure", () => {
  const manifest = readManifest();
  delete manifest.task7Contracts;
  assert.deepEqual(
    validateTask7(readScene(), manifest).filter(({ code }) => code.startsWith("TASK7_MANIFEST")),
    [{ code: "TASK7_MANIFEST_CONTRACT_MISSING", detail: "task7Contracts" }],
  );
});

test("Task 7 preserves exact scene metadata and the approved physical suffix", () => {
  const scene = readScene();
  assert.deepEqual(
    { type: scene.type, version: scene.version, source: scene.source, appState: scene.appState, hasFiles: Object.hasOwn(scene, "files") },
    { type: "excalidraw", version: 2, source: "mcp-excalidraw-server", appState: { viewBackgroundColor: "#ffffff", gridSize: null }, hasFiles: false },
  );
  assert.deepEqual(scene.elements.slice(9120), TASK7_SCENE_ELEMENTS);
});

test("v9 cards state run-wide presence, adaptive interaction, checkpoint and nonce contracts exactly", () => {
  const scene = readScene();
  const run = scene.elements.find(({ id }) => id === "alg2_contract_run-label");
  const commit = scene.elements.find(({ id }) => id === "alg2_contract_commit-label");
  const outcome = scene.elements.find(({ id }) => id === "alg2_run_outcome_contract-label");
  const checkpointLine = "CheckpointIssueRequest + CheckpointIssueAuthority → atomic issue+persist → DurableCheckpointProof + CheckpointPersistenceReceipt; same request replay=idempotent; changed request=CONFLICT; non-monotonic/non-causal=reject";
  const presenceLine = "Run acceptance starts synchronous local UI paint ≤1000ms independent of tool/model/persistence; async persistence is coalesced/backpressured and cannot stop paint";
  const interactionLine = "InteractionProfile adapts autonomy · computePriority · diversity · explanationDepth · approvalRiskTolerance with preference/inference provenance; never relaxes safety/value/high-impact approval";
  const nonceLine = "CM090 atomically reserves nonce + persists acquisition/CommitPermit; CM100 requires authoritative NonceConsumptionReceipt for same permit/hash/nonce; one winner, exact replay same receipt, mismatch conflict";
  assert.equal(run.text, `RUN / EVENT CONTRACT
RunState: principal + grant/hash/expiry/revocation · ACTIVE RunStatus | TERMINAL outcome
run/revision/sequence/hash · runEpoch/cancelEpoch · base/dependencies/policy
branches/checkpoint · cost ledger · durable sequence/ACK · exactly-one terminal ref
EventHeader: event/run/sequence/durable/time + exact revision/cancel/base/policy fences
server-monotonic sequence · heartbeat ephemeral · terminal durable
${checkpointLine}
${presenceLine}
${interactionLine}`);
  assert.equal(run.originalText, run.text);
  assert.equal(commit.text, `TRANSACTION / RESULT / OUTCOME CONTRACT
CommitTransaction immutable: base + patch + validation + evaluation + approval binding
read/touched/dependency/policy/grant/intent hashes · idempotency · transactionHash
CommitPermit binds exact transactionHash + authorisationBindingHash
CanonicalVersionTruth: CHANGED(receipt) | UNCHANGED(lookup) | UNKNOWN(reconciliation)
DecisionResult: exact 8 C outcomes; BRIDGE_PARTIAL impossible
RunOutcome: exact 11 M-owned terminal codes; resource truth preserved
persisted COMMITTED remains authoritative · alg2_m_terminal emits exactly once
${nonceLine}`);
  assert.equal(commit.originalText, commit.text);
  assert.equal(outcome.text, `RunOutcomeCode (terminal; exactly one)

COMMITTED | PREVIEW_READY | PARTIAL_VALID
REJECTED | ABSTAINED | CANCELLED_NO_COMMIT
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT
INDETERMINATE | BRIDGE_PARTIAL

Carries derivedCanonicalVersionChanged computed from CanonicalVersionTruth; boolean is not authoritative; result/candidate IDs;
conflict/diagnostic/review IDs; recovery options;
audit event IDs; optional resume command.
COMMITTED remains authoritative after persistence.`);
  assert.equal(outcome.originalText, outcome.text);
  assert.equal(readManifest().task7Contracts.schemaVersion, "task7-contracts-v9");
  assert.equal(Object.keys(readManifest().task7Contracts.types).length, 48);
  assert.equal(scene.elements.length, 9138);
  assert.equal(scene.elements.filter(({ type }) => type === "arrow").length, 3253);
});

test("Task 7 validates all exact boundary descriptors against executable edges", () => {
  const manifest = readManifest();
  assert.deepEqual(manifest.task7Contracts?.boundaryBindings, TASK7_MANIFEST_CONTRACT.boundaryBindings);
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.boundaryBindings.C_CHECKPOINT_CONTROL.map(({ edgeId }) => edgeId), [
    "alg2_e_reconnect_c", "alg2_e_takeover_c",
  ]);
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.boundaryBindings.C_RESUME.map(({ payloadType }) => payloadType), [
    "VerifiedResumeEnvelope.C_RESTART_GENERIC", "VerifiedResumeEnvelope.C_RESTART_ASYNC",
    "VerifiedResumeEnvelope.C_VALUE_POLICY", "VerifiedResumeEnvelope.C_MANUAL_REVIEW",
    "VerifiedResumeEnvelope.C_APPROVAL",
  ]);
  assert.equal(task7Codes().has("TASK7_BOUNDARY_BINDING_MISMATCH"), false);
});

test("terminal guards derive exactly the eleven M-owned outcomes", () => {
  const manifest = readManifest();
  const emitted = new Set(TASK7_MANIFEST_CONTRACT.boundaryBindings.M_TERMINAL
    .map(({ guard }) => guard.replace(/^emit /, "")));
  assert.deepEqual([...emitted].sort(), [...manifest.task7Contracts.legend.runOutcomeCode].sort());
  assert.equal(emitted.has("CONFLICT"), false);
  assert.equal([...emitted].some((code) => code.startsWith("AWAITING_")), false);
});

test("the exact dominator, permit, outcome and Task 6 projection schemas are closed", () => {
  const types = readManifest().task7Contracts?.types ?? {};
  assert.deepEqual(types.NodeReceipt?.variants?.map(({ kind, fields }) => [kind, fields]), [
    ["ROOT", [
      "receiptId", "nodeId", "runId", "runEpoch", "attemptId", "dominanceEpoch",
      "dominanceFenceHash", "ordinal", "ingressEdgeIds", "successEdgeId", "successGuard",
      "completedDurableEventId", "completedDurableSequence", "attemptRootHash", "chainKind", "receiptHash",
    ]],
    ["SUCCESSOR", [
      "receiptId", "nodeId", "runId", "runEpoch", "attemptId", "dominanceEpoch",
      "dominanceFenceHash", "ordinal", "ingressEdgeIds", "successEdgeId", "successGuard",
      "completedDurableEventId", "completedDurableSequence", "attemptRootHash", "chainKind", "receiptHash",
      "predecessorReceiptHash",
    ]],
  ]);
  assert.deepEqual(types.CCommitDominatorReceiptDescriptor?.rows, DOMINATOR_DESCRIPTORS);
  assert.deepEqual(types.DurableCheckpointProof?.profiles?.map(({ name, receiptNodeIds }) => [name, receiptNodeIds.length]), [
    ["C_RESTART", 0], ["C_MANUAL_REVIEW", 3],
    ["C_VALUE_POLICY", 5], ["C_APPROVAL", 7],
  ]);
  assert.deepEqual(types.ResumeRouteBinding?.rows, RESUME_ROUTES);
  assert.deepEqual(types.CommitPermit?.fields, [
    "permitId", "transactionId", "transactionHash", "authorisationBindingHash",
    "runId", "runEpoch", "cancelEpoch", "intentRevisionId", "intentRevisionSequence",
    "intentRevisionHash", "grantId", "grantHash", "grantRevocationVersion",
    "breakerId", "breakerVersion", "breakerState", "observedLatestCancellationSequence",
    "permitAcquiredEventId", "permitAcquiredSequence", "nonceReservationReceiptId",
    "singleUseNonce", "persistenceBoundary", "issuedAt", "expiresAt", "permitHash",
  ]);
  assert.deepEqual(types.RunOutcome?.commonFields, [
    "outcomeId", "runId", "attemptId", "code", "canonicalVersionTruth",
    "derivedCanonicalVersionChanged", "resultIds", "candidateIds", "conflictIds",
    "diagnosticIds", "humanReviewRequirementIds", "recoveryOptions", "auditEventIds",
    "payload", "emittedAt", "outcomeHash",
  ]);
  assert.deepEqual(types.RunOutcome?.payloadVariants?.filter(({ code }) => code === "INDETERMINATE")
    .map(({ form, canonicalVersionTruth }) => [form, canonicalVersionTruth]), [
    ["CANONICAL_PRE", "UNCHANGED.NOT_STARTED"], ["CANONICAL_UNRESOLVED", "UNKNOWN"],
    ["CANONICAL_POST", "CHANGED"], ["NON_DESIGN_RESOURCE", "UNCHANGED"],
  ]);
  assert.deepEqual(types.CanonicalVersionTruth?.variants?.map(({ kind, form }) => [kind, form ?? null]), [
    ["CHANGED", null], ["UNCHANGED", "LOOKUP"], ["UNCHANGED", "NOT_STARTED"], ["UNKNOWN", null],
  ]);
  assert.deepEqual(types.MOwnedRunOutcomeProjection?.fixedRows, PROJECTION_FIXED_ROWS);
  assert.deepEqual(types.MOwnedRunOutcomeProjection?.outcomeTruthCases, PROJECTION_TRUTH_CASES);
});

test("four checkpoint profiles and five routes require a final causal RESUME activation", async () => {
  const task7 = await import("./validate-algorithm-v0.2.task7.mjs").catch(() => ({}));
  const allowsResume = task7.verifiedResumeEnvelopeAllowsResume ?? (() => false);
  const allowsCheckpoint = task7.durableCheckpointProofAllowsResume ?? (() => false);
  for (const route of RESUME_ROUTES) {
    const profile = CHECKPOINT_PROFILES.find(([checkpointKind]) => checkpointKind === route.checkpointKind);
    const proof = makeCheckpointProof(profile);
    const envelope = resumeEnvelope(proof, route);
    const context = resumeContext(proof, envelope);
    assert.equal(proof.certifiedNodeReceipts.length, profile[4], route.routeId);
    assert.equal(allowsResume(envelope, context), true, route.routeId);
    assert.equal(allowsResume({ ...envelope, orderedControlReceipts: [] }, context), false, `${route.routeId} proof only`);
    assert.equal(allowsResume(resumeEnvelope(proof, route, [activationReceipt(proof, { controlKind: "TAKE_OVER" })]), context), false, `${route.routeId} take-over only`);
  }

  const proof = makeCheckpointProof(CHECKPOINT_PROFILES[3]);
  const route = RESUME_ROUTES[4];
  const takeover = activationReceipt(proof, { controlKind: "TAKE_OVER" });
  const observation = observationReceipt(proof, takeover.receiptHash, takeover.resumedRunEpoch, 42);
  const resume = activationReceipt(proof, {
    activationOrdinal: 1,
    predecessorRunEpoch: takeover.resumedRunEpoch,
    predecessorControlReceiptHash: observation.receiptHash,
    priorActivationReceiptHash: takeover.receiptHash,
    sequence: 43,
  });
  const envelope = resumeEnvelope(proof, route, [takeover, observation, resume]);
  const context = resumeContext(proof, envelope);
  assert.equal(allowsResume(envelope, context), true, "TAKE_OVER -> RECONNECT -> RESUME");
  const accessKeys = Object.keys(context.checkpointAccessRequests);
  const authorityKeys = Object.keys(context.authoritativeControlStates);
  const missingAccessRequests = { ...context.checkpointAccessRequests };
  delete missingAccessRequests[accessKeys[0]];
  assert.equal(
    allowsResume(envelope, { ...context, checkpointAccessRequests: missingAccessRequests }),
    false,
    "every reconnect/take-over requires its own access request",
  );
  const missingControlStates = { ...context.authoritativeControlStates };
  delete missingControlStates[authorityKeys.at(-1)];
  assert.equal(
    allowsResume(envelope, { ...context, authoritativeControlStates: missingControlStates }),
    false,
    "final RESUME requires an independent current authority snapshot",
  );
  const accessFields = TASK7_MANIFEST_CONTRACT.types.CheckpointAccessRequest.fields;
  const forgedPrincipalRequest = rehashClosedRecord({
    ...context.checkpointAccessRequests[accessKeys[0]],
    principalId: "principal-forged",
  }, "requestHash", accessFields);
  assert.equal(
    allowsResume(envelope, {
      ...context,
      checkpointAccessRequests: {
        ...context.checkpointAccessRequests,
        [accessKeys[0]]: forgedPrincipalRequest,
      },
    }),
    false,
    "forged access-request principal cannot activate control",
  );
  for (const [changes, witness] of [
    [{ grantExpiresAt: 100 }, "expired control grant"],
    [{ grantRevocationVersion: 5 }, "stale control grant revocation"],
    [{ allowedControlKind: "TAKE_OVER" }, "wrong allowed control kind"],
    [{ currentRunEpoch: resume.predecessorRunEpoch + 1 }, "wrong current control epoch"],
    [{ checkpointHash: "checkpoint-hash-forged" }, "wrong current checkpoint"],
  ]) {
    const authorityKey = authorityKeys.at(-1);
    const changedState = rehashClosedRecord({
      ...context.authoritativeControlStates[authorityKey],
      ...changes,
    }, "authorityHash", CONTROL_AUTHORITY_FIELDS);
    assert.equal(
      allowsResume(envelope, {
        ...context,
        authoritativeControlStates: {
          ...context.authoritativeControlStates,
          [authorityKey]: changedState,
        },
      }),
      false,
      witness,
    );
  }
  const reusedRequest = rehashClosedRecord({
    ...context.checkpointAccessRequests[accessKeys[1]],
    requestId: context.checkpointAccessRequests[accessKeys[0]].requestId,
  }, "requestHash", accessFields);
  assert.equal(
    allowsResume(envelope, {
      ...context,
      checkpointAccessRequests: {
        ...context.checkpointAccessRequests,
        [accessKeys[1]]: reusedRequest,
      },
    }),
    false,
    "access request IDs cannot be replayed across controls",
  );
  const rewindReconnectRequest = rehashClosedRecord({
    ...context.checkpointAccessRequests[accessKeys[1]],
    requestedAt: context.checkpointAccessRequests[accessKeys[0]].requestedAt - 1,
  }, "requestHash", accessFields);
  assert.equal(
    allowsResume(envelope, {
      ...context,
      checkpointAccessRequests: {
        ...context.checkpointAccessRequests,
        [accessKeys[1]]: rewindReconnectRequest,
      },
    }),
    false,
    "later RECONNECT request cannot move before prior control time",
  );
  const beforeRequestTakeoverState = rehashClosedRecord({
    ...context.authoritativeControlStates[authorityKeys[0]],
    now: context.checkpointAccessRequests[accessKeys[0]].requestedAt - 1,
  }, "authorityHash", CONTROL_AUTHORITY_FIELDS);
  assert.equal(
    allowsResume(envelope, {
      ...context,
      authoritativeControlStates: {
        ...context.authoritativeControlStates,
        [authorityKeys[0]]: beforeRequestTakeoverState,
      },
    }),
    false,
    "TAKE_OVER authority cannot precede its request",
  );
  const rewindFinalResumeState = rehashClosedRecord({
    ...context.authoritativeControlStates[authorityKeys.at(-1)],
    now: context.checkpointAccessRequests[accessKeys.at(-1)].requestedAt - 1,
  }, "authorityHash", CONTROL_AUTHORITY_FIELDS);
  assert.equal(
    allowsResume(envelope, {
      ...context,
      authoritativeControlStates: {
        ...context.authoritativeControlStates,
        [authorityKeys.at(-1)]: rewindFinalResumeState,
      },
    }),
    false,
    "final RESUME authority must be the latest causal control evidence",
  );
  const equalityAccessRequests = Object.fromEntries(accessKeys.map((key) => [
    key,
    rehashClosedRecord({
      ...context.checkpointAccessRequests[key],
      requestedAt: 95,
    }, "requestHash", accessFields),
  ]));
  const equalityControlStates = Object.fromEntries(authorityKeys.map((key) => [
    key,
    rehashClosedRecord({
      ...context.authoritativeControlStates[key],
      now: 95,
    }, "authorityHash", CONTROL_AUTHORITY_FIELDS),
  ]));
  assert.equal(
    allowsResume(envelope, {
      ...context,
      now: 95,
      checkpointAccessRequests: equalityAccessRequests,
      authoritativeControlStates: equalityControlStates,
    }),
    true,
    "equal causal evidence times are allowed",
  );
  const replayWindowWitness = (changes) => {
    const receipts = rehashControlChain(
      proof,
      [takeover, observation, resume],
      (receipt) => Object.hasOwn(receipt, "lastAckedDurableSequence")
        ? { ...receipt, ...changes }
        : receipt,
    );
    const changedEnvelope = resumeEnvelope(proof, route, receipts);
    return [changedEnvelope, resumeContext(proof, changedEnvelope)];
  };
  for (const [changes, witness] of [
    [{ lastAckedDurableSequence: 47, replayFromSequence: 48 }, "ACK beyond checkpoint"],
    [{ replayThroughSequence: 41 }, "replay through beyond checkpoint"],
    [{ replayThroughSequence: 39 }, "replay through before checkpoint"],
    [{ replayFromSequence: 32 }, "wrong replay start"],
    [{ lastAckedDurableSequence: 30.5, replayFromSequence: 31.5 }, "fractional ACK window"],
    [{ lastAckedDurableSequence: -1, replayFromSequence: 0 }, "negative ACK window"],
  ]) {
    const [changedEnvelope, changedContext] = replayWindowWitness(changes);
    assert.equal(allowsResume(changedEnvelope, changedContext), false, witness);
  }
  const [emptyReplayEnvelope, emptyReplayContext] = replayWindowWitness({
    lastAckedDurableSequence: proof.checkpointDurableSequence,
    replayFromSequence: proof.checkpointDurableSequence + 1,
  });
  assert.equal(
    allowsResume(emptyReplayEnvelope, emptyReplayContext),
    true,
    "ACK at checkpoint permits the intentional empty replay interval",
  );
  assert.equal(allowsResume(resumeEnvelope(proof, route, [observation]), context), false, "reconnect gives no resume credit");
  assert.equal(allowsResume(resumeEnvelope(proof, route, [takeover, resume]), context), false, "broken control chain");
  assert.equal(allowsResume(resumeEnvelope(proof, route, [{ ...takeover, resumedRunEpoch: 10 }, observation, resume]), context), false, "epoch must increment by one");
  assert.equal(allowsResume(envelope, { ...context, currentRunEpoch: context.currentRunEpoch + 1 }), false, "stale current epoch");
  assert.equal(allowsResume(envelope, { ...context, currentIntentRevisionSequence: 18 }), false, "stale intent sequence");
  for (const [field, value] of [
    ["checkpointId", "checkpoint-other"],
    ["checkpointHash", "checkpoint-hash-other"],
    ["checkpointKind", "C_RESTART"],
    ["sourceCheckpointEdgeId", "alg2_e_pause_c"],
    ["allowedResumeRouteIds", ["C_RESTART_GENERIC"]],
    ["runId", "run-other"],
    ["checkpointRunEpoch", 7],
    ["dominanceEpoch", 4],
    ["status", "PAUSED"],
    ["stage", "B"],
    ["candidateId", "candidate-other"], ["candidateHash", "candidate-hash-other"],
    ["patchSetId", "patch-other"], ["patchSetHash", "patch-hash-other"],
    ["baseVersionId", "base-other"], ["baseContentHash", "base-hash-other"],
    ["contextBundleId", "context-other"], ["contextHash", "context-hash-other"],
    ["policyBundleVersion", "policy-v2"], ["policyBundleHash", "policy-hash-other"],
    ["dependencySnapshotId", "dependencies-other"], ["dependencySnapshotHash", "dependencies-hash-other"],
    ["readSetId", "read-set-other"], ["readSetHash", "read-set-hash-other"],
    ["checkpointDurableEventId", "checkpoint-event-other"],
    ["checkpointDurableSequence", 39],
  ]) {
    const authoritativeCheckpointState = rehashAuthoritativeCheckpointState({
      ...context.authoritativeCheckpointState,
      [field]: value,
    });
    assert.equal(
      allowsResume(envelope, { ...context, authoritativeCheckpointState }),
      false,
      `authoritative checkpoint ${field}`,
    );
  }
  const changedCheckpointFence = mutateAuthoritativeCheckpointFence(
    context.authoritativeCheckpointState,
    "fenceId",
    "checkpoint-fence-other",
  );
  assert.equal(
    allowsResume(envelope, { ...context, authoritativeCheckpointState: changedCheckpointFence }),
    false,
    "authoritative checkpoint dominance fence",
  );
  for (const invalidEpoch of [8.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafeProof = rehashCheckpointFields(
      makeCheckpointProof(CHECKPOINT_PROFILES[0]),
      { checkpointRunEpoch: invalidEpoch },
    );
    const unsafeEnvelope = resumeEnvelope(unsafeProof, RESUME_ROUTES[0]);
    const unsafeContext = {
      ...resumeContext(unsafeProof, unsafeEnvelope),
      authoritativeCheckpointState: authoritativeCheckpointState(unsafeProof),
    };
    assert.equal(allowsResume(unsafeEnvelope, unsafeContext), false, `checkpointRunEpoch=${invalidEpoch}`);
  }
  for (const invalidNow of [100.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(allowsResume(envelope, { ...context, now: invalidNow }), false, `resume now=${invalidNow}`);
  }

  const manualProof = makeCheckpointProof(CHECKPOINT_PROFILES[1]);
  const duplicateCheckpointProof = rehashCheckpointProof(
    manualProof,
    rehashNodeReceiptChain(manualProof.certifiedNodeReceipts, (receipt) => ({
      ...receipt,
      receiptId: "DUPLICATE-ID",
    })),
  );
  const duplicateCheckpointEnvelope = resumeEnvelope(duplicateCheckpointProof, RESUME_ROUTES[3]);
  assert.equal(
    allowsResume(
      duplicateCheckpointEnvelope,
      resumeContext(duplicateCheckpointProof, duplicateCheckpointEnvelope),
    ),
    false,
    "duplicate checkpoint receipt IDs",
  );
  const blankEventProof = rehashCheckpointProof(
    manualProof,
    rehashNodeReceiptChain(manualProof.certifiedNodeReceipts, (receipt, index) => ({
      ...receipt,
      completedDurableEventId: index === 1 ? "" : receipt.completedDurableEventId,
    })),
  );
  const blankEventEnvelope = resumeEnvelope(blankEventProof, RESUME_ROUTES[3]);
  assert.equal(
    allowsResume(blankEventEnvelope, resumeContext(blankEventProof, blankEventEnvelope)),
    false,
    "checkpoint receipt durable event must be nonempty",
  );

  const duplicateControlReceipts = rehashControlChain(
    proof,
    [takeover, observation, resume],
    (receipt) => ({ ...receipt, receiptId: "DUPLICATE-CONTROL-ID" }),
  );
  const duplicateControlEnvelope = resumeEnvelope(proof, route, duplicateControlReceipts);
  assert.equal(
    allowsResume(duplicateControlEnvelope, resumeContext(proof, duplicateControlEnvelope)),
    false,
    "duplicate control receipt IDs",
  );
  const blankControlReceipts = rehashControlChain(
    proof,
    [activationReceipt(proof)],
    (receipt) => ({ ...receipt, activatedDurableEventId: "" }),
  );
  const blankControlEnvelope = resumeEnvelope(proof, route, blankControlReceipts);
  assert.equal(
    allowsResume(blankControlEnvelope, resumeContext(proof, blankControlEnvelope)),
    false,
    "control durable event must be nonempty",
  );

  const checkpointRequiredStrings = [
    "proofId", "checkpointId", "checkpointHash", "runId",
    "intentRevisionId", "intentRevisionHash", "grantId", "grantHash",
    "candidateId", "candidateHash", "patchSetId", "patchSetHash",
    "baseVersionId", "baseContentHash", "contextBundleId", "contextHash",
    "policyBundleVersion", "policyBundleHash", "dependencySnapshotId",
    "dependencySnapshotHash", "readSetId", "readSetHash",
    "checkpointDurableEventId",
  ];
  const checkpointFenceStrings = new Set(Object.keys(DOMINANCE_FENCE_PREIMAGE)
    .filter((field) => typeof DOMINANCE_FENCE_PREIMAGE[field] === "string"));
  const blankCheckpointWitness = (blankFields) => {
    const blankSet = new Set(blankFields);
    const fencePreimage = {
      ...DOMINANCE_FENCE_PREIMAGE,
      ...Object.fromEntries([...blankSet]
        .filter((field) => checkpointFenceStrings.has(field))
        .map((field) => [field, ""])),
    };
    const dominanceFence = { ...fencePreimage, fenceHash: hashJson(fencePreimage) };
    const source = makeCheckpointProof(CHECKPOINT_PROFILES[0]);
    const unsafeProof = rehashCheckpointFields(source, {
      ...Object.fromEntries([...blankSet].map((field) => [field, ""])),
      dominanceFenceHash: dominanceFence.fenceHash,
    });
    const unsafeEnvelope = resumeEnvelope(unsafeProof, RESUME_ROUTES[0]);
    const unsafeContext = {
      ...resumeContext(unsafeProof, unsafeEnvelope),
      authoritativeCheckpointState: authoritativeCheckpointState(unsafeProof, dominanceFence),
    };
    return { unsafeProof, unsafeContext };
  };
  for (const field of checkpointRequiredStrings) {
    const { unsafeProof, unsafeContext } = blankCheckpointWitness([field]);
    assert.equal(allowsCheckpoint(unsafeProof, unsafeContext), false, `blank checkpoint ${field}`);
  }
  const allBlankCheckpoint = blankCheckpointWitness(checkpointRequiredStrings);
  assert.equal(
    allowsCheckpoint(allBlankCheckpoint.unsafeProof, allBlankCheckpoint.unsafeContext),
    false,
    "all checkpoint identity strings blank",
  );
});

test("checkpoint/current receipts and CCommitDominanceProof reject fabricated reachability", async () => {
  const task7 = await import("./validate-algorithm-v0.2.task7.mjs").catch(() => ({}));
  const allowsDominance = task7.cCommitDominanceProofAllowsCommit ?? (() => false);
  const proof = makeCheckpointProof(CHECKPOINT_PROFILES[3]);
  const envelope = resumeEnvelope(proof, RESUME_ROUTES[4]);
  const receiptSet = currentReceiptSet(proof, envelope);
  const resumedAcquisitionReceipt = receiptSet.orderedNodeReceipts.at(-1);
  const { approvalBinding, commitTransaction } = commitBindingFixture();
  const permitPreimage = {
    permitId: "permit-1", transactionId: commitTransaction.transactionId,
    transactionHash: commitTransaction.transactionHash,
    authorisationBindingHash: approvalBinding.bindingHash, runId: "run-1", runEpoch: 9,
    cancelEpoch: 3, intentRevisionId: "revision-1", intentRevisionSequence: 17,
    intentRevisionHash: digest("revision"), grantId: "grant-1", grantHash: digest("grant"),
    grantRevocationVersion: 4, breakerId: "breaker-1", breakerVersion: 5,
    breakerState: "CLOSED", observedLatestCancellationSequence: null,
    permitAcquiredEventId: resumedAcquisitionReceipt.completedDurableEventId,
    permitAcquiredSequence: resumedAcquisitionReceipt.completedDurableSequence,
    nonceReservationReceiptId: "nonce-reservation-1", singleUseNonce: "nonce-1",
    persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED", issuedAt: 90,
    expiresAt: 200,
  };
  const permit = { ...permitPreimage, permitHash: hashJson(permitPreimage) };
  const dominancePreimage = {
    proofId: "dominance-proof-1", kind: "RESUMED", runId: "run-1", currentRunEpoch: 9,
    dominanceEpoch: 3, currentAttemptId: "attempt-2", dominanceFenceHash: DOMINANCE_FENCE.fenceHash,
    verifiedExecutionReceiptSetHash: receiptSet.receiptSetHash,
    orderedDominatorReceipts: [...proof.certifiedNodeReceipts, ...receiptSet.orderedNodeReceipts],
    approvalBindingId: approvalBinding.approvalBindingId,
    approvalBindingHash: approvalBinding.bindingHash,
    transactionId: commitTransaction.transactionId,
    transactionHash: commitTransaction.transactionHash,
    permitId: permit.permitId, permitHash: permit.permitHash,
    checkpointProofHash: proof.proofHash, verifiedResumeEnvelopeHash: envelope.envelopeHash,
  };
  const dominanceProof = { ...dominancePreimage, proofHash: hashJson(dominancePreimage) };
  const canonicalWrite = canonicalWriteCurrent(permit);
  const nonceReservationStore = new InMemoryNonceReservationStore();
  const nonceTransition = await nonceReservationStore.authorizeCanonicalWrite({
    permit,
    current: canonicalWrite,
  });
  assert.equal(nonceTransition.kind, "CONSUMED");
  const context = {
    verifiedExecutionReceiptSet: receiptSet, verifiedResumeEnvelope: envelope,
    commitPermit: permit,
    approvalBinding,
    commitTransaction,
    authoritativeCurrentState: authoritativeCurrentState(proof, receiptSet),
    authoritativeCheckpointState: authoritativeCheckpointState(proof),
    checkpointStore: checkpointStoresByProofHash.get(proof.proofHash),
    checkpointAccessRequests: controlEvidence(proof, envelope).checkpointAccessRequests,
    authoritativeControlStates: controlEvidence(proof, envelope).authoritativeControlStates,
    canonicalWriteCurrent: canonicalWrite,
    nonceReservationStore,
    nonceConsumptionReceipt: nonceTransition.receipt,
    approvalAuthorityVerifier: (candidate) =>
      candidate.bindingHash === approvalBinding.bindingHash,
    authorisationReceiptVerifier: (receiptId, verifierContext) =>
      receiptId === "authorisation-receipt-1" &&
      verifierContext.transaction.transactionHash === commitTransaction.transactionHash,
    visitedNodes: DOMINATORS,
  };
  assert.equal(allowsDominance(dominanceProof, context), true);
  for (const [field, value] of [
    ["permitAcquiredEventId", "permit-event-spliced"],
    ["permitAcquiredSequence", permit.permitAcquiredSequence + 1],
  ]) {
    const mismatchedPermitPreimage = { ...permitPreimage, [field]: value };
    const mismatchedPermit = {
      ...mismatchedPermitPreimage,
      permitHash: hashJson(mismatchedPermitPreimage),
    };
    const mismatchedDominancePreimage = {
      ...dominancePreimage,
      permitHash: mismatchedPermit.permitHash,
    };
    const mismatchedDominanceProof = {
      ...mismatchedDominancePreimage,
      proofHash: hashJson(mismatchedDominancePreimage),
    };
    assert.equal(
      allowsDominance(mismatchedDominanceProof, {
        ...context,
        commitPermit: mismatchedPermit,
        canonicalWriteCurrent: canonicalWriteCurrent(mismatchedPermit),
      }),
      false,
      `CM090 receipt must bind exact permit ${field}`,
    );
  }
  const splicedCurrentReceipts = rehashNodeReceiptChain(
    receiptSet.orderedNodeReceipts,
    (receipt, index) => index === receiptSet.orderedNodeReceipts.length - 1
      ? { ...receipt, completedDurableEventId: "spliced-cm090-event" }
      : receipt,
  );
  const splicedReceiptSetPreimage = {
    ...Object.fromEntries(Object.entries(receiptSet)
      .filter(([field]) => field !== "receiptSetHash")),
    orderedNodeReceipts: splicedCurrentReceipts,
  };
  const splicedReceiptSet = {
    ...splicedReceiptSetPreimage,
    receiptSetHash: hashJson(splicedReceiptSetPreimage),
  };
  const splicedDominancePreimage = {
    ...dominancePreimage,
    verifiedExecutionReceiptSetHash: splicedReceiptSet.receiptSetHash,
    orderedDominatorReceipts: [
      ...proof.certifiedNodeReceipts,
      ...splicedCurrentReceipts,
    ],
  };
  const splicedDominanceProof = {
    ...splicedDominancePreimage,
    proofHash: hashJson(splicedDominancePreimage),
  };
  assert.equal(
    allowsDominance(splicedDominanceProof, {
      ...context,
      verifiedExecutionReceiptSet: splicedReceiptSet,
    }),
    false,
    "rehashing a spliced CM090 receipt cannot detach permit acquisition",
  );
  for (const commitNow of [101, 150]) {
    assert.equal(
      allowsDominance(dominanceProof, {
        ...context,
        authoritativeCurrentState: rehashAuthoritativeState({
          ...context.authoritativeCurrentState,
          now: commitNow,
        }),
        canonicalWriteCurrent: {
          ...context.canonicalWriteCurrent,
          now: commitNow,
        },
      }),
      true,
      `historical resume remains valid at later commit time ${commitNow}`,
    );
  }
  const composedAuthorityKeys = Object.keys(context.authoritativeControlStates);
  const missingComposedAuthority = { ...context.authoritativeControlStates };
  delete missingComposedAuthority[composedAuthorityKeys.at(-1)];
  assert.equal(
    allowsDominance(dominanceProof, {
      ...context,
      authoritativeControlStates: missingComposedAuthority,
    }),
    false,
    "CCommit cannot compose through a resume missing final control authority",
  );
  const composedFinalAuthorityKey = composedAuthorityKeys.at(-1);
  const reversedComposedAuthority = rehashClosedRecord({
    ...context.authoritativeControlStates[composedFinalAuthorityKey],
    now: 80,
  }, "authorityHash", CONTROL_AUTHORITY_FIELDS);
  assert.equal(
    allowsDominance(dominanceProof, {
      ...context,
      authoritativeControlStates: {
        ...context.authoritativeControlStates,
        [composedFinalAuthorityKey]: reversedComposedAuthority,
      },
    }),
    true,
    "historical final RESUME remains valid before the later commit snapshot",
  );
  const futureFinalAuthority = rehashClosedRecord({
    ...context.authoritativeControlStates[composedFinalAuthorityKey],
    now: context.authoritativeCurrentState.now + 1,
  }, "authorityHash", CONTROL_AUTHORITY_FIELDS);
  assert.equal(
    allowsDominance(dominanceProof, {
      ...context,
      authoritativeControlStates: {
        ...context.authoritativeControlStates,
        [composedFinalAuthorityKey]: futureFinalAuthority,
      },
    }),
    false,
    "final resume authority cannot occur after the commit-time snapshots",
  );
  const forgedPermitPreimage = {
    ...permitPreimage,
    permitId: "permit-forged",
    breakerId: "breaker-forged",
    breakerVersion: 6,
    permitAcquiredEventId: "permit-event-forged",
    nonceReservationReceiptId: "nonce-reservation-forged",
    singleUseNonce: "nonce-forged",
  };
  const forgedPermit = {
    ...forgedPermitPreimage,
    permitHash: hashJson(forgedPermitPreimage),
  };
  const forgedDominancePreimage = {
    ...dominancePreimage,
    permitId: forgedPermit.permitId,
    permitHash: forgedPermit.permitHash,
  };
  const forgedDominanceProof = {
    ...forgedDominancePreimage,
    proofHash: hashJson(forgedDominancePreimage),
  };
  assert.deepEqual({
    baseline: allowsDominance(dominanceProof, context),
    forgedCCommit: allowsDominance(forgedDominanceProof, {
      ...context,
      commitPermit: forgedPermit,
    }),
    forgedStandalone: task7.commitPermitAllowsCanonicalWrite(
      forgedPermit,
      context.canonicalWriteCurrent,
      new Set(),
    ),
  }, { baseline: true, forgedCCommit: false, forgedStandalone: false });
  const preCancelPermitPreimage = {
    ...permitPreimage,
    observedLatestCancellationSequence: permit.permitAcquiredSequence - 1,
  };
  const preCancelPermit = {
    ...preCancelPermitPreimage,
    permitHash: hashJson(preCancelPermitPreimage),
  };
  const preCancelDominancePreimage = {
    ...dominancePreimage,
    permitHash: preCancelPermit.permitHash,
  };
  const preCancelDominanceProof = {
    ...preCancelDominancePreimage,
    proofHash: hashJson(preCancelDominancePreimage),
  };
  assert.equal(
    allowsDominance(preCancelDominanceProof, {
      ...context,
      commitPermit: preCancelPermit,
      canonicalWriteCurrent: canonicalWriteCurrent(preCancelPermit),
    }),
    false,
    "composed non-null pre-acquisition cancellation blocks",
  );
  for (const [currentCancellationSequence, expected, witness] of [
    [permit.permitAcquiredSequence - 1, false, "pre-acquisition cancellation"],
    [permit.permitAcquiredSequence, false, "equal cancellation sequence"],
    [permit.permitAcquiredSequence + 1, true, "post-acquisition cancellation"],
  ]) {
    assert.equal(
      allowsDominance(dominanceProof, {
        ...context,
        canonicalWriteCurrent: {
          ...context.canonicalWriteCurrent,
          currentCancellationSequence,
        },
      }),
      expected,
      `composed ${witness}`,
    );
  }
  assert.equal(
    allowsDominance(dominanceProof, {
      ...context,
      consumedNonces: new Set([permit.singleUseNonce]),
    }),
    true,
    "caller-owned Set cannot revoke exact authoritative idempotent replay",
  );
  const omittedComposedCurrent = { ...context.canonicalWriteCurrent };
  delete omittedComposedCurrent.currentCancellationSequence;
  assert.equal(
    allowsDominance(dominanceProof, {
      ...context,
      canonicalWriteCurrent: omittedComposedCurrent,
    }),
    false,
    "composed omission of authoritative cancellation reread fails closed",
  );
  assert.equal(allowsDominance({ ...dominanceProof, orderedDominatorReceipts: dominanceProof.orderedDominatorReceipts.slice(0, -1) }, context), false, "missing receipt");
  assert.equal(allowsDominance({ ...dominanceProof, orderedDominatorReceipts: [...dominanceProof.orderedDominatorReceipts].reverse() }, context), false, "reordered receipts");
  const spliced = structuredClone(dominanceProof);
  spliced.orderedDominatorReceipts[8].attemptRootHash = "other-attempt-root";
  assert.equal(allowsDominance(spliced, context), false, "spliced attempt");
  assert.equal(allowsDominance({ ...dominanceProof, approvalBindingHash: "other-approval" }, context), false, "approval hash equality chain");
  assert.equal(allowsDominance(undefined, context), false, "raw visitedNodes grant zero credit");
  const crossDuplicateReceipts = rehashNodeReceiptChain(
    receiptSet.orderedNodeReceipts,
    (receipt, index) => ({
      ...receipt,
      receiptId: index === 0
        ? proof.certifiedNodeReceipts.at(-1).receiptId
        : receipt.receiptId,
    }),
  );
  const receiptSetFields = TASK7_MANIFEST_CONTRACT.types.VerifiedExecutionReceiptSet.variants[1].fields;
  const crossReceiptSetPreimage = Object.fromEntries(receiptSetFields
    .filter((field) => field !== "receiptSetHash")
    .map((field) => [field, field === "orderedNodeReceipts" ? crossDuplicateReceipts : receiptSet[field]]));
  const crossReceiptSet = {
    ...crossReceiptSetPreimage,
    receiptSetHash: hashJson(crossReceiptSetPreimage),
  };
  const crossDominancePreimage = {
    ...dominancePreimage,
    verifiedExecutionReceiptSetHash: crossReceiptSet.receiptSetHash,
    orderedDominatorReceipts: [...proof.certifiedNodeReceipts, ...crossDuplicateReceipts],
  };
  const crossDominanceProof = {
    ...crossDominancePreimage,
    proofHash: hashJson(crossDominancePreimage),
  };
  assert.equal(
    allowsDominance(crossDominanceProof, {
      ...context,
      verifiedExecutionReceiptSet: crossReceiptSet,
    }),
    false,
    "receipt IDs must be unique across checkpoint and current chains",
  );

  const freshSet = freshReceiptSet();
  const freshAcquisitionReceipt = freshSet.orderedNodeReceipts.at(-1);
  const freshPermitPreimage = {
    ...permitPreimage,
    permitAcquiredEventId: freshAcquisitionReceipt.completedDurableEventId,
    permitAcquiredSequence: freshAcquisitionReceipt.completedDurableSequence,
  };
  const freshPermit = {
    ...freshPermitPreimage,
    permitHash: hashJson(freshPermitPreimage),
  };
  const freshPreimage = {
    proofId: "dominance-proof-fresh", kind: "FRESH", runId: freshSet.runId,
    currentRunEpoch: freshSet.currentRunEpoch, dominanceEpoch: freshSet.dominanceEpoch,
    currentAttemptId: freshSet.currentAttemptId, dominanceFenceHash: freshSet.dominanceFenceHash,
    verifiedExecutionReceiptSetHash: freshSet.receiptSetHash,
    orderedDominatorReceipts: freshSet.orderedNodeReceipts,
    approvalBindingId: approvalBinding.approvalBindingId,
    approvalBindingHash: approvalBinding.bindingHash,
    transactionId: commitTransaction.transactionId,
    transactionHash: commitTransaction.transactionHash,
    permitId: freshPermit.permitId, permitHash: freshPermit.permitHash,
  };
  const freshDominanceProof = { ...freshPreimage, proofHash: hashJson(freshPreimage) };
  const freshCanonicalWrite = canonicalWriteCurrent(freshPermit);
  const freshNonceReservationStore = new InMemoryNonceReservationStore();
  const freshNonceTransition = await freshNonceReservationStore.authorizeCanonicalWrite({
    permit: freshPermit,
    current: freshCanonicalWrite,
  });
  assert.equal(freshNonceTransition.kind, "CONSUMED");
  const freshContext = {
    verifiedExecutionReceiptSet: freshSet,
    commitPermit: freshPermit,
    approvalBinding: context.approvalBinding,
    commitTransaction: context.commitTransaction,
    authoritativeCurrentState: authoritativeCurrentState(proof, freshSet),
    canonicalWriteCurrent: freshCanonicalWrite,
    nonceReservationStore: freshNonceReservationStore,
    nonceConsumptionReceipt: freshNonceTransition.receipt,
    approvalAuthorityVerifier: context.approvalAuthorityVerifier,
    authorisationReceiptVerifier: context.authorisationReceiptVerifier,
  };
  assert.equal(allowsDominance(freshDominanceProof, freshContext), true, "fresh attempt");
  assert.equal(allowsDominance(freshDominanceProof, { ...freshContext, verifiedResumeEnvelope: envelope }), false, "fresh cannot smuggle resume authority");
  const blankCCommitWitness = (field) => {
    let unsafePermit = freshPermit;
    let approvalBinding = { ...freshContext.approvalBinding };
    let commitTransaction = { ...freshContext.commitTransaction };
    const dominanceChanges = { [field]: "" };
    const permitChanges = {};
    if (field === "approvalBindingId") approvalBinding.approvalBindingId = "";
    if (field === "approvalBindingHash") {
      approvalBinding.bindingHash = "";
      commitTransaction.authorisationBindingHash = "";
      permitChanges.authorisationBindingHash = "";
    }
    if (field === "transactionId") {
      commitTransaction.transactionId = "";
      permitChanges.transactionId = "";
    }
    if (field === "transactionHash") {
      commitTransaction.transactionHash = "";
      permitChanges.transactionHash = "";
    }
    if (field === "permitId") permitChanges.permitId = "";
    if (Object.keys(permitChanges).length > 0) {
      const unsafePermitPreimage = {
        ...Object.fromEntries(Object.entries(freshPermit).filter(([key]) => key !== "permitHash")),
        ...permitChanges,
      };
      unsafePermit = { ...unsafePermitPreimage, permitHash: hashJson(unsafePermitPreimage) };
      dominanceChanges.permitHash = unsafePermit.permitHash;
    }
    const unsafeDominancePreimage = { ...freshPreimage, ...dominanceChanges };
    const unsafeDominanceProof = {
      ...unsafeDominancePreimage,
      proofHash: hashJson(unsafeDominancePreimage),
    };
    return {
      unsafeDominanceProof,
      unsafeContext: {
        ...freshContext,
        commitPermit: unsafePermit,
        approvalBinding,
        commitTransaction,
      },
    };
  };
  for (const field of [
    "proofId", "approvalBindingId", "approvalBindingHash",
    "transactionId", "transactionHash", "permitId",
  ]) {
    const { unsafeDominanceProof, unsafeContext } = blankCCommitWitness(field);
    assert.equal(allowsDominance(unsafeDominanceProof, unsafeContext), false, `blank CCommit ${field}`);
  }
  for (const invalidEpoch of [9.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafeReceipts = rehashNodeReceiptChain(
      freshSet.orderedNodeReceipts,
      (receipt) => ({ ...receipt, runEpoch: invalidEpoch }),
    );
    const unsafeSetPreimage = {
      ...Object.fromEntries(Object.entries(freshSet)
        .filter(([field]) => field !== "receiptSetHash")),
      currentRunEpoch: invalidEpoch,
      orderedNodeReceipts: unsafeReceipts,
    };
    const unsafeSet = {
      ...unsafeSetPreimage,
      receiptSetHash: hashJson(unsafeSetPreimage),
    };
    const unsafePermitPreimage = {
      ...Object.fromEntries(Object.entries(freshPermit)
        .filter(([field]) => field !== "permitHash")),
      runEpoch: invalidEpoch,
    };
    const unsafePermit = {
      ...unsafePermitPreimage,
      permitHash: hashJson(unsafePermitPreimage),
    };
    const unsafeDominancePreimage = {
      ...freshPreimage,
      currentRunEpoch: invalidEpoch,
      verifiedExecutionReceiptSetHash: unsafeSet.receiptSetHash,
      orderedDominatorReceipts: unsafeReceipts,
      permitHash: unsafePermit.permitHash,
    };
    const unsafeDominanceProof = {
      ...unsafeDominancePreimage,
      proofHash: hashJson(unsafeDominancePreimage),
    };
    assert.equal(allowsDominance(unsafeDominanceProof, {
      ...freshContext,
      verifiedExecutionReceiptSet: unsafeSet,
      commitPermit: unsafePermit,
      authoritativeCurrentState: authoritativeCurrentState(proof, unsafeSet),
    }), false, `dominance currentRunEpoch=${invalidEpoch}`);
  }

  for (const [field, value] of [
    ["candidateId", "candidate-other"], ["candidateHash", "candidate-hash-other"],
    ["patchSetId", "patch-other"], ["patchSetHash", "patch-hash-other"],
    ["baseVersionId", "base-other"], ["baseContentHash", "base-hash-other"],
    ["contextBundleId", "context-other"], ["contextHash", "context-hash-other"],
    ["policyBundleVersion", "policy-v2"], ["policyBundleHash", "policy-hash-other"],
    ["dependencySnapshotId", "dependencies-other"], ["dependencySnapshotHash", "dependencies-hash-other"],
    ["readSetId", "read-set-other"], ["readSetHash", "read-set-hash-other"],
    ["fenceId", "fence-other"],
  ]) {
    const authoritativeCurrentState = mutateAuthoritativeFence(
      context.authoritativeCurrentState,
      field,
      value,
    );
    assert.equal(
      allowsDominance(dominanceProof, { ...context, authoritativeCurrentState }),
      false,
      `authoritative ${field}`,
    );
  }
  const expiredAuthority = rehashAuthoritativeState({
    ...context.authoritativeCurrentState,
    now: context.authoritativeCurrentState.currentGrantExpiresAt,
  });
  assert.equal(allowsDominance(dominanceProof, { ...context, authoritativeCurrentState: expiredAuthority }), false, "real current time");
  for (const [field, value] of [
    ["currentIntentRevisionId", "revision-other"],
    ["currentIntentRevisionSequence", 18],
    ["currentIntentRevisionHash", "revision-hash-other"],
    ["currentCancelEpoch", 4],
    ["currentGrantId", "grant-other"],
    ["currentGrantHash", "grant-hash-other"],
    ["currentGrantRevocationVersion", 5],
  ]) {
    const authoritativeCurrentState = rehashAuthoritativeState({
      ...context.authoritativeCurrentState,
      [field]: value,
    });
    assert.equal(allowsDominance(dominanceProof, { ...context, authoritativeCurrentState }), false, field);
  }
});

test("CommitPermit acquisition is event-ordered, breaker-bound and single-use", async () => {
  const task7 = await import("./validate-algorithm-v0.2.task7.mjs").catch(() => ({}));
  const allowsCommit = task7.commitPermitAllowsCanonicalWrite ?? (() => false);
  const preimage = {
    permitId: "permit-1", transactionId: "transaction-1", transactionHash: digest("transaction"),
    authorisationBindingHash: digest("approval"), runId: "run-1", runEpoch: 9,
    cancelEpoch: 3, intentRevisionId: "revision-1", intentRevisionSequence: 17,
    intentRevisionHash: digest("revision"), grantId: "grant-1", grantHash: digest("grant"),
    grantRevocationVersion: 4, breakerId: "breaker-1", breakerVersion: 5,
    breakerState: "CLOSED", observedLatestCancellationSequence: null,
    permitAcquiredEventId: "permit-event-1", permitAcquiredSequence: 40,
    nonceReservationReceiptId: "nonce-reservation-1", singleUseNonce: "nonce-1",
    persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED", issuedAt: 90,
    expiresAt: 200,
  };
  const permit = { ...preimage, permitHash: hashJson(preimage) };
  const current = {
    transactionId: permit.transactionId, transactionHash: permit.transactionHash,
    authorisationBindingHash: permit.authorisationBindingHash, runId: permit.runId,
    runEpoch: permit.runEpoch, cancelEpoch: permit.cancelEpoch,
    intentRevisionId: permit.intentRevisionId, intentRevisionSequence: permit.intentRevisionSequence,
    intentRevisionHash: permit.intentRevisionHash, grantId: permit.grantId,
    grantHash: permit.grantHash, grantRevocationVersion: permit.grantRevocationVersion,
    grantExpiresAt: 200, breakerId: permit.breakerId, breakerVersion: permit.breakerVersion,
    breakerState: "CLOSED", latestCancellationSequenceAtAcquisition: null,
    expectedPermitAcquiredEventId: permit.permitAcquiredEventId,
    expectedPermitAcquiredSequence: permit.permitAcquiredSequence,
    expectedNonceReservationReceiptId: permit.nonceReservationReceiptId,
    expectedPermitId: permit.permitId,
    expectedPermitHash: permit.permitHash,
    expectedSingleUseNonce: permit.singleUseNonce,
    currentCancellationSequence: 41, now: 100,
  };
  const nonceReservationStore = new InMemoryNonceReservationStore();
  const transition = await nonceReservationStore.authorizeCanonicalWrite({ permit, current });
  assert.equal(transition.kind, "CONSUMED");
  const authorization = {
    nonceReservationStore,
    nonceConsumptionReceipt: transition.receipt,
  };
  assert.equal(allowsCommit(permit, current, authorization), true, "post-acquisition cancel reconciles");
  assert.equal(allowsCommit(permit, current, new Set()), false, "caller-owned Set grants no authority");
  const omittedCancellationCurrent = { ...current };
  delete omittedCancellationCurrent.currentCancellationSequence;
  assert.equal(
    allowsCommit(permit, omittedCancellationCurrent, authorization),
    false,
    "omitted authoritative cancellation reread fails closed",
  );
  assert.equal(
    allowsCommit(permit, { ...current, currentCancellationSequence: undefined }, authorization),
    false,
    "undefined authoritative cancellation reread fails closed",
  );
  assert.equal(
    allowsCommit(permit, { ...current, currentCancellationSequence: null }, authorization),
    true,
    "explicit authoritative null means no cancellation exists",
  );
  const preCancelPreimage = {
    ...preimage,
    observedLatestCancellationSequence: 39,
  };
  const preCancelPermit = { ...preCancelPreimage, permitHash: hashJson(preCancelPreimage) };
  assert.equal(
    allowsCommit(preCancelPermit, canonicalWriteCurrent(preCancelPermit), authorization),
    false,
    "non-null pre-acquisition cancellation snapshot blocks acquisition",
  );
  for (const [field, value] of [
    ["transactionHash", "other-transaction"], ["authorisationBindingHash", "other-binding"],
    ["runEpoch", 10], ["intentRevisionSequence", 18], ["grantRevocationVersion", 5],
    ["breakerVersion", 6], ["breakerState", "OPEN"],
    ["permitAcquiredEventId", "other-event"], ["permitAcquiredSequence", 39],
    ["nonceReservationReceiptId", "other-reservation"],
  ]) assert.equal(allowsCommit({ ...permit, [field]: value }, current, authorization), false, field);
  assert.equal(allowsCommit(permit, { ...current, currentCancellationSequence: 39 }, authorization), false, "missed cancel before acquisition");
  assert.equal(allowsCommit(permit, { ...current, currentCancellationSequence: 40 }, authorization), false, "equal sequence is impossible");
  const replay = await nonceReservationStore.authorizeCanonicalWrite({ permit, current });
  assert.equal(replay.kind, "IDEMPOTENT_REPLAY");
  assert.equal(allowsCommit(permit, current, {
    nonceReservationStore,
    nonceConsumptionReceipt: replay.receipt,
  }), true, "same exact transaction replay preserves authorization semantics");
  const forgedPreimage = {
    ...preimage,
    permitId: "permit-forged",
    singleUseNonce: "nonce-forged",
  };
  const forgedPermit = { ...forgedPreimage, permitHash: hashJson(forgedPreimage) };
  assert.equal(allowsCommit(forgedPermit, current, authorization), false, "rehashing cannot replace acquired permit/nonce");
  const commitPermitRequiredStrings = [
    "permitId", "transactionId", "transactionHash", "authorisationBindingHash",
    "runId", "intentRevisionId", "intentRevisionHash", "grantId", "grantHash",
    "breakerId", "permitAcquiredEventId", "nonceReservationReceiptId", "singleUseNonce",
  ];
  const blankCommitPermitWitness = (blankFields) => {
    const unsafePreimage = {
      ...preimage,
      ...Object.fromEntries(blankFields.map((field) => [field, ""])),
    };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    const unsafeCurrent = { ...current, expectedPermitHash: unsafePermit.permitHash };
    for (const field of blankFields) {
      if (Object.hasOwn(unsafeCurrent, field)) unsafeCurrent[field] = "";
      if (field === "permitId") unsafeCurrent.expectedPermitId = "";
      if (field === "permitAcquiredEventId") unsafeCurrent.expectedPermitAcquiredEventId = "";
      if (field === "nonceReservationReceiptId") unsafeCurrent.expectedNonceReservationReceiptId = "";
      if (field === "singleUseNonce") unsafeCurrent.expectedSingleUseNonce = "";
    }
    return { unsafePermit, unsafeCurrent };
  };
  for (const field of commitPermitRequiredStrings) {
    const { unsafePermit, unsafeCurrent } = blankCommitPermitWitness([field]);
    assert.equal(allowsCommit(unsafePermit, unsafeCurrent, authorization), false, `blank CommitPermit ${field}`);
  }
  const allBlankCommitPermit = blankCommitPermitWitness(commitPermitRequiredStrings);
  assert.equal(
    allowsCommit(allBlankCommitPermit.unsafePermit, allBlankCommitPermit.unsafeCurrent, authorization),
    false,
    "all CommitPermit identity strings blank",
  );
  for (const invalidVersion of [5.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafePreimage = { ...preimage, breakerVersion: invalidVersion };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    const unsafeCurrent = {
      ...current,
      breakerVersion: invalidVersion,
      expectedPermitHash: unsafePermit.permitHash,
    };
    assert.equal(allowsCommit(unsafePermit, unsafeCurrent, authorization), false, `breakerVersion=${invalidVersion}`);
  }
  for (const field of ["issuedAt", "expiresAt"]) {
    for (const invalidTime of [100.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
      const unsafePreimage = { ...preimage, [field]: invalidTime };
      const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
      const unsafeCurrent = { ...current, expectedPermitHash: unsafePermit.permitHash };
      assert.equal(allowsCommit(unsafePermit, unsafeCurrent, authorization), false, `${field}=${invalidTime}`);
    }
  }
  for (const invalidNow of [100.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(
      allowsCommit(permit, { ...current, now: invalidNow }, authorization),
      false,
      `permit current now=${invalidNow}`,
    );
  }
  for (const invalidSequence of [40.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafePreimage = { ...preimage, permitAcquiredSequence: invalidSequence };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    const unsafeCurrent = {
      ...current,
      expectedPermitAcquiredSequence: invalidSequence,
      expectedPermitHash: unsafePermit.permitHash,
    };
    assert.equal(
      allowsCommit(unsafePermit, unsafeCurrent, authorization),
      false,
      `permitAcquiredSequence=${invalidSequence}`,
    );
  }
});

test("breaker projection uses the real canonical edge and exact 37/40/3 Task 6 partition", async () => {
  const task7 = await import("./validate-algorithm-v0.2.task7.mjs").catch(() => ({}));
  const project = task7.projectBreakerWriteCapabilities ?? (() => []);
  const scene = readScene();
  const manifest = readManifest();
  const graph = validator.buildGraph(scene);
  const closed = project("CLOSED", graph, manifest);
  const open = project("OPEN", graph, manifest);
  const halfOpen = project("HALF_OPEN", graph, manifest);
  assert.equal(closed.filter(({ durableWrite }) => durableWrite).length, 81);
  assert.equal(closed.some(({ id }) => id === "canonical:alg2_e_c_permit_acquired"), true);
  assert.deepEqual(
    [...new Set(closed.filter(({ id }) => id.startsWith("task6:")).map(({ capabilityClass }) => capabilityClass))].sort(),
    ["CLOSED_ONLY_DOMAIN_OR_DISPATCH", "RECONCILIATION_CONTROL_WRITE", "SAFETY_EVIDENCE_WRITE"].sort(),
  );
  assert.equal(open.filter(({ capabilityClass }) => capabilityClass === "CLOSED_ONLY_DOMAIN_OR_DISPATCH").length, 0);
  assert.equal(open.filter(({ capabilityClass }) => capabilityClass === "SAFETY_EVIDENCE_WRITE").length, 40);
  assert.equal(open.filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length, 3);
  assert.equal(halfOpen.filter(({ capabilityClass }) => capabilityClass === "SAFETY_EVIDENCE_WRITE").length, 40);
  assert.equal(halfOpen.filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length, 0);
  assert.deepEqual(open.filter(({ durableWrite }) => !durableWrite).map(({ id }) => id), ["lookup", "reconcile", "audit", "read", "draft"]);

  const reconciliationTargets = [
    "alg2_brf_repo_permit_unresolved_continuation",
    "alg2_brf_mapping_ack_recovery_generation_cas",
    "alg2_brr_mapping_ack_recovery_generation_cas",
  ];
  const currentBreaker = { breakerId: "breaker-1", breakerVersion: 5, now: 100 };
  const makeProbe = (targetNodeId, overrides = {}) => {
    const preimage = {
      probeId: `probe-${targetNodeId}`,
      breakerId: currentBreaker.breakerId,
      breakerVersion: currentBreaker.breakerVersion,
      targetNodeId,
      expiresAt: 200,
      singleUseNonce: `nonce-${targetNodeId}`,
      ...overrides,
    };
    return { ...preimage, probeHash: hashJson(preimage) };
  };
  for (const targetNodeId of reconciliationTargets) {
    const probe = makeProbe(targetNodeId);
    const live = project("HALF_OPEN", graph, manifest, probe, currentBreaker, new Set());
    assert.deepEqual(
      live.filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE")
        .map(({ targetNodeId: target }) => target),
      [targetNodeId],
      targetNodeId,
    );
  }
  const validProbe = makeProbe(reconciliationTargets[0]);
  for (const [probe, current, consumed, witness] of [
    [undefined, currentBreaker, new Set(), "absent"],
    [makeProbe(reconciliationTargets[0], { expiresAt: 100 }), currentBreaker, new Set(), "stale"],
    [makeProbe("alg2_brf_domain_recovery_generation_cas"), currentBreaker, new Set(), "wrong target class"],
    [validProbe, { ...currentBreaker, breakerVersion: 6 }, new Set(), "wrong breaker version"],
    [validProbe, currentBreaker, new Set([validProbe.singleUseNonce]), "replayed nonce"],
  ]) {
    assert.equal(
      project("HALF_OPEN", graph, manifest, probe, current, consumed)
        .filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length,
      0,
      witness,
    );
  }
  for (const invalidVersion of [5.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafeProbe = makeProbe(reconciliationTargets[0], {
      breakerVersion: invalidVersion,
    });
    const unsafeBreaker = { ...currentBreaker, breakerVersion: invalidVersion };
    assert.equal(
      project("HALF_OPEN", graph, manifest, unsafeProbe, unsafeBreaker, new Set())
        .filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length,
      0,
      `probe breakerVersion=${invalidVersion}`,
    );
  }
  for (const invalidExpiry of [200.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafeProbe = makeProbe(reconciliationTargets[0], { expiresAt: invalidExpiry });
    assert.equal(
      project("HALF_OPEN", graph, manifest, unsafeProbe, currentBreaker, new Set())
        .filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length,
      0,
      `probe expiresAt=${invalidExpiry}`,
    );
  }
  for (const invalidNow of [100.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(
      project(
        "HALF_OPEN",
        graph,
        manifest,
        validProbe,
        { ...currentBreaker, now: invalidNow },
        new Set(),
      ).filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length,
      0,
      `breaker now=${invalidNow}`,
    );
  }
});

test("Task 7 breaker and dispatch predicates reject stale authority", async () => {
  const task7 = await import("./validate-algorithm-v0.2.task7.mjs").catch(() => ({}));
  const allowsDispatch = task7.modelDispatchPermitAllows ?? (() => false);
  const permitPreimage = {
    permitId: "permit-1", jobId: "job-1", generationJobHash: "job-hash",
    egressBundleId: "bundle-1", egressBundleHash: "bundle-hash", routeId: "route-1",
    payloadHash: "payload-hash", runEpoch: 8, intentRevisionHash: "revision-hash",
    cancelEpoch: 3, expiresAt: 200,
  };
  const permit = { ...permitPreimage, permitHash: hashJson(permitPreimage) };
  const dispatch = {
    permitId: permit.permitId,
    permitHash: permit.permitHash,
    jobId: "job-1", generationJobHash: "job-hash", egressBundleId: "bundle-1",
    egressBundleHash: "bundle-hash", routeId: "route-1", payloadHash: "payload-hash",
    runEpoch: 8, intentRevisionHash: "revision-hash", cancelEpoch: 3, now: 199,
  };
  assert.equal(allowsDispatch(permit, dispatch), true);
  for (const [field, value] of [["egressBundleHash", "other"], ["routeId", "other"], ["payloadHash", "other"], ["runEpoch", 9], ["intentRevisionHash", "stale"], ["cancelEpoch", 4], ["now", 200]]) {
    assert.equal(allowsDispatch(permit, { ...dispatch, [field]: value }), false, field);
  }
  const missingIdentity = { ...permit };
  delete missingIdentity.permitId;
  delete missingIdentity.permitHash;
  assert.equal(allowsDispatch(missingIdentity, dispatch), false, "closed permit schema");
  assert.equal(allowsDispatch({ ...permit, extraAuthority: true }, dispatch), false, "additive permit field");
  assert.equal(allowsDispatch({ ...permit, permitHash: "fabricated" }, dispatch), false, "permit hash");
  assert.equal(allowsDispatch(permit, { ...dispatch, permitId: "other-permit" }), false, "dispatch permitId binding");
  assert.equal(allowsDispatch(permit, { ...dispatch, permitHash: "other-hash" }), false, "dispatch permitHash binding");
  for (const [field, value] of [
    ["contextSlice", { secret: "RAW-PRE-REDACTION" }],
    ["preRedactionContext", "RAW-PRE-REDACTION"],
    ["payloadBytes", "RAW-PAYLOAD"],
    ["extraDispatchField", true],
  ]) {
    assert.equal(allowsDispatch(permit, { ...dispatch, [field]: value }), false, `closed dispatch ${field}`);
  }
  const dispatchRequiredStrings = [
    "jobId", "generationJobHash", "egressBundleId", "egressBundleHash",
    "routeId", "payloadHash", "intentRevisionHash",
  ];
  const blankDispatchWitness = (blankFields) => {
    const unsafePreimage = {
      ...permitPreimage,
      ...Object.fromEntries(blankFields.map((field) => [field, ""])),
    };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    const unsafeDispatch = {
      ...dispatch,
      ...Object.fromEntries(blankFields.map((field) => [field, ""])),
      permitHash: unsafePermit.permitHash,
    };
    return { unsafePermit, unsafeDispatch };
  };
  for (const field of dispatchRequiredStrings) {
    const { unsafePermit, unsafeDispatch } = blankDispatchWitness([field]);
    assert.equal(allowsDispatch(unsafePermit, unsafeDispatch), false, `blank dispatch ${field}`);
  }
  const allBlankDispatch = blankDispatchWitness(dispatchRequiredStrings);
  assert.equal(
    allowsDispatch(allBlankDispatch.unsafePermit, allBlankDispatch.unsafeDispatch),
    false,
    "all dispatch binding strings blank",
  );
  for (const invalidEpoch of [8.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafePreimage = { ...permitPreimage, runEpoch: invalidEpoch };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    const unsafeDispatch = {
      ...dispatch,
      permitHash: unsafePermit.permitHash,
      runEpoch: invalidEpoch,
    };
    assert.equal(allowsDispatch(unsafePermit, unsafeDispatch), false, `dispatch runEpoch=${invalidEpoch}`);
  }
  for (const invalidExpiry of [200.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    const unsafePreimage = { ...permitPreimage, expiresAt: invalidExpiry };
    const unsafePermit = { ...unsafePreimage, permitHash: hashJson(unsafePreimage) };
    assert.equal(
      allowsDispatch(unsafePermit, { ...dispatch, permitHash: unsafePermit.permitHash }),
      false,
      `dispatch permit expiresAt=${invalidExpiry}`,
    );
  }
  for (const invalidNow of [199.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(
      allowsDispatch(permit, { ...dispatch, now: invalidNow }),
      false,
      `dispatch now=${invalidNow}`,
    );
  }
});

test("Task 7 rejects old bridge spelling", () => {
  const scene = readScene();
  const bridge = scene.elements.find(({ id }) => id === "alg2_m_out_bridge-label");
  bridge.text = "DecisionResult.BRIDGE_PARTIAL";
  bridge.originalText = "DecisionResult.BRIDGE_PARTIAL";
  assert.ok(task7Codes(scene).has("TASK7_BRIDGE_OVERLAY_MISMATCH"));
});
