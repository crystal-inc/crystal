import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  TASK8_C_COMMIT_DOMINATORS,
  TASK8_C_DOMINATOR_DESCRIPTORS,
  TASK8_CHECKPOINT_PROFILES,
  TASK8_EFFECT_CAPABILITY_BY_TARGET,
  TASK8_RESUME_ROUTE_BINDINGS,
  TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS,
  classifyTask8PermitCancellation,
  readTask8ScenarioInventory,
  renderTask8ScenarioMarkdown,
  runTask8ScenarioSuite,
  task8BreakerProjection,
  task8Reachable,
  validateTask8PropertyRow,
  validateTask8ScenarioRow,
  validateTask8AuthoritativeBrief,
  validateTask8ScenarioInventory,
  validateTask8FreshCommitSafety,
  validateTask8CheckpointProof,
  validateTask8CommitReceiptCoverage,
  validateTask8CommitDominanceProof,
  validateTask8CommitPermit,
  validateTask8MOwnedRunOutcomeProjection,
  validateTask8VerifiedExecutionReceiptSet,
  validateTask8VerifiedResumeEnvelope,
} from "./validate-algorithm-v0.2.task8-scenarios.mjs";
import {
  buildGraph,
  readScene,
  run,
  validateNoBypassToCommit,
} from "./validate-algorithm-v0.2.mjs";
const scenePath = new URL(
  "./frontier-design-agent-executable-algorithm-v0.2.excalidraw",
  import.meta.url,
);
const manifestPath = new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url);
const task7OraclePath = new URL(
  "./validate-algorithm-v0.2.task7-oracle.mjs",
  import.meta.url,
);
const inventoryPath = new URL("./algorithm-v0.2-scenarios.yaml", import.meta.url);
const scenarioReportPath = new URL("./algorithm-v0.2-scenarios.md", import.meta.url);

function rawSha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function graphFromEdges(edges) {
  const outgoing = new Map();
  const nodes = new Map();
  for (const edge of edges) {
    nodes.set(edge.from, { id: edge.from });
    nodes.set(edge.to, { id: edge.to });
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge);
  }
  return { edges, nodes, outgoing };
}

function validApprovalCheckpointProof() {
  const certifiedNodeReceipts = TASK8_C_COMMIT_DOMINATORS.slice(0, 7).map(
    (nodeId, index) => ({
      receiptId: `receipt-${index + 1}`,
      nodeId,
      runId: "run-1",
      runEpoch: 3,
      attemptId: "attempt-1",
      dominanceEpoch: 5,
      dominanceFenceHash: "hash:dominance-fence",
      ordinal: index,
      ingressEdgeIds: TASK8_C_DOMINATOR_DESCRIPTORS[index].ingressMode === "ALL"
        ? [...TASK8_C_DOMINATOR_DESCRIPTORS[index].ingressEdgeIds]
        : [TASK8_C_DOMINATOR_DESCRIPTORS[index].ingressEdgeIds[0]],
      successEdgeId: TASK8_C_DOMINATOR_DESCRIPTORS[index].allowedSuccessEdges[0][0],
      successGuard: TASK8_C_DOMINATOR_DESCRIPTORS[index].allowedSuccessEdges[0][1],
      completedDurableEventId: `event-${index + 1}`,
      completedDurableSequence: index + 1,
      attemptRootHash: "hash:attempt-1-root",
      chainKind: index === 0 ? "ROOT" : "SUCCESSOR",
      receiptHash: `hash:receipt-${index + 1}`,
      ...(index === 0 ? {} : { predecessorReceiptHash: `hash:receipt-${index}` }),
    }),
  );
  return {
    proofId: "proof-1",
    checkpointId: "cp-1",
    checkpointHash: "hash:cp-1",
    checkpointKind: "C_APPROVAL",
    sourceCheckpointEdgeId: "alg2_e_c_approval_wait",
    allowedResumeRouteIds: ["C_APPROVAL"],
    runId: "run-1",
    checkpointRunEpoch: 3,
    dominanceEpoch: 5,
    dominanceFenceHash: "hash:dominance-fence",
    intentRevisionId: "revision-1",
    intentRevisionSequence: 8,
    intentRevisionHash: "hash:revision-1",
    cancelEpoch: 0,
    grantId: "grant-1",
    grantHash: "hash:grant-1",
    grantRevocationVersion: 2,
    grantExpiresAt: "2026-09-01T00:00:00.000Z",
    stage: "C",
    status: "AWAITING_APPROVAL",
    candidateId: "candidate-1",
    candidateHash: "hash:candidate",
    patchSetId: "patch-1",
    patchSetHash: "hash:patch",
    baseVersionId: "base-1",
    baseContentHash: "hash:base",
    contextBundleId: "context-1",
    contextHash: "hash:context",
    policyBundleVersion: "policy-v1",
    policyBundleHash: "hash:policy",
    dependencySnapshotId: "dependency-1",
    dependencySnapshotHash: "hash:dependency",
    readSetId: "read-set-1",
    readSetHash: "hash:read-set",
    checkpointDurableEventId: "event-checkpoint",
    checkpointDurableSequence: 20,
    certifiedNodeReceipts,
    proofHash: "hash:proof-1",
  };
}

function validCheckpointProof(profileName) {
  const proof = validApprovalCheckpointProof();
  const profile = TASK8_CHECKPOINT_PROFILES[profileName];
  Object.assign(proof, {
    checkpointKind: profile.checkpointKind,
    sourceCheckpointEdgeId: profile.sourceCheckpointEdgeId,
    allowedResumeRouteIds: [...profile.allowedResumeRouteIds],
    status: profile.status,
  });
  proof.certifiedNodeReceipts = proof.certifiedNodeReceipts.slice(
    0,
    profile.certifiedNodeIds.length,
  );
  return proof;
}

function validResumeEnvelope(
  proof,
  controlKinds = ["RESUME"],
  routeId = proof.allowedResumeRouteIds[0],
) {
  let currentRunEpoch = proof.checkpointRunEpoch;
  let predecessorControlReceiptHash = proof.proofHash;
  let priorActivationReceiptHash;
  let activationOrdinal = -1;
  const orderedControlReceipts = controlKinds.map((controlKind, index) => {
    const sequence = proof.checkpointDurableSequence + index + 1;
    if (controlKind === "RECONNECT") {
      const receipt = {
        receiptId: `control-${index + 1}`,
        proofHash: proof.proofHash,
        runId: proof.runId,
        observedRunEpoch: currentRunEpoch,
        intentRevisionId: proof.intentRevisionId,
        intentRevisionSequence: proof.intentRevisionSequence,
        intentRevisionHash: proof.intentRevisionHash,
        cancelEpoch: proof.cancelEpoch,
        checkpointId: proof.checkpointId,
        lastAckedDurableSequence: 10,
        replayFromSequence: 11,
        replayThroughSequence: proof.checkpointDurableSequence,
        stateHash: `hash:state-${index + 1}`,
        predecessorControlReceiptHash,
        observedDurableEventId: `control-event-${index + 1}`,
        observedDurableSequence: sequence,
        receiptHash: `hash:control-${index + 1}`,
      };
      predecessorControlReceiptHash = receipt.receiptHash;
      return receipt;
    }
    activationOrdinal += 1;
    const receipt = {
      receiptId: `control-${index + 1}`,
      proofHash: proof.proofHash,
      runId: proof.runId,
      controlKind,
      activationOrdinal,
      predecessorRunEpoch: currentRunEpoch,
      resumedRunEpoch: currentRunEpoch + 1,
      intentRevisionId: proof.intentRevisionId,
      intentRevisionSequence: proof.intentRevisionSequence,
      intentRevisionHash: proof.intentRevisionHash,
      cancelEpoch: proof.cancelEpoch,
      predecessorControlReceiptHash,
      activatedDurableEventId: `control-event-${index + 1}`,
      activatedDurableSequence: sequence,
      receiptHash: `hash:control-${index + 1}`,
      ...(activationOrdinal === 0 ? {} : { priorActivationReceiptHash }),
    };
    currentRunEpoch = receipt.resumedRunEpoch;
    predecessorControlReceiptHash = receipt.receiptHash;
    priorActivationReceiptHash = receipt.receiptHash;
    return receipt;
  });
  return {
    checkpointProof: proof,
    resumeRouteBinding: TASK8_RESUME_ROUTE_BINDINGS[routeId],
    orderedControlReceipts,
    envelopeHash: "hash:resume-envelope",
  };
}

