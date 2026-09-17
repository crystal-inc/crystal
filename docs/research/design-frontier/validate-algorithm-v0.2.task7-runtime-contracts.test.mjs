import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { TASK7_MANIFEST_CONTRACT } from "./validate-algorithm-v0.2.task7-oracle.mjs";

const runtime = await import("./validate-algorithm-v0.2.task7-runtime-contracts.mjs")
  .catch(() => ({}));

const hashJson = (value) => createHash("sha256")
  .update(JSON.stringify(value))
  .digest("hex");
const digest = (label) => hashJson({ label });

function hashClosed(preimage, hashField) {
  return { ...preimage, [hashField]: hashJson(preimage) };
}

function rehashClosed(record, hashField) {
  const preimage = Object.fromEntries(Object.entries(record)
    .filter(([field]) => field !== hashField));
  return { ...record, [hashField]: hashJson(preimage) };
}

function sampleFor(primitive, field, contract) {
  if (primitive === "string") return `${field}-value`;
  if (primitive === "integer") return 1;
  if (primitive === "nullable-integer") return null;
  if (primitive === "boolean") return true;
  if (primitive === "record") return { value: `${field}-value` };
  if (primitive === "array") return [`${field}-value`];
  if (primitive === "array-or-empty") return [];
  if (primitive === "boolean-or-unknown") return false;
  if (primitive === "canonical-truth") {
    return {
      commitId: "commit-1",
      versionId: "version-1",
      persistenceReceiptId: "persistence-1",
      contentHash: digest("content"),
    };
  }
  if (primitive === "digest:sha256") return hashJson({ field });
  if (primitive === "digest-array:sha256") return [hashJson({ field })];
  if (primitive.startsWith("literal:")) return primitive.slice("literal:".length);
  if (primitive.startsWith("enum:")) return contract.enumValues[0];
  throw new Error(`unsupported primitive ${primitive} for ${field}`);
}

function validShapeWitness(contract) {
  if (contract.kind === "enum") return contract.enumValues[0];
  const fields = contract.fieldSets[0];
  return Object.fromEntries(fields.map((field) => [
    field,
    sampleFor(contract.shape[field], field, contract),
  ]));
}

function optionalFieldPowerset(rawFields) {
  const optional = rawFields.filter((field) => field.endsWith("?"));
  return Array.from({ length: 2 ** optional.length }, (_, mask) => rawFields
    .filter((field) => !field.endsWith("?") || (mask & (1 << optional.indexOf(field))) !== 0)
    .map((field) => field.replace(/\?$/, "")));
}

function makeApprovalBinding(overrides = {}) {
  const dependencySnapshot = { dependencyIds: ["dependency-1"] };
  const readSet = { entityIds: ["entity-1"] };
  const reversibilityContract = {
    class: "EXACT", conditions: [], externalEffects: [],
  };
  const preimage = {
    approvalBindingId: "approval-1",
    transactionId: "transaction-1",
    patchSetHash: digest("patch"),
    previewHash: digest("preview"),
    semanticDiffHash: digest("semantic-diff"),
    evaluationVectorHash: digest("evaluation-vector"),
    dependencySnapshotHash: hashJson(dependencySnapshot),
    readSetHash: hashJson(readSet),
    policyBundleHash: digest("policy-bundle"),
    grantHash: digest("grant"),
    intentRevisionHash: digest("intent-revision"),
    destinationHashes: [digest("destination")],
    reversibilityContractHash: hashJson(reversibilityContract),
    approvedScope: {
      projectId: "project-1",
      documentId: "document-1",
      entityIds: ["entity-1"],
    },
    expiresAt: 200,
    ...overrides,
  };
  return hashClosed(preimage, "bindingHash");
}

function makeCommitTransaction(binding, overrides = {}) {
  const dependencySnapshot = { dependencyIds: ["dependency-1"] };
  const readSet = { entityIds: ["entity-1"] };
  const actualTouchedSet = {
    entityIds: ["entity-1"], componentIds: [], tokenIds: [], flowIds: [],
    screenIds: [], stateIds: [], propertyPathsByEntity: {},
    dependentInstanceIds: [], codeMappingIds: [], externalEffectIds: [],
  };
  const reversibilityContract = {
    class: "EXACT", conditions: [], externalEffects: [],
  };
  const preimage = {
    transactionId: binding.transactionId,
    transactionKind: "DESIGN_CHANGE",
    runId: "run-1",
    candidateId: "candidate-1",
    patchSetId: "patch-set-1",
    patchSetHash: binding.patchSetHash,
    baseVersionId: "base-version-1",
    baseContentHash: digest("base-content"),
    dependencySnapshot,
    dependencySnapshotHash: hashJson(dependencySnapshot),
    readSet,
    readSetHash: hashJson(readSet),
    validationPlanId: "validation-plan-1",
    validationReportId: "validation-report-1",
    evaluationVectorId: "evaluation-vector-1",
    previewId: "preview-1",
    authorisationReceiptIds: ["authorisation-receipt-1"],
    authorisationBindingHash: binding.bindingHash,
    policyBundleHash: binding.policyBundleHash,
    grantHash: binding.grantHash,
    intentFence: {
      intentRevisionId: "intent-revision-1",
      intentRevisionSequence: 3,
      parentIntentRevisionIds: ["intent-revision-0"],
      intentRevisionHash: binding.intentRevisionHash,
      cancelEpoch: 2,
    },
    actualTouchedSet,
    actualTouchedSetHash: hashJson(actualTouchedSet),
    reversibilityContract,
    idempotencyKey: "idempotency-key-1",
    state: "APPROVED",
    ...overrides,
  };
  return hashClosed(preimage, "transactionHash");
}

