import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildGraph } from '../../docs/research/design-frontier/validate-algorithm-v0.2.implementation.mjs';
import { verifyFreeze } from './verify-freeze.mjs';

const ADDENDUM_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json';
const DOSSIER_FREEZE_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json';
const GRAPH_MANIFEST_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json';
const GRAPH_SCENE_RELATIVE_PATH =
  'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw';

const ROOT_KEYS = [
  'schemaVersion',
  'algorithmVersion',
  'profileId',
  'authorizationSchemaVersion',
  'resultAuthorization',
  'terminalAuthority',
  'profileDefinition',
  'profileDefinitionSha256',
  'steplessInventories',
  'mStageCheckpointContract',
  'waitContracts',
  'runtimeIngressBindings',
  'profileAdapters',
];
const RESULT_AUTHORIZATION_KEYS = [
  'resultKindOrder',
  'authorizationKinds',
  'steplessReasonOrder',
  'classificationOrder',
];
const AUTHORIZATION_KIND_KEYS = ['kind', 'allowedResultKinds'];
const TERMINAL_AUTHORITY_KEYS = ['nodeId', 'module'];
const PROFILE_DEFINITION_KEYS = [
  'id',
  'retainedGreenfieldIds',
  'requestEvidenceIds',
  'disabledMachinePrefixes',
  'profileSettlementAdapterEdgeIds',
];
const STEPLESS_INVENTORY_KEYS = [
  'passiveContractManifestPath',
  'task6ExactSinkManifestPath',
  'readOnlyDeliverySinkNodeIds',
  'observationSinkNodeIds',
  'terminalDeliverySinkNodeIds',
];
const M_STAGE_CHECKPOINT_KEYS = [
  'schemaVersion',
  'checkpointKinds',
  'refKind',
  'refFieldOrder',
  'proofKind',
  'proofFieldOrder',
  'persistenceReceiptKind',
  'persistenceReceiptState',
  'persistenceReceiptFieldOrder',
  'fenceBundleType',
  'stagePayloadRefType',
  'deadlineSnapshotRefType',
  'atomicServerTransactionMembers',
  'waitRequiresCommittedPersistenceReceipt',
  'modelMayWrite',
  'clientMayWrite',
  'issuanceIdempotencyKeyFields',
  'differentPayloadOrFenceRequiresNewCheckpoint',
];
const M_WAIT_KEYS = [
  'contractId',
  'nodeId',
  'contractKind',
  'checkpointKind',
  'checkpointPolicy',
  'origins',
  'wakeCases',
  'waitPreservingControls',
  'interruptControls',
  'deadlinePolicy',
];
const CHECKPOINT_POLICY_KEYS = [
  'refKind',
  'proofKind',
  'receiptKind',
  'persistence',
  'fenceBundle',
  'issuanceIdempotency',
];
const ORIGIN_KEYS = [
  'originVariantId',
  'ingressKind',
  'ingressId',
  'requiredStatus',
  'stagePayloadKind',
  'issuanceMode',
];
const WAKE_CASE_KEYS = [
  'wakeCaseId',
  'originVariantIds',
  'commandKind',
  'requiredEvidence',
  'routeBindings',
];
const ROUTE_BINDING_KEYS = ['routeKind', 'edgeId', 'guard', 'targetNodeId'];
const WAIT_PRESERVING_CONTROL_KEYS = [
  'commandKind',
  'ingressEdgeId',
  'action',
  'emitsCheckpoint',
];
const INTERRUPT_CONTROL_KEYS = ['commandKind', 'routeReference', 'effect'];
const DEADLINE_POLICY_KEYS = [
  'kind',
  'checkpointMaySetDeadline',
  'checkpointMayResetDeadline',
  'checkpointMayExtendDeadline',
  'expiredWakeAction',
  'timeoutDelivery',
  'localAutomaticTerminalTransition',
  'terminalOutcomeOwner',
];
const C_JOIN_KEYS = [
  'contractId',
  'nodeId',
  'contractKind',
  'oracleSchemaVersion',
  'oracleJoinPaths',
  'expectedCheckpointProfileCount',
  'expectedResumeRouteCount',
  'joinPolicy',
  'deadlinePolicy',
];
const RUNTIME_INGRESS_KEYS = [
  'bindingId',
  'bindingKind',
  'sourceNodeId',
  'sourceState',
  'targetNodeId',
  'waitContractId',
  'originVariantId',
  'physicalEdge',
];
const PROFILE_ADAPTER_KEYS = [
  'adapterId',
  'sourceNodeId',
  'sourceEdgeId',
  'sourceGuard',
  'replacedPhysicalTargetNodeId',
  'adapterTargetNodeId',
  'artifactEffect',
  'physicalRouteSuppressed',
];
const FREEZE_KEYS = [
  'schemaVersion',
  'algorithmVersion',
  'profileId',
  'authorizationSchemaVersion',
  'addendum',
  'sources',
  'profileDefinitionSha256',
  'expectedCounts',
];
const FROZEN_SOURCE_KEYS = ['path', 'sha256'];
const FREEZE_SOURCES_KEYS = ['dossierFreeze', 'graphManifest'];
const EXPECTED_COUNTS_KEYS = [
  'physicalNodeCount',
  'physicalEdgeCount',
  'authorizationRowCount',
  'waitNodeCount',
  'terminalAuthorityNodeCount',
  'profileAdapterCount',
  'runtimeIngressCount',
];

