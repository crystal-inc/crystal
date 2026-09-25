import {
  sha256Json,
  task6ExactJsonEqual,
} from "./validate-algorithm-v0.2.core.mjs";
import { TASK7_MANIFEST_CONTRACT } from "./validate-algorithm-v0.2.task7-oracle.mjs";

const TYPES = TASK7_MANIFEST_CONTRACT.types;
const AUTHORITATIVE_NONCE_STORES = new WeakSet();
const AUTHORITATIVE_CHECKPOINT_STORES = new WeakSet();

const ARRAY_FIELDS = new Set([
  "activeBranchIds", "allowedActions", "allowedResumeRouteIds", "approvalIds",
  "auditEventIds", "authorisationReceiptIds", "candidateIds", "candidates",
  "causalEventIds", "certifiedNodeReceipts", "checkFamilies", "componentIds",
  "conflictIds", "conflictRefs", "dependencyGroups", "dependencyIds",
  "destinationHashes", "diagnosticIds", "diagnosticRefs", "edgeIds",
  "effectIds", "errorRefs", "evidenceRefs", "externalEffectIds",
  "externalEffects", "failureIds", "failureReceiptIds", "flowIds",
  "forbiddenActions", "formalFactRefs", "hardGateFailureIds",
  "humanReviewRequirementIds", "ingressEdgeIds", "knownGapIds",
  "latentCandidateRefs", "lookupReceiptIds", "missingRequirementIds",
  "orderedControlReceipts", "orderedDominatorReceipts", "orderedNodeReceipts",
  "outboxIds", "parentIntentRevisionIds", "primitivePatches", "questionIds",
  "receiptIds", "reconciliationReceiptIds", "recoveryOptions", "referenceFields",
  "resourceIds", "resourceStates", "resultIds", "retainedCandidateIds",
  "retainedCheckpointIds", "reviewRequirementIds", "rationaleRefs", "screenIds",
  "semanticOperationIds", "stateIds", "tokenIds", "unknownRefs",
  "validationResultIds", "validatorResultIds",
]);

const RECORD_FIELDS = new Set([
  "actualTouchedSet", "allowedSuccessEdges", "approvedScope", "canonicalVersionTruth",
  "approvalRiskTolerance", "autonomy", "computePriority", "diversity", "explanationDepth",
  "checkpointProof", "compilerInput", "costLatency", "dependencySnapshot", "derivedScalars",
  "dominanceFence", "envelope", "intentFence", "lifecycle", "metadata",
  "payload", "propertyPathsByEntity", "readSet", "regressionsByConstruct",
  "resultsByConstruct", "resumeRouteBinding", "reversibilityContract", "runFence", "scope",
  "settlementTruth", "updateBoundary", "writeSet", "unresolvedByConstruct",
]);

const BOOLEAN_FIELDS = new Set([
  "durable", "executable", "outOfDistribution", "retryable",
]);

const NULLABLE_INTEGER_FIELDS = new Set([
  "observedLatestCancellationSequence",
]);

const INTEGER_FIELDS = new Set([
  "breakerVersion", "confidencePpm", "grantRevocationVersion", "ordinal", "version",
]);

const EMPTY_ARRAY_ALLOWED = new Set([
  "approvalIds", "auditEventIds", "candidateIds", "certifiedNodeReceipts",
  "componentIds", "conflictIds", "diagnosticIds", "externalEffectIds",
  "externalEffects", "flowIds", "humanReviewRequirementIds", "outboxIds",
  "recoveryOptions", "regionIds", "resultIds", "screenIds", "stateIds",
  "tokenIds", "validationResultIds",
]);