function makePermit(transaction, overrides = {}) {
  const preimage = {
    permitId: "permit-1",
    transactionId: transaction.transactionId,
    transactionHash: transaction.transactionHash,
    authorisationBindingHash: transaction.authorisationBindingHash,
    runId: transaction.runId,
    runEpoch: 7,
    cancelEpoch: transaction.intentFence.cancelEpoch,
    intentRevisionId: transaction.intentFence.intentRevisionId,
    intentRevisionSequence: transaction.intentFence.intentRevisionSequence,
    intentRevisionHash: transaction.intentFence.intentRevisionHash,
    grantId: "grant-1",
    grantHash: transaction.grantHash,
    grantRevocationVersion: 4,
    breakerId: "breaker-1",
    breakerVersion: 5,
    breakerState: "CLOSED",
    observedLatestCancellationSequence: null,
    permitAcquiredEventId: "permit-event-1",
    permitAcquiredSequence: 40,
    nonceReservationReceiptId: "nonce-reservation-1",
    singleUseNonce: "nonce-1",
    persistenceBoundary: "PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED",
    issuedAt: 90,
    expiresAt: 200,
    ...overrides,
  };
  return hashClosed(preimage, "permitHash");
}

function canonicalCurrent(permit, approval, overrides = {}) {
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
    grantExpiresAt: 300,
    breakerId: permit.breakerId,
    breakerVersion: permit.breakerVersion,
    breakerState: "CLOSED",
    latestCancellationSequenceAtAcquisition: null,
    expectedPermitAcquiredEventId: permit.permitAcquiredEventId,
    expectedPermitAcquiredSequence: permit.permitAcquiredSequence,
    expectedNonceReservationReceiptId: permit.nonceReservationReceiptId,
    expectedPermitId: permit.permitId,
    expectedPermitHash: permit.permitHash,
    expectedSingleUseNonce: permit.singleUseNonce,
    currentCancellationSequence: permit.permitAcquiredSequence + 1,
    approvedScope: approval.approvedScope,
    now: 100,
    ...overrides,
  };
}

function makeCheckpointIssueRequest(overrides = {}) {
  const preimage = {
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
    ...overrides,
  };
  return hashClosed(preimage, "requestHash");
}

function checkpointAuthority(overrides = {}) {
  return {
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
    ...overrides,
  };
}

function checkpointAuthorityVerifier(authority, { request, now }) {
  return authority.grantId === "grant-1" &&
    authority.grantHash === digest("grant") &&
    authority.grantRevocationVersion === 4 &&
    authority.issuedAt === now &&
    authority.issuedAt < authority.grantExpiresAt &&
    request.runId === "run-1";
}

function checkpointStore() {
  return new runtime.InMemoryDurableCheckpointStore({
    checkpointIssueAuthorityVerifier: checkpointAuthorityVerifier,
  });
}

function makeDominatorReceipts({
  runId = "run-1",
  runEpoch = 7,
  dominanceEpoch = 3,
  dominanceFenceHash = digest("dominance-fence"),
  attemptId = "attempt-1",
  attemptRootHash = digest("attempt-root"),
} = {}) {
  const receipts = [];
  for (const [ordinal, descriptor] of
    TASK7_MANIFEST_CONTRACT.types.CCommitDominatorReceiptDescriptor.rows.entries()) {
    const preimage = {
      receiptId: `node-receipt-${ordinal}`,
      nodeId: descriptor.nodeId,
      runId,
      runEpoch,
      attemptId,
      dominanceEpoch,
      dominanceFenceHash,
      ordinal,
      ingressEdgeIds: descriptor.ingressMode === "ALL"
        ? descriptor.ingressEdgeIds
        : [descriptor.ingressEdgeIds[0]],
      successEdgeId: descriptor.allowedSuccessEdges[0][0],
      successGuard: descriptor.allowedSuccessEdges[0][1],
      completedDurableEventId: `node-event-${ordinal}`,
      completedDurableSequence: ordinal + 1,
      attemptRootHash,
      chainKind: ordinal === 0 ? "ROOT" : "SUCCESSOR",
      ...(ordinal === 0 ? {} : { predecessorReceiptHash: receipts.at(-1).receiptHash }),
    };
    receipts.push(hashClosed(preimage, "receiptHash"));
  }
  return receipts;
}

test("every manifest Task7 type has an exact executable shape parser", () => {
  const registry = runtime.TASK7_RUNTIME_CONTRACTS ?? {};
  const names = Object.keys(TASK7_MANIFEST_CONTRACT.types);
  assert.deepEqual(Object.keys(registry).sort(), names.sort());
  for (const name of names) {
    const contract = registry[name];
    assert.equal(typeof contract?.validateShape, "function", `${name}: parser`);
    assert.ok(["shape", "semantic"].includes(contract?.coverage), `${name}: coverage`);
    const witness = validShapeWitness(contract);
    assert.equal(contract.validateShape(witness).ok, true, `${name}: valid shape`);
    if (contract.kind === "record") {
      const unknown = { ...witness, __unknownTask7Field: true };
      assert.equal(contract.validateShape(unknown).ok, false, `${name}: unknown key`);
      const required = contract.fieldSets[0][0];
      const missing = { ...witness };
      delete missing[required];
      assert.equal(contract.validateShape(missing).ok, false, `${name}: missing ${required}`);
      const wrong = { ...witness, [required]: Symbol("wrong primitive") };
      assert.equal(contract.validateShape(wrong).ok, false, `${name}: wrong primitive ${required}`);
    } else {
      assert.equal(contract.validateShape({}).ok, false, `${name}: wrong enum primitive`);
    }
  }
  assert.equal(runtime.TASK7_RUNTIME_COVERAGE_REPORT?.total, names.length);
  assert.equal(names.length, 48, "v9 public type registry is closed at 48/48");
  assert.deepEqual(
    [...runtime.TASK7_RUNTIME_COVERAGE_REPORT.semantic, ...runtime.TASK7_RUNTIME_COVERAGE_REPORT.shape].sort(),
    names.sort(),
  );
});