const RESULT_KIND_ORDER = ['FOLLOW', 'WAIT', 'TERMINAL'];
const AUTHORIZATION_KINDS = [
  { kind: 'FOLLOW_ONLY', allowedResultKinds: ['FOLLOW'] },
  { kind: 'WAIT_ONLY', allowedResultKinds: ['WAIT'] },
  { kind: 'M_TERMINAL_ONLY', allowedResultKinds: ['TERMINAL'] },
  { kind: 'STEPLESS', allowedResultKinds: [] },
];
const STEPLESS_REASON_ORDER = [
  'DISABLED_BY_PROFILE',
  'PASSIVE_CONTRACT',
  'READ_ONLY_DELIVERY_SINK',
  'TERMINAL_DELIVERY_SINK',
  'OBSERVATION_SINK',
];
const CLASSIFICATION_ORDER = [
  'DISABLED_BY_PROFILE',
  'PASSIVE_CONTRACT',
  'TASK6_SINK',
  'M_TERMINAL_ONLY',
  'WAIT_ONLY',
  'FOLLOW_ONLY',
  'FAIL_UNCLASSIFIED',
];
const RETAINED_GREENFIELD_IDS = [
  'alg2_m_call_a',
  'alg2_a_no_existing_ds',
  'alg2_a_greenfield_seed',
  'alg2_a_result_gaps',
  'alg2_m_context_gate',
  'alg2_m_call_b',
];
const REQUEST_EVIDENCE_IDS = [
  'alg2_a_n00',
  'alg2_a_n01',
  'alg2_a_n02',
  'alg2_a_input_partial_redaction',
  'alg2_a_input_policy_error',
  'alg2_a_input_policy_gate',
  'alg2_a_creative_classify',
  'alg2_a_creative_scope',
  'alg2_a_taste_modalities',
  'alg2_a_pre_reference_direction',
  'alg2_a_near_refs',
  'alg2_a_far_refs',
  'alg2_a_reference_extract',
  'alg2_a_similarity_gate',
  'alg2_a_ref_narrow',
  'alg2_a_ref_transform',
  'alg2_a_ref_remove',
  'alg2_a_ref_review',
  'alg2_a_transform_log',
  'alg2_a_creative_evidence',
  'alg2_a_result_awaiting',
  'alg2_a_result_abstained',
  'alg2_a_result_blocked',
  'alg2_a_outcome_await_bus',
  'alg2_a_outcome_abstain_bus',
  'alg2_a_outcome_block_bus',
];
const DISABLED_MACHINE_PREFIXES = ['alg2_mm_', 'alg2_brf_', 'alg2_brr_'];
const PROFILE_ADAPTER_EDGE_IDS = [
  'alg2_e_a_policy_allowed',
  'alg2_e_a_policy_partial_continue',
  'alg2_e_a_evidence_debt',
  'alg2_e_a_greenfield_seed_n36',
  'alg2_e_context_awaiting',
];
const READ_ONLY_DELIVERY_SINK_NODE_IDS = ['alg2_rb_paused_delivery'];
const OBSERVATION_SINK_NODE_IDS = [
  'alg2_rb_lease_lost_observation',
  'alg2_rb_continuation_unresolved_observation',
  'alg2_rb_dead_letter_unresolved_observation',
  'alg2_rb_causal_recovery_validation_unresolved_observation',
  'alg2_rb_delivery_termination_observation',
  'alg2_rb_operational_pause_observation',
];
const TERMINAL_DELIVERY_SINK_NODE_IDS = ['alg2_m_task6_pending_receipt_audit'];
const TASK6_RESTORED_CONTROL_PROCESSOR_NODE_IDS = [
  'alg2_rb_awaiting_selection',
  'alg2_rb_awaiting_c_preview',
  'alg2_rb_awaiting_postcommit_compensation_reauthorization',
];
const READ_ONLY_DELIVERY_SINK_INGRESS = [
  {
    id: 'alg2_e_rb_claim_result__lease_held__paused_delivery',
    from: 'alg2_rb_claim_result',
    to: 'alg2_rb_paused_delivery',
    guard: 'LEASE_HELD',
  },
  {
    id: 'alg2_e_rb_claim_result__not_ready__paused_delivery',
    from: 'alg2_rb_claim_result',
    to: 'alg2_rb_paused_delivery',
    guard: 'NOT_READY',
  },
];
const WAIT_CONTRACT_IDS = [
  'M_INTENT_WAIT_V1',
  'M_CONTEXT_WAIT_V1',
  'M_CANDIDATE_WAIT_V1',
  'C_DECISION_WAIT_V1',
];
const WAIT_NODE_IDS = [
  'alg2_m_resumable_intent',
  'alg2_m_resumable_a',
  'alg2_m_resumable_b',
  'alg2_m_resumable_c',
];
const PROFILE_ADAPTERS = [
  {
    adapterId: 'alg2_profile_a_policy_allowed_to_request_evidence',
    sourceNodeId: 'alg2_a_input_policy_gate',
    sourceEdgeId: 'alg2_e_a_policy_allowed',
    sourceGuard: 'ALLOWED',
    replacedPhysicalTargetNodeId: 'alg2_a_n03',
    adapterTargetNodeId: 'alg2_a_creative_classify',
    artifactEffect: 'PRESERVE_PERMITTED_REQUEST_LOCAL_EVIDENCE_AND_PROVENANCE',
    physicalRouteSuppressed: true,
  },
  {
    adapterId: 'alg2_profile_a_policy_partial_to_request_evidence',
    sourceNodeId: 'alg2_a_input_partial_redaction',
    sourceEdgeId: 'alg2_e_a_policy_partial_continue',
    sourceGuard: 'permitted typed subset + explicit coverage gap',
    replacedPhysicalTargetNodeId: 'alg2_a_n03',
    adapterTargetNodeId: 'alg2_a_creative_classify',
    artifactEffect:
      'PRESERVE_PERMITTED_EVIDENCE_AND_EXPLICIT_COVERAGE_GAP_WITH_DENIED_CONTENT_ABSENT',
    physicalRouteSuppressed: true,
  },
  {
    adapterId: 'alg2_profile_a_creative_evidence_to_no_existing_ds',
    sourceNodeId: 'alg2_a_creative_evidence',
    sourceEdgeId: 'alg2_e_a_evidence_debt',
    sourceGuard: 'CreativeDirection evidence',
    replacedPhysicalTargetNodeId: 'alg2_a_design_debt',
    adapterTargetNodeId: 'alg2_a_no_existing_ds',
    artifactEffect:
      'MATERIALIZE_EXPLICIT_NO_PROJECT_CONTEXT_AND_NO_EXISTING_DS_EVIDENCE',
    physicalRouteSuppressed: true,
  },
  {
    adapterId: 'alg2_profile_a_greenfield_seed_to_ready_with_gaps',
    sourceNodeId: 'alg2_a_greenfield_seed',
    sourceEdgeId: 'alg2_e_a_greenfield_seed_n36',
    sourceGuard: 'draft-local proposals; no formal mutation',
    replacedPhysicalTargetNodeId: 'alg2_a_ds_join',
    adapterTargetNodeId: 'alg2_a_result_gaps',
    artifactEffect:
      'MATERIALIZE_COMPLETE_NO_PROJECT_CONTEXT_BUNDLE_WITHOUT_FORMAL_MUTATION_OR_PROMOTION',
    physicalRouteSuppressed: true,
  },
  {
    adapterId: 'alg2_profile_m_needs_context_terminal',
    sourceNodeId: 'alg2_m_context_gate',
    sourceEdgeId: 'alg2_e_context_awaiting',
    sourceGuard: 'AWAITING_CONTEXT_INPUT',
    replacedPhysicalTargetNodeId: 'alg2_m_resumable_a',
    adapterTargetNodeId: 'alg2_m_terminal',
    artifactEffect:
      'M_CONSTRUCTS_EXACT_PUBLIC_NEEDS_CONTEXT_BEFORE_CANDIDATE_PROVIDER_DISPATCH',
    physicalRouteSuppressed: true,
  },
];
const CHECKPOINT_POLICY = {
  refKind: 'M_STAGE_CHECKPOINT',
  proofKind: 'M_STAGE_CHECKPOINT_PROOF',
  receiptKind: 'M_STAGE_CHECKPOINT_PERSISTENCE_RECEIPT',
  persistence: 'ATOMIC_SERVER_TRANSACTION_BEFORE_WAIT',
  fenceBundle: 'RunEventFencesV1',
  issuanceIdempotency: 'SAME_RUN_ORIGIN_FENCES_PAYLOAD_HASH',
};
const DEADLINE_POLICY = {
  kind: 'INHERIT_AUTHORITY_DEADLINES_NO_LOCAL_TRANSITION',
  checkpointMaySetDeadline: false,
  checkpointMayResetDeadline: false,
  checkpointMayExtendDeadline: false,
  expiredWakeAction: 'REJECT',
  timeoutDelivery: 'EXISTING_TYPED_M_CONTROL_PATH',
  localAutomaticTerminalTransition: false,
  terminalOutcomeOwner: 'M',
};
const M_WAIT_CONTRACTS = [
  {
    contractId: 'M_INTENT_WAIT_V1',
    nodeId: 'alg2_m_resumable_intent',
    contractKind: 'M_STAGE_WAIT',
    checkpointKind: 'M_INTENT',
    checkpointPolicy: CHECKPOINT_POLICY,
    origins: [
      {
        originVariantId: 'INTENT_CLARIFICATION',
        ingressKind: 'RUNTIME_INGRESS',
        ingressId: 'alg2_runtime_m_intent_awaiting_clarification',
        requiredStatus: 'AWAITING_CLARIFICATION',
        stagePayloadKind: 'IMMUTABLE_INTENT_REVISION',
        issuanceMode: 'ISSUE_OR_REUSE_SAME_PAYLOAD',
      },
      {
        originVariantId: 'INTENT_PAUSE',
        ingressKind: 'PHYSICAL_EDGE',
        ingressId: 'alg2_e_pause_intent',
        requiredStatus: 'PAUSED',
        stagePayloadKind: 'SAVED_STAGE_INTENT',
        issuanceMode: 'ISSUE_OR_REUSE_SAME_PAYLOAD',
      },
    ],
    wakeCases: [
      {
        wakeCaseId: 'INTENT_RESUME',
        originVariantIds: ['INTENT_CLARIFICATION', 'INTENT_PAUSE'],
        commandKind: 'RESUME',
        requiredEvidence: 'EXACT_CHECKPOINT_INTENT_REVISION_FENCES_AUTHORITY',
        routeBindings: [
          {
            routeKind: 'PHYSICAL_EDGE',
            edgeId: 'alg2_e_resume_intent',
            guard: 'RESUME(intentRevision)',
            targetNodeId: 'alg2_m_intent',
          },
          {
            routeKind: 'ASYNC_ROUTER_EDGE',
            edgeId: 'alg2_e_async_resume_intent',
            guard: 'saved stage=INTENT',
            targetNodeId: 'alg2_m_intent',
          },
        ],
      },
    ],
    waitPreservingControls: [
      {
        commandKind: 'RECONNECT',
        ingressEdgeId: 'alg2_e_reconnect_intent',
        action: 'OBSERVE_AND_REPROJECT_EXISTING_ONLY',
        emitsCheckpoint: false,
      },
      {
        commandKind: 'TAKE_OVER',
        ingressEdgeId: 'alg2_e_takeover_intent',
        action: 'REQUIRE_EXISTING_PROOF_RECEIPT_THEN_ACTIVATE_ONLY',
        emitsCheckpoint: false,
      },
    ],
    interruptControls: [
      {
        commandKind: 'STEER',
        routeReference: 'asyncRouter.STEER',
        effect: 'INVALIDATE_CHECKPOINT_AND_REENTER_INTENT',
      },
      {
        commandKind: 'CANCEL',
        routeReference: 'asyncRouter.CANCEL',
        effect: 'M_AUTHORITATIVE_CANCEL_PATH',
      },
    ],
    deadlinePolicy: DEADLINE_POLICY,
  },
  {
    contractId: 'M_CONTEXT_WAIT_V1',
    nodeId: 'alg2_m_resumable_a',
    contractKind: 'M_STAGE_WAIT',
    checkpointKind: 'M_CONTEXT',
    checkpointPolicy: CHECKPOINT_POLICY,
    origins: [
      {
        originVariantId: 'CONTEXT_PAUSE',
        ingressKind: 'PHYSICAL_EDGE',
        ingressId: 'alg2_e_pause_a',
        requiredStatus: 'PAUSED',
        stagePayloadKind: 'CONTEXT_PROGRESS_ARTIFACT',
        issuanceMode: 'ISSUE_OR_REUSE_SAME_PAYLOAD',
      },
    ],
    wakeCases: [
      {
        wakeCaseId: 'CONTEXT_RESUME',
        originVariantIds: ['CONTEXT_PAUSE'],
        commandKind: 'RESUME',
        requiredEvidence: 'EXACT_CONTEXT_CHECKPOINT_FENCES_AUTHORITY',
        routeBindings: [
          {
            routeKind: 'PHYSICAL_EDGE',
            edgeId: 'alg2_e_resume_a',
            guard: 'RESUME(context checkpoint)',
            targetNodeId: 'alg2_m_call_a',
          },
          {
            routeKind: 'ASYNC_ROUTER_EDGE',
            edgeId: 'alg2_e_async_resume_a',
            guard: 'saved stage=A',
            targetNodeId: 'alg2_m_call_a',
          },
        ],
      },
    ],
    waitPreservingControls: [
      {
        commandKind: 'RECONNECT',
        ingressEdgeId: 'alg2_e_reconnect_a',
        action: 'OBSERVE_AND_REPROJECT_EXISTING_ONLY',
        emitsCheckpoint: false,
      },
      {
        commandKind: 'TAKE_OVER',
        ingressEdgeId: 'alg2_e_takeover_a',
        action: 'REQUIRE_EXISTING_PROOF_RECEIPT_THEN_ACTIVATE_ONLY',
        emitsCheckpoint: false,
      },
    ],
    interruptControls: [
      {
        commandKind: 'CANONICAL_DEPENDENCY_CHANGED',
        routeReference: 'alg2_e_dep_a',
        effect: 'VERIFY_FENCES_AND_REENTER_STAGE_A',
      },
      {
        commandKind: 'STEER',
        routeReference: 'asyncRouter.STEER',
        effect: 'INVALIDATE_CHECKPOINT_AND_REENTER_INTENT',
      },
      {
        commandKind: 'CANCEL',
        routeReference: 'asyncRouter.CANCEL',
        effect: 'M_AUTHORITATIVE_CANCEL_PATH',
      },
    ],
    deadlinePolicy: DEADLINE_POLICY,
  },
  {
    contractId: 'M_CANDIDATE_WAIT_V1',
    nodeId: 'alg2_m_resumable_b',
    contractKind: 'M_STAGE_WAIT',
    checkpointKind: 'M_CANDIDATE',
    checkpointPolicy: CHECKPOINT_POLICY,
    origins: [
      {
        originVariantId: 'CANDIDATE_SELECTION',
        ingressKind: 'PHYSICAL_EDGE',
        ingressId: 'alg2_e_candidate_awaiting',
        requiredStatus: 'AWAITING_SELECTION',
        stagePayloadKind: 'CANDIDATE_SELECTION_ARTIFACT',
        issuanceMode: 'ISSUE_OR_REUSE_SAME_PAYLOAD',
      },
      {
        originVariantId: 'CANDIDATE_PAUSE',
        ingressKind: 'PHYSICAL_EDGE',
        ingressId: 'alg2_e_pause_b',
        requiredStatus: 'PAUSED',
        stagePayloadKind: 'CANDIDATE_PROGRESS_ARTIFACT',
        issuanceMode: 'ISSUE_OR_REUSE_SAME_PAYLOAD',
      },
    ],
    wakeCases: [
      {
        wakeCaseId: 'CANDIDATE_SELECTION_SUBMIT',
        originVariantIds: ['CANDIDATE_SELECTION'],
        commandKind: 'SELECT_CANDIDATE',
        requiredEvidence: 'EXACT_CANDIDATE_EVALUATION_CHECKPOINT_HASHES',
        routeBindings: [
          {
            routeKind: 'PHYSICAL_EDGE',
            edgeId: 'alg2_e_resume_b',
            guard: 'RESUME(candidate checkpoint)',
            targetNodeId: 'alg2_m_call_b',
          },
          {
            routeKind: 'ASYNC_ROUTER_EDGE',
            edgeId: 'alg2_e_async_resume_b',
            guard: 'saved stage=B',
            targetNodeId: 'alg2_m_call_b',
          },
        ],
      },
      {
        wakeCaseId: 'CANDIDATE_PAUSE_RESUME',
        originVariantIds: ['CANDIDATE_PAUSE'],
        commandKind: 'RESUME',
        requiredEvidence: 'EXACT_CANDIDATE_PROGRESS_CHECKPOINT_FENCES',
        routeBindings: [
          {
            routeKind: 'PHYSICAL_EDGE',
            edgeId: 'alg2_e_resume_b',
            guard: 'RESUME(candidate checkpoint)',
            targetNodeId: 'alg2_m_call_b',
          },
          {
            routeKind: 'ASYNC_ROUTER_EDGE',
            edgeId: 'alg2_e_async_resume_b',
            guard: 'saved stage=B',
            targetNodeId: 'alg2_m_call_b',
          },
        ],
      },
    ],
    waitPreservingControls: [
      {
        commandKind: 'RECONNECT',
        ingressEdgeId: 'alg2_e_reconnect_b',
        action: 'OBSERVE_AND_REPROJECT_EXISTING_ONLY',
        emitsCheckpoint: false,
      },
      {
        commandKind: 'TAKE_OVER',
        ingressEdgeId: 'alg2_e_takeover_b',
        action: 'REQUIRE_EXISTING_PROOF_RECEIPT_THEN_ACTIVATE_ONLY',
        emitsCheckpoint: false,
      },
    ],
    interruptControls: [
      {
        commandKind: 'CANONICAL_DEPENDENCY_CHANGED',
        routeReference: 'alg2_e_dep_b',
        effect: 'VERIFY_FENCES_AND_REENTER_STAGE_B',
      },
      {
        commandKind: 'STEER',
        routeReference: 'asyncRouter.STEER',
        effect: 'INVALIDATE_CHECKPOINT_AND_REENTER_INTENT',
      },
      {
        commandKind: 'CANCEL',
        routeReference: 'asyncRouter.CANCEL',
        effect: 'M_AUTHORITATIVE_CANCEL_PATH',
      },
    ],
    deadlinePolicy: DEADLINE_POLICY,
  },
];
const C_WAIT_CONTRACT = {
  contractId: 'C_DECISION_WAIT_V1',
  nodeId: 'alg2_m_resumable_c',
  contractKind: 'TASK7_ORACLE_JOIN',
  oracleSchemaVersion: 'task7-contracts-v9',
  oracleJoinPaths: [
    'task7Contracts.types.CheckpointIssueRequest',
    'task7Contracts.types.CheckpointAccessRequest',
    'task7Contracts.types.DurableCheckpointProof',
    'task7Contracts.types.CheckpointPersistenceReceipt',
    'task7Contracts.types.ResumeRouteBinding',
    'task7Contracts.boundaryBindings.C_CHECKPOINT_ORIGIN',
    'task7Contracts.boundaryBindings.C_CHECKPOINT_CONTROL',
    'task7Contracts.boundaryBindings.C_RESUME',
  ],
  expectedCheckpointProfileCount: 4,
  expectedResumeRouteCount: 5,
  joinPolicy: 'EXACT_TASK7_ORACLE_NO_RESTATEMENT',
  deadlinePolicy: 'EXACT_TASK7_ORACLE',
};
const RUNTIME_INGRESS = {
  bindingId: 'alg2_runtime_m_intent_awaiting_clarification',
  bindingKind: 'RUNTIME_INGRESS',
  sourceNodeId: 'alg2_m_intent',
  sourceState: 'AWAITING_CLARIFICATION',
  targetNodeId: 'alg2_m_resumable_intent',
  waitContractId: 'M_INTENT_WAIT_V1',
  originVariantId: 'INTENT_CLARIFICATION',
  physicalEdge: false,
};
const EXPECTED_COUNTS = {
  physicalNodeCount: 1313,
  physicalEdgeCount: 3253,
  authorizationRowCount: 1313,
  waitNodeCount: 4,
  terminalAuthorityNodeCount: 1,
  profileAdapterCount: 5,
  runtimeIngressCount: 1,
};
const SHA256 = /^[0-9a-f]{64}$/;

