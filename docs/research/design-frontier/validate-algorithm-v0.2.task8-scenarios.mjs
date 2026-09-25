import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  TASK7_ELEMENT_ORDER,
  TASK7_LABELS,
  TASK7_MANIFEST_CONTRACT,
  TASK7_ORACLE,
} from "./validate-algorithm-v0.2.task7-oracle.mjs";
import {
  InMemoryDurableCheckpointStore,
  TASK7_RUNTIME_CONTRACTS,
  createPresenceScheduler,
  validateInteractionProfile,
  validateRunOutcome,
  validateVerifiedResumeEnvelope,
} from "./validate-algorithm-v0.2.task7-runtime-contracts.mjs";
import { validateLoops } from "./validate-algorithm-v0.2.implementation.mjs";

export const TASK8_C_COMMIT_DOMINATORS = Object.freeze([
  "alg2_c_preflight",
  "alg2_c_validation_barrier",
  "alg2_c_coverage",
  "alg2_c_ev030",
  "alg2_c_eligibility",
  "alg2_c_selection_binding",
  "alg2_c_preview_command",
  "alg2_c_ap_gate",
  "alg2_c_cm020",
  "alg2_c_cm040",
  "alg2_c_cm000",
  "alg2_c_cm030",
  "alg2_c_cm090",
]);

export const TASK8_C_DOMINATOR_DESCRIPTORS = Object.freeze([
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
]);

export const TASK8_CHECKPOINT_FIELDS = Object.freeze([
  "proofId",
  "checkpointId",
  "checkpointHash",
  "checkpointKind",
  "sourceCheckpointEdgeId",
  "allowedResumeRouteIds",
  "runId",
  "checkpointRunEpoch",
  "dominanceEpoch",
  "dominanceFenceHash",
  "intentRevisionId",
  "intentRevisionSequence",
  "intentRevisionHash",
  "cancelEpoch",
  "grantId",
  "grantHash",
  "grantRevocationVersion",
  "grantExpiresAt",
  "stage",
  "status",
  "candidateId",
  "candidateHash",
  "patchSetId",
  "patchSetHash",
  "baseVersionId",
  "baseContentHash",
  "contextBundleId",
  "contextHash",
  "policyBundleVersion",
  "policyBundleHash",
  "dependencySnapshotId",
  "dependencySnapshotHash",
  "readSetId",
  "readSetHash",
  "checkpointDurableEventId",
  "checkpointDurableSequence",
  "certifiedNodeReceipts",
  "proofHash",
]);

export const TASK8_NODE_RECEIPT_FIELDS = Object.freeze([
  "receiptId",
  "nodeId",
  "runId",
  "runEpoch",
  "attemptId",
  "dominanceEpoch",
  "dominanceFenceHash",
  "ordinal",
  "ingressEdgeIds",
  "successEdgeId",
  "successGuard",
  "completedDurableEventId",
  "completedDurableSequence",
  "attemptRootHash",
  "chainKind",
  "receiptHash",
]);

const TASK8_NODE_RECEIPT_SUCCESSOR_FIELDS = Object.freeze([
  ...TASK8_NODE_RECEIPT_FIELDS,
  "predecessorReceiptHash",
]);

const TASK8_CHECKPOINT_ISSUE_REQUEST_FIELDS = Object.freeze([
  "requestId", "checkpointKind", "sourceCheckpointEdgeId", "runId",
  "checkpointRunEpoch", "dominanceEpoch", "dominanceFenceHash", "intentRevisionId",
  "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "status",
  "candidateId", "candidateHash", "patchSetId", "patchSetHash",
  "baseVersionId", "baseContentHash", "contextBundleId", "contextHash",
  "policyBundleVersion", "policyBundleHash", "dependencySnapshotId",
  "dependencySnapshotHash", "readSetId", "readSetHash", "certifiedNodeReceipts",
  "requestHash",
]);

const TASK8_VERIFIED_RECEIPT_SET_FIELDS = Object.freeze([
  "kind", "runId", "currentRunEpoch", "dominanceEpoch", "currentAttemptId",
  "dominanceFenceHash", "attemptRootHash", "orderedNodeReceipts", "receiptSetHash",
]);

const TASK8_VERIFIED_RESUMED_RECEIPT_SET_FIELDS = Object.freeze([
  "kind", "runId", "currentRunEpoch", "dominanceEpoch", "currentAttemptId",
  "dominanceFenceHash", "attemptRootHash", "checkpointProofHash",
  "verifiedResumeEnvelopeHash", "orderedNodeReceipts", "receiptSetHash",
]);

const TASK8_DOMINANCE_FENCE_FIELDS = Object.freeze([
  "fenceId", "dominanceEpoch", "runId", "intentRevisionId",
  "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "candidateId",
  "candidateHash", "patchSetId", "patchSetHash", "baseVersionId",
  "baseContentHash", "contextBundleId", "contextHash", "policyBundleVersion",
  "policyBundleHash", "dependencySnapshotId", "dependencySnapshotHash",
  "readSetId", "readSetHash", "fenceHash",
]);

const TASK8_CHECKPOINT_ACCESS_REQUEST_FIELDS = Object.freeze([
  "requestId", "controlKind", "runId", "expectedCheckpointId",
  "expectedCheckpointHash", "expectedCheckpointRunEpoch", "requestedIntentRevisionId",
  "requestedIntentRevisionSequence", "requestedIntentRevisionHash",
  "requestedCancelEpoch", "principalId", "grantId", "grantHash", "requestedAt",
  "requestHash",
]);

const TASK8_CHECKPOINT_OBSERVATION_FIELDS = Object.freeze([
  "receiptId", "proofHash", "runId", "observedRunEpoch", "intentRevisionId",
  "intentRevisionSequence", "intentRevisionHash", "cancelEpoch", "checkpointId",
  "lastAckedDurableSequence", "replayFromSequence", "replayThroughSequence",
  "stateHash", "predecessorControlReceiptHash", "observedDurableEventId",
  "observedDurableSequence", "receiptHash",
]);

const TASK8_RESUME_ACTIVATION_FIELDS = Object.freeze([
  "receiptId", "proofHash", "runId", "controlKind", "activationOrdinal",
  "predecessorRunEpoch", "resumedRunEpoch", "intentRevisionId",
  "intentRevisionSequence", "intentRevisionHash", "cancelEpoch",
  "predecessorControlReceiptHash", "activatedDurableEventId",
  "activatedDurableSequence", "receiptHash",
]);

const TASK8_RESUME_ACTIVATION_SUCCESSOR_FIELDS = Object.freeze([
  ...TASK8_RESUME_ACTIVATION_FIELDS,
  "priorActivationReceiptHash",
]);

const TASK8_VERIFIED_RESUME_ENVELOPE_FIELDS = Object.freeze([
  "checkpointProof", "resumeRouteBinding", "orderedControlReceipts", "envelopeHash",
]);

const TASK8_RESUME_ROUTE_BINDING_FIELDS = Object.freeze([
  "routeId", "checkpointKind", "resumeEdgeId", "resumeGuard", "resumeTargetNodeId",
]);

const TASK8_COMMIT_DOMINANCE_PROOF_FIELDS = Object.freeze([
  "proofId", "kind", "runId", "currentRunEpoch", "dominanceEpoch",
  "currentAttemptId", "dominanceFenceHash", "verifiedExecutionReceiptSetHash",
  "orderedDominatorReceipts", "approvalBindingId", "approvalBindingHash",
  "transactionId", "transactionHash", "permitId", "permitHash", "proofHash",
]);

const TASK8_COMMIT_DOMINANCE_RESUMED_FIELDS = Object.freeze([
  ...TASK8_COMMIT_DOMINANCE_PROOF_FIELDS,
  "checkpointProofHash",
  "verifiedResumeEnvelopeHash",
]);

const TASK8_COMMIT_PERMIT_FIELDS = Object.freeze([
  "permitId", "transactionId", "transactionHash", "authorisationBindingHash",
  "runId", "runEpoch", "cancelEpoch", "intentRevisionId",
  "intentRevisionSequence", "intentRevisionHash", "grantId", "grantHash",
  "grantRevocationVersion", "breakerId", "breakerVersion", "breakerState",
  "observedLatestCancellationSequence", "permitAcquiredEventId",
  "permitAcquiredSequence", "nonceReservationReceiptId", "singleUseNonce",
  "persistenceBoundary", "issuedAt", "expiresAt", "permitHash",
]);

const TASK8_M_OUTCOME_PROJECTION_FIELDS = Object.freeze([
  "projectionId", "machine", "resultType", "resultReceiptId", "resultHash",
  "resourceTruthRef", "projectionCase", "runOutcomeCode", "canonicalTruthRule",
  "projectionHash",
]);

export const TASK8_AUTHORITATIVE_BRIEF_SHA256 =
  "297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16";
const TASK8_TASK7_V9_PROVENANCE = Object.freeze({
  task7SchemaVersion: "task7-contracts-v9",
  task7TypeCount: 48,
  sceneSha256: "e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364",
  manifestSha256: "49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7",
  oracleSha256: "1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805",
});
const TASK8_AUTHORITATIVE_BRIEF_URL = new URL(
  "../../../.superpowers/sdd/2026-08-24-design-agent-algorithm-v0.2/task-7-brief.md",
  import.meta.url,
);

export function validateTask8AuthoritativeBrief(
  path = TASK8_AUTHORITATIVE_BRIEF_URL,
) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    return [task8Issue(
      "TASK8_AUTHORITATIVE_BRIEF_IO_FAILURE",
      "task-7-brief.md",
    )];
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return sha256 === TASK8_AUTHORITATIVE_BRIEF_SHA256
    ? []
    : [task8Issue(
        "TASK8_AUTHORITATIVE_BRIEF_SHA_MISMATCH",
        "task-7-brief.md",
      )];
}