test("v9 preserves public checkpoint authority, persistence and nonce receipts without private drift", () => {
  assert.equal(TASK7_MANIFEST_CONTRACT.schemaVersion, "task7-contracts-v9");
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.types.CheckpointIssueAuthority?.fields, [
    "proofId", "checkpointId", "checkpointHash", "grantId", "grantHash",
    "grantRevocationVersion", "grantExpiresAt", "checkpointDurableEventId",
    "checkpointDurableSequence", "issuedAt",
  ]);
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.types.CheckpointPersistenceReceipt?.fields, [
    "receiptId", "requestId", "requestHash", "proofId", "proofHash", "runId",
    "checkpointRunEpoch", "checkpointId", "checkpointHash", "checkpointDurableEventId",
    "checkpointDurableSequence", "issuedAt", "state", "receiptHash",
  ]);
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.types.NonceConsumptionReceipt?.fields, [
    "receiptId", "permitId", "permitHash", "singleUseNonce", "transactionId",
    "transactionHash", "authorisationBindingHash", "runId", "runEpoch",
    "consumedAt", "state", "receiptHash",
  ]);
  for (const name of [
    "CheckpointIssueAuthority", "CheckpointPersistenceReceipt", "NonceConsumptionReceipt",
  ]) {
    assert.equal(typeof runtime.TASK7_RUNTIME_CONTRACTS[name]?.validate, "function", name);
  }
});

test("InteractionProfile adapts five independent axes without weakening safety or approval policy", () => {
  assert.equal(TASK7_MANIFEST_CONTRACT.schemaVersion, "task7-contracts-v9");
  assert.ok(TASK7_MANIFEST_CONTRACT.groups.run.includes("InteractionProfile"));
  assert.deepEqual(TASK7_MANIFEST_CONTRACT.types.InteractionProfile?.fields, [
    "profileId", "runId", "autonomy", "computePriority", "diversity",
    "explanationDepth", "approvalRiskTolerance", "updateBoundary",
    "safetyPolicyHash", "valuePolicyHash", "highImpactApprovalPolicyHash", "profileHash",
  ]);
  const axis = (value, source = "EXPLICIT_PREFERENCE") => ({
    value,
    source,
    provenanceRefs: [source === "EXPLICIT_PREFERENCE" ? "preference-1" : "task-signal-1"],
    confidencePpm: source === "EXPLICIT_PREFERENCE" ? 1_000_000 : 800_000,
  });
  const profile = hashClosed({
    profileId: "interaction-profile-1",
    runId: "run-1",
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
    safetyPolicyHash: digest("safety-policy"),
    valuePolicyHash: digest("value-policy"),
    highImpactApprovalPolicyHash: digest("high-impact-approval-policy"),
  }, "profileHash");
  const context = {
    currentSafetyPolicyHash: profile.safetyPolicyHash,
    currentValuePolicyHash: profile.valuePolicyHash,
    currentHighImpactApprovalPolicyHash: profile.highImpactApprovalPolicyHash,
    interactionProfileUpdateVerifier: (candidate) =>
      candidate.runId === "run-1" && candidate.updateBoundary.intentRevisionSequence === 7,
  };
  assert.equal(runtime.validateInteractionProfile?.(profile, context).ok, true);
  assert.equal(runtime.validateTask7RuntimeContract("InteractionProfile", profile, context).ok, true);

  const legalAxisMutations = {
    autonomy: "AUTONOMOUS",
    computePriority: "QUALITY",
    diversity: "FOCUSED",
    explanationDepth: "MINIMAL",
    approvalRiskTolerance: "CONSERVATIVE",
  };
  for (const [axisName, value] of Object.entries(legalAxisMutations)) {
    const mutated = rehashClosed({
      ...profile,
      [axisName]: axis(value, "TASK_INFERENCE"),
    }, "profileHash");
    assert.equal(runtime.validateInteractionProfile(mutated, context).ok, true,
      `${axisName} is independently adaptive`);
  }

  for (const mutation of [
    { autonomy: { ...profile.autonomy, value: "NOVICE_PERSONA" } },
    { diversity: { ...profile.diversity, source: "MODEL_GUESS" } },
    { explanationDepth: { ...profile.explanationDepth, provenanceRefs: [] } },
    { computePriority: { ...profile.computePriority, confidencePpm: 1_000_001 } },
    { approvalRiskTolerance: { ...profile.approvalRiskTolerance, unknown: true } },
    { safetyPolicyHash: digest("weakened-safety") },
    { valuePolicyHash: digest("weakened-value") },
    { highImpactApprovalPolicyHash: digest("weakened-approval") },
    { updateBoundary: { ...profile.updateBoundary, intentRevisionSequence: 6 } },
  ]) {
    assert.equal(runtime.validateInteractionProfile(
      rehashClosed({ ...profile, ...mutation }, "profileHash"), context,
    ).ok, false, JSON.stringify(mutation));
  }
  assert.equal(runtime.validateInteractionProfile(profile, {}).ok, false,
    "profile cannot self-authorize policy or update boundaries");
});

test("optional fields accept the complete legal powerset while preserving schema order", () => {
  for (const typeName of ["RunState", "EventHeader", "DesignASTNode"]) {
    const descriptor = TASK7_MANIFEST_CONTRACT.types[typeName];
    const contract = runtime.TASK7_RUNTIME_CONTRACTS[typeName];
    const expectedFieldSets = optionalFieldPowerset(descriptor.fields);
    assert.deepEqual(contract.fieldSets, expectedFieldSets, `${typeName}: complete powerset`);
    for (const fields of expectedFieldSets) {
      const witness = Object.fromEntries(fields.map((field) => [
        field,
        sampleFor(contract.shape[field], field, contract),
      ]));
      assert.equal(contract.validateShape(witness).ok, true, `${typeName}:${fields.join(",")}`);
      if (fields.length > 1) {
        const reordered = Object.fromEntries([...Object.entries(witness)].reverse());
        assert.equal(contract.validateShape(reordered).ok, false, `${typeName}:wrong key order`);
      }
    }
  }
});

test("public hash fields accept only canonical lowercase SHA-256 digests", () => {
  const contract = runtime.TASK7_RUNTIME_CONTRACTS.RunState;
  assert.equal(contract.shape.grantHash, "digest:sha256");
  assert.equal(contract.shape.stateHash, "digest:sha256");
  const witness = validShapeWitness(contract);
  assert.equal(contract.validateShape(witness).ok, true);
  for (const invalid of ["grant-hash", "A".repeat(64), "f".repeat(63), "f".repeat(65)]) {
    assert.equal(contract.validateShape({ ...witness, grantHash: invalid }).ok, false, invalid);
  }
});