const SEMANTIC_TYPES = new Set([
  "ApprovalBinding", "CCommitDominanceProof", "CanonicalVersionTruth",
  "CheckpointIssueAuthority", "CheckpointIssueRequest", "CheckpointPersistenceReceipt",
  "CommitPermit", "CommitTransaction", "DecisionResult", "DurableCheckpointProof", "InteractionProfile",
  "MOwnedRunOutcomeProjection", "NonceConsumptionReceipt", "RunOutcome", "VerifiedResumeEnvelope",
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonemptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function safeNonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function nonemptyStringArray(value, allowEmpty = false) {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.every(nonemptyString);
}

function stripOptional(field) {
  return field.endsWith("?") ? field.slice(0, -1) : field;
}

function normalizeRequiredField(token) {
  const field = token.split("=", 1)[0];
  const aliases = {
    atLeastTwoCandidates: "candidates",
    nonEmptyCandidates: "candidates",
    nonEmptyConflictIds: "conflictIds",
    nonEmptyDiagnosticIds: "diagnosticIds",
    nonEmptyFailureIds: "failureIds",
    nonEmptyReconciliationReceiptIds: "reconciliationReceiptIds",
    nonEmptyRetainedCheckpointIds: "retainedCheckpointIds",
  };
  return aliases[field] ?? field;
}

function unique(values) {
  return [...new Set(values)];
}

function orderedOptionalPowerset(optionalFields) {
  return Array.from({ length: 2 ** optionalFields.length }, (_, mask) =>
    optionalFields.filter((_, index) => (mask & (1 << index)) !== 0));
}

function primitiveFor(field) {
  if (NULLABLE_INTEGER_FIELDS.has(field)) return "nullable-integer";
  if (INTEGER_FIELDS.has(field)) return "integer";
  if (BOOLEAN_FIELDS.has(field)) return "boolean";
  if (field === "derivedCanonicalVersionChanged") return "boolean-or-unknown";
  if (field === "canonicalVersionTruth") return "canonical-truth";
  if (/Hash$/.test(field)) return "digest:sha256";
  if (/Hashes$/.test(field)) return "digest-array:sha256";
  if (RECORD_FIELDS.has(field)) return "record";
  if (
    ARRAY_FIELDS.has(field) ||
    /(?:Ids|Refs|Hashes|Actions|Options|Families|Candidates|Patches|Groups|States)$/.test(field)
  ) return EMPTY_ARRAY_ALLOWED.has(field) ? "array-or-empty" : "array";
  if (
    /(?:At|Epoch|Ordinal|Sequence|Bytes|Attempts|Count|Deadline)$/.test(field) ||
    ["attempt", "maxAttempts", "sequence"].includes(field)
  ) return "integer";
  return "string";
}

function directOptionalFieldSets(rawFields) {
  const required = rawFields.filter((field) => !field.endsWith("?")).map(stripOptional);
  const optional = rawFields.filter((field) => field.endsWith("?")).map(stripOptional);
  return orderedOptionalPowerset(optional).map((included) => rawFields
    .filter((field) => !field.endsWith("?") || included.includes(stripOptional(field)))
    .map(stripOptional));
}

function unionFieldSets(descriptor) {
  const common = (descriptor.commonFields ?? []).filter((field) => !field.endsWith("?"))
    .map(stripOptional);
  const optional = (descriptor.commonFields ?? []).filter((field) => field.endsWith("?"))
    .map(stripOptional);
  const discriminator = descriptor.status ? "status" : "kind";
  const sets = [];
  const literals = [];
  for (const variant of descriptor.variants ?? []) {
    if (variant.fields) {
      sets.push(variant.fields.map(stripOptional));
      const discriminator = variant.fields.includes("kind")
        ? "kind"
        : variant.fields.includes("chainKind") ? "chainKind" : undefined;
      literals.push(discriminator && Object.hasOwn(variant, "kind")
        ? { [discriminator]: variant.kind }
        : {});
      continue;
    }
    if (variant.additionalFields) {
      sets.push(unique([...common, ...variant.additionalFields.map(stripOptional)]));
      literals.push(Object.hasOwn(variant, "kind") ? { kind: variant.kind } : {});
      continue;
    }
    const required = (variant.requiredFields ?? []).map(normalizeRequiredField);
    const base = [...common];
    if (descriptor.status && !base.includes("status")) base.unshift("status");
    if (!descriptor.status && !base.includes("kind") && !variant.forbiddenFields?.includes("kind")) {
      base.unshift("kind");
    }
    const literalValue = descriptor.status
      ? variant.kind
      : (variant.form ?? variant.kind);
    const literal = base.includes(discriminator) || required.includes(discriminator)
      ? { [discriminator]: literalValue }
      : {};
    for (const included of orderedOptionalPowerset(optional)) {
      sets.push(unique([...base, ...required, ...included]));
      literals.push(literal);
    }
  }
  return { sets, literals };
}

function enumValuesFor(descriptor) {
  for (const key of ["members", "status", "machines", "codes", "primitiveKinds", "controlKind", "stages"]) {
    if (Array.isArray(descriptor[key]) && descriptor[key].every((value) => typeof value === "string")) {
      return descriptor[key];
    }
  }
  return undefined;
}

function contractShape(name, descriptor) {
  let fieldSets;
  let literals = [];
  if (descriptor.fields) fieldSets = directOptionalFieldSets(descriptor.fields);
  else if (descriptor.immutableFields) fieldSets = directOptionalFieldSets(descriptor.immutableFields);
  else if (descriptor.commonFields && !descriptor.variants) {
    fieldSets = directOptionalFieldSets(descriptor.commonFields);
  } else if (descriptor.variants) {
    ({ sets: fieldSets, literals } = unionFieldSets(descriptor));
  }
  if (!fieldSets || fieldSets.length === 0) {
    const enumValues = enumValuesFor(descriptor) ?? descriptor.variants?.map(({ kind }) => kind);
    return { kind: "enum", enumValues: unique(enumValues ?? [name]) };
  }
  const shape = Object.fromEntries(unique(fieldSets.flat()).map((field) => [field, primitiveFor(field)]));
  for (const [field, value] of Object.entries(literals[0] ?? {})) shape[field] = `literal:${value}`;
  const allFields = new Set(fieldSets.flat());
  const fieldEnums = {};
  for (const [field, values] of Object.entries(descriptor)) {
    if (allFields.has(field) && primitiveFor(field) === "string" && Array.isArray(values) &&
        values.length > 0 && values.every((value) => typeof value === "string")) {
      fieldEnums[field] = values;
      if (!Object.hasOwn(literals[0] ?? {}, field)) shape[field] = `literal:${values[0]}`;
    }
    if (allFields.has(field) && typeof values === "string" &&
        ["requiredOutputTool", "stage", "state", "breakerState", "persistenceBoundary"].includes(field)) {
      fieldEnums[field] = [values];
      if (!Object.hasOwn(literals[0] ?? {}, field)) shape[field] = `literal:${values}`;
    }
  }
  return { kind: "record", fieldSets, literals, fieldEnums, shape };
}

function primitiveMatches(primitive, value) {
  if (primitive === "string") return nonemptyString(value);
  if (primitive === "integer") return safeNonnegativeInteger(value);
  if (primitive === "nullable-integer") return value === null || safeNonnegativeInteger(value);
  if (primitive === "boolean") return typeof value === "boolean";
  if (primitive === "boolean-or-unknown") return typeof value === "boolean" || value === "UNKNOWN";
  if (primitive === "record" || primitive === "canonical-truth") return isRecord(value);
  if (primitive === "array") return Array.isArray(value) && value.length > 0;
  if (primitive === "array-or-empty") return Array.isArray(value);
  if (primitive === "digest:sha256") return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  if (primitive === "digest-array:sha256") {
    return Array.isArray(value) && value.length > 0 &&
      value.every((entry) => primitiveMatches("digest:sha256", entry));
  }
  if (primitive.startsWith("literal:")) return value === primitive.slice("literal:".length);
  return false;
}

function shapeResult(shape, value) {
  if (shape.kind === "enum") {
    const ok = typeof value === "string" && shape.enumValues.includes(value);
    return { ok, errors: ok ? [] : ["ENUM_VALUE"] };
  }
  if (!isRecord(value)) return { ok: false, errors: ["RECORD_REQUIRED"] };
  const keys = Object.keys(value);
  const candidateIndexes = shape.fieldSets.flatMap((fields, index) =>
    task6ExactJsonEqual(keys, fields) ? [index] : []
  );
  if (candidateIndexes.length === 0) {
    const allowed = new Set(shape.fieldSets.flat());
    const errors = keys.filter((key) => !allowed.has(key)).map((key) => `UNKNOWN_KEY:${key}`);
    for (const field of shape.fieldSets[0]) if (!Object.hasOwn(value, field)) errors.push(`MISSING:${field}`);
    if (errors.length === 0) errors.push("KEY_ORDER_OR_VARIANT_MISMATCH");
    return { ok: false, errors };
  }
  const errors = [];
  let anyCandidate = false;
  for (const index of candidateIndexes) {
    const literalMap = shape.literals?.[index] ?? {};
    const localErrors = [];
    for (const field of shape.fieldSets[index]) {
      const primitive = Object.hasOwn(literalMap, field)
        ? `literal:${literalMap[field]}`
        : primitiveFor(field);
      if (!primitiveMatches(primitive, value[field])) localErrors.push(`WRONG_PRIMITIVE:${field}`);
      if (shape.fieldEnums?.[field] && !shape.fieldEnums[field].includes(value[field])) {
        localErrors.push(`ENUM_VALUE:${field}`);
      }
    }
    if (localErrors.length === 0) anyCandidate = true;
    errors.push(...localErrors);
  }
  return { ok: anyCandidate, errors: anyCandidate ? [] : unique(errors) };
}

function hashMatches(record, fields, hashField) {
  if (!isRecord(record) || !primitiveMatches("digest:sha256", record[hashField])) return false;
  const preimage = Object.fromEntries(fields
    .filter((field) => field !== hashField)
    .map((field) => [field, record[field]]));
  return record[hashField] === sha256Json(preimage);
}

function exactNested(record, required, optional = []) {
  if (!isRecord(record)) return false;
  const keys = Object.keys(record);
  const allowed = new Set([...required, ...optional]);
  return required.every((field) => Object.hasOwn(record, field)) &&
    keys.every((field) => allowed.has(field));
}

const SCOPE_REQUIRED = ["projectId", "documentId"];
const SCOPE_OPTIONAL = [
  "flowIds", "screenIds", "regionIds", "entityIds", "componentIds", "tokenIds",
  "stateIds", "dependentInstanceIds", "codeMappingIds", "externalEffectIds",
  "propertyPaths", "propertyPathsByEntity",
];
const INTENT_FENCE_FIELDS = [
  "intentRevisionId", "intentRevisionSequence", "parentIntentRevisionIds",
  "intentRevisionHash", "cancelEpoch",
];
const IMPACT_SET_FIELDS = [
  "entityIds", "componentIds", "tokenIds", "flowIds", "screenIds", "stateIds",
  "propertyPathsByEntity", "dependentInstanceIds", "codeMappingIds", "externalEffectIds",
];
const REVERSIBILITY_REQUIRED = ["class", "conditions", "externalEffects"];
const REVERSIBILITY_OPTIONAL = ["inversePatchSetRef", "testedRoundTripRef"];

function validScope(scope) {
  return exactNested(scope, SCOPE_REQUIRED, SCOPE_OPTIONAL) &&
    SCOPE_REQUIRED.every((field) => nonemptyString(scope[field])) &&
    SCOPE_OPTIONAL.every((field) => {
      if (!Object.hasOwn(scope, field)) return true;
      if (field === "propertyPathsByEntity") {
        return isRecord(scope[field]) && Object.values(scope[field])
          .every((paths) => nonemptyStringArray(paths, true));
      }
      return nonemptyStringArray(scope[field], true);
    });
}

function isSubset(actual, approved = []) {
  const approvedSet = new Set(approved);
  return actual.every((member) => approvedSet.has(member));
}

function scopeContainsImpact(scope, impact) {
  if (!validScope(scope) || !validImpactSet(impact)) return false;
  for (const field of [
    "entityIds", "componentIds", "tokenIds", "flowIds", "screenIds", "stateIds",
    "dependentInstanceIds", "codeMappingIds", "externalEffectIds",
  ]) {
    if (!isSubset(impact[field], scope[field])) return false;
  }
  for (const [entityId, paths] of Object.entries(impact.propertyPathsByEntity)) {
    if (!scope.entityIds?.includes(entityId)) return false;
    const approvedPaths = scope.propertyPathsByEntity?.[entityId] ?? scope.propertyPaths ?? [];
    if (!isSubset(paths, approvedPaths)) return false;
  }
  return true;
}

function verifierAllows(verifier, ...args) {
  if (typeof verifier !== "function") return false;
  try {
    return verifier(...args) === true;
  } catch {
    return false;
  }
}

function validIntentFence(fence) {
  return exactNested(fence, INTENT_FENCE_FIELDS) &&
    nonemptyString(fence.intentRevisionId) && nonemptyString(fence.intentRevisionHash) &&
    safeNonnegativeInteger(fence.intentRevisionSequence) && safeNonnegativeInteger(fence.cancelEpoch) &&
    nonemptyStringArray(fence.parentIntentRevisionIds, true);
}

function validImpactSet(set) {
  return exactNested(set, IMPACT_SET_FIELDS) &&
    IMPACT_SET_FIELDS.filter((field) => field !== "propertyPathsByEntity")
      .every((field) => nonemptyStringArray(set[field], true)) &&
    isRecord(set.propertyPathsByEntity) &&
    Object.values(set.propertyPathsByEntity).every((paths) => nonemptyStringArray(paths, true));
}

function validReversibility(contract) {
  return exactNested(contract, REVERSIBILITY_REQUIRED, REVERSIBILITY_OPTIONAL) &&
    ["EXACT", "CONDITIONAL", "COMPENSATING_ONLY", "IRREVERSIBLE"].includes(contract.class) &&
    nonemptyStringArray(contract.conditions, true) && Array.isArray(contract.externalEffects) &&
    REVERSIBILITY_OPTIONAL.every((field) => !Object.hasOwn(contract, field) || nonemptyString(contract[field]));
}

function semanticResult(ok, code) {
  return { ok, errors: ok ? [] : [code] };
}

export function validateInteractionProfile(value, context = {}) {
  const shaped = shapeResult(SHAPES.InteractionProfile, value);
  if (!shaped.ok) return shaped;
  const descriptor = TYPES.InteractionProfile;
  const axesValid = Object.entries(descriptor.axes).every(([axisName, values]) => {
    const axis = value[axisName];
    return exactNested(axis, descriptor.axisFields) && values.includes(axis.value) &&
      descriptor.sources.includes(axis.source) &&
      nonemptyStringArray(axis.provenanceRefs) &&
      new Set(axis.provenanceRefs).size === axis.provenanceRefs.length &&
      safeNonnegativeInteger(axis.confidencePpm) && axis.confidencePpm <= 1_000_000;
  });
  const boundary = value.updateBoundary;
  const boundaryValid = exactNested(boundary, descriptor.updateBoundaryFields) &&
    nonemptyString(boundary.intentRevisionId) &&
    safeNonnegativeInteger(boundary.intentRevisionSequence) &&
    nonemptyString(boundary.effectiveFromEventId) &&
    safeNonnegativeInteger(boundary.effectiveFromDurableSequence);
  const ok = axesValid && boundaryValid &&
    value.safetyPolicyHash === context.currentSafetyPolicyHash &&
    value.valuePolicyHash === context.currentValuePolicyHash &&
    value.highImpactApprovalPolicyHash === context.currentHighImpactApprovalPolicyHash &&
    hashMatches(value, descriptor.fields, "profileHash") &&
    verifierAllows(context.interactionProfileUpdateVerifier, value, context);
  return semanticResult(ok, "INTERACTION_PROFILE_INVALID");
}

export function validateApprovalBinding(value, context = {}) {
  const shape = SHAPES.ApprovalBinding;
  const shaped = shapeResult(shape, value);
  if (!shaped.ok) return shaped;
  const { now } = context;
  const fields = Object.keys(value);
  const ok = validScope(value.approvedScope) &&
    nonemptyStringArray(value.destinationHashes) &&
    (!Object.hasOwn(value, "expiresAt") || safeNonnegativeInteger(value.expiresAt)) &&
    (now === undefined || (
      safeNonnegativeInteger(now) &&
      (!Object.hasOwn(value, "expiresAt") || now < value.expiresAt)
    )) && hashMatches(value, fields, "bindingHash") &&
    verifierAllows(context.approvalAuthorityVerifier, value, context);
  return semanticResult(ok, "APPROVAL_BINDING_INVALID");
}

export function validateCommitTransaction(value, context = {}) {
  const shaped = shapeResult(SHAPES.CommitTransaction, value);
  if (!shaped.ok) return shaped;
  const fields = TYPES.CommitTransaction.immutableFields;
  const ok = TYPES.CommitTransaction.transactionKind.includes(value.transactionKind) &&
    value.state === TYPES.CommitTransaction.state &&
    nonemptyStringArray(value.authorisationReceiptIds) &&
    isRecord(value.dependencySnapshot) && isRecord(value.readSet) &&
    validIntentFence(value.intentFence) && validImpactSet(value.actualTouchedSet) &&
    validReversibility(value.reversibilityContract) &&
    value.dependencySnapshotHash === sha256Json(value.dependencySnapshot) &&
    value.readSetHash === sha256Json(value.readSet) &&
    value.actualTouchedSetHash === sha256Json(value.actualTouchedSet) &&
    hashMatches(value, fields, "transactionHash") &&
    new Set(value.authorisationReceiptIds).size === value.authorisationReceiptIds.length &&
    value.authorisationReceiptIds.every((receiptId) => verifierAllows(
      context.authorisationReceiptVerifier,
      receiptId,
      { ...context, transaction: value },
    ));
  return semanticResult(ok, "COMMIT_TRANSACTION_INVALID");
}

export function commitBindingsAreByteIdentical(approval, transaction, context = {}) {
  if (!validateApprovalBinding(approval, context).ok ||
      !validateCommitTransaction(transaction, { ...context, approvalBinding: approval }).ok) return false;
  if (context.approvedScope !== undefined &&
      !task6ExactJsonEqual(approval.approvedScope, context.approvedScope)) return false;
  return scopeContainsImpact(approval.approvedScope, transaction.actualTouchedSet) &&
    approval.transactionId === transaction.transactionId &&
    approval.bindingHash === transaction.authorisationBindingHash &&
    approval.patchSetHash === transaction.patchSetHash &&
    approval.dependencySnapshotHash === transaction.dependencySnapshotHash &&
    approval.readSetHash === transaction.readSetHash &&
    approval.policyBundleHash === transaction.policyBundleHash &&
    approval.grantHash === transaction.grantHash &&
    approval.intentRevisionHash === transaction.intentFence.intentRevisionHash &&
    approval.reversibilityContractHash === sha256Json(transaction.reversibilityContract);
}

export function validateCommitPermit(value) {
  const shaped = shapeResult(SHAPES.CommitPermit, value);
  if (!shaped.ok) return shaped;
  const ok = value.breakerState === TYPES.CommitPermit.breakerState &&
    value.persistenceBoundary === TYPES.CommitPermit.persistenceBoundary &&
    (value.observedLatestCancellationSequence === null ||
      safeNonnegativeInteger(value.observedLatestCancellationSequence)) &&
    value.issuedAt < value.expiresAt &&
    hashMatches(value, TYPES.CommitPermit.fields, "permitHash");
  return semanticResult(ok, "COMMIT_PERMIT_INVALID");
}

function profileFor(value, typeName) {
  return TYPES[typeName].profiles?.find(({ checkpointKind }) =>
    checkpointKind === value?.checkpointKind
  );
}

function validateNodeReceiptShape(receipt) {
  return validateTask7RuntimeContract("NodeReceipt", receipt).ok;
}

function validateCheckpointNodeReceiptChain(receipts, profile, binding) {
  if (!Array.isArray(receipts) || receipts.length !== profile?.receiptNodeIds.length) return false;
  const descriptors = TYPES.CCommitDominatorReceiptDescriptor.rows;
  let prior;
  const ids = new Set();
  for (const [index, receipt] of receipts.entries()) {
    const variant = TYPES.NodeReceipt.variants.find(({ kind }) => kind === receipt?.chainKind);
    const descriptor = descriptors[index];
    if (!variant || !descriptor || !validateNodeReceiptShape(receipt) ||
        !hashMatches(receipt, variant.fields, "receiptHash") || ids.has(receipt.receiptId) ||
        receipt.nodeId !== profile.receiptNodeIds[index] || receipt.nodeId !== descriptor.nodeId ||
        receipt.runId !== binding.runId || receipt.runEpoch !== binding.checkpointRunEpoch ||
        receipt.dominanceEpoch !== binding.dominanceEpoch ||
        receipt.dominanceFenceHash !== binding.dominanceFenceHash || receipt.ordinal !== index ||
        !safeNonnegativeInteger(receipt.completedDurableSequence) ||
        receipt.completedDurableSequence >= binding.checkpointDurableSequence ||
        (prior && receipt.completedDurableSequence <= prior.completedDurableSequence)) return false;
    if (descriptor.ingressMode === "ALL") {
      if (!task6ExactJsonEqual(receipt.ingressEdgeIds, descriptor.ingressEdgeIds)) return false;
    } else if (receipt.ingressEdgeIds.length !== 1 ||
        !descriptor.ingressEdgeIds.includes(receipt.ingressEdgeIds[0])) return false;
    if (!descriptor.allowedSuccessEdges.some(([edgeId, guard]) =>
      edgeId === receipt.successEdgeId && guard === receipt.successGuard
    )) return false;
    if (index === 0) {
      if (receipt.chainKind !== "ROOT") return false;
    } else if (receipt.chainKind !== "SUCCESSOR" ||
        receipt.predecessorReceiptHash !== prior.receiptHash ||
        receipt.attemptId !== prior.attemptId || receipt.attemptRootHash !== prior.attemptRootHash) {
      return false;
    }
    prior = receipt;
    ids.add(receipt.receiptId);
  }
  return true;
}

export function validateCheckpointIssueRequest(value) {
  const shaped = shapeResult(SHAPES.CheckpointIssueRequest, value);
  if (!shaped.ok) return shaped;
  const profile = profileFor(value, "CheckpointIssueRequest");
  const checks = {
    profile: Boolean(profile),
    source: value.sourceCheckpointEdgeId === profile?.sourceCheckpointEdgeId,
    status: value.status === profile?.status,
    receiptCount: value.certifiedNodeReceipts.length === profile?.receiptNodeIds.length,
    receiptShape: value.certifiedNodeReceipts.every(validateNodeReceiptShape),
    receiptOrder: task6ExactJsonEqual(
      value.certifiedNodeReceipts.map(({ nodeId }) => nodeId),
      profile?.receiptNodeIds,
    ),
    requestHash: hashMatches(value, TYPES.CheckpointIssueRequest.fields, "requestHash"),
    receiptSemantics: validateCheckpointNodeReceiptChain(
      value.certifiedNodeReceipts,
      profile,
      { ...value, checkpointDurableSequence: Infinity },
    ),
  };
  const errors = Object.entries(checks).filter(([, ok]) => !ok)
    .map(([name]) => `CHECKPOINT_ISSUE_REQUEST_INVALID:${name}`);
  if (!checks.receiptShape) {
    value.certifiedNodeReceipts.forEach((receipt, index) => {
      const result = validateTask7RuntimeContract("NodeReceipt", receipt);
      if (!result.ok) errors.push(`CHECKPOINT_RECEIPT_${index}:${result.errors.join("|")}`);
    });
  }
  return { ok: errors.length === 0, errors };
}

export function validateCheckpointIssueAuthority(value, context = {}) {
  const shaped = shapeResult(SHAPES.CheckpointIssueAuthority, value);
  if (!shaped.ok) return shaped;
  const request = context.request;
  const latestReceiptSequence = Math.max(
    0,
    ...(request?.certifiedNodeReceipts ?? []).map(({ completedDurableSequence }) =>
      completedDurableSequence),
  );
  const ok = validateCheckpointIssueRequest(request).ok &&
    safeNonnegativeInteger(value.grantRevocationVersion) &&
    safeNonnegativeInteger(value.grantExpiresAt) && safeNonnegativeInteger(value.issuedAt) &&
    safeNonnegativeInteger(value.checkpointDurableSequence) &&
    value.checkpointDurableSequence > latestReceiptSequence &&
    value.issuedAt < value.grantExpiresAt && context.now === value.issuedAt &&
    verifierAllows(context.checkpointIssueAuthorityVerifier, value, { ...context, request });
  return semanticResult(ok, "CHECKPOINT_ISSUE_AUTHORITY_INVALID");
}

export function validateCheckpointPersistenceReceipt(value) {
  const shaped = shapeResult(SHAPES.CheckpointPersistenceReceipt, value);
  if (!shaped.ok) return shaped;
  const ok = value.state === TYPES.CheckpointPersistenceReceipt.state &&
    safeNonnegativeInteger(value.checkpointRunEpoch) &&
    safeNonnegativeInteger(value.checkpointDurableSequence) &&
    safeNonnegativeInteger(value.issuedAt) &&
    hashMatches(value, TYPES.CheckpointPersistenceReceipt.fields, "receiptHash");
  return semanticResult(ok, "CHECKPOINT_PERSISTENCE_RECEIPT_INVALID");
}

export function validateDurableCheckpointProof(value) {
  const shaped = shapeResult(SHAPES.DurableCheckpointProof, value);
  if (!shaped.ok) return shaped;
  const profile = profileFor(value, "DurableCheckpointProof");
  const ok = profile && value.stage === TYPES.DurableCheckpointProof.stage &&
    value.sourceCheckpointEdgeId === profile.sourceCheckpointEdgeId &&
    value.status === profile.status &&
    task6ExactJsonEqual(value.allowedResumeRouteIds, profile.allowedResumeRouteIds) &&
    value.certifiedNodeReceipts.length === profile.receiptNodeIds.length &&
    validateCheckpointNodeReceiptChain(value.certifiedNodeReceipts, profile, value) &&
    task6ExactJsonEqual(
      value.certifiedNodeReceipts.map(({ nodeId }) => nodeId),
      profile.receiptNodeIds,
    ) && hashMatches(value, TYPES.DurableCheckpointProof.fields, "proofHash");
  return semanticResult(Boolean(ok), "DURABLE_CHECKPOINT_PROOF_INVALID");
}

export function validateVerifiedResumeEnvelope(value, context = {}) {
  const shaped = shapeResult(SHAPES.VerifiedResumeEnvelope, value);
  if (!shaped.ok) return shaped;
  const route = TYPES.ResumeRouteBinding.rows.find(({ routeId }) =>
    routeId === value.resumeRouteBinding?.routeId
  );
  const proof = value.checkpointProof;
  const final = value.orderedControlReceipts?.at(-1);
  let priorHash = proof?.proofHash;
  let priorSequence = proof?.checkpointDurableSequence;
  let currentEpoch = proof?.checkpointRunEpoch;
  let activationOrdinal = 0;
  let priorActivationHash;
  let controlsValid = true;
  for (const receipt of value.orderedControlReceipts ?? []) {
    const observation = Object.hasOwn(receipt ?? {}, "observedRunEpoch");
    const fields = observation
      ? TYPES.CheckpointObservationReceipt.fields
      : receipt?.activationOrdinal === 0
        ? TYPES.ResumeActivationReceipt.commonFields
        : [
            ...TYPES.ResumeActivationReceipt.commonFields.slice(0, -1),
            "priorActivationReceiptHash", "receiptHash",
          ];
    const exactControlShape = isRecord(receipt) &&
      task6ExactJsonEqual(Object.keys(receipt), fields) &&
      fields.every((field) => primitiveMatches(primitiveFor(field), receipt[field])) &&
      (observation || TYPES.ResumeActivationReceipt.controlKind.includes(receipt.controlKind));
    if (!exactControlShape || !hashMatches(receipt, fields, "receiptHash") ||
        receipt.proofHash !== proof?.proofHash || receipt.runId !== proof?.runId ||
        receipt.intentRevisionId !== proof?.intentRevisionId ||
        receipt.intentRevisionSequence !== proof?.intentRevisionSequence ||
        receipt.intentRevisionHash !== proof?.intentRevisionHash ||
        receipt.cancelEpoch !== proof?.cancelEpoch ||
        receipt.predecessorControlReceiptHash !== priorHash) {
      controlsValid = false;
      break;
    }
    const sequence = observation ? receipt.observedDurableSequence : receipt.activatedDurableSequence;
    if (!safeNonnegativeInteger(sequence) || sequence <= priorSequence) {
      controlsValid = false;
      break;
    }
    if (observation) {
      if (receipt.observedRunEpoch !== currentEpoch || receipt.checkpointId !== proof.checkpointId ||
          receipt.lastAckedDurableSequence > proof.checkpointDurableSequence ||
          receipt.replayFromSequence !== receipt.lastAckedDurableSequence + 1 ||
          receipt.replayThroughSequence !== proof.checkpointDurableSequence) controlsValid = false;
    } else {
      if (!TYPES.ResumeActivationReceipt.controlKind.includes(receipt.controlKind) ||
          receipt.activationOrdinal !== activationOrdinal ||
          receipt.predecessorRunEpoch !== currentEpoch ||
          receipt.resumedRunEpoch !== currentEpoch + 1 ||
          (activationOrdinal > 0 && receipt.priorActivationReceiptHash !== priorActivationHash)) {
        controlsValid = false;
      }
      currentEpoch = receipt.resumedRunEpoch;
      activationOrdinal += 1;
      priorActivationHash = receipt.receiptHash;
    }
    priorHash = receipt.receiptHash;
    priorSequence = sequence;
  }
  const ok = validateDurableCheckpointProof(proof).ok &&
    durableCheckpointProofIsAuthoritative(proof, context.checkpointStore) && route &&
    task6ExactJsonEqual(value.resumeRouteBinding, route) &&
    route.checkpointKind === value.checkpointProof.checkpointKind &&
    value.checkpointProof.allowedResumeRouteIds.includes(route.routeId) &&
    Array.isArray(value.orderedControlReceipts) && value.orderedControlReceipts.length > 0 &&
    controlsValid && final?.controlKind === "RESUME" &&
    safeNonnegativeInteger(context.currentRunEpoch) && currentEpoch === context.currentRunEpoch &&
    value.envelopeHash === sha256Json({
      checkpointProof: value.checkpointProof,
      resumeRouteBinding: value.resumeRouteBinding,
      orderedControlReceipts: value.orderedControlReceipts,
    });
  return semanticResult(Boolean(ok), "VERIFIED_RESUME_ENVELOPE_INVALID");
}

export function validateNonceConsumptionReceipt(value) {
  const shaped = shapeResult(SHAPES.NonceConsumptionReceipt, value);
  if (!shaped.ok) return shaped;
  const ok = value.state === TYPES.NonceConsumptionReceipt.state &&
    safeNonnegativeInteger(value.runEpoch) && safeNonnegativeInteger(value.consumedAt) &&
    hashMatches(value, TYPES.NonceConsumptionReceipt.fields, "receiptHash");
  return semanticResult(ok, "NONCE_CONSUMPTION_RECEIPT_INVALID");
}

function canonicalTruthKind(truth) {
  if (!isRecord(truth)) return undefined;
  if (Object.hasOwn(truth, "commitId")) return "CHANGED";
  if (truth.kind === "LOOKUP" || truth.kind === "NOT_STARTED") return "UNCHANGED";
  if (Object.hasOwn(truth, "reconciliationReceiptIds")) return "UNKNOWN";
  return undefined;
}

export function validateCanonicalVersionTruth(value) {
  const shaped = shapeResult(SHAPES.CanonicalVersionTruth, value);
  if (!shaped.ok) return shaped;
  const kind = canonicalTruthKind(value);
  const ok = kind === "CHANGED"
    ? /^[0-9a-f]{64}$/.test(value.contentHash)
    : kind === "UNCHANGED" && value.kind === "LOOKUP"
      ? safeNonnegativeInteger(value.checkedAt)
      : kind === "UNCHANGED" && value.kind === "NOT_STARTED"
        ? value.phase === "PRE_CANONICAL_COMMIT" &&
          value.knownCommitState === "NOT_STARTED" && safeNonnegativeInteger(value.checkedAt)
        : kind === "UNKNOWN"
          ? nonemptyStringArray(value.reconciliationReceiptIds) &&
            safeNonnegativeInteger(value.lastCheckedAt)
          : false;
  return semanticResult(Boolean(kind && ok), "CANONICAL_VERSION_TRUTH_INVALID");
}

export function validateDecisionResult(value) {
  const shaped = shapeResult(SHAPES.DecisionResult, value);
  if (!shaped.ok) return shaped;
  const truthKind = canonicalTruthKind(value.canonicalVersionTruth);
  let consistent = false;
  if (value.status === "COMMITTED") {
    consistent = truthKind === "CHANGED" && value.commitId === value.canonicalVersionTruth.commitId &&
      value.resultVersionId === value.canonicalVersionTruth.versionId && nonemptyString(value.transactionId);
  } else if (["PREVIEW_READY", "REJECTED", "CANCELLED_NO_COMMIT"].includes(value.status)) {
    consistent = truthKind === "UNCHANGED";
  } else if (value.status === "CONFLICT_OPEN") {
    consistent = truthKind === "UNCHANGED" && nonemptyStringArray(value.conflictIds);
  } else if (["BLOCKED", "FAILED_NO_COMMIT"].includes(value.status)) {
    consistent = truthKind === "UNCHANGED" && nonemptyStringArray(value.diagnosticIds);
  } else if (value.status === "INDETERMINATE") {
    consistent = truthKind === "UNKNOWN" && nonemptyStringArray(value.reconciliationReceiptIds) &&
      task6ExactJsonEqual(
        value.reconciliationReceiptIds,
        value.canonicalVersionTruth.reconciliationReceiptIds,
      );
  }
  return semanticResult(Boolean(
    value.status !== TYPES.DecisionResult.forbiddenStatus && consistent &&
    validateCanonicalVersionTruth(value.canonicalVersionTruth).ok &&
    hashMatches(value, Object.keys(value), "resultHash")
  ), "DECISION_RESULT_INVALID");
}

export function validateMOwnedRunOutcomeProjection(value) {
  const shaped = shapeResult(SHAPES.MOwnedRunOutcomeProjection, value);
  if (!shaped.ok) return shaped;
  const descriptor = TYPES.MOwnedRunOutcomeProjection;
  const row = [...descriptor.fixedRows, ...descriptor.outcomeTruthCases].find((candidate) =>
    candidate.machine === value.machine && candidate.resultType === value.resultType &&
    candidate.projectionCase === value.projectionCase &&
    candidate.runOutcomeCode === value.runOutcomeCode &&
    candidate.canonicalTruthRule === value.canonicalTruthRule);
  const ok = Boolean(row) && descriptor.machines.includes(value.machine) &&
    hashMatches(value, descriptor.fields, "projectionHash");
  return semanticResult(ok, "M_OWNED_RUN_OUTCOME_PROJECTION_INVALID");
}

function bridgeCanonicalTruthMatches(rule, truth) {
  const truthKind = canonicalTruthKind(truth);
  if ([
    "CHANGED_FROM_LOCAL_COMMIT_RECEIPT", "CHANGED_FROM_C_COMMIT_RECEIPT",
  ].includes(rule)) return truthKind === "CHANGED";
  if (rule === "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED") {
    return truthKind === "UNCHANGED" && truth.kind === "NOT_STARTED";
  }
  if (rule === "UNCHANGED_FROM_DESIGN_LOOKUP") {
    return truthKind === "UNCHANGED" && truth.kind === "LOOKUP";
  }
  return false;
}

function bridgePartialIsAuthoritative(value, context) {
  const projection = context.mOwnedRunOutcomeProjection;
  const resourceTruth = context.authoritativeResourceTruth;
  if (!validateMOwnedRunOutcomeProjection(projection).ok ||
      projection.runOutcomeCode !== "BRIDGE_PARTIAL" ||
      !task6ExactJsonEqual(value.canonicalVersionTruth, context.authoritativeCanonicalVersionTruth) ||
      !bridgeCanonicalTruthMatches(projection.canonicalTruthRule, value.canonicalVersionTruth)) return false;
  const separator = projection.projectionCase.indexOf(":");
  if (separator < 1) return false;
  const expectedCause = projection.projectionCase.slice(0, separator);
  const expectedPhase = projection.projectionCase.slice(separator + 1);
  if (!exactNested(resourceTruth, [
    "resourceTruthRef", "resourceIds", "phase", "causeCode", "resultReceiptId", "resultHash",
  ]) || !nonemptyStringArray(resourceTruth.resourceIds) ||
      new Set(resourceTruth.resourceIds).size !== resourceTruth.resourceIds.length ||
      !primitiveMatches("digest:sha256", resourceTruth.resultHash) ||
      projection.resultType !== expectedCause ||
      projection.resourceTruthRef !== value.payload.resourceTruthRef ||
      projection.resultReceiptId !== resourceTruth.resultReceiptId ||
      projection.resultHash !== resourceTruth.resultHash ||
      value.payload.phase !== expectedPhase || value.payload.causeCode !== expectedCause ||
      value.payload.resourceTruthRef !== resourceTruth.resourceTruthRef ||
      !task6ExactJsonEqual(value.payload.resourceIds, resourceTruth.resourceIds) ||
      value.payload.phase !== resourceTruth.phase || value.payload.causeCode !== resourceTruth.causeCode) {
    return false;
  }
  return verifierAllows(
    context.bridgeResourceTruthVerifier,
    projection,
    resourceTruth,
    value.canonicalVersionTruth,
    context,
  );
}

export function validateRunOutcome(value, context = {}) {
  const shaped = shapeResult(SHAPES.RunOutcome, value);
  if (!shaped.ok) return shaped;
  const truthKind = canonicalTruthKind(value.canonicalVersionTruth);
  const derived = truthKind === "CHANGED" ? true : truthKind === "UNCHANGED" ? false : "UNKNOWN";
  const variants = TYPES.RunOutcome.payloadVariants.filter(({ code }) => code === value.code);
  const payloadVariant = variants.find((variant) =>
    !variant.form || value.payload?.kind === variant.form
  );
  const payloadFields = payloadVariant?.fields ?? [];
  let truthConsistent = false;
  if (value.code === "COMMITTED" && value.payload?.kind === "DESIGN_COMMIT") {
    truthConsistent = truthKind === "CHANGED" &&
      value.payload.commitId === value.canonicalVersionTruth.commitId &&
      value.payload.resultVersionId === value.canonicalVersionTruth.versionId &&
      value.payload.persistenceReceiptId === value.canonicalVersionTruth.persistenceReceiptId;
  } else if (value.code === "COMMITTED" && value.payload?.kind === "NON_DESIGN_RESOURCE_COMMIT") {
    truthConsistent = truthKind === "UNCHANGED";
  } else if ([
    "PREVIEW_READY", "PARTIAL_VALID", "REJECTED", "ABSTAINED", "CANCELLED_NO_COMMIT",
    "CONFLICT_OPEN", "BLOCKED", "FAILED_NO_COMMIT",
  ].includes(value.code)) {
    truthConsistent = truthKind === "UNCHANGED";
  } else if (value.code === "INDETERMINATE") {
    if (value.payload?.kind === "CANONICAL_PRE") {
      truthConsistent = truthKind === "UNCHANGED" &&
        value.canonicalVersionTruth.kind === "NOT_STARTED" &&
        value.payload.authoritativeNotStartedReceiptId ===
          value.canonicalVersionTruth.authoritativeNotStartedReceiptId;
    } else if (value.payload?.kind === "CANONICAL_UNRESOLVED") {
      truthConsistent = truthKind === "UNKNOWN" &&
        nonemptyStringArray(value.payload.reconciliationReceiptIds) &&
        task6ExactJsonEqual(
          value.payload.reconciliationReceiptIds,
          value.canonicalVersionTruth.reconciliationReceiptIds,
        );
    } else if (value.payload?.kind === "CANONICAL_POST") {
      truthConsistent = truthKind === "CHANGED" && [
        ["commitId", "commitId"], ["versionId", "versionId"],
        ["persistenceReceiptId", "persistenceReceiptId"], ["contentHash", "contentHash"],
      ].every(([payloadField, truthField]) =>
        value.payload[payloadField] === value.canonicalVersionTruth[truthField]);
    } else if (value.payload?.kind === "NON_DESIGN_RESOURCE") {
      truthConsistent = truthKind === "UNCHANGED" &&
        nonemptyStringArray(value.payload.reconciliationReceiptIds);
    }
  } else if (value.code === "BRIDGE_PARTIAL") {
    truthConsistent = bridgePartialIsAuthoritative(value, context);
  }
  const ok = TYPES.RunOutcome.codes.includes(value.code) &&
    validateCanonicalVersionTruth(value.canonicalVersionTruth).ok &&
    value.derivedCanonicalVersionChanged === derived && payloadVariant &&
    truthConsistent && isRecord(value.payload) &&
    task6ExactJsonEqual(Object.keys(value.payload), payloadFields) &&
    hashMatches(value, TYPES.RunOutcome.commonFields, "outcomeHash");
  return semanticResult(Boolean(ok), "RUN_OUTCOME_INVALID");
}

function validateCCommitDominanceProof(value, context = {}) {
  const shaped = shapeResult(SHAPES.CCommitDominanceProof, value);
  if (!shaped.ok) return shaped;
  const variant = TYPES.CCommitDominanceProof.variants.find(({ kind }) => kind === value.kind);
  const proofFields = variant && [
    ...TYPES.CCommitDominanceProof.commonFields.slice(0, -1),
    ...variant.additionalFields,
    "proofHash",
  ];
  const receiptSet = context.verifiedExecutionReceiptSet;
  const receiptSetVariant = TYPES.VerifiedExecutionReceiptSet.variants.find(({ kind }) =>
    kind === receiptSet?.kind);
  const approval = context.approvalBinding;
  const transaction = context.commitTransaction;
  const permit = context.commitPermit;
  if (!proofFields || !receiptSetVariant ||
      !hashMatches(value, proofFields, "proofHash") ||
      !hashMatches(receiptSet, receiptSetVariant.fields, "receiptSetHash") ||
      !commitBindingsAreByteIdentical(approval, transaction, context) ||
      !validateCommitPermit(permit).ok ||
      !commitPermitAllowsCanonicalWrite(permit, context.canonicalWriteCurrent, {
        nonceReservationStore: context.nonceReservationStore,
        nonceConsumptionReceipt: context.nonceConsumptionReceipt,
      })) return semanticResult(false, "C_COMMIT_PROOF_INVALID");

  let expectedReceipts = receiptSet.orderedNodeReceipts;
  let startIndex = 0;
  if (value.kind === "FRESH") {
    if (receiptSet.kind !== "FRESH_ATTEMPT" || context.verifiedResumeEnvelope !== undefined) {
      return semanticResult(false, "C_COMMIT_PROOF_INVALID");
    }
  } else {
    const envelope = context.verifiedResumeEnvelope;
    const checkpointProof = envelope?.checkpointProof;
    if (receiptSet.kind !== "RESUMED_ATTEMPT" || !checkpointProof ||
        !validateVerifiedResumeEnvelope(envelope, {
          checkpointStore: context.checkpointStore,
          currentRunEpoch: receiptSet.currentRunEpoch,
        }).ok || receiptSet.checkpointProofHash !== checkpointProof.proofHash ||
        receiptSet.verifiedResumeEnvelopeHash !== envelope.envelopeHash ||
        value.checkpointProofHash !== checkpointProof.proofHash ||
        value.verifiedResumeEnvelopeHash !== envelope.envelopeHash) {
      return semanticResult(false, "C_COMMIT_PROOF_INVALID");
    }
    startIndex = checkpointProof.certifiedNodeReceipts.length;
    expectedReceipts = [...checkpointProof.certifiedNodeReceipts, ...receiptSet.orderedNodeReceipts];
  }
  const receipts = receiptSet.orderedNodeReceipts;
  const descriptors = TYPES.CCommitDominatorReceiptDescriptor.rows;
  const receiptIds = new Set(expectedReceipts.map(({ receiptId }) => receiptId));
  let prior;
  let receiptsValid = Array.isArray(receipts) &&
    receipts.length === descriptors.length - startIndex &&
    receiptIds.size === expectedReceipts.length;
  for (const [localOrdinal, receipt] of (receipts ?? []).entries()) {
    const descriptor = descriptors[startIndex + localOrdinal];
    const receiptVariant = TYPES.NodeReceipt.variants.find(({ kind }) =>
      kind === receipt?.chainKind);
    if (!descriptor || !receiptVariant ||
        !hashMatches(receipt, receiptVariant.fields, "receiptHash") ||
        receipt.nodeId !== descriptor.nodeId || receipt.runId !== receiptSet.runId ||
        receipt.runEpoch !== receiptSet.currentRunEpoch ||
        receipt.dominanceEpoch !== receiptSet.dominanceEpoch ||
        receipt.dominanceFenceHash !== receiptSet.dominanceFenceHash ||
        receipt.attemptId !== receiptSet.currentAttemptId ||
        receipt.attemptRootHash !== receiptSet.attemptRootHash ||
        receipt.ordinal !== localOrdinal ||
        (descriptor.ingressMode === "ALL"
          ? !task6ExactJsonEqual(receipt.ingressEdgeIds, descriptor.ingressEdgeIds)
          : receipt.ingressEdgeIds.length !== 1 ||
            !descriptor.ingressEdgeIds.includes(receipt.ingressEdgeIds[0])) ||
        !descriptor.allowedSuccessEdges.some(([edgeId, guard]) =>
          receipt.successEdgeId === edgeId && receipt.successGuard === guard
        ) || (localOrdinal === 0
          ? receipt.chainKind !== "ROOT"
          : receipt.chainKind !== "SUCCESSOR" ||
            receipt.predecessorReceiptHash !== prior.receiptHash ||
            receipt.completedDurableSequence <= prior.completedDurableSequence)) {
      receiptsValid = false;
      break;
    }
    prior = receipt;
  }
  const acquisition = expectedReceipts.at(-1);
  const ok = receiptsValid && task6ExactJsonEqual(value.orderedDominatorReceipts, expectedReceipts) &&
    value.runId === receiptSet.runId && value.currentRunEpoch === receiptSet.currentRunEpoch &&
    value.dominanceEpoch === receiptSet.dominanceEpoch &&
    value.currentAttemptId === receiptSet.currentAttemptId &&
    value.dominanceFenceHash === receiptSet.dominanceFenceHash &&
    value.verifiedExecutionReceiptSetHash === receiptSet.receiptSetHash &&
    value.approvalBindingId === approval.approvalBindingId &&
    value.approvalBindingHash === approval.bindingHash &&
    value.transactionId === transaction.transactionId &&
    value.transactionHash === transaction.transactionHash &&
    value.permitId === permit.permitId && value.permitHash === permit.permitHash &&
    permit.authorisationBindingHash === approval.bindingHash &&
    permit.transactionId === transaction.transactionId &&
    permit.transactionHash === transaction.transactionHash &&
    acquisition?.nodeId === "alg2_c_cm090" &&
    acquisition?.successEdgeId === "alg2_e_c_permit_acquired" &&
    acquisition?.successGuard === "PERMIT_ACQUIRED" &&
    acquisition?.completedDurableEventId === permit.permitAcquiredEventId &&
    acquisition?.completedDurableSequence === permit.permitAcquiredSequence;
  return semanticResult(Boolean(ok), "C_COMMIT_PROOF_INVALID");
}

const SHAPES = Object.fromEntries(Object.entries(TYPES).map(([name, descriptor]) => [
  name,
  contractShape(name, descriptor),
]));

const SEMANTIC_VALIDATORS = {
  ApprovalBinding: validateApprovalBinding,
  CCommitDominanceProof: validateCCommitDominanceProof,
  CanonicalVersionTruth: validateCanonicalVersionTruth,
  CheckpointIssueAuthority: validateCheckpointIssueAuthority,
  CheckpointIssueRequest: validateCheckpointIssueRequest,
  CheckpointPersistenceReceipt: validateCheckpointPersistenceReceipt,
  CommitPermit: validateCommitPermit,
  CommitTransaction: validateCommitTransaction,
  DecisionResult: validateDecisionResult,
  DurableCheckpointProof: validateDurableCheckpointProof,
  InteractionProfile: validateInteractionProfile,
  MOwnedRunOutcomeProjection: validateMOwnedRunOutcomeProjection,
  NonceConsumptionReceipt: validateNonceConsumptionReceipt,
  RunOutcome: validateRunOutcome,
  VerifiedResumeEnvelope: validateVerifiedResumeEnvelope,
};

export const TASK7_RUNTIME_CONTRACTS = Object.freeze(Object.fromEntries(
  Object.keys(TYPES).map((name) => {
    const shape = SHAPES[name];
    const validateShape = (value) => shapeResult(shape, value);
    const validate = SEMANTIC_VALIDATORS[name] ?? validateShape;
    return [name, Object.freeze({
      kind: shape.kind,
      coverage: SEMANTIC_TYPES.has(name) ? "semantic" : "shape",
      ...(shape.kind === "record" ? {
        fieldSets: Object.freeze(shape.fieldSets.map(Object.freeze)),
        shape: Object.freeze({ ...shape.shape }),
      } : { enumValues: Object.freeze([...shape.enumValues]) }),
      validateShape,
      validate,
    })];
  }),
));

export const TASK7_RUNTIME_COVERAGE_REPORT = Object.freeze({
  total: Object.keys(TASK7_RUNTIME_CONTRACTS).length,
  semantic: Object.freeze(Object.keys(TASK7_RUNTIME_CONTRACTS)
    .filter((name) => TASK7_RUNTIME_CONTRACTS[name].coverage === "semantic")),
  shape: Object.freeze(Object.keys(TASK7_RUNTIME_CONTRACTS)
    .filter((name) => TASK7_RUNTIME_CONTRACTS[name].coverage === "shape")),
});

export function validateTask7RuntimeContract(typeName, value, context) {
  const contract = TASK7_RUNTIME_CONTRACTS[typeName];
  if (!contract) return { ok: false, errors: [`UNKNOWN_CONTRACT:${typeName}`] };
  return contract.validate(value, context);
}

export function parseTask7RuntimeContract(typeName, value, context) {
  const result = validateTask7RuntimeContract(typeName, value, context);
  if (!result.ok) throw new TypeError(`${typeName}: ${result.errors.join(", ")}`);
  return structuredClone(value);
}

const CURRENT_FIELDS = [
  "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch",
  "cancelEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash",
  "grantId", "grantHash", "grantRevocationVersion", "grantExpiresAt", "breakerId",
  "breakerVersion", "breakerState", "latestCancellationSequenceAtAcquisition",
  "expectedPermitAcquiredEventId", "expectedPermitAcquiredSequence",
  "expectedNonceReservationReceiptId", "expectedPermitId", "expectedPermitHash",
  "expectedSingleUseNonce", "currentCancellationSequence", "now",
];

function canonicalCurrentAllows(permit, current) {
  if (!isRecord(current)) return false;
  const keys = Object.keys(current);
  const allowedWithScope = [...CURRENT_FIELDS.slice(0, -1), "approvedScope", "now"];
  if (!task6ExactJsonEqual(keys, CURRENT_FIELDS) && !task6ExactJsonEqual(keys, allowedWithScope)) return false;
  if (
    current.breakerState !== "CLOSED" ||
    !safeNonnegativeInteger(current.now) || !safeNonnegativeInteger(current.grantExpiresAt) ||
    !(permit.issuedAt <= current.now && current.now < permit.expiresAt) ||
    !(current.now < current.grantExpiresAt) ||
    permit.observedLatestCancellationSequence !== null ||
    current.latestCancellationSequenceAtAcquisition !== null ||
    !(current.currentCancellationSequence === null || safeNonnegativeInteger(current.currentCancellationSequence))
  ) return false;
  for (const field of [
    "transactionId", "transactionHash", "authorisationBindingHash", "runId", "runEpoch",
    "cancelEpoch", "intentRevisionId", "intentRevisionSequence", "intentRevisionHash",
    "grantId", "grantHash", "grantRevocationVersion", "breakerId", "breakerVersion", "breakerState",
  ]) if (permit[field] !== current[field]) return false;
  return permit.permitId === current.expectedPermitId &&
    permit.permitHash === current.expectedPermitHash &&
    permit.singleUseNonce === current.expectedSingleUseNonce &&
    permit.permitAcquiredEventId === current.expectedPermitAcquiredEventId &&
    permit.permitAcquiredSequence === current.expectedPermitAcquiredSequence &&
    permit.nonceReservationReceiptId === current.expectedNonceReservationReceiptId &&
    (current.currentCancellationSequence === null ||
      current.currentCancellationSequence > permit.permitAcquiredSequence);
}

function nonceKey(permit) {
  return `${permit.runId}\u0000${permit.runEpoch}\u0000${permit.singleUseNonce}`;
}

export class InMemoryNonceReservationStore {
  #tail = Promise.resolve();
  #byKey = new Map();
  #byHash = new Map();

  constructor() {
    AUTHORITATIVE_NONCE_STORES.add(this);
  }

  authorizeCanonicalWrite({ permit, current } = {}) {
    const transition = this.#tail.then(() => this.#authorize(permit, current));
    this.#tail = transition.then(() => undefined, () => undefined);
    return transition;
  }

  #authorize(permit, current) {
    if (!validateCommitPermit(permit).ok || !canonicalCurrentAllows(permit, current)) {
      return { kind: "REJECTED" };
    }
    const key = nonceKey(permit);
    const identity = {
      permitId: permit.permitId,
      permitHash: permit.permitHash,
      singleUseNonce: permit.singleUseNonce,
      transactionId: permit.transactionId,
      transactionHash: permit.transactionHash,
      authorisationBindingHash: permit.authorisationBindingHash,
      runId: permit.runId,
      runEpoch: permit.runEpoch,
    };
    const prior = this.#byKey.get(key);
    if (prior) {
      return task6ExactJsonEqual(prior.identity, identity)
        ? { kind: "IDEMPOTENT_REPLAY", receipt: structuredClone(prior.receipt) }
        : { kind: "CONFLICT" };
    }
    const preimage = {
      receiptId: permit.nonceReservationReceiptId,
      ...identity,
      consumedAt: current.now,
      state: "CONSUMED",
    };
    const receipt = { ...preimage, receiptHash: sha256Json(preimage) };
    this.#byKey.set(key, { identity, receipt });
    this.#byHash.set(receipt.receiptHash, receipt);
    return { kind: "CONSUMED", receipt: structuredClone(receipt) };
  }

  isAuthoritativeConsumptionReceipt(receipt) {
    if (!AUTHORITATIVE_NONCE_STORES.has(this) ||
        !validateNonceConsumptionReceipt(receipt).ok) return false;
    const authoritative = this.#byHash.get(receipt.receiptHash);
    return authoritative !== undefined && task6ExactJsonEqual(authoritative, receipt);
  }
}

export function commitPermitAllowsCanonicalWrite(permit, current, authorization) {
  const store = authorization?.nonceReservationStore;
  const receipt = authorization?.nonceConsumptionReceipt;
  if (!AUTHORITATIVE_NONCE_STORES.has(store) ||
      !validateCommitPermit(permit).ok || !canonicalCurrentAllows(permit, current) ||
      !store.isAuthoritativeConsumptionReceipt(receipt)) return false;
  return receipt.receiptId === permit.nonceReservationReceiptId &&
    receipt.permitId === permit.permitId && receipt.permitHash === permit.permitHash &&
    receipt.singleUseNonce === permit.singleUseNonce &&
    receipt.transactionId === permit.transactionId && receipt.transactionHash === permit.transactionHash &&
    receipt.authorisationBindingHash === permit.authorisationBindingHash &&
    receipt.runId === permit.runId && receipt.runEpoch === permit.runEpoch &&
    receipt.state === "CONSUMED" && receipt.consumedAt <= current.now;
}

export class InMemoryDurableCheckpointStore {
  #byRequestId = new Map();
  #byProofHash = new Map();
  #byCheckpointId = new Map();
  #clockByRunId = new Map();
  #checkpointIssueAuthorityVerifier;

  constructor({ checkpointIssueAuthorityVerifier } = {}) {
    this.#checkpointIssueAuthorityVerifier = checkpointIssueAuthorityVerifier;
    AUTHORITATIVE_CHECKPOINT_STORES.add(this);
  }

  issueAndPersist(request, authority) {
    const requestValidation = validateCheckpointIssueRequest(request);
    const authorityValidation = validateCheckpointIssueAuthority(authority, {
      request,
      now: authority?.issuedAt,
      checkpointIssueAuthorityVerifier: this.#checkpointIssueAuthorityVerifier,
    });
    if (!requestValidation.ok || !authorityValidation.ok) {
      return {
        kind: "REJECTED",
        reason: !requestValidation.ok
          ? `request:${requestValidation.errors.join(",")}`
          : `authority:${authorityValidation.errors.join(",")}`,
      };
    }
    const prior = this.#byRequestId.get(request.requestId);
    if (prior) {
      return task6ExactJsonEqual(prior.request, request) &&
        task6ExactJsonEqual(prior.authority, authority)
        ? {
            kind: "IDEMPOTENT_REPLAY",
            proof: structuredClone(prior.proof),
            persistenceReceipt: structuredClone(prior.persistenceReceipt),
          }
        : { kind: "CONFLICT" };
    }
    const priorCheckpoint = this.#byCheckpointId.get(authority.checkpointId);
    if (priorCheckpoint) return { kind: "CONFLICT" };
    const clock = this.#clockByRunId.get(request.runId);
    if (clock && (
      authority.issuedAt <= clock.issuedAt ||
      authority.checkpointDurableSequence <= clock.checkpointDurableSequence ||
      request.checkpointRunEpoch < clock.checkpointRunEpoch ||
      request.dominanceEpoch < clock.dominanceEpoch ||
      request.intentRevisionSequence < clock.intentRevisionSequence ||
      request.cancelEpoch < clock.cancelEpoch
    )) return { kind: "REJECTED_NON_MONOTONIC" };
    if (authority.checkpointDurableSequence <=
        Math.max(0, ...request.certifiedNodeReceipts.map(({ completedDurableSequence }) =>
          completedDurableSequence
        ))) return { kind: "REJECTED_NON_CAUSAL" };

    const profile = profileFor(request, "CheckpointIssueRequest");
    const proofPreimage = {
      proofId: authority.proofId,
      checkpointId: authority.checkpointId,
      checkpointHash: authority.checkpointHash,
      checkpointKind: request.checkpointKind,
      sourceCheckpointEdgeId: request.sourceCheckpointEdgeId,
      allowedResumeRouteIds: profile.allowedResumeRouteIds,
      runId: request.runId,
      checkpointRunEpoch: request.checkpointRunEpoch,
      dominanceEpoch: request.dominanceEpoch,
      dominanceFenceHash: request.dominanceFenceHash,
      intentRevisionId: request.intentRevisionId,
      intentRevisionSequence: request.intentRevisionSequence,
      intentRevisionHash: request.intentRevisionHash,
      cancelEpoch: request.cancelEpoch,
      grantId: authority.grantId,
      grantHash: authority.grantHash,
      grantRevocationVersion: authority.grantRevocationVersion,
      grantExpiresAt: authority.grantExpiresAt,
      stage: "C",
      status: request.status,
      candidateId: request.candidateId,
      candidateHash: request.candidateHash,
      patchSetId: request.patchSetId,
      patchSetHash: request.patchSetHash,
      baseVersionId: request.baseVersionId,
      baseContentHash: request.baseContentHash,
      contextBundleId: request.contextBundleId,
      contextHash: request.contextHash,
      policyBundleVersion: request.policyBundleVersion,
      policyBundleHash: request.policyBundleHash,
      dependencySnapshotId: request.dependencySnapshotId,
      dependencySnapshotHash: request.dependencySnapshotHash,
      readSetId: request.readSetId,
      readSetHash: request.readSetHash,
      checkpointDurableEventId: authority.checkpointDurableEventId,
      checkpointDurableSequence: authority.checkpointDurableSequence,
      certifiedNodeReceipts: structuredClone(request.certifiedNodeReceipts),
    };
    const proof = { ...proofPreimage, proofHash: sha256Json(proofPreimage) };
    const proofValidation = validateDurableCheckpointProof(proof);
    if (!proofValidation.ok) {
      return { kind: "REJECTED", reason: `proof:${proofValidation.errors.join(",")}` };
    }
    const receiptPreimage = {
      receiptId: `persist:${authority.checkpointId}`,
      requestId: request.requestId,
      requestHash: request.requestHash,
      proofId: proof.proofId,
      proofHash: proof.proofHash,
      runId: proof.runId,
      checkpointRunEpoch: proof.checkpointRunEpoch,
      checkpointId: proof.checkpointId,
      checkpointHash: proof.checkpointHash,
      checkpointDurableEventId: proof.checkpointDurableEventId,
      checkpointDurableSequence: proof.checkpointDurableSequence,
      issuedAt: authority.issuedAt,
      state: "PERSISTED",
    };
    const persistenceReceipt = {
      ...receiptPreimage,
      receiptHash: sha256Json(receiptPreimage),
    };
    const record = { request: structuredClone(request), authority: structuredClone(authority), proof, persistenceReceipt };
    this.#byRequestId.set(request.requestId, record);
    this.#byProofHash.set(proof.proofHash, record);
    this.#byCheckpointId.set(proof.checkpointId, record);
    this.#clockByRunId.set(request.runId, {
      issuedAt: authority.issuedAt,
      checkpointDurableSequence: authority.checkpointDurableSequence,
      checkpointRunEpoch: request.checkpointRunEpoch,
      dominanceEpoch: request.dominanceEpoch,
      intentRevisionSequence: request.intentRevisionSequence,
      cancelEpoch: request.cancelEpoch,
    });
    return {
      kind: "PERSISTED",
      proof: structuredClone(proof),
      persistenceReceipt: structuredClone(persistenceReceipt),
    };
  }

  isAuthoritativeProof(proof) {
    if (!AUTHORITATIVE_CHECKPOINT_STORES.has(this) || !validateDurableCheckpointProof(proof).ok) {
      return false;
    }
    const record = this.#byProofHash.get(proof.proofHash);
    return record !== undefined && task6ExactJsonEqual(record.proof, proof) &&
      this.isAuthoritativePersistenceReceipt(record.persistenceReceipt);
  }

  isAuthoritativePersistenceReceipt(receipt) {
    if (!AUTHORITATIVE_CHECKPOINT_STORES.has(this) ||
        !validateCheckpointPersistenceReceipt(receipt).ok) return false;
    const record = this.#byProofHash.get(receipt.proofHash);
    return record !== undefined && task6ExactJsonEqual(record.persistenceReceipt, receipt) &&
      record.request.requestId === receipt.requestId &&
      record.request.requestHash === receipt.requestHash &&
      record.proof.proofId === receipt.proofId && record.proof.proofHash === receipt.proofHash;
  }
}

