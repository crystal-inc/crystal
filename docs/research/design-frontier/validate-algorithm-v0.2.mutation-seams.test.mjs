import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as validator from "./validate-algorithm-v0.2.mjs";

const { analyzeArrowCrossings, buildGraph, readScene, validateAsyncRouter } = validator;

const scenePath = new URL(
  "./frontier-design-agent-executable-algorithm-v0.2.excalidraw",
  import.meta.url,
);

const manifestPath = new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url);

function readManifest() {
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

function addBoundArrow(scene, { id, from, to, label }) {
  scene.elements.push(
    {
      id,
      type: "arrow",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      points: [[0, 0], [10, 10]],
      startBinding: { elementId: from },
      endBinding: { elementId: to },
    },
    {
      id: `${id}-label`,
      type: "text",
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      text: label,
      originalText: label,
      containerId: id,
      fontFamily: 3,
      fontSize: 14,
      roughness: 0,
    },
  );
}

const TASK6_FAITHFUL_GRAPH_NUMBERS = new Set([
  2, 3, 8, 9, 10, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  28, 29, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 45, 46,
  47, 48, 49, 50, 51, 52, 53, 55, 56, 57, 58, 59, 60,
  62, 63, 64, 65, 68, 71, 72, 73, 74, 75, 76, 77, 79, 81, 82, 83, 84, 87, 88, 89,
  91, 92, 93, 94, 95, 97, 98, 99, 100, 101, 103, 107, 111, 121, 122, 123,
  85, 90, 96, 120, 124, 126, 127, 128, 130, 139, 145, 146, 148, 165, 193, 221, 237,
]);

const TASK6_FAITHFUL_RUNTIME_NUMBERS = new Set([
  4, 5, 6, 7, 11, 12, 17, 27, 30, 44, 54, 67, 69, 70, 78, 86,
  102, 104, 105, 106, 109, 110, 112, 113, 114, 115, 116, 117, 118,
  131, 132, 134, 142, 150, 156, 158, 162, 164, 176, 179, 186,
  195, 200, 201, 204, 208, 218, 222, 223, 228, 229, 230,
  234, 235, 236,
]);

const TASK6_FAITHFUL_MANIFEST_ATTACKS = new Map(
  validator.TASK6_FAITHFUL_NAMED_MUTATION_ORACLE,
);

const TASK6_FAITHFUL_GRAPH_ATTACKS = new Map(
  validator.TASK6_FAITHFUL_GRAPH_MUTATION_ORACLE,
);

function task6DeepIncludes(value, needle) {
  if (JSON.stringify(value) === JSON.stringify(needle)) return true;
  if (Array.isArray(value)) return value.some((member) => task6DeepIncludes(member, needle));
  if (value && typeof value === "object") {
    return Object.values(value).some((member) => task6DeepIncludes(member, needle));
  }
  return false;
}

function task6SelectManifestAttackRoot(root, context, number) {
  if (!context) return root;
  assert.ok(Array.isArray(root), `mutation ${number} context root must be an array`);
  const matches = root.filter((row) =>
    context.every((needle) => task6DeepIncludes(row, needle))
  );
  assert.equal(matches.length, 1, `mutation ${number} context must select one row`);
  return matches[0];
}

function task6MutateDeepExact(root, before, after, remove, number) {
  const matches = [];
  const walk = (value, parent, key) => {
    if (JSON.stringify(value) === JSON.stringify(before)) {
      matches.push([parent, key]);
      return;
    }
    if (Array.isArray(value)) value.forEach((member, index) => walk(member, value, index));
    else if (value && typeof value === "object") {
      Object.entries(value).forEach(([memberKey, member]) => walk(member, value, memberKey));
    }
  };
  walk(root, null, null);
  assert.equal(matches.length, 1, `mutation ${number} must change one exact semantic value`);
  const [parent, key] = matches[0];
  assert.ok(parent, `mutation ${number} cannot replace the selected root`);
  if (remove) {
    assert.ok(Array.isArray(parent), `mutation ${number} removes an ordered member`);
    parent.splice(key, 1);
  } else {
    parent[key] = structuredClone(after);
  }
}

function task6SetDeepKey(root, key, before, after, number) {
  const matches = [];
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    if (Object.hasOwn(value, key) && JSON.stringify(value[key]) === JSON.stringify(before)) {
      matches.push(value);
    }
    Object.values(value).forEach(walk);
  };
  walk(root);
  assert.equal(matches.length, 1, `mutation ${number} must set one ${key}`);
  matches[0][key] = structuredClone(after);
}

function applyTask6FaithfulManifestMutation(manifest, number) {
  const spec = TASK6_FAITHFUL_MANIFEST_ATTACKS.get(number);
  assert.ok(spec, `faithful manifest mutation ${number}`);
  const root = spec.target === "mutationFamilies"
    ? manifest.task6Oracle.mutationFamilies
    : manifest.task6Oracle.contracts[spec.target];
  assert.notEqual(root, undefined, `contract ${spec.target}`);
  if (spec.op === "set-index-root") {
    assert.match(root[spec.index], new RegExp(`^${number}\\.`));
    root[spec.index] = spec.after;
    return spec.target;
  }
  if (spec.op === "remove-from-key") {
    assert.ok(Array.isArray(root[spec.key]));
    const index = root[spec.key].indexOf(spec.before);
    assert.notEqual(index, -1);
    assert.equal(root[spec.key].filter((value) => value === spec.before).length, 1);
    root[spec.key].splice(index, 1);
    return spec.target;
  }
  if (spec.op === "append") {
    assert.ok(Array.isArray(root));
    assert.equal(root.some((member) => JSON.stringify(member) === JSON.stringify(spec.after)), false);
    root.push(structuredClone(spec.after));
    return spec.target;
  }
  if (spec.op === "duplicate-index") {
    assert.ok(Array.isArray(root));
    root.splice(spec.index + 1, 0, structuredClone(root[spec.index]));
    return spec.target;
  }
  const selected = task6SelectManifestAttackRoot(root, spec.context, number);
  if (spec.op === "remove-row" || spec.op === "duplicate-row") {
    const index = root.indexOf(selected);
    assert.notEqual(index, -1);
    if (spec.op === "remove-row") root.splice(index, 1);
    else root.splice(index + 1, 0, structuredClone(selected));
  } else if (spec.op === "replace") {
    task6MutateDeepExact(selected, spec.before, spec.after, false, number);
  } else if (spec.op === "remove") {
    task6MutateDeepExact(selected, spec.before, undefined, true, number);
  } else if (spec.op === "set-index") {
    assert.ok(Array.isArray(selected));
    assert.deepEqual(selected[spec.index], spec.before);
    selected[spec.index] = structuredClone(spec.after);
  } else if (spec.op === "set-key") {
    assert.deepEqual(selected[spec.key], spec.before);
    selected[spec.key] = structuredClone(spec.after);
  } else if (spec.op === "set-deep-key") {
    task6SetDeepKey(selected, spec.key, spec.before, spec.after, number);
  } else if (spec.op === "move-required") {
    assert.ok(Array.isArray(selected[2]) && Array.isArray(selected[3]));
    const forbiddenIndex = selected[3].indexOf(spec.value);
    assert.notEqual(forbiddenIndex, -1);
    selected[3].splice(forbiddenIndex, 1);
    selected[2].push(spec.value);
  } else if (spec.op === "append-row") {
    const candidates = [];
    const walk = (value) => {
      if (!Array.isArray(value)) return;
      if (
        value !== selected &&
        (spec.allowDuplicate || !task6DeepIncludes(value, spec.after))
      ) candidates.push(value);
      value.forEach(walk);
    };
    walk(selected);
    const compatible = candidates.filter((candidate) =>
      Array.isArray(spec.after)
        ? candidate.every((member) => Array.isArray(member))
        : candidate.every((member) => typeof member === typeof spec.after)
    );
    assert.equal(compatible.length, 1, `mutation ${number} append target`);
    compatible[0].push(structuredClone(spec.after));
  } else {
    assert.fail(`unsupported faithful manifest mutation ${number}:${spec.op}`);
  }
  return spec.target;
}

function task6RuntimeOrCompilerMutationTarget(number) {
  const exactTargets = new Map([
    [27, "TASK6_COMPILER:Task5DecisionRequest_EXACT_9_KEYS"],
    [30, "TASK6_RUNTIME:CanonicalCommitTruth:POST_RECEIPT_COMPLETENESS"],
    [44, "TASK6_RUNTIME:BRF_COMPENSATED_CODE_PROJECTION"],
    [67, "TASK6_COMPILER:EXACT_11_TS_FENCE_SYNTAX"],
    [105, "TASK6_RUNTIME:BRF_POST_CODE_PARTIAL_TRUTH"],
    [106, "TASK6_RUNTIME:BRR_POST_C_CANONICAL_DESIGN_EQUALITY"],
    [110, "TASK6_COMPILER:Task6PendingExpectation:HUMAN_WAIT_CHECKPOINT"],
    [112, "TASK6_RUNTIME:PRECOMMIT_INDETERMINATE_PHASE_TRUTH"],
    [113, "TASK6_RUNTIME:BRF_BRR_OUTCOME_RESOURCE_PHASE_TRUTH"],
    [114, "TASK6_RUNTIME:CanonicalCommitTruth:PRE_WITH_KNOWN_COMMIT"],
    [115, "TASK6_COMPILER:Task5ResumeToken=Task5OwnedResumeToken"],
    [116, "TASK6_RUNTIME:DELIVERY_SETTLEMENT_RESULT_IMMUTABILITY"],
    [131, "TASK6_COMPILER:Task6PendingExpectation:HUMAN_WAIT_CHECKPOINT"],
    [134, "TASK6_RUNTIME:OUTER_DOMAIN_RESULT_ENVELOPE"],
    [142, "TASK6_RUNTIME:BRR_TOP_NESTED_CANONICAL_BINDING_EQUALITY"],
    [158, "TASK6_RUNTIME:COMMITTED_RESOURCE_ALIAS_EQUALITY"],
  ]);
  if (exactTargets.has(number)) return exactTargets.get(number);
  const fixture = validator.TASK6_FAITHFUL_RUNTIME_FIXTURES[number];
  if (!fixture) {
    return `TASK6_TYPESCRIPT_5_9_2_COMPILER_SOURCE:${number}`;
  }
  const changedFields = [...new Set([
    ...Object.keys(fixture.positive),
    ...Object.keys(fixture.attack),
  ])].filter(
    (key) => JSON.stringify(fixture.positive[key]) !== JSON.stringify(fixture.attack[key]),
  );
  assert.ok(changedFields.length > 0, `runtime mutation ${number} changes fields`);
  return `TASK6_RUNTIME_FIXTURE:${number}:${changedFields.join("|")}`;
}

function task6SceneMutationTarget(number) {
  const targets = new Map([
    [1, "TASK6_SCENE_ELEMENT:alg2_mm_start"],
    [54, "TASK6_SCENE_EDGE_ORDER:first-two-physical-task6-arrows"],
    [66, "TASK6_SCENE_EDGE_END_BINDING:first-physical-task6-arrow=>alg2_mm_start"],
    [92, "TASK6_SCENE_EDGE:alg2_e_mm_foreign_egress_attack"],
    [114, "TASK6_SCENE_EDGE:first-physical-task6-arrow"],
    [123, "TASK6_SCENE_EDGE:alg2_e_mm_root_ingress_attack"],
    [148, "TASK6_SCENE_EDGE_END_BINDING:first-physical-task6-arrow=>alg2_mm_start"],
    [165, "TASK6_SCENE_EDGE:alg2_e_mm_root_effect_attack"],
    [188, "TASK6_SCENE_BASELINE:alg2_m_result_gate.boundElements+Task1-5"],
  ]);
  return targets.get(number);
}

