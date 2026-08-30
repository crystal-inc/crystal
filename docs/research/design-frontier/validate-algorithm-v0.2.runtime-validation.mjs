import { auditTask6HydrationTypesWithTypeScript } from "./validate-algorithm-v0.2.compiler-audit.mjs";
import { deepFreezeTask6Oracle, issue } from "./validate-algorithm-v0.2.core.mjs";
import { classifyTask6ExactWitness } from "./validate-algorithm-v0.2.mutation-support.mjs";
import { TASK6_MUTATION_SEMANTIC_ORACLE } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import { createHash } from "node:crypto";

export const TASK6_COMPILER_MUTATION_CODES = Object.freeze({
  4: "TASK6_MUTATION_004_NON_OUTBOX_DIRECT_RB_BRF_BRR_INGRESS_OR",
  17: "TASK6_MUTATION_017_REMOVAL_OF_MEMORY_SCHEMA_TENANT_PROJECT_TIMESTAMPS_POLICY",
  27: "TASK6_MUTATION_027_RB_BRR_C_REQUEST_MISSING_RENAMING_ADDING_ANY",
  67: "TASK6_MUTATION_067_A_TYPESCRIPT_CODE_FENCE_WITH_NONZERO_BRACE_BALANCE",
  69: "TASK6_MUTATION_069_MISSING_RENAMED_DELIVERYINPUT_MEMORYENVELOPE_INPUT_OR_SAGAENVELOPE_INPUT",
  86: "TASK6_MUTATION_086_RESTORECONTINUATION_REGRESSED_TO_A_STRING_TARGET_GENERIC_COMMAND",
  102: "TASK6_MUTATION_102_CANONICAL_EFFECT_IDENTITY_OMITTING_REORDERING_TENANTID_PROJECTID_OR",
  109: "TASK6_MUTATION_109_RESUME_STEER_RECONNECT_REAUTHORIZE_CANCEL_DELIVERY_TIMEOUT_ACCEPTED",
  110: "TASK6_MUTATION_110_AN_RB_BRF_BRR_HUMAN_C_PREVIEW_WAIT",
  115: "TASK6_MUTATION_115_TASK_6_LOCALLY_REDECLARING_WRAPPING_NARROWING_THE_TASK",
  117: "TASK6_MUTATION_117_RESUME_TOKEN_CONTROL_REQUEST_RESTORE_CONTINUATION_MISSING_ANY",
  131: "TASK6_MUTATION_131_A_PENDING_ENVELOPE_PROOF_REQUIRING_A_FUTURE_CONCRETE",
  162: "TASK6_MUTATION_162_RESTORECONTINUATION_ACCEPTING_HUMAN_CHECKPOINT_PENDING_PROOF_FIELDS_ON",
  230: "TASK6_MUTATION_230_AN_RB_START_REPLAY_RETAINING_A_UNION_VALUED",
  239: "TASK6_DISTRIBUTED_START_TYPE_AUDIT_MISMATCH",
  240: "TASK6_HYDRATION_SOURCE_TYPE_AUDIT_MISMATCH",
  241: "TASK6_GOVERNANCE_DISTRIBUTION_TYPE_AUDIT_MISMATCH",
  242: "TASK6_CAPABILITY_PREIMAGE_RUNTIME_MISMATCH",
  243: "TASK6_HYDRATION_NONVACUITY_RUNTIME_MISMATCH",
  244: "TASK6_COMPILER_API_AUDIT_MISMATCH",
  245: "TASK6_CANONICAL_BINDING_RUNTIME_FIXTURE_MISMATCH",
});

export const TASK6_CAPABILITY_CORE_PREIMAGE_ORACLE = Object.freeze([
  "capabilitySchemaVersion",
  "capabilityId",
  "machine",
  "command",
  "projectionKey",
  "eligibilityRow",
  "ingress",
  "target",
  "deliveredInput",
  "restoreAction",
  "restoreTarget",
  "actionSchemaHash",
  "eligibilityPredicateSeedHash",
  "currentRecoveryGeneration",
  "nextRecoveryGeneration",
  "maxRecoveryGeneration",
  "originalRecoveryDeadlineAt",
  "recoveryPreconditionSeedHash",
  "requiredAuthority",
]);

export const TASK6_CANONICAL_BINDING_RUNTIME_FIXTURES = deepFreezeTask6Oracle([
  ["BRR_POST_C_DIFFERENT_CONCRETE_BINDINGS", "binding-a", "binding-b", "binding-a", "binding-a", "REJECT_CANONICAL_BINDING_MISMATCH"],
  ["BRF_DOMAIN_RECOVERY_NON_NULL", "binding-a", null, null, null, "REJECT_FORBIDDEN_CANONICAL_BINDING"],
  ["BRR_PRE_C_NON_NULL", "binding-a", null, null, null, "REJECT_FORBIDDEN_CANONICAL_BINDING"],
  ["BRR_POST_C_NULL", null, null, null, null, "REJECT_REQUIRED_CANONICAL_BINDING"],
  ["BRR_MAPPING_ACK_NULL", null, null, null, null, "REJECT_REQUIRED_CANONICAL_BINDING"],
]);