function validCurrentAttemptReceiptSet(proof, envelope = validResumeEnvelope(proof)) {
  const currentRunEpoch = envelope.orderedControlReceipts.at(-1).resumedRunEpoch;
  const firstReceiptSequence = envelope.orderedControlReceipts.at(-1)
    .activatedDurableSequence;
  const orderedNodeReceipts = TASK8_C_COMMIT_DOMINATORS.slice(7).map(
    (nodeId, index) => {
      const descriptor = TASK8_C_DOMINATOR_DESCRIPTORS[index + 7];
      return ({
      receiptId: `current-receipt-${index + 1}`,
      nodeId,
      runId: proof.runId,
      runEpoch: currentRunEpoch,
      attemptId: "attempt-2",
      dominanceEpoch: proof.dominanceEpoch,
      dominanceFenceHash: proof.dominanceFenceHash,
      ordinal: index,
      ingressEdgeIds: descriptor.ingressMode === "ALL"
        ? [...descriptor.ingressEdgeIds]
        : [descriptor.ingressEdgeIds[0]],
      successEdgeId: descriptor.allowedSuccessEdges[0][0],
      successGuard: descriptor.allowedSuccessEdges[0][1],
      completedDurableEventId: `current-event-${index + 1}`,
      completedDurableSequence: firstReceiptSequence + index + 1,
      attemptRootHash: "hash:attempt-2-root",
      chainKind: index === 0 ? "ROOT" : "SUCCESSOR",
      receiptHash: `hash:current-receipt-${index + 1}`,
      ...(index === 0
        ? {}
        : { predecessorReceiptHash: `hash:current-receipt-${index}` }),
    });
    },
  );
  return {
    kind: "RESUMED_ATTEMPT",
    runId: proof.runId,
    currentRunEpoch,
    dominanceEpoch: proof.dominanceEpoch,
    currentAttemptId: "attempt-2",
    dominanceFenceHash: proof.dominanceFenceHash,
    attemptRootHash: "hash:attempt-2-root",
    checkpointProofHash: proof.proofHash,
    verifiedResumeEnvelopeHash: envelope.envelopeHash,
    orderedNodeReceipts,
    receiptSetHash: "hash:receipt-set",
  };
}

function validCommitPermit() {
  return {
    permitId: "permit-1",
    transactionId: "transaction-1",
    transactionHash: "hash:transaction-1",
    authorisationBindingHash: "hash:approval-binding",
    runId: "run-1",
    runEpoch: 4,
    cancelEpoch: 0,
    intentRevisionId: "revision-1",
    intentRevisionSequence: 8,
    intentRevisionHash: "hash:revision-1",
    grantId: "grant-1",
    grantHash: "hash:grant-1",
    grantRevocationVersion: 2,
    breakerId: "breaker-1",
    breakerVersion: 6,
    breakerState: "CLOSED",
    observedLatestCancellationSequence: null,
    permitAcquiredEventId: "event-permit-1",
    permitAcquiredSequence: 40,
    nonceReservationReceiptId: "nonce-receipt-1",
    singleUseNonce: "nonce-1",
    persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED",
    issuedAt: "2026-08-30T00:00:00.000Z",
    expiresAt: "2026-08-30T00:05:00.000Z",
    permitHash: "hash:permit-1",
  };
}

function validCommitDominanceFixture() {
  const checkpointProof = validApprovalCheckpointProof();
  const resumeEnvelope = validResumeEnvelope(checkpointProof);
  const receiptSet = validCurrentAttemptReceiptSet(checkpointProof, resumeEnvelope);
  const permit = validCommitPermit();
  const approvalBinding = {
    approvalBindingId: "approval-binding-1",
    bindingHash: permit.authorisationBindingHash,
  };
  const transaction = {
    transactionId: permit.transactionId,
    transactionHash: permit.transactionHash,
    authorisationBindingHash: permit.authorisationBindingHash,
  };
  const dominanceProof = {
    proofId: "dominance-proof-1",
    kind: "RESUMED",
    runId: receiptSet.runId,
    currentRunEpoch: receiptSet.currentRunEpoch,
    dominanceEpoch: receiptSet.dominanceEpoch,
    currentAttemptId: receiptSet.currentAttemptId,
    dominanceFenceHash: receiptSet.dominanceFenceHash,
    verifiedExecutionReceiptSetHash: receiptSet.receiptSetHash,
    orderedDominatorReceipts: [
      ...checkpointProof.certifiedNodeReceipts,
      ...receiptSet.orderedNodeReceipts,
    ],
    approvalBindingId: approvalBinding.approvalBindingId,
    approvalBindingHash: approvalBinding.bindingHash,
    transactionId: transaction.transactionId,
    transactionHash: transaction.transactionHash,
    permitId: permit.permitId,
    permitHash: permit.permitHash,
    proofHash: "hash:dominance-proof-1",
    checkpointProofHash: checkpointProof.proofHash,
    verifiedResumeEnvelopeHash: resumeEnvelope.envelopeHash,
  };
  return {
    checkpointProof,
    resumeEnvelope,
    receiptSet,
    permit,
    approvalBinding,
    transaction,
    dominanceProof,
  };
}

test("selector-locked reachability rejects a result tag choosing a different gate arm", () => {
  const graph = graphFromEdges([
    { from: "context_blocked", guard: "BLOCKED", to: "context_gate" },
    { from: "context_gate", guard: "BLOCKED", to: "terminal" },
    { from: "context_gate", guard: "READY", to: "candidate_engine" },
  ]);

  assert.equal(
    task8Reachable(graph, {
      start: "context_blocked",
      target: "candidate_engine",
      selectorLocks: { context_gate: "BLOCKED" },
    }),
    false,
  );
  assert.equal(
    task8Reachable(graph, {
      start: "context_blocked",
      target: "candidate_engine",
    }),
    true,
    "the fixture must prove why naive graph reachability is insufficient",
  );
});

test("C approval resume requires an exact durable checkpoint proof", () => {
  const graph = graphFromEdges([
    {
      id: "alg2_e_c_resume_approval",
      from: "alg2_m_resumable_c",
      guard: "RESUME_APPROVAL",
      to: "alg2_c_approval_command",
    },
  ]);

  assert.equal(
    task8Reachable(graph, {
      start: "alg2_m_resumable_c",
      target: "alg2_c_approval_command",
      selectorLocks: { alg2_m_resumable_c: "RESUME_APPROVAL" },
    }),
    false,
  );

  const proof = validApprovalCheckpointProof();
  assert.deepEqual(validateTask8CheckpointProof(proof, "RESUME_APPROVAL"), []);
  assert.equal(
    task8Reachable(graph, {
      start: "alg2_m_resumable_c",
      target: "alg2_c_approval_command",
      selectorLocks: { alg2_m_resumable_c: "RESUME_APPROVAL" },
      checkpointProof: proof,
    }),
    false,
    "a proof without a RESUME activation cannot cross a C resume ingress",
  );
  const resumeEnvelope = validResumeEnvelope(proof);
  assert.deepEqual(
    validateTask8VerifiedResumeEnvelope(resumeEnvelope, "RESUME_APPROVAL"),
    [],
  );
  assert.equal(
    task8Reachable(graph, {
      start: "alg2_m_resumable_c",
      target: "alg2_c_approval_command",
      selectorLocks: { alg2_m_resumable_c: "RESUME_APPROVAL" },
      resumeEnvelope,
    }),
    true,
  );

  const incomplete = structuredClone(proof);
  incomplete.certifiedNodeReceipts.pop();
  assert.deepEqual(validateTask8CheckpointProof(incomplete, "RESUME_APPROVAL"), [
    {
      code: "TASK8_CHECKPOINT_DOMINATORS_MISMATCH",
      detail: "RESUME_APPROVAL",
    },
  ]);
});