const TASK6_MUTATION_SOURCE_ROWS = Object.freeze([
  { number: 1, operator: "scene-remove-node", expectedCode: "TASK6_NODE_COUNT_MISMATCH" },
  { number: 2, operator: "scene-duplicate-edge", expectedCode: "TASK6_EDGE_COUNT_MISMATCH" },
  { number: 3, operator: "scene-add-foreign-ingress", expectedCode: "TASK6_CLOSED_INGRESS_VIOLATION" },
  { number: 4, operator: "semantic-outbox-ingress-envelope-required-field", expectedCode: "TASK6_MUTATION_004_NON_OUTBOX_DIRECT_RB_BRF_BRR_INGRESS_OR" },
  { number: 5, operator: "semantic-contract-005-same-effect-replayed-with-a-new-idempotency-key", expectedCode: "TASK6_MUTATION_005_SAME_EFFECT_REPLAYED_WITH_A_NEW_IDEMPOTENCY_KEY" },
  { number: 6, operator: "semantic-contract-006-same-key-with-changed-payload-payload-hash-including", expectedCode: "TASK6_MUTATION_006_SAME_KEY_WITH_CHANGED_PAYLOAD_PAYLOAD_HASH_INCLUDING" },
  { number: 7, operator: "semantic-contract-007-lease-reclaim-before-expiry-non-monotonic-ever-reused", expectedCode: "TASK6_MUTATION_007_LEASE_RECLAIM_BEFORE_EXPIRY_NON_MONOTONIC_EVER_REUSED" },
  { number: 8, operator: "semantic-contract-008-a-stale-renewal-failed-lease-performing-memory-resource", expectedCode: "TASK6_MUTATION_008_A_STALE_RENEWAL_FAILED_LEASE_PERFORMING_MEMORY_RESOURCE" },
  { number: 9, operator: "semantic-contract-009-a-stale-worker-ack-nack-dlq-after-a", expectedCode: "TASK6_MUTATION_009_A_STALE_WORKER_ACK_NACK_DLQ_AFTER_A" },
  { number: 10, operator: "semantic-contract-010-retry-exhaustion-without-durable-dead-letter-and-separately", expectedCode: "TASK6_MUTATION_010_RETRY_EXHAUSTION_WITHOUT_DURABLE_DEAD_LETTER_AND_SEPARATELY" },
  { number: 11, operator: "semantic-contract-011-replay-generation-resetting-the-replay-budget-and-immediately", expectedCode: "TASK6_MUTATION_011_REPLAY_GENERATION_RESETTING_THE_REPLAY_BUDGET_AND_IMMEDIATELY" },
  { number: 12, operator: "semantic-contract-012-payload-replacement-masquerading-as-same-effect-dlq-replay", expectedCode: "TASK6_MUTATION_012_PAYLOAD_REPLACEMENT_MASQUERADING_AS_SAME_EFFECT_DLQ_REPLAY" },
  { number: 13, operator: "semantic-contract-013-assistant-model-only-proposal-confirmed", expectedCode: "TASK6_MUTATION_013_ASSISTANT_MODEL_ONLY_PROPOSAL_CONFIRMED" },
  { number: 14, operator: "semantic-contract-014-common-lineage-repetitions-increasing-independence", expectedCode: "TASK6_MUTATION_014_COMMON_LINEAGE_REPETITIONS_INCREASING_INDEPENDENCE" },
  { number: 15, operator: "semantic-contract-015-modality-mutation-should-preference-hypothesis-must", expectedCode: "TASK6_MUTATION_015_MODALITY_MUTATION_SHOULD_PREFERENCE_HYPOTHESIS_MUST" },
  { number: 16, operator: "semantic-contract-016-unresolved-contradiction-superseded-confirmed", expectedCode: "TASK6_MUTATION_016_UNRESOLVED_CONTRADICTION_SUPERSEDED_CONFIRMED" },
  { number: 17, operator: "semantic-contract-017-removal-of-memory-schema-tenant-project-timestamps-policy", expectedCode: "TASK6_MUTATION_017_REMOVAL_OF_MEMORY_SCHEMA_TENANT_PROJECT_TIMESTAMPS_POLICY" },
  { number: 18, operator: "semantic-contract-018-memory-persist-idempotent-hit-reporting-complete-while-cache", expectedCode: "TASK6_MUTATION_018_MEMORY_PERSIST_IDEMPOTENT_HIT_REPORTING_COMPLETE_WHILE_CACHE" },
  { number: 19, operator: "semantic-contract-019-mm-idempotent-hit-skipping-record-complete-cache-pending", expectedCode: "TASK6_MUTATION_019_MM_IDEMPOTENT_HIT_SKIPPING_RECORD_COMPLETE_CACHE_PENDING" },
  { number: 20, operator: "semantic-contract-020-memory-ack-without-invalidation-or-verified-durable-cache", expectedCode: "TASK6_MUTATION_020_MEMORY_ACK_WITHOUT_INVALIDATION_OR_VERIFIED_DURABLE_CACHE" },
  { number: 21, operator: "semantic-contract-021-old-originating-run-cancel-repeatedly-cancelling-mandatory-commit", expectedCode: "TASK6_MUTATION_021_OLD_ORIGINATING_RUN_CANCEL_REPEATEDLY_CANCELLING_MANDATORY_COMMIT" },
  { number: 22, operator: "semantic-contract-022-rb-bypassing-authorization-transaction-lookup-reversibility-external-inventory", expectedCode: "TASK6_MUTATION_022_RB_BYPASSING_AUTHORIZATION_TRANSACTION_LOOKUP_REVERSIBILITY_EXTERNAL_INVENTORY" },
  { number: 23, operator: "semantic-contract-023-later-overlap-full-rollback-or-irreversible-effect-global", expectedCode: "TASK6_MUTATION_023_LATER_OVERLAP_FULL_ROLLBACK_OR_IRREVERSIBLE_EFFECT_GLOBAL" },
  { number: 24, operator: "semantic-contract-024-compensation-only-forced-through-c-or-rejected-solely", expectedCode: "TASK6_MUTATION_024_COMPENSATION_ONLY_FORCED_THROUGH_C_OR_REJECTED_SOLELY" },
  { number: 25, operator: "semantic-contract-025-rollback-compensation-unknown-blind-write-retry-success-rather", expectedCode: "TASK6_MUTATION_025_ROLLBACK_COMPENSATION_UNKNOWN_BLIND_WRITE_RETRY_SUCCESS_RATHER" },
  { number: 26, operator: "semantic-contract-026-rb-direct-canonical-write-second-cm100-guessed-c", expectedCode: "TASK6_MUTATION_026_RB_DIRECT_CANONICAL_WRITE_SECOND_CM100_GUESSED_C" },
  { number: 27, operator: "semantic-contract-027-rb-brr-c-request-missing-renaming-adding-any", expectedCode: "TASK6_MUTATION_027_RB_BRR_C_REQUEST_MISSING_RENAMING_ADDING_ANY" },
  { number: 28, operator: "semantic-contract-028-preview-ready-mapped-to-saga-terminal-or-lacking", expectedCode: "TASK6_MUTATION_028_PREVIEW_READY_MAPPED_TO_SAGA_TERMINAL_OR_LACKING" },
  { number: 29, operator: "semantic-contract-029-cancel-after-verified-rb-local-commit-cancelled-or", expectedCode: "TASK6_MUTATION_029_CANCEL_AFTER_VERIFIED_RB_LOCAL_COMMIT_CANCELLED_OR" },
  { number: 30, operator: "semantic-contract-030-verified-rb-local-commit-omitted-from-later-indeterminate", expectedCode: "TASK6_MUTATION_030_VERIFIED_RB_LOCAL_COMMIT_OMITTED_FROM_LATER_INDETERMINATE" },
  { number: 31, operator: "semantic-contract-031-brf-stale-unknown-mapping-compile", expectedCode: "TASK6_MUTATION_031_BRF_STALE_UNKNOWN_MAPPING_COMPILE" },
  { number: 32, operator: "semantic-contract-032-brf-code-owned-detached-region-overwrite-sync-success", expectedCode: "TASK6_MUTATION_032_BRF_CODE_OWNED_DETACHED_REGION_OVERWRITE_SYNC_SUCCESS" },
  { number: 33, operator: "semantic-contract-033-normative-dropped-unsupported-feature-code-commit-without-bound", expectedCode: "TASK6_MUTATION_033_NORMATIVE_DROPPED_UNSUPPORTED_FEATURE_CODE_COMMIT_WITHOUT_BOUND" },
  { number: 34, operator: "semantic-contract-034-code-preview-falling-through-without-durable-code-approval", expectedCode: "TASK6_MUTATION_034_CODE_PREVIEW_FALLING_THROUGH_WITHOUT_DURABLE_CODE_APPROVAL" },
  { number: 35, operator: "semantic-contract-035-approval-revoked-expired-hash-changed-between-decision-and", expectedCode: "TASK6_MUTATION_035_APPROVAL_REVOKED_EXPIRED_HASH_CHANGED_BETWEEN_DECISION_AND" },
  { number: 36, operator: "semantic-contract-036-code-commit-before-validation-approval-reauthorization-final-resource", expectedCode: "TASK6_MUTATION_036_CODE_COMMIT_BEFORE_VALIDATION_APPROVAL_REAUTHORIZATION_FINAL_RESOURCE" },
  { number: 37, operator: "semantic-contract-037-repo-permit-unknown-commit-or-cancel-after-permit", expectedCode: "TASK6_MUTATION_037_REPO_PERMIT_UNKNOWN_COMMIT_OR_CANCEL_AFTER_PERMIT" },
  { number: 38, operator: "semantic-contract-038-code-unknown-new-key-blind-retry", expectedCode: "TASK6_MUTATION_038_CODE_UNKNOWN_NEW_KEY_BLIND_RETRY" },
  { number: 39, operator: "semantic-contract-039-crash-after-code-commit-before-mapping-outbox-persistence", expectedCode: "TASK6_MUTATION_039_CRASH_AFTER_CODE_COMMIT_BEFORE_MAPPING_OUTBOX_PERSISTENCE" },
  { number: 40, operator: "semantic-contract-040-mapping-claim-update-before-verified-same-payload-mapping", expectedCode: "TASK6_MUTATION_040_MAPPING_CLAIM_UPDATE_BEFORE_VERIFIED_SAME_PAYLOAD_MAPPING" },
  { number: 41, operator: "semantic-contract-041-mapping-outbox-unknown-blind-ensure-or-found-different", expectedCode: "TASK6_MUTATION_041_MAPPING_OUTBOX_UNKNOWN_BLIND_ENSURE_OR_FOUND_DIFFERENT" },
  { number: 42, operator: "semantic-contract-042-code-committed-mapping-failed-unknown-succeeded", expectedCode: "TASK6_MUTATION_042_CODE_COMMITTED_MAPPING_FAILED_UNKNOWN_SUCCEEDED" },
  { number: 43, operator: "semantic-contract-043-brf-compensation-unknown-blind-compensation-write-or-missing", expectedCode: "TASK6_MUTATION_043_BRF_COMPENSATION_UNKNOWN_BLIND_COMPENSATION_WRITE_OR_MISSING" },
  { number: 44, operator: "semantic-contract-044-compensated-code-omitted-from-compensatedresources-receipt-ids-or", expectedCode: "TASK6_MUTATION_044_COMPENSATED_CODE_OMITTED_FROM_COMPENSATEDRESOURCES_RECEIPT_IDS_OR" },
  { number: 45, operator: "semantic-contract-045-explicit-detach-without-authority-cas-receipt-cache-invalidation", expectedCode: "TASK6_MUTATION_045_EXPLICIT_DETACH_WITHOUT_AUTHORITY_CAS_RECEIPT_CACHE_INVALIDATION" },
  { number: 46, operator: "semantic-contract-046-brr-screenshot-only-delta-exact-reverse-patch", expectedCode: "TASK6_MUTATION_046_BRR_SCREENSHOT_ONLY_DELTA_EXACT_REVERSE_PATCH" },
  { number: 47, operator: "semantic-contract-047-multiple-legal-reverse-transforms-bypassing-selection-or-unsupported", expectedCode: "TASK6_MUTATION_047_MULTIPLE_LEGAL_REVERSE_TRANSFORMS_BYPASSING_SELECTION_OR_UNSUPPORTED" },
  { number: 48, operator: "semantic-contract-048-design-owned-conflict-or-detached-no-sync-reverse", expectedCode: "TASK6_MUTATION_048_DESIGN_OWNED_CONFLICT_OR_DETACHED_NO_SYNC_REVERSE" },
  { number: 49, operator: "semantic-contract-049-brr-ownership-without-evidence-backed-ownershipresolutionrecord-or-illegal", expectedCode: "TASK6_MUTATION_049_BRR_OWNERSHIP_WITHOUT_EVIDENCE_BACKED_OWNERSHIPRESOLUTIONRECORD_OR_ILLEGAL" },
  { number: 50, operator: "semantic-contract-050-brr-detach-transfer-draft-instead-of-governance-authority", expectedCode: "TASK6_MUTATION_050_BRR_DETACH_TRANSFER_DRAFT_INSTEAD_OF_GOVERNANCE_AUTHORITY" },
  { number: 51, operator: "semantic-contract-051-brr-mapping-claim-update-before-verified-full-c", expectedCode: "TASK6_MUTATION_051_BRR_MAPPING_CLAIM_UPDATE_BEFORE_VERIFIED_FULL_C" },
  { number: 52, operator: "semantic-contract-052-brr-direct-canonical-write-c-bypass-prose-or", expectedCode: "TASK6_MUTATION_052_BRR_DIRECT_CANONICAL_WRITE_C_BYPASS_PROSE_OR" },
  { number: 53, operator: "semantic-contract-053-pause-cancel-steer-reconnect-bypass-of-a-control", expectedCode: "TASK6_MUTATION_053_PAUSE_CANCEL_STEER_RECONNECT_BYPASS_OF_A_CONTROL" },
  { number: 54, operator: "scene-reorder-edge", expectedCode: "TASK6_EDGE_ORDER_MISMATCH" },
  { number: 55, operator: "graph-arrow-through-load-validate", expectedCode: "TASK6_SCENE_QUALITY_MISMATCH" },
  { number: 56, operator: "semantic-contract-056-detached-no-sync-transform-selection-or-mixed-reportable", expectedCode: "TASK6_MUTATION_056_DETACHED_NO_SYNC_TRANSFORM_SELECTION_OR_MIXED_REPORTABLE" },
  { number: 57, operator: "semantic-contract-057-any-loop-whose-from-lacks-the-literal-budgetlabel", expectedCode: "TASK6_MUTATION_057_ANY_LOOP_WHOSE_FROM_LACKS_THE_LITERAL_BUDGETLABEL" },
  { number: 58, operator: "semantic-contract-058-brf-brr-mapping-retry-exhaustion-reaching-a-mapping", expectedCode: "TASK6_MUTATION_058_BRF_BRR_MAPPING_RETRY_EXHAUSTION_REACHING_A_MAPPING" },
  { number: 59, operator: "semantic-contract-059-cache-queue-unknown-pending-retry-ack-without-receipt", expectedCode: "TASK6_MUTATION_059_CACHE_QUEUE_UNKNOWN_PENDING_RETRY_ACK_WITHOUT_RECEIPT" },
  { number: 60, operator: "semantic-contract-060-rb-c-committed-receipt-mismatch-unknown-failed-compensation", expectedCode: "TASK6_MUTATION_060_RB_C_COMMITTED_RECEIPT_MISMATCH_UNKNOWN_FAILED_COMPENSATION" },
  { number: 61, operator: "semantic-contract-061-any-paused-delivery-or-lease-lost-observation-missing", expectedCode: "TASK6_MUTATION_061_ANY_PAUSED_DELIVERY_OR_LEASE_LOST_OBSERVATION_MISSING" },
  { number: 62, operator: "semantic-contract-062-rb-brf-brr-cancel-delivery-cancelled-or-any", expectedCode: "TASK6_MUTATION_062_RB_BRF_BRR_CANCEL_DELIVERY_CANCELLED_OR_ANY" },
  { number: 63, operator: "semantic-contract-063-any-graph-edge-from-delivery-retry-resume-replay", expectedCode: "TASK6_MUTATION_063_ANY_GRAPH_EDGE_FROM_DELIVERY_RETRY_RESUME_REPLAY" },
  { number: 64, operator: "semantic-contract-064-brf-compensate-code-bypassing-current-authority-expiry-head", expectedCode: "TASK6_MUTATION_064_BRF_COMPENSATE_CODE_BYPASSING_CURRENT_AUTHORITY_EXPIRY_HEAD" },
  { number: 65, operator: "semantic-contract-065-brr-repair-mapping-without-repair-authorized-exact-governance", expectedCode: "TASK6_MUTATION_065_BRR_REPAIR_MAPPING_WITHOUT_REPAIR_AUTHORIZED_EXACT_GOVERNANCE" },
  { number: 66, operator: "scene-retarget-edge", expectedCode: "TASK6_EDGE_ORDER_MISMATCH" },
  { number: 67, operator: "semantic-contract-067-a-typescript-code-fence-with-nonzero-brace-balance", expectedCode: "TASK6_MUTATION_067_A_TYPESCRIPT_CODE_FENCE_WITH_NONZERO_BRACE_BALANCE" },
  { number: 68, operator: "semantic-contract-068-mm-prior-result-record-complete-ack-pending-alg2", expectedCode: "TASK6_MUTATION_068_MM_PRIOR_RESULT_RECORD_COMPLETE_ACK_PENDING_ALG2" },
  { number: 69, operator: "semantic-contract-069-missing-renamed-deliveryinput-memoryenvelope-input-or-sagaenvelope-input", expectedCode: "TASK6_MUTATION_069_MISSING_RENAMED_DELIVERYINPUT_MEMORYENVELOPE_INPUT_OR_SAGAENVELOPE_INPUT" },
  { number: 70, operator: "semantic-contract-070-changed-payload-lineage-without-a-new-outbox-effect", expectedCode: "TASK6_MUTATION_070_CHANGED_PAYLOAD_LINEAGE_WITHOUT_A_NEW_OUTBOX_EFFECT" },
  { number: 71, operator: "semantic-contract-071-rb-found-not-committed-compensation-retry-lease-effect", expectedCode: "TASK6_MUTATION_071_RB_FOUND_NOT_COMMITTED_COMPENSATION_RETRY_LEASE_EFFECT" },
  { number: 72, operator: "semantic-contract-072-deletion-retargeting-duplication-or-reordering-of-the-second", expectedCode: "TASK6_MUTATION_072_DELETION_RETARGETING_DUPLICATION_OR_REORDERING_OF_THE_SECOND" },
  { number: 73, operator: "semantic-contract-073-brf-repo-permit-found-not-acquired-entering-the", expectedCode: "TASK6_MUTATION_073_BRF_REPO_PERMIT_FOUND_NOT_ACQUIRED_ENTERING_THE" },
  { number: 74, operator: "semantic-contract-074-top-level-or-mapping-claim-dead-lettered-hash", expectedCode: "TASK6_MUTATION_074_TOP_LEVEL_OR_MAPPING_CLAIM_DEAD_LETTERED_HASH" },
  { number: 75, operator: "semantic-contract-075-any-of-the-13-continuation-effects-including-a", expectedCode: "TASK6_MUTATION_075_ANY_OF_THE_13_CONTINUATION_EFFECTS_INCLUDING_A" },
  { number: 76, operator: "semantic-contract-076-mm-propose-require-confirmation-rb-selection-brf-loss", expectedCode: "TASK6_MUTATION_076_MM_PROPOSE_REQUIRE_CONFIRMATION_RB_SELECTION_BRF_LOSS" },
  { number: 77, operator: "semantic-contract-077-rb-compensation-only-no-external-effects-reaching-full", expectedCode: "TASK6_MUTATION_077_RB_COMPENSATION_ONLY_NO_EXTERNAL_EFFECTS_REACHING_FULL" },
  { number: 78, operator: "semantic-contract-078-brf-mixed-detached-or-brr-mixed-subset-truth", expectedCode: "TASK6_MUTATION_078_BRF_MIXED_DETACHED_OR_BRR_MIXED_SUBSET_TRUTH" },
  { number: 79, operator: "semantic-contract-079-resume-enqueue-persisting-another-resume-a-continuation-self", expectedCode: "TASK6_MUTATION_079_RESUME_ENQUEUE_PERSISTING_ANOTHER_RESUME_A_CONTINUATION_SELF" },
  { number: 80, operator: "semantic-contract-080-alg2-brf-code-branch-added-to-a-durable", expectedCode: "TASK6_MUTATION_080_ALG2_BRF_CODE_BRANCH_ADDED_TO_A_DURABLE" },
  { number: 81, operator: "semantic-contract-081-mm-cache-persist-checkpoint-retry-uncertainty-reaching-alg2", expectedCode: "TASK6_MUTATION_081_MM_CACHE_PERSIST_CHECKPOINT_RETRY_UNCERTAINTY_REACHING_ALG2" },
  { number: 82, operator: "semantic-contract-082-brf-code-retry-after-permit-acquired-rebuilding-lowering", expectedCode: "TASK6_MUTATION_082_BRF_CODE_RETRY_AFTER_PERMIT_ACQUIRED_REBUILDING_LOWERING" },
  { number: 83, operator: "semantic-contract-083-brr-c-indeterminate-or-design-commit-receipt-missing", expectedCode: "TASK6_MUTATION_083_BRR_C_INDETERMINATE_OR_DESIGN_COMMIT_RECEIPT_MISSING" },
  { number: 84, operator: "semantic-contract-084-brf-brr-internal-mapping-lease-held-not-ready", expectedCode: "TASK6_MUTATION_084_BRF_BRR_INTERNAL_MAPPING_LEASE_HELD_NOT_READY" },
  { number: 85, operator: "semantic-contract-085-any-of-the-four-retry-outbox-effects-absent", expectedCode: "TASK6_MUTATION_085_ANY_OF_THE_FOUR_RETRY_OUTBOX_EFFECTS_ABSENT" },
  { number: 86, operator: "semantic-contract-086-restorecontinuation-regressed-to-a-string-target-generic-command", expectedCode: "TASK6_MUTATION_086_RESTORECONTINUATION_REGRESSED_TO_A_STRING_TARGET_GENERIC_COMMAND" },
  { number: 87, operator: "semantic-contract-087-the-first-rb-compensation-from-compensation-only-restored", expectedCode: "TASK6_MUTATION_087_THE_FIRST_RB_COMPENSATION_FROM_COMPENSATION_ONLY_RESTORED" },
  { number: 88, operator: "semantic-contract-088-brf-brr-mapping-governance-found-not-updated-reaching", expectedCode: "TASK6_MUTATION_088_BRF_BRR_MAPPING_GOVERNANCE_FOUND_NOT_UPDATED_REACHING" },
  { number: 89, operator: "semantic-contract-089-top-level-or-mapping-already-acked-with-a", expectedCode: "TASK6_MUTATION_089_TOP_LEVEL_OR_MAPPING_ALREADY_ACKED_WITH_A" },
  { number: 90, operator: "semantic-contract-090-any-of-the-six-dlq-writers-lacking-atomic", expectedCode: "TASK6_MUTATION_090_ANY_OF_THE_SIX_DLQ_WRITERS_LACKING_ATOMIC" },
  { number: 91, operator: "semantic-contract-091-mm-expire-record-expired-dependency-confirmation-timeout-or", expectedCode: "TASK6_MUTATION_091_MM_EXPIRE_RECORD_EXPIRED_DEPENDENCY_CONFIRMATION_TIMEOUT_OR" },
  { number: 92, operator: "graph-memory-contradiction-none-to-supersession", expectedCode: "TASK6_MUTATION_092_MODEL_ONLY_PROPOSED_OR_DUPLICATE_LINEAGE_REACHING_CONFIRMED" },
  { number: 93, operator: "semantic-contract-093-any-take-over-requested-path-reaching-a-checkpoint", expectedCode: "TASK6_MUTATION_093_ANY_TAKE_OVER_REQUESTED_PATH_REACHING_A_CHECKPOINT" },
  { number: 94, operator: "semantic-contract-094-rb-brr-c-preview-ready-entering-an-awaiting", expectedCode: "TASK6_MUTATION_094_RB_BRR_C_PREVIEW_READY_ENTERING_AN_AWAITING" },
  { number: 95, operator: "semantic-contract-095-unsupported-custom-logic-reaching-reverse-draft-c-without", expectedCode: "TASK6_MUTATION_095_UNSUPPORTED_CUSTOM_LOGIC_REACHING_REVERSE_DRAFT_C_WITHOUT" },
  { number: 96, operator: "semantic-contract-096-brr-governance-receipt-resume-targeting-a-mid-saga", expectedCode: "TASK6_MUTATION_096_BRR_GOVERNANCE_RECEIPT_RESUME_TARGETING_A_MID_SAGA" },
  { number: 97, operator: "semantic-contract-097-mm-ack-retry-reconcile-using-generic-exhausted-creating", expectedCode: "TASK6_MUTATION_097_MM_ACK_RETRY_RECONCILE_USING_GENERIC_EXHAUSTED_CREATING" },
  { number: 98, operator: "semantic-contract-098-brf-brr-mapping-ack-unknown-definitely-not-acked", expectedCode: "TASK6_MUTATION_098_BRF_BRR_MAPPING_ACK_UNKNOWN_DEFINITELY_NOT_ACKED" },
  { number: 99, operator: "semantic-contract-099-mm-unresolved-contradiction-reaching-receipt-free-conflict-or", expectedCode: "TASK6_MUTATION_099_MM_UNRESOLVED_CONTRADICTION_REACHING_RECEIPT_FREE_CONFLICT_OR" },
  { number: 100, operator: "semantic-contract-100-existing-proposal-reject-cancel-or-control-fence-cancel", expectedCode: "TASK6_MUTATION_100_EXISTING_PROPOSAL_REJECT_CANCEL_OR_CONTROL_FENCE_CANCEL" },
  { number: 101, operator: "semantic-contract-101-brr-mapping-governance-stale-new-request-new-effect", expectedCode: "TASK6_MUTATION_101_BRR_MAPPING_GOVERNANCE_STALE_NEW_REQUEST_NEW_EFFECT" },
  { number: 102, operator: "semantic-contract-102-canonical-effect-identity-omitting-reordering-tenantid-projectid-or", expectedCode: "TASK6_MUTATION_102_CANONICAL_EFFECT_IDENTITY_OMITTING_REORDERING_TENANTID_PROJECTID_OR" },
  { number: 103, operator: "semantic-contract-103-any-of-the-30-task6-exhausted-schedule-restore", expectedCode: "TASK6_MUTATION_103_ANY_OF_THE_30_TASK6_EXHAUSTED_SCHEDULE_RESTORE" },
  { number: 104, operator: "semantic-contract-104-rb-compensated-partial-compensationphase-after-local-commit-effects", expectedCode: "TASK6_MUTATION_104_RB_COMPENSATED_PARTIAL_COMPENSATIONPHASE_AFTER_LOCAL_COMMIT_EFFECTS" },
  { number: 105, operator: "semantic-contract-105-brf-post-code-commit-partial-omitting-coderevision-pre", expectedCode: "TASK6_MUTATION_105_BRF_POST_CODE_COMMIT_PARTIAL_OMITTING_CODEREVISION_PRE" },
  { number: 106, operator: "semantic-contract-106-brr-post-c-partial-omitting-canonical-design-commit", expectedCode: "TASK6_MUTATION_106_BRR_POST_C_PARTIAL_OMITTING_CANONICAL_DESIGN_COMMIT" },
  { number: 107, operator: "semantic-contract-107-brf-or-brr-retry-mapping-targeting-a-claim", expectedCode: "TASK6_MUTATION_107_BRF_OR_BRR_RETRY_MAPPING_TARGETING_A_CLAIM" },
  { number: 108, operator: "semantic-contract-108-any-of-the-18-task6-outcome-truth-contracts", expectedCode: "TASK6_MUTATION_108_ANY_OF_THE_18_TASK6_OUTCOME_TRUTH_CONTRACTS" },
  { number: 109, operator: "semantic-contract-109-resume-steer-reconnect-reauthorize-cancel-delivery-timeout-accepted", expectedCode: "TASK6_MUTATION_109_RESUME_STEER_RECONNECT_REAUTHORIZE_CANCEL_DELIVERY_TIMEOUT_ACCEPTED" },
  { number: 110, operator: "semantic-contract-110-an-rb-brf-brr-human-c-preview-wait", expectedCode: "TASK6_MUTATION_110_AN_RB_BRF_BRR_HUMAN_C_PREVIEW_WAIT" },
  { number: 111, operator: "semantic-contract-111-mm-post-persist-cache-policy-denial-permanent-failure", expectedCode: "TASK6_MUTATION_111_MM_POST_PERSIST_CACHE_POLICY_DENIAL_PERMANENT_FAILURE" },
  { number: 112, operator: "semantic-contract-112-rb-brf-brr-precommit-indeterminate-carrying-commit-version", expectedCode: "TASK6_MUTATION_112_RB_BRF_BRR_PRECOMMIT_INDETERMINATE_CARRYING_COMMIT_VERSION" },
  { number: 113, operator: "semantic-contract-113-a-brf-brr-conflict-failed-cancelled-outcome-with", expectedCode: "TASK6_MUTATION_113_A_BRF_BRR_CONFLICT_FAILED_CANCELLED_OUTCOME_WITH" },
  { number: 114, operator: "runtime-canonical-commit-truth-phase-legality", expectedCode: "TASK6_MUTATION_114_A_PARALLEL_OUTER_CANONICALVERSIONCHANGED_FIELD_A_PRE" },
  { number: 115, operator: "semantic-contract-115-task-6-locally-redeclaring-wrapping-narrowing-the-task", expectedCode: "TASK6_MUTATION_115_TASK_6_LOCALLY_REDECLARING_WRAPPING_NARROWING_THE_TASK" },
  { number: 116, operator: "semantic-contract-116-missing-deliverysettlement-settlement-receipts-a-returned-projection-using", expectedCode: "TASK6_MUTATION_116_MISSING_DELIVERYSETTLEMENT_SETTLEMENT_RECEIPTS_A_RETURNED_PROJECTION_USING" },
  { number: 117, operator: "semantic-contract-117-resume-token-control-request-restore-continuation-missing-any", expectedCode: "TASK6_MUTATION_117_RESUME_TOKEN_CONTROL_REQUEST_RESTORE_CONTINUATION_MISSING_ANY" },
  { number: 118, operator: "semantic-contract-118-mapping-governance-key-cas-lookup-receipt-hash-omitting", expectedCode: "TASK6_MUTATION_118_MAPPING_GOVERNANCE_KEY_CAS_LOOKUP_RECEIPT_HASH_OMITTING" },
  { number: 119, operator: "semantic-contract-119-any-of-the-exact-30-exhausted-schedule-restore", expectedCode: "TASK6_MUTATION_119_ANY_OF_THE_EXACT_30_EXHAUSTED_SCHEDULE_RESTORE" },
  { number: 120, operator: "semantic-contract-120-any-of-the-exact-35-task6-effect-result", expectedCode: "TASK6_MUTATION_120_ANY_OF_THE_EXACT_35_TASK6_EFFECT_RESULT" },
  { number: 121, operator: "graph-nondecision-outdegree-retarget", expectedCode: "TASK6_NONDECISION_CONTRACT_MISMATCH" },
  { number: 122, operator: "scene-reorder-edge", expectedCode: "TASK6_EDGE_ORDER_MISMATCH" },
  { number: 123, operator: "graph-add-exact-sink-egress", expectedCode: "TASK6_SINK_HAS_EGRESS" },
  { number: 124, operator: "semantic-contract-124-any-top-level-result-receipt-lookup-mismatch-returning", expectedCode: "TASK6_MUTATION_124_ANY_TOP_LEVEL_RESULT_RECEIPT_LOOKUP_MISMATCH_RETURNING" },
  { number: 125, operator: "semantic-contract-125-any-take-over-found-guard-entering-restore-dispatch", expectedCode: "TASK6_MUTATION_125_ANY_TAKE_OVER_FOUND_GUARD_ENTERING_RESTORE_DISPATCH" },
  { number: 126, operator: "semantic-contract-126-brr-mapping-outbox-claim-unknown-retrying-the-write", expectedCode: "TASK6_MUTATION_126_BRR_MAPPING_OUTBOX_CLAIM_UNKNOWN_RETRYING_THE_WRITE" },
  { number: 127, operator: "semantic-contract-127-brr-mapping-outbox-claim-mismatch-read-write-exhaustion", expectedCode: "TASK6_MUTATION_127_BRR_MAPPING_OUTBOX_CLAIM_MISMATCH_READ_WRITE_EXHAUSTION" },
  { number: 128, operator: "semantic-contract-128-any-post-code-brf-outbox-governance-ack-remainder", expectedCode: "TASK6_MUTATION_128_ANY_POST_CODE_BRF_OUTBOX_GOVERNANCE_ACK_REMAINDER" },
  { number: 129, operator: "semantic-contract-129-a-generic-command-kind-accepted-in-place-of", expectedCode: "TASK6_MUTATION_129_A_GENERIC_COMMAND_KIND_ACCEPTED_IN_PLACE_OF" },
  { number: 130, operator: "semantic-contract-130-deliveryinput-expressed-with-optional-request-arms-multiple-no", expectedCode: "TASK6_MUTATION_130_DELIVERYINPUT_EXPRESSED_WITH_OPTIONAL_REQUEST_ARMS_MULTIPLE_NO" },
  { number: 131, operator: "semantic-contract-131-a-pending-envelope-proof-requiring-a-future-concrete", expectedCode: "TASK6_MUTATION_131_A_PENDING_ENVELOPE_PROOF_REQUIRING_A_FUTURE_CONCRETE" },
  { number: 132, operator: "semantic-contract-132-a-resumable-control-request-accepted-without-exact-prior", expectedCode: "TASK6_MUTATION_132_A_RESUMABLE_CONTROL_REQUEST_ACCEPTED_WITHOUT_EXACT_PRIOR" },
  { number: 133, operator: "semantic-contract-133-pending-decision-proof-verify-ack-pending-or-unknown", expectedCode: "TASK6_MUTATION_133_PENDING_DECISION_PROOF_VERIFY_ACK_PENDING_OR_UNKNOWN" },
  { number: 134, operator: "semantic-contract-134-an-outer-result-envelope-duplicating-resourcestates-recovery-alongside", expectedCode: "TASK6_MUTATION_134_AN_OUTER_RESULT_ENVELOPE_DUPLICATING_RESOURCESTATES_RECOVERY_ALONGSIDE" },
  { number: 135, operator: "semantic-contract-135-brf-succeeded-without-exact-permit-transaction-payload-receipt", expectedCode: "TASK6_MUTATION_135_BRF_SUCCEEDED_WITHOUT_EXACT_PERMIT_TRANSACTION_PAYLOAD_RECEIPT" },
  { number: 136, operator: "semantic-contract-136-brr-succeeded-without-exact-c-canonical-id-version", expectedCode: "TASK6_MUTATION_136_BRR_SUCCEEDED_WITHOUT_EXACT_C_CANONICAL_ID_VERSION" },
  { number: 137, operator: "semantic-contract-137-rb-no-local-commit-indeterminate-using-unresolved-post", expectedCode: "TASK6_MUTATION_137_RB_NO_LOCAL_COMMIT_INDETERMINATE_USING_UNRESOLVED_POST" },
  { number: 138, operator: "semantic-contract-138-brr-phase-0-indeterminate-using-unresolved-truth-phase", expectedCode: "TASK6_MUTATION_138_BRR_PHASE_0_INDETERMINATE_USING_UNRESOLVED_TRUTH_PHASE" },
  { number: 139, operator: "semantic-contract-139-mm-cache-queue-continuation-integrity-mismatch-after-persistence", expectedCode: "TASK6_MUTATION_139_MM_CACHE_QUEUE_CONTINUATION_INTEGRITY_MISMATCH_AFTER_PERSISTENCE" },
  { number: 140, operator: "semantic-contract-140-governance-operation-mapping-ids-duplicated-in-a-contradictory", expectedCode: "TASK6_MUTATION_140_GOVERNANCE_OPERATION_MAPPING_IDS_DUPLICATED_IN_A_CONTRADICTORY" },
  { number: 141, operator: "semantic-contract-141-an-acquired-brf-permit-missing-transaction-id-or", expectedCode: "TASK6_MUTATION_141_AN_ACQUIRED_BRF_PERMIT_MISSING_TRANSACTION_ID_OR" },
  { number: 142, operator: "semantic-contract-142-brr-top-level-canonicalcommittruth-and-nested-resourcetruth-designviac", expectedCode: "TASK6_MUTATION_142_BRR_TOP_LEVEL_CANONICALCOMMITTRUTH_AND_NESTED_RESOURCETRUTH_DESIGNVIAC" },
  { number: 143, operator: "semantic-contract-143-either-new-brr-mapping-outbox-claim-loop-missing", expectedCode: "TASK6_MUTATION_143_EITHER_NEW_BRR_MAPPING_OUTBOX_CLAIM_LOOP_MISSING" },
  { number: 144, operator: "semantic-contract-144-the-full-executable-graph-builder-omitting-any-declared", expectedCode: "TASK6_MUTATION_144_THE_FULL_EXECUTABLE_GRAPH_BUILDER_OMITTING_ANY_DECLARED" },
  { number: 145, operator: "semantic-contract-145-after-removing-every-declared-task-1-6-retry", expectedCode: "TASK6_MUTATION_145_AFTER_REMOVING_EVERY_DECLARED_TASK_1_6_RETRY" },
  { number: 146, operator: "semantic-contract-146-mm-start-accepting-confirm-proposal-or-reject-proposal", expectedCode: "TASK6_MUTATION_146_MM_START_ACCEPTING_CONFIRM_PROPOSAL_OR_REJECT_PROPOSAL" },
  { number: 147, operator: "semantic-contract-147-any-rb-c-preview-brf-code-approval-brr", expectedCode: "TASK6_MUTATION_147_ANY_RB_C_PREVIEW_BRF_CODE_APPROVAL_BRR" },
  { number: 148, operator: "graph-delivery-timeout-to-domain-rejected", expectedCode: "TASK6_MUTATION_148_CANCEL_DELIVERY_OR_TIMEOUT_DELIVERY_PROJECTING_A_DOMAIN" },
  { number: 149, operator: "semantic-contract-149-a-claimed-delivery-termination-admin-item-lacking-exact", expectedCode: "TASK6_MUTATION_149_A_CLAIMED_DELIVERY_TERMINATION_ADMIN_ITEM_LACKING_EXACT" },
  { number: 150, operator: "semantic-contract-150-an-rb-zero-effect-unauthorized-irreversible-cancelled-compensation", expectedCode: "TASK6_MUTATION_150_AN_RB_ZERO_EFFECT_UNAUTHORIZED_IRREVERSIBLE_CANCELLED_COMPENSATION" },
  { number: 151, operator: "semantic-contract-151-rb-postcommit-reauthorize-cancel-remaining-accept-residual-timeout", expectedCode: "TASK6_MUTATION_151_RB_POSTCOMMIT_REAUTHORIZE_CANCEL_REMAINING_ACCEPT_RESIDUAL_TIMEOUT" },
  { number: 152, operator: "semantic-contract-152-a-brf-phase-2-resource-carrying-committed-mapping", expectedCode: "TASK6_MUTATION_152_A_BRF_PHASE_2_RESOURCE_CARRYING_COMMITTED_MAPPING" },
  { number: 153, operator: "semantic-contract-153-a-brr-phase-2-resource-lacking-exact-c", expectedCode: "TASK6_MUTATION_153_A_BRR_PHASE_2_RESOURCE_LACKING_EXACT_C" },
  { number: 154, operator: "semantic-contract-154-a-precommit-brf-brr-detach-transfer-repair-receipt", expectedCode: "TASK6_MUTATION_154_A_PRECOMMIT_BRF_BRR_DETACH_TRANSFER_REPAIR_RECEIPT" },
  { number: 155, operator: "semantic-contract-155-an-internal-mapping-already-acked-dlq-hash-mismatch", expectedCode: "TASK6_MUTATION_155_AN_INTERNAL_MAPPING_ALREADY_ACKED_DLQ_HASH_MISMATCH" },
  { number: 156, operator: "semantic-contract-156-rb-full-selective-reintroducing-duplicate-commit-version-fields", expectedCode: "TASK6_MUTATION_156_RB_FULL_SELECTIVE_REINTRODUCING_DUPLICATE_COMMIT_VERSION_FIELDS" },
  { number: 157, operator: "semantic-contract-157-pre-unresolved-canonical-truth-accepting-canonicalcommithash-phase-0", expectedCode: "TASK6_MUTATION_157_PRE_UNRESOLVED_CANONICAL_TRUTH_ACCEPTING_CANONICALCOMMITHASH_PHASE_0" },
  { number: 158, operator: "semantic-contract-158-any-committed-code-design-mapping-alias-duplicating-ids", expectedCode: "TASK6_MUTATION_158_ANY_COMMITTED_CODE_DESIGN_MAPPING_ALIAS_DUPLICATING_IDS" },
  { number: 159, operator: "semantic-contract-159-pause-reconnect-reauthorize-enqueuing-the-same-human-restoreaction", expectedCode: "TASK6_MUTATION_159_PAUSE_RECONNECT_REAUTHORIZE_ENQUEUING_THE_SAME_HUMAN_RESTOREACTION" },
  { number: 160, operator: "semantic-contract-160-any-direct-resume-outbox-lease-fence-ingress-absent", expectedCode: "TASK6_MUTATION_160_ANY_DIRECT_RESUME_OUTBOX_LEASE_FENCE_INGRESS_ABSENT" },
  { number: 161, operator: "semantic-contract-161-a-legal-bounddeliveryterminationrequest-lacking-the-task6deliveryattemptoutput-delivery-admin", expectedCode: "TASK6_MUTATION_161_A_LEGAL_BOUNDDELIVERYTERMINATIONREQUEST_LACKING_THE_TASK6DELIVERYATTEMPTOUTPUT_DELIVERY_ADMIN" },
  { number: 162, operator: "semantic-contract-162-restorecontinuation-accepting-human-checkpoint-pending-proof-fields-on", expectedCode: "TASK6_MUTATION_162_RESTORECONTINUATION_ACCEPTING_HUMAN_CHECKPOINT_PENDING_PROOF_FIELDS_ON" },
  { number: 163, operator: "semantic-contract-163-task6-successor-command-contracts-drift-from-exact-71", expectedCode: "TASK6_MUTATION_163_TASK6_SUCCESSOR_COMMAND_CONTRACTS_DRIFT_FROM_EXACT_71" },
  { number: 164, operator: "semantic-contract-164-replay-or-writer-retry-hashing-delivery-metadata-into", expectedCode: "TASK6_MUTATION_164_REPLAY_OR_WRITER_RETRY_HASHING_DELIVERY_METADATA_INTO" },
  { number: 165, operator: "graph-remove-sole-nonroot-ingress", expectedCode: "TASK6_OWNED_SOURCE_UNREACHABLE" },
  { number: 166, operator: "semantic-contract-166-an-scc-oracle-requiring-exactly-one-backedge-a", expectedCode: "TASK6_MUTATION_166_AN_SCC_ORACLE_REQUIRING_EXACTLY_ONE_BACKEDGE_A" },
  { number: 167, operator: "semantic-contract-167-brf-code-mapping-truth-losing-any-legal-outbox", expectedCode: "TASK6_MUTATION_167_BRF_CODE_MAPPING_TRUTH_LOSING_ANY_LEGAL_OUTBOX" },
  { number: 168, operator: "semantic-contract-168-brr-atomic-outbox-mapping-settlement-remainder-truth-conflating", expectedCode: "TASK6_MUTATION_168_BRR_ATOMIC_OUTBOX_MAPPING_SETTLEMENT_REMAINDER_TRUTH_CONFLATING" },
  { number: 169, operator: "semantic-contract-169-internalmappingsettlementtruth-missing-internal-result-receipt-hash-or-its", expectedCode: "TASK6_MUTATION_169_INTERNALMAPPINGSETTLEMENTTRUTH_MISSING_INTERNAL_RESULT_RECEIPT_HASH_OR_ITS" },
  { number: 170, operator: "semantic-contract-170-rb-lookup-not-found-reaching-impossible-compensation-conflict", expectedCode: "TASK6_MUTATION_170_RB_LOOKUP_NOT_FOUND_REACHING_IMPOSSIBLE_COMPENSATION_CONFLICT" },
  { number: 171, operator: "semantic-contract-171-mm-envelope-schema-invalid-tenant-mismatch-hash-mismatch", expectedCode: "TASK6_MUTATION_171_MM_ENVELOPE_SCHEMA_INVALID_TENANT_MISMATCH_HASH_MISMATCH" },
  { number: 172, operator: "semantic-contract-172-brf-brr-succeeded-with-mappingdelivery-state-ack-pending", expectedCode: "TASK6_MUTATION_172_BRF_BRR_SUCCEEDED_WITH_MAPPINGDELIVERY_STATE_ACK_PENDING" },
  { number: 173, operator: "semantic-contract-173-brf-brr-fresh-mapping-commit-conflict-no-commit", expectedCode: "TASK6_MUTATION_173_BRF_BRR_FRESH_MAPPING_COMMIT_CONFLICT_NO_COMMIT" },
  { number: 174, operator: "semantic-contract-174-internalmappingsettlementtruth-ack-pending-collapsing-write-exhaustion-with-lookup", expectedCode: "TASK6_MUTATION_174_INTERNALMAPPINGSETTLEMENTTRUTH_ACK_PENDING_COLLAPSING_WRITE_EXHAUSTION_WITH_LOOKUP" },
  { number: 175, operator: "semantic-contract-175-any-machine-routing-delivered-sagastartcommand-kind-replay-back", expectedCode: "TASK6_MUTATION_175_ANY_MACHINE_ROUTING_DELIVERED_SAGASTARTCOMMAND_KIND_REPLAY_BACK" },
  { number: 176, operator: "semantic-contract-176-alg2-mm-envelope-integrity-prepare-persisting-or-carrying", expectedCode: "TASK6_MUTATION_176_ALG2_MM_ENVELOPE_INTEGRITY_PREPARE_PERSISTING_OR_CARRYING" },
  { number: 177, operator: "semantic-contract-177-a-brf-pre-code-detached-only-governance-cas", expectedCode: "TASK6_MUTATION_177_A_BRF_PRE_CODE_DETACHED_ONLY_GOVERNANCE_CAS" },
  { number: 178, operator: "semantic-contract-178-any-removed-unproduced-restore-action-mm-result-receipt", expectedCode: "TASK6_MUTATION_178_ANY_REMOVED_UNPRODUCED_RESTORE_ACTION_MM_RESULT_RECEIPT" },
  { number: 179, operator: "semantic-contract-179-task6startcommand-or-deliveryinput-start-owning-duplicate-domain-envelope", expectedCode: "TASK6_MUTATION_179_TASK6STARTCOMMAND_OR_DELIVERYINPUT_START_OWNING_DUPLICATE_DOMAIN_ENVELOPE" },
  { number: 180, operator: "semantic-contract-180-brf-brr-internal-result-router-conflating-dead-lettered", expectedCode: "TASK6_MUTATION_180_BRF_BRR_INTERNAL_RESULT_ROUTER_CONFLATING_DEAD_LETTERED" },
  { number: 181, operator: "semantic-contract-181-either-brf-brr-phase-index-succeeded-ack-pending", expectedCode: "TASK6_MUTATION_181_EITHER_BRF_BRR_PHASE_INDEX_SUCCEEDED_ACK_PENDING" },
  { number: 182, operator: "semantic-contract-182-brf-brr-permanent-failure-no-commit-or-found", expectedCode: "TASK6_MUTATION_182_BRF_BRR_PERMANENT_FAILURE_NO_COMMIT_OR_FOUND" },
  { number: 183, operator: "semantic-contract-183-brf-brr-mapping-ack-permanent-failure-with-receipt", expectedCode: "TASK6_MUTATION_183_BRF_BRR_MAPPING_ACK_PERMANENT_FAILURE_WITH_RECEIPT" },
  { number: 184, operator: "semantic-contract-184-either-mapping-ack-recovery-being-a-direct-middle", expectedCode: "TASK6_MUTATION_184_EITHER_MAPPING_ACK_RECOVERY_BEING_A_DIRECT_MIDDLE" },
  { number: 185, operator: "semantic-contract-185-either-brf-governance-reconcile-producer-path-exhausted-schedule", expectedCode: "TASK6_MUTATION_185_EITHER_BRF_GOVERNANCE_RECONCILE_PRODUCER_PATH_EXHAUSTED_SCHEDULE" },
  { number: 186, operator: "semantic-contract-186-brr-mapping-claim-hash-mismatch-losing-canonicalcommitid-versionid", expectedCode: "TASK6_MUTATION_186_BRR_MAPPING_CLAIM_HASH_MISMATCH_LOSING_CANONICALCOMMITID_VERSIONID" },
  { number: 187, operator: "semantic-contract-187-any-declared-derived-count-drifting-from-exact-175", expectedCode: "TASK6_MUTATION_187_ANY_DECLARED_DERIVED_COUNT_DRIFTING_FROM_EXACT_175" },
  { number: 188, operator: "scene-parameterized-full-self-audit", expectedCode: "TASK6_RESULT_GATE_BASELINE_BINDINGS_MISMATCH" },
  { number: 189, operator: "semantic-contract-189-a-deliveryinput-restore-source-action-control-request-envelope", expectedCode: "TASK6_MUTATION_189_A_DELIVERYINPUT_RESTORE_SOURCE_ACTION_CONTROL_REQUEST_ENVELOPE" },
  { number: 190, operator: "semantic-contract-190-an-authorized-delivered-replay-reaching-ordinary-prior-result", expectedCode: "TASK6_MUTATION_190_AN_AUTHORIZED_DELIVERED_REPLAY_REACHING_ORDINARY_PRIOR_RESULT" },
  { number: 191, operator: "semantic-contract-191-deliveryenvelopehash-reduced-to-hash-payload-omitting-any-field", expectedCode: "TASK6_MUTATION_191_DELIVERYENVELOPEHASH_REDUCED_TO_HASH_PAYLOAD_OMITTING_ANY_FIELD" },
  { number: 192, operator: "semantic-contract-192-internal-mapping-conflict-reaching-recovery-partial-before-immutable", expectedCode: "TASK6_MUTATION_192_INTERNAL_MAPPING_CONFLICT_REACHING_RECOVERY_PARTIAL_BEFORE_IMMUTABLE" },
  { number: 193, operator: "semantic-contract-193-brf-repository-permit-unknown-read-exhaustion-fabricated-as", expectedCode: "TASK6_MUTATION_193_BRF_REPOSITORY_PERMIT_UNKNOWN_READ_EXHAUSTION_FABRICATED_AS" },
  { number: 194, operator: "semantic-contract-194-mm-post-persist-permanent-failure-lacking-the-exact", expectedCode: "TASK6_MUTATION_194_MM_POST_PERSIST_PERMANENT_FAILURE_LACKING_THE_EXACT" },
  { number: 195, operator: "semantic-contract-195-rb-postcommit-compensation-reauthorization-cancel-remaining-accept-residual", expectedCode: "TASK6_MUTATION_195_RB_POSTCOMMIT_COMPENSATION_REAUTHORIZATION_CANCEL_REMAINING_ACCEPT_RESIDUAL" },
  { number: 196, operator: "semantic-contract-196-brr-governance-reconciliation-switching-pre-c-commit-post", expectedCode: "TASK6_MUTATION_196_BRR_GOVERNANCE_RECONCILIATION_SWITCHING_PRE_C_COMMIT_POST" },
  { number: 197, operator: "semantic-contract-197-phase-2-accepting-committed-mapping-ack-permanent-failure", expectedCode: "TASK6_MUTATION_197_PHASE_2_ACCEPTING_COMMITTED_MAPPING_ACK_PERMANENT_FAILURE" },
  { number: 198, operator: "semantic-contract-198-brf-compensated-found-compensated-reaching-partial-without-the", expectedCode: "TASK6_MUTATION_198_BRF_COMPENSATED_FOUND_COMPENSATED_REACHING_PARTIAL_WITHOUT_THE" },
  { number: 199, operator: "semantic-contract-199-a-remainder-nonzero-subset-decision-reaching-success-partial", expectedCode: "TASK6_MUTATION_199_A_REMAINDER_NONZERO_SUBSET_DECISION_REACHING_SUCCESS_PARTIAL" },
  { number: 200, operator: "semantic-contract-200-pending-ack-reconcile-reusing-the-prior-domain-result", expectedCode: "TASK6_MUTATION_200_PENDING_ACK_RECONCILE_REUSING_THE_PRIOR_DOMAIN_RESULT" },
  { number: 201, operator: "semantic-contract-201-mapping-ack-recovery-accepting-client-owned-hydrated-receipts", expectedCode: "TASK6_MUTATION_201_MAPPING_ACK_RECOVERY_ACCEPTING_CLIENT_OWNED_HYDRATED_RECEIPTS" },
  { number: 202, operator: "semantic-contract-202-a-published-recovery-capability-containing-future-outer-result", expectedCode: "TASK6_MUTATION_202_A_PUBLISHED_RECOVERY_CAPABILITY_CONTAINING_FUTURE_OUTER_RESULT" },
  { number: 203, operator: "semantic-contract-203-domain-recovery-hydration-failing-command-discriminated-phase-cause", expectedCode: "TASK6_MUTATION_203_DOMAIN_RECOVERY_HYDRATION_FAILING_COMMAND_DISCRIMINATED_PHASE_CAUSE" },
  { number: 204, operator: "semantic-contract-204-accept-partial-cancel-recovery-trusting-a-caller-supplied", expectedCode: "TASK6_MUTATION_204_ACCEPT_PARTIAL_CANCEL_RECOVERY_TRUSTING_A_CALLER_SUPPLIED" },
  { number: 205, operator: "semantic-contract-205-causal-rollback-scheduling-without-a-durable-verified-causalrollbackplanreceipt", expectedCode: "TASK6_MUTATION_205_CAUSAL_ROLLBACK_SCHEDULING_WITHOUT_A_DURABLE_VERIFIED_CAUSALROLLBACKPLANRECEIPT" },
  { number: 206, operator: "semantic-contract-206-retry-mapping-published-for-phase-0-1-3", expectedCode: "TASK6_MUTATION_206_RETRY_MAPPING_PUBLISHED_FOR_PHASE_0_1_3" },
  { number: 207, operator: "semantic-contract-207-an-external-recovery-intent-issuance-reject-exhaustion-node", expectedCode: "TASK6_MUTATION_207_AN_EXTERNAL_RECOVERY_INTENT_ISSUANCE_REJECT_EXHAUSTION_NODE" },
  { number: 208, operator: "semantic-contract-208-external-mapping-domain-recovery-generation-accepted-other-than", expectedCode: "TASK6_MUTATION_208_EXTERNAL_MAPPING_DOMAIN_RECOVERY_GENERATION_ACCEPTED_OTHER_THAN" },
  { number: 209, operator: "semantic-contract-209-brf-repository-permit-reconciliation-using-the-generic-continuation", expectedCode: "TASK6_MUTATION_209_BRF_REPOSITORY_PERMIT_RECONCILIATION_USING_THE_GENERIC_CONTINUATION" },
  { number: 210, operator: "semantic-contract-210-the-dedicated-brf-permit-continuation-writer-retry-same", expectedCode: "TASK6_MUTATION_210_THE_DEDICATED_BRF_PERMIT_CONTINUATION_WRITER_RETRY_SAME" },
  { number: 211, operator: "semantic-contract-211-any-fenced-delivery-manifest-failing-json-parse-including", expectedCode: "TASK6_MUTATION_211_ANY_FENCED_DELIVERY_MANIFEST_FAILING_JSON_PARSE_INCLUDING" },
  { number: 212, operator: "oracle-reference-registry-witness-212", expectedCode: "TASK6_MUTATION_ORACLE_REF_UNDEFINED" },
  { number: 213, operator: "semantic-contract-213-any-concrete-bounddeliveryterminationrequest-mm-rb-brf-brr-becoming", expectedCode: "TASK6_MUTATION_213_ANY_CONCRETE_BOUNDDELIVERYTERMINATIONREQUEST_MM_RB_BRF_BRR_BECOMING" },
  { number: 214, operator: "semantic-contract-214-brf-brr-mapping-retry-exhaustion-freezing-eligibility-without", expectedCode: "TASK6_MUTATION_214_BRF_BRR_MAPPING_RETRY_EXHAUSTION_FREEZING_ELIGIBILITY_WITHOUT" },
  { number: 215, operator: "semantic-contract-215-an-rb-causal-recovery-reaching-ordinary-authorization-without", expectedCode: "TASK6_MUTATION_215_AN_RB_CAUSAL_RECOVERY_REACHING_ORDINARY_AUTHORIZATION_WITHOUT" },
  { number: 216, operator: "semantic-contract-216-any-outer-wire-machine-consumer-input-class-transport", expectedCode: "TASK6_MUTATION_216_ANY_OUTER_WIRE_MACHINE_CONSUMER_INPUT_CLASS_TRANSPORT" },
  { number: 217, operator: "semantic-contract-217-recovery-options-duplicated-by-command-key-lacking-a", expectedCode: "TASK6_MUTATION_217_RECOVERY_OPTIONS_DUPLICATED_BY_COMMAND_KEY_LACKING_A" },
  { number: 218, operator: "semantic-contract-218-a-confirmed-memory-record-lacking-promotion-authority-nonempty", expectedCode: "TASK6_MUTATION_218_A_CONFIRMED_MEMORY_RECORD_LACKING_PROMOTION_AUTHORITY_NONEMPTY" },
  { number: 219, operator: "semantic-contract-219-mm-ack-write-read-exhaustion-projecting-pending-retry", expectedCode: "TASK6_MUTATION_219_MM_ACK_WRITE_READ_EXHAUSTION_PROJECTING_PENDING_RETRY" },
  { number: 220, operator: "semantic-contract-220-retry-policy-summary-drifting-from-executable-rb-compensation", expectedCode: "TASK6_MUTATION_220_RETRY_POLICY_SUMMARY_DRIFTING_FROM_EXECUTABLE_RB_COMPENSATION" },
  { number: 221, operator: "semantic-contract-221-mm-immutable-record-receipt-verification-returning-directly-to", expectedCode: "TASK6_MUTATION_221_MM_IMMUTABLE_RECORD_RECEIPT_VERIFICATION_RETURNING_DIRECTLY_TO" },
  { number: 222, operator: "semantic-contract-222-an-authorized-replay-hashing-transportkind-replay-generation-delivery", expectedCode: "TASK6_MUTATION_222_AN_AUTHORIZED_REPLAY_HASHING_TRANSPORTKIND_REPLAY_GENERATION_DELIVERY" },
  { number: 223, operator: "semantic-contract-223-a-resumetoken-controlrequestbinding-pending-expectation-proof-restorecontinuationidentity-restore", expectedCode: "TASK6_MUTATION_223_A_RESUMETOKEN_CONTROLREQUESTBINDING_PENDING_EXPECTATION_PROOF_RESTORECONTINUATIONIDENTITY_RESTORE" },
  { number: 224, operator: "semantic-contract-224-a-bridge-partial-inhabiting-a-phase-resource-cause", expectedCode: "TASK6_MUTATION_224_A_BRIDGE_PARTIAL_INHABITING_A_PHASE_RESOURCE_CAUSE" },
  { number: 225, operator: "semantic-contract-225-a-brf-governance-effect-receipt-resource-source-action", expectedCode: "TASK6_MUTATION_225_A_BRF_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_SOURCE_ACTION" },
  { number: 226, operator: "semantic-contract-226-a-recovery-capability-eligibility-receipt-intent-issuance-outbox", expectedCode: "TASK6_MUTATION_226_A_RECOVERY_CAPABILITY_ELIGIBILITY_RECEIPT_INTENT_ISSUANCE_OUTBOX" },
  { number: 227, operator: "semantic-contract-227-an-incoming-mm-edge-to-alg2-mm-envelope", expectedCode: "TASK6_MUTATION_227_AN_INCOMING_MM_EDGE_TO_ALG2_MM_ENVELOPE" },
  { number: 228, operator: "semantic-contract-228-an-rb-resource-record-combining-an-impossible-state", expectedCode: "TASK6_MUTATION_228_AN_RB_RESOURCE_RECORD_COMBINING_AN_IMPOSSIBLE_STATE" },
  { number: 229, operator: "semantic-contract-229-a-brr-observed-mapping-outbox-arm-omitting-mappingoutboxid", expectedCode: "TASK6_MUTATION_229_A_BRR_OBSERVED_MAPPING_OUTBOX_ARM_OMITTING_MAPPINGOUTBOXID" },
  { number: 230, operator: "semantic-contract-230-an-rb-start-replay-retaining-a-union-valued", expectedCode: "TASK6_MUTATION_230_AN_RB_START_REPLAY_RETAINING_A_UNION_VALUED" },
  { number: 231, operator: "semantic-contract-231-memoryinputintegritytruth-finalization-collapsing-the-exact-ten-preparation-arms", expectedCode: "TASK6_MUTATION_231_MEMORYINPUTINTEGRITYTRUTH_FINALIZATION_COLLAPSING_THE_EXACT_TEN_PREPARATION_ARMS" },
  { number: 232, operator: "semantic-contract-232-an-eligible-frozen-bridge-projection-publishing-omitting-any", expectedCode: "TASK6_MUTATION_232_AN_ELIGIBLE_FROZEN_BRIDGE_PROJECTION_PUBLISHING_OMITTING_ANY" },
  { number: 233, operator: "semantic-contract-233-a-committed-governance-truth-carrying-a-receipt-for", expectedCode: "TASK6_MUTATION_233_A_COMMITTED_GOVERNANCE_TRUTH_CARRYING_A_RECEIPT_FOR" },
  { number: 234, operator: "semantic-contract-234-a-resumable-control-request-pairing-a-same-machine", expectedCode: "TASK6_MUTATION_234_A_RESUMABLE_CONTROL_REQUEST_PAIRING_A_SAME_MACHINE" },
  { number: 235, operator: "semantic-contract-235-domain-recovery-hydration-repeating-caller-proof-owned-phase", expectedCode: "TASK6_MUTATION_235_DOMAIN_RECOVERY_HYDRATION_REPEATING_CALLER_PROOF_OWNED_PHASE" },
  { number: 236, operator: "semantic-contract-236-mapping-ack-hydration-pairing-write-exhausted-prior-settlement", expectedCode: "TASK6_MUTATION_236_MAPPING_ACK_HYDRATION_PAIRING_WRITE_EXHAUSTED_PRIOR_SETTLEMENT" },
  { number: 237, operator: "semantic-contract-237-any-executable-bridge-partial-source-guard-target-key", expectedCode: "TASK6_MUTATION_237_ANY_EXECUTABLE_BRIDGE_PARTIAL_SOURCE_GUARD_TARGET_KEY" },
  { number: 238, operator: "semantic-contract-238-rollbackresourcetruthset-truthsethash-hashing-an-undeclared-field-omitting-aggregatestate", expectedCode: "TASK6_MUTATION_238_ROLLBACKRESOURCETRUTHSET_TRUTHSETHASH_HASHING_AN_UNDECLARED_FIELD_OMITTING_AGGREGATESTATE" },
  { number: 239, operator: "typescript-compiler-api-distributed-start-witness", expectedCode: "TASK6_DISTRIBUTED_START_TYPE_AUDIT_MISMATCH" },
  { number: 240, operator: "typescript-compiler-api-hydration-map-witness", expectedCode: "TASK6_HYDRATION_SOURCE_TYPE_AUDIT_MISMATCH" },
  { number: 241, operator: "typescript-compiler-api-governance-distribution-witness", expectedCode: "TASK6_GOVERNANCE_DISTRIBUTION_TYPE_AUDIT_MISMATCH" },
  { number: 242, operator: "runtime-witness-capability-hash-and-typescript-compiler-api", expectedCode: "TASK6_CAPABILITY_PREIMAGE_RUNTIME_MISMATCH" },
  { number: 243, operator: "typescript-compiler-api-required-never-witness", expectedCode: "TASK6_HYDRATION_NONVACUITY_RUNTIME_MISMATCH" },
  { number: 244, operator: "typescript-compiler-api-member-first-self-control", expectedCode: "TASK6_COMPILER_API_AUDIT_MISMATCH" },
  { number: 245, operator: "runtime-witness-canonical-binding-and-typescript-compiler-api", expectedCode: "TASK6_CANONICAL_BINDING_RUNTIME_FIXTURE_MISMATCH" },
]);