export const TASK6_FAITHFUL_RUNTIME_FIXTURES = deepFreezeTask6Oracle({
  5: {
    positive: { originalEffectKeyHash: "effect-key-a", currentEffectKeyHash: "effect-key-a" },
    attack: { originalEffectKeyHash: "effect-key-a", currentEffectKeyHash: "effect-key-b" },
  },
  6: {
    positive: { effectKeyHash: "effect-key-a", originalPayloadHash: "payload-a", currentPayloadHash: "payload-a" },
    attack: { effectKeyHash: "effect-key-a", originalPayloadHash: "payload-a", currentPayloadHash: "payload-b" },
  },
  7: {
    positive: { leaseExpiresAt: 10, reclaimAt: 11, previousLeaseEpoch: 1, nextLeaseEpoch: 2, previousDeliveryEpoch: 1, nextDeliveryEpoch: 2 },
    attack: { leaseExpiresAt: 10, reclaimAt: 9, previousLeaseEpoch: 1, nextLeaseEpoch: 1, previousDeliveryEpoch: 1, nextDeliveryEpoch: 1 },
  },
  11: {
    positive: { exhaustedGeneration: 2, nextGeneration: 3, resetBudget: false, reentersExhaustedGeneration: false },
    attack: { exhaustedGeneration: 2, nextGeneration: 2, resetBudget: true, reentersExhaustedGeneration: true },
  },
  12: {
    positive: { originalPayloadHash: "payload-a", currentPayloadHash: "payload-a", supersedesOutboxId: null },
    attack: { originalPayloadHash: "payload-a", currentPayloadHash: "payload-b", supersedesOutboxId: null },
  },
  30: {
    positive: { phase: "POST_CANONICAL_COMMIT", canonicalCommitId: "commit-a", canonicalVersionId: "version-a", canonicalCommitReceiptId: "receipt-a", canonicalCommitHash: "hash-a" },
    attack: { phase: "POST_CANONICAL_COMMIT", canonicalCommitId: "commit-a", canonicalVersionId: "version-a", canonicalCommitReceiptId: null, canonicalCommitHash: "hash-a" },
  },
  44: {
    positive: { resultKind: "PARTIAL", codeRevision: "revision-a", codeCommitReceiptId: "receipt-a", compensatedResources: ["code-a"], compensationReceiptIds: ["compensation-a"] },
    attack: { resultKind: "SUCCEEDED", codeRevision: "revision-a", codeCommitReceiptId: "receipt-a", compensatedResources: [], compensationReceiptIds: [] },
  },
  54: {
    positive: { rawPairs: [["EXHAUSTED_REJECT", "alg2_mm_rejection_prepare"], ["EXHAUSTED_EXPIRE", "alg2_mm_expiry_prepare"]], observedPairs: [["EXHAUSTED_REJECT", "alg2_mm_rejection_prepare"], ["EXHAUSTED_EXPIRE", "alg2_mm_expiry_prepare"]] },
    attack: { rawPairs: [["EXHAUSTED_REJECT", "alg2_mm_rejection_prepare"], ["EXHAUSTED_EXPIRE", "alg2_mm_expiry_prepare"]], observedPairs: [["EXHAUSTED_EXPIRE", "alg2_mm_expiry_prepare"], ["EXHAUSTED_REJECT", "alg2_mm_rejection_prepare"]] },
  },
  70: {
    positive: { tenantId: "tenant-a", oldPayloadHash: "payload-a", newPayloadHash: "payload-a", oldEffectKeyHash: "key-a", newEffectKeyHash: "key-a", supersedesOutboxId: null },
    attack: { tenantId: "tenant-a", oldPayloadHash: "payload-a", newPayloadHash: "payload-b", oldEffectKeyHash: "key-a", newEffectKeyHash: "key-a", supersedesOutboxId: null },
  },
  78: {
    positive: { resultKind: "PARTIAL", hasRemainder: true, remainderIds: ["component-a"], detachedIds: ["component-a"] },
    attack: { resultKind: "SUCCEEDED", hasRemainder: true, remainderIds: ["component-a"], detachedIds: ["component-a"] },
  },
  104: {
    positive: { type: "COMPENSATED_PARTIAL", compensationPhase: "AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", canonicalCommitTruth: { phase: "POST_CANONICAL_COMMIT", canonicalCommitId: "c", canonicalVersionId: "v", canonicalCommitReceiptId: "r", canonicalCommitHash: "h" }, compensationReceiptIds: ["cr"], compensatedEffectIds: ["e"] },
    attack: { type: "COMPENSATED_PARTIAL", compensationPhase: "AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED", canonicalCommitTruth: { phase: "POST_CANONICAL_COMMIT", canonicalCommitId: "c", canonicalVersionId: "v", canonicalCommitHash: "h" }, compensationReceiptIds: ["cr"], compensatedEffectIds: ["e"] },
  },
  105: {
    positive: { machine: "BRF", type: "PARTIAL", partialPhase: "POST_CODE_COMMIT", phaseIndex: 2, permitReceiptId: "p", codeRevision: "rev", codeCommitReceiptId: "ccr" },
    attack: { machine: "BRF", type: "PARTIAL", partialPhase: "POST_CODE_COMMIT", phaseIndex: 2, permitReceiptId: "p", codeCommitReceiptId: "ccr" },
  },
  106: {
    positive: { machine: "BRR", type: "PARTIAL", partialPhase: "POST_C_COMMIT", phaseIndex: 2, canonicalCommitId: "c", canonicalVersionId: "v", canonicalCommitReceiptId: "r", canonicalCommitHash: "h", designCommitId: "c", designVersionId: "v", designCommitReceiptId: "r", designCommitHash: "h" },
    attack: { machine: "BRR", type: "PARTIAL", partialPhase: "POST_C_COMMIT", phaseIndex: 2, canonicalCommitId: "c", canonicalCommitReceiptId: "r", canonicalCommitHash: "h", designCommitId: "c", designVersionId: "v", designCommitReceiptId: "r", designCommitHash: "h" },
  },
  112: {
    positive: { machine: "BRF", type: "INDETERMINATE", indeterminatePhase: "PRE_CODE_COMMIT", phaseIndex: 0, codeRevision: null, codeCommitReceiptId: null },
    attack: { machine: "BRF", type: "INDETERMINATE", indeterminatePhase: "PRE_CODE_COMMIT", phaseIndex: 0, codeRevision: "rev", codeCommitReceiptId: "ccr" },
  },
  113: {
    positive: { machine: "BRF", type: "CANCELLED", phaseIndex: 0, codeState: "NOT_STARTED", codeRevision: null, codeCommitReceiptId: null },
    attack: { machine: "BRF", type: "CANCELLED", phaseIndex: 2, codeState: "COMMITTED", codeRevision: "rev", codeCommitReceiptId: "ccr" },
  },
  114: {
    positive: { phase: "PRE_CANONICAL_COMMIT", canonicalCommitId: null, canonicalVersionId: null, canonicalCommitReceiptId: null, canonicalCommitHash: null },
    attack: { phase: "PRE_CANONICAL_COMMIT", canonicalCommitId: "c", canonicalVersionId: null, canonicalCommitReceiptId: null, canonicalCommitHash: null },
  },
  116: {
    positive: { resultReceiptId: "rr", resultHash: "rh", domainPhaseHash: "ph", deliverySettlement: { state: "ACK_PENDING", resultReceiptId: "rr", resultHash: "rh" }, after: { resultReceiptId: "rr", resultHash: "rh", domainPhaseHash: "ph", deliverySettlement: { state: "ACKED", resultReceiptId: "rr", resultHash: "rh" } } },
    attack: { resultReceiptId: "rr", resultHash: "rh", domainPhaseHash: "ph", deliverySettlement: { state: "ACK_PENDING", resultReceiptId: "rr", resultHash: "rh" }, after: { resultReceiptId: "rr", resultHash: "rh2", domainPhaseHash: "ph2", deliverySettlement: { state: "ACKED", resultReceiptId: "rr", resultHash: "rh2" } } },
  },
  118: {
    positive: { effect: { tenantId: "t", projectId: "p", scope: ["m1"], scopeHash: "sh", operation: "REPAIR", mappingIds: ["m1"] }, receipt: { tenantId: "t", projectId: "p", scopeHash: "sh", operation: "REPAIR", mappingIds: ["m1"] } },
    attack: { effect: { tenantId: "t", projectId: "p", scope: ["m1"], scopeHash: "sh", operation: "REPAIR", mappingIds: ["m1"] }, receipt: { tenantId: "t", projectId: "other", scopeHash: "other", operation: "REPAIR", mappingIds: ["m2"] } },
  },
  132: {
    positive: { pendingResultReceiptId: "pending-r", pendingResultHash: "pending-h", decisionCheckpointReceiptId: "checkpoint-r", decisionCheckpointHash: "checkpoint-h", pendingDeliveryAckReceiptId: "ack-r", controlContextHash: "context-h", proofState: "VERIFIED_ACKED_CURRENT" },
    attack: { pendingResultReceiptId: "pending-r", pendingResultHash: "pending-h", decisionCheckpointReceiptId: "checkpoint-r", decisionCheckpointHash: "checkpoint-h", pendingDeliveryAckReceiptId: null, controlContextHash: "context-h", proofState: "VERIFIED_ACKED_CURRENT" },
  },
  134: {
    positive: { domainResultReceiptId: "result-r", domainResultHash: "result-h", outerResourceStates: null, resultHashIncludesSettlement: false, settlementRevision: 1 },
    attack: { domainResultReceiptId: "result-r", domainResultHash: "result-h", outerResourceStates: ["fabricated"], resultHashIncludesSettlement: true, settlementRevision: 2 },
  },
  142: {
    positive: { top: { id: "c1", version: "v1", receipt: "r1", hash: "h1" }, nested: { id: "c1", version: "v1", receipt: "r1", hash: "h1" }, canonicalBindingHash: "bind-c1-v1-r1-h1" },
    attack: { top: { id: "c1", version: "v1", receipt: "r1", hash: "h1" }, nested: { id: "c1", version: "v2", receipt: "r1", hash: "h1" }, canonicalBindingHash: "bind-c1-v1-r1-h1" },
  },
  150: {
    positive: { kind: "AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", compensationReceiptIds: [], compensatedEffectIds: [], residualEffectIds: ["e1"], blockerReceiptIds: ["b1"] },
    attack: { kind: "AFTER_LOCAL_COMMIT_RESIDUAL_ONLY", compensationReceiptIds: ["fabricated"], compensatedEffectIds: [], residualEffectIds: ["e1"], blockerReceiptIds: ["b1"] },
  },
  156: {
    positive: { canonicalCommitTruth: { canonicalCommitId: "c1", canonicalVersionId: "v1", canonicalCommitReceiptId: "r1", canonicalCommitHash: "h1" }, outerCanonicalCommitId: null },
    attack: { canonicalCommitTruth: { canonicalCommitId: "c1", canonicalVersionId: "v1", canonicalCommitReceiptId: "r1", canonicalCommitHash: "h1" }, outerCanonicalCommitId: "c2" },
  },
  158: {
    positive: { topReceiptId: "r1", nestedReceiptId: "r1", topHash: "h1", nestedHash: "h1" },
    attack: { topReceiptId: "r1", nestedReceiptId: "r2", topHash: "h1", nestedHash: "h1" },
  },
  164: {
    positive: { originalDomainPayloadHash: "domain-h", replayDomainPayloadHash: "domain-h", originalEffectKeyHash: "key-h", replayEffectKeyHash: "key-h", originalDeliveryEnvelopeHash: "env-1", replayDeliveryEnvelopeHash: "env-2", sameKeyRetryEnvelopeHash: "env-2" },
    attack: { originalDomainPayloadHash: "domain-h", replayDomainPayloadHash: "env-2", originalEffectKeyHash: "key-h", replayEffectKeyHash: "key-2", originalDeliveryEnvelopeHash: "env-1", replayDeliveryEnvelopeHash: "env-2", sameKeyRetryEnvelopeHash: "env-3" },
  },
  176: {
    positive: { prepareOwnsReceipt: false, writerCurrentLease: true, atomicReceipts: ["preparation-r", "integrity-r", "dlq-r", "frozen-result-r"] },
    attack: { prepareOwnsReceipt: true, writerCurrentLease: true, atomicReceipts: ["integrity-r", "dlq-r", "frozen-result-r"] },
  },
  179: {
    positive: { startDomainPayloadHash: "domain-h", outerDomainPayloadHash: "domain-h", effectIdentityDomainPayloadHash: "domain-h", effectKeyHash: "key(domain-h)", replayDomainPayloadHash: "domain-h", replayEffectKeyHash: "key(domain-h)", sameKeyRetryEnvelopeHash: "env-1" },
    attack: { startDomainPayloadHash: "domain-h", outerDomainPayloadHash: "domain-h", effectIdentityDomainPayloadHash: "domain-h+transport", effectKeyHash: "key(domain-h+transport)", replayDomainPayloadHash: "domain-h+replay", replayEffectKeyHash: "key(domain-h+replay)", sameKeyRetryEnvelopeHash: "env-2" },
  },
  186: {
    positive: { guard: "HASH_MISMATCH", canonical: { id: "c1", version: "v1", receipt: "cr1", hash: "ch1" }, canonicalBindingHash: "bind-c1-v1-cr1-ch1", integrityReceiptCanonicalBindingHash: "bind-c1-v1-cr1-ch1", target: "alg2_brr_attach_orphan_commit_partial_truth" },
    attack: { guard: "HASH_MISMATCH", canonical: { id: "c1", version: null, receipt: "cr1", hash: "ch1" }, canonicalBindingHash: "bind-c1-v1-cr1-ch1", integrityReceiptCanonicalBindingHash: "bind-other", target: "alg2_brr_status_partial" },
  },
  195: {
    positive: { action: "ACCEPT_RESIDUAL", target: "alg2_rb_postcommit_residual_resolution_lease_fence", serverResolutionReceiptId: "resolution-r", residualIds: ["e1"], blockerReceiptIds: ["b1"], outcome: "COMPENSATED_PARTIAL" },
    attack: { action: "ACCEPT_RESIDUAL", target: "alg2_rb_compensation_authorize", serverResolutionReceiptId: null, residualIds: ["e1"], blockerReceiptIds: [], outcome: "COMPENSATED_PARTIAL" },
  },
  200: {
    positive: { priorDomainResultReceiptId: "prior-r", currentAdminResultReceiptId: "admin-result-r", currentAdminSettlementReceiptId: "admin-settle-r", currentAdminAckReceiptId: "admin-ack-r", currentAdminDeadLetterReceiptId: null },
    attack: { priorDomainResultReceiptId: "prior-r", currentAdminResultReceiptId: "prior-r", currentAdminSettlementReceiptId: null, currentAdminAckReceiptId: "admin-ack-r", currentAdminDeadLetterReceiptId: "prior-integrity-r" },
  },
  201: {
    positive: { intentOwnsHydratedReceipts: false, frozenResultHydrated: true, generationCas: true, inheritedMax: 3, inheritedDeadline: 100, requestedGeneration: 2, lastAcceptedGeneration: 1, newEffectKeyHash: "new-key", priorEffectKeyHash: "prior-key", issuanceEqualsDeliveredCommand: true, currentResultReceiptId: "current-r", priorResultReceiptId: "prior-r" },
    attack: { intentOwnsHydratedReceipts: true, frozenResultHydrated: false, generationCas: false, inheritedMax: 99, inheritedDeadline: 1000, requestedGeneration: 1, lastAcceptedGeneration: 1, newEffectKeyHash: "prior-key", priorEffectKeyHash: "prior-key", issuanceEqualsDeliveredCommand: false, currentResultReceiptId: "prior-r", priorResultReceiptId: "prior-r" },
  },
  204: {
    positive: { command: "ACCEPT_PARTIAL", callerResolutionReceiptId: null, serverResolutionReceiptId: "server-r", currentLease: true, priorResourceHashBefore: "resource-h", priorResourceHashAfter: "resource-h", priorCanonicalHashBefore: "canonical-h", priorCanonicalHashAfter: "canonical-h", outcome: "PARTIAL", recovery: [] },
    attack: { command: "ACCEPT_PARTIAL", callerResolutionReceiptId: "caller-r", serverResolutionReceiptId: null, currentLease: false, priorResourceHashBefore: "resource-h", priorResourceHashAfter: "mutated", priorCanonicalHashBefore: "canonical-h", priorCanonicalHashAfter: "mutated", outcome: "SUCCEEDED", recovery: ["still-open"] },
  },
  208: {
    positive: { lastAcceptedGeneration: 1, requestedGeneration: 2, immutableMax: 3, now: 50, inheritedDeadline: 100, issuanceCountForGeneration: 1, lineageKeys: ["prior-key"], newKey: "new-key", atomicIssuanceAndCommand: true, currentEffectIdentityFields: 8, currentEnvelopeComplete: true },
    attack: { lastAcceptedGeneration: 1, requestedGeneration: 3, immutableMax: 3, now: 101, inheritedDeadline: 100, issuanceCountForGeneration: 2, lineageKeys: ["prior-key"], newKey: "prior-key", atomicIssuanceAndCommand: false, currentEffectIdentityFields: 7, currentEnvelopeComplete: false },
  },
  218: {
    positive: { recordStatus: "CONFIRMED", promotionAuthorityReceiptId: "promotion-r", ownerAuthorityRef: "owner-a", evidenceIds: ["e1"], sourceIds: ["s1"], hashes: ["h1"], lineages: ["l1"], aggregateReceiptHash: "agg(e1,s1,h1,l1)" },
    attack: { recordStatus: "CONFIRMED", promotionAuthorityReceiptId: null, ownerAuthorityRef: "owner-a", evidenceIds: ["e1"], sourceIds: [], hashes: ["h1"], lineages: ["l1", "l2"], aggregateReceiptHash: "fabricated" },
  },
  222: {
    positive: { transportBefore: "RB_INITIAL", transportReplay: "RB_REPLAY", domainOperationBefore: "RB_ROLLBACK", domainOperationReplay: "RB_ROLLBACK", effectIdentityBefore: ["ROLLBACK", "t", "p", "RB_ROLLBACK", "e", "eh", "ph", "0.2"], effectIdentityReplay: ["ROLLBACK", "t", "p", "RB_ROLLBACK", "e", "eh", "ph", "0.2"], effectKeyBefore: "k", effectKeyReplay: "k", payloadHashBefore: "ph", payloadHashReplay: "ph" },
    attack: { transportBefore: "RB_INITIAL", transportReplay: "RB_REPLAY", domainOperationBefore: "RB_ROLLBACK", domainOperationReplay: "RB_REPLAY", effectIdentityBefore: ["ROLLBACK", "t", "p", "RB_ROLLBACK", "e", "eh", "ph", "0.2"], effectIdentityReplay: ["ROLLBACK", "t", "p", "RB_REPLAY", "e", "eh", "ph", "0.2"], effectKeyBefore: "k", effectKeyReplay: "k2", payloadHashBefore: "ph", payloadHashReplay: "ph2" },
  },
  223: {
    positive: { machine: "MM", parentConsumer: "MEMORY", nestedConsumer: "MEMORY", parentEffectIdentityHash: "identity-h", nestedEffectIdentityHash: "identity-h", parentBindingHash: "binding-h", nestedBindingHash: "binding-h", concreteWireHasBroadDefault: false },
    attack: { machine: "MM", parentConsumer: "MEMORY", nestedConsumer: "ROLLBACK", parentEffectIdentityHash: "identity-h", nestedEffectIdentityHash: "other", parentBindingHash: "binding-h", nestedBindingHash: "other", concreteWireHasBroadDefault: true },
  },
  228: {
    positive: { state: "UNKNOWN", originalEffect: null, compensationEffect: null, compensationReceiptIds: [], residualIds: [], unknownObservationReceiptId: "obs-r", recordsOrder: ["a", "b"], resourceIds: ["a", "b"] },
    attack: { state: "UNKNOWN", originalEffect: "commit-a", compensationEffect: "comp-a", compensationReceiptIds: ["comp-r"], residualIds: [], unknownObservationReceiptId: "obs-r", recordsOrder: ["b", "a", "a"], resourceIds: ["a", "b"] },
  },
  229: {
    positive: { state: "CLAIMED", cReceiptOutboxId: "outbox-1", claimOutboxId: "outbox-1", resourceOutboxId: "outbox-1", internalResultOutboxId: "outbox-1", hydratedOutboxId: "outbox-1", effectKeyHash: "key-h", payloadHash: "payload-h" },
    attack: { state: "CLAIMED", cReceiptOutboxId: "outbox-1", claimOutboxId: "outbox-1", resourceOutboxId: null, internalResultOutboxId: "fabricated-2", hydratedOutboxId: "fabricated-2", effectKeyHash: "changed-key", payloadHash: "changed-payload" },
  },
  234: {
    positive: { machine: "BRF", context: "CODE_APPROVAL", pendingKind: "BRF_CODE_APPROVAL", expectedTarget: "alg2_brf_awaiting_code_approval", allowedActionSchemaId: "BRF_CODE_APPROVAL_V0_2", resumeTokenId: "token-code", outerResumeTokenPresent: false },
    attack: { machine: "BRF", context: "CODE_APPROVAL", pendingKind: "BRF_LOSS_APPROVAL", expectedTarget: "alg2_brf_awaiting_loss_approval", allowedActionSchemaId: "BRF_LOSS_APPROVAL_V0_2", resumeTokenId: "token-loss", outerResumeTokenPresent: true },
  },
  235: {
    positive: { machine: "BRF", command: "REPAIR_MAPPING", projectionKey: "BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE", eligibilityRow: "BRF_KNOWN_REPAIRABLE_MAPPING", priorResultProjectionKey: "BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE", capabilityHash: "cap-h", proofHash: "proof-h", receiptHash: "receipt-h", intentHash: "intent-h", issuanceHash: "issuance-h", hydratedHash: "hydrated-h" },
    attack: { machine: "BRF", command: "REPAIR_MAPPING", projectionKey: "BRF:PHASE2_MAPPING_CONFLICT:2:MAPPING_CONFLICT:NONE", eligibilityRow: "BRF_KNOWN_REPAIRABLE_MAPPING", priorResultProjectionKey: "BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE", capabilityHash: "cap-h", proofHash: "caller-proof", receiptHash: "receipt-h", intentHash: "intent-h", issuanceHash: "issuance-h", hydratedHash: "hydrated-other" },
  },
  236: {
    positive: { machine: "BRF", priorSettlementEvidence: "WRITE_EXHAUSTED", requestEvidence: "WRITE_EXHAUSTED", writeBudgetReceiptId: "write-r", lookupReceiptId: null, lookupBudgetReceiptId: null },
    attack: { machine: "BRF", priorSettlementEvidence: "WRITE_EXHAUSTED", requestEvidence: "LOOKUP_EXHAUSTED", writeBudgetReceiptId: "write-r", lookupReceiptId: "lookup-r", lookupBudgetReceiptId: null },
  },
});