test("checkpoint issuance has four profiles and routing has five bindings", () => {
  assert.deepEqual(
    Object.values(TASK8_CHECKPOINT_PROFILES).map(({ certifiedNodeIds }) =>
      certifiedNodeIds.length),
    [0, 3, 5, 7],
  );
  assert.equal(Object.keys(TASK8_RESUME_ROUTE_BINDINGS).length, 5);
  for (const profileName of Object.keys(TASK8_CHECKPOINT_PROFILES)) {
    assert.deepEqual(
      validateTask8CheckpointProof(validCheckpointProof(profileName), profileName),
      [],
      profileName,
    );
  }

  const reordered = validApprovalCheckpointProof();
  [reordered.certifiedNodeReceipts[0], reordered.certifiedNodeReceipts[1]] =
    [reordered.certifiedNodeReceipts[1], reordered.certifiedNodeReceipts[0]];
  assert.deepEqual(validateTask8CheckpointProof(reordered, "RESUME_APPROVAL"), [
    { code: "TASK8_CHECKPOINT_DOMINATORS_MISMATCH", detail: "RESUME_APPROVAL" },
  ]);

  const lateReceipt = validApprovalCheckpointProof();
  lateReceipt.certifiedNodeReceipts[0].completedDurableSequence =
    lateReceipt.checkpointDurableSequence;
  assert.deepEqual(validateTask8CheckpointProof(lateReceipt, "RESUME_APPROVAL"), [
    { code: "TASK8_CHECKPOINT_RECEIPT_FENCE_INVALID", detail: "RESUME_APPROVAL:0" },
  ]);

  const rawVisitedCredit = validApprovalCheckpointProof();
  rawVisitedCredit.visitedNodes = TASK8_C_COMMIT_DOMINATORS;
  assert.deepEqual(validateTask8CheckpointProof(rawVisitedCredit, "RESUME_APPROVAL"), [
    { code: "TASK8_CHECKPOINT_FIELDS_MISMATCH", detail: "RESUME_APPROVAL" },
  ]);
});

test("resume control chain preserves reconnect and takeover semantics", () => {
  const proof = validApprovalCheckpointProof();
  for (const controlKinds of [
    ["RESUME"],
    ["RECONNECT", "RESUME"],
    ["TAKE_OVER", "RESUME"],
    ["TAKE_OVER", "RECONNECT", "RESUME"],
  ]) assert.deepEqual(
    validateTask8VerifiedResumeEnvelope(
      validResumeEnvelope(proof, controlKinds),
      "C_APPROVAL",
    ),
    [],
    controlKinds.join("→"),
  );

  const reconnectOnly = validResumeEnvelope(proof, ["RECONNECT"]);
  assert.deepEqual(
    validateTask8VerifiedResumeEnvelope(reconnectOnly, "C_APPROVAL"),
    [{ code: "TASK8_RESUME_FINAL_ACTIVATION_MISSING", detail: "C_APPROVAL" }],
  );
  const takeoverOnly = validResumeEnvelope(proof, ["TAKE_OVER"]);
  assert.deepEqual(
    validateTask8VerifiedResumeEnvelope(takeoverOnly, "C_APPROVAL"),
    [{ code: "TASK8_RESUME_FINAL_ACTIVATION_MISSING", detail: "C_APPROVAL" }],
  );
});

test("product automaton credits only proof receipts plus current-attempt receipts", () => {
  const remaining = TASK8_C_COMMIT_DOMINATORS.slice(7);
  const edges = [
    {
      id: "alg2_e_c_resume_approval",
      from: "alg2_m_resumable_c",
      guard: "RESUME_APPROVAL",
      to: "alg2_c_approval_command",
    },
    {
      from: "alg2_c_approval_command",
      guard: "APPROVED",
      to: remaining[0],
    },
    ...remaining.slice(0, -1).map((nodeId, index) => ({
      from: nodeId,
      guard: `STEP_${index}`,
      to: remaining[index + 1],
    })),
    {
      from: remaining.at(-1),
      guard: "PERMIT_ACQUIRED",
      to: "alg2_c_cm100",
    },
  ];
  const graph = graphFromEdges(edges);
  const proof = validApprovalCheckpointProof();
  const resumeEnvelope = validResumeEnvelope(proof);
  assert.equal(task8Reachable(graph, {
    start: "alg2_m_resumable_c",
    target: "alg2_c_cm100",
    selectorLocks: { alg2_m_resumable_c: "RESUME_APPROVAL" },
    resumeEnvelope,
    requiredVisitedNodes: TASK8_C_COMMIT_DOMINATORS,
  }), true);

  const forgedRawCredit = structuredClone(proof);
  forgedRawCredit.certifiedNodeReceipts = [];
  forgedRawCredit.visitedNodes = TASK8_C_COMMIT_DOMINATORS.slice(0, 7);
  assert.equal(task8Reachable(graph, {
    start: "alg2_m_resumable_c",
    target: "alg2_c_cm100",
    selectorLocks: { alg2_m_resumable_c: "RESUME_APPROVAL" },
    resumeEnvelope: {
      ...resumeEnvelope,
      checkpointProof: forgedRawCredit,
    },
    requiredVisitedNodes: TASK8_C_COMMIT_DOMINATORS,
  }), false);
});

test("runtime commit coverage accepts only verified receipt records", () => {
  const proof = validApprovalCheckpointProof();
  const envelope = validResumeEnvelope(proof);
  const current = validCurrentAttemptReceiptSet(proof, envelope);
  assert.deepEqual(
    validateTask8VerifiedExecutionReceiptSet(current, proof, envelope),
    [],
  );
  assert.deepEqual(validateTask8CommitReceiptCoverage(proof, current, envelope), []);

  const missingReceipt = structuredClone(current);
  missingReceipt.orderedNodeReceipts.pop();
  assert.deepEqual(validateTask8CommitReceiptCoverage(
    proof,
    missingReceipt,
    envelope,
  ), [
    {
      code: "TASK8_COMMIT_RECEIPT_COVERAGE_MISMATCH",
      detail: "13 ordered CCommitDominator receipts",
    },
  ]);

  const rawVisitedCredit = structuredClone(current);
  rawVisitedCredit.orderedNodeReceipts = [];
  rawVisitedCredit.visitedNodes = TASK8_C_COMMIT_DOMINATORS.slice(7);
  assert.deepEqual(validateTask8VerifiedExecutionReceiptSet(
    rawVisitedCredit,
    proof,
    envelope,
  ), [
    { code: "TASK8_RECEIPT_SET_FIELDS_MISMATCH", detail: "VerifiedExecutionReceiptSet" },
  ]);
});

test("CCommitDominanceProof binds the exact 13 receipts, transaction, approval, and permit", () => {
  const fixture = validCommitDominanceFixture();
  assert.deepEqual(validateTask8CommitDominanceProof(fixture.dominanceProof, fixture), []);

  const reordered = structuredClone(fixture);
  [reordered.dominanceProof.orderedDominatorReceipts[0],
    reordered.dominanceProof.orderedDominatorReceipts[1]] = [
    reordered.dominanceProof.orderedDominatorReceipts[1],
    reordered.dominanceProof.orderedDominatorReceipts[0],
  ];
  assert.deepEqual(
    validateTask8CommitDominanceProof(reordered.dominanceProof, reordered),
    [{
      code: "TASK8_COMMIT_DOMINANCE_PROOF_BINDING_INVALID",
      detail: "RESUMED",
    }],
  );

  const wrongBinding = structuredClone(fixture);
  wrongBinding.transaction.authorisationBindingHash = "hash:other-binding";
  assert.deepEqual(
    validateTask8CommitDominanceProof(wrongBinding.dominanceProof, wrongBinding),
    [{
      code: "TASK8_COMMIT_BINDING_HASH_CHAIN_MISMATCH",
      detail: "ApprovalBinding=CommitTransaction=CommitPermit=CCommitDominanceProof",
    }],
  );
});

test("CommitPermit distinguishes null, pre-permit, post-permit, and impossible equal cancellation", () => {
  const permit = validCommitPermit();
  assert.deepEqual(validateTask8CommitPermit(permit), []);
  assert.equal(classifyTask8PermitCancellation(permit, null), "FULFIL");
  assert.equal(classifyTask8PermitCancellation(permit, 39), "BLOCK_PRE_PERMIT");
  assert.equal(classifyTask8PermitCancellation(permit, 41), "RECONCILE_POST_PERMIT");
  assert.equal(classifyTask8PermitCancellation(permit, 40), "INVALID_EQUAL_SEQUENCE");
  assert.deepEqual(validateTask8CommitPermit(permit, {
    currentLatestCancellationSequence: 39,
  }), [{
    code: "TASK8_COMMIT_PERMIT_SEQUENCE_INVALID",
    detail: "BLOCK_PRE_PERMIT",
  }]);
  assert.deepEqual(validateTask8CommitPermit(permit, {
    currentLatestCancellationSequence: 41,
  }), []);

  const nonNullSnapshot = structuredClone(permit);
  nonNullSnapshot.observedLatestCancellationSequence = 39;
  assert.deepEqual(validateTask8CommitPermit(nonNullSnapshot), [{
    code: "TASK8_COMMIT_PERMIT_PRE_ACQUISITION_CANCEL",
    detail: "39",
  }]);
});