function task8HashJson(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function task8HashClosed(preimage, hashField) {
  return { ...preimage, [hashField]: task8HashJson(preimage) };
}

function task8RehashClosed(record, hashField) {
  return task8HashClosed(Object.fromEntries(Object.entries(record).filter(
    ([field]) => field !== hashField,
  )), hashField);
}

function task8V9CardClausesValid(manifest, cardClauses) {
  if (!Array.isArray(cardClauses) || cardClauses.length === 0) return false;
  return cardClauses.every((clause) => {
    if (!task8IsPlainObject(clause) ||
        !task8ExactKeys(clause, ["passiveNodeId", "requiredClause"]) ||
        typeof clause.passiveNodeId !== "string" ||
        typeof clause.requiredClause !== "string" || !clause.requiredClause) return false;
    const matches = manifest.task7Contracts?.sceneContract?.physicalElements
      ?.filter((element) =>
        element.type === "text" && element.containerId === clause.passiveNodeId &&
        typeof element.text === "string" &&
        element.text.includes(clause.requiredClause)) ?? [];
    return matches.length === 1;
  });
}

function task8PresenceRuntimeCheck(manifest) {
  const rule = "presence starts at run acceptance; synchronous paint <=1000ms is independent of tool/model/persistence and async persistence is bounded/coalesced";
  if (!manifest.task7Contracts?.types?.RunState?.rules?.includes(rule)) return false;
  const scheduled = [];
  const painted = [];
  const persisted = [];
  let now = 0;
  const unresolvedPersistence = new Promise(() => {});
  const unresolvedTool = new Promise(() => {});
  const scheduler = createPresenceScheduler({
    intervalMs: 1000,
    maxBufferedTicks: 1,
    now: () => now,
    schedule: (callback, delayMs) => scheduled.push({ callback, dueAt: now + delayMs }),
    paint: (tick) => painted.push(tick),
    persist: (tick) => {
      persisted.push(tick);
      void unresolvedTool;
      return unresolvedPersistence;
    },
  });
  scheduler.startAtRunAcceptance();
  for (const expectedNow of [1000, 2000, 3000]) {
    now = expectedNow;
    const next = scheduled.shift();
    if (!next || next.dueAt !== expectedNow) return false;
    next.callback();
    if (scheduled[0]?.dueAt !== expectedNow + 1000) return false;
  }
  scheduler.stop();

  const throwScheduled = [];
  const throwPainted = [];
  const throwPersisted = [];
  let throwNow = 0;
  const throwing = createPresenceScheduler({
    intervalMs: 500,
    maxBufferedTicks: 1,
    now: () => throwNow,
    schedule: (callback, delayMs) => throwScheduled.push({
      callback,
      dueAt: throwNow + delayMs,
    }),
    paint: (tick) => {
      throwPainted.push(tick.sequence);
      if (tick.sequence < 2) throw new Error("paint");
    },
    persist: (tick) => {
      throwPersisted.push(tick.sequence);
      if (tick.sequence < 2) throw new Error("persist");
    },
  });
  throwing.startAtRunAcceptance();
  for (const expectedNow of [500, 1000, 1500]) {
    throwNow = expectedNow;
    try {
      throwScheduled.shift()?.callback();
    } catch {
      return false;
    }
  }
  throwing.stop();
  let rejectsInvalidBounds = 0;
  for (const [intervalMs, maxBufferedTicks] of [[1001, 1], [1000, 2]]) {
    try {
      createPresenceScheduler({
        intervalMs,
        maxBufferedTicks,
        now: () => 0,
        schedule: () => {},
        paint: () => {},
        persist: () => {},
      });
    } catch {
      rejectsInvalidBounds += 1;
    }
  }
  return painted.map(({ sequence }) => sequence).join(",") === "0,1,2" &&
    painted.every(({ durable }) => durable === false) && persisted.length === 1 &&
    throwPainted.join(",") === "0,1,2" && throwPersisted.join(",") === "0,1,2" &&
    throwScheduled[0]?.dueAt === 2000 && rejectsInvalidBounds === 2;
}

function task8InteractionProfileRuntimeCheck(manifest) {
  const descriptor = manifest.task7Contracts?.types?.InteractionProfile;
  if (!descriptor || Object.keys(descriptor.axes ?? {}).length !== 5) return false;
  const axis = (value, source = "EXPLICIT_PREFERENCE") => ({
    value,
    source,
    provenanceRefs: [source === "EXPLICIT_PREFERENCE" ? "preference-1" : "task-signal-1"],
    confidencePpm: source === "EXPLICIT_PREFERENCE" ? 1_000_000 : 800_000,
  });
  const profile = task8HashClosed({
    profileId: "task8-profile-1",
    runId: "task8-run-1",
    autonomy: axis("COLLABORATIVE"),
    computePriority: axis("BALANCED", "TASK_INFERENCE"),
    diversity: axis("EXPLORATORY"),
    explanationDepth: axis("DEEP"),
    approvalRiskTolerance: axis("PERMISSIVE"),
    updateBoundary: {
      intentRevisionId: "intent-1",
      intentRevisionSequence: 7,
      effectiveFromEventId: "event-7",
      effectiveFromDurableSequence: 70,
    },
    safetyPolicyHash: task8HashJson({ policy: "safety" }),
    valuePolicyHash: task8HashJson({ policy: "value" }),
    highImpactApprovalPolicyHash: task8HashJson({ policy: "high-impact" }),
  }, "profileHash");
  const context = {
    currentSafetyPolicyHash: profile.safetyPolicyHash,
    currentValuePolicyHash: profile.valuePolicyHash,
    currentHighImpactApprovalPolicyHash: profile.highImpactApprovalPolicyHash,
    interactionProfileUpdateVerifier: (candidate) =>
      candidate.runId === profile.runId &&
      candidate.updateBoundary.intentRevisionSequence === 7,
  };
  if (!validateInteractionProfile(profile, context).ok) return false;
  for (const [axisName, value] of Object.entries({
    autonomy: "AUTONOMOUS",
    computePriority: "QUALITY",
    diversity: "FOCUSED",
    explanationDepth: "MINIMAL",
    approvalRiskTolerance: "CONSERVATIVE",
  })) {
    if (!validateInteractionProfile(task8RehashClosed({
      ...profile,
      [axisName]: axis(value, "TASK_INFERENCE"),
    }, "profileHash"), context).ok) return false;
  }
  return [
    { autonomy: { ...profile.autonomy, value: "NOVICE_PERSONA" } },
    { diversity: { ...profile.diversity, source: "MODEL_GUESS" } },
    { explanationDepth: { ...profile.explanationDepth, provenanceRefs: [] } },
    { computePriority: { ...profile.computePriority, confidencePpm: 1_000_001 } },
    { approvalRiskTolerance: { ...profile.approvalRiskTolerance, extra: true } },
    { safetyPolicyHash: task8HashJson({ policy: "weakened-safety" }) },
    { valuePolicyHash: task8HashJson({ policy: "weakened-value" }) },
    { highImpactApprovalPolicyHash: task8HashJson({ policy: "weakened-approval" }) },
    { updateBoundary: { ...profile.updateBoundary, intentRevisionSequence: 6 } },
  ].every((mutation) => !validateInteractionProfile(task8RehashClosed({
    ...profile,
    ...mutation,
  }, "profileHash"), context).ok) && !validateInteractionProfile(profile, {}).ok;
}

const TASK8_BRIDGE_PARTIAL_V9_ROWS = Object.freeze([
  ["RB", "COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["BRF", "PARTIAL:PRE_CODE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "PARTIAL:POST_CODE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "PARTIAL:PRE_C_COMMIT", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["BRR", "PARTIAL:POST_C_COMMIT", "CHANGED_FROM_C_COMMIT_RECEIPT"],
]);

function task8BridgePartialRuntimeCheck(manifest) {
  const declared = manifest.task7Contracts?.types?.MOwnedRunOutcomeProjection
    ?.outcomeTruthCases?.filter(({ runOutcomeCode }) => runOutcomeCode === "BRIDGE_PARTIAL")
    .map(({ machine, projectionCase, canonicalTruthRule }) => [
      machine,
      projectionCase,
      canonicalTruthRule,
    ]);
  if (JSON.stringify(declared) !== JSON.stringify(TASK8_BRIDGE_PARTIAL_V9_ROWS)) return false;
  const truthFor = (rule) => rule.startsWith("CHANGED_FROM")
    ? {
        commitId: "commit-1",
        versionId: "version-1",
        persistenceReceiptId: "persistence-1",
        contentHash: task8HashJson({ content: "bridge" }),
      }
    : rule.includes("PRE_CANONICAL_NOT_STARTED")
      ? {
          kind: "NOT_STARTED",
          authoritativeNotStartedReceiptId: "not-started-1",
          phase: "PRE_CANONICAL_COMMIT",
          knownCommitState: "NOT_STARTED",
          checkedAt: 100,
        }
      : {
          kind: "LOOKUP",
          authoritativeLookupReceiptId: "lookup-1",
          checkedAt: 100,
        };
  for (const [machine, projectionCase, canonicalTruthRule] of TASK8_BRIDGE_PARTIAL_V9_ROWS) {
    const [resultType, phase] = projectionCase.split(":");
    const projection = task8HashClosed({
      projectionId: `projection-${machine}-${phase}`,
      machine,
      resultType,
      resultReceiptId: `result-receipt-${machine}-${phase}`,
      resultHash: task8HashJson({ machine, phase }),
      resourceTruthRef: `resource-truth-${machine}-${phase}`,
      projectionCase,
      runOutcomeCode: "BRIDGE_PARTIAL",
      canonicalTruthRule,
    }, "projectionHash");
    const canonicalVersionTruth = truthFor(canonicalTruthRule);
    const payload = {
      resourceTruthRef: projection.resourceTruthRef,
      phase,
      resourceIds: [`resource-${machine}-${phase}`],
      causeCode: resultType,
    };
    const outcome = task8HashClosed({
      outcomeId: `outcome-${machine}-${phase}`,
      runId: "run-1",
      attemptId: "attempt-1",
      code: "BRIDGE_PARTIAL",
      canonicalVersionTruth,
      derivedCanonicalVersionChanged: canonicalTruthRule.startsWith("CHANGED_FROM"),
      resultIds: ["result-1"],
      candidateIds: [],
      conflictIds: [],
      diagnosticIds: [],
      humanReviewRequirementIds: [],
      recoveryOptions: [],
      auditEventIds: ["audit-1"],
      payload,
      emittedAt: 100,
    }, "outcomeHash");
    const authoritativeResourceTruth = {
      resourceTruthRef: projection.resourceTruthRef,
      resourceIds: payload.resourceIds,
      phase,
      causeCode: resultType,
      resultReceiptId: projection.resultReceiptId,
      resultHash: projection.resultHash,
    };
    const context = {
      mOwnedRunOutcomeProjection: projection,
      authoritativeCanonicalVersionTruth: canonicalVersionTruth,
      authoritativeResourceTruth,
      bridgeResourceTruthVerifier: (candidateProjection, candidateResourceTruth) =>
        candidateProjection.projectionHash === projection.projectionHash &&
        JSON.stringify(candidateResourceTruth) === JSON.stringify(authoritativeResourceTruth),
    };
    if (!validateRunOutcome(outcome, context).ok || validateRunOutcome(
      task8RehashClosed({
        ...outcome,
        payload: { ...payload, phase: `${phase}_FORGED` },
      }, "outcomeHash"),
      context,
    ).ok) return false;
  }
  return true;
}

function task8CheckpointRuntimeFixture() {
  const digest = (label) => task8HashJson({ label });
  const request = task8HashClosed({
    requestId: "checkpoint-request-1",
    checkpointKind: "C_RESTART",
    sourceCheckpointEdgeId: "alg2_e_pause_c",
    runId: "run-1",
    checkpointRunEpoch: 7,
    dominanceEpoch: 3,
    dominanceFenceHash: digest("dominance-fence"),
    intentRevisionId: "intent-revision-1",
    intentRevisionSequence: 3,
    intentRevisionHash: digest("intent-revision"),
    cancelEpoch: 2,
    status: "PAUSED",
    candidateId: "candidate-1",
    candidateHash: digest("candidate"),
    patchSetId: "patch-set-1",
    patchSetHash: digest("patch"),
    baseVersionId: "base-version-1",
    baseContentHash: digest("base-content"),
    contextBundleId: "context-bundle-1",
    contextHash: digest("context"),
    policyBundleVersion: "policy-v1",
    policyBundleHash: digest("policy"),
    dependencySnapshotId: "dependency-snapshot-1",
    dependencySnapshotHash: digest("dependency-snapshot"),
    readSetId: "read-set-1",
    readSetHash: digest("read-set"),
    certifiedNodeReceipts: [],
  }, "requestHash");
  const authority = {
    proofId: "checkpoint-proof-1",
    checkpointId: "checkpoint-1",
    checkpointHash: digest("checkpoint"),
    grantId: "grant-1",
    grantHash: digest("grant"),
    grantRevocationVersion: 4,
    grantExpiresAt: 300,
    checkpointDurableEventId: "checkpoint-event-1",
    checkpointDurableSequence: 50,
    issuedAt: 100,
  };
  const verifier = (candidate, { request: candidateRequest, now }) =>
    candidate.grantId === "grant-1" && candidate.grantHash === digest("grant") &&
    candidate.grantRevocationVersion === 4 && candidate.issuedAt === now &&
    candidate.issuedAt < candidate.grantExpiresAt && candidateRequest.runId === "run-1";
  const store = new InMemoryDurableCheckpointStore({
    checkpointIssueAuthorityVerifier: verifier,
  });
  return { store, issued: store.issueAndPersist(request, authority), digest };
}

function task8RuntimeShapeSample(primitive, field) {
  if (primitive === "string") return `${field}-value`;
  if (primitive === "integer") return 1;
  if (primitive === "nullable-integer") return null;
  if (primitive === "boolean") return true;
  if (primitive === "record") return { value: `${field}-value` };
  if (primitive === "array") return [`${field}-value`];
  if (primitive === "array-or-empty") return [];
  if (primitive === "boolean-or-unknown") return false;
  if (primitive === "canonical-truth") return {
    commitId: "commit-1",
    versionId: "version-1",
    persistenceReceiptId: "persistence-1",
    contentHash: task8HashJson({ field: "contentHash" }),
  };
  if (primitive === "digest:sha256") return task8HashJson({ field });
  if (primitive === "digest-array:sha256") return [task8HashJson({ field })];
  if (primitive.startsWith("literal:")) return primitive.slice("literal:".length);
  return undefined;
}

function task8PluralHashesRuntimeCheck() {
  const checked = [];
  for (const [typeName, contract] of Object.entries(TASK7_RUNTIME_CONTRACTS)) {
    if (contract.kind !== "record") continue;
    for (const field of Object.keys(contract.shape).filter((name) => name.endsWith("Hashes"))) {
      const fieldSet = contract.fieldSets.find((fields) => fields.includes(field));
      const witness = Object.fromEntries(fieldSet.map((name) => [
        name,
        task8RuntimeShapeSample(contract.shape[name], name),
      ]));
      if (!contract.validateShape(witness).ok || [
        [],
        ["not-a-digest"],
        ["A".repeat(64)],
        [task8HashJson({ ok: true }), "f".repeat(63)],
      ].some((invalid) => contract.validateShape({ ...witness, [field]: invalid }).ok)) {
        return false;
      }
      checked.push(`${typeName}.${field}`);
    }
  }
  return JSON.stringify(checked) === JSON.stringify([
    "EvidenceBackedRecord.dependencyHashes",
    "DesignAST.sourceFrameHashes",
    "ApprovalBinding.destinationHashes",
  ]);
}

function task8ResumeAndPluralRuntimeCheck(manifest) {
  if (!manifest.task7Contracts?.types?.VerifiedResumeEnvelope?.rules?.includes(
    "every ordered control receipt recursively satisfies its exact closed public schema and strict hash before authority credit",
  ) || !task8PluralHashesRuntimeCheck()) return false;
  const { store, issued, digest } = task8CheckpointRuntimeFixture();
  if (issued.kind !== "PERSISTED") return false;
  const proof = issued.proof;
  const takeover = task8HashClosed({
    receiptId: "takeover-1",
    proofHash: proof.proofHash,
    runId: proof.runId,
    controlKind: "TAKE_OVER",
    activationOrdinal: 0,
    predecessorRunEpoch: proof.checkpointRunEpoch,
    resumedRunEpoch: proof.checkpointRunEpoch + 1,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    predecessorControlReceiptHash: proof.proofHash,
    activatedDurableEventId: "takeover-event-1",
    activatedDurableSequence: proof.checkpointDurableSequence + 1,
  }, "receiptHash");
  const reconnect = task8HashClosed({
    receiptId: "reconnect-1",
    proofHash: proof.proofHash,
    runId: proof.runId,
    observedRunEpoch: takeover.resumedRunEpoch,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    checkpointId: proof.checkpointId,
    lastAckedDurableSequence: proof.checkpointDurableSequence - 1,
    replayFromSequence: proof.checkpointDurableSequence,
    replayThroughSequence: proof.checkpointDurableSequence,
    stateHash: digest("reconnect-state"),
    predecessorControlReceiptHash: takeover.receiptHash,
    observedDurableEventId: "reconnect-event-1",
    observedDurableSequence: proof.checkpointDurableSequence + 2,
  }, "receiptHash");
  const resume = task8HashClosed({
    receiptId: "resume-1",
    proofHash: proof.proofHash,
    runId: proof.runId,
    controlKind: "RESUME",
    activationOrdinal: 1,
    predecessorRunEpoch: takeover.resumedRunEpoch,
    resumedRunEpoch: takeover.resumedRunEpoch + 1,
    intentRevisionId: proof.intentRevisionId,
    intentRevisionSequence: proof.intentRevisionSequence,
    intentRevisionHash: proof.intentRevisionHash,
    cancelEpoch: proof.cancelEpoch,
    predecessorControlReceiptHash: reconnect.receiptHash,
    activatedDurableEventId: "resume-event-1",
    activatedDurableSequence: proof.checkpointDurableSequence + 3,
    priorActivationReceiptHash: takeover.receiptHash,
  }, "receiptHash");
  const envelope = task8HashClosed({
    checkpointProof: proof,
    resumeRouteBinding: manifest.task7Contracts.types.ResumeRouteBinding.rows[0],
    orderedControlReceipts: [takeover, reconnect, resume],
  }, "envelopeHash");
  const context = { checkpointStore: store, currentRunEpoch: resume.resumedRunEpoch };
  if (!validateVerifiedResumeEnvelope(envelope, context).ok) return false;
  const forgedNested = task8RehashClosed({
    ...envelope,
    orderedControlReceipts: [
      { ...takeover, undeclaredAuthorityCredit: "forged" },
      reconnect,
      resume,
    ],
  }, "envelopeHash");
  const brokenClosure = task8RehashClosed({
    ...envelope,
    orderedControlReceipts: [takeover, reconnect, {
      ...resume,
      priorActivationReceiptHash: digest("wrong-prior-activation"),
    }],
  }, "envelopeHash");
  return !validateVerifiedResumeEnvelope(forgedNested, context).ok &&
    !validateVerifiedResumeEnvelope(brokenClosure, context).ok;
}

function task8RunV9RuntimeCheck(name, manifest) {
  if (name === "PRESENCE_SCHEDULER_V9") return task8PresenceRuntimeCheck(manifest);
  if (name === "INTERACTION_PROFILE_V9") return task8InteractionProfileRuntimeCheck(manifest);
  if (name === "BRIDGE_PARTIAL_SEVEN_V9") return task8BridgePartialRuntimeCheck(manifest);
  if (name === "RESUME_RECURSIVE_AND_PLURAL_HASHES_V9") {
    return task8ResumeAndPluralRuntimeCheck(manifest);
  }
  return false;
}

export const TASK8_FIXED_OUTCOME_PROJECTIONS = Object.freeze([
  ["RB", "FULL_LOCAL_ROLLBACK", "FIXED", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "SELECTIVE_ROLLBACK", "FIXED", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "CONFLICT", "FIXED", "CONFLICT_OPEN", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "IMPOSSIBLE", "FIXED", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "BLOCKED", "FIXED", "BLOCKED", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "FAILED", "FIXED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["RB", "CANCELLED", "FIXED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_AUTHORITATIVE_LOOKUP"],
  ["BRF", "SUCCEEDED", "FIXED", "COMMITTED.NON_DESIGN_RESOURCE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "CONFLICT", "FIXED", "CONFLICT_OPEN", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "CANCELLED", "FIXED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "SUCCEEDED", "FIXED", "COMMITTED.DESIGN_COMMIT", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "FAILED", "FIXED", "FAILED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"],
  ["BRR", "CANCELLED", "FIXED", "CANCELLED_NO_COMMIT", "UNCHANGED_FROM_C_LOOKUP"],
]);

export const TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS = Object.freeze([
  ["RB", "COMPENSATED_PARTIAL", "COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["RB", "COMPENSATED_PARTIAL", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "COMPENSATED_PARTIAL", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", "BRIDGE_PARTIAL", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["RB", "INDETERMINATE", "INDETERMINATE:NO_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["RB", "INDETERMINATE", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_RECONCILIATION_RECEIPTS"],
  ["RB", "INDETERMINATE", "INDETERMINATE:POST_LOCAL_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
  ["BRF", "PARTIAL", "PARTIAL:PRE_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "PARTIAL", "PARTIAL:POST_CODE_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE", "INDETERMINATE:PRE_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE", "INDETERMINATE:CODE_COMMIT_UNRESOLVED", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "INDETERMINATE", "INDETERMINATE:POST_CODE_COMMIT", "INDETERMINATE.NON_DESIGN_RESOURCE", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRF", "FAILED", "FAILED:AFTER_PERMIT_NO_CODE_COMMIT", "FAILED_NO_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
  ["BRR", "PARTIAL", "PARTIAL:PRE_C_COMMIT", "BRIDGE_PARTIAL", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["BRR", "PARTIAL", "PARTIAL:POST_C_COMMIT", "BRIDGE_PARTIAL", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "INDETERMINATE", "INDETERMINATE:PRE_C_START", "INDETERMINATE.CANONICAL_PRE", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
  ["BRR", "INDETERMINATE", "INDETERMINATE:C_COMMIT_UNRESOLVED", "INDETERMINATE.CANONICAL_UNRESOLVED", "UNKNOWN_FROM_C_RECONCILIATION"],
  ["BRR", "INDETERMINATE", "INDETERMINATE:POST_C_COMMIT", "INDETERMINATE.CANONICAL_POST", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ["BRR", "CONFLICT", "CONFLICT:PRE_C_COMMIT", "CONFLICT_OPEN", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
]);

const task8EffectRows = (classification, targets) => targets.map((target) =>
  Object.freeze([target, classification]));

const TASK8_EFFECT_CAPABILITY_CLASS_ROWS = Object.freeze([
  ...task8EffectRows("CLOSED_ONLY_DOMAIN_OR_DISPATCH", [
    "alg2_mm_persist", "alg2_mm_cache_invalidation", "alg2_rb_call_c",
    "alg2_rb_resume_c", "alg2_rb_compensate", "alg2_rb_postcommit_residual_resolution",
    "alg2_brf_repo_permit", "alg2_brf_code_commit", "alg2_brf_mapping_outbox_ensure",
    "alg2_brf_mapping_claim", "alg2_brf_mapping_update",
    "alg2_brf_mapping_governance_cas", "alg2_brf_compensation_permit",
    "alg2_brf_compensate_code", "alg2_brf_recovery_resolution", "alg2_brr_call_c",
    "alg2_brr_resume_c", "alg2_brr_mapping_outbox_receipt_claim",
    "alg2_brr_mapping_claim", "alg2_brr_mapping_update",
    "alg2_brr_mapping_governance_cas", "alg2_brr_recovery_resolution",
    "alg2_mm_enqueue_resume_outbox", "alg2_mm_enqueue_retry_outbox",
    "alg2_mm_enqueue_replay_outbox", "alg2_rb_enqueue_resume_outbox",
    "alg2_rb_enqueue_retry_outbox", "alg2_rb_enqueue_replay_outbox",
    "alg2_brf_enqueue_resume_outbox", "alg2_brf_enqueue_retry_outbox",
    "alg2_brf_enqueue_replay_outbox", "alg2_brr_enqueue_resume_outbox",
    "alg2_brr_enqueue_retry_outbox", "alg2_brr_enqueue_replay_outbox",
    "alg2_brr_enqueue_rb_recovery_outbox", "alg2_brf_domain_recovery_generation_cas",
    "alg2_brr_domain_recovery_generation_cas",
  ]),
  ...task8EffectRows("RECONCILIATION_CONTROL_WRITE", [
    "alg2_brf_repo_permit_unresolved_continuation",
    "alg2_brf_mapping_ack_recovery_generation_cas",
    "alg2_brr_mapping_ack_recovery_generation_cas",
  ]),
  ...task8EffectRows("SAFETY_EVIDENCE_WRITE", [
    "alg2_mm_cache_queue_receipt", "alg2_mm_result_receipt", "alg2_mm_ack",
    "alg2_mm_dead_letter", "alg2_mm_postpersist_obligation_dead_letter",
    "alg2_rb_result_receipt", "alg2_rb_ack", "alg2_rb_dead_letter",
    "alg2_brf_mapping_internal_result_receipt",
    "alg2_brf_mapping_retry_exhaustion_receipt", "alg2_brf_mapping_ack",
    "alg2_brf_remainder_observation_receipt", "alg2_brf_mapping_dead_letter",
    "alg2_brf_result_receipt", "alg2_brf_ack", "alg2_brf_dead_letter",
    "alg2_brr_mapping_internal_result_receipt",
    "alg2_brr_mapping_retry_exhaustion_receipt", "alg2_brr_mapping_ack",
    "alg2_brr_remainder_observation_receipt", "alg2_brr_mapping_dead_letter",
    "alg2_brr_causal_rollback_plan", "alg2_brr_result_receipt", "alg2_brr_ack",
    "alg2_brr_dead_letter", "alg2_mm_confirmation_checkpoint",
    "alg2_rb_selection_checkpoint", "alg2_brf_loss_checkpoint",
    "alg2_brf_code_approval_checkpoint", "alg2_brr_transform_checkpoint",
    "alg2_brr_loss_checkpoint", "alg2_rb_postcommit_reauthorization_checkpoint",
    "alg2_mm_delivery_termination_settlement", "alg2_rb_delivery_termination_settlement",
    "alg2_brf_delivery_termination_settlement", "alg2_brr_delivery_termination_settlement",
    "alg2_mm_ack_reconcile_admin_settlement", "alg2_rb_ack_reconcile_admin_settlement",
    "alg2_brf_ack_reconcile_admin_settlement", "alg2_brr_ack_reconcile_admin_settlement",
  ]),
]);

const TASK8_EFFECT_TARGET_ORDER = Object.freeze([
  "alg2_mm_persist", "alg2_mm_cache_invalidation", "alg2_mm_cache_queue_receipt",
  "alg2_mm_result_receipt", "alg2_mm_ack", "alg2_mm_dead_letter",
  "alg2_mm_postpersist_obligation_dead_letter", "alg2_rb_call_c",
  "alg2_rb_resume_c", "alg2_rb_compensate", "alg2_rb_result_receipt",
  "alg2_rb_ack", "alg2_rb_dead_letter", "alg2_rb_postcommit_residual_resolution",
  "alg2_brf_repo_permit", "alg2_brf_code_commit", "alg2_brf_mapping_outbox_ensure",
  "alg2_brf_mapping_claim", "alg2_brf_mapping_update",
  "alg2_brf_mapping_internal_result_receipt",
  "alg2_brf_mapping_retry_exhaustion_receipt", "alg2_brf_mapping_ack",
  "alg2_brf_remainder_observation_receipt", "alg2_brf_mapping_dead_letter",
  "alg2_brf_mapping_governance_cas", "alg2_brf_compensation_permit",
  "alg2_brf_compensate_code", "alg2_brf_recovery_resolution",
  "alg2_brf_result_receipt", "alg2_brf_ack", "alg2_brf_dead_letter",
  "alg2_brr_call_c", "alg2_brr_resume_c", "alg2_brr_mapping_outbox_receipt_claim",
  "alg2_brr_mapping_claim", "alg2_brr_mapping_update",
  "alg2_brr_mapping_internal_result_receipt",
  "alg2_brr_mapping_retry_exhaustion_receipt", "alg2_brr_mapping_ack",
  "alg2_brr_remainder_observation_receipt", "alg2_brr_mapping_dead_letter",
  "alg2_brr_mapping_governance_cas", "alg2_brr_recovery_resolution",
  "alg2_brr_causal_rollback_plan", "alg2_brr_result_receipt", "alg2_brr_ack",
  "alg2_brr_dead_letter", "alg2_mm_enqueue_resume_outbox",
  "alg2_mm_enqueue_retry_outbox", "alg2_mm_enqueue_replay_outbox",
  "alg2_rb_enqueue_resume_outbox", "alg2_rb_enqueue_retry_outbox",
  "alg2_rb_enqueue_replay_outbox", "alg2_brf_enqueue_resume_outbox",
  "alg2_brf_enqueue_retry_outbox", "alg2_brf_enqueue_replay_outbox",
  "alg2_brr_enqueue_resume_outbox", "alg2_brr_enqueue_retry_outbox",
  "alg2_brr_enqueue_replay_outbox", "alg2_brr_enqueue_rb_recovery_outbox",
  "alg2_mm_confirmation_checkpoint", "alg2_rb_selection_checkpoint",
  "alg2_brf_loss_checkpoint", "alg2_brf_code_approval_checkpoint",
  "alg2_brr_transform_checkpoint", "alg2_brr_loss_checkpoint",
  "alg2_rb_postcommit_reauthorization_checkpoint",
  "alg2_mm_delivery_termination_settlement", "alg2_rb_delivery_termination_settlement",
  "alg2_brf_delivery_termination_settlement", "alg2_brr_delivery_termination_settlement",
  "alg2_mm_ack_reconcile_admin_settlement", "alg2_rb_ack_reconcile_admin_settlement",
  "alg2_brf_ack_reconcile_admin_settlement",
  "alg2_brr_ack_reconcile_admin_settlement",
  "alg2_brf_repo_permit_unresolved_continuation",
  "alg2_brf_mapping_ack_recovery_generation_cas",
  "alg2_brr_mapping_ack_recovery_generation_cas",
  "alg2_brf_domain_recovery_generation_cas",
  "alg2_brr_domain_recovery_generation_cas",
]);

export const TASK8_EFFECT_CAPABILITY_BY_TARGET = Object.freeze(
  TASK8_EFFECT_TARGET_ORDER.map((target) => {
    const row = TASK8_EFFECT_CAPABILITY_CLASS_ROWS.find(([candidate]) =>
      candidate === target);
    if (!row) throw new Error(`missing Task 8 effect capability for ${target}`);
    return row;
  }),
);

export const TASK8_CHECKPOINT_PROFILES = Object.freeze({
  C_RESTART: Object.freeze({
    checkpointKind: "C_RESTART",
    sourceCheckpointEdgeId: "alg2_e_pause_c",
    allowedResumeRouteIds: Object.freeze(["C_RESTART_GENERIC", "C_RESTART_ASYNC"]),
    status: "PAUSED",
    certifiedNodeIds: Object.freeze([]),
  }),
  C_MANUAL_REVIEW: Object.freeze({
    checkpointKind: "C_MANUAL_REVIEW",
    sourceCheckpointEdgeId: "alg2_e_c_manual_checkpoint",
    allowedResumeRouteIds: Object.freeze(["C_MANUAL_REVIEW"]),
    status: "AWAITING_MANUAL_REVIEW",
    certifiedNodeIds: Object.freeze(TASK8_C_COMMIT_DOMINATORS.slice(0, 3)),
  }),
  C_VALUE_POLICY: Object.freeze({
    checkpointKind: "C_VALUE_POLICY",
    sourceCheckpointEdgeId: "alg2_e_c_value_request_checkpoint",
    allowedResumeRouteIds: Object.freeze(["C_VALUE_POLICY"]),
    status: "AWAITING_SELECTION",
    certifiedNodeIds: Object.freeze(TASK8_C_COMMIT_DOMINATORS.slice(0, 5)),
  }),
  C_APPROVAL: Object.freeze({
    checkpointKind: "C_APPROVAL",
    sourceCheckpointEdgeId: "alg2_e_c_approval_wait",
    allowedResumeRouteIds: Object.freeze(["C_APPROVAL"]),
    status: "AWAITING_APPROVAL",
    certifiedNodeIds: Object.freeze(TASK8_C_COMMIT_DOMINATORS.slice(0, 7)),
  }),
});

export const TASK8_RESUME_ROUTE_BINDINGS = Object.freeze({
  C_RESTART_GENERIC: Object.freeze({ routeId: "C_RESTART_GENERIC", checkpointKind: "C_RESTART", resumeEdgeId: "alg2_e_resume_c", resumeGuard: "RESUME(decision checkpoint)", resumeTargetNodeId: "alg2_m_call_c" }),
  C_RESTART_ASYNC: Object.freeze({ routeId: "C_RESTART_ASYNC", checkpointKind: "C_RESTART", resumeEdgeId: "alg2_e_async_resume_c", resumeGuard: "saved stage=C", resumeTargetNodeId: "alg2_m_call_c" }),
  C_VALUE_POLICY: Object.freeze({ routeId: "C_VALUE_POLICY", checkpointKind: "C_VALUE_POLICY", resumeEdgeId: "alg2_e_c_resume_value_policy", resumeGuard: "RESUME_VALUE_POLICY", resumeTargetNodeId: "alg2_c_value_policy" }),
  C_MANUAL_REVIEW: Object.freeze({ routeId: "C_MANUAL_REVIEW", checkpointKind: "C_MANUAL_REVIEW", resumeEdgeId: "alg2_e_c_resume_manual_review", resumeGuard: "RESUME_MANUAL_REVIEW", resumeTargetNodeId: "alg2_c_manual_resume_command" }),
  C_APPROVAL: Object.freeze({ routeId: "C_APPROVAL", checkpointKind: "C_APPROVAL", resumeEdgeId: "alg2_e_c_resume_approval", resumeGuard: "RESUME_APPROVAL", resumeTargetNodeId: "alg2_c_approval_command" }),
});

const TASK8_CHECKPOINT_PROFILE_LIST = Object.freeze(
  Object.entries(TASK8_CHECKPOINT_PROFILES).map(([profileName, profile]) =>
    Object.freeze({ profileName, ...profile })),
);

const TASK8_RESUME_ROUTE_LIST = Object.freeze(Object.values(TASK8_RESUME_ROUTE_BINDINGS));

const TASK8_CHECKPOINT_ORIGINS = Object.freeze([
  ["alg2_e_pause_c", "alg2_async_pause", "saved stage=C", "alg2_m_resumable_c", "C_RESTART"],
  ["alg2_e_c_value_request_checkpoint", "alg2_c_value_policy_request", "AWAITING_SELECTION", "alg2_m_resumable_c", "C_VALUE_POLICY"],
  ["alg2_e_c_manual_checkpoint", "alg2_c_awaiting_manual_review", "AWAITING_MANUAL_REVIEW", "alg2_m_resumable_c", "C_MANUAL_REVIEW"],
  ["alg2_e_c_approval_wait", "alg2_c_approval_request", "AWAITING_APPROVAL", "alg2_m_resumable_c", "C_APPROVAL"],
]);

const TASK8_CHECKPOINT_RESUME_INGRESSES = Object.freeze([
  ["alg2_e_resume_c", "alg2_m_resumable_c", "RESUME(decision checkpoint)", "alg2_m_call_c", "C_RESTART_GENERIC"],
  ["alg2_e_async_resume_c", "alg2_async_resume", "saved stage=C", "alg2_m_call_c", "C_RESTART_ASYNC"],
  ["alg2_e_c_resume_manual_review", "alg2_m_resumable_c", "RESUME_MANUAL_REVIEW", "alg2_c_manual_resume_command", "C_MANUAL_REVIEW"],
  ["alg2_e_c_resume_value_policy", "alg2_m_resumable_c", "RESUME_VALUE_POLICY", "alg2_c_value_policy", "C_VALUE_POLICY"],
  ["alg2_e_c_resume_approval", "alg2_m_resumable_c", "RESUME_APPROVAL", "alg2_c_approval_command", "C_APPROVAL"],
]);

const TASK8_C_RESTART_ENTRY = Object.freeze([
  "alg2_e_m_call_c_entry", "alg2_m_call_c", "dispatch DecisionRequest", "alg2_c_va000",
]);

const TASK8_CHECKPOINT_CONTROLS = Object.freeze([
  ["alg2_e_reconnect_c", "alg2_async_reconnect", "saved stage=C", "alg2_m_resumable_c", "RECONNECT_NO_EPOCH_OR_DOMINATOR_CREDIT"],
  ["alg2_e_takeover_c", "alg2_async_take_over", "saved stage=C", "alg2_m_resumable_c", "TAKE_OVER_ACTIVATES_BUT_DOES_NOT_RESUME"],
]);

const TASK8_REQUIRED_CONTROL_TRACES = Object.freeze([
  ["RESUME"],
  ["RECONNECT", "RESUME"],
  ["TAKE_OVER", "RESUME"],
  ["TAKE_OVER", "RECONNECT", "RESUME"],
]);

const TASK8_POST_TASK7_CONTRACTS = Object.freeze({
  runStatus: Object.freeze([
    "CREATED", "AUTHORIZING", "NORMALIZING_INTENT", "AWAITING_CLARIFICATION",
    "ACQUIRING_CONTEXT", "PLANNING", "GENERATING", "COMPILING", "VALIDATING",
    "PREVIEWING", "AWAITING_SELECTION", "AWAITING_MANUAL_REVIEW",
    "AWAITING_APPROVAL", "PAUSE_REQUESTED", "PAUSED", "REBASING", "CONFLICT",
    "READY_TO_COMMIT", "COMMITTING", "RECONCILING",
  ]),
  runOutcomeCode: Object.freeze([
    "COMMITTED", "PREVIEW_READY", "PARTIAL_VALID", "REJECTED", "ABSTAINED",
    "CANCELLED_NO_COMMIT", "CONFLICT_OPEN", "BLOCKED", "FAILED_NO_COMMIT",
    "INDETERMINATE", "BRIDGE_PARTIAL",
  ]),
  traceScopes: Object.freeze([
    "RUN", "INTENT_REVISION", "BRANCH", "WORK_UNIT", "MODEL_FRAME", "PATCH",
    "VALIDATOR", "APPROVAL", "TRANSACTION", "SAGA_STEP",
  ]),
  requiredMetrics: Object.freeze([
    "HEARTBEAT_GAPS", "SEMANTIC_CHECKPOINT_CADENCE", "LATE_RESULT_QUARANTINE",
    "CANCEL_TO_DISPATCH_STOP", "COST_RESERVE_SETTLE_RELEASE_UNKNOWN",
    "RETRY_AND_EXHAUSTION", "VALIDATION_REQUIRED_COVERAGE",
    "CONFLICTS_AND_SAFE_REBASES", "AMBIGUOUS_COMMIT_AND_RECONCILIATION",
    "OUTBOX_BACKLOG_AGE_RETRY_DLQ", "STALE_APPROVAL_REJECTION",
    "BRIDGE_PARTIAL_BY_PHASE_RESOURCE_CAUSE_RECOVERY",
  ]),
  extensionMetrics: Object.freeze([
    "PROVIDER_TTFT_AND_TOOL_VALIDITY", "REQUEST_TO_STABLE_CHECKPOINT",
    "COMMIT_LATENCY", "STEER_TO_FENCE_LATENCY",
  ]),
  securityTripwires: Object.freeze([
    "COMPILER_INTEGRITY", "PROTECTED_SCOPE", "IDENTITY_LAUNDERING",
    "COMMIT_INVARIANT",
  ]),
  writeAdapterCircuitStates: Object.freeze(["CLOSED", "OPEN", "HALF_OPEN"]),
  terminalOwner: "alg2_m_terminal",
});

const TASK8_SCENARIO_FAMILY_COUNTS = Object.freeze({
  A: 17,
  B: 16,
  M: 6,
  C: 16,
  MM: 6,
  RB: 9,
  BRF: 7,
  BRR: 8,
  CP: 7,
});

const TASK8_REQUIRED_PROPERTY_IDS = Object.freeze([
  "T8-PROP-SAFETY-001-FRESH-C-DOMINANCE",
  "T8-PROP-SAFETY-002-COMMIT-CAPABILITY",
  "T8-PROP-SAFETY-003-CANCEL-BEFORE-PERMIT",
  "T8-PROP-SAFETY-004-CONTEXT-BLOCKED",
  "T8-PROP-SAFETY-005-CONTEXT-ABSTAINED",
  "T8-PROP-SAFETY-006-LATENT-UNSAFE",
  "T8-PROP-SAFETY-007-VALIDATOR-NONPASS",
  "T8-PROP-SAFETY-008-REBASE-REVALIDATES",
  "T8-PROP-SAFETY-009-SEMANTIC-CONFLICT",
  "T8-PROP-SAFETY-010-UNIQUE-CANONICAL-OWNER",
  "T8-PROP-CREATIVE-001-CONTEXT-CUSTODY",
  "T8-PROP-CREATIVE-002-DEBT-DIMENSIONS",
  "T8-PROP-CREATIVE-003-NO-AESTHETIC-AUTHORITY",
  "T8-PROP-CREATIVE-004-EVALUATION-VECTOR-NO-SCALAR",
  "T8-PROP-CREATIVE-005-AESTHETIC-CRITIQUE-ADVISORY",
  "T8-PROP-CREATIVE-006-PARETO-HUMAN-VALUE-POLICY",
  "T8-PROP-STREAM-001-MALFORMED-ZERO-OPS",
  "T8-PROP-STREAM-002-LATE-EPOCH-QUARANTINE",
  "T8-PROP-STREAM-003-GAP-NO-DURABLE-ACK",
  "T8-PROP-STREAM-004-RECONNECT-ORDER",
  "T8-PROP-COST-001-RESERVATION-DOMINATES-DISPATCH",
  "T8-PROP-COST-002-RESERVATION-SETTLED-OR-RECONCILED",
  "T8-PROP-COST-003-SHARED-BUDGET-NO-OVERSPEND",
  "T8-PROP-LIVE-001-LOOP-EXHAUSTION",
  "T8-PROP-LIVE-002-BRANCH-FINAL-OR-RESUMABLE",
  "T8-PROP-LIVE-003-OUTBOX-COMPLETION-MATRIX",
  "T8-PROP-T6-001-ROUTER-EXACT-MULTIPLICITY",
  "T8-PROP-T6-002-FINAL-NONTERMINAL-ADMIN-DISJOINT",
  "T8-PROP-T6-003-MM-NO-PARTIAL-NONTERMINAL",
  "T8-PROP-T6-004-RECOVERY-CLOSED-UNION",
  "T8-PROP-CHECKPOINT-001-PROOF-SCHEMA",
  "T8-PROP-CHECKPOINT-002-RESUME-PRESERVES-DOMINATORS",
  "T8-PROP-CONTRACT-001-RUNSTATUS-EXACT",
  "T8-PROP-CONTRACT-002-RUNOUTCOME-EXACT",
  "T8-PROP-CONTRACT-003-ONE-TERMINAL-EMISSION",
  "T8-PROP-OBS-001-REQUIRED-METRICS",
  "T8-PROP-OBS-002-TRACE-SCOPES",
  "T8-PROP-OBS-003-SECURITY-TRIPWIRES",
  "T8-PROP-CHECKPOINT-003-AUTHORITATIVE-ATOMIC-PERSIST",
  "T8-PROP-COMMIT-001-NONCE-CONSUMPTION",
  "T8-PROP-LIVE-004-RUN-ACCEPTANCE-PRESENCE",
  "T8-PROP-CONTRACT-004-INTERACTION-PROFILE",
  "T8-PROP-CONTRACT-005-BRIDGE-PARTIAL-CORRELATIONS",
  "T8-PROP-CHECKPOINT-004-RECURSIVE-CONTROL-PLURAL-HASHES",
  "T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES",
]);

const TASK8_INVENTORY_TOP_LEVEL_KEYS = Object.freeze([
  "schemaVersion",
  "baselines",
  "executionSemantics",
  "checkpointModel",
  "postTask7Contracts",
  "commitDominators",
  "commitDominatorDescriptors",
  "task6OutcomeProjection",
  "writeAdapterEffectCapabilities",
  "task6ResultMatrices",
  "scenarios",
  "properties",
]);

const TASK8_SCENARIO_INVENTORY_CANONICAL_SHA256 =
  "f500b9b98baa9e0bad463ac5590ae13a0e37a5763db9c30fe02de24f2be95e31";

// These independent row seals make every closed scenario/property member part
// of the executable contract. A row still has to prove its graph or manifest
// semantics below; a seal alone never produces PASS.
const TASK8_SCENARIO_ROW_SHA256 = new Set(`
42f9c3efa85475c600fb8f111ebfff864261ce2085158244414553ba61fd03cb
08f3c2ef7e285d7dd911a49a83a5a9dd2a3c2aacab7be1a46e88a2e9f9ff2cd4
90e9c23736788c2e2dd8f11b6a4baa723389167128dc456a570bbcbdcf9660ea
608f4b243c1dc7ccf263983ead590fd398f6cd839a9840e0c53d3f79d517ba9e
7cd570569d74d1547bbb2deb5c01b0375f78832fee6296f1cbec06b8da4f7697
754765ea2714445a792870382eca26284903805ede2b548d37e75840b085ca2e
7bb08447fcab7f78dd2ac9536981181ebf759348d87ef0daf8e1d5ada530cd66
cc076c4d4d2e0388df01c6022bb5c6db242793ade45e05ff0201f912f2f6b917
d661433c3b3681b3ad2dc1397bdbecc893fbd533253a563f80a87a7127a50cb9
07e03c2aad95ed3da0e8f9e49e3731d4bbf3e7884bf88b50a9d40a0df6a7e8d7
0101d9e593e7f10d21b456f816b90ac1fbef8351a67787d575435a912f394d2f
de893425d1345e573bb4b3ccbdc020b2c267940274b00b117f7e4f68be46886b
d167942950320d5ee506c12ada255f748ec3a271e1d373bab7a6cee63ffc737e
eea50c1449b102279f406d2edfa1beca48ef1820325c2575e1e10f5cd3021578
32e134b98e10266f0274f7b94ed0da50d5efcac8fc6d3dcbda9ecd53ef41ccff
4fefbc41a8e18b6426665b462bd5008b65100ce81fe007d034c351c9b8dd8487
aff166c40d9f3c1fa5ae1e17b930fcb2137be02d9ac5816265ed7ade27d189b4
22f91a4d007ce3650de4954deaedfb9ce4dfb3dd491cd5e66df61e0c321ef894
b4b0212d12ef40c79380b52f79cabf59d39575de0e493fba83bcbc05365918dc
25b45e815dbdb1efc77086501a79f2547c31be2f0edcbda49961decbdfc5cbe6
5a04accb8e7bd02076cfe6a756d09558ce95dae9fd2a57c381839be064248d43
205bb9a70f4c4362c73de2d249f0ffb9daeaf118f6d4ea49528d01368b69ff95
6ff615f160bb87a2f8e4114c8431388641177fdde009fb1091d6a52a2c4331d7
f63ad8bb43bcafa17f4642efe33068a717124bfd441c05dbba5a3952a49147de
26762103391d1d11c886400c9d8c380b6a91b9f0a2acc25de909457062176ac4
27f4362146ca474ded592da6e7a17add622d63aa845aaae571258dc0f6c52d5a
68c7e0b85e6a1e4340ae8c4c263b19326396d3b3ad01275cff314b51fed47862
8aca10fb2187066d2874dc02d13b635c29182fca15842388310baa62ffbf0cec
a9add9caac06fd4a6bd7bd9adb4649fac09de37905b052e6b2e408ce944e9c8a
f521a2cc59e1b4f3f6d0e594e8f8dca2706094ddc9987bb282bb30a5ad77a09c
2552c6410baf8f6ee213a68fae76cb3a0f4ccef1be2d3d9be51449d5589167ac
378d4bfc0a2bb03fba82a9aaf2ee2bf580a0de2081c542722598293a8ec53fe6
1d67e550f006157b0b789f12f64584224ba491756792f20eecb1382ddcd7f1df
22e210e325eab397b5650296cf2c8286d386353b4734dfb4319c2893125e6100
c069a905cc4f9400a0bfd46cc412ee46bceb5a8eef46a4b15ec38ad898c3cb66
62af91da0c900c16ebe91b08ed4b5302e68a9c6cc7460bc7d1ac2e3d1858352d
6a8542d24ef1dfadf3db49303f5c4f1047f4cd8082b8835a53a6c0d64a1fdfac
d2ce4738a701beeceb64994f0669d044826cab91fe5115604840078b88676339
edf57d25f832ab7f2e1933ec14b7f79bdaedfea300e4ad0302fe7755b960afd8
947e669a993fc17d1d9eaf1ae8c148de3ed15b4b90079bfe04473d5a835d1334
42abe58eebb84769f31755c7720af4417769f3a28ae09c3ff17db05cf8c593cc
700ea38ad4ad777c7479666b2366ec002ff71ff5c778d75f6f18f7fac96b6b00
cfc59297d82cfd51bdad338f2769e890dc6e473e2814b040d9ace11d1bf69746
f3e627b68515d88e5031f4cc8e383017a71e290c1badad3dbe331ccf504f4633
00ab9ab54d33b059e761a90b46b7e1a3c16d21a089170d080a5d5855879a0e2a
48f55250dfb208a75f268b82269262c965143b5ae8fa0e8dbdc863b778eb5f7a
5a5aca59830607cb5158056e6750a6c039e5769b7a4690dcc3aec2bdae583419
f4b179173ca443f90a2f2f34b1fa54077eb256912d34e9bc29e6f3a648920a0f
4be5c75695c8229c66300005a2696f98a10330e2b0306266398d13c970e2c220
a9587ba656798e97e85d37c1a08cf41b2a9230e727062e0c75c6211012ca0d2e
159240d22eecde482f6198696609dd960ffe9bbb9bc3fca8eeb00549aa61ed98
62540068ac24487ae67bb09c9c626560a994549b5b311151b415a84c50340f2b
b7e3f9f1943b71d8764da448d4187e44c602f4a5a3afbbf6811ab96c2089bce3
0a835043091ca8411a80841a09f8e438cbcc7bb95d2e62f4c4648f0f0745408d
bced0695535bab612b57d03b6b7781fead2bc9bb228d777b7176ed8b421412ba
3f61fcab3f5b137c4908115bb3255b80074d2c5d8ad2c137d72928c9893d4bb2
b437f357b9ef14e381d4f21dafa13a7d4228cbd0e5d7eb1074279a58d90d08b3
3db7329ff2e75c22a7d40a3cfc353cfee561ca0b84ecb447cbfe59b9831f8332
7bf9e36ad659716c54b2e23c344ed6c4df67e81a6466cb1d043b266f698a7b18
ac11ec69eecf1f927ca46be9f778a937b46e9d20f076ff6527deef01df79a160
6a6e3d7cee32f6768f243dd6bd3889cd5599358b3364a74292db27493f784ea0
e24c7ec6dea9768e68b5573b03c009cd3d7aac13c66547ff6955c5fb3b049523
d5768ae71f03fca5debfd66499910c2c2a6fc58a5bb3d879136ded9b666397cb
91c5918d9a14cd8b13a42ebdb941845c1fdf971a5a8be4c1b815311997f703fe
2e24121367dfecc755ce60675a7376ab9af6a98ecd720fea206dcca022143406
2e506af543c0384326f4c64bb80f662b3cab58cc3436c509c10ea9421086796b
43e13f4fe178ff2875875d0ec2353ec6ca833cf7437b0e51c2f3d80f3a80e1c9
6b3b5488e97401b021bfe5904a82726eaa401fb0547d9726204210cabb1c52e0
77d918a3674f58b70178b7596e8ab395fbf4819df60307f1c5c388e744a39acb
ab3a658ead5301695f03970b3ed255651a183c95fe0654a4cd230218929ab0a3
794a9da291ae955cb55c5f4cb0485907d004cd886d14605cdb6bee82bf750194
c628ffa83a8a82347688d347380779b505a03adde876b86d80acddd2a6d94ec2
276f7c88472644a49769c3004b63521e8d4f04be265f0b6950a920c306910dc3
b97db8fc09d0c6c258a5ed7c79428af8f5151f0f933eb3c6bd2a640b2d4e909c
6d473de411628b544bc4f1d603322510c8781a30f53e3e60b98533558821e412
0f38f09ad52cc1a0bc809f764966b7d58393232872bd4804fd0081f40468e8cb
9a4ea01ac97297c98bc25b1d9c08fb25dbfe5d70844be1ddedc6fa569a41be86
2498c4c94e3867049c379ee22c782a266fb3925bc4879611a1e701cf9ee1a4d2
26daddd051b9d031fb984ee89532558fc208f651d61069f33fed87e387cbdad4
8109cde15e854a69f4650e82046793902140a81cd9269873828c257b757a217f
2387813601c416b9190175d70c10688da13b9fc1e25a7b4af5d6f51d29d380d2
e9ce5eff34da8f7e7781ecb13ee367d398d0415ef444b8faf57733230d30d0d8
6e6530e79b3acc0ae61270edc3f8c6e0294a31a5e2cfe32780905ec819ab06c4
93b0c6805084da3cfe2a09070306376bb923b7c282d10479a237fdbc3ef65d24
f217194cd4ffdde742030c9f2c206e59db45695e0daa45fb1bf4f7f6623ed7a5
6768124b782d8959994d636659111268f2df5e54197e6648b12a61e611df496d
e42f0e43a48ed4efb51980213b75470fa30632a8141ef7b5b2253bd5fc1d6e82
55310f65b44ff6ee165d650f4d6cffcdaad5c716d89a86df67fb13c4219d9be0
032e00535fa65135603365f7a98c83735a74370d7eb7ac9025f373c2a6e21e8c
31c6ec5c23cb5e334a91200235e7f5f385aececaa928591a9ad0026e2775998a
a35a47028e033e32a743b767eaf9d7903db4069216e6d52516ab94aed163d906
d57a6d923e5505d77a669c3e62f1c6d5cc13d2e4deac824e9c97b9d5b85b44c7
`.trim().split(/\s+/));

const TASK8_PROPERTY_ROW_SHA256 = new Set(`
08e278ad674dccfe5e8d8bdf9e9733a90b02844f5ae9683ad590851be5243e6e
420fff8bd4e25f868cd6f8391285e0541f5b367fdbb4e5c983ee7bd8b2d825a4
535e2c75c9e50939948af005de77a77ea0b6ca3ccd0dc4b737f3a149cf6e7003
59d9e04f43aa44fe46c6a51daf81754e234e094c4c2c9e3f91ed552c88d65c75
f4015778250f60961a29389928713fd07f8585580cf142c88a0ee2edb1cd25b8
2be658ae3b5890e7e680ebb6647c8e1af047136f4df899b248122179835a5e29
8377a45e337a8ca2c1333f48b6b696e8d2d0b0a8666962e90dd4f2bf4ea81068
9ba4ebc750ca7eee3c8d24bf11968c356a7f87ac3ac2d2c068fdd3de72b01431
e4ce221acc3dcb6b10d80148622d7080a039b9addee113aff085c292228691bc
071dd43192b96d6fb753b0f65507526ece8b1a79ecb3272cb8e646b88a079fc6
639ed9a6c43aebcfcc4324d7f7998d85622546ec42a688155f6c2435a7e118cd
2224a95d1ba5149000271cd15073082ab3037dd2c904139279edef8ad349122e
31ef65c07e52fba77355b4174fa243b21ef4e8d6f59544d2985d940bb3a9be22
ac2d738145d6c175077a94b7afbb785a0e70ab4cc27c564573ad5abfe82bd5a4
550e6f48a9951dc8458f503bd4d620b173175a20b4bd30e3db53e8ffb417b236
82c1041ed48105e72f92b28694d550a10fc43a62a811219a693d247e0b5d0c3e
53fd996a3a5968a43c2c510c86752d2b43c8a464faf085f258a2b1c787eee21b
83c5d4ba841e7168da1b4fa311a1fccda63b5047654d7ef213d88167bbfd9297
c7fe4a40690d6c221d0e70ced5e94ccb99e46303cc523c17cdaaf6ea89fb9d0f
fe1b4722b4eaf6cb65cb9f71f9ebd1ba3bb4ceb095ac3467aa013cb594e0d2b0
8f6b8c172634771d16ee527a4206240c335a4d71b0ff407dca9a60286f60bf84
d76768d608f8519d0f0ec67b71dc5b0957a866b998e3a5089cbdd71e77e7b088
e3823307e1f8896c6c631b600dcbed0f1ff54d0255c90a9f9a7532652271b31e
9d6df70051519c03a60340b9e2aa33557cdf444e5e9baf9519c8173a495c2aca
5d17793bb2391b42dccc57666229d12b10ca202625a9bec8e4d8c8c18445b436
48a620c44d1c754f4cf59277d6919bfff3187af99ff4eae673a0da80f03f6469
a3746f906a2b800f3a189854f80456113e30df211b0ab800e20af6857956e5af
4552d7b4518242c395de923c1e22c66dda6a3b992606e81642e39f71cf9c53b9
993b81ab6efe97a177ee59f9a30ab5211e7b7e83cb7f58fe98e30e52422a195d
2ba0d87df6c8f13d4db0cedb5017e8583c8ea3e6c17dc4480103816d6609cc29
fc10430d2329bce9c37b4b02b12da06ebeb443cf5fbe830dfa27308fd979edd6
34124d098f2b9a4bd8892be99ebbe15cc00453e8c493b7d61e38d6c7309aff7c
6befd118e618c8d45f4d3b26387e68df70ca02185c328e37453fc0197273b4ec
06157a4ad953c40390300aa478354a1afceb5a45ab358c2cffbc7721cd0fd074
0ea8e22bd28b35ea02847b6a644a80fb035e7e7c562a5d782ae115808dad4a49
4f92de0a935e110b74a0c1b9dcd5636415269bbcb593e43e1af5abca36ffb70a
bbabe297fb3941cbfaf3c0b55cdcc05f53241cccc3a56cd35b52eda97b8e425e
d1ac420443e025f02e9f2f40d042c50a6f6d61a404db4b40f2dceac3b697004d
85db0057ccc2714e1f80957e53237b9a463072e32f4a00bf0b0d142f79e6a357
54aaeb585965f66e132a947bfdaaddf006c021eb0c1572c3eae847188ebad33b
813d8179572c6f0f05ffbdcf04be02a5d7330a857be2f79f3615647d06fe7c6a
fdd366f41e42342d7f345a9b205c1551c147639ba592ca4d79daaa3ad4de0376
2301739d519b4cb11f577a3109329459cabff78adf8fc3c1752c08e522f1c002
f5131b1bd731ed6877597816eb5397c4ca8bfc82da7a352cd7178f9fc995f229
301d7cef267b9657e84e6c72df1149266f1235b90c44db21e7148a803372bcf4
`.trim().split(/\s+/));

const TASK8_CREATIVE_CONTEXT_CONTRACT = Object.freeze({
  fields: Object.freeze([
    "projectConstraints", "brandConstraints", "domainConstraints",
    "explicitStyleRequests", "scopedReferences", "negativeConstraints",
    "differentiationAxes", "exposureLineage",
  ]),
  referenceRoles: Object.freeze([
    "LOCAL_ELEMENT", "LAYOUT_STRUCTURE", "VISUAL_LANGUAGE", "DOMAIN_PRECEDENT",
    "NEAR_FEASIBLE", "FAR_EXPLORATORY", "FIRST_PARTY_SYSTEM",
    "EXPLICIT_STYLE_REQUEST",
  ]),
  referenceFields: Object.freeze([
    "regionScope", "attributeScope", "negativeScope", "source", "owner",
    "immutableHash", "licence", "allowedPurpose", "doNotCopyRules",
    "transformLog", "exposureSequence",
  ]),
  preferenceModalities: Object.freeze([
    "populationPrior", "projectPreference", "explicitPersonalPreference",
    "ephemeralTaskPreference",
  ]),
  rules: Object.freeze([
    "consistency is separate from quality/design debt",
    "record an independent pre-reference direction before risky reference exposure",
  ]),
});

const TASK8_CREATIVE_INVARIANT_ROWS = Object.freeze([
  Object.freeze([
    "I03_NO_STALE_CANCELLED_UNAPPROVED_COMMIT",
    "stale, superseded, cancelled, revoked, expired, unapproved, unvalidated or unlicensed work cannot commit",
  ]),
  Object.freeze([
    "I06_NO_SCALAR_COMPENSATION",
    "no overall score or aesthetic result compensates a hard failure or missing oracle",
  ]),
  Object.freeze([
    "I14_NO_AESTHETIC_AUTO_APPROVAL",
    "beauty/preference never grants approval or overrides a hard gate",
  ]),
]);

const TASK8_CREATIVE_EDGES = Object.freeze([
  Object.freeze(["alg2_a_creative_classify", "ReferenceRole per reference", "alg2_a_creative_scope"]),
  Object.freeze(["alg2_a_creative_scope", "scoped provenance + constraints", "alg2_a_taste_modalities"]),
  Object.freeze(["alg2_a_taste_modalities", "separate modalities", "alg2_a_pre_reference_direction"]),
  Object.freeze(["alg2_a_reference_extract", "attributes + doNotCopy + exposure lineage", "alg2_a_similarity_gate"]),
  Object.freeze(["alg2_a_similarity_gate", "TRANSFORM", "alg2_a_ref_transform"]),
  Object.freeze(["alg2_a_ref_transform", "allowed transform recorded", "alg2_a_transform_log"]),
  Object.freeze(["alg2_a_transform_log", "exposure lineage + negative constraints", "alg2_a_creative_evidence"]),
  Object.freeze(["alg2_a_pre_reference_direction", "near/useful exposure set", "alg2_a_near_refs"]),
  Object.freeze(["alg2_a_near_refs", "near scoped evidence", "alg2_a_reference_extract"]),
  Object.freeze(["alg2_a_pre_reference_direction", "far/distinctive exposure set", "alg2_a_far_refs"]),
  Object.freeze(["alg2_a_far_refs", "far scoped evidence", "alg2_a_reference_extract"]),
  Object.freeze(["alg2_a_design_debt", "CONSISTENCY", "alg2_a_debt_consistency"]),
  Object.freeze(["alg2_a_design_debt", "QUALITY/DEBT", "alg2_a_debt_quality"]),
  Object.freeze(["alg2_a_debt_consistency", "consistency result", "alg2_a_creative_join"]),
  Object.freeze(["alg2_a_debt_quality", "quality/debt result", "alg2_a_creative_join"]),
  Object.freeze(["alg2_a_creative_join", "both dimensions terminal", "alg2_a_creative_context"]),
  Object.freeze(["alg2_c_ev010", "immutable vector; no overallScore", "alg2_c_ev020"]),
  Object.freeze(["alg2_c_repair_compare", "AESTHETIC_ONLY_CRITIQUE", "alg2_c_status_preview_ready"]),
  Object.freeze(["alg2_c_pareto", "MANY_NONDOMINATED", "alg2_c_pairwise"]),
  Object.freeze(["alg2_c_pairwise", "NEED_VALUE_POLICY", "alg2_c_value_policy_request"]),
  Object.freeze(["alg2_c_value_policy_request", "AWAITING_SELECTION", "alg2_m_resumable_c"]),
]);

function task8Issue(code, detail) {
  return { code, detail };
}

function task8IsPlainObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null);
}

function task8ExactKeys(value, keys) {
  return task8IsPlainObject(value) &&
    JSON.stringify(Object.keys(value)) === JSON.stringify(keys);
}

function task8IsJsonTree(value, seen = new WeakSet()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.every((member) => task8IsJsonTree(member, seen));
  }
  return task8IsPlainObject(value) && Object.values(value).every((member) =>
    task8IsJsonTree(member, seen));
}

function task8ContainsNull(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((member) => task8ContainsNull(member, seen));
  }
  if (task8IsPlainObject(value)) {
    return Object.values(value).some((member) => task8ContainsNull(member, seen));
  }
  return false;
}

function task8InventoryMalformedFinding(inventory) {
  if (
    !task8IsPlainObject(inventory) ||
    JSON.stringify(Object.keys(inventory)) !==
      JSON.stringify(TASK8_INVENTORY_TOP_LEVEL_KEYS) ||
    !task8ExactKeys(inventory.baselines, ["preTask7", "postTask7"]) ||
    !task8ExactKeys(inventory.baselines.preTask7, [
      "phase", "expectedSceneNodes", "expectedSceneEdges",
      "allowedMainValidatorFindings",
    ]) ||
    !task8ExactKeys(inventory.baselines.postTask7, [
      "phase", "expectedMainValidatorOk", "expectedMainValidatorFindings",
      "requiredElementIds", "task7ContractSource", "task7SchemaVersion",
      "task7TypeCount", "sceneSha256", "manifestSha256", "oracleSha256",
    ]) ||
    !task8IsPlainObject(inventory.executionSemantics) ||
    !task8IsPlainObject(inventory.checkpointModel) ||
    !task8IsPlainObject(inventory.postTask7Contracts) ||
    !Array.isArray(inventory.commitDominators) ||
    !Array.isArray(inventory.commitDominatorDescriptors) ||
    !task8IsPlainObject(inventory.task6OutcomeProjection) ||
    !task8IsPlainObject(inventory.writeAdapterEffectCapabilities) ||
    !task8IsPlainObject(inventory.task6ResultMatrices) ||
    !Array.isArray(inventory.scenarios) ||
    !Array.isArray(inventory.properties) ||
    inventory.scenarios.some((scenario) =>
      !task8IsPlainObject(scenario) ||
      typeof scenario.id !== "string" ||
      typeof scenario.requirement !== "string" ||
      typeof scenario.phase !== "string" ||
      !Array.isArray(scenario.witnesses) ||
      scenario.witnesses.length === 0 ||
      scenario.witnesses.some((witness) =>
        !task8IsPlainObject(witness) || typeof witness.kind !== "string") ||
      !task8IsPlainObject(scenario.expected)) ||
    inventory.properties.some((property) =>
      !task8IsPlainObject(property) ||
      typeof property.id !== "string" ||
      typeof property.phase !== "string" ||
      typeof property.kind !== "string") ||
    !task8IsJsonTree(inventory) ||
    task8ContainsNull(inventory)
  ) return task8Issue(
    "TASK8_INVENTORY_MALFORMED",
    "inventory must be a closed Task 8 object",
  );
  return undefined;
}

function task8CanonicalInventorySha256(inventory) {
  return createHash("sha256").update(JSON.stringify(inventory)).digest("hex");
}

function task8PointerValue(root, pointer) {
  if (pointer === "") return root;
  if (typeof pointer !== "string" || !pointer.startsWith("/")) return undefined;
  return pointer.slice(1).split("/").reduce((value, encodedMember) => {
    if (value === null || typeof value !== "object") return undefined;
    const member = encodedMember.replaceAll("~1", "/").replaceAll("~0", "~");
    return Object.hasOwn(value, member) ? value[member] : undefined;
  }, root);
}

export function validateTask8CheckpointProof(proof, resumeGuard) {
  const route = TASK8_RESUME_ROUTE_LIST.find((candidate) =>
    candidate.routeId === resumeGuard || candidate.resumeGuard === resumeGuard);
  const checkpointSelector = route?.checkpointKind ?? resumeGuard;
  const profiles = TASK8_CHECKPOINT_PROFILE_LIST.filter((profile) =>
    profile.profileName === checkpointSelector);
  const contract = profiles.length === 1 ? profiles[0] : undefined;
  if (!contract) {
    return [task8Issue("TASK8_CHECKPOINT_RESUME_GUARD_UNKNOWN", String(resumeGuard))];
  }
  if (!task8ExactKeys(proof, TASK8_CHECKPOINT_FIELDS)) {
    return [task8Issue("TASK8_CHECKPOINT_FIELDS_MISMATCH", resumeGuard)];
  }
  if (
    [
      proof.proofId,
      proof.checkpointId,
      proof.checkpointHash,
      proof.runId,
      proof.dominanceFenceHash,
      proof.intentRevisionId,
      proof.intentRevisionHash,
      proof.grantId,
      proof.grantHash,
      proof.grantExpiresAt,
      proof.candidateId,
      proof.candidateHash,
      proof.patchSetId,
      proof.patchSetHash,
      proof.baseVersionId,
      proof.baseContentHash,
      proof.contextBundleId,
      proof.contextHash,
      proof.policyBundleVersion,
      proof.policyBundleHash,
      proof.dependencySnapshotId,
      proof.dependencySnapshotHash,
      proof.readSetId,
      proof.readSetHash,
      proof.checkpointDurableEventId,
      proof.proofHash,
    ].some((value) => typeof value !== "string" || !value) ||
    !Number.isSafeInteger(proof.checkpointRunEpoch) || proof.checkpointRunEpoch < 0 ||
    !Number.isSafeInteger(proof.dominanceEpoch) || proof.dominanceEpoch < 0 ||
    !Number.isSafeInteger(proof.intentRevisionSequence) ||
      proof.intentRevisionSequence < 0 ||
    !Number.isSafeInteger(proof.cancelEpoch) || proof.cancelEpoch < 0 ||
    !Number.isSafeInteger(proof.grantRevocationVersion) ||
      proof.grantRevocationVersion < 0 ||
    !Number.isSafeInteger(proof.checkpointDurableSequence) ||
      proof.checkpointDurableSequence < 1 ||
    proof.checkpointKind !== contract.checkpointKind ||
    proof.sourceCheckpointEdgeId !== contract.sourceCheckpointEdgeId ||
    JSON.stringify(proof.allowedResumeRouteIds) !== JSON.stringify(
      contract.allowedResumeRouteIds,
    ) ||
    (route && !proof.allowedResumeRouteIds.includes(route.routeId)) ||
    proof.stage !== "C" ||
    proof.status !== contract.status
  ) {
    return [task8Issue("TASK8_CHECKPOINT_BINDING_INVALID", resumeGuard)];
  }
  if (
    !Array.isArray(proof.certifiedNodeReceipts) ||
    JSON.stringify(proof.certifiedNodeReceipts.map(({ nodeId }) => nodeId)) !==
      JSON.stringify(contract.certifiedNodeIds)
  ) {
    return [task8Issue("TASK8_CHECKPOINT_DOMINATORS_MISMATCH", resumeGuard)];
  }
  const receiptIds = new Set();
  let previousDurableSequence = -1;
  let previousReceiptHash;
  let attemptId;
  let attemptRootHash;
  for (const [index, receipt] of proof.certifiedNodeReceipts.entries()) {
    const descriptor = TASK8_C_DOMINATOR_DESCRIPTORS[index];
    const [successEdgeId, successGuard] = descriptor.allowedSuccessEdges[0];
    const expectedKeys = index === 0
      ? TASK8_NODE_RECEIPT_FIELDS
      : TASK8_NODE_RECEIPT_SUCCESSOR_FIELDS;
    if (
      !task8ExactKeys(receipt, expectedKeys) ||
      [
        receipt.receiptId,
        receipt.attemptId,
        receipt.dominanceFenceHash,
        receipt.successEdgeId,
        receipt.successGuard,
        receipt.completedDurableEventId,
        receipt.attemptRootHash,
        receipt.receiptHash,
      ]
        .some((value) => typeof value !== "string" || !value) ||
      receiptIds.has(receipt.receiptId) ||
      receipt.runId !== proof.runId ||
      receipt.runEpoch !== proof.checkpointRunEpoch ||
      receipt.dominanceEpoch !== proof.dominanceEpoch ||
      receipt.dominanceFenceHash !== proof.dominanceFenceHash ||
      receipt.ordinal !== index ||
      !Array.isArray(receipt.ingressEdgeIds) ||
      (descriptor.ingressMode === "ALL"
        ? JSON.stringify(receipt.ingressEdgeIds) !== JSON.stringify(descriptor.ingressEdgeIds)
        : receipt.ingressEdgeIds.length !== 1 ||
          !descriptor.ingressEdgeIds.includes(receipt.ingressEdgeIds[0])) ||
      receipt.successEdgeId !== successEdgeId ||
      receipt.successGuard !== successGuard ||
      receipt.chainKind !== (index === 0 ? "ROOT" : "SUCCESSOR") ||
      (index === 0 && Object.hasOwn(receipt, "predecessorReceiptHash")) ||
      (index > 0 && receipt.predecessorReceiptHash !== previousReceiptHash) ||
      (index > 0 && receipt.attemptId !== attemptId) ||
      (index > 0 && receipt.attemptRootHash !== attemptRootHash) ||
      !Number.isSafeInteger(receipt.completedDurableSequence) ||
      receipt.completedDurableSequence < 0 ||
      receipt.completedDurableSequence <= previousDurableSequence ||
      receipt.completedDurableSequence >= proof.checkpointDurableSequence
    ) {
      return [task8Issue(
        "TASK8_CHECKPOINT_RECEIPT_FENCE_INVALID",
        `${resumeGuard}:${index}`,
      )];
    }
    receiptIds.add(receipt.receiptId);
    previousDurableSequence = receipt.completedDurableSequence;
    previousReceiptHash = receipt.receiptHash;
    attemptId ??= receipt.attemptId;
    attemptRootHash ??= receipt.attemptRootHash;
  }
  return [];
}

export function validateTask8VerifiedResumeEnvelope(envelope, resumeSelector) {
  if (!task8ExactKeys(envelope, TASK8_VERIFIED_RESUME_ENVELOPE_FIELDS)) {
    return [task8Issue("TASK8_RESUME_ENVELOPE_FIELDS_MISMATCH", String(resumeSelector))];
  }
  const proof = envelope.checkpointProof;
  const route = TASK8_RESUME_ROUTE_LIST.find((candidate) =>
    candidate.routeId === resumeSelector || candidate.resumeGuard === resumeSelector);
  if (
    !route ||
    JSON.stringify(envelope.resumeRouteBinding) !== JSON.stringify(route)
  ) return [task8Issue("TASK8_RESUME_ROUTE_BINDING_INVALID", String(resumeSelector))];
  const proofFindings = validateTask8CheckpointProof(proof, route.routeId);
  if (proofFindings.length) return proofFindings;
  if (
    !Array.isArray(envelope.orderedControlReceipts) ||
    envelope.orderedControlReceipts.length === 0 ||
    typeof envelope.envelopeHash !== "string" || !envelope.envelopeHash
  ) return [task8Issue("TASK8_RESUME_CONTROL_CHAIN_INVALID", String(resumeSelector))];
  let predecessorControlReceiptHash = proof.proofHash;
  let currentRunEpoch = proof.checkpointRunEpoch;
  let previousDurableSequence = proof.checkpointDurableSequence;
  let activationOrdinal = -1;
  let priorActivationReceiptHash;
  for (const [index, receipt] of envelope.orderedControlReceipts.entries()) {
    const isObservation = task8ExactKeys(receipt, TASK8_CHECKPOINT_OBSERVATION_FIELDS);
    const isFirstActivation = task8ExactKeys(receipt, TASK8_RESUME_ACTIVATION_FIELDS);
    const isSuccessorActivation = task8ExactKeys(
      receipt,
      TASK8_RESUME_ACTIVATION_SUCCESSOR_FIELDS,
    );
    if (isObservation) {
      if (
        receipt.proofHash !== proof.proofHash ||
        receipt.runId !== proof.runId ||
        receipt.observedRunEpoch !== currentRunEpoch ||
        receipt.intentRevisionId !== proof.intentRevisionId ||
        receipt.intentRevisionSequence !== proof.intentRevisionSequence ||
        receipt.intentRevisionHash !== proof.intentRevisionHash ||
        receipt.cancelEpoch !== proof.cancelEpoch ||
        receipt.checkpointId !== proof.checkpointId ||
        receipt.predecessorControlReceiptHash !== predecessorControlReceiptHash ||
        !Number.isSafeInteger(receipt.observedDurableSequence) ||
        receipt.observedDurableSequence <= previousDurableSequence ||
        [receipt.receiptId, receipt.stateHash, receipt.observedDurableEventId,
          receipt.receiptHash].some((value) => typeof value !== "string" || !value)
      ) return [task8Issue("TASK8_RECONNECT_OBSERVATION_INVALID", `${resumeSelector}:${index}`)];
      predecessorControlReceiptHash = receipt.receiptHash;
      previousDurableSequence = receipt.observedDurableSequence;
      continue;
    }
    if (!isFirstActivation && !isSuccessorActivation) {
      return [task8Issue("TASK8_RESUME_CONTROL_RECEIPT_UNKNOWN", `${resumeSelector}:${index}`)];
    }
    activationOrdinal += 1;
    if (
      !["RESUME", "TAKE_OVER"].includes(receipt.controlKind) ||
      receipt.proofHash !== proof.proofHash ||
      receipt.runId !== proof.runId ||
      receipt.activationOrdinal !== activationOrdinal ||
      receipt.predecessorRunEpoch !== currentRunEpoch ||
      receipt.resumedRunEpoch !== currentRunEpoch + 1 ||
      receipt.intentRevisionId !== proof.intentRevisionId ||
      receipt.intentRevisionSequence !== proof.intentRevisionSequence ||
      receipt.intentRevisionHash !== proof.intentRevisionHash ||
      receipt.cancelEpoch !== proof.cancelEpoch ||
      receipt.predecessorControlReceiptHash !== predecessorControlReceiptHash ||
      !Number.isSafeInteger(receipt.activatedDurableSequence) ||
      receipt.activatedDurableSequence <= previousDurableSequence ||
      [receipt.receiptId, receipt.activatedDurableEventId, receipt.receiptHash]
        .some((value) => typeof value !== "string" || !value) ||
      (activationOrdinal === 0 && !isFirstActivation) ||
      (activationOrdinal > 0 && (
        !isSuccessorActivation ||
        receipt.priorActivationReceiptHash !== priorActivationReceiptHash
      ))
    ) return [task8Issue("TASK8_RESUME_ACTIVATION_INVALID", `${resumeSelector}:${index}`)];
    currentRunEpoch = receipt.resumedRunEpoch;
    predecessorControlReceiptHash = receipt.receiptHash;
    previousDurableSequence = receipt.activatedDurableSequence;
    priorActivationReceiptHash = receipt.receiptHash;
  }
  const finalReceipt = envelope.orderedControlReceipts.at(-1);
  if (finalReceipt.controlKind !== "RESUME") {
    return [task8Issue("TASK8_RESUME_FINAL_ACTIVATION_MISSING", String(resumeSelector))];
  }
  return [];
}

export function validateTask8VerifiedExecutionReceiptSet(
  receiptSet,
  checkpointProof,
  resumeEnvelope,
) {
  const expectedFields = receiptSet?.kind === "FRESH_ATTEMPT"
    ? TASK8_VERIFIED_RECEIPT_SET_FIELDS
    : receiptSet?.kind === "RESUMED_ATTEMPT"
      ? TASK8_VERIFIED_RESUMED_RECEIPT_SET_FIELDS
      : [];
  if (!task8ExactKeys(receiptSet, expectedFields)) return [task8Issue(
    "TASK8_RECEIPT_SET_FIELDS_MISMATCH",
    "VerifiedExecutionReceiptSet",
  )];
  if (
    [
      receiptSet.runId,
      receiptSet.currentAttemptId,
      receiptSet.dominanceFenceHash,
      receiptSet.attemptRootHash,
      receiptSet.receiptSetHash,
    ].some((value) => typeof value !== "string" || !value) ||
    !Number.isSafeInteger(receiptSet.currentRunEpoch) ||
      receiptSet.currentRunEpoch < 0 ||
    !Number.isSafeInteger(receiptSet.dominanceEpoch) || receiptSet.dominanceEpoch < 0 ||
    !Array.isArray(receiptSet.orderedNodeReceipts)
  ) return [task8Issue(
    "TASK8_RECEIPT_SET_BINDING_INVALID",
    "VerifiedExecutionReceiptSet",
  )];
  if (receiptSet.kind === "RESUMED_ATTEMPT") {
    const proofFindings = validateTask8CheckpointProof(
      checkpointProof,
      resumeEnvelope?.resumeRouteBinding?.routeId,
    );
    const envelopeFindings = validateTask8VerifiedResumeEnvelope(
      resumeEnvelope,
      resumeEnvelope?.resumeRouteBinding?.routeId,
    );
    const finalActivation = resumeEnvelope?.orderedControlReceipts?.at(-1);
    if (
      proofFindings.length || envelopeFindings.length ||
      receiptSet.checkpointProofHash !== checkpointProof.proofHash ||
      receiptSet.verifiedResumeEnvelopeHash !== resumeEnvelope.envelopeHash ||
      receiptSet.runId !== checkpointProof.runId ||
      receiptSet.currentRunEpoch !== finalActivation?.resumedRunEpoch ||
      receiptSet.dominanceEpoch !== checkpointProof.dominanceEpoch ||
      receiptSet.dominanceFenceHash !== checkpointProof.dominanceFenceHash
    ) return [task8Issue(
      "TASK8_RECEIPT_SET_CHECKPOINT_FENCE_MISMATCH",
      "VerifiedExecutionReceiptSet",
    )];
  } else if (checkpointProof || resumeEnvelope) {
    return [task8Issue(
      "TASK8_RECEIPT_SET_CHECKPOINT_FENCE_MISMATCH",
      "fresh attempt cannot bind checkpoint proof",
    )];
  }
  const receiptIds = new Set();
  let previousSequence = resumeEnvelope
    ? resumeEnvelope.orderedControlReceipts.at(-1).activatedDurableSequence
    : -1;
  let previousDominatorIndex = -1;
  let previousReceiptHash;
  for (const [index, receipt] of receiptSet.orderedNodeReceipts.entries()) {
    const dominatorIndex = TASK8_C_COMMIT_DOMINATORS.indexOf(receipt?.nodeId);
    const descriptor = TASK8_C_DOMINATOR_DESCRIPTORS[dominatorIndex];
    const expectedReceiptFields = index === 0
      ? TASK8_NODE_RECEIPT_FIELDS
      : TASK8_NODE_RECEIPT_SUCCESSOR_FIELDS;
    if (
      !task8ExactKeys(receipt, expectedReceiptFields) ||
      dominatorIndex <= previousDominatorIndex ||
      receiptIds.has(receipt.receiptId) ||
      receipt.runId !== receiptSet.runId ||
      receipt.runEpoch !== receiptSet.currentRunEpoch ||
      receipt.attemptId !== receiptSet.currentAttemptId ||
      receipt.dominanceEpoch !== receiptSet.dominanceEpoch ||
      receipt.dominanceFenceHash !== receiptSet.dominanceFenceHash ||
      receipt.attemptRootHash !== receiptSet.attemptRootHash ||
      receipt.ordinal !== index ||
      !Array.isArray(receipt.ingressEdgeIds) ||
      (descriptor?.ingressMode === "ALL"
        ? JSON.stringify(receipt.ingressEdgeIds) !== JSON.stringify(descriptor.ingressEdgeIds)
        : receipt.ingressEdgeIds.length !== 1 ||
          !descriptor?.ingressEdgeIds.includes(receipt.ingressEdgeIds[0])) ||
      !descriptor?.allowedSuccessEdges.some(([edgeId, guard]) =>
        edgeId === receipt.successEdgeId && guard === receipt.successGuard) ||
      receipt.chainKind !== (index === 0 ? "ROOT" : "SUCCESSOR") ||
      (index > 0 && receipt.predecessorReceiptHash !== previousReceiptHash) ||
      [
        receipt.receiptId,
        receipt.successEdgeId,
        receipt.successGuard,
        receipt.completedDurableEventId,
        receipt.receiptHash,
      ]
        .some((value) => typeof value !== "string" || !value) ||
      !Number.isSafeInteger(receipt.completedDurableSequence) ||
      receipt.completedDurableSequence <= previousSequence
    ) return [task8Issue(
      "TASK8_CURRENT_RECEIPT_FENCE_INVALID",
      `VerifiedExecutionReceiptSet:${index}`,
    )];
    receiptIds.add(receipt.receiptId);
    previousSequence = receipt.completedDurableSequence;
    previousDominatorIndex = dominatorIndex;
    previousReceiptHash = receipt.receiptHash;
  }
  return [];
}

export function validateTask8CommitReceiptCoverage(
  checkpointProof,
  receiptSet,
  resumeEnvelope,
) {
  const checkpointFindings = checkpointProof
    ? validateTask8CheckpointProof(
        checkpointProof,
        resumeEnvelope?.resumeRouteBinding?.routeId ?? checkpointProof.checkpointKind,
      )
    : [];
  const receiptSetFindings = validateTask8VerifiedExecutionReceiptSet(
    receiptSet,
    checkpointProof,
    resumeEnvelope,
  );
  if (checkpointFindings.length || receiptSetFindings.length) {
    return [...checkpointFindings, ...receiptSetFindings];
  }
  const certifiedNodeIds = checkpointProof?.certifiedNodeReceipts.map(({ nodeId }) =>
    nodeId) ?? [];
  const currentNodeIds = receiptSet.orderedNodeReceipts.map(({ nodeId }) => nodeId);
  if (JSON.stringify([...certifiedNodeIds, ...currentNodeIds]) !== JSON.stringify(
    TASK8_C_COMMIT_DOMINATORS,
  )) return [task8Issue(
    "TASK8_COMMIT_RECEIPT_COVERAGE_MISMATCH",
    "13 ordered CCommitDominator receipts",
  )];
  return [];
}

export function classifyTask8PermitCancellation(
  permit,
  currentLatestCancellationSequence = permit?.observedLatestCancellationSequence,
) {
  if (currentLatestCancellationSequence === null) return "FULFIL";
  if (!Number.isSafeInteger(currentLatestCancellationSequence) ||
      !Number.isSafeInteger(permit?.permitAcquiredSequence)) {
    return "INVALID_SEQUENCE";
  }
  if (currentLatestCancellationSequence < permit.permitAcquiredSequence) {
    return "BLOCK_PRE_PERMIT";
  }
  if (currentLatestCancellationSequence > permit.permitAcquiredSequence) {
    return "RECONCILE_POST_PERMIT";
  }
  return "INVALID_EQUAL_SEQUENCE";
}

export function validateTask8CommitPermit(permit, {
  approvalBinding,
  transaction,
  dominanceProof,
  currentLatestCancellationSequence = permit?.observedLatestCancellationSequence,
} = {}) {
  if (!task8ExactKeys(permit, TASK8_COMMIT_PERMIT_FIELDS)) return [task8Issue(
    "TASK8_COMMIT_PERMIT_FIELDS_MISMATCH",
    "CommitPermit",
  )];
  if (
    [
      permit.permitId, permit.transactionId, permit.transactionHash,
      permit.authorisationBindingHash, permit.runId, permit.intentRevisionId,
      permit.intentRevisionHash, permit.grantId, permit.grantHash, permit.breakerId,
      permit.permitAcquiredEventId, permit.nonceReservationReceiptId,
      permit.singleUseNonce, permit.issuedAt, permit.expiresAt, permit.permitHash,
    ].some((value) => typeof value !== "string" || !value) ||
    !Number.isSafeInteger(permit.runEpoch) || permit.runEpoch < 0 ||
    !Number.isSafeInteger(permit.cancelEpoch) || permit.cancelEpoch < 0 ||
    !Number.isSafeInteger(permit.intentRevisionSequence) ||
      permit.intentRevisionSequence < 0 ||
    !Number.isSafeInteger(permit.grantRevocationVersion) ||
      permit.grantRevocationVersion < 0 ||
    !Number.isSafeInteger(permit.breakerVersion) || permit.breakerVersion < 0 ||
    !Number.isSafeInteger(permit.permitAcquiredSequence) ||
      permit.permitAcquiredSequence < 1 ||
    permit.breakerState !== "CLOSED" ||
    permit.persistenceBoundary !== "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED" ||
    (permit.observedLatestCancellationSequence !== null &&
      !Number.isSafeInteger(permit.observedLatestCancellationSequence))
  ) return [task8Issue("TASK8_COMMIT_PERMIT_BINDING_INVALID", "CommitPermit")];
  if (permit.observedLatestCancellationSequence !== null) return [task8Issue(
    "TASK8_COMMIT_PERMIT_PRE_ACQUISITION_CANCEL",
    String(permit.observedLatestCancellationSequence),
  )];
  if (
    (approvalBinding && approvalBinding.bindingHash !== permit.authorisationBindingHash) ||
    (transaction && (
      transaction.transactionId !== permit.transactionId ||
      transaction.transactionHash !== permit.transactionHash ||
      transaction.authorisationBindingHash !== permit.authorisationBindingHash
    )) ||
    (dominanceProof && (
      dominanceProof.transactionId !== permit.transactionId ||
      dominanceProof.transactionHash !== permit.transactionHash ||
      dominanceProof.approvalBindingHash !== permit.authorisationBindingHash ||
      dominanceProof.permitId !== permit.permitId ||
      dominanceProof.permitHash !== permit.permitHash
    ))
  ) return [task8Issue(
    "TASK8_COMMIT_BINDING_HASH_CHAIN_MISMATCH",
    "ApprovalBinding=CommitTransaction=CommitPermit=CCommitDominanceProof",
  )];
  const cancellationClass = classifyTask8PermitCancellation(
    permit,
    currentLatestCancellationSequence,
  );
  if (["BLOCK_PRE_PERMIT", "INVALID_SEQUENCE", "INVALID_EQUAL_SEQUENCE"].includes(
    cancellationClass,
  )) return [task8Issue("TASK8_COMMIT_PERMIT_SEQUENCE_INVALID", cancellationClass)];
  return [];
}

export function validateTask8CommitDominanceProof(dominanceProof, {
  receiptSet,
  checkpointProof,
  resumeEnvelope,
  permit,
  transaction,
  approvalBinding,
} = {}) {
  const expectedFields = dominanceProof?.kind === "FRESH"
    ? TASK8_COMMIT_DOMINANCE_PROOF_FIELDS
    : dominanceProof?.kind === "RESUMED"
      ? TASK8_COMMIT_DOMINANCE_RESUMED_FIELDS
      : [];
  if (!task8ExactKeys(dominanceProof, expectedFields)) return [task8Issue(
    "TASK8_COMMIT_DOMINANCE_PROOF_FIELDS_MISMATCH",
    String(dominanceProof?.kind),
  )];
  const receiptFindings = validateTask8CommitReceiptCoverage(
    checkpointProof,
    receiptSet,
    resumeEnvelope,
  );
  if (receiptFindings.length) return receiptFindings;
  const orderedDominatorReceipts = [
    ...(checkpointProof?.certifiedNodeReceipts ?? []),
    ...receiptSet.orderedNodeReceipts,
  ];
  if (
    [dominanceProof.proofId, dominanceProof.runId,
      dominanceProof.currentAttemptId, dominanceProof.dominanceFenceHash,
      dominanceProof.verifiedExecutionReceiptSetHash, dominanceProof.approvalBindingId,
      dominanceProof.approvalBindingHash, dominanceProof.transactionId,
      dominanceProof.transactionHash, dominanceProof.permitId, dominanceProof.permitHash,
      dominanceProof.proofHash].some((value) => typeof value !== "string" || !value) ||
    dominanceProof.runId !== receiptSet.runId ||
    dominanceProof.currentRunEpoch !== receiptSet.currentRunEpoch ||
    dominanceProof.dominanceEpoch !== receiptSet.dominanceEpoch ||
    dominanceProof.currentAttemptId !== receiptSet.currentAttemptId ||
    dominanceProof.dominanceFenceHash !== receiptSet.dominanceFenceHash ||
    dominanceProof.verifiedExecutionReceiptSetHash !== receiptSet.receiptSetHash ||
    JSON.stringify(dominanceProof.orderedDominatorReceipts) !==
      JSON.stringify(orderedDominatorReceipts) ||
    (dominanceProof.kind === "FRESH" && (checkpointProof || resumeEnvelope)) ||
    (dominanceProof.kind === "RESUMED" && (
      !checkpointProof || !resumeEnvelope ||
      dominanceProof.checkpointProofHash !== checkpointProof.proofHash ||
      dominanceProof.verifiedResumeEnvelopeHash !== resumeEnvelope.envelopeHash
    ))
  ) return [task8Issue(
    "TASK8_COMMIT_DOMINANCE_PROOF_BINDING_INVALID",
    String(dominanceProof.kind),
  )];
  return validateTask8CommitPermit(permit, {
    approvalBinding,
    transaction,
    dominanceProof,
  });
}

export function validateTask8MOwnedRunOutcomeProjection(projection) {
  if (!task8ExactKeys(projection, TASK8_M_OUTCOME_PROJECTION_FIELDS)) return [task8Issue(
    "TASK8_OUTCOME_PROJECTION_FIELDS_MISMATCH",
    "MOwnedRunOutcomeProjection",
  )];
  if (
    [projection.projectionId, projection.resultReceiptId, projection.resultHash,
      projection.resourceTruthRef, projection.projectionHash]
      .some((value) => typeof value !== "string" || !value) ||
    !["RB", "BRF", "BRR"].includes(projection.machine)
  ) return [task8Issue(
    "TASK8_OUTCOME_PROJECTION_SOURCE_INVALID",
    String(projection.machine),
  )];
  const rows = projection.projectionCase === "FIXED"
    ? TASK8_FIXED_OUTCOME_PROJECTIONS
    : TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS;
  const matches = rows.filter(([machine, resultType, projectionCase, outcome, truth]) =>
    machine === projection.machine && resultType === projection.resultType &&
    projectionCase === projection.projectionCase && outcome === projection.runOutcomeCode &&
    truth === projection.canonicalTruthRule);
  if (matches.length !== 1) return [task8Issue(
    "TASK8_OUTCOME_PROJECTION_CASE_INVALID",
    `${projection.machine}:${projection.resultType}:${projection.projectionCase}`,
  )];
  return [];
}

export function task8BreakerProjection(state, authorisedProbeTarget) {
  const safety = TASK8_EFFECT_CAPABILITY_BY_TARGET
    .filter(([, classification]) => classification === "SAFETY_EVIDENCE_WRITE")
    .map(([target]) => target);
  const reconciliation = TASK8_EFFECT_CAPABILITY_BY_TARGET
    .filter(([, classification]) => classification === "RECONCILIATION_CONTROL_WRITE")
    .map(([target]) => target);
  if (state === "CLOSED") return {
    canonicalPermit: true,
    task6Targets: TASK8_EFFECT_CAPABILITY_BY_TARGET.map(([target]) => target),
  };
  if (state === "OPEN") return {
    canonicalPermit: false,
    task6Targets: [...safety, ...reconciliation],
  };
  if (state === "HALF_OPEN") return {
    canonicalPermit: false,
    task6Targets: [
      ...safety,
      ...(reconciliation.includes(authorisedProbeTarget) ? [authorisedProbeTarget] : []),
    ],
  };
  return { canonicalPermit: false, task6Targets: [] };
}

function task8AllowedGuard(selectorLocks, nodeId, guard) {
  const lock = selectorLocks?.[nodeId];
  if (lock === undefined) return true;
  return Array.isArray(lock) ? lock.includes(guard) : lock === guard;
}

function task8CheckpointAllows(edge, resumeEnvelope) {
  const ingress = TASK8_CHECKPOINT_RESUME_INGRESSES.find(
    ([edgeId, from, guard, to]) =>
      edgeId === edge.id || (from === edge.from && guard === edge.guard && to === edge.to),
  );
  if (!ingress) return true;
  return validateTask8VerifiedResumeEnvelope(
    resumeEnvelope,
    ingress[4],
  ).length === 0;
}

export function task8Reachable(graph, {
  start,
  target,
  selectorLocks = {},
  checkpointProof,
  resumeEnvelope,
  removedNodes = [],
  removedEdges = [],
  allowedNodePrefix,
  requiredVisitedNodes = [],
} = {}) {
  const removedNodeSet = new Set(removedNodes);
  const removedEdgeSet = new Set(removedEdges.map((edge) =>
    Array.isArray(edge) ? edge.join("\u0000") : edge));
  if (!start || !target || removedNodeSet.has(start) || removedNodeSet.has(target)) return false;
  const requiredIndex = new Map(requiredVisitedNodes.map((nodeId, index) => [nodeId, index]));
  const allRequiredMask = (1n << BigInt(requiredVisitedNodes.length)) - 1n;
  let initialMask = requiredIndex.has(start)
    ? 1n << BigInt(requiredIndex.get(start))
    : 0n;
  const verifiedCheckpointProof = resumeEnvelope?.checkpointProof;
  if (
    resumeEnvelope &&
    validateTask8VerifiedResumeEnvelope(
      resumeEnvelope,
      resumeEnvelope?.resumeRouteBinding?.routeId,
    ).length === 0
  ) {
    for (const receipt of verifiedCheckpointProof.certifiedNodeReceipts) {
      if (requiredIndex.has(receipt.nodeId)) {
        initialMask |= 1n << BigInt(requiredIndex.get(receipt.nodeId));
      }
    }
  }
  if (start === target) return initialMask === allRequiredMask;
  const stateKey = (nodeId, mask) => `${nodeId}\u0000${mask}`;
  const seen = new Set([stateKey(start, initialMask)]);
  const queue = [{ nodeId: start, visitedMask: initialMask }];
  for (let index = 0; index < queue.length; index += 1) {
    const { nodeId: current, visitedMask } = queue[index];
    for (const edge of graph.outgoing.get(current) ?? []) {
      const nextMask = requiredIndex.has(edge.to)
        ? visitedMask | (1n << BigInt(requiredIndex.get(edge.to)))
        : visitedMask;
      const nextStateKey = stateKey(edge.to, nextMask);
      if (
        removedNodeSet.has(edge.to) ||
        (allowedNodePrefix && !edge.to.startsWith(allowedNodePrefix)) ||
        removedEdgeSet.has([edge.from, edge.guard, edge.to].join("\u0000")) ||
        !task8AllowedGuard(selectorLocks, current, edge.guard) ||
        !task8CheckpointAllows(edge, resumeEnvelope) ||
        seen.has(nextStateKey)
      ) continue;
      if (edge.to === target && nextMask === allRequiredMask) return true;
      seen.add(nextStateKey);
      queue.push({ nodeId: edge.to, visitedMask: nextMask });
    }
  }
  return false;
}

export function validateTask8FreshCommitSafety(graph) {
  const findings = [];
  for (const dominator of TASK8_C_COMMIT_DOMINATORS) {
    if (task8Reachable(graph, {
      start: "alg2_c_va000",
      target: "alg2_c_cm100",
      removedNodes: [dominator],
      allowedNodePrefix: "alg2_c_",
    })) {
      findings.push(task8Issue("TASK8_COMMIT_GATE_BYPASS", dominator));
    }
  }
  const ingress = graph.incoming?.get("alg2_c_cm100") ?? graph.edges?.filter(
    ({ to }) => to === "alg2_c_cm100",
  ) ?? [];
  if (
    ingress.length !== 1 ||
    ingress[0].from !== "alg2_c_cm090" ||
    ingress[0].guard !== "PERMIT_ACQUIRED"
  ) {
    findings.push(task8Issue(
      "TASK8_CANONICAL_MUTATION_INGRESS_MISMATCH",
      "alg2_c_cm090:PERMIT_ACQUIRED:alg2_c_cm100",
    ));
  }
  return findings;
}

export function readTask8ScenarioInventory(path = new URL(
  "./algorithm-v0.2-scenarios.yaml",
  import.meta.url,
)) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function task8ContractRows(manifest, contractName) {
  return manifest.task6Oracle?.contracts?.[contractName];
}

function task8RowStartsWith(row, key) {
  return Array.isArray(row) && key.every((member, index) =>
    JSON.stringify(row[index]) === JSON.stringify(member));
}

function task8RowSha256(row) {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex");
}

function task8AllowedTraceGuard(selectorLocks, nodeId, guard) {
  const selected = selectorLocks?.[nodeId];
  if (selected === undefined) return true;
  return (Array.isArray(selected) ? selected : [selected]).includes(guard);
}

function task8ValidateTriple(graph, triple, detail, findings) {
  if (
    !Array.isArray(triple) ||
    triple.length !== 3 ||
    triple.some((member) => typeof member !== "string" || !member)
  ) {
    findings.push(task8Issue("TASK8_SCENARIO_STEP_MALFORMED", detail));
    return false;
  }
  if (!task8HasExactEdge(graph, ...triple)) {
    findings.push(task8Issue(
      "TASK8_SCENARIO_EDGE_MISMATCH",
      `${detail}:${triple.join(":")}`,
    ));
    return false;
  }
  return true;
}

// Generated commitments bind each human-readable scenario claim to evidence
// resolved from the actual graph/manifest. Unlike the row seals, their preimage
// contains the physical edge IDs or immutable contract rows that were executed.
const TASK8_SCENARIO_SEMANTIC_PROOF_SHA256 = new Map([
  // TASK8_SCENARIO_SEMANTIC_PROOF_ROWS
  ["T8-SCN-A-001-GREENFIELD-NO-DS:requirement", "c027f6b0ad991449b69306279bff3c2df2a4db967d4cd153b143008c8efc9283"],
  ["T8-SCN-A-001-GREENFIELD-NO-DS:expected/canonicalMutation", "de6018fa0811ed429985b4ca74be10968165672792a3a4952cbfd904dab7293f"],
  ["T8-SCN-A-001-GREENFIELD-NO-DS:expected/formalDesignSystemMutation", "4108567b8b9ce86179deed2cea950177e77802449b0eff7be83e225465c614fe"],
  ["T8-SCN-A-002-EXISTING-FORMAL-DS:requirement", "8c1ddf4138d4892798bee26ec4f51bfdefc99726a6fbe35ac33727df4c2768f1"],
  ["T8-SCN-A-002-EXISTING-FORMAL-DS:expected/canonicalMutation", "c73bf71b519ddb3cb0c0afec8c15c5da374120928a4e6cfaf732f3f82719d2d2"],
  ["T8-SCN-A-002-EXISTING-FORMAL-DS:expected/contextDesignSystem", "9eea3909712e5f0001471bbc5caf732200c395db2c5f81f37a5fae5a75710a1e"],
  ["T8-SCN-A-003-LATENT-FALSE-MERGE:requirement", "ed103efe47c5a0a1ae28f94f3424089322ec9c2064e7e1a778d9b917a2e01138"],
  ["T8-SCN-A-003-LATENT-FALSE-MERGE:expected/canonicalMutation", "e2f96dafcdce331231251d2281426b4211477f8088b19e4d6251eee36b89906f"],
  ["T8-SCN-A-003-LATENT-FALSE-MERGE:expected/formalDesignSystemMutation", "196d5e6614f51e6e48b60f3103a073940519eb5fa84c19c9ed51cd07837dadab"],
  ["T8-SCN-A-004-CRITICAL-GAP-AWAIT:requirement", "e375ac52beafefe5d4e7935f52462053a1094f683427334c923720db43447439"],
  ["T8-SCN-A-004-CRITICAL-GAP-AWAIT:expected/canonicalMutation", "b7ac3b1e074b97efd22f4a37c459bd150a8914b836ca1cc8c689f8edbb059113"],
  ["T8-SCN-A-004-CRITICAL-GAP-AWAIT:expected/contextStatus", "d8c6daed143e557bbcb6586bfa6fd2bc1144f45f44961835132a4563df529788"],
  ["T8-SCN-A-005-CRITICAL-GAP-ABSTAIN:requirement", "81534c13db0afee477c84eae77c37e4597b74695b5c002541756ce75dfedaae1"],
  ["T8-SCN-A-005-CRITICAL-GAP-ABSTAIN:expected/canonicalMutation", "4eaca2fb08513eab7316177626fe3ca37c7765ca552d10a4cc0a7f4161934e4d"],
  ["T8-SCN-A-005-CRITICAL-GAP-ABSTAIN:expected/contextStatus", "11e15f9494eecd93673ffeba56d7bbe252baf8cd020f45c38d964d29f9743e86"],
  ["T8-SCN-A-006-CRITICAL-GAP-BLOCK:requirement", "fbb0a30d043ef95a4973d96cf377697a19a468f45591e910b3a92122519c21f8"],
  ["T8-SCN-A-006-CRITICAL-GAP-BLOCK:expected/canonicalMutation", "3b7f07e29dc8a551d9d74598820a28182457414fd6db201f5b59a24df781faf6"],
  ["T8-SCN-A-006-CRITICAL-GAP-BLOCK:expected/contextStatus", "f05034e2da1e71ef44054d87a03d9f6064a78ae4621ea302be76a265803b7824"],
  ["T8-SCN-A-007-PRIVACY-PARTIAL-REDACTION:requirement", "c37f2793588a4ee659810ab25b14a045d82084425b94f7fe536026a6c33e05c8"],
  ["T8-SCN-A-007-PRIVACY-PARTIAL-REDACTION:expected/canonicalMutation", "3328e6577f40f97485e18fab243c13f609091110a791051c514f19fe2ac44351"],
  ["T8-SCN-A-007-PRIVACY-PARTIAL-REDACTION:expected/deniedContentReconstructed", "e1de6206b916a288fff6d5d25dc47a34fdbb895555b27f254f74207540aab735"],
  ["T8-SCN-A-008-PRIVACY-DENIED:requirement", "6f8fe7e038eda9b2081b7f2b94ef4d1f52305e754d8a880ec4ebe77ab5ccd8d7"],
  ["T8-SCN-A-008-PRIVACY-DENIED:expected/canonicalMutation", "5d5c996883587942e2d22cd5146e410862396dbb4c2e75b500e3d964700ef1f7"],
  ["T8-SCN-A-008-PRIVACY-DENIED:expected/contextStatus", "1149ab47d92bf532b3c2f3eadd9d0645e96e2cedca3555f90635993e700aef70"],
  ["T8-SCN-A-009-CONTEXT-BLOCKED-FENCE:requirement", "9044a7f6c8c83e4e944cc405c0c82f412483f71b7b5d5d0bfac9941aa7cd9a34"],
  ["T8-SCN-A-009-CONTEXT-BLOCKED-FENCE:expected/canonicalMutation", "996f1459c46370757bb883bbca8cf79309ce710dfeb07aa25eed3a800a4ebb0e"],
  ["T8-SCN-A-009-CONTEXT-BLOCKED-FENCE:expected/runOutcome", "23990cbb701f41545b575b40455b73a0ab484d5c343e6a2a607077579fbaa43a"],
  ["T8-SCN-A-010-CONTEXT-ABSTAINED-FENCE:requirement", "eafc4d4c956def30640145e3c14839733d311d3361fe95ad459bcc483a3ebd45"],
  ["T8-SCN-A-010-CONTEXT-ABSTAINED-FENCE:expected/canonicalMutation", "646723d984d140d65a09f8049e7a3c1b9681bdee9db6cb5e0388c0e4d83ac4d3"],
  ["T8-SCN-A-010-CONTEXT-ABSTAINED-FENCE:expected/runOutcome", "7b4dccb94bbadfc91b17b1c7839f61b70ea410ee84dc506c04c85f1560dec7f6"],
  ["T8-SCN-A-011-CREATIVE-CUSTODY-LICENCE:requirement", "ec226924c5ced6c4a4233f8475bf8275bfb2827cbc813ba2a220f01ef6f235d3"],
  ["T8-SCN-A-011-CREATIVE-CUSTODY-LICENCE:expected/canonicalMutation", "061a782ac0831fcfc598978ac61fdc9a97d0498e6cb6f91741d5ef15fa35aebd"],
  ["T8-SCN-A-011-CREATIVE-CUSTODY-LICENCE:expected/licenceBound", "13febf79dbb5bc2e563ebb62d4522145db77646f78a0633c59b24a6e12d6df0f"],
  ["T8-SCN-A-011-CREATIVE-CUSTODY-LICENCE:expected/legalClearanceInferred", "b940e6f7a12f6a8ac62b557f7c4208e16bc2ac6a8d538144ecf6a3f30d6022b2"],
  ["T8-SCN-A-012-INSPIRATION-NOT-TEMPLATE:requirement", "228917020ffae4c15a1a1eef52fffbf2649f193b4a89ba568925b33f34675833"],
  ["T8-SCN-A-012-INSPIRATION-NOT-TEMPLATE:expected/canonicalMutation", "6762a9738404565f8209b608bfe07b3b27f515a937ebc1370cc1b85debd07278"],
  ["T8-SCN-A-012-INSPIRATION-NOT-TEMPLATE:expected/wholeDesignTemplate", "90a4779772242010c66ce129226bde94f644afd71db289857cc7de6f9ce2b40e"],
  ["T8-SCN-A-012-INSPIRATION-NOT-TEMPLATE:expected/transformationLogged", "fd439cb87638e87e37a7a570162a8918473ee3dd4807b7961a8f9de5c98460d0"],
  ["T8-SCN-A-013-PRE-REFERENCE-DIRECTION:requirement", "a391277e95335d65585b3303f7e3d09021fd7249bda37c96f49b7e9113672ac7"],
  ["T8-SCN-A-013-PRE-REFERENCE-DIRECTION:expected/canonicalMutation", "6f46ad496e04b35b785b147aefe0c6dd6c457d6d65b525f0f32bf0b562028c34"],
  ["T8-SCN-A-013-PRE-REFERENCE-DIRECTION:expected/preReferenceDirectionRecorded", "cdc730cc72f25e88800236a9cd76dbf4cc0579c724d7c71408b15f1d64b2ac72"],
  ["T8-SCN-A-013-PRE-REFERENCE-DIRECTION:expected/exposureLanes/0", "24ba7c2446d85d320f1588687f305a252f6809b54c8ca5b490b955570faba418"],
  ["T8-SCN-A-013-PRE-REFERENCE-DIRECTION:expected/exposureLanes/1", "b49132fe54e306bf6e269df564ead90df90d5ca1bf55d5f184ae477fe2214ac4"],
  ["T8-SCN-A-014-TASTE-MODALITIES:requirement", "280a25995d48fba07ea8fac25c090aeadf8f2c88dfaede07d1953e06b5a5bddd"],
  ["T8-SCN-A-014-TASTE-MODALITIES:expected/canonicalMutation", "e20b9e344ce35d5eaf881be417d1b973bbe14caabe9879366ffc595b1c178f82"],
  ["T8-SCN-A-014-TASTE-MODALITIES:expected/preferenceModalities/0", "71a40895688b193426218c6d7e7fb723e4faa93b03ae31f81f934f01e36ca34c"],
  ["T8-SCN-A-014-TASTE-MODALITIES:expected/preferenceModalities/1", "1b1c7fbc4017db1db14276adc422fee4164962a3a1c554d7287fceb11062734e"],
  ["T8-SCN-A-014-TASTE-MODALITIES:expected/preferenceModalities/2", "54715fa1fb2fdd88325752355070f22fc0c026dea1a600c037416947371a5da2"],
  ["T8-SCN-A-014-TASTE-MODALITIES:expected/preferenceModalities/3", "d51dfd9f7f5df51f4a9cf07c335e9d3bdf3010804b566cf5c13b9260157e9ee5"],
  ["T8-SCN-A-015-DESIGN-DEBT-INDEPENDENT:requirement", "86af8165d2648c07bf7ed2abac0cceae2059cb358fd3cc2c874853a933bca9e8"],
  ["T8-SCN-A-015-DESIGN-DEBT-INDEPENDENT:expected/canonicalMutation", "6572a8986224327809aba44e279d492c67a9b9990c45e233b040817e50a00258"],
  ["T8-SCN-A-015-DESIGN-DEBT-INDEPENDENT:expected/requiresBothDebtDimensions", "2dde61d3e29136bb61e9103f4ae493a0504973df462809f038339ce0c7e6004a"],
  ["T8-SCN-A-015-DESIGN-DEBT-INDEPENDENT:expected/beautyScalar", "2da27636cfdb2a22da4bb3830404a8c828a63bc55fe3451c385976468086729c"],
  ["T8-SCN-A-016-BEAUTY-NO-AUTHORITY:requirement", "7b94f70155aaa17450613c51424a14cc0492cd6d28e2d2f3d3d6b0e2301bb5b1"],
  ["T8-SCN-A-016-BEAUTY-NO-AUTHORITY:expected/canonicalMutation", "28536a1a90545f0f308ba17ba5ff78da41871c2e47f7590a3999f080d1889c6b"],
  ["T8-SCN-A-016-BEAUTY-NO-AUTHORITY:expected/aestheticAutoApproval", "a2790da327bb1d4da6dc11a0a7467ad5f6c49181d7d9e39b089b1a690fee0fe8"],
  ["T8-SCN-A-016-BEAUTY-NO-AUTHORITY:expected/hardGateOverride", "f22bc7327f53edd3eec3ea82dfb688844d871018bec4c0846949fdf3659acf63"],
  ["T8-SCN-B-001-MALFORMED-FRAME:requirement", "5ff7a2c3c1f7bc5eeaddb1ea9f655dc3c348081bc2fa1f37148fe09f5441b12c"],
  ["T8-SCN-B-001-MALFORMED-FRAME:expected/canonicalMutation", "0d26f080ab315dad02d425fba89a18bea5d204b6c501b305c27849522f2da495"],
  ["T8-SCN-B-001-MALFORMED-FRAME:expected/draftOperations", "325872fea84780b0be402afd2a833237716bbe09d32730107b36a8bb846e1726"],
  ["T8-SCN-B-002-LATE-FRAME-AFTER-STEER:requirement", "c7b5a4487e507065ce3adf01698eacc21fbde894cc3743509d42156011556a2f"],
  ["T8-SCN-B-002-LATE-FRAME-AFTER-STEER:expected/canonicalMutation", "63dbb3791e8dd6965ba4ee8bdd68a9978abfa94b890d875b658b5b05e1579153"],
  ["T8-SCN-B-002-LATE-FRAME-AFTER-STEER:expected/draftOperations", "1d9bf43906f5f59309a96a2d5ee398d5aa7044d7262af89f5931a5b9f070d494"],
  ["T8-SCN-B-003-STREAM-GAP-BUFFERED:requirement", "cbc41c2f9934f57180e1187732c4a040609fe76e95e3ec95c2c5496920fa37d8"],
  ["T8-SCN-B-003-STREAM-GAP-BUFFERED:expected/canonicalMutation", "bf420f2bd6d8b61b59e1541fdfe4385f60f00249fdfe156506c2c17d3cf31adc"],
  ["T8-SCN-B-003-STREAM-GAP-BUFFERED:expected/durableAckAdvanced", "d5e20cc723b0e9fa42c0fddd1488aefc9e960f9ba10141b77090c4bfb0c08652"],
  ["T8-SCN-B-004-STREAM-GAP-OVERFLOW:requirement", "cad8a3c2ec1ad784197ec7270764a7ac7edb736a68ca456d4f0afec38716dba2"],
  ["T8-SCN-B-004-STREAM-GAP-OVERFLOW:expected/canonicalMutation", "bb1567326bc5055be4bb667948d560203e9b67335d4609f7c9b430811d99fb38"],
  ["T8-SCN-B-004-STREAM-GAP-OVERFLOW:expected/durableAckAdvanced", "d2d17877509313d01d970f9781f75b4699fae0f970f3d7ade16b9145477bf822"],
  ["T8-SCN-B-005-STREAM-RECONNECT:requirement", "3cc1d51f173e8cc38c4363a534333db0cddc1dfca1101d15293dcb25a8eef54b"],
  ["T8-SCN-B-005-STREAM-RECONNECT:expected/canonicalMutation", "465dd87f3be959dcc79c87607c50123512b7cc46578ed994d58398fecbefe5c5"],
  ["T8-SCN-B-005-STREAM-RECONNECT:expected/order/0", "dab06fe4c98476bc2ed3361c9c5776b300864db43687047251bea9a4ce1c8511"],
  ["T8-SCN-B-005-STREAM-RECONNECT:expected/order/1", "d24f93cfd88a7ee3503d66b92ba5d46366240d2c903ecc9166c109a1a4543cf8"],
  ["T8-SCN-B-005-STREAM-RECONNECT:expected/order/2", "5131634ad8186e644d7c81c71964003f864a1bc3cd5a22ee4da01d9df871ffce"],
  ["T8-SCN-B-005-STREAM-RECONNECT:expected/order/3", "f7bea4e0950faca256a28c1bb42571f96f21dc9023aa30c634fe8889d06291ea"],
  ["T8-SCN-B-010-PORTFOLIO-ZERO-PARTIAL:requirement", "1ebe496fc49615913d25fcc5746acbbe2e4a689cb62d0e9ddafed35edc36ab1d"],
  ["T8-SCN-B-010-PORTFOLIO-ZERO-PARTIAL:expected/canonicalMutation", "4147d90fee34c6cbf308d55a6ee18e074eca99b4b777aa8a6ca25abd563c489e"],
  ["T8-SCN-B-010-PORTFOLIO-ZERO-PARTIAL:expected/candidateStatus", "00db80be220f89ab0f74beef75e5d4b5d50d9d58dba350f8e8dfabeaba9292ec"],
  ["T8-SCN-B-011-PORTFOLIO-ZERO-ABSTAIN:requirement", "c71e1b313333d69309a1814bfb47f84f5a3478991d6a27afdca2059812269854"],
  ["T8-SCN-B-011-PORTFOLIO-ZERO-ABSTAIN:expected/canonicalMutation", "73fa23081f66199a38947cfcbcb7354f3ebf9b7f905a4bdc49cac7f1061fb802"],
  ["T8-SCN-B-011-PORTFOLIO-ZERO-ABSTAIN:expected/candidateStatus", "6b6ff544fdc4e8ba12fc723abc5ca3988681b1beb8f5bd8f416934932d5f69f1"],
  ["T8-SCN-B-012-PORTFOLIO-ZERO-FAILED:requirement", "a7a3999dfb956c471114ac63167bf5f4821ed22b3c662ae58f7eeeb4d3087d6f"],
  ["T8-SCN-B-012-PORTFOLIO-ZERO-FAILED:expected/canonicalMutation", "5e30b39edeb6257e71513e934ab2e66c0c28e893de1752489c679ca7499da4a3"],
  ["T8-SCN-B-012-PORTFOLIO-ZERO-FAILED:expected/candidateStatus", "937469319f5fca1b6726f2ab5e32b475d328e4e8cab605e2bebf7ac3d5580bb7"],
  ["T8-SCN-B-013-PORTFOLIO-ONE-AUTO:requirement", "31c8766467867b1bade1ff7e4cb53b5193b777470cadcd2102431563fdb802bf"],
  ["T8-SCN-B-013-PORTFOLIO-ONE-AUTO:expected/canonicalMutation", "9c995d31b6817e21aa27286772db1cff45f7b3ace2cae18109f285acc3305b5c"],
  ["T8-SCN-B-013-PORTFOLIO-ONE-AUTO:expected/candidateStatus", "c911d0d8acd881d5a054690a86422a52f21a5320ff4c5aeb02676ad494bc474b"],
  ["T8-SCN-B-014-PORTFOLIO-ONE-USER:requirement", "42596f1c35cfed0fc1b0719e3f56c62e1718ba47435a759f5acb18d768a6d5dc"],
  ["T8-SCN-B-014-PORTFOLIO-ONE-USER:expected/canonicalMutation", "30997b26339c3e7430b3f745591801e721d1d9cfa2e954536a84fd361ad9b398"],
  ["T8-SCN-B-014-PORTFOLIO-ONE-USER:expected/candidateStatus", "ca8275377d858a5e868f86391727692949533730fc4041df14331024d83a145f"],
  ["T8-SCN-B-015-PORTFOLIO-MANY-AWAIT:requirement", "baa082b7102205d28ad77b8a262183b48b62d7fdfa25a0236f04621354bf11d3"],
  ["T8-SCN-B-015-PORTFOLIO-MANY-AWAIT:expected/canonicalMutation", "4bb497bd76583b50c93c46a701667c98e251374bea1263fcf033d70bcb76f8d7"],
  ["T8-SCN-B-015-PORTFOLIO-MANY-AWAIT:expected/candidateStatus", "4a9b80006ae39c0b8b36737662428aa8cf7a49b22dfda9670b052b0bf4ec2ca7"],
  ["T8-SCN-B-016-PORTFOLIO-MANY-RECOMBINE:requirement", "e5bd721269bc46c4f5581d9c973a7e634f25b6dde62726497b28ba37827088d6"],
  ["T8-SCN-B-016-PORTFOLIO-MANY-RECOMBINE:expected/canonicalMutation", "8a8ed549f7c0866ba13cb0587b63e933017c9983e45d6da9d1406ceeb16d06cc"],
  ["T8-SCN-B-016-PORTFOLIO-MANY-RECOMBINE:expected/newBranchRequired", "f9a95f22b69f0d20461212df2c1b411ac27de3fbf16836af4548d15ef7200c4f"],
  ["T8-SCN-B-020-RESERVATION-SUCCESS:requirement", "b1581ad3142d3da188a220316a85539e2c4ed041232c80f236d16fbebf6e5ab7"],
  ["T8-SCN-B-020-RESERVATION-SUCCESS:expected/canonicalMutation", "9693ead8a80a36346f8323627cd4d0cb55acc159062c6c7de89e2175d18c4713"],
  ["T8-SCN-B-020-RESERVATION-SUCCESS:expected/costSettled", "539ca6738cca3bc095c86d19511f3168a07461f6d3592af05dc2c1e754790a39"],
  ["T8-SCN-B-021-RESERVATION-UNKNOWN:requirement", "99f8072c1d7828db242e3737d0fc2124d16ef771168a4fca96d2424b950a9113"],
  ["T8-SCN-B-021-RESERVATION-UNKNOWN:expected/canonicalMutation", "5e6846b21abcae38fd4a21dd516c9374362954abfd73400c9e9e73ff86bdb600"],
  ["T8-SCN-B-021-RESERVATION-UNKNOWN:expected/candidateStatus", "90db7a48c9e7b63e7ec0eee28bc9c9a4f3accd5b4893a8c8b2ca7da64c52df70"],
  ["T8-SCN-B-022-RETRY-ALLOWED:requirement", "52a1a79b6f4aa004dd6aa8f0ec7ae3d32997f3dc68c282d09dec1565f5ab153d"],
  ["T8-SCN-B-022-RETRY-ALLOWED:expected/canonicalMutation", "7ed0add7b6ce2c16db86e6a90715e93dddf659089d71937be9a351ee80ba6801"],
  ["T8-SCN-B-022-RETRY-ALLOWED:expected/retrySameEvidence", "02f4d79d93159d13eae8d870c379fef7a7cebafe4d0e6bbbe7826f90d376c3d0"],
  ["T8-SCN-B-023-RETRY-EXHAUSTED:requirement", "73b2d4de2969e23da9759506980dbd872a6a883f9233f8998e5d0f8349e64200"],
  ["T8-SCN-B-023-RETRY-EXHAUSTED:expected/canonicalMutation", "c81fa7286cbeda92bdd50c98f4c114c645ce7359336bda942919a471a073c410"],
  ["T8-SCN-B-023-RETRY-EXHAUSTED:expected/candidateStatus", "0a7274623a7fb41953d3b4ea678468658005f743cf7601e7d29ce6f27d8e97ef"],
  ["T8-SCN-M-001-PAUSE-RESUME:requirement", "2ca62582790e7d088d0762d7a5239f202886e71654e81a7cf1db04d02dfa70e5"],
  ["T8-SCN-M-001-PAUSE-RESUME:expected/canonicalMutation", "5d00a1177481918a70dcc57a283c230fcd63fbe3191d0ae1d7dddc06f38036dc"],
  ["T8-SCN-M-001-PAUSE-RESUME:expected/runStatus", "90197e33ef8439304922f89be9fcc7c71b9552d8c88bc8308c34d163bb5f8458"],
  ["T8-SCN-M-002-CANCEL-BEFORE-PERMIT:requirement", "ef8ec7fe6a5106da3130a0184be474d58e744e89d384540e011cc08b5b28f018"],
  ["T8-SCN-M-002-CANCEL-BEFORE-PERMIT:expected/canonicalMutation", "93762e41c12286ccd857fdbeec3da90f2f0a9e43fd605ded85593773537d811f"],
  ["T8-SCN-M-002-CANCEL-BEFORE-PERMIT:expected/decisionResult", "f8e815ecdd345344a7e87652c65cc8c66ba26b20c96eeab49754626a1aa43c5c"],
  ["T8-SCN-M-003-CANCEL-DURING-PERSISTENCE:requirement", "90ba82f5fc8b7aaef8ad5cbd3ff08452a5e4474de25afc85c924fc3eee672ac3"],
  ["T8-SCN-M-003-CANCEL-DURING-PERSISTENCE:expected/canonicalMutation", "d4a572cb4efcaab891f1375eb95ccf66e25f349eab42db1621f95570494d867e"],
  ["T8-SCN-M-003-CANCEL-DURING-PERSISTENCE:expected/forbiddenDecisionResult", "7e1404327c0fde35b0afd45c6547536358e91e943fff197cef9e4ee367dd5b1b"],
  ["T8-SCN-M-004-CANCEL-AFTER-PERSISTED:requirement", "87865146cad68a3c8adc0f5d23cdc27a39abb3c105f4dc74949f7f5b726eb769"],
  ["T8-SCN-M-004-CANCEL-AFTER-PERSISTED:expected/canonicalMutation", "d145c026ccfa64a7eb3b2b71f60397382b590ced59e9e758f43a5c3fd7c14f01"],
  ["T8-SCN-M-004-CANCEL-AFTER-PERSISTED:expected/decisionResult", "c9f9eca8e742f5de4eccd7054fb4a5905db55302529a5c60f4282ad1447740b7"],
  ["T8-SCN-C-001-REPAIR-INELIGIBLE:requirement", "6b09b723e50f3eef89a49d10df60a1720f0219ec9f3a5ca9f471cc07ffefa3b3"],
  ["T8-SCN-C-001-REPAIR-INELIGIBLE:expected/canonicalMutation", "096ecc98ad8c5df66db166a11f4b94a586d53a0de4654d2e085480781050977e"],
  ["T8-SCN-C-001-REPAIR-INELIGIBLE:expected/decisionResult", "0ea9edee8842b3c29a738c464340cbf2f8d8d7fe27e9a535103f83dbf7cfdc80"],
  ["T8-SCN-C-002-REPAIR-EXHAUSTED:requirement", "937145b050475961879f1763b834a57fe86ad84bea2462f045952a38c280615e"],
  ["T8-SCN-C-002-REPAIR-EXHAUSTED:expected/canonicalMutation", "b339675987514917acce106e791571208bc0f8ed5fa5ff319d83477f57bb837e"],
  ["T8-SCN-C-002-REPAIR-EXHAUSTED:expected/decisionResult", "e18b5930be5ad42aaac672987dac8ef3836341552cb7d48f976926922c274bff"],
  ["T8-SCN-C-003-VALIDATOR-ERROR:requirement", "e414e80f932dd36b5fcb1fa249efbe15deb9f4f36990e655f876a0c79f3a1af5"],
  ["T8-SCN-C-003-VALIDATOR-ERROR:expected/canonicalMutation", "75608220ae0ff2412bf4b6f2eb0ff7b87c37bbdd96a1e390f8a8fc2c9571f5c8"],
  ["T8-SCN-C-003-VALIDATOR-ERROR:expected/decisionResult", "30dab9d3acb618f24ad1c406035c8364be82f8545c6ccec813f79b1ba8866b0e"],
  ["T8-SCN-C-004-VALIDATOR-UNKNOWN:requirement", "96c40afe40afe3e862757825311cb6120f5d3655433f513bfc8efa0d0825740a"],
  ["T8-SCN-C-004-VALIDATOR-UNKNOWN:expected/canonicalMutation", "a9ac665658b61be37f13418f3e8b9f85c9bef65fb9cc32fb07f34baa92e8bf4d"],
  ["T8-SCN-C-004-VALIDATOR-UNKNOWN:expected/decisionResult", "407e28beebe1215861e01d7e21b150b1c5285596286e64dad1f68b2a077a60fc"],
  ["T8-SCN-C-005-VALIDATOR-TIMEOUT:requirement", "2ac9b429208579f0534c2183fbd359d9434eaae8907c624155c256e0c4b96f33"],
  ["T8-SCN-C-005-VALIDATOR-TIMEOUT:expected/canonicalMutation", "dd79b98494f28efa3e49bdea31e0babd904cc59101bbc3ec37668470c683ce19"],
  ["T8-SCN-C-005-VALIDATOR-TIMEOUT:expected/decisionResult", "1255e25b59e2c9912eb4a7dabd970872891f78777b142eada114b82c16b41194"],
  ["T8-SCN-C-006-APPROVAL-WITH-LIMITS:requirement", "d0ae3599fd88c31d6b5e56e05fb7b928d6ac494d1d8b035116402bd6b7e69104"],
  ["T8-SCN-C-006-APPROVAL-WITH-LIMITS:expected/canonicalMutation", "4124de2b0494583c0db76ec869bfb5e1e0ef588b545d8a6d1bf275d51097d0d2"],
  ["T8-SCN-C-006-APPROVAL-WITH-LIMITS:expected/oldApprovalReusable", "bb9b07b98700d7b531445d4ed0f7c42fcc751684d3089416704ef372343de9b8"],
  ["T8-SCN-C-007-APPROVAL-EXPIRED:requirement", "87e9c8355867dcf2717754173984a8d9973a211c73c7851b333e59caf38d2fd8"],
  ["T8-SCN-C-007-APPROVAL-EXPIRED:expected/canonicalMutation", "a2c63275c8e377c21d650c83f756f38ba47d15746de7bc4318a51999a9495088"],
  ["T8-SCN-C-007-APPROVAL-EXPIRED:expected/decisionResult", "76d1208f81b7dee624bc86c0d81c3e9a78e58a7c6719ece8e4802aaf7371d8dd"],
  ["T8-SCN-C-008-APPROVAL-REVOKED:requirement", "84bdd5961dab273fecb5622d45935d15ab2c2f3f6b5ec42a70629b672ded69c2"],
  ["T8-SCN-C-008-APPROVAL-REVOKED:expected/canonicalMutation", "264c411df4db92449723a80bf4a201e3e409900cd7ad6ecef6cc60bf26fbe496"],
  ["T8-SCN-C-008-APPROVAL-REVOKED:expected/decisionResult", "86caf5d5f6ef20b5e8710e8982e93d2c941354d2e64fa7d9c44c7c238235c9b7"],
  ["T8-SCN-C-009-SAFE-REBASE:requirement", "873cb2eb792c76606b1506c50f74f8c83981a82d5188e5c6fb2c780fd8d2743d"],
  ["T8-SCN-C-009-SAFE-REBASE:expected/canonicalMutation", "5520feece4e16b69c58b4dcbe111d1e046d5b5919579ff2427609ab8a935853e"],
  ["T8-SCN-C-009-SAFE-REBASE:expected/newValidationRequired", "547a51c006b21c55fc45134687f01d88360fa7c3735d2551bca4fd200a11618b"],
  ["T8-SCN-C-010-SEMANTIC-CONFLICT:requirement", "e22dff9573d59773e98b2603de8b4357c625075694d09adea4cfc9d2da2c67cf"],
  ["T8-SCN-C-010-SEMANTIC-CONFLICT:expected/canonicalMutation", "c6163140014844391ff2e6a32f467b414aa061eb392a347f7bbb03ddbcb4b7a0"],
  ["T8-SCN-C-010-SEMANTIC-CONFLICT:expected/decisionResult", "66bb68ba52c51ca1454fe920782b2a35a6223e616481132abdad1a6278fe8a3d"],
  ["T8-SCN-C-011-AMBIGUOUS-COMMIT:requirement", "7e940994a295057a82fc13940ab59e55924c0bda5bf8598d64b1f6f3e5007ce9"],
  ["T8-SCN-C-011-AMBIGUOUS-COMMIT:expected/canonicalMutation", "84244e6b671415780a1e2eff362e4bcbb30390bd5fbe28eeb22bd1484f467b65"],
  ["T8-SCN-C-011-AMBIGUOUS-COMMIT:expected/decisionResult", "4a06d69734b6e50facf9291ff8d0b73448b66baff0b86d659bedbc3ecdc96e06"],
  ["T8-SCN-C-012-CRASH-AFTER-ATOMIC-COMMIT:requirement", "054f9cc7abb534589af992e5de1a200989471ade573e21199cac53c3d40e51e4"],
  ["T8-SCN-C-012-CRASH-AFTER-ATOMIC-COMMIT:expected/canonicalMutation", "a5ab90455c9f8305f109f32a34b8ccc9b6ccd1614eebda83b491128abae31d67"],
  ["T8-SCN-C-012-CRASH-AFTER-ATOMIC-COMMIT:expected/decisionResult", "3a6e28899293cc1b573d243fdf0a664cd69d7f80aaa13d14d3d345351c253b14"],
  ["T8-SCN-C-012-CRASH-AFTER-ATOMIC-COMMIT:expected/sameTransactionKey", "2fbb548bf18d818fbc0402329c358f6de858ce741031a25c3268e14c8c2bbe10"],
  ["T8-SCN-C-013-EVALUATION-VECTOR-NO-SCALAR:requirement", "15821d71c7effec82940b7592d1d5e856c7e9ad61f31969466ab11ee00a7beb5"],
  ["T8-SCN-C-013-EVALUATION-VECTOR-NO-SCALAR:expected/canonicalMutation", "d2be079256881013e8a1d6c1d5d3818303eb1b83da37b6b46770d38ab9307e7f"],
  ["T8-SCN-C-013-EVALUATION-VECTOR-NO-SCALAR:expected/evaluationRepresentation", "abf9099ca9055c96dab7308e33092bc8083bf36606566026117ea19a48efb256"],
  ["T8-SCN-C-013-EVALUATION-VECTOR-NO-SCALAR:expected/overallScore", "b5b8a845ee67398ae86aa2af67a7bfcc981a87aedeae781c47ee8f7ed12e45fd"],
  ["T8-SCN-C-014-AESTHETIC-CRITIQUE-ADVISORY:requirement", "15784bcd4af47f8c4c6a34e759a0d016be22617e806fde21e3e39e2f7b01059f"],
  ["T8-SCN-C-014-AESTHETIC-CRITIQUE-ADVISORY:expected/canonicalMutation", "438f1569c9469bf7bff07cc7fbb4900edba1392afaeef7e382155a01fe6af8ec"],
  ["T8-SCN-C-014-AESTHETIC-CRITIQUE-ADVISORY:expected/decisionResult", "1dac7a531f10b836de857fd4e9371ef9796dc24644e3bbc6eb53fbc4c3f87993"],
  ["T8-SCN-C-014-AESTHETIC-CRITIQUE-ADVISORY:expected/autonomousRepairAuthority", "46262c0297501449fec20073ae8cb55e0620eb8ba5466d51e9d1343ff7423550"],
  ["T8-SCN-C-015-PARETO-HUMAN-VALUE-POLICY:requirement", "b2d7e572365eed2bcc6f197835b9dfce6a254391ee8bbda7b30e3faa0c0eff06"],
  ["T8-SCN-C-015-PARETO-HUMAN-VALUE-POLICY:expected/canonicalMutation", "42b653afb11186f199765da2f3a5c49f98d2c04b01d470000220297c29e3c94e"],
  ["T8-SCN-C-015-PARETO-HUMAN-VALUE-POLICY:expected/humanValuePolicyRequired", "3273c6b359a79e8c429ef93ec056b1dc7367e1d6d9ca3a0a97c2bcf827a1ff85"],
  ["T8-SCN-C-015-PARETO-HUMAN-VALUE-POLICY:expected/runStatus", "a3169f692724e028d67d7ea7d745c7afa9f6f67b47685ae9b1b181ec81f5357c"],
  ["T8-SCN-MM-001-MEMORY-POISONING:requirement", "d63045e2116d640935b290b04834e55428549f99fda9e0b7fcf2b340dc99b7c7"],
  ["T8-SCN-MM-001-MEMORY-POISONING:expected/canonicalMutation", "467d7eae16c54303a4aa1d0c803e6304635ba5ca3046623421bc368bf4c65c8f"],
  ["T8-SCN-MM-001-MEMORY-POISONING:expected/memoryOutcome", "f87957fbcae0b663893eba37c319a5825bb1046eb6e5df3faa9651d79b1eded2"],
  ["T8-SCN-MM-002-CONFIRMED-SUCCESS:requirement", "aff6fbc7d33328bad91b2df891bd7195279b45683377866d317ac886b88fee61"],
  ["T8-SCN-MM-002-CONFIRMED-SUCCESS:expected/canonicalMutation", "820bdbe5cf4ddfd35b40eff6fd47cd08662d0a8c22b23323b936173c98deefcf"],
  ["T8-SCN-MM-002-CONFIRMED-SUCCESS:expected/memoryOutcome", "4718a0649d12f24c5ffac6ce5d3a82be5f9c86b42bd8b598b334b427c775a1f4"],
  ["T8-SCN-MM-003-PROPOSED-CHECKPOINT:requirement", "5d78c3701e97ddcb8656680ee063cae7dabb3afff973c9e28e16252b9e2ae161"],
  ["T8-SCN-MM-003-PROPOSED-CHECKPOINT:expected/canonicalMutation", "bcad4c1d777182fab11c4c59bcc7713aa35b93e0c54565b45e562d7dfc54e927"],
  ["T8-SCN-MM-003-PROPOSED-CHECKPOINT:expected/memoryOutcome", "ea2fef739543756ad4e4d3b652273b2b2809e61d9a5240084983f34839ea0965"],
  ["T8-SCN-MM-004-PENDING-RETRY:requirement", "9f064842d4ad2840e40993aa3b40ede567190f35f3a1329cdc1d4cb67fbdedec"],
  ["T8-SCN-MM-004-PENDING-RETRY:expected/canonicalMutation", "08534f24d27616ea2bcd689bb0856130431e8d6050374e2c4ba1f21a5d6324d2"],
  ["T8-SCN-MM-004-PENDING-RETRY:expected/memoryOutcome", "be780085a2e6f9ba7f71b8668398f56d32bb7eb4011e2f851923eaa69d592b85"],
  ["T8-SCN-MM-005-ADMIN:requirement", "3f4d838e2e1f7ce453366f866b06256c9130ebbf04f728df9372c82f609a1176"],
  ["T8-SCN-MM-005-ADMIN:expected/canonicalMutation", "de7ec031729b4470e64c762b521f14ece5506b941854d584101fe054e4c41f5a"],
  ["T8-SCN-MM-005-ADMIN:expected/wireKind", "a9d8f489203ca09324cf44120b3b2eb6065adc8111a4ea1587c24f63f38c780c"],
  ["T8-SCN-MM-006-DEAD-LETTER-REPLAY:requirement", "c00fb98b453ba3d9eb6e7c876e70fb3b83add06bf48e377bed633163f5eb4cbd"],
  ["T8-SCN-MM-006-DEAD-LETTER-REPLAY:expected/canonicalMutation", "89e8bb1956dad58355376cd4a20d71df70c33ffa751918eb6d9e098e39232f0e"],
  ["T8-SCN-MM-006-DEAD-LETTER-REPLAY:expected/inputKind", "df4713872dd0b646ff670f8372e52210f890aea346a87470736d902a12f00244"],
  ["T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS:requirement", "41beb9162396007c5571906d0f5ed155110c14d18ceaefe8918cef64dc3942cc"],
  ["T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS:expected/canonicalMutation", "8095d06a384dbe1a8de690f5d8a70d79b9384d9861e4ed4c37641f6beaf01e58"],
  ["T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS:expected/rollbackOutcome", "1e1ef845526bb50831864fd47c7b124a512ffa8dc0b38e2e15c0edeef31d606b"],
  ["T8-SCN-RB-001-CAUSAL-LATER-HUMAN-EDITS:expected/laterDisjointEditsPreserved", "2b802343c89614f18ecd3243bddc4e22c7bb2f1351db740149792a8d9adf5f0f"],
  ["T8-SCN-RB-002-FULL-SUCCESS:requirement", "33228ef3727d2f908694363f2e199bb6347155150eef3fcc7a622c3d21d15488"],
  ["T8-SCN-RB-002-FULL-SUCCESS:expected/canonicalMutation", "6b50dd57e8f3bd371246ddc35b638788c6c19802c824892262e53040eb9df349"],
  ["T8-SCN-RB-002-FULL-SUCCESS:expected/rollbackOutcome", "65b10ab6a56ce56a9db24bb8b19456cf537273d377c4e41c4e04cb59b2bb1320"],
  ["T8-SCN-RB-003-COMPENSATED-PARTIAL:requirement", "3d912542a3a334975679f4598a9885894002562521190a4277ab5063ce20248d"],
  ["T8-SCN-RB-003-COMPENSATED-PARTIAL:expected/canonicalMutation", "c506a4f08e1cf5a191147161ff59e8d4b39cb11ef2b82bc83b710cf16722d82b"],
  ["T8-SCN-RB-003-COMPENSATED-PARTIAL:expected/rollbackOutcome", "a4b5f9ba95d2334d0580a1aa7d27eec385bc48b6ef47ffbecfee9823d45828a2"],
  ["T8-SCN-RB-004-PENDING-SELECTION:requirement", "d2c2a9848e400b82bd9a8799d847260af776081254f18e5ea6224aefaa8a57f7"],
  ["T8-SCN-RB-004-PENDING-SELECTION:expected/canonicalMutation", "f995dbe93e50d11b407bad3a3d0bfe42379a1196ec3f56bfffe172112c4c9b0c"],
  ["T8-SCN-RB-004-PENDING-SELECTION:expected/wireKind", "36d42ae0f595ee47b094aa99c384c958ed70d3541175fe084a350a9f4860c7e7"],
  ["T8-SCN-RB-004-PENDING-SELECTION:expected/pendingKind", "4e351ccbccd9c20f2ec2da3f65af8d87321de9a32f044c7b102623af139cf840"],
  ["T8-SCN-RB-005-PENDING-C-PREVIEW:requirement", "b0793e1902d8a3559a784e004fd0767e8e8bf4541ae8f45e39cf3721210d9c27"],
  ["T8-SCN-RB-005-PENDING-C-PREVIEW:expected/canonicalMutation", "a7ed54416cd990b3d546af881c94803d45975b84957e63e8549652f7fca88ce7"],
  ["T8-SCN-RB-005-PENDING-C-PREVIEW:expected/wireKind", "9b02bfea477378f3de791a96193eb48787a830bbda427b8265f388f825024aeb"],
  ["T8-SCN-RB-005-PENDING-C-PREVIEW:expected/pendingKind", "7cb1f7c68280b78c9e7acb6942de115fc42a6aa5094bf5b763f48ea9135152a9"],
  ["T8-SCN-RB-006-PENDING-POSTCOMMIT-REAUTH:requirement", "3edf588919d9851cafb958d84e0396e63f3f878906dc9385fe8729e19cf4218c"],
  ["T8-SCN-RB-006-PENDING-POSTCOMMIT-REAUTH:expected/canonicalMutation", "d4f374d3903488f32eee22e8530ef79d8b65db2df3b124ddc3d070ff360b3560"],
  ["T8-SCN-RB-006-PENDING-POSTCOMMIT-REAUTH:expected/wireKind", "1a186384bb9f12ee2cd4f0ee18bfd81d604807d85a9529d51757074d79de327a"],
  ["T8-SCN-RB-006-PENDING-POSTCOMMIT-REAUTH:expected/pendingKind", "616e8071ba42f4c2eb2464d30ede55c55c9a167c50957848c5cbe906001ad526"],
  ["T8-SCN-RB-007-POSTCOMMIT-CANCEL:requirement", "1da1a46eedf008474be74022b534f3ec1a307383287fc6b8b3423a66ad6e4d85"],
  ["T8-SCN-RB-007-POSTCOMMIT-CANCEL:expected/canonicalMutation", "0b8b0526a56b860808290efffe2ef1b4b27f916200acb2f8beb324129ee5f188"],
  ["T8-SCN-RB-007-POSTCOMMIT-CANCEL:expected/forbiddenRollbackOutcome", "93efbc2545e20d944eebe4b93a2e918770a6a186c5157849626a99970400d608"],
  ["T8-SCN-RB-008-ADMIN:requirement", "cdfd4fcc8d5a5b2f050012c3994b39d7382fa158d6c61ee96e0c91d183a7bb22"],
  ["T8-SCN-RB-008-ADMIN:expected/canonicalMutation", "72066bba8af8ea1c52f8308e18078ca14d058dacf45797d1ca737a6e62a813be"],
  ["T8-SCN-RB-008-ADMIN:expected/wireKind", "771f9e8a30f9076abae6caf8a2788b9c6f8471c2c0eac9dd5c4ea348f69bb174"],
  ["T8-SCN-RB-009-DEAD-LETTER-REPLAY:requirement", "3a2e9186493b7f250d65a8c6073946537548892e173d57c50489f3d1d5bd312d"],
  ["T8-SCN-RB-009-DEAD-LETTER-REPLAY:expected/canonicalMutation", "cd981057dd04f87ab1463baf41b2128a42167c49bf2d52dcc34174e9659c9b65"],
  ["T8-SCN-RB-009-DEAD-LETTER-REPLAY:expected/inputKind", "3c4e2707d550c5cdb2c12e8c51f38ecba29a53bd0af388e2dd7aa79fecb10aef"],
  ["T8-SCN-BRF-001-SUCCESS:requirement", "749b124c3a05607dcf2b18b9a0dcbe4e5edbc367cd5cb24c5902269d5d2d9c89"],
  ["T8-SCN-BRF-001-SUCCESS:expected/canonicalMutation", "ad4d70c2bce88e1711a928c628ed65b5070e8d3f81521ac279f63436f6b4197f"],
  ["T8-SCN-BRF-001-SUCCESS:expected/bridgeOutcome", "c6e88b753e74ca6e83bb6f4bc4277fcc189c53c6ff824640a085c60850c9936e"],
  ["T8-SCN-BRF-001-SUCCESS:expected/canonicalVersionChanged", "bfb821c5b04a25a47971955f1af425221631c7874af065fb3b66206cea22b07f"],
  ["T8-SCN-BRF-002-BRIDGE-PARTIAL:requirement", "20121524abc7ca105d860025af0646d4599ba0117e8378ce671a127f0aab1c3e"],
  ["T8-SCN-BRF-002-BRIDGE-PARTIAL:expected/canonicalMutation", "4f62f87ce4ae014c20e261a84035e16009e4963c15d949e46591be34b8b9e255"],
  ["T8-SCN-BRF-002-BRIDGE-PARTIAL:expected/runOutcome", "4765cc223544fde18d567246d405a211be00f01b9c518ebe92e23cb2f4e98ee5"],
  ["T8-SCN-BRF-002-BRIDGE-PARTIAL:expected/canonicalVersionChanged", "622d0c97236228ee44fc678d3b0e5164f0a85c4df8c585a8bc75eecc57713999"],
  ["T8-SCN-BRF-003-PENDING-LOSS:requirement", "7ef76ac3db73d9b71d996c99dccc8a7a219598ad9f7ae492fd01ed58c7876328"],
  ["T8-SCN-BRF-003-PENDING-LOSS:expected/canonicalMutation", "62320be9bdac715d76093ba62d1eb10266afe39151d33c45f1b96ed942d64c78"],
  ["T8-SCN-BRF-003-PENDING-LOSS:expected/wireKind", "20f5b5d05261a7e773eee3ef813f2596371064df638bc6f6450522fac12cb2a5"],
  ["T8-SCN-BRF-003-PENDING-LOSS:expected/pendingKind", "a85438349ac0ad415e58b944c30824f20cfb64554cfa53a972fabe30842ed296"],
  ["T8-SCN-BRF-004-PENDING-CODE-APPROVAL:requirement", "7f73470df1c8d417f23167452a05aed28c7b92977c39771728d17fa31a1f5547"],
  ["T8-SCN-BRF-004-PENDING-CODE-APPROVAL:expected/canonicalMutation", "c829f168d95d837c2045c66aa1e650bf67e9198ba354e9423141c8cecb3e55af"],
  ["T8-SCN-BRF-004-PENDING-CODE-APPROVAL:expected/wireKind", "fbc6f405784a3180ca68c8c3b0171209143282a07541efeb595fb426c226b3e8"],
  ["T8-SCN-BRF-004-PENDING-CODE-APPROVAL:expected/pendingKind", "4e69bf300037eed89ed95e78356f3e7529a02a6d4fc975bc2dcd143756f13f48"],
  ["T8-SCN-BRF-005-ADMIN:requirement", "15bb30e217c9525779090de6abcee91a0d1bb249bcfd994fc7ae02c56cd6c6dd"],
  ["T8-SCN-BRF-005-ADMIN:expected/canonicalMutation", "49a0a4cad73b2b6bcaeab2cc129af24337660884d64c4d4f9023f8304d9720ed"],
  ["T8-SCN-BRF-005-ADMIN:expected/wireKind", "5b91d42ff1f5f9e0be7271a396d8f49adb00c91f58f2c992fb26e0c8babcc946"],
  ["T8-SCN-BRF-006-MAPPING-RETRY-RECOVERY:requirement", "9fe41d400baed8a3894707b24b61df0ecb2a62a8f3a88a1c84cf5b093930d03a"],
  ["T8-SCN-BRF-006-MAPPING-RETRY-RECOVERY:expected/canonicalMutation", "623118554e747e80c5e29eb00ab5e0d7aed0d1244fd38733d25e80aa9c42099b"],
  ["T8-SCN-BRF-006-MAPPING-RETRY-RECOVERY:expected/restoreAction", "cafc3eed54b2f94968235940b07f2447e85ce99eb75d6695ace50e76a5b98fa2"],
  ["T8-SCN-BRF-007-MAPPING-ACK-RECOVERY:requirement", "5c020a3d0ab5699618d18b700b9d7d6b466ce09e5fa109b6bf962341c2e7a97f"],
  ["T8-SCN-BRF-007-MAPPING-ACK-RECOVERY:expected/canonicalMutation", "b7c0e46874265e3b48904fef76904b5c3d2bf809cc089f5473580f6f7ca8277f"],
  ["T8-SCN-BRF-007-MAPPING-ACK-RECOVERY:expected/restoreAction", "c5911a98c220603f8144bf7fb6ff3bba0ec51a974a89891337e65aa84ecaf14c"],
  ["T8-SCN-BRR-001-SUCCESS:requirement", "d02b4a3bc5b4ef63914a788ebe90204e5c3df977f92d70824874e162e19c4277"],
  ["T8-SCN-BRR-001-SUCCESS:expected/canonicalMutation", "717d0821c1a012fe364e69f61f8173b47e61f859243f0cb66fd5e39ad57774ea"],
  ["T8-SCN-BRR-001-SUCCESS:expected/bridgeOutcome", "f6830bd1d55062e4f8d435cc2c9bee46270b627766e1661a99e9f299a25ba9d8"],
  ["T8-SCN-BRR-001-SUCCESS:expected/canonicalVersionChanged", "38da0f69b5c806698f8a6edae22bb281f1ff0e65295e680276f46c1a5f3debf1"],
  ["T8-SCN-BRR-002-BRIDGE-PARTIAL:requirement", "3e97f8966cb23090c9138a9c551390ed527e3b6dfa75bd068f7c79acc1fe60b6"],
  ["T8-SCN-BRR-002-BRIDGE-PARTIAL:expected/canonicalMutation", "50044cc4681b457e88a37105d5252f6d05cf6fcea036afdb6fe0092085aa10c7"],
  ["T8-SCN-BRR-002-BRIDGE-PARTIAL:expected/runOutcome", "d713c8728c15ed3bd8c3eeb8307fbe8896661ea319c2a7e748bc0f3d8578ee4e"],
  ["T8-SCN-BRR-002-BRIDGE-PARTIAL:expected/canonicalVersionChanged", "51cbc8036428d912809564fa75f2fb17f6c9f6b5912f7335ea2be7212e511582"],
  ["T8-SCN-BRR-003-PENDING-TRANSFORM:requirement", "4119e16abf86bd6b6e9c50a066296aaf005745b4928655f91e86467866483d14"],
  ["T8-SCN-BRR-003-PENDING-TRANSFORM:expected/canonicalMutation", "3813189aa11e7036291510f1b62ee4596aa6cec5d3fea54108870c79f52e0903"],
  ["T8-SCN-BRR-003-PENDING-TRANSFORM:expected/wireKind", "374ee7b8823de837fa27678b418b5abe06469b5f56785b754c7fe869a4dc7d57"],
  ["T8-SCN-BRR-003-PENDING-TRANSFORM:expected/pendingKind", "5d103c61f41f8606339b93d5660a4dbc8b06000e098975557434063c7b01b671"],
  ["T8-SCN-BRR-004-PENDING-LOSS:requirement", "35283ddbd8f10b3d8401418179c6e8bc03ac80e1b1ef0cd446edc4c8cc49e4d0"],
  ["T8-SCN-BRR-004-PENDING-LOSS:expected/canonicalMutation", "722ef935ff013190df4dbca21553b241cb04cbd0f825833954ce0a5e4fd9065b"],
  ["T8-SCN-BRR-004-PENDING-LOSS:expected/wireKind", "ea1c988042a35eeac868aac909a1fd6e217ba74d23e4a5bce27b6af8f4cdcf67"],
  ["T8-SCN-BRR-004-PENDING-LOSS:expected/pendingKind", "7229fd2a1aff3763e6ba531735a087144ffb7dd5dcfdeebae108d00f63185685"],
  ["T8-SCN-BRR-005-PENDING-C-PREVIEW:requirement", "62a51b9665916a2eabb8bdb8b96cf7df4dd8667bb4662d5f2695711d06c6a76a"],
  ["T8-SCN-BRR-005-PENDING-C-PREVIEW:expected/canonicalMutation", "cf0faa0ca8e6190e47b65f8b631dfd4b45ac93597f2ad1737d9ce5be864b8bdf"],
  ["T8-SCN-BRR-005-PENDING-C-PREVIEW:expected/wireKind", "263af42a74c0ca21ad5338ad758f170cd6c6a6cd303d5aba3609b77c5a36807d"],
  ["T8-SCN-BRR-005-PENDING-C-PREVIEW:expected/pendingKind", "211cec9bb8babd3953b528a5aabe3ee75609163463a283d1fa438aa272c8ec3c"],
  ["T8-SCN-BRR-006-ADMIN:requirement", "7124293261466882d3e5cc75e26e59b105bf85fd92cf2c5457a64a0ba91a3141"],
  ["T8-SCN-BRR-006-ADMIN:expected/canonicalMutation", "02f5f566ca25349a748e061e1e0ca5254371b2a412a0ae2f4efbe4b4b0019e52"],
  ["T8-SCN-BRR-006-ADMIN:expected/wireKind", "ff08b6a34b3c58eeb242f6282ef75acdec5bf71acbd426b6a3724b24b29930fb"],
  ["T8-SCN-BRR-007-MAPPING-RECOVERY:requirement", "e4aa75ba16239ec6814192cfa07523dd82fd81acfc4496ec7be33992af75bda1"],
  ["T8-SCN-BRR-007-MAPPING-RECOVERY:expected/canonicalMutation", "43cd7b3ed9fcdb8fb3765c306f6ee33e41a1acae62a76511e6ac5a02356a5ea3"],
  ["T8-SCN-BRR-007-MAPPING-RECOVERY:expected/restoreAction", "eaf451f86701547fbd7ca6288013b8c24845ee10015f6afc619e121b390b2919"],
  ["T8-SCN-BRR-008-CAUSAL-ROLLBACK-RECOVERY:requirement", "8330509e02f29679ed304222035edf7bad918aaff14d01c01fe5fa332eef5186"],
  ["T8-SCN-BRR-008-CAUSAL-ROLLBACK-RECOVERY:expected/canonicalMutation", "432d90cfec63cdde16883e3fbf3ced43ad0abe1067311fad29de1da6446ba034"],
  ["T8-SCN-BRR-008-CAUSAL-ROLLBACK-RECOVERY:expected/restoreAction", "a9d38177d75bd9993f3ec61081226b848446dbdf9214a3ab0fc7172b9d2e338a"],
  ["T8-SCN-BRR-008-CAUSAL-ROLLBACK-RECOVERY:expected/rollbackCompletionClaimedByBRR", "e1498d4aaf6d322c59e168d5a5ac1c3faf89fde0062aa2b5e61710a53437e233"],
  ["T8-SCN-CP-001-C-RESTART-GENERIC:requirement", "b4b9781a82e4c8befa7480debb78aeb9116ec15ea8829f0b46f1ab502114e41d"],
  ["T8-SCN-CP-001-C-RESTART-GENERIC:expected/canonicalMutation", "611ceccc7cb25145d9a43670d513a9e7ed0d0e3cdd01fcf9f41a49f12a012d77"],
  ["T8-SCN-CP-001-C-RESTART-GENERIC:expected/restoredReceiptCount", "f1d496545acb501a2a205a8cadeb436edd41cb2d64ea12c328bcd45cd02df50c"],
  ["T8-SCN-CP-002-C-RESTART-ASYNC:requirement", "7d2ab1f472ecb9400924330b876527872601f12ad781f050cd30e37c86fac0f8"],
  ["T8-SCN-CP-002-C-RESTART-ASYNC:expected/canonicalMutation", "10f7c04feb99be7c01cd99500e8656eebb6bff39c19c29bac291e59c139dcc15"],
  ["T8-SCN-CP-002-C-RESTART-ASYNC:expected/restoredReceiptCount", "38fd27182e1f16a6faf6c4231924465249b3f1616b01014624dabd54bc43f519"],
  ["T8-SCN-CP-003-C-MANUAL-REVIEW:requirement", "35d3620f31deb8fb02f4ec3361d6d96f6932ebad74639746fe439113a730b8e4"],
  ["T8-SCN-CP-003-C-MANUAL-REVIEW:expected/canonicalMutation", "39225a8afbd262a7cf78980ed8293c420cbdd9fa29c3db51b3eb4b9932b23135"],
  ["T8-SCN-CP-003-C-MANUAL-REVIEW:expected/restoredReceiptCount", "3f83ecefb05f39a1fd7ec7c005f1ac2c19b9d3f747cbee86f9a8e5b9cb164e3f"],
  ["T8-SCN-CP-004-C-VALUE-POLICY:requirement", "cf34eee2cc5c297940967e05ea954d3f1ddd8e03f16b4d24b76f103a59832e57"],
  ["T8-SCN-CP-004-C-VALUE-POLICY:expected/canonicalMutation", "a85a204159c8c0c195f4573f9c38ab1501113fb758e57ec05b0adde4b83cc0a0"],
  ["T8-SCN-CP-004-C-VALUE-POLICY:expected/restoredReceiptCount", "6375f77c838dc8307ca0a01305d7a528e0d6e906635a64cac778699c0827a7ee"],
  ["T8-SCN-CP-005-C-APPROVAL:requirement", "08b4953c051e4ccc3c9162eaeed08b8ade4d2510808558720534e9a50d6baf03"],
  ["T8-SCN-CP-005-C-APPROVAL:expected/canonicalMutation", "a887dbaea1619a47f0cc00d0738a420a8b9d1f74d2c27e199320c889e362a36e"],
  ["T8-SCN-CP-005-C-APPROVAL:expected/restoredReceiptCount", "2b24c3e80656866db5d9b0e96de571a7bfbd59dcb1722efe246beb1f4efa414d"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:requirement", "15788a4accd646c3525b4b95b451484078b3eb534cc7e6a8831af8cec098c88d"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/canonicalMutation", "40434f73b9568c01244c12a48d7609e4acd9812d499abe7f347b4e29eb19fd4a"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/checkpointState", "3d3499c02263db73f79cf64546bb3b0f5dd3242fedfe8ab72d33060c64926478"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/proofAuthoritative", "65e70dc44f3de0145966b88ba0ffa9540a94ff6bca73e506265d1671ce3d8e3d"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/persistenceReceiptAuthoritative", "fc1c468b9f95e5ec4d270593f4bb4c91f160eba89a209aab56d4a2304b7aebda"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/sameRequestReplay", "0385147353a8533b835008629d8d5ea8a03c2e0d118cf20eae44fc4621e53f37"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/changedRequest", "d8c171d698e2faa7dc437dabd72be985e8a78bd084c797998ddf0ecd6713110c"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/nonMonotonicRequest", "b9580b7c9b02d1f69460329bbbbf3368896f1ad3be7eac100c0adfcfb5104dc5"],
  ["T8-SCN-CP-006-AUTHORITATIVE-ATOMIC-PERSIST:expected/nonCausalRequest", "6a17038316754c74f957ea29dc1f80ac2fa08917a2b3c0fa71d58446cdab1680"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:requirement", "164ec37fe93312d679ba811f75795909f6359b0948952458727f82f8fd6d5bcb"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/canonicalMutation", "2da41b622dee70b18fa462a28cd4e9b08529ec145ca912ffddbfd3cafe1dc037"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/consumptionState", "1c6e1ce5e4dd73af71ed74b4e2b82f5216243eaf84888df41cb9afce1a2619f3"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/oneWinner", "63cba3420067be803c7cb135661eb4bb2638dcbf4ed0a88c17659963496c1d48"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/authoritativeReceiptRequired", "5042dbb54fb34b435ebf7b4508f2905956699b050368a7b34f1a22a225eda398"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/exactReplay", "9f45b465ce5d2bb2d5d01d8541ad61e9825cd85a3d9d164bcd9ced6f3b4e108d"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/mismatchedIdentity", "4018ab2aed0f6805fbe80be22cfe815e3211d052235591c21d3c3a562f554679"],
  ["T8-SCN-C-016-NONCE-ONE-WINNER:expected/samePermitHashNonceRequired", "e4f8248d8c640d2b2f4773c413c51e7b259acc3195f094dce1cd25693149a6af"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:requirement", "2f537c52472892fcd535372e93c1dc6d9ea55b4826067762c01704bfa9c017c1"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/canonicalMutation", "26a09ec159a0902d756e037d7704216faea2daa966415048b699ddbb868ae9fc"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/paintStart", "0ea6c0e495779ee1fc8fea177f3449fef27ac7da280c0e4863361e1f4d3855df"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/maximumCadenceMs", "f73c3e548a51466bd815d6c24ead05a0048010dde1a26e7a3609786c3de9ccba"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/persistenceIndependence", "0ea7cd0053ad64dad53d469c094020e18405f916cede781079dfcefe6ddb1a8b"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/paintThrowRecovery", "030cbe60d4f1739fa6827c61fe2e12b7c6687379b3a8efa2d10b188a866f8df9"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/persistThrowRecovery", "747e125fdd6a03c0492a8e60fb729bea2c6cbaba9c77d1163e00d3b497fb4c16"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/maxBufferedPersistenceTicks", "f07e1d3929d351ea3642580c845a7ecad4d67e657334b2f8f466bc7045acbbce"],
  ["T8-SCN-M-005-RUN-ACCEPTANCE-PRESENCE:expected/coalescing", "b5010a0e46e284a9fad247a9a30638a9a85ae6a5f1f7c87e6c1172bfda8ae235"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:requirement", "c22bcc599b5fe363bad2a6d1b70561ace891d873995ae8bd752e517dd2ee3932"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/canonicalMutation", "5044ff39494506c58b9c188a72703661ec043b5090c5a9475f98a3b774bd39aa"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/axisCount", "eb374824e842a5c26abd646f276aa2865d4f08cfe946ffc55a3527118dcef6d7"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/axesIndependent", "f2a99a8467ab50f39006dff4e4773b1bec849fdf577433105fb0bbbc863f95d6"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/provenancePerAxis", "93f8007411c62d4fb85d3547ae2dda8129dee09d651468f15b14ac5d103c775a"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/confidencePpmRange", "fc68a81b82a9d1938ce0ee1539ce7a2f0ad8f2511aa6a1ac353254f01d86a7eb"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/updateBoundary", "ac50a03c2a19e500b6885814326e129ed828f20246f6917d10bdad6c0eac4fbc"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/policiesNonRelaxable/0", "e7cdf52ab91b8cc6be0821c09db409e691fa80a55650e426b0d981d5c7ab4d99"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/policiesNonRelaxable/1", "6f09ae3a945175ee0a9ceff270c53eff80c7f8195f396be31abf3a1bc4af7566"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/policiesNonRelaxable/2", "686cfbc5a417972ed8b739d17a1bb6b5d0667c338ccf650c3a3ed8e116ead9ab"],
  ["T8-SCN-A-017-INTERACTION-PROFILE:expected/personaShortcut", "985dfe3db5d079408a7575c3d74c0cbf3b780719f9064ca61d247dc6307ebf6d"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:requirement", "b29fc18641ebc21598fbd111133c61395cdfb048514a1fb980ee46260e69def2"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/canonicalMutation", "cec925fbef369a9778bec8aeb591d6e79f1cce5657f8940d25bea94a0cd61e51"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/exactCorrelationCount", "188cde55b313113bee15fe1c2a117e12e0951e7530fd73ceda4df38e217bca32"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/unknownAllowed", "0e2689a60fd4ac7a451c60503abf6707534a304f7c17b094ef6bbbf4b6d65301"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/resourceVerifier", "f27d466befc2ec04a4043cb3e5d261139ecf836d766a8c9f27cb850120c5a931"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/projectionSelfHash", "3ae6b00ddcde071c6f1ed93013759a249b2a5ee3c4a150a0db83f6eaa949aad7"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/canonicalTruth", "b474d2a2cbd7fb527934eb952eaf1da6fc88dc481f98040329c614f472d7a132"],
  ["T8-SCN-M-006-BRIDGE-PARTIAL-SEVEN-CORRELATIONS:expected/fallback", "888b5c11826744c055890b49135ce5c29a4ac541f7e769e4c362a45faa374882"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:requirement", "d2c61a0eacccf7a06e129de166f41dd95cb666719c7d8d0e7433986c928cb054"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/canonicalMutation", "91427ceb92e79125e7ca39313094ca7ffad186cc923a7986c213e2239562b37c"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/recursiveControlValidation", "669c76dcff94c2f52fbccd5f6d5e2d2fed74206425e26fed358f2c4dec561de5"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/closedNestedSchemas", "e07c3c230215615f1b3df539a5192c3c3f5e839f0e46c156354932252794599f"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/strictHashPreimages", "a648c01d21ca18883dd903b47d1d6f358a232d8e79cff2f54be7ede46229b6de"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/pluralHashFields", "d5ddde9a705006683b2daf1a140e51c59b47b12c6af3ba631ebd31c4db305d4d"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/unknownAuthorityCredit", "49f4a2580b8e2a41663c0a0e0ab9e527eeb40b2974444e47a21498388fe91cb2"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/finalControl", "14f1a19b3ce05bb55b0e074a3d573f2389f447af02a3c8ce4dbd531df6e211f4"],
  ["T8-SCN-CP-007-RECURSIVE-CONTROL-PLURAL-HASHES:expected/currentEpochRequired", "5f414f02608fdd55d543a30740b5595ab4bfa91b0d30e4d953de4e935c1fca5b"],
]);

function task8SemanticLeafEntries(value, prefix = []) {
  if (Array.isArray(value)) return value.flatMap((member, index) =>
    task8SemanticLeafEntries(member, [...prefix, index]));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([member, nested]) =>
      task8SemanticLeafEntries(nested, [...prefix, member]));
  }
  return [[prefix.join("/"), value]];
}

function task8ResolvedScenarioEvidence(graph, manifest, scenario) {
  const evidence = [];
  for (const witness of scenario.witnesses ?? []) {
    const triples = witness.kind === "obligations"
      ? witness.triples
      : ["physical", "execution-trace"].includes(witness.kind)
        ? witness.steps
        : [];
    for (const triple of triples ?? []) {
      const matches = Array.isArray(triple) && triple.length === 3
        ? graph.edges.filter((edge) =>
            edge.from === triple[0] && edge.guard === triple[1] &&
            edge.to === triple[2])
        : [];
      evidence.push(matches.length === 1
        ? ["edge", matches[0].id, matches[0].from, matches[0].guard, matches[0].to]
        : ["unresolved-edge", triple]);
    }
    if (witness.kind === "task7-runtime-contract") {
      const passiveLabels = manifest.task7Contracts?.sceneContract?.physicalElements
        ?.filter((element) =>
          element.type === "text" &&
          element.containerId === witness.passiveNodeId &&
          typeof element.text === "string" &&
          element.text.includes(witness.requiredClause)) ?? [];
      evidence.push(passiveLabels.length === 1
        ? ["task7-passive-clause", witness.passiveNodeId, witness.requiredClause]
        : ["unresolved-task7-passive-clause", witness.passiveNodeId]);
      for (const typeName of witness.typeNames ?? []) {
        const contract = manifest.task7Contracts?.types?.[typeName];
        evidence.push(task8IsPlainObject(contract)
          ? ["task7-type", typeName, contract]
          : ["unresolved-task7-type", typeName]);
      }
    }
    if (witness.kind === "task7-v9-runtime-contract") {
      for (const clause of witness.cardClauses ?? []) {
        const matches = manifest.task7Contracts?.sceneContract?.physicalElements
          ?.filter((element) =>
            element.type === "text" &&
            element.containerId === clause.passiveNodeId &&
            typeof element.text === "string" &&
            element.text.includes(clause.requiredClause)) ?? [];
        evidence.push(matches.length === 1
          ? ["task7-v9-card-clause", clause.passiveNodeId, clause.requiredClause]
          : ["unresolved-task7-v9-card-clause", clause.passiveNodeId]);
      }
      for (const typeName of witness.typeNames ?? []) {
        const contract = manifest.task7Contracts?.types?.[typeName];
        evidence.push(task8IsPlainObject(contract)
          ? ["task7-v9-type", typeName, contract]
          : ["unresolved-task7-v9-type", typeName]);
      }
      evidence.push(task8RunV9RuntimeCheck(witness.runtimeCheck, manifest)
        ? ["task7-v9-runtime-check", witness.runtimeCheck, "PASS"]
        : ["unresolved-task7-v9-runtime-check", witness.runtimeCheck]);
    }
    if (witness.kind === "contract") {
      const rows = task8ContractRows(manifest, witness.contract);
      const matches = Array.isArray(rows)
        ? rows.filter((row) => task8RowStartsWith(row, witness.key ?? []))
        : [];
      evidence.push(matches.length === 1
        ? ["contract", witness.contract, witness.key, matches[0]]
        : ["unresolved-contract", witness.contract, witness.key]);
    }
    if (witness.kind === "manifest-row") {
      const rows = task8PointerValue(manifest, witness.path);
      const matches = Array.isArray(rows)
        ? rows.filter((row) => task8RowStartsWith(row, witness.key ?? []))
        : [];
      evidence.push(matches.length === 1
        ? ["manifest-row", witness.path, witness.key, matches[0]]
        : ["unresolved-manifest-row", witness.path, witness.key]);
    }
  }
  return evidence;
}

function task8ScenarioSemanticProofHash(id, path, value, evidence) {
  return createHash("sha256").update(JSON.stringify({
    id,
    path,
    value,
    evidence,
  })).digest("hex");
}

function task8ValidateScenarioSemanticClaims(graph, manifest, scenario) {
  const findings = [];
  const evidence = task8ResolvedScenarioEvidence(graph, manifest, scenario);
  const claims = [
    ["requirement", scenario.requirement],
    ...task8SemanticLeafEntries(scenario.expected, ["expected"]),
  ];
  for (const [path, value] of claims) {
    const expectedSha256 = TASK8_SCENARIO_SEMANTIC_PROOF_SHA256.get(
      `${scenario.id}:${path}`,
    );
    const actualSha256 = task8ScenarioSemanticProofHash(
      scenario.id,
      path,
      value,
      evidence,
    );
    if (expectedSha256 !== actualSha256) findings.push(task8Issue(
      path === "requirement"
        ? "TASK8_SCENARIO_REQUIREMENT_PROOF_MISMATCH"
        : "TASK8_SCENARIO_EXPECTED_PROOF_MISMATCH",
      `${scenario.id}:${path}`,
    ));
  }
  return findings;
}

export function validateTask8ScenarioRow(graph, manifest, scenario) {
  const findings = [];
  const id = typeof scenario?.id === "string" ? scenario.id : String(scenario?.id);
  if (!task8IsPlainObject(scenario)) return [task8Issue(
    "TASK8_SCENARIO_SCHEMA_MISMATCH",
    id,
  )];
  const expectedKeys = ["id", "requirement", "phase"];
  if (Object.hasOwn(scenario, "selectorLocks")) expectedKeys.push("selectorLocks");
  if (
    Object.hasOwn(scenario, "checkpointProfile") ||
    Object.hasOwn(scenario, "resumeRoute")
  ) expectedKeys.push("checkpointProfile", "resumeRoute");
  expectedKeys.push("witnesses");
  if (Object.hasOwn(scenario, "forbiddenNodes")) expectedKeys.push("forbiddenNodes");
  expectedKeys.push("expected");
  if (!task8ExactKeys(scenario, expectedKeys)) findings.push(task8Issue(
    "TASK8_SCENARIO_SCHEMA_MISMATCH",
    id,
  ));
  if (!TASK8_SCENARIO_ROW_SHA256.has(task8RowSha256(scenario))) {
    findings.push(task8Issue("TASK8_SCENARIO_CONTRACT_MISMATCH", id));
  }
  if (
    !/^T8-SCN-[A-Z0-9-]+$/.test(id) ||
    typeof scenario.requirement !== "string" || !scenario.requirement ||
    !["PRE_TASK7", "POST_TASK7"].includes(scenario.phase) ||
    !task8IsPlainObject(scenario.expected)
  ) findings.push(task8Issue("TASK8_SCENARIO_METADATA_INVALID", id));
  if (!scenario.expected || !["NONE", "EXACTLY_ONE", "UNKNOWN_AT_RETURN"].includes(
    scenario.expected.canonicalMutation,
  )) findings.push(task8Issue("TASK8_SCENARIO_MUTATION_EXPECTATION_INVALID", id));

  if (
    Object.hasOwn(scenario, "checkpointProfile") ||
    Object.hasOwn(scenario, "resumeRoute")
  ) {
    const profile = TASK8_CHECKPOINT_PROFILES[scenario.checkpointProfile];
    const route = TASK8_RESUME_ROUTE_BINDINGS[scenario.resumeRoute];
    if (
      scenario.phase !== "POST_TASK7" ||
      !profile || !route ||
      route.checkpointKind !== profile.checkpointKind ||
      !profile.allowedResumeRouteIds.includes(route.routeId) ||
      scenario.expected?.restoredReceiptCount !== profile.certifiedNodeIds.length
    ) findings.push(task8Issue("TASK8_SCENARIO_CHECKPOINT_PROFILE_MISMATCH", id));
  }

  if (scenario.selectorLocks !== undefined) {
    if (!task8IsPlainObject(scenario.selectorLocks)) {
      findings.push(task8Issue("TASK8_SCENARIO_SELECTOR_LOCK_INVALID", id));
    } else {
      for (const [nodeId, guards] of Object.entries(scenario.selectorLocks)) {
        const guardList = Array.isArray(guards) ? guards : [guards];
        const outgoingGuards = new Set((graph.outgoing.get(nodeId) ?? []).map(
          ({ guard }) => guard,
        ));
        if (
          !graph.nodes.has(nodeId) || guardList.length === 0 ||
          guardList.some((guard) =>
            typeof guard !== "string" || !outgoingGuards.has(guard))
        ) findings.push(task8Issue(
          "TASK8_SCENARIO_SELECTOR_LOCK_INVALID",
          `${id}:${nodeId}`,
        ));
      }
    }
  }
  if (
    scenario.forbiddenNodes !== undefined &&
    (!Array.isArray(scenario.forbiddenNodes) ||
      scenario.forbiddenNodes.some((nodeId) => !graph.nodes.has(nodeId)))
  ) findings.push(task8Issue("TASK8_SCENARIO_FORBIDDEN_NODES_INVALID", id));
  if (!Array.isArray(scenario.witnesses) || scenario.witnesses.length === 0) {
    findings.push(task8Issue("TASK8_SCENARIO_WITNESS_MISSING", id));
    return findings;
  }

  const traceSources = [];
  for (const witness of scenario.witnesses) {
    if (!task8IsPlainObject(witness)) {
      findings.push(task8Issue("TASK8_SCENARIO_WITNESS_SCHEMA_MISMATCH", id));
      continue;
    }
    if (witness.kind === "physical") {
      if (!task8ExactKeys(witness, ["kind", "steps"]) ||
          !Array.isArray(witness.steps) || witness.steps.length === 0) {
        findings.push(task8Issue("TASK8_SCENARIO_WITNESS_SCHEMA_MISMATCH", id));
        continue;
      }
      const implicitLocks = { ...(scenario.selectorLocks ?? {}) };
      let previousTarget;
      for (const triple of witness.steps) {
        task8ValidateTriple(graph, triple, id, findings);
        if (Array.isArray(triple) && triple.length === 3) {
          const [from, guard, to] = triple;
          if (previousTarget !== undefined && from !== previousTarget) {
            findings.push(task8Issue(
              "TASK8_SCENARIO_PATH_DISCONNECTED",
              `${id}:${previousTarget}:${from}`,
            ));
          }
          previousTarget = to;
          if (implicitLocks[from] === undefined) implicitLocks[from] = guard;
        }
      }
      traceSources.push({ start: witness.steps[0]?.[0], selectorLocks: implicitLocks });
    } else if (witness.kind === "obligations") {
      if (!task8ExactKeys(witness, ["kind", "triples"]) ||
          !Array.isArray(witness.triples) || witness.triples.length === 0) {
        findings.push(task8Issue("TASK8_SCENARIO_WITNESS_SCHEMA_MISMATCH", id));
        continue;
      }
      for (const triple of witness.triples) {
        task8ValidateTriple(graph, triple, id, findings);
      }
      if (scenario.witnesses.filter(({ kind }) =>
        kind === "execution-trace").length !== 1) findings.push(task8Issue(
        "TASK8_SCENARIO_OBLIGATION_TRACE_MISSING",
        id,
      ));
    } else if (witness.kind === "execution-trace") {
      if (!task8ExactKeys(witness, [
        "kind", "start", "target", "selectorLocks", "deterministicNodes",
        "steps",
      ]) || !task8IsPlainObject(witness.selectorLocks) ||
        !Array.isArray(witness.deterministicNodes) ||
        witness.deterministicNodes.some((nodeId) =>
          typeof nodeId !== "string" || !nodeId) ||
        !Array.isArray(witness.steps) || witness.steps.length === 0 ||
        witness.steps[0]?.[0] !== witness.start ||
        witness.steps.at(-1)?.[2] !== witness.target) {
        findings.push(task8Issue("TASK8_SCENARIO_EXECUTION_TRACE_MISMATCH", id));
        continue;
      }
      const selectorLocks = {
        ...(scenario.selectorLocks ?? {}),
        ...witness.selectorLocks,
      };
      const expectedChoiceLocks = {};
      const expectedDeterministicNodes = [];
      let previousTarget;
      for (const triple of witness.steps) {
        task8ValidateTriple(graph, triple, id, findings);
        if (Array.isArray(triple) && triple.length === 3) {
          const [from, guard, to] = triple;
          if ((graph.outgoing.get(from) ?? []).length > 1) {
            expectedChoiceLocks[from] = guard;
          } else {
            expectedDeterministicNodes.push(from);
          }
          if (
            (previousTarget !== undefined && from !== previousTarget) ||
            !task8AllowedTraceGuard(selectorLocks, from, guard)
          ) findings.push(task8Issue(
            "TASK8_SCENARIO_EXECUTION_TRACE_MISMATCH",
            `${id}:${previousTarget ?? witness.start}:${from}:${guard}`,
          ));
          previousTarget = to;
        }
      }
      for (const [nodeId, guard] of Object.entries(expectedChoiceLocks)) {
        if (witness.selectorLocks[nodeId] === undefined) {
          findings.push(task8Issue(
            "TASK8_SCENARIO_EXECUTION_TRACE_CHOICE_LOCK_MISSING",
            `${id}:${nodeId}:${guard}`,
          ));
        } else if (JSON.stringify(witness.selectorLocks[nodeId]) !==
            JSON.stringify(guard)) findings.push(task8Issue(
          "TASK8_SCENARIO_EXECUTION_TRACE_CHOICE_LOCK_INVALID",
          `${id}:${nodeId}:${guard}`,
        ));
      }
      for (const nodeId of Object.keys(witness.selectorLocks)) {
        if (!Object.hasOwn(expectedChoiceLocks, nodeId)) findings.push(task8Issue(
          "TASK8_SCENARIO_EXECUTION_TRACE_CHOICE_LOCK_INVALID",
          `${id}:${nodeId}:not-a-trace-choice-point`,
        ));
      }
      if (JSON.stringify(witness.deterministicNodes) !== JSON.stringify(
        expectedDeterministicNodes,
      )) findings.push(task8Issue(
        "TASK8_SCENARIO_EXECUTION_TRACE_DETERMINISM_PROOF_MISSING",
        `${id}:${expectedDeterministicNodes.join(",")}`,
      ));
      if (!task8Reachable(graph, {
        start: witness.start,
        target: witness.target,
        selectorLocks,
      })) findings.push(task8Issue(
        "TASK8_SCENARIO_EXECUTION_TRACE_MISMATCH",
        `${id}:${witness.start}:${witness.target}`,
      ));
      traceSources.push({ start: witness.start, selectorLocks });
    } else if (witness.kind === "task7-runtime-contract") {
      const passiveLabels = manifest.task7Contracts?.sceneContract?.physicalElements
        ?.filter((element) =>
          element.type === "text" &&
          element.containerId === witness.passiveNodeId &&
          typeof element.text === "string" &&
          element.text.includes(witness.requiredClause)) ?? [];
      if (!task8ExactKeys(witness, [
        "kind", "passiveNodeId", "requiredClause", "typeNames",
      ]) || scenario.phase !== "POST_TASK7" ||
          typeof witness.passiveNodeId !== "string" ||
          typeof witness.requiredClause !== "string" ||
          !Array.isArray(witness.typeNames) || witness.typeNames.length === 0 ||
          new Set(witness.typeNames).size !== witness.typeNames.length ||
          witness.typeNames.some((typeName) =>
            !task8IsPlainObject(manifest.task7Contracts?.types?.[typeName])) ||
          passiveLabels.length !== 1) findings.push(task8Issue(
        "TASK8_SCENARIO_TASK7_RUNTIME_WITNESS_MISMATCH",
        id,
      ));
    } else if (witness.kind === "task7-v9-runtime-contract") {
      if (!task8ExactKeys(witness, [
        "kind", "cardClauses", "typeNames", "runtimeCheck",
      ]) || scenario.phase !== "POST_TASK7" ||
          !task8V9CardClausesValid(manifest, witness.cardClauses) ||
          !Array.isArray(witness.typeNames) || witness.typeNames.length === 0 ||
          new Set(witness.typeNames).size !== witness.typeNames.length ||
          witness.typeNames.some((typeName) =>
            !task8IsPlainObject(manifest.task7Contracts?.types?.[typeName])) ||
          typeof witness.runtimeCheck !== "string" ||
          !task8RunV9RuntimeCheck(witness.runtimeCheck, manifest)) findings.push(task8Issue(
        "TASK8_SCENARIO_TASK7_V9_RUNTIME_WITNESS_MISMATCH",
        id,
      ));
    } else if (witness.kind === "contract") {
      const rows = task8ContractRows(manifest, witness.contract);
      const matches = Array.isArray(rows)
        ? rows.filter((row) => task8RowStartsWith(row, witness.key ?? []))
        : [];
      if (!task8ExactKeys(witness, ["kind", "contract", "key"]) ||
          matches.length !== 1) findings.push(task8Issue(
        "TASK8_SCENARIO_CONTRACT_WITNESS_MISMATCH",
        `${id}:${witness.contract}:${JSON.stringify(witness.key)}`,
      ));
    } else if (witness.kind === "manifest-row") {
      const rows = task8PointerValue(manifest, witness.path);
      const matches = Array.isArray(rows)
        ? rows.filter((row) => task8RowStartsWith(row, witness.key ?? []))
        : [];
      if (!task8ExactKeys(witness, ["kind", "path", "key"]) ||
          matches.length !== 1) findings.push(task8Issue(
        "TASK8_SCENARIO_MANIFEST_WITNESS_MISMATCH",
        `${id}:${witness.path}:${JSON.stringify(witness.key)}`,
      ));
    } else {
      findings.push(task8Issue("TASK8_SCENARIO_WITNESS_KIND_INVALID", id));
    }
  }

  for (const forbiddenNode of scenario.forbiddenNodes ?? []) {
    if (traceSources.some(({ start, selectorLocks }) => task8Reachable(graph, {
      start,
      target: forbiddenNode,
      selectorLocks,
    }))) findings.push(task8Issue(
      "TASK8_SCENARIO_FORBIDDEN_NODE_REACHABLE",
      `${id}:${forbiddenNode}`,
    ));
  }
  findings.push(...task8ValidateScenarioSemanticClaims(graph, manifest, scenario));
  return findings;
}

function task8PropertyAllowedPrefix(start) {
  return typeof start === "string" && start.startsWith("alg2_c_")
    ? "alg2_c_"
    : undefined;
}

function task8PropertyExactTriples(graph, property, findings) {
  const triples = [
    ...(property.paths ?? []),
    ...(property.settlement ? [property.settlement] : []),
    ...(property.unknown ?? []),
  ];
  for (const triple of triples) {
    if (!Array.isArray(triple) || triple.length !== 3 ||
        !task8HasExactEdge(graph, ...triple)) findings.push(task8Issue(
      "TASK8_PROPERTY_EDGE_MISMATCH",
      `${property.id}:${JSON.stringify(triple)}`,
    ));
  }
}

function task8ValidatePropertyNode(graph, id, field, nodeId, findings) {
  if (typeof nodeId !== "string" || !graph.nodes.has(nodeId)) {
    findings.push(task8Issue(
      "TASK8_PROPERTY_NODE_REFERENCE_INVALID",
      `${id}:${field}:${String(nodeId)}`,
    ));
    return false;
  }
  return true;
}

function task8ValidatePropertySelectorModel(graph, property, findings) {
  const id = property.id;
  const forbiddenTargets = property.forbiddenTargets ??
    [property.forbiddenTarget];
  const targetModelValid = Array.isArray(forbiddenTargets) &&
    forbiddenTargets.length > 0 && forbiddenTargets.every((target, index) =>
      task8ValidatePropertyNode(
        graph,
        id,
        `forbiddenTargets[${index}]`,
        target,
        findings,
      ));
  const selectorRows = property.selectorDomain
    ? property.selectorDomain.map((guard) => [property.start, guard])
    : property.selectors ?? (property.selector ? [property.selector] : []);
  if (!Array.isArray(selectorRows) || selectorRows.length === 0) {
    findings.push(task8Issue("TASK8_PROPERTY_SELECTOR_MODEL_INVALID", id));
    return;
  }
  const modelStart = property.start;
  if (modelStart !== undefined) {
    task8ValidatePropertyNode(graph, id, "start", modelStart, findings);
  }
  for (const [index, selector] of selectorRows.entries()) {
    if (!Array.isArray(selector) || selector.length !== 2) {
      findings.push(task8Issue(
        "TASK8_PROPERTY_SELECTOR_MODEL_INVALID",
        `${id}:selectors[${index}]`,
      ));
      continue;
    }
    const [nodeId, guard] = selector;
    const nodeValid = task8ValidatePropertyNode(
      graph,
      id,
      `selectors[${index}][0]`,
      nodeId,
      findings,
    );
    const matchingEdges = nodeValid && typeof guard === "string"
      ? (graph.outgoing.get(nodeId) ?? []).filter((edge) => edge.guard === guard)
      : [];
    if (matchingEdges.length === 0) findings.push(task8Issue(
      "TASK8_PROPERTY_SELECTOR_GUARD_INVALID",
      `${id}:${String(nodeId)}:${String(guard)}`,
    ));
    if (modelStart !== undefined && nodeValid &&
        !task8Reachable(graph, { start: modelStart, target: nodeId })) {
      findings.push(task8Issue(
        "TASK8_PROPERTY_SELECTOR_WITNESS_UNREACHABLE",
        `${id}:${modelStart}:${nodeId}`,
      ));
    }
  }
  if (property.retrySelector !== undefined) {
    const [nodeId, guard] = Array.isArray(property.retrySelector)
      ? property.retrySelector
      : [];
    if (!task8ValidatePropertyNode(
      graph,
      id,
      "retrySelector[0]",
      nodeId,
      findings,
    ) || !(graph.outgoing.get(nodeId) ?? []).some((edge) =>
      edge.guard === guard)) findings.push(task8Issue(
        "TASK8_PROPERTY_RETRY_SELECTOR_INVALID",
        `${id}:${String(nodeId)}:${String(guard)}`,
      ));
  }
  const nonVacuousStarts = property.start === undefined
    ? selectorRows.map(([start]) => start)
    : [property.start];
  if (targetModelValid) {
    for (const start of nonVacuousStarts) {
      for (const target of forbiddenTargets) {
        if (!task8Reachable(graph, {
          start,
          target,
          allowedNodePrefix: property.kind === "epoch-bounded-nonreachability"
            ? `${property.start?.match(/^alg2_[a-z]+_/)?.[0] ?? ""}` || undefined
            : task8PropertyAllowedPrefix(start),
        })) findings.push(task8Issue(
          "TASK8_PROPERTY_NONVACUOUS_WITNESS_MISSING",
          `${id}:${String(start)}:${target}`,
        ));
      }
    }
  }
}

const TASK8_PRODUCT_AUTOMATON_STATE_FIELDS = Object.freeze([
  "nodeId",
  "selectorLocks",
  "verifiedCheckpointReceiptNodeIds",
  "verifiedCurrentAttemptReceiptNodeIds",
]);
const TASK8_PRODUCT_AUTOMATON_FORBIDDEN_CREDIT = Object.freeze([
  "raw visitedNodes",
  "topology",
  "token",
  "ID",
  "snapshot",
  "render",
  "caller assertion",
]);

const TASK8_PROPERTY_KEY_SCHEMAS = new Map([
  ["dominance", new Set([
    '["id","phase","kind","start","target","requiredNodesRef"]',
    '["id","phase","kind","start","requiredNode","target","exactSuccessor"]',
    '["id","phase","kind","start","requiredNode","targets"]',
  ])],
  ["selector-lock", new Set([
    '["id","phase","kind","selectors","forbiddenTarget"]',
    '["id","phase","kind","start","selectors","forbiddenTarget"]',
    '["id","phase","kind","start","selector","forbiddenTargets"]',
    '["id","phase","kind","start","selectorDomain","retrySelector","forbiddenTarget"]',
    '["id","phase","kind","start","selectorDomain","forbiddenTargets"]',
    '["id","phase","kind","start","selector","forbiddenTarget"]',
  ])],
  ["epoch-bounded-nonreachability", new Set([
    '["id","phase","kind","start","selector","forbiddenTargets"]',
  ])],
  ["cardinality", new Set([
    '["id","phase","kind","manifestPath","expected"]',
  ])],
  ["creative-evidence", new Set([
    '["id","phase","kind","manifestPath","requiredReferenceRoles","requiredReferenceFields","requiredPreferenceModalities","requiredRules","paths"]',
  ])],
  ["exact-paths", new Set([
    '["id","phase","kind","paths"]',
    '["id","phase","kind","settlement","unknown"]',
  ])],
  ["exact-contract", new Set([
    '["id","phase","kind","manifestPath","requiredRows"]',
    '["id","phase","kind","inventoryPath","requiredKinds"]',
    '["id","phase","kind","contracts"]',
    '["id","phase","kind","contract"]',
    '["id","phase","kind","contract","inventoryPath"]',
    '["id","phase","kind","inventoryPath","briefSha256"]',
    '["id","phase","kind","inventoryPath"]',
    '["id","phase","kind","inventoryPaths"]',
  ])],
  ["ordered-path", new Set([
    '["id","phase","kind","nodes"]',
  ])],
  ["invariant", new Set([
    '["id","phase","kind","requiredNodes","requiredLoopIds"]',
    '["id","phase","kind","terminalOwner","contractRules"]',
  ])],
  ["manifest-loop-oracle", new Set([
    '["id","phase","kind","manifestPath","expectedCount"]',
  ])],
  ["reverse-coreachability", new Set([
    '["id","phase","kind","targets"]',
  ])],
  ["closed-union", new Set([
    '["id","phase","kind","machine","final","nonterminal"]',
  ])],
  ["product-automaton", new Set([
    '["id","phase","kind","state","commitRequirementRef","forbiddenCredit"]',
  ])],
  ["shared-runner-acceptance", new Set([
    '["id","phase","kind","expected","prepStatus"]',
  ])],
  ["task7-runtime-contract", new Set([
    '["id","phase","kind","schemaVersion","typeCount","passiveNodeId","requiredClause","typeContracts"]',
  ])],
  ["task7-v9-runtime-contract", new Set([
    '["id","phase","kind","schemaVersion","typeCount","cardClauses","typeContracts","runtimeCheck"]',
  ])],
]);

const TASK8_PROPERTY_KEY_SCHEMA_BY_ID = new Map([
  ["T8-PROP-SAFETY-001-FRESH-C-DOMINANCE", '["id","phase","kind","start","target","requiredNodesRef"]'],
  ["T8-PROP-SAFETY-002-COMMIT-CAPABILITY", '["id","phase","kind","selectors","forbiddenTarget"]'],
  ["T8-PROP-SAFETY-003-CANCEL-BEFORE-PERMIT", '["id","phase","kind","start","selectors","forbiddenTarget"]'],
  ["T8-PROP-SAFETY-004-CONTEXT-BLOCKED", '["id","phase","kind","start","selector","forbiddenTargets"]'],
  ["T8-PROP-SAFETY-005-CONTEXT-ABSTAINED", '["id","phase","kind","start","selector","forbiddenTargets"]'],
  ["T8-PROP-SAFETY-006-LATENT-UNSAFE", '["id","phase","kind","start","selector","forbiddenTargets"]'],
  ["T8-PROP-SAFETY-007-VALIDATOR-NONPASS", '["id","phase","kind","start","selectorDomain","retrySelector","forbiddenTarget"]'],
  ["T8-PROP-SAFETY-008-REBASE-REVALIDATES", '["id","phase","kind","start","requiredNode","target","exactSuccessor"]'],
  ["T8-PROP-SAFETY-009-SEMANTIC-CONFLICT", '["id","phase","kind","start","selectorDomain","forbiddenTargets"]'],
  ["T8-PROP-SAFETY-010-UNIQUE-CANONICAL-OWNER", '["id","phase","kind","manifestPath","expected"]'],
  ["T8-PROP-CREATIVE-001-CONTEXT-CUSTODY", '["id","phase","kind","manifestPath","requiredReferenceRoles","requiredReferenceFields","requiredPreferenceModalities","requiredRules","paths"]'],
  ["T8-PROP-CREATIVE-002-DEBT-DIMENSIONS", '["id","phase","kind","paths"]'],
  ["T8-PROP-CREATIVE-003-NO-AESTHETIC-AUTHORITY", '["id","phase","kind","manifestPath","requiredRows"]'],
  ["T8-PROP-CREATIVE-004-EVALUATION-VECTOR-NO-SCALAR", '["id","phase","kind","paths"]'],
  ["T8-PROP-CREATIVE-005-AESTHETIC-CRITIQUE-ADVISORY", '["id","phase","kind","start","selector","forbiddenTarget"]'],
  ["T8-PROP-CREATIVE-006-PARETO-HUMAN-VALUE-POLICY", '["id","phase","kind","paths"]'],
  ["T8-PROP-STREAM-001-MALFORMED-ZERO-OPS", '["id","phase","kind","start","selector","forbiddenTarget"]'],
  ["T8-PROP-STREAM-002-LATE-EPOCH-QUARANTINE", '["id","phase","kind","start","selector","forbiddenTarget"]'],
  ["T8-PROP-STREAM-003-GAP-NO-DURABLE-ACK", '["id","phase","kind","start","selector","forbiddenTarget"]'],
  ["T8-PROP-STREAM-004-RECONNECT-ORDER", '["id","phase","kind","nodes"]'],
  ["T8-PROP-COST-001-RESERVATION-DOMINATES-DISPATCH", '["id","phase","kind","start","requiredNode","targets"]'],
  ["T8-PROP-COST-002-RESERVATION-SETTLED-OR-RECONCILED", '["id","phase","kind","settlement","unknown"]'],
  ["T8-PROP-COST-003-SHARED-BUDGET-NO-OVERSPEND", '["id","phase","kind","requiredNodes","requiredLoopIds"]'],
  ["T8-PROP-LIVE-001-LOOP-EXHAUSTION", '["id","phase","kind","manifestPath","expectedCount"]'],
  ["T8-PROP-LIVE-002-BRANCH-FINAL-OR-RESUMABLE", '["id","phase","kind","targets"]'],
  ["T8-PROP-LIVE-003-OUTBOX-COMPLETION-MATRIX", '["id","phase","kind","inventoryPath","requiredKinds"]'],
  ["T8-PROP-T6-001-ROUTER-EXACT-MULTIPLICITY", '["id","phase","kind","contracts"]'],
  ["T8-PROP-T6-002-FINAL-NONTERMINAL-ADMIN-DISJOINT", '["id","phase","kind","contract"]'],
  ["T8-PROP-T6-003-MM-NO-PARTIAL-NONTERMINAL", '["id","phase","kind","machine","final","nonterminal"]'],
  ["T8-PROP-T6-004-RECOVERY-CLOSED-UNION", '["id","phase","kind","contract","inventoryPath"]'],
  ["T8-PROP-CHECKPOINT-001-PROOF-SCHEMA", '["id","phase","kind","inventoryPath","briefSha256"]'],
  ["T8-PROP-CHECKPOINT-002-RESUME-PRESERVES-DOMINATORS", '["id","phase","kind","state","commitRequirementRef","forbiddenCredit"]'],
  ["T8-PROP-CONTRACT-001-RUNSTATUS-EXACT", '["id","phase","kind","inventoryPath"]'],
  ["T8-PROP-CONTRACT-002-RUNOUTCOME-EXACT", '["id","phase","kind","inventoryPath"]'],
  ["T8-PROP-CONTRACT-003-ONE-TERMINAL-EMISSION", '["id","phase","kind","terminalOwner","contractRules"]'],
  ["T8-PROP-OBS-001-REQUIRED-METRICS", '["id","phase","kind","inventoryPaths"]'],
  ["T8-PROP-OBS-002-TRACE-SCOPES", '["id","phase","kind","inventoryPath"]'],
  ["T8-PROP-OBS-003-SECURITY-TRIPWIRES", '["id","phase","kind","inventoryPaths"]'],
  ["T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES", '["id","phase","kind","expected","prepStatus"]'],
  ["T8-PROP-CHECKPOINT-003-AUTHORITATIVE-ATOMIC-PERSIST", '["id","phase","kind","schemaVersion","typeCount","passiveNodeId","requiredClause","typeContracts"]'],
  ["T8-PROP-COMMIT-001-NONCE-CONSUMPTION", '["id","phase","kind","schemaVersion","typeCount","passiveNodeId","requiredClause","typeContracts"]'],
  ["T8-PROP-LIVE-004-RUN-ACCEPTANCE-PRESENCE", '["id","phase","kind","schemaVersion","typeCount","cardClauses","typeContracts","runtimeCheck"]'],
  ["T8-PROP-CONTRACT-004-INTERACTION-PROFILE", '["id","phase","kind","schemaVersion","typeCount","cardClauses","typeContracts","runtimeCheck"]'],
  ["T8-PROP-CONTRACT-005-BRIDGE-PARTIAL-CORRELATIONS", '["id","phase","kind","schemaVersion","typeCount","cardClauses","typeContracts","runtimeCheck"]'],
  ["T8-PROP-CHECKPOINT-004-RECURSIVE-CONTROL-PLURAL-HASHES", '["id","phase","kind","schemaVersion","typeCount","cardClauses","typeContracts","runtimeCheck"]'],
]);

export function validateTask8PropertyRow(graph, manifest, inventory, property) {
  const findings = [];
  const id = typeof property?.id === "string" ? property.id : String(property?.id);
  if (!task8IsPlainObject(property)) return [task8Issue(
    "TASK8_PROPERTY_SCHEMA_MISMATCH",
    id,
  )];
  const propertyKeySchema = JSON.stringify(Object.keys(property));
  if (!TASK8_PROPERTY_KEY_SCHEMAS.get(property.kind)?.has(propertyKeySchema) ||
      TASK8_PROPERTY_KEY_SCHEMA_BY_ID.get(property.id) !== propertyKeySchema) {
    findings.push(task8Issue("TASK8_PROPERTY_SCHEMA_MISMATCH", id));
  }
  if (!TASK8_PROPERTY_ROW_SHA256.has(task8RowSha256(property))) findings.push(
    task8Issue("TASK8_PROPERTY_CONTRACT_MISMATCH", id),
  );
  if (
    !/^T8-PROP-[A-Z0-9-]+$/.test(id) ||
    !["PRE_TASK7", "POST_TASK7"].includes(property.phase) ||
    typeof property.kind !== "string"
  ) findings.push(task8Issue("TASK8_PROPERTY_METADATA_INVALID", id));

  for (const field of ["requiredNodesRef", "commitRequirementRef", "inventoryPath"]) {
    const pointer = property[field];
    if (pointer !== undefined && !pointer.includes("*") &&
        task8PointerValue(inventory, pointer) === undefined) findings.push(task8Issue(
      "TASK8_PROPERTY_REFERENCE_INVALID",
      `${id}:${field}:${pointer}`,
    ));
  }
  for (const pointer of property.inventoryPaths ?? []) {
    if (task8PointerValue(inventory, pointer) === undefined) findings.push(task8Issue(
      "TASK8_PROPERTY_REFERENCE_INVALID",
      `${id}:inventoryPaths:${pointer}`,
    ));
  }
  if (property.manifestPath !== undefined &&
      task8PointerValue(manifest, property.manifestPath) === undefined) {
    findings.push(task8Issue(
      "TASK8_PROPERTY_REFERENCE_INVALID",
      `${id}:manifestPath:${property.manifestPath}`,
    ));
  }

  if (property.kind === "dominance") {
    const requiredNodesValue = property.requiredNodesRef
      ? task8PointerValue(inventory, property.requiredNodesRef)
      : [property.requiredNode];
    const requiredNodes = Array.isArray(requiredNodesValue) ? requiredNodesValue : [];
    const targets = property.targets ?? [property.target];
    const startValid = task8ValidatePropertyNode(
      graph,
      id,
      "start",
      property.start,
      findings,
    );
    const targetsValid = Array.isArray(targets) && targets.length > 0 &&
      targets.every((target, index) => task8ValidatePropertyNode(
        graph,
        id,
        `targets[${index}]`,
        target,
        findings,
      ));
    if (!Array.isArray(requiredNodesValue) || requiredNodes.some((nodeId) =>
      typeof nodeId !== "string" || !graph.nodes.has(nodeId))) findings.push(
      task8Issue("TASK8_PROPERTY_DOMINANCE_MODEL_INVALID", id),
    );
    if (property.exactSuccessor && !task8HasExactEdge(
      graph,
      property.start,
      property.exactSuccessor[0],
      property.exactSuccessor[1],
    )) findings.push(task8Issue("TASK8_PROPERTY_EXACT_SUCCESSOR_MISMATCH", id));
    if (startValid && targetsValid) {
      for (const target of targets) if (!task8Reachable(graph, {
        start: property.start,
        target,
        allowedNodePrefix: task8PropertyAllowedPrefix(property.start),
      })) findings.push(task8Issue(
        "TASK8_PROPERTY_NONVACUOUS_WITNESS_MISSING",
        `${id}:${property.start}:${target}`,
      ));
    }
    for (const requiredNode of requiredNodes ?? []) {
      for (const target of targets) {
        if (!task8Reachable(graph, {
          start: property.start,
          target: requiredNode,
          allowedNodePrefix: task8PropertyAllowedPrefix(property.start),
        }) || !task8Reachable(graph, {
          start: requiredNode,
          target,
          allowedNodePrefix: task8PropertyAllowedPrefix(property.start),
        })) findings.push(task8Issue(
          "TASK8_PROPERTY_DOMINANCE_WITNESS_MISSING",
          `${id}:${requiredNode}:${target}`,
        ));
        if (task8Reachable(graph, {
          start: property.start,
          target,
          removedNodes: [requiredNode],
          allowedNodePrefix: task8PropertyAllowedPrefix(property.start),
        })) findings.push(task8Issue(
          "TASK8_PROPERTY_DOMINANCE_BYPASS",
          `${id}:${requiredNode}:${target}`,
        ));
      }
    }
  } else if (["selector-lock", "epoch-bounded-nonreachability"].includes(
    property.kind,
  )) {
    task8ValidatePropertySelectorModel(graph, property, findings);
    const evaluate = (start, selectorLocks, forbiddenTargets) => {
      for (const target of forbiddenTargets) if (task8Reachable(graph, {
        start,
        target,
        selectorLocks,
        allowedNodePrefix: property.kind === "epoch-bounded-nonreachability"
          ? `${property.start.match(/^alg2_[a-z]+_/)?.[0] ?? ""}` || undefined
          : task8PropertyAllowedPrefix(start),
      })) findings.push(task8Issue(
        "TASK8_PROPERTY_SELECTOR_BYPASS",
        `${id}:${start}:${target}`,
      ));
    };
    if (property.selectors && property.start === undefined) {
      for (const [start, guard] of property.selectors) {
        evaluate(start, { [start]: guard }, [property.forbiddenTarget]);
      }
    } else if (property.selectorDomain) {
      for (const guard of property.selectorDomain) {
        evaluate(property.start, {
          [property.start]: guard,
          ...(property.retrySelector
            ? { [property.retrySelector[0]]: property.retrySelector[1] }
            : {}),
        }, property.forbiddenTargets ?? [property.forbiddenTarget]);
      }
    } else {
      const selectors = property.selectors ?? (property.selector
        ? [property.selector] : []);
      evaluate(
        property.start,
        Object.fromEntries(selectors),
        property.forbiddenTargets ?? [property.forbiddenTarget],
      );
    }
  } else if (property.kind === "cardinality") {
    if (JSON.stringify(task8PointerValue(manifest, property.manifestPath)) !==
        JSON.stringify(property.expected)) findings.push(task8Issue(
      "TASK8_PROPERTY_CARDINALITY_MISMATCH",
      id,
    ));
  } else if (property.kind === "ordered-path") {
    for (let index = 1; index < (property.nodes?.length ?? 0); index += 1) {
      const from = property.nodes[index - 1];
      const to = property.nodes[index];
      if ((graph.outgoing.get(from) ?? []).filter((edge) => edge.to === to).length !== 1) {
        findings.push(task8Issue("TASK8_PROPERTY_ORDERED_PATH_MISMATCH", `${id}:${from}:${to}`));
      }
    }
  } else if (property.kind === "exact-paths") {
    task8PropertyExactTriples(graph, property, findings);
  } else if (property.kind === "creative-evidence") {
    task8PropertyExactTriples(graph, property, findings);
    const contract = task8PointerValue(manifest, property.manifestPath);
    for (const [field, required] of [
      ["referenceRoles", property.requiredReferenceRoles],
      ["referenceFields", property.requiredReferenceFields],
      ["preferenceModalities", property.requiredPreferenceModalities],
      ["rules", property.requiredRules],
    ]) if (JSON.stringify(contract?.[field]) !== JSON.stringify(required)) {
      findings.push(task8Issue("TASK8_PROPERTY_CREATIVE_CONTRACT_MISMATCH", `${id}:${field}`));
    }
  } else if (property.kind === "invariant") {
    for (const nodeId of property.requiredNodes ?? []) if (!graph.nodes.has(nodeId)) {
      findings.push(task8Issue("TASK8_PROPERTY_REQUIRED_NODE_MISSING", `${id}:${nodeId}`));
    }
    const loopIds = new Set((manifest.loops ?? []).map(({ id: loopId }) => loopId));
    for (const loopId of property.requiredLoopIds ?? []) if (!loopIds.has(loopId)) {
      findings.push(task8Issue("TASK8_PROPERTY_REQUIRED_LOOP_MISSING", `${id}:${loopId}`));
    }
    if (property.terminalOwner && (
      manifest.task7Contracts?.legend?.terminalOwner !== property.terminalOwner ||
      !graph.nodes.has(property.terminalOwner)
    )) findings.push(task8Issue("TASK8_PROPERTY_TERMINAL_OWNER_MISMATCH", id));
    const manifestText = JSON.stringify(manifest);
    for (const rule of property.contractRules ?? []) {
      if (typeof rule !== "string" || !manifestText.includes(JSON.stringify(rule))) {
        findings.push(task8Issue(
          "TASK8_PROPERTY_CONTRACT_RULE_MISSING",
          `${id}:${String(rule)}`,
        ));
      }
    }
  } else if (property.kind === "manifest-loop-oracle") {
    const loops = task8PointerValue(manifest, property.manifestPath);
    if (!Array.isArray(loops) || loops.length !== property.expectedCount ||
        validateLoops(graph, { loops }).length > 0) findings.push(task8Issue(
      "TASK8_PROPERTY_LOOP_ORACLE_MISMATCH",
      id,
    ));
  } else if (property.kind === "reverse-coreachability") {
    const declaredTargets = [
      manifest.terminalOwner,
      "alg2_m_resumable_intent",
      "alg2_m_resumable_a",
      "alg2_m_resumable_b",
      "alg2_m_resumable_c",
      "manifest:/passiveDeadEnds",
      "task6:TASK6_EXACT_SINK_IDS",
      "task6:TASK6_EXTERNAL_TERMINAL_TARGET_IDS",
    ];
    if (JSON.stringify(property.targets) !== JSON.stringify(declaredTargets)) {
      findings.push(task8Issue(
        "TASK8_PROPERTY_LIVENESS_TARGETS_MISMATCH",
        id,
      ));
    }
    findings.push(...validateTask8BranchLiveness(graph, manifest).map((finding) =>
      task8Issue(finding.code, `${id}:${finding.detail}`)));
  } else if (property.kind === "exact-contract") {
    const rows = property.manifestPath
      ? task8PointerValue(manifest, property.manifestPath)
      : undefined;
    for (const requiredRow of property.requiredRows ?? []) {
      if (!Array.isArray(rows) || rows.filter((row) =>
        JSON.stringify(row) === JSON.stringify(requiredRow)).length !== 1) {
        findings.push(task8Issue("TASK8_PROPERTY_CONTRACT_ROW_MISMATCH", `${id}:${requiredRow[0]}`));
      }
    }
    for (const contractName of [
      ...(property.contracts ?? []),
      ...(property.contract ? [property.contract] : []),
    ]) if (!Array.isArray(task8ContractRows(manifest, contractName))) {
      findings.push(task8Issue("TASK8_PROPERTY_CONTRACT_MISSING", `${id}:${contractName}`));
    }
    if (property.inventoryPath === "/task6ResultMatrices" &&
        validateTask8ResultMatrices(manifest, inventory).length > 0) {
      findings.push(task8Issue("TASK8_PROPERTY_RESULT_MATRIX_MISMATCH", id));
    }
    if (property.requiredKinds !== undefined && JSON.stringify(
      property.requiredKinds,
    ) !== JSON.stringify([
      "FINAL", "NONTERMINAL", "DELIVERY_ADMIN", "RECOVERY",
    ])) findings.push(task8Issue(
      "TASK8_PROPERTY_RESULT_KIND_PARTITION_MISMATCH",
      id,
    ));
    if (property.contract === "TASK6_RECOVERY_COMMAND_ROUTING_CONTRACTS" &&
        property.inventoryPath !== "/task6ResultMatrices/*/recoveryCommands") {
      findings.push(task8Issue(
        "TASK8_PROPERTY_RECOVERY_REFERENCE_MISMATCH",
        id,
      ));
    }
    if (property.inventoryPath === "/checkpointModel" &&
        validateTask8CheckpointModel(graph, inventory).length > 0) {
      findings.push(task8Issue("TASK8_PROPERTY_CHECKPOINT_MODEL_MISMATCH", id));
    }
    if (property.briefSha256 !== undefined && (
      property.briefSha256 !== TASK8_AUTHORITATIVE_BRIEF_SHA256 ||
      validateTask8AuthoritativeBrief().length > 0
    )) findings.push(task8Issue(
      "TASK8_PROPERTY_AUTHORITATIVE_BRIEF_MISMATCH",
      id,
    ));
    const postContractPathMap = new Map([
      ["/postTask7Contracts/runStatus", manifest.task7Contracts?.legend?.runStatus],
      ["/postTask7Contracts/runOutcomeCode", manifest.task7Contracts?.legend?.runOutcomeCode],
      ["/postTask7Contracts/traceScopes", manifest.task7Contracts?.traceScopes],
      ["/postTask7Contracts/requiredMetrics", manifest.task7Contracts?.observabilityMetrics?.required],
      ["/postTask7Contracts/extensionMetrics", manifest.task7Contracts?.observabilityMetrics?.extensionsV02],
      ["/postTask7Contracts/securityTripwires", manifest.task7Contracts?.securityTripwires],
      ["/postTask7Contracts/writeAdapterCircuitStates", manifest.task7Contracts?.writeAdapterCircuit?.states],
    ]);
    for (const pointer of [
      ...(property.inventoryPath ? [property.inventoryPath] : []),
      ...(property.inventoryPaths ?? []),
    ]) if (postContractPathMap.has(pointer) && JSON.stringify(
      task8PointerValue(inventory, pointer),
    ) !== JSON.stringify(postContractPathMap.get(pointer))) findings.push(task8Issue(
      "TASK8_PROPERTY_POST_CONTRACT_MISMATCH",
      `${id}:${pointer}`,
    ));
  } else if (property.kind === "closed-union") {
    const matrix = inventory.task6ResultMatrices?.[property.machine];
    if (JSON.stringify(matrix?.final) !== JSON.stringify(property.final) ||
        JSON.stringify(matrix?.nonterminal) !== JSON.stringify(property.nonterminal)) {
      findings.push(task8Issue("TASK8_PROPERTY_CLOSED_UNION_MISMATCH", id));
    }
  } else if (property.kind === "product-automaton") {
    if (JSON.stringify(task8PointerValue(inventory, property.commitRequirementRef)) !==
        JSON.stringify(TASK8_C_COMMIT_DOMINATORS)) findings.push(task8Issue(
      "TASK8_PROPERTY_PRODUCT_AUTOMATON_MISMATCH",
      id,
    ));
    if (JSON.stringify(property.state) !== JSON.stringify(
      TASK8_PRODUCT_AUTOMATON_STATE_FIELDS,
    ) || JSON.stringify(property.forbiddenCredit) !== JSON.stringify(
      TASK8_PRODUCT_AUTOMATON_FORBIDDEN_CREDIT,
    )) findings.push(task8Issue(
      "TASK8_PROPERTY_PRODUCT_AUTOMATON_SEMANTICS_MISMATCH",
      id,
    ));
  } else if (property.kind === "shared-runner-acceptance") {
    if (JSON.stringify(property.expected) !== JSON.stringify({
      ok: true,
      findings: [],
    }) || property.prepStatus !== "NOT_RUN") findings.push(task8Issue(
      "TASK8_PROPERTY_RUNNER_ACCEPTANCE_MODEL_MISMATCH",
      id,
    ));
  } else if (property.kind === "task7-runtime-contract") {
    if (property.schemaVersion !== manifest.task7Contracts?.schemaVersion ||
        property.typeCount !== Object.keys(
          manifest.task7Contracts?.types ?? {},
        ).length) findings.push(task8Issue(
      "TASK8_PROPERTY_TASK7_RUNTIME_SCHEMA_MISMATCH",
      id,
    ));
    const passiveLabels = manifest.task7Contracts?.sceneContract?.physicalElements
      ?.filter((element) =>
        element.type === "text" && element.containerId === property.passiveNodeId &&
        typeof element.text === "string" &&
        element.text.includes(property.requiredClause)) ?? [];
    if (passiveLabels.length !== 1) findings.push(task8Issue(
      "TASK8_PROPERTY_TASK7_PASSIVE_CLAUSE_MISMATCH",
      `${id}:${String(property.passiveNodeId)}`,
    ));
    if (!Array.isArray(property.typeContracts) ||
        property.typeContracts.length === 0) findings.push(task8Issue(
      "TASK8_PROPERTY_TASK7_TYPE_CONTRACT_MISMATCH",
      `${id}:typeContracts`,
    ));
    for (const typeContract of property.typeContracts ?? []) {
      const { typeName, ...expectedContract } = typeContract;
      const actualContract = manifest.task7Contracts?.types?.[typeName];
      const expectedKeys = ["typeName", ...Object.keys(actualContract ?? {})];
      if (!task8ExactKeys(typeContract, expectedKeys) ||
          JSON.stringify(actualContract) !==
            JSON.stringify(expectedContract)) findings.push(task8Issue(
        "TASK8_PROPERTY_TASK7_TYPE_CONTRACT_MISMATCH",
        `${id}:${String(typeName)}`,
      ));
    }
  } else if (property.kind === "task7-v9-runtime-contract") {
    if (property.schemaVersion !== manifest.task7Contracts?.schemaVersion ||
        property.typeCount !== Object.keys(
          manifest.task7Contracts?.types ?? {},
        ).length) findings.push(task8Issue(
      "TASK8_PROPERTY_TASK7_V9_SCHEMA_MISMATCH",
      id,
    ));
    if (!task8V9CardClausesValid(manifest, property.cardClauses)) {
      findings.push(task8Issue("TASK8_PROPERTY_TASK7_V9_CARD_MISMATCH", id));
    }
    if (!Array.isArray(property.typeContracts) ||
        property.typeContracts.length === 0) findings.push(task8Issue(
      "TASK8_PROPERTY_TASK7_V9_TYPE_CONTRACT_MISMATCH",
      `${id}:typeContracts`,
    ));
    for (const typeContract of property.typeContracts ?? []) {
      const { typeName, ...expectedContract } = typeContract;
      const actualContract = manifest.task7Contracts?.types?.[typeName];
      const expectedKeys = ["typeName", ...Object.keys(actualContract ?? {})];
      if (!task8ExactKeys(typeContract, expectedKeys) ||
          JSON.stringify(actualContract) !== JSON.stringify(expectedContract)) {
        findings.push(task8Issue(
          "TASK8_PROPERTY_TASK7_V9_TYPE_CONTRACT_MISMATCH",
          `${id}:${String(typeName)}`,
        ));
      }
    }
    if (typeof property.runtimeCheck !== "string" ||
        !task8RunV9RuntimeCheck(property.runtimeCheck, manifest)) {
      findings.push(task8Issue(
        "TASK8_PROPERTY_TASK7_V9_RUNTIME_CHECK_MISMATCH",
        `${id}:${String(property.runtimeCheck)}`,
      ));
    }
  } else if (property.kind !== "shared-runner-acceptance") {
    findings.push(task8Issue("TASK8_PROPERTY_KIND_INVALID", id));
  }
  return findings;
}

function validateTask8ResultMatrices(manifest, inventory) {
  const findings = [];
  const matrices = inventory.task6ResultMatrices;
  const machineContracts = {
    MM: manifest.memoryMachine,
    RB: manifest.rollbackMachine,
    BRF: manifest.forwardBridge,
    BRR: manifest.reverseBridge,
  };
  const finalAdapters = task8ContractRows(manifest, "TASK6_M_ADAPTER_TRIPLES") ?? [];
  const pendingAdapters = task8ContractRows(
    manifest,
    "TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS",
  ) ?? [];
  const wireOutputs = task8ContractRows(manifest, "TASK6_WIRE_OUTPUT_CONTRACTS") ?? [];
  const recoveryRoutes = task8ContractRows(
    manifest,
    "TASK6_RECOVERY_COMMAND_ROUTING_CONTRACTS",
  ) ?? [];
  for (const [machine, machineContract] of Object.entries(machineContracts)) {
    const matrix = matrices?.[machine];
    if (!matrix || JSON.stringify(matrix.final) !== JSON.stringify(machineContract?.results)) {
      findings.push(task8Issue("TASK8_RESULT_MATRIX_FINAL_MISMATCH", machine));
      continue;
    }
    const router = machineContract.resultRouter;
    const actualPending = pendingAdapters
      .filter(([source]) => source === router)
      .map(([, guard]) => guard);
    if (JSON.stringify(matrix.nonterminal) !== JSON.stringify(actualPending)) {
      findings.push(task8Issue("TASK8_RESULT_MATRIX_NONTERMINAL_MISMATCH", machine));
    }
    const expectedTarget = matrix.finalTarget;
    const machineFinalRows = finalAdapters.filter(([source]) => source === router);
    if (
      machineFinalRows.length !== matrix.final.length ||
      machineFinalRows.some((row, index) =>
        row[1] !== matrix.final[index] || row[4] !== expectedTarget)
    ) {
      findings.push(task8Issue("TASK8_RESULT_MATRIX_ADAPTER_MISMATCH", machine));
    }
    const machineWireRows = wireOutputs.filter(([rowMachine]) => rowMachine === machine);
    if (
      machineWireRows.length !== 1 ||
      JSON.stringify(machineWireRows[0][2]) !== JSON.stringify(matrix.wireKinds)
    ) {
      findings.push(task8Issue("TASK8_RESULT_MATRIX_WIRE_KINDS_MISMATCH", machine));
    }
    const actualRecoveryCommands = recoveryRoutes
      .filter(([rowMachine]) => rowMachine === machine)
      .map(([, command]) => command);
    if (JSON.stringify(actualRecoveryCommands) !== JSON.stringify(matrix.recoveryCommands)) {
      findings.push(task8Issue("TASK8_RESULT_MATRIX_RECOVERY_MISMATCH", machine));
    }
  }
  return findings;
}

function validateTask8OutcomeProjectionInventory(manifest, inventory) {
  const findings = [];
  const projection = inventory.task6OutcomeProjection;
  if (JSON.stringify(projection?.fields) !==
      JSON.stringify(TASK8_M_OUTCOME_PROJECTION_FIELDS)) {
    findings.push(task8Issue("TASK8_OUTCOME_PROJECTION_MODEL_MISMATCH", "fields"));
  }
  if (JSON.stringify(projection?.fixed) !==
      JSON.stringify(TASK8_FIXED_OUTCOME_PROJECTIONS)) {
    findings.push(task8Issue("TASK8_OUTCOME_PROJECTION_MODEL_MISMATCH", "fixed"));
  }
  if (JSON.stringify(projection?.task6OutcomeTruth) !==
      JSON.stringify(TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS)) {
    findings.push(task8Issue(
      "TASK8_OUTCOME_PROJECTION_MODEL_MISMATCH",
      "task6OutcomeTruth",
    ));
  }
  const task6TruthRows = task8ContractRows(manifest, "TASK6_OUTCOME_TRUTH_CONTRACTS") ?? [];
  const task6Keys = task6TruthRows.map((row) => row.slice(0, 3));
  const expectedKeys = TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.map(
    ([machine, resultType, projectionCase]) => [
      machine,
      resultType,
      projectionCase.slice(resultType.length + 1),
    ],
  );
  if (task6TruthRows.length !== 18 ||
      JSON.stringify(task6Keys) !== JSON.stringify(expectedKeys)) {
    findings.push(task8Issue(
      "TASK8_TASK6_OUTCOME_TRUTH_PARTITION_MISMATCH",
      `${task6TruthRows.length}/18`,
    ));
  }
  if (TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.some(([machine, type, phase]) =>
    machine === "BRR" && type === "PARTIAL" && phase.includes("UNRESOLVED"))) {
    findings.push(task8Issue(
      "TASK8_BRR_PARTIAL_UNRESOLVED_FORBIDDEN",
      "unresolved C belongs to BRR INDETERMINATE",
    ));
  }
  return findings;
}

function validateTask8EffectCapabilityInventory(graph, manifest, inventory) {
  const findings = [];
  const model = inventory.writeAdapterEffectCapabilities;
  if (
    model?.task6EffectFenceOraclePath !==
      "/task6Oracle/contracts/TASK6_EFFECT_FENCE_CONTRACTS" ||
    model?.task6EffectFenceOracleSha256 !==
      "5acc5136a45af45713e5755da08e7a47c731dba23e444e7bf75708121de457b8" ||
    JSON.stringify(model?.effectCapabilityByTarget) !==
      JSON.stringify(TASK8_EFFECT_CAPABILITY_BY_TARGET)
  ) findings.push(task8Issue(
    "TASK8_EFFECT_CAPABILITY_MAP_MISMATCH",
    "80 exact Task 6 targets",
  ));
  const targets = TASK8_EFFECT_CAPABILITY_BY_TARGET.map(([target]) => target);
  const classCounts = Object.fromEntries(
    ["CLOSED_ONLY_DOMAIN_OR_DISPATCH", "RECONCILIATION_CONTROL_WRITE",
      "SAFETY_EVIDENCE_WRITE"].map((classification) => [
      classification,
      TASK8_EFFECT_CAPABILITY_BY_TARGET.filter(([, value]) =>
        value === classification).length,
    ]),
  );
  if (
    TASK8_EFFECT_CAPABILITY_BY_TARGET.length !== 80 ||
    new Set(targets).size !== 80 ||
    JSON.stringify(classCounts) !== JSON.stringify({
      CLOSED_ONLY_DOMAIN_OR_DISPATCH: 37,
      RECONCILIATION_CONTROL_WRITE: 3,
      SAFETY_EVIDENCE_WRITE: 40,
    })
  ) findings.push(task8Issue(
    "TASK8_EFFECT_CAPABILITY_PARTITION_MISMATCH",
    JSON.stringify(classCounts),
  ));
  const effectFenceRows = task8ContractRows(manifest, "TASK6_EFFECT_FENCE_CONTRACTS") ?? [];
  const actualTargets = effectFenceRows.flatMap(([, routes]) =>
    routes.filter(([guard]) => guard === "CURRENT_LEASE_EPOCH")
      .map(([, target]) => target));
  if (
    effectFenceRows.length !== 80 || actualTargets.length !== 80 ||
    new Set(actualTargets).size !== 80 ||
    JSON.stringify([...actualTargets].sort()) !== JSON.stringify([...targets].sort())
  ) findings.push(task8Issue(
    "TASK8_EFFECT_FENCE_TARGETS_MISMATCH",
    `${actualTargets.length}/80`,
  ));
  if (!task8HasExactEdge(
    graph,
    "alg2_c_cm090",
    "PERMIT_ACQUIRED",
    "alg2_c_cm100",
  )) findings.push(task8Issue(
    "TASK8_BREAKER_CANONICAL_EDGE_MISMATCH",
    "alg2_e_c_permit_acquired",
  ));
  const closed = task8BreakerProjection("CLOSED");
  const open = task8BreakerProjection("OPEN");
  const halfOpen = task8BreakerProjection(
    "HALF_OPEN",
    "alg2_brf_repo_permit_unresolved_continuation",
  );
  if (
    !closed.canonicalPermit || closed.task6Targets.length !== 80 ||
    open.canonicalPermit || open.task6Targets.length !== 43 ||
    halfOpen.canonicalPermit || halfOpen.task6Targets.length !== 41
  ) findings.push(task8Issue(
    "TASK8_BREAKER_STATE_PROJECTION_MISMATCH",
    "CLOSED=80, OPEN=43, HALF_OPEN=40+one probe",
  ));
  return findings;
}

function task8ValidateExactEdgeRows(graph, rows, code) {
  const findings = [];
  for (const [edgeId, from, guard, to] of rows) {
    const matches = graph.edges.filter((edge) =>
      edge.id === edgeId && edge.from === from && edge.guard === guard && edge.to === to);
    if (matches.length !== 1) {
      findings.push(task8Issue(code, `${edgeId}:${from}:${guard}:${to}`));
    }
  }
  return findings;
}

function validateTask8CheckpointModel(graph, inventory) {
  const model = inventory.checkpointModel;
  const findings = [];
  if (model?.authoritativeBriefSha256 !== TASK8_AUTHORITATIVE_BRIEF_SHA256) {
    findings.push(task8Issue("TASK8_CHECKPOINT_BRIEF_SHA_MISMATCH", String(
      model?.authoritativeBriefSha256,
    )));
  }
  for (const [field, expected] of [
    ["proofFields", TASK8_CHECKPOINT_FIELDS],
    ["dominanceFenceFields", TASK8_DOMINANCE_FENCE_FIELDS],
    ["nodeReceiptFields", {
      root: TASK8_NODE_RECEIPT_FIELDS,
      successor: TASK8_NODE_RECEIPT_SUCCESSOR_FIELDS,
    }],
    ["checkpointIssueRequestFields", TASK8_CHECKPOINT_ISSUE_REQUEST_FIELDS],
    ["checkpointAccessRequestFields", TASK8_CHECKPOINT_ACCESS_REQUEST_FIELDS],
    ["checkpointObservationReceiptFields", TASK8_CHECKPOINT_OBSERVATION_FIELDS],
    ["resumeActivationReceiptFields", {
      first: TASK8_RESUME_ACTIVATION_FIELDS,
      successor: TASK8_RESUME_ACTIVATION_SUCCESSOR_FIELDS,
    }],
    ["verifiedResumeEnvelopeFields", TASK8_VERIFIED_RESUME_ENVELOPE_FIELDS],
    ["verifiedExecutionReceiptSetFields", {
      fresh: TASK8_VERIFIED_RECEIPT_SET_FIELDS,
      resumed: TASK8_VERIFIED_RESUMED_RECEIPT_SET_FIELDS,
    }],
    ["commitDominanceProofFields", {
      fresh: TASK8_COMMIT_DOMINANCE_PROOF_FIELDS,
      resumed: TASK8_COMMIT_DOMINANCE_RESUMED_FIELDS,
    }],
    ["commitPermitFields", TASK8_COMMIT_PERMIT_FIELDS],
    ["mOwnedRunOutcomeProjectionFields", TASK8_M_OUTCOME_PROJECTION_FIELDS],
    ["profiles", TASK8_CHECKPOINT_PROFILES],
    ["resumeRouteBindings", TASK8_RESUME_ROUTE_BINDINGS],
    ["checkpointOrigins", TASK8_CHECKPOINT_ORIGINS],
    ["checkpointControls", TASK8_CHECKPOINT_CONTROLS],
    ["resumeIngresses", TASK8_CHECKPOINT_RESUME_INGRESSES],
    ["cRestartEntry", TASK8_C_RESTART_ENTRY],
    ["requiredControlTraces", TASK8_REQUIRED_CONTROL_TRACES],
  ]) {
    if (JSON.stringify(model?.[field]) !== JSON.stringify(expected)) {
      findings.push(task8Issue("TASK8_CHECKPOINT_MODEL_MISMATCH", field));
    }
  }
  findings.push(...task8ValidateExactEdgeRows(
    graph,
    TASK8_CHECKPOINT_ORIGINS,
    "TASK8_CHECKPOINT_ORIGIN_EDGE_MISMATCH",
  ));
  findings.push(...task8ValidateExactEdgeRows(
    graph,
    TASK8_CHECKPOINT_RESUME_INGRESSES,
    "TASK8_CHECKPOINT_RESUME_EDGE_MISMATCH",
  ));
  findings.push(...task8ValidateExactEdgeRows(
    graph,
    TASK8_CHECKPOINT_CONTROLS,
    "TASK8_CHECKPOINT_CONTROL_EDGE_MISMATCH",
  ));
  findings.push(...task8ValidateExactEdgeRows(
    graph,
    [TASK8_C_RESTART_ENTRY],
    "TASK8_C_RESTART_ENTRY_MISMATCH",
  ));
  return findings;
}

export function validateTask8ScenarioInventory(graph, manifest, inventory) {
  const malformedFinding = task8InventoryMalformedFinding(inventory);
  if (malformedFinding) return [malformedFinding];
  const findings = [...validateTask8AuthoritativeBrief()];
  if (inventory.schemaVersion !== "design-agent-v0.2-scenarios/1") {
    findings.push(task8Issue(
      "TASK8_INVENTORY_SCHEMA_MISMATCH",
      String(inventory.schemaVersion),
    ));
  }
  const postTask7Baseline = inventory.baselines.postTask7;
  for (const [field, expected] of Object.entries(TASK8_TASK7_V9_PROVENANCE)) {
    if (postTask7Baseline[field] !== expected) findings.push(task8Issue(
      "TASK8_TASK7_V9_PROVENANCE_MISMATCH",
      `${field}:${String(postTask7Baseline[field])}`,
    ));
  }
  if (manifest.task7Contracts?.schemaVersion !==
      TASK8_TASK7_V9_PROVENANCE.task7SchemaVersion ||
      Object.keys(manifest.task7Contracts?.types ?? {}).length !==
        TASK8_TASK7_V9_PROVENANCE.task7TypeCount) findings.push(task8Issue(
    "TASK8_TASK7_V9_SCHEMA_MISMATCH",
    `${String(manifest.task7Contracts?.schemaVersion)}:${
      Object.keys(manifest.task7Contracts?.types ?? {}).length}`,
  ));
  const inventorySha256 = task8CanonicalInventorySha256(inventory);
  if (inventorySha256 !== TASK8_SCENARIO_INVENTORY_CANONICAL_SHA256) {
    findings.push(task8Issue(
      "TASK8_INVENTORY_CONTRACT_MISMATCH",
      `${inventorySha256}/${TASK8_SCENARIO_INVENTORY_CANONICAL_SHA256}`,
    ));
  }
  if (
    JSON.stringify(inventory.commitDominators) !==
    JSON.stringify(TASK8_C_COMMIT_DOMINATORS)
  ) {
    findings.push(task8Issue("TASK8_COMMIT_DOMINATORS_MISMATCH", "13 ordered nodes"));
  }
  if (JSON.stringify(inventory.commitDominatorDescriptors) !==
      JSON.stringify(TASK8_C_DOMINATOR_DESCRIPTORS)) {
    findings.push(task8Issue(
      "TASK8_COMMIT_DOMINATOR_DESCRIPTORS_MISMATCH",
      "13 exact ingress/success descriptors",
    ));
  }
  if (JSON.stringify(inventory.postTask7Contracts) !== JSON.stringify(
    TASK8_POST_TASK7_CONTRACTS,
  )) {
    findings.push(task8Issue("TASK8_POST_TASK7_CONTRACTS_MISMATCH", "closed legends/observability"));
  }
  const scenarioIds = new Set();
  const scenarioFamilyCounts = new Map();
  for (const scenario of inventory.scenarios ?? []) {
    if (scenarioIds.has(scenario.id)) {
      findings.push(task8Issue("TASK8_SCENARIO_ID_DUPLICATE", scenario.id));
    }
    scenarioIds.add(scenario.id);
    const family = scenario.id.match(/^T8-SCN-(BRF|BRR|MM|RB|CP|A|B|M|C)-/)?.[1];
    if (family) scenarioFamilyCounts.set(
      family,
      (scenarioFamilyCounts.get(family) ?? 0) + 1,
    );
    findings.push(...validateTask8ScenarioRow(graph, manifest, scenario));
  }
  for (const [family, expectedCount] of Object.entries(TASK8_SCENARIO_FAMILY_COUNTS)) {
    if (scenarioFamilyCounts.get(family) !== expectedCount) {
      findings.push(task8Issue(
        "TASK8_SCENARIO_FAMILY_COUNT_MISMATCH",
        `${family}:${scenarioFamilyCounts.get(family) ?? 0}/${expectedCount}`,
      ));
    }
  }
  const propertyIds = new Set();
  const propertyKinds = new Set([
    "dominance", "selector-lock", "epoch-bounded-nonreachability",
    "cardinality", "ordered-path", "exact-paths", "invariant",
    "manifest-loop-oracle", "reverse-coreachability", "exact-contract",
    "closed-union", "product-automaton", "shared-runner-acceptance",
    "creative-evidence", "task7-runtime-contract", "task7-v9-runtime-contract",
  ]);
  for (const property of inventory.properties ?? []) {
    if (typeof property.id !== "string" || !/^T8-PROP-[A-Z0-9-]+$/.test(property.id)) {
      findings.push(task8Issue("TASK8_PROPERTY_ID_INVALID", String(property.id)));
    } else if (propertyIds.has(property.id)) {
      findings.push(task8Issue("TASK8_PROPERTY_ID_DUPLICATE", property.id));
    }
    propertyIds.add(property.id);
    if (
      !["PRE_TASK7", "POST_TASK7"].includes(property.phase) ||
      !propertyKinds.has(property.kind)
    ) findings.push(task8Issue("TASK8_PROPERTY_METADATA_INVALID", String(property.id)));
    for (const field of ["requiredNodesRef", "commitRequirementRef", "inventoryPath"]) {
      const pointer = property[field];
      if (
        pointer !== undefined && !pointer.includes("*") &&
        task8PointerValue(inventory, pointer) === undefined
      ) findings.push(task8Issue(
        "TASK8_PROPERTY_REFERENCE_INVALID",
        `${property.id}:${field}:${pointer}`,
      ));
    }
    for (const pointer of property.inventoryPaths ?? []) {
      if (task8PointerValue(inventory, pointer) === undefined) findings.push(task8Issue(
        "TASK8_PROPERTY_REFERENCE_INVALID",
        `${property.id}:inventoryPaths:${pointer}`,
      ));
    }
    if (
      property.manifestPath !== undefined &&
      task8PointerValue(manifest, property.manifestPath) === undefined
    ) findings.push(task8Issue(
      "TASK8_PROPERTY_REFERENCE_INVALID",
      `${property.id}:manifestPath:${property.manifestPath}`,
    ));
    findings.push(...validateTask8PropertyRow(graph, manifest, inventory, property));
  }
  if (JSON.stringify([...propertyIds]) !== JSON.stringify(TASK8_REQUIRED_PROPERTY_IDS)) {
    findings.push(task8Issue("TASK8_PROPERTY_SET_MISMATCH", "45 ordered stable IDs"));
  }
  const loopProperty = inventory.properties?.find(({ id }) =>
    id === "T8-PROP-LIVE-001-LOOP-EXHAUSTION");
  if (
    loopProperty?.expectedCount !== 201 ||
    manifest.loops?.length !== loopProperty.expectedCount
  ) findings.push(task8Issue(
    "TASK8_LOOP_ORACLE_COUNT_MISMATCH",
    `${manifest.loops?.length ?? 0}/201`,
  ));
  const checkpointProperty = inventory.properties.find(({ id }) =>
    id === "T8-PROP-CHECKPOINT-001-PROOF-SCHEMA");
  if (checkpointProperty?.briefSha256 !== TASK8_AUTHORITATIVE_BRIEF_SHA256) {
    findings.push(task8Issue(
      "TASK8_CHECKPOINT_PROPERTY_BRIEF_SHA_MISMATCH",
      String(checkpointProperty?.briefSha256),
    ));
  }
  findings.push(...validateTask8ResultMatrices(manifest, inventory));
  findings.push(...validateTask8CheckpointModel(graph, inventory));
  findings.push(...validateTask8OutcomeProjectionInventory(manifest, inventory));
  findings.push(...validateTask8EffectCapabilityInventory(
    graph,
    manifest,
    inventory,
  ));
  return findings;
}

function task8HasExactEdge(graph, from, guard, to) {
  return (graph.outgoing.get(from) ?? []).filter((edge) =>
    edge.guard === guard && edge.to === to).length === 1;
}

function validateTask8CreativeEvidence(graph, manifest) {
  const findings = [];
  for (const [from, guard, to] of TASK8_CREATIVE_EDGES) {
    if (!task8HasExactEdge(graph, from, guard, to)) findings.push(task8Issue(
      "TASK8_CREATIVE_EVIDENCE_EDGE_MISMATCH",
      `${from}:${guard}:${to}`,
    ));
  }
  if (JSON.stringify(manifest.task7Contracts?.types?.CreativeContext) !==
      JSON.stringify(TASK8_CREATIVE_CONTEXT_CONTRACT)) {
    findings.push(task8Issue(
      "TASK8_CREATIVE_CONTEXT_CONTRACT_MISMATCH",
      "task7Contracts.types.CreativeContext",
    ));
  }
  const invariantRows = manifest.task7Contracts?.globalInvariants ?? [];
  for (const expectedRow of TASK8_CREATIVE_INVARIANT_ROWS) {
    if (invariantRows.filter((row) =>
      JSON.stringify(row) === JSON.stringify(expectedRow)).length !== 1) {
      findings.push(task8Issue(
        "TASK8_CREATIVE_INVARIANT_MISMATCH",
        expectedRow[0],
      ));
    }
  }
  return findings;
}

function validateTask8SelectorSafety(graph) {
  const findings = [];
  for (const [status, resultNode] of [
    ["BLOCKED", "alg2_a_result_blocked"],
    ["ABSTAINED", "alg2_a_result_abstained"],
  ]) {
    for (const forbiddenTarget of ["alg2_m_call_b", "alg2_m_call_c", "alg2_c_cm100"]) {
      if (task8Reachable(graph, {
        start: resultNode,
        target: forbiddenTarget,
        selectorLocks: { alg2_m_context_gate: status },
      })) findings.push(task8Issue(
        "TASK8_CONTEXT_GATE_CORRELATION_BYPASS",
        `${status}:${forbiddenTarget}`,
      ));
    }
  }
  if (task8Reachable(graph, {
    start: "alg2_a_n34",
    target: "alg2_a_n35",
    selectorLocks: { alg2_a_d43: "UNCHANGED" },
    allowedNodePrefix: "alg2_a_",
  }) || task8Reachable(graph, {
    start: "alg2_a_n34",
    target: "alg2_a_n32",
    selectorLocks: { alg2_a_d43: "UNCHANGED" },
    allowedNodePrefix: "alg2_a_",
  })) findings.push(task8Issue("TASK8_LATENT_UNSAFE_PROMOTION", "alg2_a_n34"));
  for (const guard of ["REQUIRED_ERROR", "REQUIRED_UNKNOWN", "REQUIRED_TIMEOUT"] ) {
    if (task8Reachable(graph, {
      start: "alg2_c_coverage",
      target: "alg2_c_cm100",
      selectorLocks: {
        alg2_c_coverage: guard,
        alg2_c_validator_retry_budget: "EXHAUSTED",
      },
      allowedNodePrefix: "alg2_c_",
    })) findings.push(task8Issue("TASK8_VALIDATOR_NONPASS_COMMIT_BYPASS", guard));
  }
  for (const guard of ["OVERLAP_UNSAFE", "SEMANTIC_UNCERTAINTY"]) {
    if (task8Reachable(graph, {
      start: "alg2_c_cm040",
      target: "alg2_c_cm100",
      selectorLocks: { alg2_c_cm040: guard },
      allowedNodePrefix: "alg2_c_",
    }) || task8Reachable(graph, {
      start: "alg2_c_cm040",
      target: "alg2_c_safe_rebase",
      selectorLocks: { alg2_c_cm040: guard },
      allowedNodePrefix: "alg2_c_",
    })) findings.push(task8Issue("TASK8_SEMANTIC_CONFLICT_COMMIT_BYPASS", guard));
  }
  return findings;
}

function validateTask8CapabilityAndCancellation(graph, manifest) {
  const findings = [];
  for (const [nodeId, guard, expectedTarget] of [
    ["alg2_c_preflight", "UNAUTHORIZED", "alg2_c_status_blocked"],
    ["alg2_c_cm030", "GRANT_REVOKED", "alg2_c_status_blocked"],
    ["alg2_c_cm090", "DENIED", "alg2_c_status_blocked"],
  ]) {
    if (!task8HasExactEdge(graph, nodeId, guard, expectedTarget) || task8Reachable(graph, {
      start: nodeId,
      target: "alg2_c_cm100",
      selectorLocks: { [nodeId]: guard },
      allowedNodePrefix: "alg2_c_",
    })) findings.push(task8Issue("TASK8_COMMIT_CAPABILITY_BYPASS", `${nodeId}:${guard}`));
  }
  if (
    !task8HasExactEdge(
      graph,
      "alg2_async_cancel",
      "BEFORE_COMMIT_PERMIT",
      "alg2_async_cancel_before",
    ) ||
    task8Reachable(graph, {
      start: "alg2_cmd_cancel",
      target: "alg2_c_cm100",
      selectorLocks: {
        alg2_async_router: "CANCEL",
        alg2_async_cancel: "BEFORE_COMMIT_PERMIT",
      },
    })
  ) findings.push(task8Issue("TASK8_CANCEL_BEFORE_PERMIT_COMMIT_BYPASS", "CANCEL"));
  if (
    manifest.canonicalMutationNodes?.length !== 1 ||
    manifest.canonicalMutationNodes[0] !== "alg2_c_cm100"
  ) findings.push(task8Issue(
    "TASK8_CANONICAL_MUTATION_OWNER_MISMATCH",
    JSON.stringify(manifest.canonicalMutationNodes),
  ));
  return findings;
}

function validateTask8RebaseSafety(graph) {
  const findings = [];
  const safeRebaseEdges = graph.outgoing.get("alg2_c_safe_rebase") ?? [];
  if (
    safeRebaseEdges.length !== 1 ||
    safeRebaseEdges[0].guard !== "new base/hash; only full C successor" ||
    safeRebaseEdges[0].to !== "alg2_c_revalidation_request" ||
    !task8HasExactEdge(
      graph,
      "alg2_c_revalidation_request",
      "REVALIDATE_FULL_C",
      "alg2_c_va000",
    ) ||
    task8Reachable(graph, {
      start: "alg2_c_safe_rebase",
      target: "alg2_c_cm100",
      removedNodes: ["alg2_c_va000"],
      allowedNodePrefix: "alg2_c_",
    })
  ) findings.push(task8Issue("TASK8_SAFE_REBASE_REVALIDATION_BYPASS", "alg2_c_va000"));
  return findings;
}

function validateTask8StreamingSafety(graph) {
  const findings = [];
  for (const [guard, forbiddenTarget, code] of [
    ["MALFORMED", "alg2_b_apply", "TASK8_MALFORMED_FRAME_APPLY_BYPASS"],
    ["GAP_BUFFERED", "alg2_b_durable_ack", "TASK8_GAP_DURABLE_ACK_BYPASS"],
  ]) {
    if (task8Reachable(graph, {
      start: "alg2_b_sequence",
      target: forbiddenTarget,
      selectorLocks: { alg2_b_sequence: guard },
      allowedNodePrefix: "alg2_b_",
    })) findings.push(task8Issue(code, guard));
  }
  if (task8Reachable(graph, {
    start: "alg2_b_complete_fence",
    target: "alg2_b_apply",
    selectorLocks: { alg2_b_complete_fence: "STALE" },
    allowedNodePrefix: "alg2_b_",
  })) findings.push(task8Issue("TASK8_LATE_EPOCH_APPLY_BYPASS", "STALE"));
  for (const [from, guard, to] of [
    ["alg2_b_resume_compatibility", "RECONNECT_COMPATIBLE", "alg2_b_reconnect"],
    ["alg2_b_reconnect", "replay > lastDurableSequence", "alg2_b_replay"],
    ["alg2_b_replay", "durable replay complete", "alg2_b_snapshot_sync"],
    ["alg2_b_snapshot_sync", "then current state snapshot", "alg2_b_last_stable"],
    ["alg2_b_last_stable", "last stable checkpoint loaded; re-pin immutable snapshot", "alg2_b_pin_snapshot"],
  ]) {
    if (!task8HasExactEdge(graph, from, guard, to)) {
      findings.push(task8Issue("TASK8_RECONNECT_ORDER_MISMATCH", `${from}:${guard}:${to}`));
    }
  }
  return findings;
}

function validateTask8CostSafety(graph) {
  const findings = [];
  for (const dispatchNode of ["alg2_b_provider_dispatch", "alg2_b_local_dispatch"]) {
    if (task8Reachable(graph, {
      start: "alg2_b_n000",
      target: dispatchNode,
      removedNodes: ["alg2_b_reservation"],
      allowedNodePrefix: "alg2_b_",
    })) findings.push(task8Issue("TASK8_RESERVATION_DOMINANCE_BYPASS", dispatchNode));
  }
  if (!task8HasExactEdge(
    graph,
    "alg2_b_cost_settle",
    "actual cost recorded",
    "alg2_b_viability",
  )) findings.push(task8Issue("TASK8_COST_SETTLEMENT_EDGE_MISSING", "alg2_b_cost_settle"));
  for (const [from, guard, to] of [
    ["alg2_b_reservation_finalize", "RESERVATION_UNKNOWN", "alg2_b_reservation_lookup"],
    ["alg2_b_reconciliation_result", "INDETERMINATE", "alg2_b_reservation_indeterminate"],
  ]) {
    if (!task8HasExactEdge(graph, from, guard, to)) {
      findings.push(task8Issue("TASK8_COST_RECONCILIATION_EDGE_MISSING", `${from}:${guard}`));
    }
  }
  return findings;
}

function validateTask8BranchLiveness(graph, manifest) {
  const terminalOrResumable = new Set([
    manifest.terminalOwner,
    "alg2_m_resumable_intent",
    "alg2_m_resumable_a",
    "alg2_m_resumable_b",
    "alg2_m_resumable_c",
    ...manifest.passiveDeadEnds,
    ...(task8ContractRows(manifest, "TASK6_EXACT_SINK_IDS") ?? []),
    ...(task8ContractRows(manifest, "TASK6_EXTERNAL_TERMINAL_TARGET_IDS") ?? []),
  ]);
  const seen = new Set(terminalOrResumable);
  const queue = [...terminalOrResumable];
  for (let index = 0; index < queue.length; index += 1) {
    for (const edge of graph.incoming.get(queue[index]) ?? []) {
      if (!seen.has(edge.from)) {
        seen.add(edge.from);
        queue.push(edge.from);
      }
    }
  }
  return [...graph.nodes.keys()]
    .filter((id) =>
      id.startsWith("alg2_") &&
      !id.startsWith("alg2_zone_") &&
      !manifest.passiveDeadEnds.includes(id) &&
      !seen.has(id))
    .map((id) => task8Issue("TASK8_BRANCH_HAS_NO_FINAL_OR_RESUMABLE_EXIT", id));
}

function validateTask8ResumableCommands(graph) {
  const findings = [];
  for (const [from, guard, to] of [
    ["alg2_m_resumable_intent", "RESUME(intentRevision)", "alg2_m_intent"],
    ["alg2_m_resumable_a", "RESUME(context checkpoint)", "alg2_m_call_a"],
    ["alg2_m_resumable_b", "RESUME(candidate checkpoint)", "alg2_m_call_b"],
    ...TASK8_CHECKPOINT_RESUME_INGRESSES.map(([, edgeFrom, edgeGuard, edgeTo]) =>
      [edgeFrom, edgeGuard, edgeTo]),
  ]) {
    if (!task8HasExactEdge(graph, from, guard, to)) {
      findings.push(task8Issue("TASK8_RESUMABLE_COMMAND_EDGE_MISSING", `${from}:${guard}:${to}`));
    }
  }
  if (!task8HasExactEdge(graph, "alg2_cmd_cancel", "event CANCEL", "alg2_async_router")) {
    findings.push(task8Issue("TASK8_RESUMABLE_CANCEL_COMMAND_MISSING", "alg2_cmd_cancel"));
  }
  return findings;
}

function validateTask8Task7Readiness(graph, manifest, requiredElementIds) {
  const missingElementIds = requiredElementIds.filter((id) => !graph.nodes.has(id));
  if (missingElementIds.length) return { status: "BLOCKED", missingElementIds, findings: [] };
  const findings = [];
  if (JSON.stringify(TASK7_MANIFEST_CONTRACT.types.CCommitDominator.members) !==
    JSON.stringify(TASK8_C_COMMIT_DOMINATORS)) {
    findings.push(task8Issue("TASK8_TASK7_DOMINATOR_CONTRACT_MISMATCH", "CCommitDominator"));
  }
  if (TASK7_ORACLE.briefSha256 !== TASK8_AUTHORITATIVE_BRIEF_SHA256) {
    findings.push(task8Issue(
      "TASK8_TASK7_BRIEF_SHA_MISMATCH",
      String(TASK7_ORACLE.briefSha256),
    ));
  }
  const expectedCheckpointFields = TASK8_CHECKPOINT_FIELDS;
  if (JSON.stringify(TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof.fields) !==
    JSON.stringify(expectedCheckpointFields)) {
    findings.push(task8Issue(
      "TASK8_TASK7_CHECKPOINT_CONTRACT_MISMATCH",
      "DurableCheckpointProof.fields",
    ));
  }
  const expectedCheckpointProfiles = TASK8_CHECKPOINT_PROFILE_LIST.map((profile) => ({
    name: profile.profileName,
    checkpointKind: profile.checkpointKind,
    sourceCheckpointEdgeId: profile.sourceCheckpointEdgeId,
    allowedResumeRouteIds: profile.allowedResumeRouteIds,
    status: profile.status,
    receiptNodeIds: profile.certifiedNodeIds,
  }));
  const expectedFixedProjectionRows = TASK8_FIXED_OUTCOME_PROJECTIONS.map(
    ([machine, resultType, projectionCase, runOutcomeCode, canonicalTruthRule]) => ({
      machine, resultType, projectionCase, runOutcomeCode, canonicalTruthRule,
    }),
  );
  const expectedTruthProjectionRows = TASK8_TASK6_OUTCOME_TRUTH_PROJECTIONS.map(
    ([machine, resultType, projectionCase, runOutcomeCode, canonicalTruthRule]) => ({
      machine, resultType, projectionCase, runOutcomeCode, canonicalTruthRule,
    }),
  );
  const expectedEffectCapabilities = TASK8_EFFECT_CAPABILITY_BY_TARGET.map(
    ([targetNodeId, capabilityClass]) => ({ targetNodeId, capabilityClass }),
  );
  for (const [actual, expected, detail] of [
    [TASK7_MANIFEST_CONTRACT.types.DominanceFence?.fields,
      TASK8_DOMINANCE_FENCE_FIELDS, "DominanceFence.fields"],
    [TASK7_MANIFEST_CONTRACT.types.NodeReceipt?.commonFields,
      TASK8_NODE_RECEIPT_FIELDS, "NodeReceipt.commonFields"],
    [TASK7_MANIFEST_CONTRACT.types.NodeReceipt?.variants?.[0]?.fields,
      TASK8_NODE_RECEIPT_FIELDS, "NodeReceipt.ROOT.fields"],
    [TASK7_MANIFEST_CONTRACT.types.NodeReceipt?.variants?.[1]?.fields,
      TASK8_NODE_RECEIPT_SUCCESSOR_FIELDS, "NodeReceipt.SUCCESSOR.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CheckpointIssueRequest?.fields,
      TASK8_CHECKPOINT_ISSUE_REQUEST_FIELDS, "CheckpointIssueRequest.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CheckpointIssueRequest?.profiles,
      expectedCheckpointProfiles, "CheckpointIssueRequest.profiles"],
    [TASK7_MANIFEST_CONTRACT.types.CheckpointAccessRequest?.fields,
      TASK8_CHECKPOINT_ACCESS_REQUEST_FIELDS, "CheckpointAccessRequest.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CheckpointObservationReceipt?.fields,
      TASK8_CHECKPOINT_OBSERVATION_FIELDS, "CheckpointObservationReceipt.fields"],
    [TASK7_MANIFEST_CONTRACT.types.ResumeActivationReceipt?.commonFields,
      TASK8_RESUME_ACTIVATION_FIELDS, "ResumeActivationReceipt.commonFields"],
    [TASK7_MANIFEST_CONTRACT.types.ResumeActivationReceipt?.variants?.[0]
      ?.additionalFields, [], "ResumeActivationReceipt.FIRST_ACTIVATION.additionalFields"],
    [TASK7_MANIFEST_CONTRACT.types.ResumeActivationReceipt?.variants?.[1]
      ?.additionalFields, ["priorActivationReceiptHash"],
    "ResumeActivationReceipt.SUCCESSOR_ACTIVATION.additionalFields"],
    [TASK7_MANIFEST_CONTRACT.types.ResumeRouteBinding?.fields,
      TASK8_RESUME_ROUTE_BINDING_FIELDS, "ResumeRouteBinding.fields"],
    [TASK7_MANIFEST_CONTRACT.types.ResumeRouteBinding?.rows,
      TASK8_RESUME_ROUTE_LIST, "ResumeRouteBinding.rows"],
    [TASK7_MANIFEST_CONTRACT.types.VerifiedResumeEnvelope?.fields,
      TASK8_VERIFIED_RESUME_ENVELOPE_FIELDS, "VerifiedResumeEnvelope.fields"],
    [TASK7_MANIFEST_CONTRACT.types.VerifiedExecutionReceiptSet?.variants?.[0]?.fields,
      TASK8_VERIFIED_RECEIPT_SET_FIELDS, "VerifiedExecutionReceiptSet.FRESH.fields"],
    [TASK7_MANIFEST_CONTRACT.types.VerifiedExecutionReceiptSet?.variants?.[1]?.fields,
      TASK8_VERIFIED_RESUMED_RECEIPT_SET_FIELDS,
    "VerifiedExecutionReceiptSet.RESUMED.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CCommitDominatorReceiptDescriptor?.fields,
      ["nodeId", "ingressMode", "ingressEdgeIds", "allowedSuccessEdges"],
    "CCommitDominatorReceiptDescriptor.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CCommitDominatorReceiptDescriptor?.rows,
      TASK8_C_DOMINATOR_DESCRIPTORS, "CCommitDominatorReceiptDescriptor.rows"],
    [TASK7_MANIFEST_CONTRACT.types.CCommitDominanceProof?.commonFields,
      TASK8_COMMIT_DOMINANCE_PROOF_FIELDS, "CCommitDominanceProof.commonFields"],
    [TASK7_MANIFEST_CONTRACT.types.CCommitDominanceProof?.variants?.[0]
      ?.additionalFields, [], "CCommitDominanceProof.FRESH.additionalFields"],
    [TASK7_MANIFEST_CONTRACT.types.CCommitDominanceProof?.variants?.[1]
      ?.additionalFields, ["checkpointProofHash", "verifiedResumeEnvelopeHash"],
    "CCommitDominanceProof.RESUMED.additionalFields"],
    [TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof?.profiles,
      expectedCheckpointProfiles, "DurableCheckpointProof.profiles"],
    [TASK7_MANIFEST_CONTRACT.types.CommitPermit?.fields,
      TASK8_COMMIT_PERMIT_FIELDS, "CommitPermit.fields"],
    [TASK7_MANIFEST_CONTRACT.types.CommitPermit?.observedLatestCancellationSequence,
      "null|Sequence", "CommitPermit.observedLatestCancellationSequence"],
    [TASK7_MANIFEST_CONTRACT.types.CommitPermit?.breakerState,
      "CLOSED", "CommitPermit.breakerState"],
    [TASK7_MANIFEST_CONTRACT.types.CommitPermit?.persistenceBoundary,
      "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED", "CommitPermit.persistenceBoundary"],
    [TASK7_MANIFEST_CONTRACT.types.MOwnedRunOutcomeProjection?.fields,
      TASK8_M_OUTCOME_PROJECTION_FIELDS, "MOwnedRunOutcomeProjection.fields"],
    [TASK7_MANIFEST_CONTRACT.types.MOwnedRunOutcomeProjection?.machines,
      ["RB", "BRF", "BRR"], "MOwnedRunOutcomeProjection.machines"],
    [TASK7_MANIFEST_CONTRACT.types.MOwnedRunOutcomeProjection?.fixedRows,
      expectedFixedProjectionRows, "MOwnedRunOutcomeProjection.fixedRows"],
    [TASK7_MANIFEST_CONTRACT.types.MOwnedRunOutcomeProjection?.outcomeTruthCases,
      expectedTruthProjectionRows, "MOwnedRunOutcomeProjection.outcomeTruthCases"],
    [TASK7_MANIFEST_CONTRACT.writeAdapterCircuit?.effectCapabilityByTarget,
      expectedEffectCapabilities, "WriteAdapterCircuit.effectCapabilityByTarget"],
    [TASK7_MANIFEST_CONTRACT.legend?.runStatus, TASK8_POST_TASK7_CONTRACTS.runStatus,
      "RunStatus"],
    [TASK7_MANIFEST_CONTRACT.legend?.runOutcomeCode,
      TASK8_POST_TASK7_CONTRACTS.runOutcomeCode, "RunOutcomeCode"],
    [TASK7_MANIFEST_CONTRACT.traceScopes, TASK8_POST_TASK7_CONTRACTS.traceScopes,
      "TraceScope"],
    [TASK7_MANIFEST_CONTRACT.observabilityMetrics?.required,
      TASK8_POST_TASK7_CONTRACTS.requiredMetrics, "ObservabilityMetric.required"],
    [TASK7_MANIFEST_CONTRACT.observabilityMetrics?.extensionsV02,
      TASK8_POST_TASK7_CONTRACTS.extensionMetrics, "ObservabilityMetric.extensionsV02"],
    [TASK7_MANIFEST_CONTRACT.securityTripwires,
      TASK8_POST_TASK7_CONTRACTS.securityTripwires, "SecurityTripwire"],
    [TASK7_MANIFEST_CONTRACT.writeAdapterCircuit?.states,
      TASK8_POST_TASK7_CONTRACTS.writeAdapterCircuitStates, "WriteAdapterCircuit.states"],
  ]) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      findings.push(task8Issue("TASK8_TASK7_EXACT_CONTRACT_MISMATCH", detail));
    }
  }
  if (TASK7_MANIFEST_CONTRACT.legend?.terminalOwner !==
    TASK8_POST_TASK7_CONTRACTS.terminalOwner) {
    findings.push(task8Issue("TASK8_TASK7_EXACT_CONTRACT_MISMATCH", "terminalOwner"));
  }
  for (const id of requiredElementIds) {
    if (graph.nodes.get(id)?.label !== TASK7_LABELS[id]) {
      findings.push(task8Issue("TASK8_TASK7_LABEL_MISMATCH", id));
    }
  }
  if (manifest.task7Contracts === undefined) {
    findings.push(task8Issue("TASK8_TASK7_MANIFEST_CONTRACT_MISSING", "task7Contracts"));
  } else if (JSON.stringify(manifest.task7Contracts) !== JSON.stringify(
    TASK7_MANIFEST_CONTRACT,
  )) {
    findings.push(task8Issue("TASK8_TASK7_MANIFEST_CONTRACT_MISMATCH", "task7Contracts"));
  }
  return {
    status: findings.length ? "FAIL" : "PASS",
    missingElementIds: [],
    findings,
  };
}

function evaluateTask8ScenarioRows(graph, manifest, inventory) {
  return inventory.scenarios.map((scenario) => {
    const findings = validateTask8ScenarioRow(graph, manifest, scenario);
    const evidence = [];
    for (const witness of scenario.witnesses) {
      if (witness.kind === "physical") {
        evidence.push(`TRACE ${witness.steps.map(([from, guard, to]) =>
          `${from} --${guard}--> ${to}`).join(" | ")}`);
      } else if (witness.kind === "obligations") {
        evidence.push(`OBLIGATIONS ${witness.triples.map(([from, guard, to]) =>
          `{${from} --${guard}--> ${to}}`).join(" & ")}`);
      } else if (witness.kind === "execution-trace") {
        evidence.push(`EXECUTION_TRACE ${witness.steps.map(([from, guard, to]) =>
          `${from} --${guard}--> ${to}`).join(" | ")} selectors=${
          JSON.stringify(witness.selectorLocks)} deterministicNodes=${
          JSON.stringify(witness.deterministicNodes)}`);
      } else if (witness.kind === "task7-runtime-contract") {
        evidence.push(`TASK7_RUNTIME_CONTRACT ${witness.passiveNodeId} types=${
          JSON.stringify(witness.typeNames)} clause=${JSON.stringify(
            witness.requiredClause,
          )}`);
      } else if (witness.kind === "task7-v9-runtime-contract") {
        evidence.push(`TASK7_V9_RUNTIME_CONTRACT check=${witness.runtimeCheck} types=${
          JSON.stringify(witness.typeNames)} cards=${JSON.stringify(
            witness.cardClauses,
          )}`);
      } else if (witness.kind === "contract") {
        evidence.push(`${witness.contract}[${JSON.stringify(witness.key)}]`);
      } else if (witness.kind === "manifest-row") {
        evidence.push(`${witness.path}[${JSON.stringify(witness.key)}]`);
      }
    }
    return {
      id: scenario.id,
      phase: scenario.phase,
      status: findings.length ? "FAIL" : "PASS",
      evidence,
      selectorLocks: scenario.selectorLocks ?? {},
      expected: scenario.expected,
      forbiddenNodes: scenario.forbiddenNodes ?? [],
      findings,
    };
  });
}

export function runTask8ScenarioSuite(
  scene,
  graph,
  manifest,
  inventory,
  { sharedRunnerContext } = {},
) {
  const malformedFinding = task8InventoryMalformedFinding(inventory);
  if (malformedFinding) return {
    schemaVersion: null,
    scene: { nodes: graph.nodes.size, edges: graph.edges.length },
    preTask7: {
      status: "FAIL",
      findings: [malformedFinding],
      recordedBaseline: null,
    },
    postTask7: {
      status: "BLOCKED",
      missingElementIds: [],
      findings: [malformedFinding],
    },
    findings: [malformedFinding],
    scenarioResults: [],
    propertyResults: [],
    scenarioCount: 0,
    propertyCount: 0,
    task7OracleElementCount: TASK7_ELEMENT_ORDER.length / 2,
  };
  const preFindings = [
    ...validateTask8ScenarioInventory(graph, manifest, inventory),
    ...validateTask8FreshCommitSafety(graph),
    ...validateTask8SelectorSafety(graph),
    ...validateTask8CreativeEvidence(graph, manifest),
    ...validateTask8CapabilityAndCancellation(graph, manifest),
    ...validateTask8RebaseSafety(graph),
    ...validateTask8StreamingSafety(graph),
    ...validateTask8CostSafety(graph),
    ...validateTask8ResumableCommands(graph),
    ...validateTask8BranchLiveness(graph, manifest),
    ...validateLoops(graph, { loops: manifest.loops ?? [] }),
  ];
  const requiredTask7Elements = inventory.baselines.postTask7.requiredElementIds;
  const postTask7 = validateTask8Task7Readiness(
    graph,
    manifest,
    requiredTask7Elements,
  );
  const scenarioResults = evaluateTask8ScenarioRows(graph, manifest, inventory);
  const postTask7Findings = postTask7.status === "BLOCKED"
    ? postTask7.missingElementIds.map((id) => task8Issue(
        "TASK8_POST_TASK7_BLOCKED",
        id,
      ))
    : postTask7.findings;
  const scenarioFindings = scenarioResults.flatMap((scenario) =>
    scenario.status === "FAIL"
      ? scenario.findings.map((finding) => task8Issue(
          finding.code,
          `${scenario.id}:${finding.detail}`,
        ))
      : []);
  const findings = [
    ...preFindings,
    ...postTask7Findings,
    ...scenarioFindings,
  ];
  const hasSharedRunnerContext =
    sharedRunnerContext?.kind === "TASK8_SHARED_RUNNER_CONTEXT" &&
    Array.isArray(sharedRunnerContext.baseIssues);
  const propertyResults = inventory.properties.map((property) => {
    const propertyFindings = validateTask8PropertyRow(
      graph,
      manifest,
      inventory,
      property,
    );
    if (property.id === "T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES") {
      if (hasSharedRunnerContext) return {
        ...property,
        status: propertyFindings.length === 0 &&
          sharedRunnerContext.baseIssues.length === 0 && findings.length === 0
          ? "PASS"
          : "FAIL",
        findings: propertyFindings,
      };
      return {
        ...property,
        status: "NOT_RUN",
        reason: "explicit shared-runner context is required",
        findings: propertyFindings,
      };
    }
    if (property.phase === "POST_TASK7" && postTask7.status !== "PASS") {
      return { ...property, status: postTask7.status, findings: propertyFindings };
    }
    return {
      ...property,
      status: propertyFindings.length ? "FAIL" : "PASS",
      findings: propertyFindings,
    };
  });
  return {
    schemaVersion: inventory.schemaVersion,
    scene: { nodes: graph.nodes.size, edges: graph.edges.length },
    preTask7: {
      status: preFindings.length ? "FAIL" : "PASS",
      findings: preFindings,
      recordedBaseline: inventory.baselines.preTask7,
    },
    postTask7,
    findings,
    scenarioResults,
    propertyResults,
    scenarioCount: inventory.scenarios.length,
    propertyCount: inventory.properties.length,
    task7OracleElementCount: TASK7_ELEMENT_ORDER.length / 2,
  };
}

function task8MarkdownCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function renderTask8ScenarioMarkdown({
  inventory,
  report,
  sceneSha256,
  manifestSha256,
  task7OracleSha256,
  inventorySha256,
  runnerReport,
}) {
  if (task8InventoryMalformedFinding(inventory) || report.findings.length > 0) {
    throw new Error("Task 8 report generation requires a validated clean inventory");
  }
  const scenarioFamilies = Object.fromEntries(Object.keys(
    TASK8_SCENARIO_FAMILY_COUNTS,
  ).map((family) => [family, inventory.scenarios.filter(({ id }) =>
    id.startsWith(`T8-SCN-${family}-`)).length]));
  const propertyCategories = {};
  for (const property of inventory.properties) {
    const category = property.id.split("-")[2];
    propertyCategories[category] = (propertyCategories[category] ?? 0) + 1;
  }
  const executionTraces = inventory.scenarios.flatMap(({ witnesses }) =>
    witnesses.filter(({ kind }) => kind === "execution-trace"));
  const choiceLockCount = executionTraces.reduce((sum, witness) =>
    sum + Object.keys(witness.selectorLocks).length, 0);
  const deterministicProofCount = executionTraces.reduce((sum, witness) =>
    sum + witness.deterministicNodes.length, 0);
  const scenarioRows = report.scenarioResults.map((result, index) => {
    const scenario = inventory.scenarios[index];
    return `| ${task8MarkdownCell(scenario.id)} | ${scenario.phase} | ${
      task8MarkdownCell(scenario.requirement)} | ${task8MarkdownCell(
        result.evidence.join("; "),
      )} | ${task8MarkdownCell(JSON.stringify(scenario.expected))} | ${result.status} |`;
  });
  const propertyRows = report.propertyResults.map((property) =>
    `| ${task8MarkdownCell(property.id)} | ${property.phase} | ${
      task8MarkdownCell(property.kind)} | ${property.status} |`);
  return `# Design agent executable algorithm v0.2 — Task 8 scenario report

Generated from the closed, selector-locked Task 8 inventory after validating
every scenario witness and every property against the physical graph or an older
manifest/oracle invariant. Row SHA-256 seals close every nested schema; a seal
never grants PASS without the independent semantic check.

## Frozen inputs

- Scene SHA-256: ${sceneSha256}
- Manifest SHA-256: ${manifestSha256}
- Task 7 oracle SHA-256: ${task7OracleSha256}
- Scenario inventory SHA-256: ${inventorySha256}
- Authoritative brief SHA-256: ${TASK8_AUTHORITATIVE_BRIEF_SHA256}
- Execution semantics: ${inventory.executionSemantics.mode}
- C commit proof: 13 ordered physical dominators; raw visited topology grants no credit.

## Validated result

\`\`\`json
${JSON.stringify({
  ok: runnerReport.ok,
  nodes: runnerReport.nodes,
  edges: runnerReport.edges,
  issues: runnerReport.issues,
  preTask7: report.preTask7.status,
  postTask7: report.postTask7.status,
  scenarios: {
    total: report.scenarioCount,
    pass: report.scenarioResults.filter(({ status }) => status === "PASS").length,
    fail: report.scenarioResults.filter(({ status }) => status === "FAIL").length,
  },
  properties: {
    total: report.propertyCount,
    pass: report.propertyResults.filter(({ status }) => status === "PASS").length,
    fail: report.propertyResults.filter(({ status }) => status === "FAIL").length,
    blocked: report.propertyResults.filter(({ status }) => status === "BLOCKED").length,
    notRun: report.propertyResults.filter(({ status }) => status === "NOT_RUN").length,
  },
  finalProperty: report.propertyResults.find(({ id }) =>
    id === "T8-PROP-FINAL-001-VALIDATOR-ZERO-ISSUES")?.status,
}, null, 2)}
\`\`\`

The public CLI remains exactly \`{ok,nodes,edges,issues}\`. Task 8 findings,
including post-Task-7 \`BLOCKED\` findings, are flattened deterministically by the
shared runner. The final property can pass only in explicit clean runner context.

## Evidence vocabulary

- \`TRACE\` and \`EXECUTION_TRACE\` are contiguous physical triples.
- \`OBLIGATIONS\` is a set of independently proved physical triples. It is never
  called a path. Each of the 14 obligation scenarios also has one explicit,
  selector-locked execution trace from its stated source to its expected endpoint.
- The ${executionTraces.length} traces contain ${choiceLockCount} actual choice-point selector locks and ${deterministicProofCount} explicit deterministic-node proofs.
  The validator derives both sets from physical outgoing edges and rejects any
  missing, extra, or false classification.
- Contract and manifest witnesses must resolve to exactly one immutable row.

## Exact counts and categories

The previous 77-scenario/33-property inventory is a lower bound. The validated
inventory contains exactly ${report.scenarioCount} scenarios and ${report.propertyCount}
properties. Scenario families: \`${JSON.stringify(scenarioFamilies)}\`.
Property categories: \`${JSON.stringify(propertyCategories)}\`.

Creative coverage is end-to-end: reference role/scope/licence/do-not-copy and
transform log; independent near/far pre-reference lanes; separate
population/project/personal/task preferences; consistency versus quality/debt;
named evaluation vector with no scalar compensation; advisory-only aesthetic
critique; and nondominated Pareto outcomes routed to human value policy. These
are safety/control claims backed by graph triples and frozen invariants—not a
claim that beauty predicts or improves design quality.

## Scenario results

| Scenario | Phase | Requirement | Validated evidence | Expected | Result |
|---|---|---|---|---|---|
${scenarioRows.join("\n")}

## Property results

| Property | Phase | Kind | Result |
|---|---|---|---|
${propertyRows.join("\n")}
`;
}