export const TASK6_RUNTIME_MUTATION_DIRECT_CODES = Object.freeze({
  54: "TASK6_EDGE_ORDER_MISMATCH",
  114: "TASK6_MUTATION_114_A_PARALLEL_OUTER_CANONICALVERSIONCHANGED_FIELD_A_PRE",
});

export function validateTask6FaithfulRuntimeWitness(number, fixture) {
  const row = TASK6_MUTATION_SEMANTIC_ORACLE.find(
    (candidate) => candidate.number === number,
  );
  const fixtureOracle = TASK6_FAITHFUL_RUNTIME_FIXTURES[number];
  if (!fixtureOracle) {
    return [issue("TASK6_FAITHFUL_RUNTIME_WITNESS_UNKNOWN", String(number))];
  }
  const witnessClassification = classifyTask6ExactWitness(fixture, fixtureOracle);
  if (witnessClassification === "positive") return [];
  if (witnessClassification !== "attack") {
    return [
      issue(
        witnessClassification === "operator"
          ? "TASK6_RUNTIME_WITNESS_OPERATOR_MISMATCH"
          : "TASK6_RUNTIME_WITNESS_SHAPE_INVALID",
        witnessClassification === "operator"
          ? `runtime witness ${number} is not the declared attack`
          : `runtime witness ${number} shape does not match its fixture schema`,
      ),
    ];
  }
  const reject = () => [
    issue(
      TASK6_RUNTIME_MUTATION_DIRECT_CODES[number] ?? row?.expectedCode ??
        `TASK6_MUTATION_${String(number).padStart(3, "0")}_RUNTIME_WITNESS`,
      `runtime witness ${number}`,
    ),
  ];
  if (number === 5) {
    return fixture.originalEffectKeyHash === fixture.currentEffectKeyHash ? [] : reject();
  }
  if (number === 6) {
    return fixture.originalPayloadHash === fixture.currentPayloadHash ? [] : reject();
  }
  if (number === 7) {
    return fixture.reclaimAt >= fixture.leaseExpiresAt &&
        fixture.nextLeaseEpoch > fixture.previousLeaseEpoch &&
        fixture.nextDeliveryEpoch > fixture.previousDeliveryEpoch
      ? []
      : reject();
  }
  if (number === 11) {
    return fixture.nextGeneration > fixture.exhaustedGeneration &&
        fixture.resetBudget === false &&
        fixture.reentersExhaustedGeneration === false
      ? []
      : reject();
  }
  if (number === 12) {
    return fixture.originalPayloadHash === fixture.currentPayloadHash ||
        typeof fixture.supersedesOutboxId === "string"
      ? []
      : reject();
  }
  if (number === 30) {
    return fixture.phase === "POST_CANONICAL_COMMIT" &&
        [
          fixture.canonicalCommitId,
          fixture.canonicalVersionId,
          fixture.canonicalCommitReceiptId,
          fixture.canonicalCommitHash,
        ].every((value) => typeof value === "string" && value.length > 0)
      ? []
      : reject();
  }
  if (number === 44) {
    return fixture.resultKind === "PARTIAL" &&
        fixture.compensatedResources.length > 0 &&
        fixture.compensationReceiptIds.length > 0
      ? []
      : reject();
  }
  if (number === 54) {
    return JSON.stringify(fixture.rawPairs) === JSON.stringify(fixture.observedPairs)
      ? []
      : reject();
  }
  if (number === 70) {
    return fixture.oldPayloadHash === fixture.newPayloadHash ||
        (fixture.oldEffectKeyHash !== fixture.newEffectKeyHash &&
          typeof fixture.supersedesOutboxId === "string")
      ? []
      : reject();
  }
  if (number === 78) {
    return fixture.hasRemainder === false || fixture.resultKind === "PARTIAL"
      ? []
      : reject();
  }
  if (number === 104) {
    const truth = fixture.canonicalCommitTruth ?? {};
    return fixture.type === "COMPENSATED_PARTIAL" &&
        fixture.compensationPhase === "AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED" &&
        truth.phase === "POST_CANONICAL_COMMIT" &&
        [truth.canonicalCommitId, truth.canonicalVersionId, truth.canonicalCommitReceiptId, truth.canonicalCommitHash]
          .every((value) => typeof value === "string" && value.length > 0) &&
        fixture.compensationReceiptIds.length > 0 && fixture.compensatedEffectIds.length > 0
      ? [] : reject();
  }
  if (number === 105) {
    return fixture.machine === "BRF" && fixture.partialPhase === "POST_CODE_COMMIT" &&
        [fixture.permitReceiptId, fixture.codeRevision, fixture.codeCommitReceiptId]
          .every((value) => typeof value === "string" && value.length > 0)
      ? [] : reject();
  }
  if (number === 106) {
    return fixture.machine === "BRR" && fixture.partialPhase === "POST_C_COMMIT" &&
        [fixture.canonicalCommitId, fixture.canonicalVersionId, fixture.canonicalCommitReceiptId, fixture.canonicalCommitHash,
          fixture.designCommitId, fixture.designVersionId, fixture.designCommitReceiptId, fixture.designCommitHash]
          .every((value) => typeof value === "string" && value.length > 0) &&
        fixture.canonicalCommitId === fixture.designCommitId &&
        fixture.canonicalVersionId === fixture.designVersionId &&
        fixture.canonicalCommitReceiptId === fixture.designCommitReceiptId &&
        fixture.canonicalCommitHash === fixture.designCommitHash
      ? [] : reject();
  }
  if (number === 112) {
    return fixture.indeterminatePhase !== "PRE_CODE_COMMIT" ||
        (fixture.phaseIndex === 0 && fixture.codeRevision === null && fixture.codeCommitReceiptId === null)
      ? [] : reject();
  }
  if (number === 113) {
    return !["CONFLICT", "FAILED", "CANCELLED"].includes(fixture.type) ||
        (fixture.phaseIndex === 0 && fixture.codeState !== "COMMITTED" && fixture.codeRevision === null && fixture.codeCommitReceiptId === null)
      ? [] : reject();
  }
  if (number === 114) {
    const fields = [
      fixture.canonicalCommitId,
      fixture.canonicalVersionId,
      fixture.canonicalCommitReceiptId,
      fixture.canonicalCommitHash,
    ];
    return fixture.phase === "POST_CANONICAL_COMMIT"
      ? fields.every((value) => typeof value === "string" && value.length > 0)
        ? [] : reject()
      : fields.every((value) => value === null)
        ? [] : reject();
  }
  if (number === 116) {
    return fixture.after.resultReceiptId === fixture.resultReceiptId &&
        fixture.after.resultHash === fixture.resultHash &&
        fixture.after.domainPhaseHash === fixture.domainPhaseHash &&
        fixture.deliverySettlement.resultReceiptId === fixture.resultReceiptId &&
        fixture.deliverySettlement.resultHash === fixture.resultHash &&
        fixture.after.deliverySettlement.resultReceiptId === fixture.resultReceiptId &&
        fixture.after.deliverySettlement.resultHash === fixture.resultHash
      ? [] : reject();
  }
  if (number === 118) {
    return fixture.effect.scope.length > 0 &&
        ["tenantId", "projectId", "scopeHash", "operation"].every((key) => fixture.effect[key] === fixture.receipt[key]) &&
        JSON.stringify(fixture.effect.mappingIds) === JSON.stringify(fixture.receipt.mappingIds)
      ? [] : reject();
  }
  if (number === 132) {
    return fixture.proofState === "VERIFIED_ACKED_CURRENT" &&
        [fixture.pendingResultReceiptId, fixture.pendingResultHash, fixture.decisionCheckpointReceiptId,
          fixture.decisionCheckpointHash, fixture.pendingDeliveryAckReceiptId, fixture.controlContextHash]
          .every((value) => typeof value === "string" && value.length > 0)
      ? [] : reject();
  }
  if (number === 134) {
    return fixture.outerResourceStates === null && fixture.resultHashIncludesSettlement === false
      ? [] : reject();
  }
  if (number === 142) {
    const fields = ["id", "version", "receipt", "hash"];
    return fields.every((key) => fixture.top[key] === fixture.nested[key]) &&
        fixture.canonicalBindingHash === `bind-${fields.map((key) => fixture.top[key]).join("-")}`
      ? [] : reject();
  }
  if (number === 150) {
    return fixture.kind !== "AFTER_LOCAL_COMMIT_RESIDUAL_ONLY" ||
        (fixture.compensationReceiptIds.length === 0 && fixture.compensatedEffectIds.length === 0 &&
          fixture.residualEffectIds.length > 0 && fixture.blockerReceiptIds.length > 0)
      ? [] : reject();
  }
  if (number === 156) {
    return fixture.outerCanonicalCommitId === null ? [] : reject();
  }
  if (number === 158) {
    return fixture.topReceiptId === fixture.nestedReceiptId && fixture.topHash === fixture.nestedHash
      ? [] : reject();
  }
  if (number === 164) {
    return fixture.originalDomainPayloadHash === fixture.replayDomainPayloadHash &&
        fixture.originalEffectKeyHash === fixture.replayEffectKeyHash &&
        fixture.originalDeliveryEnvelopeHash !== fixture.replayDeliveryEnvelopeHash &&
        fixture.sameKeyRetryEnvelopeHash === fixture.replayDeliveryEnvelopeHash
      ? [] : reject();
  }
  if (number === 176) {
    return fixture.prepareOwnsReceipt === false && fixture.writerCurrentLease === true &&
        JSON.stringify(fixture.atomicReceipts) === JSON.stringify(["preparation-r", "integrity-r", "dlq-r", "frozen-result-r"])
      ? [] : reject();
  }
  if (number === 179) {
    return fixture.startDomainPayloadHash === fixture.outerDomainPayloadHash &&
        fixture.outerDomainPayloadHash === fixture.effectIdentityDomainPayloadHash &&
        fixture.effectKeyHash === `key(${fixture.startDomainPayloadHash})` &&
        fixture.replayDomainPayloadHash === fixture.startDomainPayloadHash &&
        fixture.replayEffectKeyHash === fixture.effectKeyHash
      ? [] : reject();
  }
  if (number === 186) {
    const canonical = fixture.canonical;
    return fixture.guard === "HASH_MISMATCH" &&
        [canonical.id, canonical.version, canonical.receipt, canonical.hash].every((value) => typeof value === "string") &&
        fixture.integrityReceiptCanonicalBindingHash === fixture.canonicalBindingHash &&
        fixture.target === "alg2_brr_attach_orphan_commit_partial_truth"
      ? [] : reject();
  }
  if (number === 195) {
    return fixture.action === "ACCEPT_RESIDUAL" &&
        fixture.target === "alg2_rb_postcommit_residual_resolution_lease_fence" &&
        typeof fixture.serverResolutionReceiptId === "string" &&
        fixture.residualIds.length > 0 && fixture.blockerReceiptIds.length > 0 &&
        fixture.outcome === "COMPENSATED_PARTIAL"
      ? [] : reject();
  }
  if (number === 200) {
    return fixture.currentAdminResultReceiptId !== fixture.priorDomainResultReceiptId &&
        typeof fixture.currentAdminSettlementReceiptId === "string" &&
        typeof fixture.currentAdminAckReceiptId === "string" &&
        fixture.currentAdminDeadLetterReceiptId === null
      ? [] : reject();
  }
  if (number === 201) {
    return fixture.intentOwnsHydratedReceipts === false && fixture.frozenResultHydrated && fixture.generationCas &&
        fixture.requestedGeneration === fixture.lastAcceptedGeneration + 1 &&
        fixture.requestedGeneration <= fixture.inheritedMax &&
        fixture.newEffectKeyHash !== fixture.priorEffectKeyHash && fixture.issuanceEqualsDeliveredCommand &&
        fixture.currentResultReceiptId !== fixture.priorResultReceiptId
      ? [] : reject();
  }
  if (number === 204) {
    return fixture.callerResolutionReceiptId === null && typeof fixture.serverResolutionReceiptId === "string" &&
        fixture.currentLease && fixture.priorResourceHashBefore === fixture.priorResourceHashAfter &&
        fixture.priorCanonicalHashBefore === fixture.priorCanonicalHashAfter && fixture.outcome === "PARTIAL" &&
        fixture.recovery.length === 0
      ? [] : reject();
  }
  if (number === 208) {
    return fixture.requestedGeneration === fixture.lastAcceptedGeneration + 1 &&
        fixture.requestedGeneration <= fixture.immutableMax && fixture.now <= fixture.inheritedDeadline &&
        fixture.issuanceCountForGeneration === 1 && !fixture.lineageKeys.includes(fixture.newKey) &&
        fixture.atomicIssuanceAndCommand && fixture.currentEffectIdentityFields === 8 && fixture.currentEnvelopeComplete
      ? [] : reject();
  }
  if (number === 218) {
    const tupleLength = fixture.evidenceIds.length;
    return fixture.recordStatus !== "CONFIRMED" ||
        (typeof fixture.promotionAuthorityReceiptId === "string" && typeof fixture.ownerAuthorityRef === "string" &&
          tupleLength > 0 && fixture.sourceIds.length === tupleLength && fixture.hashes.length === tupleLength &&
          fixture.lineages.length === tupleLength && fixture.aggregateReceiptHash === "agg(e1,s1,h1,l1)")
      ? [] : reject();
  }
  if (number === 222) {
    return fixture.transportBefore !== fixture.transportReplay &&
        fixture.domainOperationBefore === fixture.domainOperationReplay &&
        JSON.stringify(fixture.effectIdentityBefore) === JSON.stringify(fixture.effectIdentityReplay) &&
        fixture.effectKeyBefore === fixture.effectKeyReplay && fixture.payloadHashBefore === fixture.payloadHashReplay
      ? [] : reject();
  }
  if (number === 223) {
    const consumer = { MM: "MEMORY", RB: "ROLLBACK", BRF: "BRIDGE_FORWARD", BRR: "BRIDGE_REVERSE" }[fixture.machine];
    return fixture.parentConsumer === consumer && fixture.nestedConsumer === consumer &&
        fixture.parentEffectIdentityHash === fixture.nestedEffectIdentityHash &&
        fixture.parentBindingHash === fixture.nestedBindingHash && fixture.concreteWireHasBroadDefault === false
      ? [] : reject();
  }
  if (number === 228) {
    return fixture.state !== "UNKNOWN" ||
        (fixture.originalEffect === null && fixture.compensationEffect === null &&
          fixture.compensationReceiptIds.length === 0 && fixture.residualIds.length === 0 &&
          typeof fixture.unknownObservationReceiptId === "string" &&
          JSON.stringify(fixture.recordsOrder) === JSON.stringify(fixture.resourceIds) &&
          new Set(fixture.recordsOrder).size === fixture.recordsOrder.length)
      ? [] : reject();
  }
  if (number === 229) {
    const ids = [fixture.cReceiptOutboxId, fixture.claimOutboxId, fixture.resourceOutboxId,
      fixture.internalResultOutboxId, fixture.hydratedOutboxId];
    return fixture.state === "CLAIMED" && ids.every((value) => typeof value === "string" && value === ids[0]) &&
        typeof fixture.effectKeyHash === "string" && typeof fixture.payloadHash === "string"
      ? [] : reject();
  }
  if (number === 234) {
    return fixture.machine === "BRF" && fixture.context === "CODE_APPROVAL" &&
        fixture.pendingKind === "BRF_CODE_APPROVAL" &&
        fixture.expectedTarget === "alg2_brf_awaiting_code_approval" &&
        fixture.allowedActionSchemaId === "BRF_CODE_APPROVAL_V0_2" && fixture.outerResumeTokenPresent === false
      ? [] : reject();
  }
  if (number === 235) {
    return fixture.machine === "BRF" && fixture.command === "REPAIR_MAPPING" &&
        fixture.projectionKey === fixture.priorResultProjectionKey &&
        fixture.projectionKey === "BRF:PRE_CODE_NO_RESOLUTION:0:NONE:NONE" &&
        fixture.eligibilityRow === "BRF_KNOWN_REPAIRABLE_MAPPING" &&
        [fixture.capabilityHash, fixture.proofHash, fixture.receiptHash, fixture.intentHash,
          fixture.issuanceHash, fixture.hydratedHash].every((value) => typeof value === "string" && !value.startsWith("caller"))
      ? [] : reject();
  }
  if (number === 236) {
    return fixture.priorSettlementEvidence === fixture.requestEvidence &&
        (fixture.requestEvidence === "WRITE_EXHAUSTED"
          ? typeof fixture.writeBudgetReceiptId === "string" && fixture.lookupReceiptId === null && fixture.lookupBudgetReceiptId === null
          : typeof fixture.lookupReceiptId === "string" && typeof fixture.lookupBudgetReceiptId === "string")
      ? [] : reject();
  }
  return [issue("TASK6_FAITHFUL_RUNTIME_WITNESS_UNKNOWN", String(number))];
}