test("Task 6 outcome truth projection is an exact 18-case closed partition", () => {
  assert.equal(TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.length, 18);
  assert.equal(TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.some(
    ([machine, resultType, projectionCase]) =>
      machine === "BRR" && resultType === "PARTIAL" &&
      projectionCase.includes("UNRESOLVED")), false);
  const [machine, resultType, projectionCase, runOutcomeCode, canonicalTruthRule] =
    TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.find((row) =>
      row[0] === "BRR" && row[2] === "INDETERMINATE:C_COMMIT_UNRESOLVED");
  const projection = {
    projectionId: "projection-1",
    machine,
    resultType,
    resultReceiptId: "result-receipt-1",
    resultHash: "hash:result-1",
    resourceTruthRef: "resource-truth-1",
    projectionCase,
    runOutcomeCode,
    canonicalTruthRule,
    projectionHash: "hash:projection-1",
  };
  assert.deepEqual(validateTask8MOwnedRunOutcomeProjection(projection), []);
  projection.resultType = "PARTIAL";
  assert.deepEqual(validateTask8MOwnedRunOutcomeProjection(projection), [{
    code: "TASK8_OUTCOME_PROJECTION_CASE_INVALID",
    detail: "BRR:PARTIAL:INDETERMINATE:C_COMMIT_UNRESOLVED",
  }]);
});

test("breaker projects the exact 37/3/40 Task 6 effect partition", () => {
  assert.equal(TASK8_EFFECT_CAPABILITY_BY_TARGET.length, 80);
  assert.equal(new Set(TASK8_EFFECT_CAPABILITY_BY_TARGET.map(([target]) => target)).size, 80);
  const closed = task8BreakerProjection("CLOSED");
  const open = task8BreakerProjection("OPEN");
  const halfWithoutProbe = task8BreakerProjection("HALF_OPEN");
  const halfWithProbe = task8BreakerProjection(
    "HALF_OPEN",
    "alg2_brf_repo_permit_unresolved_continuation",
  );
  assert.equal(closed.canonicalPermit, true);
  assert.equal(closed.task6Targets.length, 80);
  assert.equal(open.canonicalPermit, false);
  assert.equal(open.task6Targets.length, 43);
  assert.equal(halfWithoutProbe.task6Targets.length, 40);
  assert.equal(halfWithProbe.task6Targets.length, 41);
});

test("selector locks reject the concrete cross-guard witnesses in the integrated graph", () => {
  const graph = buildGraph(readScene(scenePath));

  assert.equal(
    task8Reachable(graph, {
      start: "alg2_a_result_awaiting",
      target: "alg2_m_call_b",
    }),
    true,
    "raw topology crosses from AWAITING_CONTEXT_INPUT to READY",
  );
  assert.equal(
    task8Reachable(graph, {
      start: "alg2_a_result_awaiting",
      target: "alg2_m_call_b",
      selectorLocks: { alg2_m_context_gate: "AWAITING_CONTEXT_INPUT" },
    }),
    false,
  );

  assert.equal(
    task8Reachable(graph, {
      start: "alg2_cmd_cancel",
      target: "alg2_async_pause",
    }),
    true,
    "raw topology crosses from event CANCEL to the PAUSE handler",
  );
  assert.equal(
    task8Reachable(graph, {
      start: "alg2_cmd_cancel",
      target: "alg2_async_pause",
      selectorLocks: { alg2_async_router: "CANCEL" },
    }),
    false,
  );
});

test("fresh C commit is dominated by all thirteen immutable safety nodes", () => {
  const graph = buildGraph(readScene(scenePath));
  assert.deepEqual(validateTask8FreshCommitSafety(graph), []);

  const mutated = {
    ...graph,
    outgoing: new Map(graph.outgoing),
  };
  mutated.outgoing.set("alg2_c_preflight", [
    ...(graph.outgoing.get("alg2_c_preflight") ?? []),
    {
      id: "task8-test-bypass",
      from: "alg2_c_preflight",
      guard: "TEST_BYPASS",
      to: "alg2_c_cm090",
    },
  ]);

  assert.ok(
    validateTask8FreshCommitSafety(mutated).some((finding) =>
      finding.code === "TASK8_COMMIT_GATE_BYPASS" &&
      finding.detail === "alg2_c_validation_barrier"),
  );
});

test("legacy no-bypass validation uses fresh C execution and agrees with Task 8", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.deepEqual(validateNoBypassToCommit(graph, manifest), []);

  const bypass = {
    id: "task8-test-fresh-c-bypass",
    from: "alg2_c_preflight",
    guard: "TEST_BYPASS",
    to: "alg2_c_cm090",
  };
  const mutated = {
    ...graph,
    edges: [...graph.edges, bypass],
    outgoing: new Map(graph.outgoing),
  };
  mutated.outgoing.set(bypass.from, [
    ...(graph.outgoing.get(bypass.from) ?? []),
    bypass,
  ]);
  assert.ok(validateNoBypassToCommit(mutated, manifest).some(({ code, detail }) =>
    code === "COMMIT_GATE_BYPASS" &&
    detail === "required-dominator=alg2_c_validation_barrier"));
  assert.ok(validateTask8FreshCommitSafety(mutated).some(({ code, detail }) =>
    code === "TASK8_COMMIT_GATE_BYPASS" &&
    detail === "alg2_c_validation_barrier"));
});

test("shared runner reports both legacy and Task 8 findings for a fresh C bypass", () => {
  const directory = mkdtempSync(join(tmpdir(), "algorithm-v02-task8-runner-"));
  const mutatedScenePath = join(directory, "scene.excalidraw");
  const copiedManifestPath = join(directory, "manifest.json");
  const scene = structuredClone(readScene(scenePath));
  scene.elements.push(
    {
      id: "task8_runner_fresh_c_bypass",
      type: "arrow",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      points: [[0, 0], [10, 10]],
      startBinding: { elementId: "alg2_c_preflight" },
      endBinding: { elementId: "alg2_c_cm090" },
    },
    {
      id: "task8_runner_fresh_c_bypass-label",
      type: "text",
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      text: "TEST_BYPASS",
      originalText: "TEST_BYPASS",
      containerId: "task8_runner_fresh_c_bypass",
    },
  );
  writeFileSync(mutatedScenePath, JSON.stringify(scene));
  writeFileSync(copiedManifestPath, readFileSync(manifestPath, "utf8"));
  const chunks = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    assert.equal(run(mutatedScenePath, copiedManifestPath), 1);
  } finally {
    process.stdout.write = originalWrite;
    rmSync(directory, { recursive: true, force: true });
  }
  const report = JSON.parse(chunks.join(""));
  assert.ok(report.issues.some(({ code, detail }) =>
    code === "COMMIT_GATE_BYPASS" &&
    detail === "required-dominator=alg2_c_validation_barrier"));
  assert.ok(report.issues.some(({ code, detail }) =>
    code === "TASK8_COMMIT_GATE_BYPASS" &&
    detail === "alg2_c_validation_barrier"));
});

test("Task 8 inventory is exact, machine-readable, and has separate Task 7 baselines", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();

  assert.equal(inventory.schemaVersion, "design-agent-v0.2-scenarios/1");
  assert.notDeepEqual(inventory.baselines.preTask7, inventory.baselines.postTask7);
  assert.deepEqual({
    task7SchemaVersion: inventory.baselines.postTask7.task7SchemaVersion,
    task7TypeCount: inventory.baselines.postTask7.task7TypeCount,
    sceneSha256: inventory.baselines.postTask7.sceneSha256,
    manifestSha256: inventory.baselines.postTask7.manifestSha256,
    oracleSha256: inventory.baselines.postTask7.oracleSha256,
  }, {
    task7SchemaVersion: "task7-contracts-v9",
    task7TypeCount: 48,
    sceneSha256: "e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364",
    manifestSha256: "49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7",
    oracleSha256: "1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805",
  });
  assert.equal(manifest.task7Contracts.schemaVersion, "task7-contracts-v9");
  assert.equal(Object.keys(manifest.task7Contracts.types).length, 48);
  assert.equal(rawSha256(scenePath), inventory.baselines.postTask7.sceneSha256);
  assert.equal(rawSha256(manifestPath), inventory.baselines.postTask7.manifestSha256);
  assert.equal(rawSha256(task7OraclePath), inventory.baselines.postTask7.oracleSha256);
  assert.deepEqual(validateTask8ScenarioInventory(graph, manifest, inventory), []);

  const ids = inventory.scenarios.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const requiredId of [
    "T8-SCN-A-001-GREENFIELD-NO-DS",
    "T8-SCN-A-003-LATENT-FALSE-MERGE",
    "T8-SCN-B-001-MALFORMED-FRAME",
    "T8-SCN-B-005-STREAM-RECONNECT",
    "T8-SCN-M-002-CANCEL-BEFORE-PERMIT",
    "T8-SCN-M-004-CANCEL-AFTER-PERSISTED",
    "T8-SCN-C-005-VALIDATOR-TIMEOUT",
    "T8-SCN-C-009-SAFE-REBASE",
    "T8-SCN-C-012-CRASH-AFTER-ATOMIC-COMMIT",
    "T8-SCN-MM-001-MEMORY-POISONING",
    "T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS",
    "T8-SCN-BRF-002-BRIDGE-PARTIAL",
    "T8-SCN-BRR-002-BRIDGE-PARTIAL",
    "T8-SCN-CP-001-C-RESTART-GENERIC",
    "T8-SCN-CP-002-C-RESTART-ASYNC",
    "T8-SCN-CP-005-C-APPROVAL",
    "T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST",
    "T8-SCN-C-016-NONCE-ONE-WINNER",
    "T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE",
    "T8-SCN-A-017-INTERACTION-PROFILE",
    "T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS",
    "T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES",
  ]) assert.ok(ids.includes(requiredId), requiredId);
});