test("every plural *Hashes field is a nonempty ordered tuple of canonical SHA-256 digests", () => {
  const pluralHashFields = [];
  for (const [typeName, contract] of Object.entries(runtime.TASK7_RUNTIME_CONTRACTS)) {
    if (contract.kind !== "record") continue;
    for (const field of Object.keys(contract.shape).filter((name) => name.endsWith("Hashes"))) {
      pluralHashFields.push(`${typeName}.${field}`);
      const fieldSet = contract.fieldSets.find((fields) => fields.includes(field));
      const witness = Object.fromEntries(fieldSet.map((name) => [
        name,
        sampleFor(contract.shape[name], name, contract),
      ]));
      assert.equal(contract.validateShape(witness).ok, true, `${typeName}.${field}: valid`);
      for (const invalid of [[], ["not-a-digest"], ["A".repeat(64)], [digest("ok"), "f".repeat(63)]]) {
        assert.equal(contract.validateShape({ ...witness, [field]: invalid }).ok, false,
          `${typeName}.${field}:${JSON.stringify(invalid)}`);
      }
    }
  }
  assert.ok(pluralHashFields.includes("ApprovalBinding.destinationHashes"));
  assert.ok(pluralHashFields.includes("DesignAST.sourceFrameHashes"));
});

test("generic union parsers enforce declared discriminators and enums", () => {
  const nodeContract = runtime.TASK7_RUNTIME_CONTRACTS.NodeReceipt;
  const root = validShapeWitness(nodeContract);
  assert.equal(root.chainKind, "ROOT");
  assert.equal(nodeContract.validate({ ...root, chainKind: "FORGED" }).ok, false);

  const accessContract = runtime.TASK7_RUNTIME_CONTRACTS.CheckpointAccessRequest;
  const access = validShapeWitness(accessContract);
  assert.equal(accessContract.validate({ ...access, controlKind: "RECONNECT" }).ok, true);
  assert.equal(accessContract.validate({ ...access, controlKind: "FORGED" }).ok, false);
});

test("ApprovalBinding and CommitTransaction require closed complete hash-bound values", () => {
  const approval = makeApprovalBinding();
  const transaction = makeCommitTransaction(approval, {
    dependencySnapshotHash: approval.dependencySnapshotHash,
    readSetHash: approval.readSetHash,
  });
  const authority = {
    now: 100,
    approvalAuthorityVerifier: (candidate) => candidate.bindingHash === approval.bindingHash,
    authorisationReceiptVerifier: (receiptId, context) =>
      receiptId === "authorisation-receipt-1" &&
      context.approvalBinding.bindingHash === approval.bindingHash &&
      context.transaction.transactionHash === transaction.transactionHash,
  };
  assert.equal(runtime.validateApprovalBinding?.(approval, authority).ok, true);
  assert.equal(runtime.validateApprovalBinding?.(approval, { now: 100 }).ok, false);
  assert.equal(runtime.validateCommitTransaction?.(transaction, { ...authority, approvalBinding: approval }).ok, true);
  assert.equal(runtime.validateCommitTransaction?.(transaction).ok, false);
  assert.equal(runtime.commitBindingsAreByteIdentical?.(
    approval,
    transaction,
    { ...authority, approvedScope: approval.approvedScope },
  ), true);

  const outsideTouchedSet = {
    ...transaction.actualTouchedSet,
    entityIds: ["entity-2"],
  };
  const outsideScope = makeCommitTransaction(approval, {
    dependencySnapshotHash: approval.dependencySnapshotHash,
    readSetHash: approval.readSetHash,
    actualTouchedSet: outsideTouchedSet,
    actualTouchedSetHash: hashJson(outsideTouchedSet),
  });
  assert.equal(runtime.commitBindingsAreByteIdentical?.(
    approval,
    outsideScope,
    { ...authority, approvedScope: approval.approvedScope },
  ), false, "actual touched entities must be inside approval scope");
  assert.equal(runtime.commitBindingsAreByteIdentical?.(
    approval,
    transaction,
    { ...authority, authorisationReceiptVerifier: () => false },
  ), false, "non-authoritative receipt IDs grant no authority");

  for (const partial of [
    { approvalBindingId: approval.approvalBindingId, bindingHash: approval.bindingHash },
    {
      transactionId: transaction.transactionId,
      transactionHash: transaction.transactionHash,
      authorisationBindingHash: transaction.authorisationBindingHash,
    },
  ]) {
    const typeName = Object.hasOwn(partial, "approvalBindingId")
      ? "ApprovalBinding"
      : "CommitTransaction";
    assert.equal(runtime.validateTask7RuntimeContract?.(typeName, partial).ok, false, typeName);
  }
  assert.equal(runtime.validateApprovalBinding?.({ ...approval, extra: true }, { now: 100 }).ok, false);
  assert.equal(runtime.validateCommitTransaction?.({ ...transaction, extra: true }).ok, false);
  assert.equal(runtime.validateApprovalBinding?.({ ...approval, bindingHash: "forged" }, { now: 100 }).ok, false);
  assert.equal(runtime.validateCommitTransaction?.({ ...transaction, transactionHash: "forged" }).ok, false);
  assert.equal(runtime.validateApprovalBinding?.(approval, { ...authority, now: approval.expiresAt }).ok, false);
  assert.equal(runtime.commitBindingsAreByteIdentical?.(
    { ...approval, approvedScope: { ...approval.approvedScope, entityIds: ["entity-2"] } },
    transaction,
    { now: 100, approvedScope: approval.approvedScope },
  ), false);
});