export class RuntimeAuthorizationAddendumError extends Error {
  constructor(code, detail, options) {
    super(`${code}: ${detail}`, options);
    this.name = 'RuntimeAuthorizationAddendumError';
    this.code = code;
  }
}

function fail(code, detail, cause) {
  throw new RuntimeAuthorizationAddendumError(
    code,
    detail,
    cause === undefined ? undefined : { cause },
  );
}

function readJsonWithBytes(path, label) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_INPUT_IO_FAILURE',
      `${label}: cannot read`,
      error,
    );
  }
  try {
    return { bytes, value: JSON.parse(bytes.toString('utf8')) };
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_JSON_INVALID',
      `${label}: invalid JSON`,
      error,
    );
  }
}

function assertRecord(value, label) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
      `${label}: expected object`,
    );
  }
}

function assertClosedOrderedKeys(value, expectedKeys, label) {
  assertRecord(value, label);
  const actualKeys = Object.keys(value);
  const missing = expectedKeys.find((key) => !actualKeys.includes(key));
  const unexpected = actualKeys.find((key) => !expectedKeys.includes(key));
  if (missing || unexpected || actualKeys.length !== expectedKeys.length) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
      `${label}: ${missing ? `missing ${missing}` : `unexpected ${unexpected}`}`,
    );
  }
  if (actualKeys.some((key, index) => key !== expectedKeys[index])) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_KEY_ORDER_MISMATCH',
      `${label}: expected ${expectedKeys.join(',')}`,
    );
  }
}