const TASK6_MUTATION_EXECUTION_MATRIX = Object.freeze(
  TASK6_MUTATION_SOURCE_ROWS.map((row) => {
  if (TASK6_FAITHFUL_GRAPH_NUMBERS.has(row.number)) {
    return {
      ...row,
      target: validator.task6FaithfulGraphMutationTarget(row.number),
      operator: `graph-witness-${String(row.number).padStart(3, "0")}`,
      expectedCode: row.expectedCode,
    };
  }
  if (row.operator.startsWith("scene-")) {
    return { ...row, target: task6SceneMutationTarget(row.number) };
  }
  if (row.number === 4) {
    return {
      ...row,
      target: task6RuntimeOrCompilerMutationTarget(row.number),
      operator: "typescript-compiler-api-outbox-envelope-witness-004",
    };
  }
  if (TASK6_FAITHFUL_RUNTIME_NUMBERS.has(row.number)) {
    return {
      ...row,
      target: task6RuntimeOrCompilerMutationTarget(row.number),
      operator: `runtime-witness-${String(row.number).padStart(3, "0")}`,
    };
  }
  if (row.number === 212) {
    return {
      ...row,
      target: "TASK6_MUTATION_ORACLE_REFERENCE_REGISTRY",
      operator: "oracle-reference-registry-witness-212",
    };
  }
  if (TASK6_FAITHFUL_MANIFEST_ATTACKS.has(row.number)) {
    return {
      ...row,
      target: TASK6_FAITHFUL_MANIFEST_ATTACKS.get(row.number).target,
      operator: `manifest-oracle-witness-${String(row.number).padStart(3, "0")}`,
    };
  }
  if (row.number === 211) {
    return {
      ...row,
      target: "TASK6_RAW_MANIFEST_JSON:OutboxCommand<RB,SagaEnvelope<RB,RollbackRequest>>.input",
      operator: "raw-json-parse-witness-211",
    };
  }
  if (row.operator.startsWith("semantic-")) {
    return {
      ...row,
      operator: `recomputed-contract-witness-${String(row.number).padStart(3, "0")}`,
    };
  }
  if (
    row.operator.startsWith("typescript-compiler-api-") ||
    row.operator.startsWith("runtime-witness-")
  ) {
    return {
      ...row,
      target: task6RuntimeOrCompilerMutationTarget(row.number),
    };
  }
    return row;
  }),
);