test("atomic nonce consumption has one winner, exact idempotent replay and conflict rejection", async () => {
  const approval = makeApprovalBinding();
  const transaction = makeCommitTransaction(approval, {
    dependencySnapshotHash: approval.dependencySnapshotHash,
    readSetHash: approval.readSetHash,
  });
  const permit = makePermit(transaction);
  const current = canonicalCurrent(permit, approval);
  const store = new runtime.InMemoryNonceReservationStore();
  const attempts = await Promise.all(Array.from({ length: 32 }, () =>
    store.authorizeCanonicalWrite({ permit, current })
  ));
  assert.equal(attempts.filter(({ kind }) => kind === "CONSUMED").length, 1);
  assert.equal(attempts.filter(({ kind }) => kind === "IDEMPOTENT_REPLAY").length, 31);
  assert.equal(new Set(attempts.map(({ receipt }) => receipt.receiptHash)).size, 1);
  const receipt = attempts[0].receipt;
  assert.equal(runtime.validateNonceConsumptionReceipt?.(receipt).ok, true);
  assert.equal(runtime.validateNonceConsumptionReceipt?.({ ...receipt, state: "RESERVED" }).ok, false);
  assert.equal(runtime.commitPermitAllowsCanonicalWrite?.(
    permit,
    current,
    { nonceConsumptionReceipt: receipt, nonceReservationStore: store },
  ), true);
  assert.equal(runtime.commitPermitAllowsCanonicalWrite?.(permit, current, new Set()), false);
  assert.equal(runtime.commitPermitAllowsCanonicalWrite?.(
    permit,
    current,
    { nonceConsumptionReceipt: receipt, nonceReservationStore: new runtime.InMemoryNonceReservationStore() },
  ), false);

  const conflictingPermit = makePermit(transaction, {
    permitId: "permit-conflict",
    transactionHash: digest("different-transaction"),
  });
  const conflict = await store.authorizeCanonicalWrite({
    permit: conflictingPermit,
    current: canonicalCurrent(conflictingPermit, approval),
  });
  assert.equal(conflict.kind, "CONFLICT");

  const raceStore = new runtime.InMemoryNonceReservationStore();
  const permitA = makePermit(transaction, { permitId: "permit-a" });
  const permitB = makePermit(transaction, {
    permitId: "permit-b",
    transactionId: "transaction-b",
    transactionHash: digest("transaction-b"),
  });
  const raced = await Promise.all([
    raceStore.authorizeCanonicalWrite({
      permit: permitA,
      current: canonicalCurrent(permitA, approval),
    }),
    raceStore.authorizeCanonicalWrite({
      permit: permitB,
      current: canonicalCurrent(permitB, approval),
    }),
  ]);
  assert.deepEqual(raced.map(({ kind }) => kind).sort(), ["CONFLICT", "CONSUMED"]);
  const authoritative = raced.find(({ kind }) => kind === "CONSUMED").receipt;
  const forgedPreimage = {
    ...Object.fromEntries(Object.entries(authoritative).filter(([field]) => field !== "receiptHash")),
    runEpoch: authoritative.runEpoch + 1,
  };
  const forgedReceipt = { ...forgedPreimage, receiptHash: hashJson(forgedPreimage) };
  assert.equal(raceStore.isAuthoritativeConsumptionReceipt(forgedReceipt), false);
});

test("checkpoint issue and persist is authoritative, monotonic, idempotent and conflict-safe", () => {
  const store = checkpointStore();
  const request = makeCheckpointIssueRequest();
  const authority = checkpointAuthority();
  assert.equal(runtime.validateCheckpointIssueAuthority?.(authority, {
    request,
    now: authority.issuedAt,
    checkpointIssueAuthorityVerifier: checkpointAuthorityVerifier,
  }).ok, true);
  assert.equal(new runtime.InMemoryDurableCheckpointStore().issueAndPersist(request, authority).kind, "REJECTED");
  const first = store.issueAndPersist(request, authority);
  const replay = store.issueAndPersist(structuredClone(request), structuredClone(authority));
  assert.equal(first.kind, "PERSISTED", JSON.stringify(first));
  assert.equal(replay.kind, "IDEMPOTENT_REPLAY");
  assert.deepEqual(replay.proof, first.proof);
  assert.equal(runtime.validateCheckpointPersistenceReceipt?.(first.persistenceReceipt).ok, true);
  assert.equal(store.isAuthoritativePersistenceReceipt?.(first.persistenceReceipt), true);
  assert.equal(store.isAuthoritativeProof(first.proof), true);
  assert.equal(checkpointStore().isAuthoritativeProof(first.proof), false);

  const conflictingRequest = makeCheckpointIssueRequest({ patchSetHash: digest("other-patch") });
  assert.equal(store.issueAndPersist(conflictingRequest, authority).kind, "CONFLICT");

  const secondRequest = makeCheckpointIssueRequest({ requestId: "checkpoint-request-2" });
  const nonMonotonic = store.issueAndPersist(secondRequest, checkpointAuthority({
    proofId: "checkpoint-proof-2",
    checkpointId: "checkpoint-2",
    checkpointDurableEventId: "checkpoint-event-2",
    checkpointDurableSequence: 51,
    issuedAt: 99,
  }));
  assert.equal(nonMonotonic.kind, "REJECTED_NON_MONOTONIC");

  const epochRollbackRequest = makeCheckpointIssueRequest({
    requestId: "checkpoint-request-epoch-rollback",
    checkpointRunEpoch: 6,
  });
  assert.equal(store.issueAndPersist(epochRollbackRequest, checkpointAuthority({
    proofId: "checkpoint-proof-epoch-rollback",
    checkpointId: "checkpoint-epoch-rollback",
    checkpointHash: digest("checkpoint-epoch-rollback"),
    checkpointDurableEventId: "checkpoint-event-epoch-rollback",
    checkpointDurableSequence: 51,
    issuedAt: 101,
  })).kind, "REJECTED_NON_MONOTONIC");

  const duplicateCheckpointRequest = makeCheckpointIssueRequest({
    requestId: "checkpoint-request-duplicate-id",
  });
  assert.equal(store.issueAndPersist(duplicateCheckpointRequest, checkpointAuthority({
    proofId: "checkpoint-proof-duplicate-id",
    checkpointHash: digest("different-checkpoint-content"),
    checkpointDurableEventId: "checkpoint-event-duplicate-id",
    checkpointDurableSequence: 51,
    issuedAt: 101,
  })).kind, "CONFLICT");
  assert.equal(runtime.validateCheckpointIssueRequest?.({ ...request, extra: true }).ok, false);
});