function assertDenseArray(value, label) {
  if (!Array.isArray(value)) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_DENSITY_MISMATCH',
      `${label}: expected array`,
    );
  }
  const expectedKeys = [
    ...Array.from({ length: value.length }, (_, index) => String(index)),
    'length',
  ];
  const actualKeys = Reflect.ownKeys(value);
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index]) ||
    value.some((member) => member === null || member === undefined)
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_DENSITY_MISMATCH',
      `${label}: expected a dense array without extra properties`,
    );
  }
}

function assertExactArray(actual, expected, label, code) {
  assertDenseArray(actual, label);
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  ) {
    fail(
      code ?? 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_CONTENT_MISMATCH',
      `${label}: expected ${JSON.stringify(expected)}`,
    );
  }
}

function assertExactObject(actual, expected, label, code) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(
      code ?? 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
      `${label}: value differs from the approved contract`,
    );
  }
}

function assertExactValue(actual, expected, label, code) {
  if (actual !== expected) {
    fail(
      code ?? 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
      `${label}: expected ${JSON.stringify(expected)}`,
    );
  }
}

function assertSha256(value, label) {
  if (typeof value !== 'string' || !SHA256.test(value)) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
      `${label}: expected lowercase SHA-256`,
    );
  }
}

function assertUnique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) {
      fail(
        'RUNTIME_AUTHORIZATION_ADDENDUM_DUPLICATE_ID',
        `${label}: duplicate ${value}`,
      );
    }
    seen.add(value);
  }
}

function resolveInsideRoot(rootDir, candidate, label) {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
      `${label}: expected relative path`,
    );
  }
  const target = resolve(rootDir, candidate);
  if (
    isAbsolute(candidate) ||
    target === rootDir ||
    !target.startsWith(`${rootDir}${sep}`)
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      `${label}: path escapes repository`,
    );
  }
  let targetStat;
  try {
    targetStat = lstatSync(target);
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_INPUT_IO_FAILURE',
      `${label}: target does not exist`,
      error,
    );
  }
  if (targetStat.isSymbolicLink()) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      `${label}: symbolic links are forbidden`,
    );
  }
  const realTarget = realpathSync(target);
  if (!realTarget.startsWith(`${rootDir}${sep}`)) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      `${label}: resolved path escapes repository`,
    );
  }
  return realTarget;
}

function resolveArgumentInsideRoot(rootDir, candidate, label) {
  const target = resolve(rootDir, candidate);
  let targetStat;
  try {
    targetStat = lstatSync(target);
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_INPUT_IO_FAILURE',
      `${label}: target does not exist`,
      error,
    );
  }
  if (targetStat.isSymbolicLink()) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      `${label}: symbolic links are forbidden`,
    );
  }
  const realTarget = realpathSync(target);
  if (realTarget === rootDir || !realTarget.startsWith(`${rootDir}${sep}`)) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      `${label}: path escapes repository`,
    );
  }
  return realTarget;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function canonicalProfileDefinitionSha256(profileDefinition) {
  return sha256(Buffer.from(JSON.stringify(profileDefinition)));
}