test("Task 6 mutation matrix has one faithful semantic operator signature per numbered break", () => {
  const proxyOperators = new Set([
    "manifest-append-sentinel",
    "manifest-duplicate-first",
    "manifest-mutate-first-leaf",
    "manifest-remove-first",
    "manifest-reorder-first-two",
    "manifest-wrong-container-type",
  ]);
  const signatures = TASK6_MUTATION_EXECUTION_MATRIX.map(
    ({ number, target, operator, expectedCode }) =>
      `${number}\u0000${target}\u0000${operator}\u0000${expectedCode}`,
  );

  assert.equal(
    TASK6_MUTATION_EXECUTION_MATRIX.filter(({ operator }) =>
      proxyOperators.has(operator)).length,
    0,
    "no numbered break may be represented by a generic manifest checksum proxy",
  );
  assert.equal(new Set(signatures).size, 245);
  assert.equal(
    TASK6_MUTATION_EXECUTION_MATRIX.filter(
      ({ target }) => typeof target !== "string" || target.length === 0,
    ).length,
    0,
    "every mutation row must derive one nonempty executable target",
  );
  assert.deepEqual(
    TASK6_MUTATION_EXECUTION_MATRIX.map(({ expectedCode }) => expectedCode),
    TASK6_MUTATION_SOURCE_ROWS.map(({ expectedCode }) => expectedCode),
    "target remapping must not silently relabel a source-row finding",
  );
  assert.notEqual(
    TASK6_MUTATION_EXECUTION_MATRIX[16].operator,
    TASK6_MUTATION_EXECUTION_MATRIX[17].operator,
    "memory-record field loss and cache-pending completion are different attacks",
  );
  assert.match(
    TASK6_MUTATION_EXECUTION_MATRIX[3].operator,
    /outbox.*envelope|envelope.*outbox/i,
  );
  for (const number of [239, 240, 241, 242, 243, 244, 245]) {
    assert.match(
      TASK6_MUTATION_EXECUTION_MATRIX[number - 1].operator,
      /typescript-compiler-api|runtime-witness/,
      `mutation ${number} must execute a compiler/runtime witness`,
    );
  }
});