export function evaluateTask6CanonicalBindingFixture(fixture) {
  const [kind, receipt, proof, prior, outer] = fixture;
  if (kind === "BRR_POST_C_DIFFERENT_CONCRETE_BINDINGS") {
    return receipt && receipt === proof && proof === prior && prior === outer
      ? "ACCEPT"
      : "REJECT_CANONICAL_BINDING_MISMATCH";
  }
  if (kind === "BRF_DOMAIN_RECOVERY_NON_NULL" || kind === "BRR_PRE_C_NON_NULL") {
    return [receipt, proof, prior, outer].every((value) => value === null)
      ? "ACCEPT"
      : "REJECT_FORBIDDEN_CANONICAL_BINDING";
  }
  return [receipt, proof, prior, outer].every(
    (value) => typeof value === "string" && value.length > 0,
  ) && receipt === proof && proof === prior && prior === outer
    ? "ACCEPT"
    : "REJECT_REQUIRED_CANONICAL_BINDING";
}

export function validateTask6CompilerMutationWitness(number, options = {}) {
  const expectedCode = TASK6_COMPILER_MUTATION_CODES[number];
  if (!expectedCode) {
    return [issue("TASK6_COMPILER_MUTATION_UNKNOWN", String(number))];
  }
  if (number === 242) {
    const attackedPreimage = [
      ...TASK6_CAPABILITY_CORE_PREIMAGE_ORACLE.slice(0, 2),
      "capabilityHash",
      ...TASK6_CAPABILITY_CORE_PREIMAGE_ORACLE.slice(2),
    ];
    const witness = Object.fromEntries(
      attackedPreimage.map((field) => [field, `${field}-value`]),
    );
    const attackedHash = createHash("sha256")
      .update(JSON.stringify(attackedPreimage.map((field) => witness[field])))
      .digest("hex");
    if (!attackedPreimage.includes("capabilityHash") || attackedHash.length !== 64) {
      return [];
    }
  }
  if (number === 245) {
    const runtimeRejections = TASK6_CANONICAL_BINDING_RUNTIME_FIXTURES.map(
      evaluateTask6CanonicalBindingFixture,
    );
    if (
      runtimeRejections.some(
        (rejection, index) =>
          rejection !== TASK6_CANONICAL_BINDING_RUNTIME_FIXTURES[index].at(-1),
      )
    ) return [];
  }
  try {
    const audit = auditTask6HydrationTypesWithTypeScript({
      ...options,
      mutationNumber: number,
    });
    if (
      audit.affectedQuartets > 0 ||
      audit.requiredNeverPathCount > 0 ||
      audit.nonNeverQuartets !== 99
    ) {
      return [issue(expectedCode, `compiler mutation ${number} rejected by audit`)];
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/Task6 Compiler API source diagnostics:/.test(detail)) {
      return [issue(expectedCode, detail)];
    }
    if (
      /trusted TypeScript 5\.9\.2|brief SHA mismatch|compiler mutation .*replacement count|unsupported Task6 compiler mutation/.test(
        detail,
      )
    ) {
      return [
        issue(
          "TASK6_COMPILER_MUTATION_INFRA_FAILURE",
          /trusted TypeScript 5\.9\.2/.test(detail)
            ? "trusted TypeScript 5.9.2 Compiler API is unavailable"
            : detail,
        ),
      ];
    }
    return [
      issue(
        "TASK6_COMPILER_MUTATION_INFRA_FAILURE",
        detail,
      ),
    ];
  }
  return [];
}

