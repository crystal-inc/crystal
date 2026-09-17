import {
  deterministicErrorDetail,
  issue,
  sha256Json,
  task6ExactJsonEqual,
} from "./validate-algorithm-v0.2.core.mjs";
import {
  arrowPoints,
  segmentCrossesRectangleInterior,
  validateShapeOverlaps,
} from "./validate-algorithm-v0.2.implementation.mjs";
import { validateTask6BaselineImmutability } from "./validate-algorithm-v0.2.scene-validation.mjs";
import {
  TASK7_ELEMENT_ORDER,
  TASK7_MANIFEST_CONTRACT,
  TASK7_SCENE_ELEMENTS,
} from "./validate-algorithm-v0.2.task7-oracle.mjs";
import {
  commitBindingsAreByteIdentical,
  commitPermitAllowsCanonicalWrite as runtimeCommitPermitAllowsCanonicalWrite,
  durableCheckpointProofIsAuthoritative,
  validateApprovalBinding,
  validateCommitPermit,
  validateCommitTransaction,
} from "./validate-algorithm-v0.2.task7-runtime-contracts.mjs";

const TASK7_IDS = new Set(TASK7_ELEMENT_ORDER);
const TASK7_NODE_IDS = new Set(TASK7_MANIFEST_CONTRACT.sceneContract.passiveNodeIds);
const BOUNDARY_GROUPS = [
  "A_TO_M",
  "B_TO_M",
  "C_TO_M",
  "TASK6_TO_M",
  "EGRESS_PERMIT",
  "COMMIT_PERMIT",
  "C_CHECKPOINT_ORIGIN",
  "C_CHECKPOINT_CONTROL",
  "C_RESUME",
  "C_RESTART_ENTRY",
  "M_TERMINAL",
];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeNonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function safePositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function nonemptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function hasNonemptyStringFields(record, fields) {
  return isRecord(record) && fields.every((field) => nonemptyString(record[field]));
}

function isNonemptyStringArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every(nonemptyString);
}