test("Task 6 remapped manifest mutation targets equal the contract actually mutated", () => {
  for (const [number, attack] of TASK6_FAITHFUL_MANIFEST_ATTACKS) {
    assert.equal(
      TASK6_MUTATION_EXECUTION_MATRIX[number - 1].target,
      attack.target,
      `mutation ${number} target drift`,
    );
  }
  for (const number of TASK6_FAITHFUL_GRAPH_NUMBERS) {
    assert.equal(
      TASK6_MUTATION_EXECUTION_MATRIX[number - 1].target,
      validator.task6FaithfulGraphMutationTarget(number),
      `mutation ${number} graph target drift`,
    );
  }
  for (const row of TASK6_MUTATION_EXECUTION_MATRIX) {
    if (row.operator.startsWith("scene-")) {
      assert.equal(
        row.target,
        task6SceneMutationTarget(row.number),
        `mutation ${row.number} scene target drift`,
      );
    } else if (row.operator === "raw-json-parse-witness-211") {
      assert.equal(
        row.target,
        "TASK6_RAW_MANIFEST_JSON:OutboxCommand<RB,SagaEnvelope<RB,RollbackRequest>>.input",
      );
    } else if (
      row.operator.startsWith("typescript-compiler-api-") ||
      row.operator.startsWith("runtime-witness-")
    ) {
      assert.equal(
        row.target,
        task6RuntimeOrCompilerMutationTarget(row.number),
        `mutation ${row.number} executable target drift`,
      );
    }
  }
});