test("checkpoint, resume and outcome semantic parsers enforce their deep unions and hashes", () => {
  const store = checkpointStore();
  const issued = store.issueAndPersist(makeCheckpointIssueRequest(), checkpointAuthority());
  assert.equal(issued.kind, "PERSISTED");
  assert.equal(runtime.validateDurableCheckpointProof(issued.proof).ok, true);
  const route = TASK7_MANIFEST_CONTRACT.types.ResumeRouteBinding.rows[0];
  const activationPreimage = {
    receiptId: "resume-1",
    proofHash: issued.proof.proofHash,
    runId: issued.proof.runId,
    controlKind: "RESUME",
    activationOrdinal: 0,
    predecessorRunEpoch: issued.proof.checkpointRunEpoch,
    resumedRunEpoch: issued.proof.checkpointRunEpoch + 1,
    intentRevisionId: issued.proof.intentRevisionId,
    intentRevisionSequence: issued.proof.intentRevisionSequence,
    intentRevisionHash: issued.proof.intentRevisionHash,
    cancelEpoch: issued.proof.cancelEpoch,
    predecessorControlReceiptHash: issued.proof.proofHash,
    activatedDurableEventId: "resume-event-1",
    activatedDurableSequence: issued.proof.checkpointDurableSequence + 1,
  };
  const activation = hashClosed(activationPreimage, "receiptHash");
  const envelopePreimage = {
    checkpointProof: issued.proof,
    resumeRouteBinding: route,
    orderedControlReceipts: [activation],
  };
  const envelope = hashClosed(envelopePreimage, "envelopeHash");
  assert.equal(runtime.validateVerifiedResumeEnvelope(envelope, {
    checkpointStore: store,
    currentRunEpoch: activation.resumedRunEpoch,
  }).ok, true);
  assert.equal(runtime.validateVerifiedResumeEnvelope(envelope, {
    checkpointStore: checkpointStore(),
    currentRunEpoch: activation.resumedRunEpoch,
  }).ok, false, "proof must come from the authoritative store instance");
  assert.equal(runtime.validateVerifiedResumeEnvelope({
    ...envelope,
    orderedControlReceipts: [{ ...activation, controlKind: "TAKE_OVER" }],
  }).ok, false);
  for (const mutation of [
    { ...activation, undeclaredAuthorityCredit: "forged-credit" },
    rehashClosed({ ...activation, receiptId: "" }, "receiptHash"),
    rehashClosed({ ...activation, activatedDurableEventId: "" }, "receiptHash"),
  ]) {
    const mutatedEnvelope = rehashClosed({
      ...envelope,
      orderedControlReceipts: [mutation],
    }, "envelopeHash");
    assert.equal(runtime.validateVerifiedResumeEnvelope(mutatedEnvelope, {
      checkpointStore: store,
      currentRunEpoch: activation.resumedRunEpoch,
    }).ok, false, `control mutation ${JSON.stringify(mutation)}`);
  }

  const canonicalVersionTruth = {
    commitId: "commit-1",
    versionId: "version-1",
    persistenceReceiptId: "persistence-1",
    contentHash: digest("content"),
  };
  const payload = {
    kind: "DESIGN_COMMIT",
    resultVersionId: "version-1",
    commitId: "commit-1",
    transactionId: "transaction-1",
    persistenceReceiptId: "persistence-1",
  };
  const outcomePreimage = {
    outcomeId: "outcome-1",
    runId: "run-1",
    attemptId: "attempt-1",
    code: "COMMITTED",
    canonicalVersionTruth,
    derivedCanonicalVersionChanged: true,
    resultIds: ["result-1"],
    candidateIds: ["candidate-1"],
    conflictIds: [],
    diagnosticIds: [],
    humanReviewRequirementIds: [],
    recoveryOptions: [],
    auditEventIds: ["audit-1"],
    payload,
    emittedAt: 100,
  };
  const outcome = hashClosed(outcomePreimage, "outcomeHash");
  assert.equal(runtime.validateRunOutcome(outcome).ok, true);
  const mismatchedCommitPayload = rehashClosed({
    ...outcome,
    payload: { ...payload, commitId: "commit-other" },
  }, "outcomeHash");
  assert.equal(runtime.validateRunOutcome(mismatchedCommitPayload).ok, false,
    "COMMITTED payload identity must equal canonical CHANGED truth");
  assert.equal(runtime.validateRunOutcome({
    ...outcome,
    derivedCanonicalVersionChanged: false,
  }).ok, false);
  assert.equal(runtime.validateRunOutcome({
    ...outcome,
    payload: { ...payload, unknown: true },
  }).ok, false);
});

test("semantic truth, DecisionResult and RunOutcome validators enforce status/resource consistency", () => {
  const changedTruth = {
    commitId: "commit-1",
    versionId: "version-1",
    persistenceReceiptId: "persistence-1",
    contentHash: digest("canonical-content"),
  };
  const lookupTruth = {
    kind: "LOOKUP",
    authoritativeLookupReceiptId: "lookup-1",
    checkedAt: 100,
  };
  const notStartedTruth = {
    kind: "NOT_STARTED",
    authoritativeNotStartedReceiptId: "not-started-1",
    phase: "PRE_CANONICAL_COMMIT",
    knownCommitState: "NOT_STARTED",
    checkedAt: 100,
  };
  const unknownTruth = {
    reconciliationReceiptIds: ["reconciliation-1"],
    lastCheckedAt: 100,
  };
  for (const truth of [changedTruth, lookupTruth, notStartedTruth, unknownTruth]) {
    assert.equal(runtime.validateCanonicalVersionTruth(truth).ok, true, JSON.stringify(truth));
  }
  assert.equal(runtime.validateCanonicalVersionTruth({
    ...notStartedTruth,
    phase: "POST_CANONICAL_COMMIT",
  }).ok, false);

  const contract = runtime.TASK7_RUNTIME_CONTRACTS.DecisionResult;
  const committedFields = contract.fieldSets.find((fields) =>
    fields.includes("commitId") && fields.includes("resultVersionId"));
  const committedDraft = Object.fromEntries(committedFields.map((field) => [
    field,
    sampleFor(contract.shape[field], field, contract),
  ]));
  Object.assign(committedDraft, {
    status: "COMMITTED",
    transactionId: "transaction-1",
    commitId: changedTruth.commitId,
    resultVersionId: changedTruth.versionId,
    canonicalVersionTruth: changedTruth,
  });
  const committed = rehashClosed(committedDraft, "resultHash");
  assert.equal(runtime.validateDecisionResult(committed).ok, true);
  const falseCommitted = rehashClosed({
    ...committed,
    canonicalVersionTruth: lookupTruth,
  }, "resultHash");
  assert.equal(runtime.validateDecisionResult(falseCommitted).ok, false,
    "COMMITTED cannot carry UNCHANGED truth");

  const nonDesignPayload = {
    kind: "NON_DESIGN_RESOURCE_COMMIT",
    resourceTruthRef: "resource-truth-1",
    authoritativeLookupReceiptId: "lookup-1",
  };
  const falseNonDesignOutcome = hashClosed({
    outcomeId: "outcome-non-design",
    runId: "run-1",
    attemptId: "attempt-1",
    code: "COMMITTED",
    canonicalVersionTruth: changedTruth,
    derivedCanonicalVersionChanged: true,
    resultIds: ["result-1"],
    candidateIds: [],
    conflictIds: [],
    diagnosticIds: [],
    humanReviewRequirementIds: [],
    recoveryOptions: [],
    auditEventIds: ["audit-1"],
    payload: nonDesignPayload,
    emittedAt: 100,
  }, "outcomeHash");
  assert.equal(runtime.validateRunOutcome(falseNonDesignOutcome).ok, false,
    "non-design resource commit cannot claim changed design truth");
});