function pointerValue(root, pointer) {
  if (typeof pointer !== "string" || !pointer.startsWith("/")) return undefined;
  let current = root;
  for (const rawPart of pointer.slice(1).split("/")) {
    const part = rawPart.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isRecord(current) && !Array.isArray(current)) return undefined;
    if (!Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

export function modelDispatchPermitAllows(permit, dispatch) {
  const fields = TASK7_MANIFEST_CONTRACT.types.ModelDispatchPermit.fields;
  const dispatchFields = [
    "permitId",
    "permitHash",
    "jobId",
    "generationJobHash",
    "egressBundleId",
    "egressBundleHash",
    "routeId",
    "payloadHash",
    "runEpoch",
    "intentRevisionHash",
    "cancelEpoch",
    "now",
  ];
  if (
    !exactKeys(dispatch, dispatchFields) ||
    !validHashedRecord(permit, "permitHash", fields) ||
    !hasNonemptyStringFields(permit, [
      "permitId", "jobId", "generationJobHash", "egressBundleId",
      "egressBundleHash", "routeId", "payloadHash", "intentRevisionHash",
      "permitHash",
    ]) ||
    !hasNonemptyStringFields(dispatch, [
      "permitId", "permitHash", "jobId", "generationJobHash", "egressBundleId",
      "egressBundleHash", "routeId", "payloadHash", "intentRevisionHash",
    ]) ||
    dispatch.permitId !== permit.permitId ||
    dispatch.permitHash !== permit.permitHash
  ) return false;
  if (
    !safeNonnegativeInteger(dispatch.now) ||
    !safeNonnegativeInteger(permit.expiresAt) ||
    !safeNonnegativeInteger(permit.runEpoch) ||
    !safeNonnegativeInteger(permit.cancelEpoch)
  ) return false;
  if (!(dispatch.now < permit.expiresAt)) return false;
  return [
    "jobId",
    "generationJobHash",
    "egressBundleId",
    "egressBundleHash",
    "routeId",
    "payloadHash",
    "runEpoch",
    "intentRevisionHash",
    "cancelEpoch",
  ].every((field) => permit[field] === dispatch[field]);
}

function exactKeys(record, fields) {
  return isRecord(record) && task6ExactJsonEqual(Object.keys(record), fields);
}

function validHashedRecord(record, hashField, fields) {
  if (!exactKeys(record, fields)) return false;
  const preimage = Object.fromEntries(fields
    .filter((field) => field !== hashField)
    .map((field) => [field, record[field]]));
  return record[hashField] === sha256Json(preimage);
}

function nodeReceiptFields(receipt) {
  const variants = TASK7_MANIFEST_CONTRACT.types.NodeReceipt.variants;
  return variants.find(({ kind }) => kind === receipt?.chainKind)?.fields;
}

function validateNodeReceiptChain(receipts, {
  startNodeIndex,
  runId,
  runEpoch,
  attemptId,
  dominanceEpoch,
  dominanceFenceHash,
  attemptRootHash,
  maximumDurableSequence = Infinity,
  minimumDurableSequence = -Infinity,
}) {
  if (!Array.isArray(receipts)) return false;
  const descriptors = TASK7_MANIFEST_CONTRACT.types.CCommitDominatorReceiptDescriptor.rows;
  const receiptIds = new Set();
  let prior;
  let priorSequence = minimumDurableSequence;
  for (const [offset, receipt] of receipts.entries()) {
    const fields = nodeReceiptFields(receipt);
    const descriptor = descriptors[startNodeIndex + offset];
    if (!fields || !descriptor || !validHashedRecord(receipt, "receiptHash", fields)) return false;
    if (
      !hasNonemptyStringFields(receipt, [
        "receiptId", "nodeId", "runId", "attemptId", "dominanceFenceHash",
        "successEdgeId", "successGuard", "completedDurableEventId",
        "attemptRootHash", "chainKind", "receiptHash",
      ]) ||
      !isNonemptyStringArray(receipt.ingressEdgeIds) ||
      receiptIds.has(receipt.receiptId) ||
      !safeNonnegativeInteger(receipt.runEpoch) ||
      !safeNonnegativeInteger(receipt.dominanceEpoch) ||
      !safeNonnegativeInteger(receipt.ordinal) ||
      !safePositiveInteger(receipt.completedDurableSequence) ||
      receipt.nodeId !== descriptor.nodeId ||
      receipt.runId !== runId ||
      receipt.runEpoch !== runEpoch ||
      receipt.attemptId !== attemptId ||
      receipt.dominanceEpoch !== dominanceEpoch ||
      receipt.dominanceFenceHash !== dominanceFenceHash ||
      receipt.attemptRootHash !== attemptRootHash ||
      receipt.ordinal !== offset ||
      receipt.completedDurableSequence <= priorSequence ||
      receipt.completedDurableSequence >= maximumDurableSequence
    ) return false;
    if (descriptor.ingressMode === "ALL") {
      if (!task6ExactJsonEqual(receipt.ingressEdgeIds, descriptor.ingressEdgeIds)) return false;
    } else if (
      !Array.isArray(receipt.ingressEdgeIds) ||
      receipt.ingressEdgeIds.length !== 1 ||
      !descriptor.ingressEdgeIds.includes(receipt.ingressEdgeIds[0])
    ) return false;
    if (!descriptor.allowedSuccessEdges.some(([edgeId, guard]) =>
      receipt.successEdgeId === edgeId && receipt.successGuard === guard
    )) return false;
    if (offset === 0) {
      if (receipt.chainKind !== "ROOT") return false;
    } else if (
      receipt.chainKind !== "SUCCESSOR" ||
      !nonemptyString(receipt.predecessorReceiptHash) ||
      receipt.predecessorReceiptHash !== prior.receiptHash
    ) return false;
    prior = receipt;
    priorSequence = receipt.completedDurableSequence;
    receiptIds.add(receipt.receiptId);
  }
  return true;
}

function checkpointProfile(proof) {
  return TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof.profiles.find(({ checkpointKind }) =>
    proof?.checkpointKind === checkpointKind
  );
}

const AUTHORITATIVE_CHECKPOINT_STATE_FIELDS = [
  "checkpointId",
  "checkpointHash",
  "checkpointKind",
  "sourceCheckpointEdgeId",
  "allowedResumeRouteIds",
  "runId",
  "checkpointRunEpoch",
  "dominanceEpoch",
  "dominanceFence",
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
  "authoritativeCheckpointStateHash",
];

const CHECKPOINT_STATE_PROOF_FIELDS = [
  "checkpointId",
  "checkpointHash",
  "checkpointKind",
  "sourceCheckpointEdgeId",
  "runId",
  "checkpointRunEpoch",
  "dominanceEpoch",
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
];

const DOMINANCE_FENCE_REQUIRED_STRING_FIELDS = [
  "fenceId", "runId", "intentRevisionId", "intentRevisionHash",
  "candidateId", "candidateHash", "patchSetId", "patchSetHash",
  "baseVersionId", "baseContentHash", "contextBundleId", "contextHash",
  "policyBundleVersion", "policyBundleHash", "dependencySnapshotId",
  "dependencySnapshotHash", "readSetId", "readSetHash", "fenceHash",
];

const CHECKPOINT_PROOF_REQUIRED_STRING_FIELDS = [
  "proofId", "checkpointId", "checkpointHash", "checkpointKind",
  "sourceCheckpointEdgeId", "runId", "dominanceFenceHash", "intentRevisionId",
  "intentRevisionHash", "grantId", "grantHash", "stage", "status",
  "candidateId", "candidateHash", "patchSetId", "patchSetHash",
  "baseVersionId", "baseContentHash", "contextBundleId", "contextHash",
  "policyBundleVersion", "policyBundleHash", "dependencySnapshotId",
  "dependencySnapshotHash", "readSetId", "readSetHash",
  "checkpointDurableEventId", "proofHash",
];

const AUTHORITATIVE_CHECKPOINT_REQUIRED_STRING_FIELDS = [
  "checkpointId", "checkpointHash", "checkpointKind", "sourceCheckpointEdgeId",
  "runId", "intentRevisionId", "intentRevisionHash", "grantId", "grantHash",
  "stage", "status", "candidateId", "candidateHash", "patchSetId",
  "patchSetHash", "baseVersionId", "baseContentHash", "contextBundleId",
  "contextHash", "policyBundleVersion", "policyBundleHash",
  "dependencySnapshotId", "dependencySnapshotHash", "readSetId", "readSetHash",
  "checkpointDurableEventId", "authoritativeCheckpointStateHash",
];

function authoritativeCheckpointStateMatches(proof, state) {
  const fence = state?.dominanceFence;
  if (
    !validHashedRecord(
      state,
      "authoritativeCheckpointStateHash",
      AUTHORITATIVE_CHECKPOINT_STATE_FIELDS,
    ) ||
    !validHashedRecord(
      fence,
      "fenceHash",
      TASK7_MANIFEST_CONTRACT.types.DominanceFence.fields,
    ) ||
    !hasNonemptyStringFields(state, AUTHORITATIVE_CHECKPOINT_REQUIRED_STRING_FIELDS) ||
    !isNonemptyStringArray(state.allowedResumeRouteIds) ||
    !hasNonemptyStringFields(fence, DOMINANCE_FENCE_REQUIRED_STRING_FIELDS) ||
    !safeNonnegativeInteger(state.checkpointRunEpoch) ||
    !safeNonnegativeInteger(state.dominanceEpoch) ||
    !safeNonnegativeInteger(state.intentRevisionSequence) ||
    !safeNonnegativeInteger(state.cancelEpoch) ||
    !safeNonnegativeInteger(state.grantRevocationVersion) ||
    !safeNonnegativeInteger(state.grantExpiresAt) ||
    !safePositiveInteger(state.checkpointDurableSequence) ||
    !safeNonnegativeInteger(fence.dominanceEpoch) ||
    !safeNonnegativeInteger(fence.intentRevisionSequence) ||
    !safeNonnegativeInteger(fence.cancelEpoch) ||
    !task6ExactJsonEqual(
      state.allowedResumeRouteIds,
      proof.allowedResumeRouteIds,
    ) ||
    proof.dominanceFenceHash !== fence.fenceHash ||
    proof.dominanceEpoch !== fence.dominanceEpoch
  ) return false;
  if (!CHECKPOINT_STATE_PROOF_FIELDS.every((field) => state[field] === proof[field])) {
    return false;
  }
  return [
    "runId",
    "intentRevisionId",
    "intentRevisionSequence",
    "intentRevisionHash",
    "cancelEpoch",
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
  ].every((field) => proof[field] === fence[field]);
}

export function durableCheckpointProofAllowsResume(proof, context = {}) {
  const contract = TASK7_MANIFEST_CONTRACT.types.DurableCheckpointProof;
  if (
    !isRecord(context) ||
    !durableCheckpointProofIsAuthoritative(proof, context.checkpointStore) ||
    !validHashedRecord(proof, "proofHash", contract.fields) ||
    !hasNonemptyStringFields(proof, CHECKPOINT_PROOF_REQUIRED_STRING_FIELDS) ||
    !isNonemptyStringArray(proof.allowedResumeRouteIds) ||
    !authoritativeCheckpointStateMatches(
      proof,
      context.authoritativeCheckpointState,
    )
  ) return false;
  const profile = checkpointProfile(proof);
  if (
    !profile ||
    proof.stage !== contract.stage ||
    proof.sourceCheckpointEdgeId !== profile.sourceCheckpointEdgeId ||
    proof.status !== profile.status ||
    !task6ExactJsonEqual(proof.allowedResumeRouteIds, profile.allowedResumeRouteIds) ||
    !Array.isArray(proof.certifiedNodeReceipts) ||
    proof.certifiedNodeReceipts.length !== profile.receiptNodeIds.length ||
    !safeNonnegativeInteger(proof.checkpointRunEpoch) ||
    !safeNonnegativeInteger(proof.dominanceEpoch) ||
    !safeNonnegativeInteger(proof.intentRevisionSequence) ||
    !safeNonnegativeInteger(proof.cancelEpoch) ||
    !safeNonnegativeInteger(proof.grantRevocationVersion) ||
    !safeNonnegativeInteger(proof.grantExpiresAt) ||
    !safePositiveInteger(proof.checkpointDurableSequence) ||
    !(safeNonnegativeInteger(context.now) && context.now < proof.grantExpiresAt)
  ) return false;
  for (const [proofField, contextField] of [
    ["intentRevisionId", "currentIntentRevisionId"],
    ["intentRevisionSequence", "currentIntentRevisionSequence"],
    ["intentRevisionHash", "currentIntentRevisionHash"],
    ["cancelEpoch", "currentCancelEpoch"],
    ["grantId", "currentGrantId"],
    ["grantHash", "currentGrantHash"],
    ["grantRevocationVersion", "currentGrantRevocationVersion"],
  ]) if (proof[proofField] !== context[contextField]) return false;
  if (proof.certifiedNodeReceipts.length === 0) return true;
  const root = proof.certifiedNodeReceipts[0];
  return validateNodeReceiptChain(proof.certifiedNodeReceipts, {
    startNodeIndex: 0,
    runId: proof.runId,
    runEpoch: proof.checkpointRunEpoch,
    attemptId: root.attemptId,
    dominanceEpoch: proof.dominanceEpoch,
    dominanceFenceHash: proof.dominanceFenceHash,
    attemptRootHash: root.attemptRootHash,
    maximumDurableSequence: proof.checkpointDurableSequence,
  }) && task6ExactJsonEqual(
    proof.certifiedNodeReceipts.map(({ nodeId }) => nodeId),
    profile.receiptNodeIds,
  );
}

function activationFields(receipt) {
  const common = TASK7_MANIFEST_CONTRACT.types.ResumeActivationReceipt.commonFields;
  return receipt?.activationOrdinal === 0
    ? common
    : [...common.slice(0, -1), "priorActivationReceiptHash", "receiptHash"];
}

const CHECKPOINT_ACCESS_REQUIRED_STRING_FIELDS = [
  "requestId", "controlKind", "runId", "expectedCheckpointId",
  "expectedCheckpointHash", "requestedIntentRevisionId",
  "requestedIntentRevisionHash", "principalId", "grantId", "grantHash",
  "requestHash",
];

const CONTROL_AUTHORITY_FIELDS = [
  "authorityId", "activationReceiptHash", "activationOrdinal", "principalId",
  "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "now",
  "runId", "currentRunEpoch", "intentRevisionId", "intentRevisionSequence",
  "intentRevisionHash", "cancelEpoch", "checkpointId", "checkpointHash",
  "allowedControlKind", "authorityHash",
];

const CONTROL_AUTHORITY_REQUIRED_STRING_FIELDS = [
  "authorityId", "activationReceiptHash", "principalId", "grantId", "grantHash",
  "runId", "intentRevisionId", "intentRevisionHash", "checkpointId",
  "checkpointHash", "allowedControlKind", "authorityHash",
];

function validateControlEvidence(proof, envelope, context) {
  const requests = context.checkpointAccessRequests;
  const authorities = context.authoritativeControlStates;
  if (!isRecord(requests) || !isRecord(authorities)) return false;
  const controls = envelope.orderedControlReceipts;
  const requestReceipts = controls.filter((receipt) =>
    Object.hasOwn(receipt ?? {}, "observedRunEpoch") || receipt?.controlKind === "TAKE_OVER"
  );
  const activationReceipts = controls.filter((receipt) =>
    Object.hasOwn(receipt ?? {}, "activationOrdinal")
  );
  const requestKeys = requestReceipts.map(({ receiptHash }) => receiptHash);
  const authorityKeys = activationReceipts.map(({ receiptHash }) => receiptHash);
  if (
    !task6ExactJsonEqual(Object.keys(requests), requestKeys) ||
    !task6ExactJsonEqual(Object.keys(authorities), authorityKeys)
  ) return false;

  const accessFields = TASK7_MANIFEST_CONTRACT.types.CheckpointAccessRequest.fields;
  const authorityIds = new Set();
  const requestIds = new Set();
  let principalId;
  let priorEvidenceTime;
  for (const receipt of controls) {
    const isObservation = Object.hasOwn(receipt ?? {}, "observedRunEpoch");
    const isActivation = Object.hasOwn(receipt ?? {}, "activationOrdinal");
    const expectedControlKind = isObservation
      ? "RECONNECT"
      : receipt?.controlKind === "TAKE_OVER" ? "TAKE_OVER" : undefined;
    if (expectedControlKind !== undefined) {
      const request = requests[receipt.receiptHash];
      if (
        !validHashedRecord(request, "requestHash", accessFields) ||
        !hasNonemptyStringFields(request, CHECKPOINT_ACCESS_REQUIRED_STRING_FIELDS) ||
        requestIds.has(request.requestId) ||
        !safeNonnegativeInteger(request.expectedCheckpointRunEpoch) ||
        !safeNonnegativeInteger(request.requestedIntentRevisionSequence) ||
        !safeNonnegativeInteger(request.requestedCancelEpoch) ||
        !safeNonnegativeInteger(request.requestedAt) ||
        request.controlKind !== expectedControlKind ||
        request.runId !== proof.runId ||
        request.expectedCheckpointId !== proof.checkpointId ||
        request.expectedCheckpointHash !== proof.checkpointHash ||
        request.expectedCheckpointRunEpoch !== proof.checkpointRunEpoch ||
        request.requestedIntentRevisionId !== proof.intentRevisionId ||
        request.requestedIntentRevisionSequence !== proof.intentRevisionSequence ||
        request.requestedIntentRevisionHash !== proof.intentRevisionHash ||
        request.requestedCancelEpoch !== proof.cancelEpoch ||
        request.grantId !== proof.grantId ||
        request.grantHash !== proof.grantHash ||
        request.requestedAt > context.now ||
        (principalId !== undefined && request.principalId !== principalId) ||
        (priorEvidenceTime !== undefined && request.requestedAt < priorEvidenceTime)
      ) return false;
      principalId ??= request.principalId;
      priorEvidenceTime = request.requestedAt;
      requestIds.add(request.requestId);
    }
    if (isActivation) {
      const authority = authorities[receipt.receiptHash];
      if (
        !validHashedRecord(authority, "authorityHash", CONTROL_AUTHORITY_FIELDS) ||
        !hasNonemptyStringFields(authority, CONTROL_AUTHORITY_REQUIRED_STRING_FIELDS) ||
        authorityIds.has(authority.authorityId) ||
        !safeNonnegativeInteger(authority.activationOrdinal) ||
        !safeNonnegativeInteger(authority.grantRevocationVersion) ||
        !safeNonnegativeInteger(authority.grantExpiresAt) ||
        !safeNonnegativeInteger(authority.now) ||
        !safeNonnegativeInteger(authority.currentRunEpoch) ||
        !safeNonnegativeInteger(authority.intentRevisionSequence) ||
        !safeNonnegativeInteger(authority.cancelEpoch) ||
        authority.activationReceiptHash !== receipt.receiptHash ||
        authority.activationOrdinal !== receipt.activationOrdinal ||
        authority.allowedControlKind !== receipt.controlKind ||
        authority.runId !== proof.runId ||
        authority.currentRunEpoch !== receipt.predecessorRunEpoch ||
        authority.intentRevisionId !== proof.intentRevisionId ||
        authority.intentRevisionSequence !== proof.intentRevisionSequence ||
        authority.intentRevisionHash !== proof.intentRevisionHash ||
        authority.cancelEpoch !== proof.cancelEpoch ||
        authority.checkpointId !== proof.checkpointId ||
        authority.checkpointHash !== proof.checkpointHash ||
        authority.grantId !== proof.grantId ||
        authority.grantHash !== proof.grantHash ||
        authority.grantRevocationVersion !== proof.grantRevocationVersion ||
        authority.grantExpiresAt !== proof.grantExpiresAt ||
        authority.now > context.now ||
        (receipt === controls.at(-1) &&
          receipt.controlKind === "RESUME" &&
          authority.now !== context.now) ||
        !(authority.now < authority.grantExpiresAt) ||
        (principalId !== undefined && authority.principalId !== principalId) ||
        (priorEvidenceTime !== undefined && authority.now < priorEvidenceTime)
      ) return false;
      principalId ??= authority.principalId;
      priorEvidenceTime = authority.now;
      authorityIds.add(authority.authorityId);
    }
  }
  return true;
}

export function verifiedResumeEnvelopeAllowsResume(envelope, context) {
  const contract = TASK7_MANIFEST_CONTRACT.types.VerifiedResumeEnvelope;
  if (
    !isRecord(context) ||
    !validHashedRecord(envelope, "envelopeHash", contract.fields) ||
    !nonemptyString(envelope.envelopeHash)
  ) return false;
  const proof = envelope.checkpointProof;
  const route = envelope.resumeRouteBinding;
  const routeOracle = TASK7_MANIFEST_CONTRACT.types.ResumeRouteBinding.rows.find(({ routeId }) =>
    route?.routeId === routeId
  );
  if (
    !routeOracle ||
    !task6ExactJsonEqual(route, routeOracle) ||
    !proof?.allowedResumeRouteIds?.includes(route.routeId) ||
    proof.checkpointKind !== route.checkpointKind ||
    route.routeId !== context.chosenResumeRouteId ||
    route.resumeEdgeId !== context.chosenResumeEdgeId ||
    route.resumeGuard !== context.chosenResumeGuard ||
    route.resumeTargetNodeId !== context.chosenResumeTargetNodeId ||
    !durableCheckpointProofAllowsResume(proof, context) ||
    !Array.isArray(envelope.orderedControlReceipts) ||
    envelope.orderedControlReceipts.length === 0
  ) return false;
  if (!validateControlEvidence(proof, envelope, context)) return false;
  let currentEpoch = proof.checkpointRunEpoch;
  let priorControlHash = proof.proofHash;
  let priorControlSequence = proof.checkpointDurableSequence;
  let priorActivation;
  let activationOrdinal = 0;
  const controlReceiptIds = new Set();
  for (const receipt of envelope.orderedControlReceipts) {
    if (
      !hasNonemptyStringFields(receipt, ["receiptId", "receiptHash"]) ||
      controlReceiptIds.has(receipt.receiptId) ||
      !nonemptyString(receipt.predecessorControlReceiptHash)
    ) return false;
    controlReceiptIds.add(receipt.receiptId);
    if (Object.hasOwn(receipt ?? {}, "observedRunEpoch")) {
      const fields = TASK7_MANIFEST_CONTRACT.types.CheckpointObservationReceipt.fields;
      if (
        !validHashedRecord(receipt, "receiptHash", fields) ||
        !hasNonemptyStringFields(receipt, [
          "receiptId", "proofHash", "runId", "intentRevisionId",
          "intentRevisionHash", "checkpointId", "stateHash",
          "predecessorControlReceiptHash", "observedDurableEventId", "receiptHash",
        ]) ||
        receipt.proofHash !== proof.proofHash ||
        receipt.runId !== proof.runId ||
        !safeNonnegativeInteger(receipt.observedRunEpoch) ||
        !safeNonnegativeInteger(receipt.intentRevisionSequence) ||
        !safeNonnegativeInteger(receipt.cancelEpoch) ||
        !safeNonnegativeInteger(receipt.lastAckedDurableSequence) ||
        !safePositiveInteger(receipt.replayFromSequence) ||
        !safePositiveInteger(receipt.replayThroughSequence) ||
        !safePositiveInteger(receipt.observedDurableSequence) ||
        receipt.observedRunEpoch !== currentEpoch ||
        receipt.intentRevisionId !== proof.intentRevisionId ||
        receipt.intentRevisionSequence !== proof.intentRevisionSequence ||
        receipt.intentRevisionHash !== proof.intentRevisionHash ||
        receipt.cancelEpoch !== proof.cancelEpoch ||
        receipt.checkpointId !== proof.checkpointId ||
        receipt.lastAckedDurableSequence > proof.checkpointDurableSequence ||
        receipt.replayFromSequence !== receipt.lastAckedDurableSequence + 1 ||
        receipt.replayThroughSequence !== proof.checkpointDurableSequence ||
        receipt.predecessorControlReceiptHash !== priorControlHash ||
        receipt.observedDurableSequence <= priorControlSequence
      ) return false;
      priorControlHash = receipt.receiptHash;
      priorControlSequence = receipt.observedDurableSequence;
      continue;
    }
    const fields = activationFields(receipt);
    if (
      !validHashedRecord(receipt, "receiptHash", fields) ||
      !hasNonemptyStringFields(receipt, [
        "receiptId", "proofHash", "runId", "controlKind", "intentRevisionId",
        "intentRevisionHash", "predecessorControlReceiptHash",
        "activatedDurableEventId", "receiptHash",
      ]) ||
      !["RESUME", "TAKE_OVER"].includes(receipt.controlKind) ||
      !safeNonnegativeInteger(receipt.activationOrdinal) ||
      !safeNonnegativeInteger(receipt.predecessorRunEpoch) ||
      !safeNonnegativeInteger(receipt.resumedRunEpoch) ||
      !safeNonnegativeInteger(receipt.intentRevisionSequence) ||
      !safeNonnegativeInteger(receipt.cancelEpoch) ||
      !safePositiveInteger(receipt.activatedDurableSequence) ||
      receipt.proofHash !== proof.proofHash ||
      receipt.runId !== proof.runId ||
      receipt.activationOrdinal !== activationOrdinal ||
      receipt.predecessorRunEpoch !== currentEpoch ||
      receipt.resumedRunEpoch !== currentEpoch + 1 ||
      receipt.intentRevisionId !== proof.intentRevisionId ||
      receipt.intentRevisionSequence !== proof.intentRevisionSequence ||
      receipt.intentRevisionHash !== proof.intentRevisionHash ||
      receipt.cancelEpoch !== proof.cancelEpoch ||
      receipt.predecessorControlReceiptHash !== priorControlHash ||
      receipt.activatedDurableSequence <= priorControlSequence ||
      (activationOrdinal > 0 && (
        !nonemptyString(receipt.priorActivationReceiptHash) ||
        receipt.priorActivationReceiptHash !== priorActivation.receiptHash
      ))
    ) return false;
    currentEpoch = receipt.resumedRunEpoch;
    priorControlHash = receipt.receiptHash;
    priorControlSequence = receipt.activatedDurableSequence;
    priorActivation = receipt;
    activationOrdinal += 1;
  }
  const final = envelope.orderedControlReceipts.at(-1);
  return final.controlKind === "RESUME" &&
    safeNonnegativeInteger(context.currentRunEpoch) &&
    final.resumedRunEpoch === context.currentRunEpoch;
}

const COMMIT_PERMIT_REQUIRED_STRING_FIELDS = [
  "permitId", "transactionId", "transactionHash", "authorisationBindingHash",
  "runId", "intentRevisionId", "intentRevisionHash", "grantId", "grantHash",
  "breakerId", "breakerState", "permitAcquiredEventId",
  "nonceReservationReceiptId", "singleUseNonce", "persistenceBoundary", "permitHash",
];

export function commitPermitAllowsCanonicalWrite(permit, current, authorization) {
  return runtimeCommitPermitAllowsCanonicalWrite(permit, current, authorization);
}

function validateReceiptSet(receiptSet, proof, envelope) {
  const variant = TASK7_MANIFEST_CONTRACT.types.VerifiedExecutionReceiptSet.variants
    .find(({ kind }) => kind === receiptSet?.kind);
  if (
    !variant ||
    !validHashedRecord(receiptSet, "receiptSetHash", variant.fields) ||
    !Array.isArray(receiptSet.orderedNodeReceipts) ||
    !hasNonemptyStringFields(receiptSet, [
      "kind", "runId", "currentAttemptId", "dominanceFenceHash",
      "attemptRootHash", "receiptSetHash",
    ]) ||
    (receiptSet.kind === "RESUMED_ATTEMPT" && !hasNonemptyStringFields(receiptSet, [
      "checkpointProofHash", "verifiedResumeEnvelopeHash",
    ])) ||
    !safeNonnegativeInteger(receiptSet.currentRunEpoch) ||
    !safeNonnegativeInteger(receiptSet.dominanceEpoch)
  ) return false;
  let startNodeIndex = 0;
  let minimumDurableSequence = -Infinity;
  if (receiptSet.kind === "FRESH_ATTEMPT") {
    if (
      proof !== undefined ||
      envelope !== undefined ||
      receiptSet.orderedNodeReceipts.length !== DOMINATOR_COUNT
    ) return false;
  } else {
    startNodeIndex = proof?.certifiedNodeReceipts?.length ?? -1;
    const finalActivation = envelope?.orderedControlReceipts?.at(-1);
    if (
      !proof || !envelope || startNodeIndex < 0 ||
      receiptSet.runId !== proof.runId ||
      receiptSet.currentRunEpoch !== finalActivation?.resumedRunEpoch ||
      receiptSet.dominanceEpoch !== proof.dominanceEpoch ||
      receiptSet.dominanceFenceHash !== proof.dominanceFenceHash ||
      receiptSet.checkpointProofHash !== proof.proofHash ||
      receiptSet.verifiedResumeEnvelopeHash !== envelope.envelopeHash ||
      receiptSet.orderedNodeReceipts.length !== DOMINATOR_COUNT - startNodeIndex
    ) return false;
    minimumDurableSequence = finalActivation.activatedDurableSequence;
  }
  return validateNodeReceiptChain(receiptSet.orderedNodeReceipts, {
    startNodeIndex,
    runId: receiptSet.runId,
    runEpoch: receiptSet.currentRunEpoch,
    attemptId: receiptSet.currentAttemptId,
    dominanceEpoch: receiptSet.dominanceEpoch,
    dominanceFenceHash: receiptSet.dominanceFenceHash,
    attemptRootHash: receiptSet.attemptRootHash,
    minimumDurableSequence,
  });
}

const DOMINATOR_COUNT = TASK7_MANIFEST_CONTRACT.types.CCommitDominator.members.length;

const AUTHORITATIVE_CURRENT_STATE_FIELDS = [
  "now",
  "currentRunEpoch",
  "currentGrantExpiresAt",
  "currentIntentRevisionId",
  "currentIntentRevisionSequence",
  "currentIntentRevisionHash",
  "currentCancelEpoch",
  "currentGrantId",
  "currentGrantHash",
  "currentGrantRevocationVersion",
  "dominanceFence",
  "authoritativeStateHash",
];

const CHECKPOINT_FENCE_FIELDS = [
  "runId",
  "intentRevisionId",
  "intentRevisionSequence",
  "intentRevisionHash",
  "cancelEpoch",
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
];

function authoritativeCurrentStateMatches(authority, receiptSet, permit) {
  const fenceFields = TASK7_MANIFEST_CONTRACT.types.DominanceFence.fields;
  const fence = authority?.dominanceFence;
  if (
    !validHashedRecord(
      authority,
      "authoritativeStateHash",
      AUTHORITATIVE_CURRENT_STATE_FIELDS,
    ) ||
    !validHashedRecord(fence, "fenceHash", fenceFields) ||
    !validHashedRecord(
      permit,
      "permitHash",
      TASK7_MANIFEST_CONTRACT.types.CommitPermit.fields,
    ) ||
    !isRecord(receiptSet) ||
    !hasNonemptyStringFields(authority, [
      "currentIntentRevisionId", "currentIntentRevisionHash", "currentGrantId",
      "currentGrantHash", "authoritativeStateHash",
    ]) ||
    !hasNonemptyStringFields(fence, DOMINANCE_FENCE_REQUIRED_STRING_FIELDS) ||
    !hasNonemptyStringFields(permit, COMMIT_PERMIT_REQUIRED_STRING_FIELDS) ||
    !safeNonnegativeInteger(authority.now) ||
    !safeNonnegativeInteger(authority.currentRunEpoch) ||
    !safeNonnegativeInteger(authority.currentGrantExpiresAt) ||
    !safeNonnegativeInteger(authority.currentIntentRevisionSequence) ||
    !safeNonnegativeInteger(authority.currentCancelEpoch) ||
    !safeNonnegativeInteger(authority.currentGrantRevocationVersion) ||
    !safeNonnegativeInteger(fence.dominanceEpoch) ||
    !safeNonnegativeInteger(fence.intentRevisionSequence) ||
    !safeNonnegativeInteger(fence.cancelEpoch) ||
    !safeNonnegativeInteger(permit.runEpoch) ||
    !safeNonnegativeInteger(permit.cancelEpoch) ||
    !safeNonnegativeInteger(permit.intentRevisionSequence) ||
    !safeNonnegativeInteger(permit.grantRevocationVersion) ||
    !safeNonnegativeInteger(permit.breakerVersion) ||
    !safeNonnegativeInteger(permit.issuedAt) ||
    !safeNonnegativeInteger(permit.expiresAt) ||
    !safePositiveInteger(permit.permitAcquiredSequence) ||
    !(permit.observedLatestCancellationSequence === null ||
      safeNonnegativeInteger(permit.observedLatestCancellationSequence)) ||
    !(authority.now < authority.currentGrantExpiresAt) ||
    !(permit.issuedAt <= authority.now && authority.now < permit.expiresAt) ||
    receiptSet.runId !== fence.runId ||
    receiptSet.currentRunEpoch !== authority.currentRunEpoch ||
    receiptSet.dominanceEpoch !== fence.dominanceEpoch ||
    receiptSet.dominanceFenceHash !== fence.fenceHash ||
    authority.currentIntentRevisionId !== fence.intentRevisionId ||
    authority.currentIntentRevisionSequence !== fence.intentRevisionSequence ||
    authority.currentIntentRevisionHash !== fence.intentRevisionHash ||
    authority.currentCancelEpoch !== fence.cancelEpoch
  ) return false;
  for (const [permitField, authorityField] of [
    ["runId", "runId"],
    ["runEpoch", "currentRunEpoch"],
    ["cancelEpoch", "currentCancelEpoch"],
    ["intentRevisionId", "currentIntentRevisionId"],
    ["intentRevisionSequence", "currentIntentRevisionSequence"],
    ["intentRevisionHash", "currentIntentRevisionHash"],
    ["grantId", "currentGrantId"],
    ["grantHash", "currentGrantHash"],
    ["grantRevocationVersion", "currentGrantRevocationVersion"],
  ]) {
    const currentValue = authorityField === "runId"
      ? fence.runId
      : authority[authorityField];
    if (permit[permitField] !== currentValue) return false;
  }
  return true;
}

function checkpointMatchesAuthoritativeState(proof, authority) {
  const fence = authority.dominanceFence;
  if (
    proof.dominanceEpoch !== fence.dominanceEpoch ||
    proof.dominanceFenceHash !== fence.fenceHash ||
    proof.grantId !== authority.currentGrantId ||
    proof.grantHash !== authority.currentGrantHash ||
    proof.grantRevocationVersion !== authority.currentGrantRevocationVersion ||
    proof.grantExpiresAt !== authority.currentGrantExpiresAt
  ) return false;
  return CHECKPOINT_FENCE_FIELDS.every((field) => proof[field] === fence[field]);
}

const C_COMMIT_PROOF_REQUIRED_STRING_FIELDS = [
  "proofId", "kind", "runId", "currentAttemptId", "dominanceFenceHash",
  "verifiedExecutionReceiptSetHash", "approvalBindingId", "approvalBindingHash",
  "transactionId", "transactionHash", "permitId", "permitHash", "proofHash",
];

export function cCommitDominanceProofAllowsCommit(dominanceProof, context) {
  if (!isRecord(context)) return false;
  const receiptSet = context.verifiedExecutionReceiptSet;
  const envelope = context.verifiedResumeEnvelope;
  const checkpointProof = envelope?.checkpointProof;
  const permit = context.commitPermit;
  const authority = context.authoritativeCurrentState;
  const approval = context.approvalBinding;
  const transaction = context.commitTransaction;
  const contract = TASK7_MANIFEST_CONTRACT.types.CCommitDominanceProof;
  const variant = contract.variants.find(({ kind }) => kind === dominanceProof?.kind);
  const fields = variant && [
    ...contract.commonFields.slice(0, -1),
    ...variant.additionalFields,
    "proofHash",
  ];
  if (
    !fields ||
    !validHashedRecord(dominanceProof, "proofHash", fields) ||
    !hasNonemptyStringFields(dominanceProof, C_COMMIT_PROOF_REQUIRED_STRING_FIELDS) ||
    (dominanceProof.kind === "RESUMED" && !hasNonemptyStringFields(dominanceProof, [
      "checkpointProofHash", "verifiedResumeEnvelopeHash",
    ])) ||
    !validateApprovalBinding(approval, { ...context, now: authority?.now }).ok ||
    !validateCommitTransaction(transaction, {
      ...context,
      approvalBinding: approval,
      now: authority?.now,
    }).ok ||
    !validateCommitPermit(permit).ok ||
    !commitBindingsAreByteIdentical(approval, transaction, {
      ...context,
      now: authority?.now,
      approvedScope: context.canonicalWriteCurrent?.approvedScope,
    }) ||
    !authoritativeCurrentStateMatches(authority, receiptSet, permit) ||
    !commitPermitAllowsCanonicalWrite(
      permit,
      context.canonicalWriteCurrent,
      {
        nonceConsumptionReceipt: context.nonceConsumptionReceipt,
        nonceReservationStore: context.nonceReservationStore,
      },
    )
  ) return false;
  let ordered;
  if (dominanceProof.kind === "FRESH") {
    if (
      receiptSet?.kind !== "FRESH_ATTEMPT" ||
      envelope !== undefined ||
      !validateReceiptSet(receiptSet, undefined, undefined)
    ) return false;
    ordered = receiptSet.orderedNodeReceipts;
  } else {
    const finalResumeReceipt = envelope?.orderedControlReceipts?.at(-1);
    const finalResumeAuthority = context.authoritativeControlStates?.[
      finalResumeReceipt?.receiptHash
    ];
    if (
      receiptSet?.kind !== "RESUMED_ATTEMPT" ||
      !checkpointProof ||
      !safeNonnegativeInteger(finalResumeAuthority?.now) ||
      finalResumeAuthority.now > authority.now ||
      finalResumeAuthority.now > context.canonicalWriteCurrent?.now ||
      !checkpointMatchesAuthoritativeState(checkpointProof, authority) ||
      !verifiedResumeEnvelopeAllowsResume(envelope, {
        chosenResumeRouteId: envelope?.resumeRouteBinding?.routeId,
        chosenResumeEdgeId: envelope?.resumeRouteBinding?.resumeEdgeId,
        chosenResumeGuard: envelope?.resumeRouteBinding?.resumeGuard,
        chosenResumeTargetNodeId: envelope?.resumeRouteBinding?.resumeTargetNodeId,
        currentRunEpoch: authority.currentRunEpoch,
        currentIntentRevisionId: authority.currentIntentRevisionId,
        currentIntentRevisionSequence: authority.currentIntentRevisionSequence,
        currentIntentRevisionHash: authority.currentIntentRevisionHash,
        currentCancelEpoch: authority.currentCancelEpoch,
        currentGrantId: authority.currentGrantId,
        currentGrantHash: authority.currentGrantHash,
        currentGrantRevocationVersion: authority.currentGrantRevocationVersion,
        checkpointStore: context.checkpointStore,
        authoritativeCheckpointState: context.authoritativeCheckpointState,
        checkpointAccessRequests: context.checkpointAccessRequests,
        authoritativeControlStates: context.authoritativeControlStates,
        now: finalResumeAuthority.now,
      }) ||
      !validateReceiptSet(receiptSet, checkpointProof, envelope)
    ) return false;
    ordered = [...checkpointProof.certifiedNodeReceipts, ...receiptSet.orderedNodeReceipts];
  }
  const orderedReceiptIds = ordered.map(({ receiptId }) => receiptId);
  if (
    ordered.length !== DOMINATOR_COUNT ||
    orderedReceiptIds.some((receiptId) => !nonemptyString(receiptId)) ||
    new Set(orderedReceiptIds).size !== DOMINATOR_COUNT ||
    !task6ExactJsonEqual(dominanceProof.orderedDominatorReceipts, ordered) ||
    !task6ExactJsonEqual(ordered.map(({ nodeId }) => nodeId), TASK7_MANIFEST_CONTRACT.types.CCommitDominator.members)
  ) return false;
  const acquisitionReceipt = ordered.at(-1);
  if (
    acquisitionReceipt.nodeId !== "alg2_c_cm090" ||
    acquisitionReceipt.successEdgeId !== "alg2_e_c_permit_acquired" ||
    acquisitionReceipt.successGuard !== "PERMIT_ACQUIRED" ||
    acquisitionReceipt.completedDurableEventId !== permit.permitAcquiredEventId ||
    acquisitionReceipt.completedDurableSequence !== permit.permitAcquiredSequence
  ) return false;
  return dominanceProof.runId === receiptSet.runId &&
    dominanceProof.currentRunEpoch === receiptSet.currentRunEpoch &&
    dominanceProof.dominanceEpoch === receiptSet.dominanceEpoch &&
    dominanceProof.currentAttemptId === receiptSet.currentAttemptId &&
    dominanceProof.dominanceFenceHash === receiptSet.dominanceFenceHash &&
    dominanceProof.verifiedExecutionReceiptSetHash === receiptSet.receiptSetHash &&
    (dominanceProof.kind === "FRESH" || (
      dominanceProof.checkpointProofHash === checkpointProof.proofHash &&
      dominanceProof.verifiedResumeEnvelopeHash === envelope.envelopeHash
    )) &&
    dominanceProof.approvalBindingId === approval?.approvalBindingId &&
    dominanceProof.approvalBindingHash === approval?.bindingHash &&
    transaction?.authorisationBindingHash === approval?.bindingHash &&
    permit?.authorisationBindingHash === approval?.bindingHash &&
    dominanceProof.transactionId === transaction?.transactionId &&
    dominanceProof.transactionHash === transaction?.transactionHash &&
    permit?.transactionId === transaction?.transactionId &&
    permit?.transactionHash === transaction?.transactionHash &&
    dominanceProof.permitId === permit?.permitId &&
    dominanceProof.permitHash === permit?.permitHash;
}

export function cCommitDominatorsSatisfied(dominanceProof, context) {
  return cCommitDominanceProofAllowsCommit(dominanceProof, context);
}

const HALF_OPEN_PROBE_FIELDS = [
  "probeId",
  "breakerId",
  "breakerVersion",
  "targetNodeId",
  "expiresAt",
  "singleUseNonce",
  "probeHash",
];

function authorisedHalfOpenProbe(
  probeAuthorization,
  currentBreaker,
  consumedProbeNonces,
  task6Capabilities,
) {
  return (
    isRecord(currentBreaker) &&
    task6ExactJsonEqual(
      Object.keys(currentBreaker),
      ["breakerId", "breakerVersion", "now"],
    ) &&
    consumedProbeNonces instanceof Set &&
    validHashedRecord(
      probeAuthorization,
      "probeHash",
      HALF_OPEN_PROBE_FIELDS,
    ) &&
    nonemptyString(probeAuthorization.probeId) &&
    nonemptyString(probeAuthorization.breakerId) &&
    nonemptyString(probeAuthorization.targetNodeId) &&
    nonemptyString(probeAuthorization.singleUseNonce) &&
    nonemptyString(probeAuthorization.probeHash) &&
    nonemptyString(currentBreaker.breakerId) &&
    safeNonnegativeInteger(probeAuthorization.breakerVersion) &&
    safeNonnegativeInteger(probeAuthorization.expiresAt) &&
    safeNonnegativeInteger(currentBreaker.breakerVersion) &&
    safeNonnegativeInteger(currentBreaker.now) &&
    probeAuthorization.breakerId === currentBreaker.breakerId &&
    probeAuthorization.breakerVersion === currentBreaker.breakerVersion &&
    currentBreaker.now < probeAuthorization.expiresAt &&
    !consumedProbeNonces.has(probeAuthorization.singleUseNonce) &&
    task6Capabilities.some(({ targetNodeId, capabilityClass }) =>
      targetNodeId === probeAuthorization.targetNodeId &&
      capabilityClass === "RECONCILIATION_CONTROL_WRITE"
    )
  );
}

export function projectBreakerWriteCapabilities(
  state,
  graph,
  manifest,
  probeAuthorization,
  currentBreaker,
  consumedProbeNonces = new Set(),
) {
  if (
    !["CLOSED", "OPEN", "HALF_OPEN"].includes(state) ||
    !isRecord(graph) || !Array.isArray(graph.edges) || !isRecord(manifest)
  ) return [];
  const circuit = TASK7_MANIFEST_CONTRACT.writeAdapterCircuit;
  const canonical = circuit.bindings.canonicalWritePermit;
  const canonicalMatches = graph.edges.filter(({ id }) => id === canonical.edgeId);
  if (
    canonicalMatches.length !== 1 ||
    canonicalMatches[0].from !== canonical.from ||
    canonicalMatches[0].guard !== canonical.guard ||
    canonicalMatches[0].to !== canonical.to
  ) return [];
  const task6Rows = pointerValue(manifest, circuit.bindings.task6DurableEffects.oraclePath);
  if (
    !Array.isArray(task6Rows) ||
    sha256Json(task6Rows) !== circuit.bindings.task6DurableEffects.oracleSha256 ||
    task6Rows.length !== circuit.effectCapabilityByTarget.length
  ) return [];
  const task6Capabilities = [];
  for (const [index, [sourceNodeId, guardTargets]] of task6Rows.entries()) {
    const currentTargets = Array.isArray(guardTargets)
      ? guardTargets.filter(([guard]) => guard === "CURRENT_LEASE_EPOCH")
      : [];
    const classification = circuit.effectCapabilityByTarget[index];
    if (
      currentTargets.length !== 1 ||
      currentTargets[0][1] !== classification.targetNodeId
    ) return [];
    task6Capabilities.push({
      id: `task6:${classification.targetNodeId}`,
      kind: "task6-effect",
      durableWrite: true,
      sourceNodeId,
      targetNodeId: classification.targetNodeId,
      guard: "CURRENT_LEASE_EPOCH",
      capabilityClass: classification.capabilityClass,
    });
  }
  const capabilities = [];
  if (state === "CLOSED") {
    capabilities.push({
      id: `canonical:${canonical.edgeId}`,
      kind: "canonical-permit",
      durableWrite: true,
      edgeId: canonical.edgeId,
      from: canonical.from,
      guard: canonical.guard,
      to: canonical.to,
      capabilityClass: "CLOSED_ONLY_DOMAIN_OR_DISPATCH",
    });
    capabilities.push(...task6Capabilities);
  } else if (state === "OPEN") {
    capabilities.push(...task6Capabilities.filter(({ capabilityClass }) =>
      capabilityClass !== "CLOSED_ONLY_DOMAIN_OR_DISPATCH"
    ));
  } else {
    capabilities.push(...task6Capabilities.filter(({ capabilityClass }) =>
      capabilityClass === "SAFETY_EVIDENCE_WRITE"
    ));
    const probe = authorisedHalfOpenProbe(
      probeAuthorization,
      currentBreaker,
      consumedProbeNonces,
      task6Capabilities,
    )
      ? task6Capabilities.find(({ targetNodeId }) =>
          targetNodeId === probeAuthorization.targetNodeId
        )
      : undefined;
    if (probe) capabilities.push(probe);
  }
  capabilities.push(...circuit.capabilityProjection.preservedNonWriteCapabilities.map((id) => ({
    id,
    kind: id,
    durableWrite: false,
  })));
  return capabilities;
}

function validateManifestContract(manifest) {
  const contract = manifest.task7Contracts;
  if (contract === undefined) {
    return [issue("TASK7_MANIFEST_CONTRACT_MISSING", "task7Contracts")];
  }
  if (!isRecord(contract)) {
    return [issue("TASK7_MANIFEST_CONTRACT_MALFORMED", "task7Contracts")];
  }
  if (!task6ExactJsonEqual(contract, TASK7_MANIFEST_CONTRACT)) {
    return [issue("TASK7_MANIFEST_CONTRACT_MISMATCH", "task7Contracts")];
  }
  return [];
}

function validateMetadata(scene) {
  const expected = TASK7_MANIFEST_CONTRACT.sceneContract.metadata;
  const actual = {
    type: scene.type,
    version: scene.version,
    source: scene.source,
    appState: scene.appState,
    filesProperty: Object.hasOwn(scene, "files") ? "present" : "forbidden",
    appStateSha256: sha256Json(scene.appState),
  };
  return task6ExactJsonEqual(actual, expected)
    ? []
    : [issue("TASK7_SCENE_METADATA_MISMATCH", "type/version/source/appState/files")];
}

function sceneTypeCounts(scene) {
  const counts = {};
  for (const { type } of scene.elements) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
}

function validateSceneCardinality(scene, graph) {
  const issues = [];
  const contract = TASK7_MANIFEST_CONTRACT.sceneContract;
  const ids = scene.elements.map(({ id }) => id);
  if (scene.elements.length !== contract.totalElements) {
    issues.push(issue(
      "TASK7_SCENE_ELEMENT_COUNT_MISMATCH",
      `${scene.elements.length}/${contract.totalElements}`,
    ));
  }
  if (new Set(ids).size !== contract.uniqueElements) {
    issues.push(issue(
      "TASK7_SCENE_UNIQUE_ID_COUNT_MISMATCH",
      `${new Set(ids).size}/${contract.uniqueElements}`,
    ));
  }
  const counts = sceneTypeCounts(scene);
  if (
    !task6ExactJsonEqual(Object.keys(counts).sort(), Object.keys(contract.counts).sort()) ||
    Object.entries(contract.counts).some(([type, expected]) => counts[type] !== expected)
  ) {
    issues.push(issue("TASK7_SCENE_TYPE_COUNT_MISMATCH", JSON.stringify(counts)));
  }
  if (graph.nodes.size !== contract.graph.nodes || graph.edges.length !== contract.graph.edges) {
    issues.push(issue(
      "TASK7_GRAPH_COUNT_MISMATCH",
      `${graph.nodes.size}/${contract.graph.nodes}:${graph.edges.length}/${contract.graph.edges}`,
    ));
  }
  return issues;
}

function validatePhysicalSuffix(scene) {
  const issues = [];
  const suffixStart = TASK7_MANIFEST_CONTRACT.sceneContract.suffixStart;
  const suffix = scene.elements.slice(suffixStart);
  const actualOrder = suffix.map(({ id }) => id);
  if (!task6ExactJsonEqual(actualOrder, TASK7_ELEMENT_ORDER)) {
    issues.push(issue("TASK7_SUFFIX_ORDER_MISMATCH", actualOrder.join(",")));
  }
  if (!task6ExactJsonEqual(suffix, TASK7_SCENE_ELEMENTS)) {
    issues.push(issue("TASK7_PHYSICAL_SUFFIX_MISMATCH", "elements[9120..9137]"));
  }
  const earlierKnown = scene.elements
    .slice(0, suffixStart)
    .filter(({ id }) => TASK7_IDS.has(id))
    .map(({ id }) => id);
  if (earlierKnown.length > 0) {
    issues.push(issue("TASK7_SUFFIX_ID_BEFORE_SUFFIX", earlierKnown.join(",")));
  }
  return issues;
}

function validatePassiveCards(scene, graph, manifest) {
  const issues = [];
  const expectedPassive = TASK7_MANIFEST_CONTRACT.sceneContract.passiveNodeIds;
  const actualPassive = (manifest.passiveDeadEnds ?? []).filter((id) => TASK7_NODE_IDS.has(id));
  if (!task6ExactJsonEqual(actualPassive, expectedPassive)) {
    issues.push(issue("TASK7_PASSIVE_MEMBERSHIP_MISMATCH", actualPassive.join(",")));
  }
  for (const id of expectedPassive) {
    const incoming = graph.incoming.get(id) ?? [];
    const outgoing = graph.outgoing.get(id) ?? [];
    if (incoming.length > 0 || outgoing.length > 0) {
      issues.push(issue("TASK7_PASSIVE_EDGE_VIOLATION", `${id}:${incoming.length}/${outgoing.length}`));
    }
  }

  const arrows = scene.elements.filter(({ type }) => type === "arrow");
  const cards = scene.elements.filter(({ id }) => TASK7_NODE_IDS.has(id));
  for (const arrow of arrows) {
    const points = arrowPoints(arrow);
    for (const card of cards) {
      if (points.some((point, index) =>
        index > 0 && segmentCrossesRectangleInterior(points[index - 1], point, card)
      )) {
        issues.push(issue("TASK7_ARROW_THROUGH_CARD", `${arrow.id}:${card.id}`));
      }
    }
  }

  const task7Overlaps = validateShapeOverlaps(scene).filter(({ detail }) =>
    detail.split(":").some((id) => TASK7_NODE_IDS.has(id))
  );
  issues.push(...task7Overlaps.map(({ detail }) => issue("TASK7_SHAPE_OVERLAP", detail)));
  return issues;
}

function validateZoneAndOverlay(scene) {
  const issues = [];
  const contract = TASK7_MANIFEST_CONTRACT.sceneContract;
  const zone = scene.elements.find(({ id }) => id === contract.zone.id);
  const actualZone = zone && {
    id: zone.id,
    x: zone.x,
    y: zone.y,
    width: zone.width,
    height: zone.height,
    bottom: zone.y + zone.height,
    clearance: zone.y + zone.height - (90240 + 2440),
  };
  if (!task6ExactJsonEqual(actualZone, contract.zone)) {
    issues.push(issue("TASK7_ZONE_MISMATCH", JSON.stringify(actualZone)));
  }
  const bridge = scene.elements.find(({ id }) => id === contract.bridgeOverlay.id);
  if (
    !bridge ||
    bridge.type !== "text" ||
    bridge.text !== contract.bridgeOverlay.text ||
    bridge.originalText !== contract.bridgeOverlay.text
  ) {
    issues.push(issue("TASK7_BRIDGE_OVERLAY_MISMATCH", contract.bridgeOverlay.id));
  }
  const outcome = scene.elements.find(({ id }) => id === contract.outcomeOverlay.id);
  if (
    !outcome ||
    outcome.type !== "text" ||
    outcome.text !== contract.outcomeOverlay.text ||
    outcome.originalText !== contract.outcomeOverlay.text
  ) {
    issues.push(issue("TASK7_OUTCOME_OVERLAY_MISMATCH", contract.outcomeOverlay.id));
  }
  return issues;
}

function validateBoundaryBindings(graph, manifest) {
  const issues = [];
  for (const group of BOUNDARY_GROUPS) {
    for (const descriptor of TASK7_MANIFEST_CONTRACT.boundaryBindings[group]) {
      const matches = graph.edges.filter(({ id }) => id === descriptor.edgeId);
      if (
        matches.length !== 1 ||
        matches[0].from !== descriptor.from ||
        matches[0].guard !== descriptor.guard ||
        matches[0].to !== descriptor.to
      ) {
        issues.push(issue("TASK7_BOUNDARY_BINDING_MISMATCH", `${group}:${descriptor.edgeId}`));
      }
    }
  }

  const digestContract = TASK7_MANIFEST_CONTRACT.boundaryBindings.task6AdapterOracleDigest;
  const adapterContracts = Object.fromEntries(digestContract.paths.map((path) => [
    path.split("/").at(-1),
    pointerValue(manifest, path),
  ]));
  if (sha256Json(adapterContracts) !== digestContract.sha256) {
    issues.push(issue("TASK7_TASK6_ADAPTER_ORACLE_DIGEST_MISMATCH", digestContract.sha256));
  }
  return issues;
}

function validateLegend(scene, graph, manifest) {
  const issues = [];
  const legend = TASK7_MANIFEST_CONTRACT.legend;
  for (const card of [legend.runStatusCard, legend.runOutcomeCard]) {
    const element = scene.elements.find(({ id }) => id === card.id);
    if (!element || element.text !== card.text || element.originalText !== card.text) {
      issues.push(issue("TASK7_LEGEND_CARD_MISMATCH", card.id));
    }
  }
  const emitted = [...new Set(
    (graph.incoming.get("alg2_m_terminal") ?? [])
      .map(({ guard }) => guard.match(/^emit ([A-Z0-9_]+)$/)?.[1])
      .filter(Boolean),
  )].sort();
  if (!task6ExactJsonEqual(emitted, [...legend.runOutcomeCode].sort())) {
    issues.push(issue("TASK7_TERMINAL_OUTCOME_UNION_MISMATCH", emitted.join(",")));
  }
  if (manifest.terminalOwner !== legend.terminalOwner) {
    issues.push(issue("TASK7_TERMINAL_OWNER_MISMATCH", String(manifest.terminalOwner)));
  }
  if (!task6ExactJsonEqual(manifest.canonicalMutationNodes, TASK7_MANIFEST_CONTRACT.sceneContract.canonicalMutationNodes)) {
    issues.push(issue("TASK7_CANONICAL_OWNER_MISMATCH", JSON.stringify(manifest.canonicalMutationNodes)));
  }
  return issues;
}

function validateSagaPaths(manifest) {
  const issues = [];
  for (const path of TASK7_MANIFEST_CONTRACT.sagaOraclePaths) {
    if (pointerValue(manifest, path) === undefined) {
      issues.push(issue("TASK7_SAGA_ORACLE_PATH_MISSING", path));
    }
  }
  return issues;
}

function validateBreakerProperty(graph, manifest) {
  const issues = [];
  const projection = TASK7_MANIFEST_CONTRACT.writeAdapterCircuit.capabilityProjection;
  const closed = projectBreakerWriteCapabilities("CLOSED", graph, manifest);
  const closedClasses = (name) => closed.filter(({ capabilityClass }) => capabilityClass === name).length;
  if (
    closed.filter(({ kind }) => kind === "canonical-permit").length !== projection.closedCounts.canonicalPermit ||
    closedClasses("CLOSED_ONLY_DOMAIN_OR_DISPATCH") !== projection.closedCounts.closedOnly + projection.closedCounts.canonicalPermit ||
    closedClasses("SAFETY_EVIDENCE_WRITE") !== projection.closedCounts.safety ||
    closedClasses("RECONCILIATION_CONTROL_WRITE") !== projection.closedCounts.reconciliation
  ) {
    issues.push(issue("TASK7_BREAKER_PROPERTY_MISMATCH", "CLOSED"));
  }
  const open = projectBreakerWriteCapabilities("OPEN", graph, manifest);
  if (
    open.some(({ capabilityClass }) => capabilityClass === "CLOSED_ONLY_DOMAIN_OR_DISPATCH") ||
    open.filter(({ capabilityClass }) => capabilityClass === "SAFETY_EVIDENCE_WRITE").length !== projection.openCounts.safety ||
    open.filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length !== projection.openCounts.reconciliation ||
    !task6ExactJsonEqual(open.filter(({ durableWrite }) => !durableWrite).map(({ id }) => id), projection.preservedNonWriteCapabilities)
  ) issues.push(issue("TASK7_BREAKER_PROPERTY_MISMATCH", "OPEN"));
  const halfOpen = projectBreakerWriteCapabilities("HALF_OPEN", graph, manifest);
  if (
    halfOpen.some(({ capabilityClass }) => capabilityClass === "CLOSED_ONLY_DOMAIN_OR_DISPATCH") ||
    halfOpen.filter(({ capabilityClass }) => capabilityClass === "SAFETY_EVIDENCE_WRITE").length !== projection.halfOpenCounts.safety ||
    halfOpen.filter(({ capabilityClass }) => capabilityClass === "RECONCILIATION_CONTROL_WRITE").length > projection.halfOpenCounts.reconciliationMaximum ||
    !task6ExactJsonEqual(halfOpen.filter(({ durableWrite }) => !durableWrite).map(({ id }) => id), projection.preservedNonWriteCapabilities)
  ) {
    issues.push(issue("TASK7_BREAKER_PROPERTY_MISMATCH", "HALF_OPEN"));
  }
  return issues;
}

export function validateTask7ContractsUnchecked(scene, graph, manifest) {
  const manifestIssues = validateManifestContract(manifest);
  if (manifestIssues.length > 0) {
    return [...manifestIssues, ...validateBoundaryBindings(graph, manifest)];
  }
  const task7Issues = [
    ...validateMetadata(scene),
    ...validateSceneCardinality(scene, graph),
    ...validatePhysicalSuffix(scene),
    ...validatePassiveCards(scene, graph, manifest),
    ...validateZoneAndOverlay(scene),
    ...validateBoundaryBindings(graph, manifest),
    ...validateLegend(scene, graph, manifest),
    ...validateSagaPaths(manifest),
    ...validateBreakerProperty(graph, manifest),
  ];
  return task7Issues.length > 0
    ? task7Issues
    : validateTask6BaselineImmutability(scene, manifest);
}

export function validateTask7Contracts(scene, graph, manifest) {
  if (
    !isRecord(scene) ||
    !Array.isArray(scene.elements) ||
    !isRecord(graph) ||
    !(graph.nodes instanceof Map) ||
    !(graph.incoming instanceof Map) ||
    !(graph.outgoing instanceof Map) ||
    !Array.isArray(graph.edges) ||
    !isRecord(manifest)
  ) {
    return [issue("TASK7_VALIDATOR_INPUT_MALFORMED", "scene/graph/manifest")];
  }
  try {
    return validateTask7ContractsUnchecked(scene, graph, manifest);
  } catch (error) {
    return [issue("TASK7_VALIDATOR_INTERNAL_FAILURE", deterministicErrorDetail(error))];
  }
}