test("Task 6 faithful mutation validators never relabel an unrelated finding", () => {
  const manifest = readManifest();
  assert.deepEqual(validator.validateTask6NamedMutationInvariants(manifest), []);
  const namedAttack = TASK6_FAITHFUL_MANIFEST_ATTACKS.get(61);
  assert.ok(namedAttack);
  manifest.task6Oracle.contracts[namedAttack.target].push(
    "ARBITRARY_UNRELATED_NAMED_CONTRACT_BREAK",
  );
  assert.equal(
    validator
      .validateTask6FaithfulNamedMutation(manifest, 61, namedAttack.target)
      .some(({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[60].expectedCode),
    false,
    "an arbitrary named-contract mismatch must not be relabelled as mutation 61",
  );

  const scene = readScene(scenePath);
  scene.elements.splice(
    scene.elements.findIndex(({ id }) => id === "alg2_mm_start"),
    1,
  );
  assert.equal(
    validator
      .validateTask6FaithfulGraphMutation(scene, readManifest(), 13)
      .some(({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[12].expectedCode),
    false,
    "an arbitrary graph mismatch must not be relabelled as mutation 13",
  );

  const exactNamedManifest = readManifest();
  const exactNamedTarget = applyTask6FaithfulManifestMutation(
    exactNamedManifest,
    61,
  );
  const namedWithoutTargetRejection = validator.validateTask6FaithfulNamedMutation(
    exactNamedManifest,
    61,
    exactNamedTarget,
    readManifest(),
    { recomputeNamedInvariants: () => [] },
  );
  assert.equal(
    namedWithoutTargetRejection.some(
      ({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[60].expectedCode,
    ),
    false,
    "an exact named attack must fail closed when its target validator does not reject",
  );

  const exactGraphScene = readScene(scenePath);
  applyTask6FaithfulGraphMutation(exactGraphScene, 13);
  const graphWithoutTargetRejection = validator.validateTask6FaithfulGraphMutation(
    exactGraphScene,
    readManifest(),
    13,
    { baselineScene: readScene(scenePath), recomputeGraph: () => [] },
  );
  assert.equal(
    graphWithoutTargetRejection.some(
      ({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[12].expectedCode,
    ),
    false,
    "an exact graph attack must fail closed when its target validator does not reject",
  );

  const graphWithAdditionalDrift = structuredClone(exactGraphScene);
  graphWithAdditionalDrift.elements.splice(
    graphWithAdditionalDrift.elements.findIndex(({ id }) => id === "alg2_mm_start"),
    1,
  );
  const graphDriftFindings = validator.validateTask6FaithfulGraphMutation(
    graphWithAdditionalDrift,
    readManifest(),
    13,
    { baselineScene: readScene(scenePath) },
  );
  assert.equal(
    graphDriftFindings.some(
      ({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[12].expectedCode,
    ),
    false,
    "an exact graph attack plus unrelated scene drift must not be accepted",
  );
  assert.ok(
    graphDriftFindings.some(({ code }) => code === "TASK6_MUTATION_OPERATOR_MISMATCH"),
  );

  const alternateNamedViolation = readManifest();
  const alternateSpec = TASK6_FAITHFUL_MANIFEST_ATTACKS.get(61);
  const alternateRoot = alternateNamedViolation.task6Oracle.contracts[
    alternateSpec.target
  ];
  const alternateRow = task6SelectManifestAttackRoot(
    alternateRoot,
    alternateSpec.context,
    61,
  );
  task6MutateDeepExact(
    alternateRow,
    alternateSpec.before,
    "ALTERNATE_WRONG_DELIVERY_CONTROL_COMMAND",
    false,
    61,
  );
  assert.ok(
    validator
      .validateTask6NamedMutationInvariants(alternateNamedViolation, [61])
      .some(({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[60].expectedCode),
    "a non-identical violation of the same named invariant must be rejected directly",
  );

  const additiveForbiddenViolation = readManifest();
  const additiveRoot = additiveForbiddenViolation.task6Oracle.contracts[
    alternateSpec.target
  ];
  const additiveRow = task6SelectManifestAttackRoot(
    additiveRoot,
    alternateSpec.context,
    61,
  );
  assert.equal(task6DeepIncludes(additiveRow, alternateSpec.after), false);
  additiveRow.push(alternateSpec.after);
  assert.ok(
    validator
      .validateTask6NamedMutationInvariants(additiveForbiddenViolation, [61])
      .some(({ code }) => code === TASK6_MUTATION_EXECUTION_MATRIX[60].expectedCode),
    "a required-before plus forbidden-after additive violation must be rejected",
  );
});

test("Task 6 P1 remaps execute their exact graph, runtime, and oracle-reference seams", () => {
  const manifest = readManifest();
  const sourceScene = readScene(scenePath);
  for (const [number, expectedCode] of [
    [55, "TASK6_SCENE_QUALITY_MISMATCH"],
    [92, "TASK6_MUTATION_092_MODEL_ONLY_PROPOSED_OR_DUPLICATE_LINEAGE_REACHING_CONFIRMED"],
    [121, "TASK6_NONDECISION_CONTRACT_MISMATCH"],
    [123, "TASK6_SINK_HAS_EGRESS"],
    [148, "TASK6_MUTATION_148_CANCEL_DELIVERY_OR_TIMEOUT_DELIVERY_PROJECTING_A_DOMAIN"],
    [165, "TASK6_OWNED_SOURCE_UNREACHABLE"],
  ]) {
    const scene = structuredClone(sourceScene);
    applyTask6FaithfulGraphMutation(scene, number);
    assert.ok(
      validator
        .validateTask6FaithfulGraphMutation(scene, manifest, number, {
          baselineScene: sourceScene,
        })
        .some(({ code }) => code === expectedCode),
      `mutation ${number} exact graph seam`,
    );
  }

  assert.deepEqual(
    validator.validateTask6FaithfulRuntimeWitness(
      114,
      structuredClone(validator.TASK6_FAITHFUL_RUNTIME_FIXTURES[114].positive),
    ),
    [],
  );
  assert.ok(
    validator
      .validateTask6FaithfulRuntimeWitness(
        114,
        structuredClone(validator.TASK6_FAITHFUL_RUNTIME_FIXTURES[114].attack),
      )
      .some(
        ({ code }) =>
          code === "TASK6_MUTATION_114_A_PARALLEL_OUTER_CANONICALVERSIONCHANGED_FIELD_A_PRE",
      ),
  );

  const referenceAttack = structuredClone(manifest);
  referenceAttack.task6Oracle.mutationFamilies[211] +=
    " [[oracle:TASK6_ORACLE_Z]]";
  assert.deepEqual(validator.validateTask6MutationOracleReferences(manifest), []);
  assert.deepEqual(
    validator.validateTask6MutationOracleReferences(referenceAttack),
    [
      {
        code: "TASK6_MUTATION_ORACLE_REF_UNDEFINED",
        detail: "212:TASK6_ORACLE_Z",
      },
    ],
  );
});

test("Task 6 faithful remap blocks execute graph, runtime, or Compiler-API witnesses instead of scalar path oracles", () => {
  const remappedNumbers = [
    ...Array.from({ length: 238 }, (_, index) => index + 1),
    ...Array.from({ length: 7 }, (_, index) => index + 239),
  ];
  const remainingScalarProxies = remappedNumbers.filter((number) =>
    /^(?:semantic-|recomputed-contract-witness-)/.test(
      TASK6_MUTATION_EXECUTION_MATRIX[number - 1].operator,
    ),
  );
  assert.deepEqual(remainingScalarProxies, []);
});

test("Task 6 exposes a literal independent 175-loop oracle and rejects loop metadata drift", () => {
  assert.ok(Array.isArray(validator.TASK6_INDEPENDENT_LOOP_ORACLE));
  assert.equal(validator.TASK6_INDEPENDENT_LOOP_ORACLE.length, 175);
  assert.ok(Object.isFrozen(validator.TASK6_INDEPENDENT_LOOP_ORACLE));
  assert.equal(typeof validator.validateTask6IndependentLoopOracle, "function");

  const manifest = readManifest();
  manifest.task6Oracle.contracts.TASK6_LOOP_CONTRACTS[0].counter =
    "attackerControlledCounter";
  const findings = validator.validateTask6IndependentLoopOracle(
    buildGraph(readScene(scenePath)),
    manifest,
  );
  assert.ok(
    findings.some(({ code, detail }) =>
      code === "TASK6_LOOP_MANIFEST_ORACLE_MISMATCH" &&
      detail === "0:alg2_mm_loop_result_receipt_write"),
  );
});

test("Task 6 executes a real TypeScript 5.9.2 Compiler-API hydration audit", async () => {
  assert.equal(typeof validator.auditTask6HydrationTypesWithTypeScript, "function");
  const baseline = await validator.auditTask6HydrationTypesWithTypeScript();
  assert.deepEqual(baseline, {
    typescriptVersion: "5.9.2",
    quartets: 99,
    nonNeverQuartets: 99,
    affectedQuartets: 0,
    requiredNeverPathCount: 0,
    selfControls: { optionalNever: 0, deadSibling: 1 },
  });

  assert.deepEqual(validator.validateTask6CompilerMutationWitness(244), [
    {
      code: "TASK6_COMPILER_API_AUDIT_MISMATCH",
      detail: "Task6 Compiler API source diagnostics: 2344,2344",
    },
  ]);
  assert.throws(
    () => validator.auditTask6HydrationTypesWithTypeScript({
      typescriptModulePath: "node:fs",
    }),
    /TypeScript 5\.9\.2 Compiler API is unavailable/,
  );
});

function task6SceneArrowTuple(scene, arrow) {
  const label = scene.elements.find(
    ({ containerId, type }) => type === "text" && containerId === arrow.id,
  );
  return [
    arrow.startBinding?.elementId,
    label?.originalText ?? label?.text,
    arrow.endBinding?.elementId,
  ];
}

function applyTask6FaithfulGraphMutation(scene, number) {
  if (number === 26) {
    assert.equal(
      scene.elements.some(({ id }) => id === "alg2_rb_cm100"),
      false,
    );
    scene.elements.push({
      id: "alg2_rb_cm100",
      type: "rectangle",
      x: 0,
      y: 0,
      width: 160,
      height: 80,
      boundElements: [],
    });
    return;
  }
  if (number === 55) {
    const arrow = scene.elements.find(
      ({ id, points, type }) =>
        type === "arrow" &&
        id.startsWith("alg2_e_mm_") &&
        Array.isArray(points) &&
        points.length >= 2,
    );
    const shape = scene.elements.find(
      ({ id, type }) =>
        id === "alg2_mm_load_validate" && type === "rectangle",
    );
    assert.ok(arrow && shape, "inhabited arrow/shape geometry witness");
    assert.notEqual(arrow.startBinding?.elementId, shape.id);
    assert.notEqual(arrow.endBinding?.elementId, shape.id);
    const throughShape = [
      shape.x + shape.width / 2 - arrow.x,
      shape.y + shape.height / 2 - arrow.y,
    ];
    arrow.points.splice(1, 0, throughShape);
    assert.deepEqual(arrow.points[1], throughShape);
    return;
  }
  if (number === 57) {
    const manifest = readManifest();
    const loop = manifest.task6Oracle.contracts.TASK6_LOOP_CONTRACTS.find(
      ({ id }) => id === "alg2_mm_loop_confirmation_revision",
    );
    assert.equal(loop.exhaustedPairs.length, 2);
    const [guard, target] = loop.exhaustedPairs[1];
    const matches = scene.elements.filter(
      (element) =>
        element.type === "arrow" &&
        JSON.stringify(task6SceneArrowTuple(scene, element)) ===
          JSON.stringify([loop.from, guard, target]),
    );
    assert.equal(matches.length, 1);
    const arrow = matches[0];
    scene.elements.splice(scene.elements.indexOf(arrow), 1);
    const labelIndex = scene.elements.findIndex(
      ({ containerId }) => containerId === arrow.id,
    );
    assert.notEqual(labelIndex, -1);
    scene.elements.splice(labelIndex, 1);
    return;
  }
  const attack = TASK6_FAITHFUL_GRAPH_ATTACKS.get(number);
  assert.ok(attack, `faithful graph mutation ${number}`);
  const [kind, from, guard, oldTarget, newTarget] = attack;
  assert.ok(scene.elements.some(({ id }) => id === from), `source ${from}`);
  if (kind === "add" || kind === "retarget") {
    assert.ok(scene.elements.some(({ id }) => id === newTarget), `target ${newTarget}`);
  }
  if (kind === "add") {
    const matches = scene.elements.filter(
      (element) =>
        element.type === "arrow" &&
        JSON.stringify(task6SceneArrowTuple(scene, element)) ===
          JSON.stringify([from, guard, newTarget]),
    );
    assert.equal(matches.length, 0, `attack edge ${number} absent before mutation`);
    addBoundArrow(scene, {
      id: `alg2_e_task6_mutation_${number}`,
      from,
      to: newTarget,
      label: guard,
    });
    return;
  }
  if (kind === "relabel") {
    const matches = scene.elements.filter(
      (element) =>
        element.type === "arrow" &&
        JSON.stringify(task6SceneArrowTuple(scene, element)) ===
          JSON.stringify([from, guard, oldTarget]),
    );
    assert.equal(matches.length, 1, `exact labelled edge for mutation ${number}`);
    const label = scene.elements.find(
      ({ containerId, type }) =>
        type === "text" && containerId === matches[0].id,
    );
    assert.ok(label);
    label.text = newTarget;
    label.originalText = newTarget;
    assert.deepEqual(task6SceneArrowTuple(scene, matches[0]), [
      from,
      newTarget,
      oldTarget,
    ]);
    return;
  }
  const matches = scene.elements.filter(
    (element) =>
      element.type === "arrow" &&
      JSON.stringify(task6SceneArrowTuple(scene, element)) ===
        JSON.stringify([from, guard, oldTarget]),
  );
  assert.equal(matches.length, 1, `exact positive edge for mutation ${number}`);
  if (kind === "remove") {
    const arrow = matches[0];
    scene.elements.splice(scene.elements.indexOf(arrow), 1);
    const labelIndex = scene.elements.findIndex(
      ({ containerId }) => containerId === arrow.id,
    );
    assert.notEqual(labelIndex, -1);
    scene.elements.splice(labelIndex, 1);
    return;
  }
  matches[0].endBinding.elementId = newTarget;
  assert.deepEqual(task6SceneArrowTuple(scene, matches[0]), [from, guard, newTarget]);
}