test("Task 8 inventory fails closed for malformed top-level inputs", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const expectedFinding = [{
    code: "TASK8_INVENTORY_MALFORMED",
    detail: "inventory must be a closed Task 8 object",
  }];

  const valid = readTask8ScenarioInventory();
  const malformedInputs = [
    null,
    42,
    [],
    {},
    { schemaVersion: "design-agent-v0.2-scenarios/1" },
    { ...structuredClone(valid), baselines: null },
    { ...structuredClone(valid), scenarios: [null] },
    { ...structuredClone(valid), properties: [null] },
    (() => {
      const copy = structuredClone(valid);
      copy.scenarios[0].witnesses = [null];
      return copy;
    })(),
    (() => {
      const copy = structuredClone(valid);
      copy.properties[0].kind = null;
      return copy;
    })(),
    (() => {
      const copy = structuredClone(valid);
      copy.executionSemantics.cycle = copy.executionSemantics;
      return copy;
    })(),
  ];
  for (const malformed of malformedInputs) {
    assert.deepEqual(
      validateTask8ScenarioInventory(graph, manifest, malformed),
      expectedFinding,
    );
    const report = runTask8ScenarioSuite(scene, graph, manifest, malformed, {
      sharedRunnerContext: {
        kind: "TASK8_SHARED_RUNNER_CONTEXT",
        baseIssues: [],
      },
    });
    assert.deepEqual(report.findings, expectedFinding);
    assert.equal(report.preTask7.status, "FAIL");
    assert.equal(report.scenarioCount, 0);
    assert.equal(report.propertyCount, 0);
  }
});

test("Task 8 hashes the authoritative Task 7 brief file instead of constants", () => {
  assert.deepEqual(validateTask8AuthoritativeBrief(), []);

  const directory = mkdtempSync(join(tmpdir(), "task8-brief-"));
  try {
    const changedBrief = join(directory, "task-7-brief.md");
    writeFileSync(changedBrief, "not the authoritative brief\n");
    assert.deepEqual(validateTask8AuthoritativeBrief(changedBrief), [{
      code: "TASK8_AUTHORITATIVE_BRIEF_SHA_MISMATCH",
      detail: "task-7-brief.md",
    }]);
    assert.deepEqual(
      validateTask8AuthoritativeBrief(join(directory, "missing.md")),
      [{
        code: "TASK8_AUTHORITATIVE_BRIEF_IO_FAILURE",
        detail: "task-7-brief.md",
      }],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Task 8 resolves the v9 authoritative atomic checkpoint contract", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const property = {
    id: "T8-PROP-CHECKPOINT-003-AUTHORITATIVE-ATOMIC-PERSIST",
    phase: "POST_TASK7",
    kind: "task7-runtime-contract",
    schemaVersion: "task7-contracts-v9",
    typeCount: 48,
    passiveNodeId: "alg2_contract_run",
    requiredClause: "CheckpointIssueRequest + CheckpointIssueAuthority → atomic issue+persist → DurableCheckpointProof + CheckpointPersistenceReceipt; same request replay=idempotent; changed request=CONFLICT; non-monotonic/non-causal=reject",
    typeContracts: [
      {
        typeName: "CheckpointIssueAuthority",
        fields: ["proofId", "checkpointId", "checkpointHash", "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "checkpointDurableEventId", "checkpointDurableSequence", "issuedAt"],
        rules: ["exact request/proof binding", "grant is current, not revoked and not expired", "durable event and sequence are monotonic and causal", "authority identity is verified by the authoritative grant/issuance context"],
      },
      {
        typeName: "CheckpointPersistenceReceipt",
        fields: ["receiptId", "requestId", "requestHash", "proofId", "proofHash", "runId", "checkpointRunEpoch", "checkpointId", "checkpointHash", "checkpointDurableEventId", "checkpointDurableSequence", "issuedAt", "state", "receiptHash"],
        state: "PERSISTED",
        rules: ["receiptHash covers the exact ordered preimage excluding itself", "only the authoritative checkpoint store may attest the matching persisted request and proof"],
      },
    ],
  };
  assert.deepEqual(validateTask8PropertyRow(
    graph,
    manifest,
    inventory,
    property,
  ).filter(({ code }) => code !== "TASK8_PROPERTY_CONTRACT_MISMATCH"), []);
});

test("Task 8 resolves the v9 authoritative nonce-consumption contract", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const property = {
    id: "T8-PROP-COMMIT-001-NONCE-CONSUMPTION",
    phase: "POST_TASK7",
    kind: "task7-runtime-contract",
    schemaVersion: "task7-contracts-v9",
    typeCount: 48,
    passiveNodeId: "alg2_contract_commit",
    requiredClause: "CM090 atomically reserves nonce + persists acquisition/CommitPermit; CM100 requires authoritative NonceConsumptionReceipt for same permit/hash/nonce; one winner, exact replay same receipt, mismatch conflict",
    typeContracts: [
      {
        typeName: "CommitPermit",
        fields: ["permitId", "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch", "cancelEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash", "grantId", "grantHash", "grantRevocationVersion", "breakerId", "breakerVersion", "breakerState", "observedLatestCancellationSequence", "permitAcquiredEventId", "permitAcquiredSequence", "nonceReservationReceiptId", "singleUseNonce", "persistenceBoundary", "issuedAt", "expiresAt", "permitHash"],
        breakerState: "CLOSED",
        observedLatestCancellationSequence: "null|Sequence",
        persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED",
        rules: ["permitHash covers the exact ordered preimage excluding itself", "CM090 atomically validates all hashes/fences, reserves the nonce and appends acquisition", "CM100 rereads the greatest current-epoch cancellation sequence", "a pre-acquisition cancel blocks while a post-acquisition cancel reconciles the same transaction", "same exact reserved permit and nonce only", "bindingHash equality holds across ApprovalBinding, CommitTransaction, CommitPermit and CCommitDominanceProof"],
      },
      {
        typeName: "NonceConsumptionReceipt",
        fields: ["receiptId", "permitId", "permitHash", "singleUseNonce", "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch", "consumedAt", "state", "receiptHash"],
        state: "CONSUMED",
        key: ["runId", "runEpoch", "singleUseNonce"],
        rules: ["receiptHash covers the exact ordered preimage excluding itself", "one authoritative winner", "exact replay returns the same receipt", "different permit, hash, nonce or transaction identity conflicts"],
      },
    ],
  };
  assert.deepEqual(validateTask8PropertyRow(
    graph,
    manifest,
    inventory,
    property,
  ).filter(({ code }) => code !== "TASK8_PROPERTY_CONTRACT_MISMATCH"), []);
});

test("Task 8 v9 runtime/card slices are closed, executable and non-vacuous", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const expected = [
    ["T8-PROP-LIVE-004-RUN-ACCEPTANCE-PRESENCE", "PRESENCE_SCHEDULER_V9", ["RunState"]],
    ["T8-PROP-CONTRACT-004-INTERACTION-PROFILE", "INTERACTION_PROFILE_V9", ["InteractionProfile"]],
    ["T8-PROP-CONTRACT-005-BRIDGE-PARTIAL-CORRELATIONS", "BRIDGE_PARTIAL_SEVEN_V9", ["MOwnedRunOutcomeProjection", "RunOutcome", "CanonicalVersionTruth"]],
    ["T8-PROP-CHECKPOINT-004-RECURSIVE-CONTROL-PLURAL-HASHES", "RESUME_RECURSIVE_AND_PLURAL_HASHES_V9", ["VerifiedResumeEnvelope", "CheckpointObservationReceipt", "ResumeActivationReceipt", "ApprovalBinding", "DesignAST"]],
  ];
  for (const [id, runtimeCheck, typeNames] of expected) {
    const property = inventory.properties.find((candidate) => candidate.id === id);
    assert.ok(property, id);
    assert.equal(property.kind, "task7-v9-runtime-contract");
    assert.equal(property.runtimeCheck, runtimeCheck);
    assert.deepEqual(property.typeContracts.map(({ typeName }) => typeName), typeNames);
    assert.deepEqual(validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      property,
    ).filter(({ code }) => code !== "TASK8_PROPERTY_CONTRACT_MISMATCH"), [], id);

    const wrongRuntime = { ...structuredClone(property), runtimeCheck: `${runtimeCheck}:MUTATED` };
    assert.ok(validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      wrongRuntime,
    ).some(({ code }) => code === "TASK8_PROPERTY_TASK7_V9_RUNTIME_CHECK_MISMATCH"), id);

    const wrongCard = structuredClone(property);
    wrongCard.cardClauses[0].requiredClause += ":MUTATED";
    assert.ok(validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      wrongCard,
    ).some(({ code }) => code === "TASK8_PROPERTY_TASK7_V9_CARD_MISMATCH"), id);
  }
});