function validateAddendumShape(addendum) {
  assertClosedOrderedKeys(addendum, ROOT_KEYS, 'addendum');
  assertClosedOrderedKeys(
    addendum.resultAuthorization,
    RESULT_AUTHORIZATION_KEYS,
    'resultAuthorization',
  );
  assertDenseArray(
    addendum.resultAuthorization.authorizationKinds,
    'resultAuthorization.authorizationKinds',
  );
  for (const [
    index,
    kind,
  ] of addendum.resultAuthorization.authorizationKinds.entries()) {
    assertClosedOrderedKeys(
      kind,
      AUTHORIZATION_KIND_KEYS,
      `resultAuthorization.authorizationKinds[${index}]`,
    );
    assertDenseArray(
      kind.allowedResultKinds,
      `resultAuthorization.authorizationKinds[${index}].allowedResultKinds`,
    );
  }
  for (const [key, value] of Object.entries(addendum.resultAuthorization)) {
    if (key !== 'authorizationKinds') {
      assertDenseArray(value, `resultAuthorization.${key}`);
    }
  }
  assertClosedOrderedKeys(
    addendum.terminalAuthority,
    TERMINAL_AUTHORITY_KEYS,
    'terminalAuthority',
  );
  assertClosedOrderedKeys(
    addendum.profileDefinition,
    PROFILE_DEFINITION_KEYS,
    'profileDefinition',
  );
  for (const key of PROFILE_DEFINITION_KEYS.slice(1)) {
    assertDenseArray(
      addendum.profileDefinition[key],
      `profileDefinition.${key}`,
    );
  }
  assertClosedOrderedKeys(
    addendum.steplessInventories,
    STEPLESS_INVENTORY_KEYS,
    'steplessInventories',
  );
  for (const key of STEPLESS_INVENTORY_KEYS.slice(2)) {
    assertDenseArray(
      addendum.steplessInventories[key],
      `steplessInventories.${key}`,
    );
  }
  assertClosedOrderedKeys(
    addendum.mStageCheckpointContract,
    M_STAGE_CHECKPOINT_KEYS,
    'mStageCheckpointContract',
  );
  for (const key of [
    'checkpointKinds',
    'refFieldOrder',
    'proofFieldOrder',
    'persistenceReceiptFieldOrder',
    'atomicServerTransactionMembers',
    'issuanceIdempotencyKeyFields',
  ]) {
    assertDenseArray(
      addendum.mStageCheckpointContract[key],
      `mStageCheckpointContract.${key}`,
    );
  }
  assertDenseArray(addendum.waitContracts, 'waitContracts');
  for (const [contractIndex, contract] of addendum.waitContracts.entries()) {
    if (contract.contractKind === 'M_STAGE_WAIT') {
      assertClosedOrderedKeys(
        contract,
        M_WAIT_KEYS,
        `waitContracts[${contractIndex}]`,
      );
      assertClosedOrderedKeys(
        contract.checkpointPolicy,
        CHECKPOINT_POLICY_KEYS,
        `waitContracts[${contractIndex}].checkpointPolicy`,
      );
      for (const key of [
        'origins',
        'wakeCases',
        'waitPreservingControls',
        'interruptControls',
      ]) {
        assertDenseArray(
          contract[key],
          `waitContracts[${contractIndex}].${key}`,
        );
      }
      for (const [index, origin] of contract.origins.entries()) {
        assertClosedOrderedKeys(
          origin,
          ORIGIN_KEYS,
          `waitContracts[${contractIndex}].origins[${index}]`,
        );
      }
      for (const [index, wake] of contract.wakeCases.entries()) {
        assertClosedOrderedKeys(
          wake,
          WAKE_CASE_KEYS,
          `waitContracts[${contractIndex}].wakeCases[${index}]`,
        );
        assertDenseArray(
          wake.originVariantIds,
          `waitContracts[${contractIndex}].wakeCases[${index}].originVariantIds`,
        );
        assertDenseArray(
          wake.routeBindings,
          `waitContracts[${contractIndex}].wakeCases[${index}].routeBindings`,
        );
        for (const [routeIndex, route] of wake.routeBindings.entries()) {
          assertClosedOrderedKeys(
            route,
            ROUTE_BINDING_KEYS,
            `waitContracts[${contractIndex}].wakeCases[${index}].routeBindings[${routeIndex}]`,
          );
        }
      }
      for (const [
        index,
        control,
      ] of contract.waitPreservingControls.entries()) {
        assertClosedOrderedKeys(
          control,
          WAIT_PRESERVING_CONTROL_KEYS,
          `waitContracts[${contractIndex}].waitPreservingControls[${index}]`,
        );
      }
      for (const [index, control] of contract.interruptControls.entries()) {
        assertClosedOrderedKeys(
          control,
          INTERRUPT_CONTROL_KEYS,
          `waitContracts[${contractIndex}].interruptControls[${index}]`,
        );
      }
      assertClosedOrderedKeys(
        contract.deadlinePolicy,
        DEADLINE_POLICY_KEYS,
        `waitContracts[${contractIndex}].deadlinePolicy`,
      );
    } else {
      assertClosedOrderedKeys(
        contract,
        C_JOIN_KEYS,
        `waitContracts[${contractIndex}]`,
      );
      assertDenseArray(
        contract.oracleJoinPaths,
        `waitContracts[${contractIndex}].oracleJoinPaths`,
      );
    }
  }
  assertDenseArray(addendum.runtimeIngressBindings, 'runtimeIngressBindings');
  for (const [index, binding] of addendum.runtimeIngressBindings.entries()) {
    assertClosedOrderedKeys(
      binding,
      RUNTIME_INGRESS_KEYS,
      `runtimeIngressBindings[${index}]`,
    );
  }
  assertDenseArray(addendum.profileAdapters, 'profileAdapters');
  for (const [index, adapter] of addendum.profileAdapters.entries()) {
    assertClosedOrderedKeys(
      adapter,
      PROFILE_ADAPTER_KEYS,
      `profileAdapters[${index}]`,
    );
  }
}

function validateFreezeShape(freeze) {
  assertClosedOrderedKeys(freeze, FREEZE_KEYS, 'freeze');
  assertClosedOrderedKeys(
    freeze.addendum,
    FROZEN_SOURCE_KEYS,
    'freeze.addendum',
  );
  assertClosedOrderedKeys(
    freeze.sources,
    FREEZE_SOURCES_KEYS,
    'freeze.sources',
  );
  assertClosedOrderedKeys(
    freeze.sources.dossierFreeze,
    FROZEN_SOURCE_KEYS,
    'freeze.sources.dossierFreeze',
  );
  assertClosedOrderedKeys(
    freeze.sources.graphManifest,
    FROZEN_SOURCE_KEYS,
    'freeze.sources.graphManifest',
  );
  assertClosedOrderedKeys(
    freeze.expectedCounts,
    EXPECTED_COUNTS_KEYS,
    'freeze.expectedCounts',
  );
  for (const [label, record] of [
    ['freeze.addendum', freeze.addendum],
    ['freeze.sources.dossierFreeze', freeze.sources.dossierFreeze],
    ['freeze.sources.graphManifest', freeze.sources.graphManifest],
  ]) {
    assertSha256(record.sha256, `${label}.sha256`);
  }
  assertSha256(
    freeze.profileDefinitionSha256,
    'freeze.profileDefinitionSha256',
  );
}

function validateFixedScalars(addendum, freeze) {
  for (const [label, value, expected] of [
    ['addendum.schemaVersion', addendum.schemaVersion, 1],
    ['addendum.algorithmVersion', addendum.algorithmVersion, '2.0.0'],
    ['addendum.profileId', addendum.profileId, 'GREENFIELD_NO_CONTEXT'],
    [
      'addendum.authorizationSchemaVersion',
      addendum.authorizationSchemaVersion,
      'runtime-authorization-v1',
    ],
    ['freeze.schemaVersion', freeze.schemaVersion, 1],
    ['freeze.algorithmVersion', freeze.algorithmVersion, '2.0.0'],
    ['freeze.profileId', freeze.profileId, 'GREENFIELD_NO_CONTEXT'],
    [
      'freeze.authorizationSchemaVersion',
      freeze.authorizationSchemaVersion,
      'runtime-authorization-v1',
    ],
  ]) {
    assertExactValue(value, expected, label);
  }
}

function verifyFrozenHashes(
  rootDir,
  addendumPath,
  addendumBytes,
  addendum,
  freeze,
) {
  const verifiedSources = {};
  assertExactValue(
    freeze.addendum.path,
    ADDENDUM_RELATIVE_PATH,
    'freeze.addendum.path',
  );
  const frozenAddendumPath = resolveInsideRoot(
    rootDir,
    freeze.addendum.path,
    'freeze.addendum.path',
  );
  if (realpathSync(addendumPath) !== frozenAddendumPath) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      'addendum argument does not match frozen path',
    );
  }
  if (sha256(addendumBytes) !== freeze.addendum.sha256) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_HASH_MISMATCH',
      'addendum bytes differ from frozen digest',
    );
  }

  for (const [name, expectedPath] of [
    ['dossierFreeze', DOSSIER_FREEZE_RELATIVE_PATH],
    ['graphManifest', GRAPH_MANIFEST_RELATIVE_PATH],
  ]) {
    const source = freeze.sources[name];
    assertExactValue(source.path, expectedPath, `freeze.sources.${name}.path`);
    const sourcePath = resolveInsideRoot(
      rootDir,
      source.path,
      `freeze.sources.${name}.path`,
    );
    const verifiedSource = readJsonWithBytes(sourcePath, name);
    const actualHash = sha256(verifiedSource.bytes);
    if (actualHash !== source.sha256) {
      fail(
        'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
        `${name}: bytes differ from frozen digest`,
      );
    }
    verifiedSources[name] = verifiedSource;
  }

  const profileHash = canonicalProfileDefinitionSha256(
    addendum.profileDefinition,
  );
  if (
    profileHash !== addendum.profileDefinitionSha256 ||
    profileHash !== freeze.profileDefinitionSha256
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_PROFILE_DEFINITION_HASH_MISMATCH',
      'canonical profile-definition digest differs',
    );
  }
  return verifiedSources;
}