test("BRIDGE_PARTIAL exhaustively binds the closed Task6 projection, resource and canonical truth", () => {
  const cases = [
    ["RB", "COMPENSATED_PARTIAL:NO_LOCAL_COMMIT_EFFECTS_COMMITTED", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
    ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
    ["RB", "COMPENSATED_PARTIAL:AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", "CHANGED_FROM_LOCAL_COMMIT_RECEIPT"],
    ["BRF", "PARTIAL:PRE_CODE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
    ["BRF", "PARTIAL:POST_CODE_COMMIT", "UNCHANGED_FROM_DESIGN_LOOKUP"],
    ["BRR", "PARTIAL:PRE_C_COMMIT", "UNCHANGED_FROM_PRE_CANONICAL_NOT_STARTED"],
    ["BRR", "PARTIAL:POST_C_COMMIT", "CHANGED_FROM_C_COMMIT_RECEIPT"],
  ];
  const truthFor = (rule) => rule.startsWith("CHANGED_FROM")
    ? {
        commitId: "commit-1", versionId: "version-1",
        persistenceReceiptId: "canonical-persistence-1", contentHash: digest("bridge-content"),
      }
    : rule.includes("PRE_CANONICAL_NOT_STARTED")
      ? {
          kind: "NOT_STARTED", authoritativeNotStartedReceiptId: "not-started-1",
          phase: "PRE_CANONICAL_COMMIT", knownCommitState: "NOT_STARTED", checkedAt: 100,
        }
      : { kind: "LOOKUP", authoritativeLookupReceiptId: "design-lookup-1", checkedAt: 100 };

  for (const [machine, projectionCase, canonicalTruthRule] of cases) {
    const [resultType, phase] = projectionCase.split(":");
    const projection = hashClosed({
      projectionId: `projection-${machine}-${phase}`,
      machine,
      resultType,
      resultReceiptId: `result-receipt-${machine}-${phase}`,
      resultHash: digest(`result-${machine}-${phase}`),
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
    const outcome = hashClosed({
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
      bridgeResourceTruthVerifier: (candidateProjection, candidateResourceTruth) =>
        candidateProjection.projectionHash === projection.projectionHash &&
        JSON.stringify(candidateResourceTruth) === JSON.stringify(authoritativeResourceTruth),
      authoritativeResourceTruth,
    };
    assert.equal(runtime.validateMOwnedRunOutcomeProjection?.(projection).ok, true, projectionCase);
    assert.equal(runtime.validateRunOutcome(outcome, context).ok, true, projectionCase);

    for (const mutation of [
      { payload: { ...payload, phase: `${phase}_FORGED` } },
      { payload: { ...payload, causeCode: "FORGED" } },
      { payload: { ...payload, resourceTruthRef: "resource-truth-forged" } },
      { payload: { ...payload, resourceIds: ["resource-forged"] } },
      canonicalTruthRule.includes("PRE_CANONICAL_NOT_STARTED")
        ? {
            canonicalVersionTruth: {
              commitId: "commit-forged", versionId: "version-forged",
              persistenceReceiptId: "receipt-forged", contentHash: digest("forged"),
            },
            derivedCanonicalVersionChanged: true,
          }
        : { canonicalVersionTruth: { ...canonicalVersionTruth, checkedAt: 101 } },
    ]) {
      assert.equal(runtime.validateRunOutcome(rehashClosed({ ...outcome, ...mutation }, "outcomeHash"), context).ok,
        false, `${projectionCase}:${JSON.stringify(mutation)}`);
    }
  }
});

test("CCommitDominanceProof semantically binds typed receipts, approval, transaction, permit and nonce", async () => {
  const approval = makeApprovalBinding();
  const transaction = makeCommitTransaction(approval, {
    dependencySnapshotHash: approval.dependencySnapshotHash,
    readSetHash: approval.readSetHash,
  });
  const receipts = makeDominatorReceipts();
  const receiptSet = hashClosed({
    kind: "FRESH_ATTEMPT",
    runId: "run-1",
    currentRunEpoch: 7,
    dominanceEpoch: 3,
    currentAttemptId: "attempt-1",
    dominanceFenceHash: digest("dominance-fence"),
    attemptRootHash: digest("attempt-root"),
    orderedNodeReceipts: receipts,
  }, "receiptSetHash");
  const acquisition = receipts.at(-1);
  const permit = makePermit(transaction, {
    permitAcquiredEventId: acquisition.completedDurableEventId,
    permitAcquiredSequence: acquisition.completedDurableSequence,
  });
  const current = canonicalCurrent(permit, approval);
  const nonceReservationStore = new runtime.InMemoryNonceReservationStore();
  const transition = await nonceReservationStore.authorizeCanonicalWrite({ permit, current });
  assert.equal(transition.kind, "CONSUMED");
  const proof = hashClosed({
    proofId: "dominance-proof-1",
    kind: "FRESH",
    runId: receiptSet.runId,
    currentRunEpoch: receiptSet.currentRunEpoch,
    dominanceEpoch: receiptSet.dominanceEpoch,
    currentAttemptId: receiptSet.currentAttemptId,
    dominanceFenceHash: receiptSet.dominanceFenceHash,
    verifiedExecutionReceiptSetHash: receiptSet.receiptSetHash,
    orderedDominatorReceipts: receipts,
    approvalBindingId: approval.approvalBindingId,
    approvalBindingHash: approval.bindingHash,
    transactionId: transaction.transactionId,
    transactionHash: transaction.transactionHash,
    permitId: permit.permitId,
    permitHash: permit.permitHash,
  }, "proofHash");
  const context = {
    now: 100,
    verifiedExecutionReceiptSet: receiptSet,
    approvalBinding: approval,
    commitTransaction: transaction,
    commitPermit: permit,
    canonicalWriteCurrent: current,
    nonceReservationStore,
    nonceConsumptionReceipt: transition.receipt,
    approvalAuthorityVerifier: (candidate) => candidate.bindingHash === approval.bindingHash,
    authorisationReceiptVerifier: (receiptId, verifierContext) =>
      receiptId === "authorisation-receipt-1" &&
      verifierContext.transaction.transactionHash === transaction.transactionHash,
  };
  assert.equal(runtime.validateTask7RuntimeContract("CCommitDominanceProof", proof, context).ok, true);

  const splicedReceipts = structuredClone(receipts);
  splicedReceipts[5] = rehashClosed({
    ...splicedReceipts[5],
    successEdgeId: "alg2_e_forged_success",
  }, "receiptHash");
  const splicedSet = rehashClosed({ ...receiptSet, orderedNodeReceipts: splicedReceipts }, "receiptSetHash");
  const splicedProof = rehashClosed({
    ...proof,
    verifiedExecutionReceiptSetHash: splicedSet.receiptSetHash,
    orderedDominatorReceipts: splicedReceipts,
  }, "proofHash");
  assert.equal(runtime.validateTask7RuntimeContract("CCommitDominanceProof", splicedProof, {
    ...context,
    verifiedExecutionReceiptSet: splicedSet,
  }).ok, false, "rehashing cannot fabricate success-edge dominator credit");
});

test("run-acceptance presence paints every <=1s despite unresolved persistence and tool latency", () => {
  const scheduled = [];
  const painted = [];
  const persisted = [];
  let now = 0;
  const unresolvedPersistence = new Promise(() => {});
  const unresolvedToolCall = new Promise(() => {});
  const scheduler = runtime.createPresenceScheduler({
    intervalMs: 1000,
    maxBufferedTicks: 1,
    now: () => now,
    schedule: (callback, delayMs) => scheduled.push({ callback, dueAt: now + delayMs }),
    paint: (tick) => painted.push(tick),
    persist: (tick) => {
      persisted.push(tick);
      void unresolvedToolCall;
      return unresolvedPersistence;
    },
  });
  scheduler.startAtRunAcceptance();
  assert.equal(scheduled[0].dueAt, 1000);
  for (const expectedNow of [1000, 2000, 3000]) {
    now = expectedNow;
    scheduled.shift().callback();
    assert.equal(scheduled[0].dueAt, expectedNow + 1000,
      "next paint cadence is armed before persistence settles");
  }
  assert.deepEqual(painted.map(({ sequence }) => sequence), [0, 1, 2]);
  assert.equal(persisted.length, 1, "one unresolved persistence plus one coalesced slot is bounded");
  assert.ok(painted.every(({ durable }) => durable === false));
  scheduler.stop();
});

test("presence isolates synchronous paint and persist throws and keeps scheduling", () => {
  const scheduled = [];
  const painted = [];
  const persisted = [];
  let now = 0;
  const scheduler = runtime.createPresenceScheduler({
    intervalMs: 500,
    maxBufferedTicks: 1,
    now: () => now,
    schedule: (callback, delayMs) => scheduled.push({ callback, dueAt: now + delayMs }),
    paint: (tick) => {
      painted.push(tick.sequence);
      if (tick.sequence < 2) throw new Error("paint failed");
    },
    persist: (tick) => {
      persisted.push(tick.sequence);
      if (tick.sequence < 2) throw new Error("persist failed");
    },
  });
  scheduler.startAtRunAcceptance();
  for (const expectedNow of [500, 1000, 1500]) {
    now = expectedNow;
    assert.doesNotThrow(() => scheduled.shift().callback());
  }
  assert.deepEqual(painted, [0, 1, 2]);
  assert.deepEqual(persisted, [0, 1, 2]);
  assert.equal(scheduled[0].dueAt, 2000);
  assert.throws(() => runtime.createPresenceScheduler({
    intervalMs: 1001,
    maxBufferedTicks: 1,
    now: () => 0,
    schedule: () => {},
    paint: () => {},
    persist: () => {},
  }), /1000/);
  scheduler.stop();
});

test("presence persistence keeps at most one latest coalesced tick", async () => {
  const scheduled = [];
  const persisted = [];
  const resolvers = [];
  let now = 0;
  const scheduler = runtime.createPresenceScheduler({
    intervalMs: 1000,
    maxBufferedTicks: 1,
    now: () => now,
    schedule: (callback, delayMs) => scheduled.push({ callback, dueAt: now + delayMs }),
    paint: () => {},
    persist: (tick) => {
      persisted.push(tick.sequence);
      return new Promise((resolve) => resolvers.push(resolve));
    },
  });
  scheduler.startAtRunAcceptance();
  for (const expectedNow of [1000, 2000, 3000]) {
    now = expectedNow;
    scheduled.shift().callback();
  }
  assert.deepEqual(persisted, [0]);
  resolvers.shift()();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(persisted, [0, 2], "latest tick replaces older buffered persistence");
  now = 4000;
  scheduled.shift().callback();
  assert.deepEqual(persisted, [0, 2], "second unresolved persistence remains bounded");
  scheduler.stop();
});