test("Task 8 inventory freezes every scenario and property metadata member", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const mutations = [
    (copy) => { copy.scenarios[0].requirement += ":mutated"; },
    (copy) => { copy.scenarios[0].expected.unfrozen = true; },
    (copy) => { copy.scenarios[0].expected.canonicalMutation = "EXACTLY_ONE"; },
    (copy) => { copy.scenarios[2].forbiddenNodes.push("alg2_a_n34"); },
    (copy) => { copy.scenarios[8].selectorLocks.alg2_m_context_gate = "READY"; },
    (copy) => { copy.properties[0].kind = "selector-lock"; },
    (copy) => { copy.properties[0].requiredNodesRef = "/postTask7Contracts"; },
    (copy) => {
      copy.properties.find(({ id }) =>
        id === "T8-PROP-CHECKPOINT-001-PROOF-SCHEMA").briefSha256 =
          "f7e7fe15ca8a8146b7546620808bf56c9570ff6b6068df27de2df42802d28d90";
    },
    (copy) => { copy.scenarios[0].unknownField = "additive"; },
    (copy) => { delete copy.scenarios[0].requirement; },
    (copy) => {
      const { id, ...remainder } = copy.scenarios[0];
      copy.scenarios[0] = { ...remainder, id };
    },
    (copy) => { copy.properties[0].unknownField = "additive"; },
    (copy) => { delete copy.properties[0].target; },
    (copy) => { copy.properties.reverse(); },
  ];

  for (const mutate of mutations) {
    const copy = structuredClone(inventory);
    mutate(copy);
    assert.ok(
      validateTask8ScenarioInventory(graph, manifest, copy).some(({ code }) =>
        ["TASK8_INVENTORY_CONTRACT_MISMATCH", "TASK8_INVENTORY_MALFORMED"]
          .includes(code)),
      mutate.toString(),
    );
  }
  assert.equal(
    inventory.properties.find(({ id }) =>
      id === "T8-PROP-CHECKPOINT-001-PROOF-SCHEMA").briefSha256,
    "297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16",
  );
});

test("every Task 8 property kind has an exact closed row schema", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  for (const property of inventory.properties) {
    assert.equal(
      validateTask8PropertyRow(graph, manifest, inventory, property).some(
        ({ code }) => code === "TASK8_PROPERTY_SCHEMA_MISMATCH",
      ),
      false,
      property.id,
    );

    const additive = { ...structuredClone(property), additive: true };
    assert.ok(validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      additive,
    ).some(({ code }) => code === "TASK8_PROPERTY_SCHEMA_MISMATCH"), property.id);

    const missing = structuredClone(property);
    delete missing[Object.keys(missing).at(-1)];
    assert.ok(validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      missing,
    ).some(({ code }) => code === "TASK8_PROPERTY_SCHEMA_MISMATCH"), property.id);
  }
});

function mutateLeafValue(value) {
  if (typeof value === "string") return `${value}:MUTATED`;
  if (typeof value === "number") return value + 1;
  if (typeof value === "boolean") return !value;
  throw new Error(`unsupported Task 8 leaf ${String(value)}`);
}

function leafPaths(value, prefix = []) {
  if (Array.isArray(value)) return value.flatMap((member, index) =>
    leafPaths(member, [...prefix, index]));
  if (value && typeof value === "object") return Object.entries(value).flatMap(
    ([member, nested]) => leafPaths(nested, [...prefix, member]),
  );
  return [prefix];
}

function mutateAtPath(root, path) {
  let owner = root;
  for (const member of path.slice(0, -1)) owner = owner[member];
  owner[path.at(-1)] = mutateLeafValue(owner[path.at(-1)]);
}

test("every scenario requirement/result/selector/forbidden leaf is independently semantic", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const uncovered = [];
  for (const scenario of inventory.scenarios) {
    assert.deepEqual(
      validateTask8ScenarioRow(graph, manifest, scenario).filter(({ code }) =>
        !["TASK8_SCENARIO_CONTRACT_MISMATCH"].includes(code)),
      [],
      scenario.id,
    );
    const selected = {
      requirement: scenario.requirement,
      expected: scenario.expected,
      ...(scenario.selectorLocks === undefined
        ? {} : { selectorLocks: scenario.selectorLocks }),
      ...(scenario.forbiddenNodes === undefined
        ? {} : { forbiddenNodes: scenario.forbiddenNodes }),
    };
    for (const path of leafPaths(selected)) {
      const mutated = structuredClone(scenario);
      mutateAtPath(mutated, path);
      const semanticFindings = validateTask8ScenarioRow(
        graph,
        manifest,
        mutated,
      ).filter(({ code }) => ![
        "TASK8_SCENARIO_CONTRACT_MISMATCH",
        "TASK8_SCENARIO_SCHEMA_MISMATCH",
        "TASK8_SCENARIO_METADATA_INVALID",
      ].includes(code));
      const expectedCode = path[0] === "requirement"
        ? "TASK8_SCENARIO_REQUIREMENT_PROOF_MISMATCH"
        : path[0] === "expected"
          ? "TASK8_SCENARIO_EXPECTED_PROOF_MISMATCH"
          : path[0] === "selectorLocks"
            ? "TASK8_SCENARIO_SELECTOR_LOCK_INVALID"
            : "TASK8_SCENARIO_FORBIDDEN_NODES_INVALID";
      if (!semanticFindings.some(({ code }) => code === expectedCode)) {
        uncovered.push(`${scenario.id}:${path.join("/")}`);
      }
    }
  }
  assert.deepEqual(uncovered, []);
});

test("every Task 7 runtime scenario witness leaf is independently semantic", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  for (const scenario of inventory.scenarios.filter(({ id }) => [
    "T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST",
    "T8-SCN-C-016-NONCE-ONE-WINNER",
    "T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE",
    "T8-SCN-A-017-INTERACTION-PROFILE",
    "T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS",
    "T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES",
  ].includes(id))) {
    for (const path of leafPaths(scenario.witnesses)) {
      const mutated = structuredClone(scenario);
      mutateAtPath(mutated.witnesses, path);
      const findings = validateTask8ScenarioRow(
        graph,
        manifest,
        mutated,
      ).filter(({ code }) => ![
        "TASK8_SCENARIO_CONTRACT_MISMATCH",
        "TASK8_SCENARIO_SCHEMA_MISMATCH",
      ].includes(code));
      assert.ok(findings.some(({ code }) => [
        "TASK8_SCENARIO_TASK7_RUNTIME_WITNESS_MISMATCH",
        "TASK8_SCENARIO_TASK7_V9_RUNTIME_WITNESS_MISMATCH",
        "TASK8_SCENARIO_WITNESS_KIND_INVALID",
        "TASK8_SCENARIO_REQUIREMENT_PROOF_MISMATCH",
      ].includes(code)), `${scenario.id}:${path.join("/")}`);
    }
  }
});