function validateMStageCheckpointContract(contract) {
  const exact = {
    schemaVersion: 1,
    checkpointKinds: ['M_INTENT', 'M_CONTEXT', 'M_CANDIDATE'],
    refKind: 'M_STAGE_CHECKPOINT',
    refFieldOrder: [
      'kind',
      'checkpointKind',
      'checkpointId',
      'checkpointHash',
      'proofId',
      'proofHash',
      'persistenceReceiptId',
      'persistenceReceiptHash',
    ],
    proofKind: 'M_STAGE_CHECKPOINT_PROOF',
    proofFieldOrder: [
      'schemaVersion',
      'checkpointKind',
      'checkpointId',
      'checkpointHash',
      'proofId',
      'runId',
      'originVariantId',
      'originIngressId',
      'fences',
      'stagePayloadRef',
      'stagePayloadHash',
      'deadlineSnapshotRef',
      'deadlineSnapshotHash',
      'allowedWakeCaseIds',
      'issuedDurableEventId',
      'issuedDurableSequence',
      'proofHash',
    ],
    persistenceReceiptKind: 'M_STAGE_CHECKPOINT_PERSISTENCE_RECEIPT',
    persistenceReceiptState: 'PERSISTED',
    persistenceReceiptFieldOrder: [
      'schemaVersion',
      'state',
      'receiptId',
      'runId',
      'checkpointId',
      'checkpointHash',
      'proofId',
      'proofHash',
      'durableEventId',
      'durableSequence',
      'persistedAt',
      'receiptHash',
    ],
    fenceBundleType: 'RunEventFencesV1',
    stagePayloadRefType: 'ArtifactRefV1',
    deadlineSnapshotRefType: 'ArtifactRefV1',
    atomicServerTransactionMembers: [
      'CHECKPOINT_STATE',
      'CHECKPOINT_PROOF',
      'PERSISTENCE_RECEIPT',
      'DURABLE_STATUS_EVENT',
      'DURABLE_SEQUENCE_ALLOCATION',
    ],
    waitRequiresCommittedPersistenceReceipt: true,
    modelMayWrite: false,
    clientMayWrite: false,
    issuanceIdempotencyKeyFields: [
      'runId',
      'originVariantId',
      'fences',
      'stagePayloadHash',
    ],
    differentPayloadOrFenceRequiresNewCheckpoint: true,
  };
  assertExactObject(
    contract,
    exact,
    'mStageCheckpointContract',
    'WAIT_CHECKPOINT_NOT_PERSISTED',
  );
}