export function durableCheckpointProofIsAuthoritative(proof, store) {
  return AUTHORITATIVE_CHECKPOINT_STORES.has(store) && store.isAuthoritativeProof(proof);
}

export function createPresenceScheduler({
  intervalMs,
  maxBufferedTicks,
  now,
  schedule,
  paint,
  persist,
}) {
  if (!safeNonnegativeInteger(intervalMs) || intervalMs < 1 || intervalMs > 1000) {
    throw new RangeError("presence interval must be an integer between 1 and 1000 ms");
  }
  if (!Number.isSafeInteger(maxBufferedTicks) || maxBufferedTicks !== 1) {
    throw new RangeError("presence backpressure requires maxBufferedTicks=1");
  }
  if (![now, schedule, paint, persist].every((value) => typeof value === "function")) {
    throw new TypeError("presence scheduler requires now, schedule, paint and persist functions");
  }
  let running = false;
  let persistInFlight = false;
  let bufferedPersistTick;
  let sequence = 0;
  const arm = () => {
    if (!running) return;
    schedule(tick, intervalMs);
  };
  const finishPersist = () => {
    persistInFlight = false;
    if (!running || bufferedPersistTick === undefined) return;
    const next = bufferedPersistTick;
    bufferedPersistTick = undefined;
    beginPersist(next);
  };
  const beginPersist = (presenceTick) => {
    persistInFlight = true;
    let result;
    try {
      result = persist(presenceTick);
    } catch {
      finishPersist();
      return;
    }
    if (result !== null && typeof result === "object" && typeof result.then === "function") {
      Promise.resolve(result).then(finishPersist, finishPersist);
    } else {
      finishPersist();
    }
  };
  const queuePersist = (presenceTick) => {
    if (persistInFlight) {
      bufferedPersistTick = presenceTick;
      return;
    }
    beginPersist(presenceTick);
  };
  const tick = () => {
    if (!running) return;
    arm();
    const presenceTick = { sequence, emittedAt: now(), durable: false };
    sequence += 1;
    try {
      paint(presenceTick);
    } catch {
      // Local paint failures are isolated; the already-armed cadence continues.
    }
    queuePersist(presenceTick);
  };
  return Object.freeze({
    startAtRunAcceptance() {
      if (!running) {
        running = true;
        arm();
      }
    },
    stop() {
      running = false;
      bufferedPersistTick = undefined;
    },
  });
}