test("every property leaf, kind, reference, and hash is independently semantic", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const uncovered = [];
  for (const property of inventory.properties) {
    assert.deepEqual(
      validateTask8PropertyRow(graph, manifest, inventory, property).filter(
        ({ code }) => code !== "TASK8_PROPERTY_CONTRACT_MISMATCH",
      ),
      [],
      property.id,
    );
    for (const path of leafPaths(property).filter(([member]) =>
      !["id", "phase"].includes(member))) {
      const mutated = structuredClone(property);
      mutateAtPath(mutated, path);
      const semanticFindings = validateTask8PropertyRow(
        graph,
        manifest,
        inventory,
        mutated,
      ).filter(({ code }) => ![
        "TASK8_PROPERTY_CONTRACT_MISMATCH",
        "TASK8_PROPERTY_SCHEMA_MISMATCH",
        "TASK8_PROPERTY_METADATA_INVALID",
      ].includes(code));
      if (semanticFindings.length === 0) {
        uncovered.push(`${property.id}:${path.join("/")}`);
      }
    }
  }
  assert.deepEqual(uncovered, []);
});

test("dominance and selector properties require non-vacuous physical witnesses", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const dominance = structuredClone(inventory.properties.find(({ id }) =>
    id === "T8-PROP-SAFETY-001-FRESH-C-DOMINANCE"));
  dominance.requiredNodesRef = undefined;
  delete dominance.requiredNodesRef;
  dominance.requiredNode = "alg2_a_n000";
  assert.ok(validateTask8PropertyRow(
    graph,
    manifest,
    inventory,
    dominance,
  ).some(({ code }) => code === "TASK8_PROPERTY_DOMINANCE_WITNESS_MISSING"));

  const selector = structuredClone(inventory.properties.find(({ id }) =>
    id === "T8-PROP-CREATIVE-005-AESTHETIC-CRITIQUE-ADVISORY"));
  selector.start = "alg2_m_terminal";
  assert.ok(validateTask8PropertyRow(
    graph,
    manifest,
    inventory,
    selector,
  ).some(({ code }) => [
    "TASK8_PROPERTY_SELECTOR_WITNESS_UNREACHABLE",
    "TASK8_PROPERTY_NONVACUOUS_WITNESS_MISSING",
  ].includes(code)));

  const wrongExistingTarget = structuredClone(inventory.properties.find(({ id }) =>
    id === "T8-PROP-SAFETY-008-REBASE-REVALIDATES"));
  wrongExistingTarget.target = "alg2_m_terminal";
  assert.ok(validateTask8PropertyRow(
    graph,
    manifest,
    inventory,
    wrongExistingTarget,
  ).some(({ code }) => code === "TASK8_PROPERTY_NONVACUOUS_WITNESS_MISSING"));
});

test("disconnected evidence is obligations plus a contiguous selector-locked trace", () => {
  const inventory = readTask8ScenarioInventory();
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const expectedObligationScenarios = [
    "T8-SCN-B-002-LATE-FRAME-AFTER-STEER",
    "T8-SCN-B-004-STREAM-GAP-OVERFLOW",
    "T8-SCN-B-020-RESERVATION-SUCCESS",
    "T8-SCN-B-021-RESERVATION-UNKNOWN",
    "T8-SCN-MM-002-CONFIRMED-SUCCESS",
    "T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS",
    "T8-SCN-RB-002-FULL-SUCCESS",
    "T8-SCN-RB-005-PENDING-C-PREVIEW",
    "T8-SCN-BRF-001-SUCCESS",
    "T8-SCN-BRF-002-BRIDGE-PARTIAL",
    "T8-SCN-BRR-001-SUCCESS",
    "T8-SCN-BRR-002-BRIDGE-PARTIAL",
    "T8-SCN-BRR-003-PENDING-TRANSFORM",
    "T8-SCN-BRR-005-PENDING-C-PREVIEW",
  ];
  const actualObligationScenarios = inventory.scenarios
    .filter(({ witnesses }) => witnesses.some(({ kind }) =>
      kind === "obligations"))
    .map(({ id }) => id);
  assert.deepEqual(actualObligationScenarios, expectedObligationScenarios);
  for (const scenario of inventory.scenarios) {
    for (const witness of scenario.witnesses.filter(({ kind }) => kind === "physical")) {
      for (let index = 1; index < witness.steps.length; index += 1) {
        assert.equal(witness.steps[index - 1][2], witness.steps[index][0], scenario.id);
      }
    }
    if (scenario.witnesses.some(({ kind }) => kind === "obligations")) {
      assert.equal(
        scenario.witnesses.filter(({ kind }) => kind === "execution-trace").length,
        1,
        scenario.id,
      );
      const trace = scenario.witnesses.find(({ kind }) =>
        kind === "execution-trace");
      assert.ok(trace.steps.length > 0, scenario.id);
      assert.equal(trace.start, trace.steps[0][0], scenario.id);
      assert.equal(trace.target, trace.steps.at(-1)[2], scenario.id);
      const choiceLocks = {};
      const deterministicNodes = [];
      for (const [from, guard] of trace.steps) {
        if ((graph.outgoing.get(from) ?? []).length > 1) {
          choiceLocks[from] = guard;
        } else {
          deterministicNodes.push(from);
        }
      }
      assert.deepEqual(trace.selectorLocks, choiceLocks, scenario.id);
      assert.deepEqual(trace.deterministicNodes, deterministicNodes, scenario.id);
      for (const nodeId of Object.keys(choiceLocks)) {
        const withoutChoiceLock = structuredClone(scenario);
        const mutatedTrace = withoutChoiceLock.witnesses.find(({ kind }) =>
          kind === "execution-trace");
        delete mutatedTrace.selectorLocks[nodeId];
        assert.ok(
          validateTask8ScenarioRow(graph, manifest, withoutChoiceLock).some(
            ({ code }) =>
              code === "TASK8_SCENARIO_EXECUTION_TRACE_CHOICE_LOCK_MISSING",
          ),
          `${scenario.id}:${nodeId}:missing`,
        );
        const changedChoiceLock = structuredClone(scenario);
        changedChoiceLock.witnesses.find(({ kind }) =>
          kind === "execution-trace").selectorLocks[nodeId] += ":MUTATED";
        assert.ok(
          validateTask8ScenarioRow(graph, manifest, changedChoiceLock).some(
            ({ code }) =>
              code === "TASK8_SCENARIO_EXECUTION_TRACE_CHOICE_LOCK_INVALID",
          ),
          `${scenario.id}:${nodeId}:changed`,
        );
      }
      for (const [index, nodeId] of deterministicNodes.entries()) {
        for (const mutation of ["missing", "changed"]) {
          const changed = structuredClone(scenario);
          const changedTrace = changed.witnesses.find(({ kind }) =>
            kind === "execution-trace");
          if (mutation === "missing") {
            changedTrace.deterministicNodes.splice(index, 1);
          } else {
            changedTrace.deterministicNodes[index] += ":MUTATED";
          }
          assert.ok(
            validateTask8ScenarioRow(graph, manifest, changed).some(
              ({ code }) =>
                code === "TASK8_SCENARIO_EXECUTION_TRACE_DETERMINISM_PROOF_MISSING",
            ),
            `${scenario.id}:${nodeId}:${mutation}`,
          );
        }
      }
      for (let index = 1; index < trace.steps.length; index += 1) {
        assert.equal(trace.steps[index - 1][2], trace.steps[index][0], scenario.id);
      }
    }
  }
});

test("discontinuous triples mislabeled as a physical trace are rejected", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const source = inventory.scenarios.find(({ id }) =>
    id === "T8-SCN-B-021-RESERVATION-UNKNOWN");
  const obligations = source.witnesses.find(({ kind }) => kind === "obligations");
  const mislabeled = structuredClone(source);
  mislabeled.witnesses = [{ kind: "physical", steps: obligations.triples }];
  assert.ok(validateTask8ScenarioRow(graph, manifest, mislabeled).some(({ code }) =>
    code === "TASK8_SCENARIO_PATH_DISCONNECTED"));
});