function validateMWaitSemantics(contract, graph) {
  const expectedContract = M_WAIT_CONTRACTS.find(
    (candidate) => candidate.contractId === contract.contractId,
  );
  if (!expectedContract || expectedContract.nodeId !== contract.nodeId) {
    fail(
      'WAIT_CONTRACT_MISSING',
      `${contract.contractId}: contract identity is not approved`,
    );
  }
  assertExactObject(
    contract.checkpointPolicy,
    CHECKPOINT_POLICY,
    `${contract.contractId}.checkpointPolicy`,
    'WAIT_CHECKPOINT_NOT_PERSISTED',
  );
  assertExactObject(
    contract.deadlinePolicy,
    DEADLINE_POLICY,
    `${contract.contractId}.deadlinePolicy`,
    'WAIT_DEADLINE_POLICY_MISMATCH',
  );
  if (
    Object.values(contract.deadlinePolicy).some(
      (value) => typeof value === 'number',
    )
  ) {
    fail(
      'WAIT_DEADLINE_POLICY_MISMATCH',
      `${contract.contractId}: numeric deadline policy is forbidden`,
    );
  }
  assertExactObject(
    contract.origins,
    expectedContract.origins,
    `${contract.contractId}.origins`,
    'WAIT_ORIGIN_NOT_FOUND',
  );
  assertExactObject(
    contract.wakeCases,
    expectedContract.wakeCases,
    `${contract.contractId}.wakeCases`,
    'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  );
  assertExactObject(
    contract.waitPreservingControls,
    expectedContract.waitPreservingControls,
    `${contract.contractId}.waitPreservingControls`,
    'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  );
  assertExactObject(
    contract.interruptControls,
    expectedContract.interruptControls,
    `${contract.contractId}.interruptControls`,
    'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  );
  assertUnique(
    contract.origins.map((origin) => origin.originVariantId),
    `${contract.contractId}.origins`,
  );
  assertUnique(
    contract.wakeCases.map((wake) => wake.wakeCaseId),
    `${contract.contractId}.wakeCases`,
  );

  const originIds = new Set(
    contract.origins.map((origin) => origin.originVariantId),
  );
  for (const origin of contract.origins) {
    if (origin.ingressKind === 'PHYSICAL_EDGE') {
      const edge = graph.edgesById.get(origin.ingressId);
      if (!edge || edge.to !== contract.nodeId) {
        fail(
          'WAIT_ORIGIN_NOT_FOUND',
          `${contract.contractId}: ${origin.ingressId} does not enter ${contract.nodeId}`,
        );
      }
    } else if (
      origin.ingressKind !== 'RUNTIME_INGRESS' ||
      origin.ingressId !== RUNTIME_INGRESS.bindingId
    ) {
      fail(
        'WAIT_ORIGIN_NOT_FOUND',
        `${contract.contractId}: invalid runtime ingress`,
      );
    }
  }
  for (const wake of contract.wakeCases) {
    for (const originId of wake.originVariantIds) {
      if (!originIds.has(originId)) {
        fail(
          'WAIT_ORIGIN_NOT_FOUND',
          `${contract.contractId}: wake references unknown origin ${originId}`,
        );
      }
    }
    for (const route of wake.routeBindings) {
      const edge = graph.edgesById.get(route.edgeId);
      if (
        !edge ||
        edge.guard !== route.guard ||
        edge.to !== route.targetNodeId
      ) {
        fail(
          'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
          `${contract.contractId}: route ${route.edgeId} differs from physical graph`,
        );
      }
    }
  }
  for (const control of contract.waitPreservingControls) {
    const edge = graph.edgesById.get(control.ingressEdgeId);
    if (
      !edge ||
      edge.to !== contract.nodeId ||
      control.emitsCheckpoint !== false
    ) {
      fail(
        'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
        `${contract.contractId}: invalid wait-preserving control`,
      );
    }
  }
}

function validateWaitContracts(addendum, graph, manifest) {
  if (addendum.waitContracts.length !== 4) {
    fail(
      'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
      'expected exactly four wait contracts',
    );
  }
  assertExactArray(
    addendum.waitContracts.map((contract) => contract.contractId),
    WAIT_CONTRACT_IDS,
    'waitContracts.contractIds',
    'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
  );
  assertExactArray(
    addendum.waitContracts.map((contract) => contract.nodeId),
    WAIT_NODE_IDS,
    'waitContracts.nodeIds',
    'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
  );
  assertUnique(WAIT_CONTRACT_IDS, 'waitContracts.contractIds');
  assertUnique(WAIT_NODE_IDS, 'waitContracts.nodeIds');
  if (
    addendum.waitContracts.some((contract) =>
      contract.nodeId.startsWith('alg2_rb_'),
    )
  ) {
    fail(
      'TASK6_DELIVERY_WAIT_WRITE_FORBIDDEN',
      'Task 6 delivery nodes cannot own lifecycle WAIT',
    );
  }

  const [intent, context, candidate, cJoin] = addendum.waitContracts;
  for (const contract of [intent, context, candidate]) {
    validateMWaitSemantics(contract, graph);
  }
  for (const [index, expected] of M_WAIT_CONTRACTS.entries()) {
    assertExactObject(
      addendum.waitContracts[index],
      expected,
      `waitContracts[${index}]`,
      'WAIT_CONTRACT_MISSING',
    );
  }
  assertExactObject(
    cJoin,
    C_WAIT_CONTRACT,
    'waitContracts[3]',
    'WAIT_CONTRACT_MISSING',
  );
  assertExactValue(intent.checkpointKind, 'M_INTENT', 'M_INTENT_WAIT_V1.kind');
  assertExactArray(
    intent.origins.map((origin) => origin.originVariantId),
    ['INTENT_CLARIFICATION', 'INTENT_PAUSE'],
    'M_INTENT_WAIT_V1.origins',
  );
  assertExactArray(
    intent.origins.map((origin) => origin.ingressId),
    [RUNTIME_INGRESS.bindingId, 'alg2_e_pause_intent'],
    'M_INTENT_WAIT_V1.ingresses',
  );
  assertExactArray(
    intent.wakeCases.map((wake) => wake.commandKind),
    ['RESUME'],
    'M_INTENT_WAIT_V1.wakeCommands',
  );

  assertExactValue(
    context.checkpointKind,
    'M_CONTEXT',
    'M_CONTEXT_WAIT_V1.kind',
  );
  assertExactArray(
    context.origins.map((origin) => origin.ingressId),
    ['alg2_e_pause_a'],
    'M_CONTEXT_WAIT_V1.ingresses',
  );
  assertExactArray(
    context.wakeCases.map((wake) => wake.commandKind),
    ['RESUME'],
    'M_CONTEXT_WAIT_V1.wakeCommands',
  );

  assertExactValue(
    candidate.checkpointKind,
    'M_CANDIDATE',
    'M_CANDIDATE_WAIT_V1.kind',
  );
  assertExactArray(
    candidate.origins.map((origin) => origin.originVariantId),
    ['CANDIDATE_SELECTION', 'CANDIDATE_PAUSE'],
    'M_CANDIDATE_WAIT_V1.origins',
  );
  assertExactArray(
    candidate.wakeCases.map((wake) => wake.commandKind),
    ['SELECT_CANDIDATE', 'RESUME'],
    'M_CANDIDATE_WAIT_V1.wakeCommands',
  );
  assertExactArray(
    candidate.wakeCases[0].originVariantIds,
    ['CANDIDATE_SELECTION'],
    'M_CANDIDATE_WAIT_V1.selectionOrigins',
  );
  assertExactArray(
    candidate.wakeCases[1].originVariantIds,
    ['CANDIDATE_PAUSE'],
    'M_CANDIDATE_WAIT_V1.pauseOrigins',
  );

  assertExactValue(cJoin.contractKind, 'TASK7_ORACLE_JOIN', 'C join kind');
  assertExactValue(
    cJoin.oracleSchemaVersion,
    'task7-contracts-v9',
    'C join schema',
  );
  assertExactValue(
    manifest.task7Contracts.schemaVersion,
    cJoin.oracleSchemaVersion,
    'C join manifest schema',
  );
  assertExactValue(
    manifest.task7Contracts.types.CheckpointIssueRequest.profiles.length,
    cJoin.expectedCheckpointProfileCount,
    'C join issue profiles',
  );
  assertExactValue(
    manifest.task7Contracts.types.DurableCheckpointProof.profiles.length,
    cJoin.expectedCheckpointProfileCount,
    'C join proof profiles',
  );
  assertExactValue(
    manifest.task7Contracts.types.ResumeRouteBinding.rows.length,
    cJoin.expectedResumeRouteCount,
    'C join resume routes',
  );
  for (const path of cJoin.oracleJoinPaths) {
    const value = path
      .split('.')
      .reduce((cursor, key) => cursor?.[key], manifest);
    if (value === undefined) {
      fail('WAIT_CONTRACT_MISSING', `C join path does not exist: ${path}`);
    }
  }
}

function validateSemantics(addendum, freeze, graph, manifest) {
  assertExactArray(
    addendum.resultAuthorization.resultKindOrder,
    RESULT_KIND_ORDER,
    'resultAuthorization.resultKindOrder',
  );
  assertExactObject(
    addendum.resultAuthorization.authorizationKinds,
    AUTHORIZATION_KINDS,
    'resultAuthorization.authorizationKinds',
  );
  assertExactArray(
    addendum.resultAuthorization.steplessReasonOrder,
    STEPLESS_REASON_ORDER,
    'resultAuthorization.steplessReasonOrder',
  );
  assertExactArray(
    addendum.resultAuthorization.classificationOrder,
    CLASSIFICATION_ORDER,
    'resultAuthorization.classificationOrder',
  );
  if (
    addendum.resultAuthorization.authorizationKinds.some(
      (kind) =>
        kind.allowedResultKinds.includes('FOLLOW') &&
        kind.allowedResultKinds.includes('WAIT'),
    )
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
      'FOLLOW and WAIT may not be combined',
    );
  }
  assertExactObject(
    addendum.terminalAuthority,
    { nodeId: 'alg2_m_terminal', module: 'M' },
    'terminalAuthority',
    'TERMINAL_AUTHORITY_VIOLATION',
  );
  assertExactValue(
    manifest.terminalOwner,
    addendum.terminalAuthority.nodeId,
    'manifest terminal owner',
    'TERMINAL_AUTHORITY_VIOLATION',
  );

  const profile = addendum.profileDefinition;
  assertExactValue(profile.id, 'GREENFIELD_NO_CONTEXT', 'profileDefinition.id');
  for (const [field, expected] of [
    ['retainedGreenfieldIds', RETAINED_GREENFIELD_IDS],
    ['requestEvidenceIds', REQUEST_EVIDENCE_IDS],
    ['disabledMachinePrefixes', DISABLED_MACHINE_PREFIXES],
    ['profileSettlementAdapterEdgeIds', PROFILE_ADAPTER_EDGE_IDS],
  ]) {
    assertExactArray(
      profile[field],
      expected,
      `profileDefinition.${field}`,
      'PROFILE_DEFINITION_MISMATCH',
    );
    assertUnique(profile[field], `profileDefinition.${field}`);
  }

  const inventories = addendum.steplessInventories;
  assertExactValue(
    inventories.passiveContractManifestPath,
    'passiveDeadEnds',
    'steplessInventories.passiveContractManifestPath',
  );
  assertExactValue(
    inventories.task6ExactSinkManifestPath,
    'task6Oracle.contracts.TASK6_EXACT_SINK_IDS',
    'steplessInventories.task6ExactSinkManifestPath',
  );
  for (const [field, expected] of [
    ['readOnlyDeliverySinkNodeIds', READ_ONLY_DELIVERY_SINK_NODE_IDS],
    ['observationSinkNodeIds', OBSERVATION_SINK_NODE_IDS],
    ['terminalDeliverySinkNodeIds', TERMINAL_DELIVERY_SINK_NODE_IDS],
  ]) {
    assertExactArray(
      inventories[field],
      expected,
      `steplessInventories.${field}`,
    );
  }
  const task6SinkIds = manifest.task6Oracle.contracts.TASK6_EXACT_SINK_IDS;
  for (const id of [
    ...READ_ONLY_DELIVERY_SINK_NODE_IDS,
    ...OBSERVATION_SINK_NODE_IDS,
  ]) {
    if (!task6SinkIds.includes(id)) {
      fail(
        'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
        `${id}: expected exact Task 6 sink`,
      );
    }
  }
  if (task6SinkIds.includes(TERMINAL_DELIVERY_SINK_NODE_IDS[0])) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
      'pending receipt audit must remain a separately declared terminal delivery sink',
    );
  }
  assertExactObject(
    graph.incoming.get('alg2_rb_paused_delivery'),
    READ_ONLY_DELIVERY_SINK_INGRESS,
    'alg2_rb_paused_delivery incoming routes',
    'TASK6_DELIVERY_WAIT_WRITE_FORBIDDEN',
  );
  assertExactObject(
    graph.outgoing.get('alg2_rb_paused_delivery') ?? [],
    [],
    'alg2_rb_paused_delivery outgoing routes',
    'TASK6_DELIVERY_WAIT_WRITE_FORBIDDEN',
  );
  for (const nodeId of TASK6_RESTORED_CONTROL_PROCESSOR_NODE_IDS) {
    if (
      !graph.nodes.has(nodeId) ||
      addendum.waitContracts.some((contract) => contract.nodeId === nodeId)
    ) {
      fail(
        'TASK6_DELIVERY_WAIT_WRITE_FORBIDDEN',
        `${nodeId}: restored-control processor cannot own lifecycle WAIT`,
      );
    }
  }

  validateMStageCheckpointContract(addendum.mStageCheckpointContract);
  validateWaitContracts(addendum, graph, manifest);

  assertExactObject(
    addendum.runtimeIngressBindings,
    [RUNTIME_INGRESS],
    'runtimeIngressBindings',
    'RUNTIME_INGRESS_BINDING_MISMATCH',
  );
  if (graph.edgesById.has(RUNTIME_INGRESS.bindingId)) {
    fail(
      'RUNTIME_INGRESS_BINDING_MISMATCH',
      'runtime ingress collides with physical edge',
    );
  }
  for (const id of [
    RUNTIME_INGRESS.sourceNodeId,
    RUNTIME_INGRESS.targetNodeId,
  ]) {
    if (!graph.nodes.has(id)) {
      fail('RUNTIME_INGRESS_BINDING_MISMATCH', `${id}: node does not exist`);
    }
  }

  assertExactObject(
    addendum.profileAdapters,
    PROFILE_ADAPTERS,
    'profileAdapters',
    'PROFILE_ADAPTER_ROUTE_MISMATCH',
  );
  assertUnique(
    addendum.profileAdapters.map((adapter) => adapter.adapterId),
    'profileAdapters.adapterIds',
  );
  assertExactArray(
    addendum.profileAdapters.map((adapter) => adapter.sourceEdgeId),
    profile.profileSettlementAdapterEdgeIds,
    'profileAdapters.sourceEdgeIds',
    'PROFILE_ADAPTER_ROUTE_MISMATCH',
  );
  for (const adapter of addendum.profileAdapters) {
    const edge = graph.edgesById.get(adapter.sourceEdgeId);
    if (
      !edge ||
      edge.from !== adapter.sourceNodeId ||
      edge.to !== adapter.replacedPhysicalTargetNodeId ||
      edge.guard !== adapter.sourceGuard ||
      !graph.nodes.has(adapter.adapterTargetNodeId) ||
      adapter.physicalRouteSuppressed !== true
    ) {
      fail(
        'PROFILE_ADAPTER_ROUTE_MISMATCH',
        `${adapter.adapterId}: physical triple or adapter target differs`,
      );
    }
    if (
      graph.edgesById.has(adapter.adapterId) ||
      adapter.adapterId === RUNTIME_INGRESS.bindingId
    ) {
      fail(
        'RUNTIME_AUTHORIZATION_ADDENDUM_DUPLICATE_ID',
        `${adapter.adapterId}: collides with another route namespace`,
      );
    }
  }

  assertExactObject(
    freeze.expectedCounts,
    EXPECTED_COUNTS,
    'freeze.expectedCounts',
  );
  assertExactValue(
    graph.nodes.size,
    freeze.expectedCounts.physicalNodeCount,
    'physical node count',
  );
  assertExactValue(
    graph.edges.length,
    freeze.expectedCounts.physicalEdgeCount,
    'physical edge count',
  );
  assertExactValue(
    addendum.waitContracts.length,
    freeze.expectedCounts.waitNodeCount,
    'wait node count',
  );
  assertExactValue(
    addendum.profileAdapters.length,
    freeze.expectedCounts.profileAdapterCount,
    'profile adapter count',
  );
  assertExactValue(
    addendum.runtimeIngressBindings.length,
    freeze.expectedCounts.runtimeIngressCount,
    'runtime ingress count',
  );
}