export function validateTask6CompilerRuntimeContracts(manifest) {
  const contracts = manifest.task6Oracle?.contracts ?? {};
  const issues = [];
  const wireRows = contracts.TASK6_WIRE_KIND_CONTRACTS ?? [];
  const syntacticStarts = wireRows.filter((row) =>
    typeof row?.[2] === "string" && row[2].startsWith("START_"),
  );
  const distributedStartLeaves = syntacticStarts.length +
    (syntacticStarts.some(
      ([machine, , inputClass, , operation]) =>
        machine === "RB" &&
        inputClass === "START_REPLAY" &&
        operation === "RB_ROLLBACK|RB_CAUSAL_RECOVERY from authoritative original",
    )
      ? 1
      : 0);
  if (
    wireRows.length !== 29 ||
    syntacticStarts.length !== 9 ||
    distributedStartLeaves !== 10 ||
    wireRows.some((row) => JSON.stringify(row).includes("never"))
  ) {
    issues.push(issue("TASK6_DISTRIBUTED_START_TYPE_AUDIT_MISMATCH", "10 inhabited leaves"));
  }

  const hydrationMap = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_MAP ?? {};
  const hydrationOrder = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_ORDER ?? [];
  const hydrationRows = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_CONTRACTS ?? [];
  const hydrationKeys = Object.keys(hydrationMap);
  const hydrationMapIsExact =
    hydrationKeys.length === 99 &&
    hydrationOrder.length === 99 &&
    hydrationRows.length === 99 &&
    hydrationKeys.every(
      (key, index) =>
        key === hydrationOrder[index] &&
        key === hydrationRows[index].join("\u0000") &&
        JSON.stringify(hydrationMap[key]) === JSON.stringify(hydrationRows[index]),
    );
  if (!hydrationMapIsExact) {
    issues.push(issue("TASK6_HYDRATION_SOURCE_TYPE_AUDIT_MISMATCH", "99 exact cases"));
  }

  const governanceRows =
    contracts.TASK6_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_EQUALITY_CONTRACTS ?? [];
  const committedGovernanceRows = governanceRows.filter(([machine]) => machine !== "NOT_STARTED");
  if (
    governanceRows.length !== 5 ||
    committedGovernanceRows.length !== 4 ||
    committedGovernanceRows.some(
      (row) => !String(row[2]).includes("distributed to 3 leaves"),
    ) ||
    committedGovernanceRows.length * 3 !== 12
  ) {
    issues.push(
      issue("TASK6_GOVERNANCE_DISTRIBUTION_TYPE_AUDIT_MISMATCH", "12 closed leaves"),
    );
  }

  const corePreimage = contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_CORE_PREIMAGE_FIELDS ?? [];
  const retryPreimage = contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_RETRY_PREIMAGE_FIELDS ?? [];
  const capabilityHash = contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_HASH_CONTRACT ?? {};
  if (
    corePreimage.length !== 19 ||
    retryPreimage.length !== 24 ||
    JSON.stringify(retryPreimage.slice(0, 19)) !== JSON.stringify(corePreimage) ||
    corePreimage.includes("capabilityHash") ||
    retryPreimage.includes("capabilityHash") ||
    capabilityHash.coreFieldCount !== 19 ||
    capabilityHash.retryFieldCount !== 24 ||
    !capabilityHash.excludedFromCapabilityPreimage?.includes("capabilityHash")
  ) {
    issues.push(issue("TASK6_CAPABILITY_PREIMAGE_RUNTIME_MISMATCH", "19/24 non-self"));
  }

  const compilerAudit = contracts.TASK6_HYDRATION_EXTERNAL_COMPILER_AUDIT_ORACLE ?? {};
  if (
    compilerAudit.quartets !== 99 ||
    compilerAudit.nonNeverQuartets !== 99 ||
    compilerAudit.requiredNeverPathCount !== 0 ||
    compilerAudit.selfControls?.optionalNever !== 0 ||
    compilerAudit.selfControls?.deadSibling !== 1
  ) {
    issues.push(issue("TASK6_HYDRATION_NONVACUITY_RUNTIME_MISMATCH", "99 non-never"));
  }
  if (
    compilerAudit.typescriptVersion !== "5.9.2" ||
    compilerAudit.affectedQuartets !== 0 ||
    compilerAudit.requiredNeverPathCount !== 0
  ) {
    issues.push(issue("TASK6_COMPILER_API_AUDIT_MISMATCH", "TypeScript 5.9.2 zero affected"));
  }
  try {
    const externalCompilerAudit = auditTask6HydrationTypesWithTypeScript();
    const expectedExternalCompilerAudit = {
      typescriptVersion: "5.9.2",
      quartets: 99,
      nonNeverQuartets: 99,
      affectedQuartets: 0,
      requiredNeverPathCount: 0,
      selfControls: { optionalNever: 0, deadSibling: 1 },
    };
    if (
      JSON.stringify(externalCompilerAudit) !==
      JSON.stringify(expectedExternalCompilerAudit)
    ) {
      issues.push(
        issue(
          "TASK6_COMPILER_API_AUDIT_MISMATCH",
          JSON.stringify(externalCompilerAudit),
        ),
      );
    }
  } catch (error) {
    issues.push(
      issue(
        "TASK6_COMPILER_API_AUDIT_MISMATCH",
        error instanceof Error ? error.message : String(error),
      ),
    );
  }

  const canonicalFixtures =
    contracts.TASK6_RECOVERY_CANONICAL_BINDING_ADVERSARIAL_FIXTURES ?? [];
  const expectedCanonicalRejections = [
    "REJECT_CANONICAL_BINDING_MISMATCH",
    "REJECT_FORBIDDEN_CANONICAL_BINDING",
    "REJECT_FORBIDDEN_CANONICAL_BINDING",
    "REJECT_REQUIRED_CANONICAL_BINDING",
    "REJECT_REQUIRED_CANONICAL_BINDING",
  ];
  if (
    canonicalFixtures.length !== 5 ||
    canonicalFixtures.some(
      (row, index) => row.at(-1) !== expectedCanonicalRejections[index],
    )
  ) {
    issues.push(
      issue("TASK6_CANONICAL_BINDING_RUNTIME_FIXTURE_MISMATCH", "5 negative witnesses"),
    );
  }
  return issues;
}