test("creative evidence covers custody, inspiration, pre-reference, taste, debt, and beauty", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const ids = new Set(inventory.scenarios.map(({ id }) => id));
  for (const id of [
    "T8-SCN-A-011-CREATIVE-CUSTODY-LICENCE",
    "T8-SCN-A-012-INSPIRATION-NOT-TEMPLATE",
    "T8-SCN-A-013-PRE-REFERENCE-DIRECTION",
    "T8-SCN-A-014-TASTE-MODALITIES",
    "T8-SCN-A-015-DESIGN-DEBT-INDEPENDENT",
    "T8-SCN-A-016-BEAUTY-NO-AUTHORITY",
    "T8-SCN-C-013-EVALUATION-VECTOR-NO-SCALAR",
    "T8-SCN-C-014-AESTHETIC-CRITIQUE-ADVISORY",
    "T8-SCN-C-015-PARETO-HUMAN-VALUE-POLICY",
  ]) assert.ok(ids.has(id), id);
  for (const id of [
    "T8-PROP-CREATIVE-001-CONTEXT-CUSTODY",
    "T8-PROP-CREATIVE-002-DEBT-DIMENSIONS",
    "T8-PROP-CREATIVE-003-NO-AESTHETIC-AUTHORITY",
    "T8-PROP-CREATIVE-004-EVALUATION-VECTOR-NO-SCALAR",
    "T8-PROP-CREATIVE-005-AESTHETIC-CRITIQUE-ADVISORY",
    "T8-PROP-CREATIVE-006-PARETO-HUMAN-VALUE-POLICY",
  ]) assert.ok(inventory.properties.some((property) => property.id === id), id);
  assert.deepEqual(validateTask8ScenarioInventory(graph, manifest, inventory), []);
});

test("Task 8 reports pre-Task7 success separately from post-Task7 readiness", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const preTask7Graph = {
    ...graph,
    nodes: new Map(graph.nodes),
  };
  for (const id of inventory.baselines.postTask7.requiredElementIds) {
    preTask7Graph.nodes.delete(id);
  }
  const preTask7Report = runTask8ScenarioSuite(
    scene,
    preTask7Graph,
    manifest,
    inventory,
  );

  assert.equal(preTask7Report.preTask7.status, "PASS");
  assert.deepEqual(preTask7Report.preTask7.findings, []);
  assert.equal(preTask7Report.scenarioCount, 92);
  assert.equal(preTask7Report.propertyCount, 45);
  assert.ok(preTask7Report.scenarioResults.every(({ status }) => status === "PASS"));
  assert.equal(
    preTask7Report.propertyResults.find(({ id }) =>
      id === "T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES").status,
    "NOT_RUN",
  );
  assert.equal(preTask7Report.postTask7.status, "BLOCKED");
  assert.deepEqual(preTask7Report.postTask7.missingElementIds, [
    "alg2_contract_run",
    "alg2_contract_context",
    "alg2_contract_candidate",
    "alg2_contract_patch",
    "alg2_contract_evaluation",
    "alg2_contract_commit",
    "alg2_contract_saga",
    "alg2_invariants",
    "alg2_observability",
  ]);
  assert.ok(
    preTask7Report.findings.length > 0,
    "a BLOCKED post-Task7 baseline must never flatten to an empty finding list",
  );

  const postTask7Report = runTask8ScenarioSuite(scene, graph, manifest, inventory);
  assert.equal(
    postTask7Report.postTask7.status,
    "PASS",
    "Task 7 is frozen at the audited brief and must satisfy the independent oracle",
  );
  assert.deepEqual(postTask7Report.postTask7.findings, []);
});

test("final zero-issues property requires explicit clean shared-runner context", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const finalProperty = (report) => report.propertyResults.find(({ id }) =>
    id === "T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES");

  const standalone = runTask8ScenarioSuite(scene, graph, manifest, inventory);
  assert.equal(finalProperty(standalone).status, "NOT_RUN");

  const cleanRunner = runTask8ScenarioSuite(scene, graph, manifest, inventory, {
    sharedRunnerContext: {
      kind: "TASK8_SHARED_RUNNER_CONTEXT",
      baseIssues: [],
    },
  });
  assert.equal(finalProperty(cleanRunner).status, "PASS");
  assert.deepEqual(cleanRunner.findings, []);

  const failedRunner = runTask8ScenarioSuite(scene, graph, manifest, inventory, {
    sharedRunnerContext: {
      kind: "TASK8_SHARED_RUNNER_CONTEXT",
      baseIssues: [{ code: "BASE_FAILURE", detail: "fixture" }],
    },
  });
  assert.equal(finalProperty(failedRunner).status, "FAIL");
  assert.deepEqual(
    failedRunner.findings,
    [],
    "base findings remain owned by the shared runner and are not recursively copied",
  );
});

test("Task 8 Markdown is generated exactly from the validated clean inventory", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const report = runTask8ScenarioSuite(scene, graph, manifest, inventory, {
    sharedRunnerContext: {
      kind: "TASK8_SHARED_RUNNER_CONTEXT",
      baseIssues: [],
    },
  });
  const runnerReport = {
    ok: true,
    nodes: graph.nodes.size,
    edges: graph.edges.length,
    issues: [],
  };
  assert.deepEqual(runnerReport, {
    ok: true,
    nodes: 1313,
    edges: 3253,
    issues: [],
  });
  const generated = renderTask8ScenarioMarkdown({
    inventory,
    report,
    sceneSha256: rawSha256(scenePath),
    manifestSha256: rawSha256(manifestPath),
    task7OracleSha256: rawSha256(task7OraclePath),
    inventorySha256: rawSha256(inventoryPath),
    runnerReport,
  });

  assert.equal(readFileSync(scenarioReportPath, "utf8"), generated);
  assert.doesNotMatch(generated, /physical-fragments|product-path|FRAGMENTS|PRODUCT_PATH/);
  assert.match(generated, /exactly 92 scenarios and 45\nproperties/);
  assert.match(generated, /77-scenario\/33-property inventory is a lower bound/);
  assert.match(
    generated,
    /84 actual choice-point selector locks and 30 explicit deterministic-node proofs/,
  );
});

test("Task 8 inventory rejects a single literal guard mutation", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inventory = readTask8ScenarioInventory();
  const mutated = structuredClone(inventory);
  const scenario = mutated.scenarios.find(({ id }) =>
    id === "T8-SCN-A-001-GREENFIELD-NO-DS");
  scenario.witnesses[0].steps[0][1] = "TRUSTWORTHY_DS";

  const findings = validateTask8ScenarioInventory(graph, manifest, mutated);
  assert.ok(findings.some(({ code }) =>
    code === "TASK8_INVENTORY_CONTRACT_MISMATCH"));
  assert.deepEqual(findings.filter(({ code }) =>
    code === "TASK8_SCENARIO_EDGE_MISMATCH"), [
    {
      code: "TASK8_SCENARIO_EDGE_MISMATCH",
      detail: "T8-SCN-A-001-GREENFIELD-NO-DS:alg2_a_ds_available:TRUSTWORTHY_DS:alg2_a_no_existing_ds",
    },
  ]);
});

test("Task 8 rejects weakened Task 6 wire and recovery matrices", () => {
  const graph = buildGraph(readScene(scenePath));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const mutated = structuredClone(readTask8ScenarioInventory());
  mutated.task6ResultMatrices.MM.wireKinds.push("NONTERMINAL");
  mutated.task6ResultMatrices.BRF.recoveryCommands.pop();

  const findings = validateTask8ScenarioInventory(graph, manifest, mutated);
  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK8_RESULT_MATRIX_WIRE_KINDS_MISMATCH" && detail === "MM"));
  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK8_RESULT_MATRIX_RECOVERY_MISMATCH" && detail === "BRF"));
});

test("Task 8 property suite rejects capability and safe-rebase bypasses", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const mutated = { ...graph, outgoing: new Map(graph.outgoing) };
  mutated.outgoing.set("alg2_c_preflight", [
    ...(graph.outgoing.get("alg2_c_preflight") ?? []),
    { from: "alg2_c_preflight", guard: "UNAUTHORIZED", to: "alg2_c_cm100" },
  ]);
  mutated.outgoing.set("alg2_c_safe_rebase", [
    ...(graph.outgoing.get("alg2_c_safe_rebase") ?? []),
    { from: "alg2_c_safe_rebase", guard: "BYPASS", to: "alg2_c_cm000" },
  ]);

  const report = runTask8ScenarioSuite(
    scene,
    mutated,
    manifest,
    readTask8ScenarioInventory(),
  );
  assert.ok(report.preTask7.findings.some(({ code, detail }) =>
    code === "TASK8_COMMIT_CAPABILITY_BYPASS" &&
    detail === "alg2_c_preflight:UNAUTHORIZED"));
  assert.ok(report.preTask7.findings.some(({ code }) =>
    code === "TASK8_SAFE_REBASE_REVALIDATION_BYPASS"));
});