function readGraphSources(rootDir) {
  return {
    dossierFreeze: readJsonWithBytes(
      resolveInsideRoot(
        rootDir,
        DOSSIER_FREEZE_RELATIVE_PATH,
        'dossier freeze',
      ),
      'dossier freeze',
    ),
    graphManifest: readJsonWithBytes(
      resolveInsideRoot(
        rootDir,
        GRAPH_MANIFEST_RELATIVE_PATH,
        'graph manifest',
      ),
      'graph manifest',
    ),
  };
}

function requireDossierDocument(dossierFreeze, path) {
  const matches = dossierFreeze.documents?.filter(
    (document) => document.path === path,
  );
  if (matches?.length !== 1) {
    fail(
      'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
      `${path}: expected one dossier document binding`,
    );
  }
  return matches[0];
}

function loadGraphContext(rootDir, verifiedSources) {
  const manifestDocument = requireDossierDocument(
    verifiedSources.dossierFreeze.value,
    GRAPH_MANIFEST_RELATIVE_PATH,
  );
  if (sha256(verifiedSources.graphManifest.bytes) !== manifestDocument.sha256) {
    fail(
      'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
      'graph manifest differs from the dossier document digest',
    );
  }
  const sceneDocument = requireDossierDocument(
    verifiedSources.dossierFreeze.value,
    GRAPH_SCENE_RELATIVE_PATH,
  );
  const scenePath = resolveInsideRoot(
    rootDir,
    GRAPH_SCENE_RELATIVE_PATH,
    'graph scene',
  );
  const scene = readJsonWithBytes(scenePath, 'graph scene');
  if (sha256(scene.bytes) !== sceneDocument.sha256) {
    fail(
      'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
      'graph scene differs from the dossier document digest',
    );
  }
  if (
    scene.value.type !== 'excalidraw' ||
    !Array.isArray(scene.value.elements)
  ) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_JSON_INVALID',
      'graph scene: expected Excalidraw elements',
    );
  }
  const physicalGraph = buildGraph(scene.value);
  return {
    manifest: verifiedSources.graphManifest.value,
    scene: scene.value,
    graph: {
      ...physicalGraph,
      edgesById: new Map(physicalGraph.edges.map((edge) => [edge.id, edge])),
    },
  };
}

export function validateRuntimeAuthorizationAddendumSource(repoRoot, addendum) {
  let rootDir;
  try {
    rootDir = realpathSync(repoRoot);
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_INPUT_IO_FAILURE',
      'repoRoot: cannot resolve',
      error,
    );
  }
  validateAddendumShape(addendum);
  const semanticFreeze = {
    schemaVersion: 1,
    algorithmVersion: '2.0.0',
    profileId: 'GREENFIELD_NO_CONTEXT',
    authorizationSchemaVersion: 'runtime-authorization-v1',
    expectedCounts: EXPECTED_COUNTS,
  };
  validateFixedScalars(addendum, semanticFreeze);
  const profileHash = canonicalProfileDefinitionSha256(
    addendum.profileDefinition,
  );
  if (profileHash !== addendum.profileDefinitionSha256) {
    fail(
      'RUNTIME_AUTHORIZATION_PROFILE_DEFINITION_HASH_MISMATCH',
      'canonical profile-definition digest differs',
    );
  }
  const { graph, manifest } = loadGraphContext(
    rootDir,
    readGraphSources(rootDir),
  );
  validateSemantics(addendum, semanticFreeze, graph, manifest);
  return deepFreeze(structuredClone(addendum));
}

function verifyRuntimeAuthorizationAddendumBundle(
  repoRoot,
  addendumPath,
  freezePath,
) {
  let rootDir;
  try {
    rootDir = realpathSync(repoRoot);
  } catch (error) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_INPUT_IO_FAILURE',
      'repoRoot: cannot resolve',
      error,
    );
  }
  const resolvedAddendumPath = resolveArgumentInsideRoot(
    rootDir,
    addendumPath,
    'addendum argument',
  );
  const resolvedFreezePath = resolveArgumentInsideRoot(
    rootDir,
    freezePath,
    'freeze argument',
  );
  verifyFreeze(
    rootDir,
    resolveInsideRoot(rootDir, DOSSIER_FREEZE_RELATIVE_PATH, 'dossier freeze'),
    { requireCodeBaseline: false },
  );
  const { bytes: addendumBytes, value: addendum } = readJsonWithBytes(
    resolvedAddendumPath,
    'addendum',
  );
  const { value: freeze } = readJsonWithBytes(resolvedFreezePath, 'freeze');

  validateAddendumShape(addendum);
  validateFreezeShape(freeze);
  validateFixedScalars(addendum, freeze);
  const verifiedSources = verifyFrozenHashes(
    rootDir,
    resolvedAddendumPath,
    addendumBytes,
    addendum,
    freeze,
  );
  const { graph, manifest, scene } = loadGraphContext(rootDir, verifiedSources);
  validateSemantics(addendum, freeze, graph, manifest);

  return deepFreeze({
    addendum: structuredClone(addendum),
    freeze: structuredClone(freeze),
    dossierFreeze: structuredClone(verifiedSources.dossierFreeze.value),
    manifest: structuredClone(manifest),
    scene: structuredClone(scene),
  });
}

export function loadVerifiedRuntimeAuthorizationAddendum(
  repoRoot,
  addendumPath,
  freezePath,
) {
  return verifyRuntimeAuthorizationAddendumBundle(
    repoRoot,
    addendumPath,
    freezePath,
  );
}

export function verifyRuntimeAuthorizationAddendum(
  repoRoot,
  addendumPath,
  freezePath,
) {
  const { addendum } = verifyRuntimeAuthorizationAddendumBundle(
    repoRoot,
    addendumPath,
    freezePath,
  );
  return Object.freeze({
    ok: true,
    algorithmVersion: addendum.algorithmVersion,
    profileId: addendum.profileId,
    authorizationSchemaVersion: addendum.authorizationSchemaVersion,
    waitNodeCount: addendum.waitContracts.length,
    profileAdapterCount: addendum.profileAdapters.length,
    runtimeIngressCount: addendum.runtimeIngressBindings.length,
    terminalAuthorityNodeId: addendum.terminalAuthority.nodeId,
  });
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    fail(
      'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
      'usage: verify-runtime-authorization-addendum.mjs <addendum> <freeze>',
    );
  }
  const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const result = verifyRuntimeAuthorizationAddendum(
    repoRoot,
    resolve(repoRoot, args[0]),
    resolve(repoRoot, args[1]),
  );
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    runCli();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
